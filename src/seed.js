import {randomUUID,createHash} from 'node:crypto';
import {validateLead,scoreLead} from './scoring.js';
export function seedData() {
 const companies=['Northstar Analytics','Atlas Logistics','Meridian Cloud','Slate Finance','Orbit Systems','Cedar Health','Vector Robotics','Clearline HR','Aster Commerce','Relay Software','Beacon Security','Forma Studio','Tidal Data','Summit Energy','Kite Research','Mosaic Labs','Harbor Supply','Lumen Works'];
 const names=['Anna Petrova','David Chen','Maria Volkova','Alex Morgan','Olga Smirnova','Sam Rivera','Nina Brooks','Max Ivanov','Eva Kim','Pavel Sokolov','Mia Clark','Leo Martin','Sofia Davis','Ivan Orlov','Emma Wilson','Mark Reed','Alina Novak','Tom Harris'];
 const leads=[],events=[];
 companies.forEach((company,i)=>{
 const email=names[i].split(' ')[0].toLowerCase()+'@'+company.toLowerCase().replace(/ /g,'')+'.example';
 const data=validateLead({full_name:names[i],email,company,role:['VP Sales','Marketing Manager','Operations Specialist','Founder','Head of Growth','Sales Lead'][i%6],company_size:['500+','51-200','1-20','201-500','21-50'][i%5],monthly_leads:[2400,600,40,1200,180,80][i%6],utm_source:['google','linkedin','partner','direct','newsletter'][i%5],utm_medium:['cpc','social','referral','none','email'][i%5],utm_campaign:'winter-growth'});
 const created_at=new Date(Date.now()-(i%10)*86400000-(i*37)*60000).toISOString();
 const hash=createHash('sha256').update(email).digest('hex').slice(0,12);
 const lead={id:randomUUID(),...data,...scoreLead(data),hubspot_contact_id:'hs_c_'+hash,hubspot_deal_id:'hs_d_'+hash,hubspot_mode:'mock',sync_status:'synced',created_at,updated_at:created_at};
 leads.push(lead);
 ['form_submitted','validated_scored','hubspot_synced','db_persisted'].forEach((event_type,j)=>events.push({id:randomUUID(),lead_id:lead.id,event_type,status:'success',payload:{seeded:true,source:'demo'},duration_ms:j===3?110+i*8:j===2?70+i*5:1,created_at:new Date(Date.parse(created_at)+j*40).toISOString()}));
 });
 return {leads,events};
}
