import {createHash,randomUUID} from "node:crypto";
import {loadEnvFile} from "node:process";
import {connect} from "node:net";
import {Client} from "pg";
import {drizzle} from "drizzle-orm/node-postgres";
import {expect,it,vi} from "vitest";
import {createTenantFixture} from "../fixtures/database";
import {bindScope} from "../../src/server/db/scope";
import {reserveFile,uploadBinding,finishUpload,readPrivateFile,fileStatus,cancelFile,setLogo,externalAssetUrlSchema} from "../../src/server/db/files";
import {writeQuarantine,inspectObject,promoteClean,fileStream} from "../../src/server/files/private-storage";
import {downloadTicket,verifyDownloadTicket} from "../../src/server/files/tickets";
import {dispatchLocalJobs} from "../../src/server/jobs/local-dispatch";
loadEnvFile(".env.database.local");
type Fixture=Awaited<ReturnType<typeof createTenantFixture>>;
async function connection(role:string){const url=new URL(process.env[`ORDYN_TEST_${role.toUpperCase()}_URL`]??"");if(url.host!=="127.0.0.1:55432"||url.pathname!=="/ordyn_test")throw Error("Dedicated test database required");const db=new Client({connectionString:url.href});await db.connect();if(role==="migration_owner")await db.query("set role migration_owner");return db;}
async function fixture(){const db=await connection("migration_owner");try{await db.query("begin");const f=await createTenantFixture(db,"files"),id=randomUUID(),term=randomUUID(),start=new Date(Date.now()-86400000),end=new Date(start.getTime()+14*86400000);await db.query("insert into subscriptions(org_id,id,status,trial_started_at,trial_ends_at,current_term_id) values($1,$2,'trialing',$3,$4,$5)",[f.orgId,id,start,end,term]);await db.query("insert into subscription_terms(org_id,id,subscription_id,plan_version_id,mode,period_start,period_end,effective_at) select $1,$2,$3,id,'trial',$4,$5,$4 from plan_versions where plan_code='growth' order by revision desc limit 1",[f.orgId,term,id,start,end]);await db.query("commit");return f;}catch(e){await db.query("rollback");throw e;}finally{await db.end();}}
async function scoped<T>(f:Fixture,who:keyof Fixture["identities"],run:(tx:Parameters<Parameters<ReturnType<typeof drizzle>["transaction"]>[0]>[0])=>Promise<T>,portal:"agency"|"client"="agency",projectId?:string){const db=await connection(portal==="agency"?"business_runtime":"client_runtime");try{return await drizzle(db).transaction(async tx=>{const u=f.identities[who];await bindScope(tx,{orgId:f.orgId,projectId,portal,actorId:u.actorId,sessionId:u.sessionId});return run(tx);});}finally{await db.end();}}
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a8sAAAAASUVORK5CYII=","base64");
const stream=(bytes:Uint8Array)=>new ReadableStream<Uint8Array>({start(c){c.enqueue(bytes);c.close();}});
function clamd(command:string,bytes?:Buffer):Promise<string>{return new Promise((resolve,reject)=>{const socket=connect(Number(process.env.ORDYN_CLAMD_PORT??53310),"127.0.0.1");let result="";socket.setTimeout(15000,()=>socket.destroy(Error("ClamAV timeout")));socket.on("error",reject);socket.on("connect",()=>{socket.write("z"+command+"\0");if(bytes){const length=Buffer.alloc(4);length.writeUInt32BE(bytes.length);socket.write(length);socket.write(bytes);socket.write(Buffer.alloc(4));}});socket.on("data",chunk=>{result+=chunk.toString();if(result.includes("\0")){socket.destroy();resolve(result.split("\0")[0]);}});socket.on("close",()=>{if(!result.includes("\0"))reject(Error("Incomplete scan"));});});}
async function reserveAndUpload(f:Fixture,bytes:Buffer,mime:"image/png"|"text/plain",projectId?:string){const raw={orgId:f.orgId,projectId,purpose:projectId?"submission" as const:"organization_logo" as const,filename:projectId?"fixture.txt":"logo.png",byteLength:String(bytes.length),claimedMime:mime,visibility:projectId?"shared" as const:"internal" as const,intent:randomUUID(),expectedDigest:createHash("sha256").update(bytes).digest("hex")};const who=projectId?"manager":"owner";const reserve=await scoped(f,who,tx=>reserveFile(tx,raw),"agency",projectId);expect(await scoped(f,who,tx=>reserveFile(tx,raw),"agency",projectId)).toEqual(reserve);const p={orgId:f.orgId,projectId,attachmentId:reserve.id,portal:"agency" as const};const binding=await scoped(f,who,tx=>uploadBinding(tx,p,reserve.reservationId),"agency",projectId);const verified=await writeQuarantine(binding.key,stream(bytes),bytes.length,mime,raw.expectedDigest);const complete=await scoped(f,who,tx=>finishUpload(tx,p,reserve.reservationId,raw.intent,verified),"agency",projectId);expect(complete.state).toBe("quarantined");return {reserve,p,binding,verified,complete,who};}
it("reserves privately, validates a real ClamAV clean scan, binds a logo and protects download tickets",async()=>{
 vi.stubEnv("ORDYN_AUTH_TEST","1");const f=await fixture();const claim=await connection("job_claim"),worker=await connection("job_runtime"),admin=await connection("migration_owner");
 try{const item=await reserveAndUpload(f,png,"image/png");await expect(scoped(f,"owner",tx=>readPrivateFile(tx,item.p))).rejects.toThrow();
 const job=(await claim.query("select * from ordyn_private.claim_jobs_filtered(1,'scan',$1)",[item.reserve.id])).rows[0];const binding=(await worker.query("select ordyn_private.scan_binding($1,$2) as result",[job.id,job.lease_token])).rows[0].result;
 expect(binding.digest).toBe(item.verified.digest);expect(await clamd("INSTREAM",png)).toBe("stream: OK");const version=(await clamd("VERSION")).split("/"),definitions=new Date(version[2]+" UTC").toISOString();
 await expect(worker.query("select ordyn_private.complete_scan($1,$2,$3,$4,$5,$6,$7,$8,'clean',null)",[job.id,job.lease_token,item.reserve.id,png.length,Buffer.alloc(32),"image/png",version[0]+"/"+version[1],definitions])).rejects.toThrow();
 await promoteClean(binding.key,binding.finalKey,png.length,"image/png",binding.digest);
 const args=[job.id,job.lease_token,item.reserve.id,png.length,Buffer.from(binding.digest,"hex"),"image/png",version[0]+"/"+version[1],definitions];
 const done=()=>worker.query("select ordyn_private.complete_scan($1,$2,$3,$4,$5,$6,$7,$8,'clean',null) as result",args);expect((await done()).rows[0].result).toMatchObject({accepted:true,jobState:"succeeded"});expect((await done()).rows[0].result.accepted).toBe(true);
 const file=await scoped(f,"owner",tx=>readPrivateFile(tx,item.p));expect(file.key).toBe(binding.finalKey);expect((await inspectObject(file.key,png.length,"image/png")).digest).toBe(binding.digest);
 const ticket=downloadTicket(item.p,f.identities.owner.actorId,f.identities.owner.sessionId,file.digest,"inline");const raw=new URL(ticket.url,"http://localhost").searchParams.get("ticket")!;expect(verifyDownloadTicket(raw,f.identities.owner.actorId,f.identities.owner.sessionId).attachmentId).toBe(item.reserve.id);expect(()=>verifyDownloadTicket(raw,f.identities.manager.actorId,f.identities.manager.sessionId)).toThrow();
 const realNow=Date.now();const clock=vi.spyOn(Date,"now").mockReturnValue(realNow+121000);try{expect(()=>verifyDownloadTicket(raw,f.identities.owner.actorId,f.identities.owner.sessionId)).toThrow();}finally{clock.mockRestore();}
 expect((await admin.query("select committed,reserved from usage_counters where org_id=$1 and metric='storage_bytes'",[f.orgId])).rows[0]).toEqual({committed:String(png.length),reserved:"0"});
 await scoped(f,"owner",tx=>setLogo(tx,f.orgId,item.reserve.id,randomUUID()));expect(await scoped(f,"manager",tx=>readPrivateFile(tx,item.p))).toMatchObject({id:item.reserve.id});
 await expect(scoped(f,"owner",tx=>cancelFile(tx,item.p,"Remove active logo",randomUUID()))).rejects.toThrow();
 }finally{await Promise.all([claim.end(),worker.end(),admin.end()]);vi.unstubAllEnvs();}
});
it("keeps an actual infected scan unavailable, then releases bytes only after verified cleanup",async()=>{
 vi.stubEnv("ORDYN_AUTH_TEST","1");const f=await fixture(),claim=await connection("job_claim"),worker=await connection("job_runtime"),admin=await connection("migration_owner");
 const eicar=Buffer.from(["X5O!P%@AP[4\\PZX54(P^)7CC)7}$","EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join(""));
 try{const item=await reserveAndUpload(f,eicar,"text/plain",f.projectId);const job=(await claim.query("select * from ordyn_private.claim_jobs_filtered(1,'scan',$1)",[item.reserve.id])).rows[0];const binding=(await worker.query("select ordyn_private.scan_binding($1,$2) as result",[job.id,job.lease_token])).rows[0].result;
 expect(await clamd("INSTREAM",eicar)).toMatch(/FOUND$/);const version=(await clamd("VERSION")).split("/"),definitions=new Date(version[2]+" UTC").toISOString();
 await worker.query("select ordyn_private.complete_scan($1,$2,$3,$4,$5,$6,$7,$8,'infected',null)",[job.id,job.lease_token,item.reserve.id,eicar.length,Buffer.from(binding.digest,"hex"),"text/plain",version[0]+"/"+version[1],definitions]);expect((await scoped(f,"manager",tx=>fileStatus(tx,item.p),"agency",f.projectId)).state).toBe("rejected");await expect(scoped(f,"reviewer",tx=>readPrivateFile(tx,{...item.p,portal:"client"}),"client",f.projectId)).rejects.toThrow();
 expect((await admin.query("select reserved from usage_counters where org_id=$1 and metric='storage_bytes'",[f.orgId])).rows[0].reserved).toBe(String(eicar.length));
 await scoped(f,"manager",tx=>cancelFile(tx,item.p,"Rejected file",randomUUID()),"agency",f.projectId);
 expect(await dispatchLocalJobs({targetId:item.reserve.id,kind:"expiry"})).toMatchObject({completed:1});
 expect((await admin.query("select committed,reserved from usage_counters where org_id=$1 and metric='storage_bytes'",[f.orgId])).rows[0]).toEqual({committed:"0",reserved:"0"});await expect(fileStream(binding.key)).rejects.toThrow();expect((await scoped(f,"manager",tx=>fileStatus(tx,item.p),"agency",f.projectId)).state).toBe("deleted");
 }finally{await Promise.all([claim.end(),worker.end(),admin.end()]);vi.unstubAllEnvs();}
});

it("rejects oversized and interrupted upload streams, expires reservations and keeps quota held until cleanup",async()=>{
 vi.stubEnv("ORDYN_AUTH_TEST","1");const f=await fixture(),admin=await connection("migration_owner");
 try{
 const base={orgId:f.orgId,purpose:"organization_logo" as const,filename:"large.png",claimedMime:"image/png" as const,visibility:"internal" as const,intent:randomUUID()};
 await expect(scoped(f,"owner",tx=>reserveFile(tx,{...base,byteLength:"25000001"}))).rejects.toThrow();
 await expect(scoped(f,"contributor",tx=>reserveFile(tx,{...base,byteLength:"68"}))).rejects.toThrow();
 const reserved=await scoped(f,"owner",tx=>reserveFile(tx,{...base,byteLength:"68",intent:randomUUID()}));const p={orgId:f.orgId,attachmentId:reserved.id,portal:"agency" as const};const binding=await scoped(f,"owner",tx=>uploadBinding(tx,p,reserved.reservationId));
 await expect(writeQuarantine(binding.key,stream(Buffer.concat([png,Buffer.from([0])])),68,"image/png",null)).rejects.toThrow("CONTENT_TOO_LARGE");
 const failed=new ReadableStream<Uint8Array>({pull(c){c.error(Error("Interrupted"));}});await expect(writeQuarantine(binding.key,failed,68,"image/png",null)).rejects.toThrow();
 expect((await admin.query("select reserved from usage_counters where org_id=$1 and metric='storage_bytes'",[f.orgId])).rows[0].reserved).toBe("68");
 await admin.query("update attachments set reserved_until=now()-interval '1 minute' where (org_id,id)=($1,$2)",[f.orgId,reserved.id]);await admin.query("update jobs set available_at=now()-interval '1 minute' where target_id=$1 and kind='expiry'",[reserved.id]);
 await expect(scoped(f,"owner",tx=>uploadBinding(tx,p,reserved.reservationId))).rejects.toThrow();
 expect(await dispatchLocalJobs({targetId:reserved.id,kind:"expiry"})).toMatchObject({completed:1});
 expect((await admin.query("select reserved from usage_counters where org_id=$1 and metric='storage_bytes'",[f.orgId])).rows[0].reserved).toBe("0");
 }finally{await admin.end();vi.unstubAllEnvs();}
});
it("serializes the last aggregate storage capacity across tenants",async()=>{
 vi.stubEnv("ORDYN_AUTH_TEST","1");const a=await fixture(),b=await fixture(),admin=await connection("migration_owner"),synthetic=randomUUID();
 try{
 const used=BigInt((await admin.query("select coalesce(sum(greatest(declared_bytes,coalesce(verified_bytes,0))),0)::text as bytes from attachments where provider='local' and bucket='private' and storage_deleted_at is null")).rows[0].bytes);
 const remaining=1000000000n-used-100n;expect(remaining>0n).toBe(true);
 await admin.query("insert into attachments(org_id,id,purpose,provider,bucket,object_key,original_filename,declared_bytes,state,visibility,created_by) values($1,$2,'organization_logo','local','private',$2::uuid::text,'synthetic-capacity', $3,'reserved','internal',$4)",[a.orgId,synthetic,remaining.toString(),a.identities.owner.actorId]);
 const candidates=await Promise.allSettled([a,b].map(f=>scoped(f,"owner",tx=>reserveFile(tx,{orgId:f.orgId,purpose:"organization_logo",filename:"fixture.png",byteLength:"80",claimedMime:"image/png",visibility:"internal",intent:randomUUID()}))));
 expect(candidates.filter(x=>x.status==="fulfilled")).toHaveLength(1);expect(candidates.filter(x=>x.status==="rejected")).toHaveLength(1);
 const winner=candidates.findIndex(x=>x.status==="fulfilled"),result=candidates[winner];if(result.status!=="fulfilled")throw Error("No successful reservation");const f=[a,b][winner];await scoped(f,"owner",tx=>cancelFile(tx,{orgId:f.orgId,attachmentId:result.value.id,portal:"agency"},"Test cleanup",randomUUID()));await dispatchLocalJobs({targetId:result.value.id,kind:"expiry"});
 }finally{await admin.query("update attachments set state='deleted',storage_deleted_at=now() where (org_id,id)=($1,$2)",[a.orgId,synthetic]);await admin.end();vi.unstubAllEnvs();}
});

it("denies stale scanner leases and unsafe external links",async()=>{
 vi.stubEnv("ORDYN_AUTH_TEST","1");const f=await fixture(),claim=await connection("job_claim"),worker=await connection("job_runtime"),admin=await connection("migration_owner");
 try{
  expect(externalAssetUrlSchema.safeParse("https://example.invalid/design.pdf").success).toBe(true);expect(externalAssetUrlSchema.safeParse("javascript:alert(1)").success).toBe(false);expect(externalAssetUrlSchema.safeParse("https://user:pass@example.invalid/a").success).toBe(false);
  const item=await reserveAndUpload(f,png,"image/png"),job=(await claim.query("select * from ordyn_private.claim_jobs_filtered(1,'scan',$1)",[item.reserve.id])).rows[0];await worker.query("select ordyn_private.scan_binding($1,$2)",[job.id,job.lease_token]);
  await admin.query("update jobs set lease_until=now()-interval '1 minute' where id=$1",[job.id]);
  await expect(worker.query("select ordyn_private.complete_scan($1,$2,$3,$4,$5,$6,$7,$8,'clean',null)",[job.id,job.lease_token,item.reserve.id,png.length,Buffer.from(item.verified.digest,"hex"),"image/png","ClamAV test",new Date()])).rejects.toMatchObject({code:"42501"});
  await expect(scoped(f,"owner",tx=>readPrivateFile(tx,item.p))).rejects.toThrow();
  await scoped(f,"owner",tx=>cancelFile(tx,item.p,"Expired scan",randomUUID()));await dispatchLocalJobs({targetId:item.reserve.id,kind:"expiry"});
 }finally{await Promise.all([claim.end(),worker.end(),admin.end()]);vi.unstubAllEnvs();}
});
