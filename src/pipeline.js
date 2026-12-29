import {randomUUID} from 'node:crypto';
import {validateLead,scoreLead} from './scoring.js';
export function createPipeline({store,hubspot,env=process.env,fetchImpl=fetch}) {
 const pending=new Map();
 return async input=>{
  const normalized=validateLead(input);
  const previous=pending.get(normalized.email) || Promise.resolve();
  const work=previous.catch(()=>{}).then(async()=>{
   const started=performance.now();
   const existing=await store.find(normalized.email);
   const now=new Date().toISOString();
   const lead={...existing,id:existing?.id || randomUUID(),...normalized,...scoreLead(normalized),created_at:existing?.created_at || now,updated_at:now,hubspot_contact_id:existing?.hubspot_contact_id || null,hubspot_deal_id:existing?.hubspot_deal_id || null,hubspot_mode:hubspot.mode,sync_status:'pending'};
   const events=[];
   const event=(type,payload={},duration_ms=0,status='success')=>events.push({id:randomUUID(),lead_id:lead.id,event_type:type,status,payload,duration_ms,created_at:new Date().toISOString()});
   event('form_submitted',{email:lead.email,utm_source:lead.utm_source});
   event('validated_scored',{icp_score:lead.icp_score,segment:lead.segment,priority:lead.priority,routing_owner:lead.routing_owner});
   try {
    if(env.FORWARD_TO_N8N==='true' && env.N8N_WEBHOOK_URL) {
     const response=await fetchImpl(env.N8N_WEBHOOK_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(lead),signal:AbortSignal.timeout(15000)});
     if(!response.ok)throw new Error('n8n webhook: HTTP '+response.status);
     lead.sync_status='pending';event('n8n_forwarded',{status:response.status});
    }else{
     const result=await hubspot.sync(lead,existing || {});
     const {duration_ms,...fields}=result;Object.assign(lead,fields,{sync_status:'synced'});
     event('hubspot_synced',{hubspot_contact_id:lead.hubspot_contact_id,hubspot_deal_id:lead.hubspot_deal_id,hubspot_mode:lead.hubspot_mode},duration_ms);
    }
   } catch(error) {
    lead.sync_status='failed';event('hubspot_sync_failed',{message:error.message},Math.round(performance.now()-started),'error');
    await store.save(lead,events);const failure=new Error('CRM-синхронизация не завершена. Заявка сохранена; повторите отправку.');failure.status=502;throw failure;
   }
   const latency_ms=Math.round(performance.now()-started);
   event('db_persisted',{storage:store.mode},latency_ms);
   await store.save(lead,events);
   return {lead,events,latency_ms,storage:store.mode};
  });
  pending.set(normalized.email,work);
  try{return await work;}finally{if(pending.get(normalized.email)===work)pending.delete(normalized.email);}
 };
}
