import { createServer, createConnection } from "node:net";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { loadEnvFile } from "node:process";
import { build } from "esbuild";
import { WebSocketServer } from "ws";
import { Client } from "pg";
import { expect, it } from "vitest";
import { createTenantFixture } from "../fixtures/database";

loadEnvFile(".env.database.local");
const require = createRequire(import.meta.url);

it("runs Neon WebSocket interactive Drizzle transactions in a local Cloudflare workerd runtime", async () => {
  const migratorUrl = new URL(process.env.ORDYN_TEST_MIGRATION_OWNER_URL ?? "");
  const businessUrl = new URL(process.env.ORDYN_TEST_BUSINESS_RUNTIME_URL ?? "");
  for (const url of [migratorUrl,businessUrl]) {
    if (url.hostname!=="127.0.0.1" || url.port!=="55432" || url.pathname!=="/ordyn_test") throw new Error("Local test database required");
  }
  const db=new Client({connectionString:migratorUrl.href});
  await db.connect();
  await db.query("SET ROLE migration_owner");
  const fixture=await (async ()=>{
    await db.query("BEGIN");
    try {const result=await createTenantFixture(db,"worker");await db.query("COMMIT");return result;}
    catch(error){await db.query("ROLLBACK");throw error;}
  })();

  // Fixed loopback TCP target. No arbitrary host forwarding, no public endpoint.
  const proxy=new WebSocketServer({host:"127.0.0.1",port:0,path:"/pg",maxPayload:1024*1024});
  proxy.on("connection",socket=>{
    const tcp=createConnection({host:"127.0.0.1",port:55432});
    socket.on("message",data=>tcp.write(Buffer.isBuffer(data)?data:Buffer.from(data as ArrayBuffer)));
    tcp.on("data",data=>{if(socket.readyState===socket.OPEN) socket.send(data);});
    tcp.on("error",()=>socket.close());
    socket.on("error",()=>tcp.destroy());
    tcp.on("close",()=>socket.close());
    socket.on("close",()=>tcp.destroy());
  });
  await once(proxy,"listening");
  const proxyAddress=proxy.address();
  if (!proxyAddress || typeof proxyAddress==="string") throw new Error("Missing local proxy address");
  const portReservation=createServer();
  portReservation.listen(0,"127.0.0.1");
  await once(portReservation,"listening");
  const portAddress=portReservation.address();
  if (!portAddress || typeof portAddress==="string") throw new Error("Missing worker port");
  await new Promise<void>((resolve,reject)=>portReservation.close(error=>error?reject(error):resolve()));
  const dir=await mkdtemp(join(tmpdir(),"ordyn-worker-"));
  const entry=join(dir,"worker.js"), config=join(dir,"worker.capnp");
  let worker: ReturnType<typeof spawn>|undefined;
  let diagnostics="";
  try {
    await build({
      entryPoints:["tests/fixtures/neon-worker.ts"],outfile:entry,bundle:true,format:"esm",platform:"browser",
      target:"es2022",conditions:["workerd","worker","react-server","browser"],external:["node:*"],logLevel:"silent",
    });
    const token=randomUUID();
    await writeFile(config,`using W = import "/workerd/workerd.capnp";
const config :W.Config = (
  services = [
    (name = "main", worker = (compatibilityDate = "2026-04-15", compatibilityFlags = ["nodejs_compat"],
      modules = [(name = "worker.js", esModule = embed "worker.js")],
      bindings = [(name = "PROXY", text = "127.0.0.1:${proxyAddress.port}/pg"), (name = "TOKEN", text = "${token}")])),
    (name = "internet", network = (allow = ["127.0.0.1/32"]))
  ],
  sockets = [(name = "http", address = "127.0.0.1:${portAddress.port}", http = (), service = "main")]
);`);
    const executable=(require("workerd") as {default:string}).default;
    worker=spawn(executable,["serve",config],{windowsHide:true,stdio:["ignore","pipe","pipe"]});
    worker.stderr?.on("data",data=>{ diagnostics+=String(data).slice(0,4000); });
    const endpoint=`http://127.0.0.1:${portAddress.port}`;
    let ready=false;
    for(let attempt=0;attempt<60;attempt++){
      if(worker.exitCode!==null) break;
      try{if((await fetch(`${endpoint}/health`,{signal:AbortSignal.timeout(1000)})).ok){ready=true;break;}}catch{/* wait for worker */}
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    expect(ready,diagnostics).toBe(true);
    const identity={portal:"agency",orgId:fixture.orgId,projectId:fixture.projectId,
      actorId:fixture.identities.manager.actorId,sessionId:fixture.identities.manager.sessionId};
    const call=async (data:object)=>{
      const response=await fetch(endpoint,{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${token}`},
        body:JSON.stringify({url:businessUrl.href,identity,...data}),signal:AbortSignal.timeout(15000)});
      const result=await response.json();
      expect(response.status,JSON.stringify(result)).toBe(200);
      return result;
    };
    expect(await call({})).toEqual({rows:[{id:fixture.projectId}]});
    const rollbackId=randomUUID();
    expect(await call({rollbackId})).toEqual({rolledBack:true});
    expect((await db.query("SELECT id FROM deliverables WHERE (org_id,project_id,id)=($1,$2,$3)",[fixture.orgId,fixture.projectId,rollbackId])).rowCount).toBe(0);
  } finally {
    if(worker && worker.exitCode===null){worker.kill();await once(worker,"exit");}
    for(const socket of proxy.clients)socket.terminate();
    await new Promise<void>(resolve=>proxy.close(()=>resolve()));
    await db.end();
    for(const file of [entry,config])await unlink(file).catch(()=>{});
    await rmdir(dir).catch(()=>{});
  }
},90_000);
