import { neonConfig } from "@neondatabase/serverless";
import { eq } from "drizzle-orm";
import { withNeonTransaction } from "../../src/server/db/neon";
import { projects, deliverables } from "../../src/server/db/schema";
import type { ScopedIdentity } from "../../src/server/db/scope";

type Env = { PROXY: string; TOKEN: string };
export default {
  async fetch(request: Request, env: Env) {
    if (new URL(request.url).pathname === "/health") return new Response("ready");
    if (request.headers.get("authorization") !== `Bearer ${env.TOKEN}`) return new Response(null,{status:403});
    const input = await request.json() as { url: string; identity: ScopedIdentity; rollbackId?:string };
    const url = new URL(input.url);
    if (url.hostname!=="127.0.0.1" || url.port!=="55432" || url.pathname!=="/ordyn_test") return new Response(null,{status:400});
    // These insecure transport settings exist only inside the loopback fixture.
    neonConfig.wsProxy = () => env.PROXY;
    neonConfig.useSecureWebSocket = false;
    neonConfig.pipelineConnect = false;
    const rollbackError = new Error("intentional rollback");
    try {
      const rows = await withNeonTransaction(url.href,input.identity,async tx=>{
        const visible = await tx.select({id:projects.id}).from(projects).where(eq(projects.orgId,input.identity.orgId));
        if (input.rollbackId && input.identity.projectId) {
          await tx.insert(deliverables).values({orgId:input.identity.orgId,projectId:input.identity.projectId,id:input.rollbackId,stableNumber:999,createdBy:input.identity.actorId});
          throw rollbackError;
        }
        return visible;
      });
      return Response.json({rows});
    } catch(error) {
      if (error===rollbackError) return Response.json({rolledBack:true});
      return Response.json({ error: error instanceof Error ? error.name : "DatabaseError", message: error instanceof Error ? error.message.split("\n")[0] : "" },{status:500});
    }
  },
};
