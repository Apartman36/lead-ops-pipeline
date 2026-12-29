import {Pool} from 'pg';
import {readFile,mkdir,writeFile,rename} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {seedData} from './seed.js';
const columns=['id','email','email_domain','full_name','company','role','company_size','monthly_leads','utm_source','utm_medium','utm_campaign','notes','icp_score','segment','priority','routing_owner','hubspot_contact_id','hubspot_deal_id','hubspot_mode','sync_status','created_at','updated_at'];
export async function createStore({databaseUrl=process.env.DATABASE_URL,file=process.env.LOCAL_DATA_FILE || '.data/local-store.json',seed=true}={}) {
 let pool;
 if (databaseUrl) {
  pool=new Pool({connectionString:databaseUrl,connectionTimeoutMillis:2000});
  pool.on('error',error=>console.error('Postgres pool:',error.message));
  try {await pool.query('SELECT 1');} catch(error) {console.warn('Postgres unavailable; using local storage:',error.code || error.message);await pool.end();pool=null;}
 }
 let data,queue=Promise.resolve();
 const path=resolve(file);
 async function flush() {await mkdir(dirname(path),{recursive:true});await writeFile(path+'.tmp',JSON.stringify(data,null,2));await rename(path+'.tmp',path);}
 if(!pool) {try {data=JSON.parse(await readFile(path,'utf8'));} catch(error) {if(error.code!=='ENOENT')throw error;data=seed?seedData():{leads:[],events:[]};await flush();}}
 return {
 mode:pool?'postgres':'local',
 async list(){return pool?(await pool.query('SELECT * FROM leads ORDER BY created_at DESC')).rows:structuredClone(data.leads).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));},
 async find(email){return pool?(await pool.query('SELECT * FROM leads WHERE email=$1',[email])).rows[0]:structuredClone(data.leads.find(l=>l.email===email));},
 async events(id){return pool?(await pool.query('SELECT * FROM pipeline_events WHERE lead_id=$1 ORDER BY created_at',[id])).rows:structuredClone(data.events.filter(e=>e.lead_id===id)).sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));},
 async allEvents(){return pool?(await pool.query('SELECT * FROM pipeline_events')).rows:structuredClone(data.events);},
 async save(lead,events) {
 if(pool) {
  const client=await pool.connect();
  try {await client.query('BEGIN');
   await client.query('INSERT INTO leads ('+columns.join(',')+') VALUES ('+columns.map((_,i)=>'$'+(i+1)).join(',')+') ON CONFLICT (email) DO UPDATE SET '+columns.filter(c=>!['id','email','created_at'].includes(c)).map(c=>c+'=EXCLUDED.'+c).join(','),columns.map(c=>lead[c]??null));
   for(const event of events) await client.query('INSERT INTO pipeline_events (id,lead_id,event_type,status,payload,duration_ms,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',[event.id,lead.id,event.event_type,event.status,event.payload,event.duration_ms,event.created_at]);
   await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
 } else {
  const operation=queue.then(async()=>{const before=structuredClone(data);const index=data.leads.findIndex(l=>l.email===lead.email);if(index<0)data.leads.push(lead);else data.leads[index]=lead;data.events.push(...events);try{await flush();}catch(error){data=before;throw error;}});
  queue=operation.catch(()=>{});await operation;
 }
 return lead;
 },
 async close(){await queue;if(pool)await pool.end();}
 };
}
