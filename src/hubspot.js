import {createHash} from 'node:crypto';
export function hubspotMode(env=process.env) { return env.HUBSPOT_MODE==='live' && env.HUBSPOT_ACCESS_TOKEN?'live':'mock'; }
export function createHubspot({env=process.env,fetchImpl=fetch}={}) {
 const mode=hubspotMode(env);
 async function api(path,method,body) {
  const response=await fetchImpl('https://api.hubapi.com'+path,{method,headers:{Authorization:'Bearer '+env.HUBSPOT_ACCESS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  if (!response.ok) {const error=new Error('HubSpot API: HTTP '+response.status);error.statusCode=response.status;throw error;}
  return response.status===204?{}:response.json();
 }
 return {mode,async sync(lead,existing={}) {
  const started=performance.now();
  if (mode==='mock') {
   const hash=createHash('sha256').update(lead.email).digest('hex').slice(0,12);
   await new Promise(resolve=>setTimeout(resolve,35+parseInt(hash.slice(0,2),16)%45));
   return {hubspot_contact_id:'hs_c_'+hash,hubspot_deal_id:'hs_d_'+hash,hubspot_mode:mode,duration_ms:Math.round(performance.now()-started)};
  }
  const names=lead.full_name.split(/\s+/);
  const properties={email:lead.email,firstname:names.shift(),lastname:names.join(' '),company:lead.company,jobtitle:lead.role};
  let contact;
  try {contact=await api('/crm/v3/objects/contacts','POST',{properties});}
  catch(error) {
   if(error.statusCode!==409) throw error;
   const found=await api('/crm/v3/objects/contacts/search','POST',{filterGroups:[{filters:[{propertyName:'email',operator:'EQ',value:lead.email}]}],limit:1});
   if(!found.results?.length) throw new Error('HubSpot contact conflict could not be resolved.');
   contact=await api('/crm/v3/objects/contacts/'+encodeURIComponent(found.results[0].id),'PATCH',{properties});
  }
  const dealProperties={dealname:lead.company+' — Inbound',pipeline:env.HUBSPOT_DEAL_PIPELINE || 'default',dealstage:env.HUBSPOT_DEAL_STAGE || 'appointmentscheduled',description:'ICP '+lead.icp_score+'; '+lead.segment+'; '+lead.routing_owner};
  const reusable=existing.hubspot_mode==='live' && existing.hubspot_deal_id;
  const deal=await api('/crm/v3/objects/deals'+(reusable?'/'+encodeURIComponent(reusable):''),reusable?'PATCH':'POST',{properties:dealProperties,...(!reusable?{associations:[{to:{id:contact.id},types:[{associationCategory:'HUBSPOT_DEFINED',associationTypeId:3}]}]}:{})});
  return {hubspot_contact_id:contact.id,hubspot_deal_id:deal.id,hubspot_mode:mode,duration_ms:Math.round(performance.now()-started)};
 }};
}
