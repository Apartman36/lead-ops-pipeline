import 'dotenv/config';
import express from 'express';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createStore} from './store.js';
import {createHubspot} from './hubspot.js';
import {createPipeline} from './pipeline.js';
export function createApp(options={}) {
 const app=express();const env=options.env || process.env;
 const hubspot=options.hubspot || createHubspot({env,fetchImpl:options.fetchImpl});
 const ready=options.store?Promise.resolve(options.store):createStore(options.storage);
 let pipeline;
 app.locals.ready=ready;
 app.locals.close=async()=>{const store=await ready;await store.close();};
 app.disable('x-powered-by');
 app.use((req,res,next)=>{res.set('X-Content-Type-Options','nosniff');res.set('Referrer-Policy','same-origin');next();});
 app.use(express.json({limit:'32kb'}));
 app.get('/dashboard',(req,res)=>res.sendFile(fileURLToPath(new URL('../public/dashboard.html',import.meta.url))));
 app.use(express.static(fileURLToPath(new URL('../public',import.meta.url))));
 app.post('/api/webhook/lead-intake',async(req,res)=>{
  const store=await ready;pipeline ||= createPipeline({store,hubspot,env,fetchImpl:options.fetchImpl});
  res.status(200).json(await pipeline(req.body));
 });
 app.get('/api/leads',async(req,res)=>{
  let leads=await (await ready).list();
  for(const key of ['segment','priority','utm_source'])if(req.query[key])leads=leads.filter(l=>l[key]===req.query[key]);
  if(req.query.search){const search=String(req.query.search).toLowerCase();leads=leads.filter(l=>[l.full_name,l.company,l.email].some(v=>v?.toLowerCase().includes(search)));}
  res.json({leads,total:leads.length});
 });
 app.get('/api/leads/:id/events',async(req,res)=>{
  const store=await ready;
  if(!(await store.list()).some(l=>l.id===req.params.id))return res.status(404).json({error:'Заявка не найдена.'});
  res.json({events:await store.events(req.params.id)});
 });
 app.get('/api/stats',async(req,res)=>{
  const store=await ready;const leads=await store.list();const events=await store.allEvents();
  const count=key=>leads.reduce((acc,l)=>(acc[l[key] || 'unknown']=(acc[l[key] || 'unknown'] || 0)+1,acc),{});
  const priority=count('priority'),latencies=events.filter(e=>e.event_type==='db_persisted').map(e=>Number(e.duration_ms)).filter(Number.isFinite);
  const daily_trend=Array.from({length:14},(_,i)=>{const date=new Date(Date.now()-(13-i)*86400000).toISOString().slice(0,10);return {date,count:leads.filter(l=>new Date(l.created_at).toISOString().slice(0,10)===date).length};});
  res.json({total_leads:leads.length,hot:priority.Hot || 0,warm:priority.Warm || 0,nurture:priority.Nurture || 0,sync_rate:leads.length?Math.round(leads.filter(l=>l.sync_status==='synced').length/leads.length*100):0,avg_icp_score:leads.length?Math.round(leads.reduce((n,l)=>n+l.icp_score,0)/leads.length):0,daily_trend,segments:count('segment'),priorities:priority,utm_attribution:count('utm_source'),avg_pipeline_latency:latencies.length?Math.round(latencies.reduce((a,b)=>a+b,0)/latencies.length):0,storage_mode:store.mode,hubspot_mode:hubspot.mode});
 });
 app.get('/api/health',async(req,res)=>res.json({status:'ok',storage:(await ready).mode,hubspotMode:hubspot.mode,n8nConfigured:!!env.N8N_WEBHOOK_URL,timestamp:new Date().toISOString()}));
 app.use('/api',(req,res)=>res.status(404).json({error:'API endpoint not found.'}));
 app.use((error,req,res,next)=>{if(!error.status)console.error(error);res.status(error.status || 500).json({error:error.status?error.message:'Не удалось обработать запрос.'});});
 return app;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 const app=createApp();await app.locals.ready;const server=app.listen(process.env.PORT || 3000,()=>console.log('Lead Ops listening on port '+(process.env.PORT || 3000)));
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(async()=>{await app.locals.close();process.exit(0);}));
}
