import { randomUUID } from "node:crypto";
import type { Client } from "pg";

export async function createTenantFixture(client: Client, label = "synthetic") {
  const orgId = randomUUID();
  const projectId = randomUUID();
  const unassignedProjectId = randomUUID();
  const clientId = randomUUID();
  const contactId = randomUUID();
  const accessId = randomUUID();
  const grantId = randomUUID();
  const deliveryGrantId = randomUUID();
  const identities = Object.fromEntries(["owner","manager","contributor","approver","reviewer"].map((role) => [
    role, { actorId: `${role}-${orgId}`, sessionId: `session-${role}-${orgId}`, membershipId: randomUUID() },
  ])) as Record<"owner"|"manager"|"contributor"|"approver"|"reviewer", {actorId:string;sessionId:string;membershipId:string}>;
  for (const [role,identity] of Object.entries(identities)) {
    await client.query("INSERT INTO auth_users(id,name,email,email_verified,two_factor_enabled) VALUES($1,$2,$3,true,$4)",
      [identity.actorId,role,`${identity.actorId}@example.invalid`,role==="owner"]);
    await client.query("INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,now()+interval '1 day')",
      [identity.sessionId,identity.actorId,randomUUID()]);
    await client.query("INSERT INTO session_assurance(session_id,user_id,authenticated_at,mfa_verified_at) VALUES($1,$2,now(),CASE WHEN $3 THEN now() END)",
      [identity.sessionId,identity.actorId,role==="owner"]);
  }
  const owner = identities.owner.actorId;
  await client.query("INSERT INTO organizations(id,name,slug,timezone,default_currency,status,settings) VALUES($1,$2,$3,'UTC','USD','active','{}')",
    [orgId,`Ordyn ${label}`,`${label}-${orgId}`]);
  for (const role of ["owner","manager","contributor"] as const) {
    const identity = identities[role];
    await client.query("INSERT INTO memberships(org_id,id,user_id,role,status,joined_at,created_by) VALUES($1,$2,$3,$4,'enabled',now(),$5)",
      [orgId,identity.membershipId,identity.actorId,role,owner]);
  }
  await client.query("INSERT INTO clients(org_id,id,name,status,created_by) VALUES($1,$2,'Illustrative client','active',$3)",[orgId,clientId,owner]);
  for (const [id,title] of [[projectId,"Illustrative assigned project"],[unassignedProjectId,"Illustrative unassigned project"]]) {
    await client.query("INSERT INTO projects(org_id,id,client_id,title,manager_membership_id,currency_code,currency_exponent,status,created_by) VALUES($1,$2,$3,$4,$5,'USD',2,'draft',$6)",
      [orgId,id,clientId,title,id===projectId?identities.manager.membershipId:identities.owner.membershipId,owner]);
  }
  for (const role of ["manager","contributor"] as const) {
    await client.query("INSERT INTO project_agency_access(org_id,project_id,membership_id,granted_by,granted_at) VALUES($1,$2,$3,$4,now())",
      [orgId,projectId,identities[role].membershipId,owner]);
  }
  for (const role of ["approver","reviewer"] as const) {
    const identity = identities[role];
    const contact = role==="approver"?contactId:randomUUID();
    const access = role==="approver"?accessId:randomUUID();
    await client.query("INSERT INTO client_contacts(org_id,id,client_id,user_id,email,name,status,created_by) VALUES($1,$2,$3,$4,$5,$6,'active',$7)",
      [orgId,contact,clientId,identity.actorId,`${identity.actorId}@example.invalid`,role,owner]);
    await client.query("INSERT INTO project_client_access(org_id,project_id,id,client_id,contact_id,role,granted_by,granted_at,accepted_by,accepted_at) VALUES($1,$2,$3,$4,$5,$6,$7,now(),$8,now())",
      [orgId,projectId,access,clientId,contact,role,owner,identity.actorId]);
  }
  for (const [designation,id] of [["scope_commercial",grantId],["deliverable",deliveryGrantId]]) {
    await client.query("INSERT INTO approver_grants(org_id,project_id,id,access_id,user_id,designation,effective_at,grantor_role,created_by) VALUES($1,$2,$3,$4,$5,$6,now(),'owner',$7)",
      [orgId,projectId,id,accessId,identities.approver.actorId,designation,owner]);
  }
  return { orgId, projectId, unassignedProjectId, clientId, contactId, accessId, grantId, deliveryGrantId, identities };
}
