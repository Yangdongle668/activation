import {domain,legacy,deliver} from './smtp.mjs';
import {operations} from './operations.mjs';
import {registration} from './registration.mjs';
import {isIP} from 'node:net';
import express from 'express';
import {rateLimit} from 'express-rate-limit';
import helmet from 'helmet';
import {TOTP} from 'otpauth';
import {randomInt,randomUUID,randomBytes,createHmac,timingSafeEqual,createCipheriv,createDecipheriv} from 'node:crypto';
import {fileURLToPath} from 'node:url';
// Keep a bounded client label. Never persist the original request headers.
function requestSource(req,signal){
 const raw=(req.ip||'').replace(/^::ffff:(?=\d+\.)/i,'');
 const ip=isIP(raw)&&!raw.includes('%')?raw:'';
 const ua=(req.get('user-agent')||'').slice(0,1024);
 const match=rules=>rules.find(([pattern])=>pattern.test(ua))?.[1];
 const name=match([[/googleimageproxy/i,'Google 图片代理'],[/yahoo.*proxy/i,'Yahoo 图片代理'],
   [/outlook|microsoft office/i,'Microsoft Outlook'],[/thunderbird/i,'Thunderbird'],[/apple ?mail|Mail\/[\d.]+ CFNetwork/i,'Apple Mail'],
   [/qqmail|foxmail/i,'QQ 邮箱 / Foxmail'],[/netease|mailmaster/i,'网易邮箱'],[/gmail/i,'Gmail']]);
 if(signal==='proxy'||signal==='scanner')return {ip,client:name||(signal==='proxy'?'图片代理':'未识别')};
 const browser=match([[/Edg[AiOS]*\//i,'Edge'],[/OPR\//i,'Opera'],[/Firefox\/|FxiOS\//i,'Firefox'],[/Chrome\/|CriOS\//i,'Chrome'],[/Safari\//i,'Safari']]);
 const os=match([[/iPhone|iPod/i,'iOS'],[/iPad/i,'iPadOS'],[/Android/i,'Android'],[/Windows/i,'Windows'],[/Macintosh|Mac OS X/i,'macOS'],[/Linux/i,'Linux']]);
 return {ip,client:[name||browser,os].filter(Boolean).join(' · ')||'未识别'};
}
const day=86400000;
const uid=()=>randomUUID();
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s);
const month=()=>new Date().toISOString().slice(0,7);
const rows=async(db,q,...p)=>(await db.query(q,p)).rows;
const one=async(...args)=>(await rows(...args))[0];
const fail=(status,error)=>{throw Object.assign(Error(error),{status,reason:error})};
const check=(ok,code='INVALID')=>{if(!ok)fail(400,code)};
const eq=(a,b)=>typeof a==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
const session=req=>(req.get('authorization')||'').match(/^Bearer ([a-f0-9]{64})$/)?.[1];
const caps=(m)=>Number(m.expires)>Date.now()?m.plan:'free';
const limit=(m)=>caps(m)==='free'?3:10;
const trim=(s,n)=>typeof s==='string'?s.trim().slice(0,n):'';
const devices=(c,id)=>rows(c,'SELECT id,name,seen FROM devices WHERE owner=$1 AND expires>$2 ORDER BY seen DESC,id',id,Date.now());
const gate=(n,ms)=>rateLimit({limit:n,windowMs:ms,standardHeaders:true,legacyHeaders:false,message:{error:'RATE_LIMIT'}});
export function createApp(db,env,mail,send=deliver){
 // Docker's loopback port is never part of the 1Panel public HTTPS origin.
 const publicOrigin=value=>String(value||'').trim().toLowerCase().replace(/\/$/,'').replace(/:1763$/,'');
 const fallback=publicOrigin(env.PUBLIC_ORIGIN||(env.DOMAIN?'https://'+env.DOMAIN:''));
 if(!(/^[a-f0-9]{64}$/.test(env.APP_SECRET))||
 !/^[a-f0-9]{64}$/.test(env.ADMIN_TOKEN)||env.ADMIN_TOKEN===env.APP_SECRET||!/^[A-Z2-7]{32,}$/.test(env.ADMIN_TOTP))throw Error('Check origin and independent secrets');
 const totp=new TOTP({secret:env.ADMIN_TOTP,algorithm:'SHA1',digits:6,period:30});
 const mac=s=>createHmac('sha256',env.APP_SECRET).update(s).digest('hex');
 const key=Buffer.from(mac('vault'),'hex');
 function seal(v){
   const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
   return Buffer.concat([iv,cipher.update(JSON.stringify(v)),cipher.final(),cipher.getAuthTag()]).toString('base64');
 }
 function open(s){
   const b=Buffer.from(s,'base64'),d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
   d.setAuthTag(b.subarray(-16));return JSON.parse(Buffer.concat([d.update(b.subarray(12,-16)),d.final()]).toString());
 }
 const hostList=cfg=>(cfg.link_hosts??env.LINK_HOSTS??'').toLowerCase().split(',').map(s=>s.trim()).filter(Boolean);
 async function smtpConfig(c){
   const row=await one(c,'SELECT secret FROM smtp_config WHERE id=1');
   return row?open(row.secret):legacy(env);
 }
 async function smtpAdmin(op,b){
   const previous=await smtpConfig(db);
   const host=trim(b.host,253).toLowerCase(),user=trim(b.user,320),port=b.port,secure=b.secure;
   check(domain.test(host)&&!host.endsWith('.local')&&[465,587].includes(port)&&secure===(port===465)&&user&&!/[\r\n]/.test(user),'SMTP_INPUT');
   const from=emailOf({email:b.from}),to=emailOf({email:b.to});
   const same=previous&&['host','port','secure','user'].every(k=>previous[k]===({host,port,secure,user})[k]);
   const password=b.password||(same&&previous.password);
   check(typeof password==='string'&&password.length>0&&password.length<=2048,'SMTP_PASSWORD');
   const config={host,port,secure,user,from,password};
   try{await send(config,to,null)}catch(e){
     fail(502,e.code==='EAUTH'?'SMTP_AUTH':'SMTP_FAILED');
   }
   await db.transaction(async c=>{
     if(op==='smtpSave')await rows(c,'INSERT INTO smtp_config VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET secret=$1',seal(config));
     await rows(c,'INSERT INTO audit(action,subject,stamp,reason) VALUES($1,$2,$3,$4)',op,'SMTP',Date.now(),op==='smtpSave'?'测试后启用':'测试发件');
   });
   return {ok:true};
 }
 const app=express();
 app.disable('x-powered-by');
 if(env.ONE_PROXY==='1')app.set('trust proxy',1);
 app.use(helmet({crossOriginResourcePolicy:{policy:'cross-origin'}}));
 app.post('/v1/business',gate(20,60000),express.json({limit:'1mb'}));
 app.post('/v1/signatures',gate(300,60000),express.json({limit:'640kb'}));
 app.post('/v1/translate',gate(100,60000),express.json({limit:'64kb'}));
 app.use(express.json({limit:'48kb'}));
 app.use((req,res,next)=>{res.set('Cache-Control','private, no-store');next()});
 app.get('/health',async(req,res)=>{await db.query('SELECT 1');res.json({service:'activation',version:2})});
 app.use('/admin',express.static(fileURLToPath(new URL('../public',import.meta.url))));
 app.use('/v1',gate(240,60000));
 const emailOf=b=>{
   const s=trim(b.email,255).toLowerCase();
   check(/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/.test(s),'EMAIL');
   return s;
 };
 app.post('/v1/auth/plans',async(req,res)=>{
   const cfg=await one(db,'SELECT * FROM settings WHERE id=1');
   res.json({monthly:cfg.monthly,trial:cfg.trial,links:hostList(cfg).length>0,enabled:cfg.active&&!!(cfg.public_origin||fallback)});
 });
 app.get('/activate',(req,res)=>res.sendFile(fileURLToPath(new URL('../public/activate.html',import.meta.url))));
 const {verifyPassword,issue}=registration(app,{db,gate,seal,open,mac,one,rows,check,fail,emailOf,fallback,smtpConfig,mail,send,eq});
 app.post('/v1/auth/code',gate(8,600000),async(req,res)=>{
   const email=emailOf(req.body),h=mac('email:'+email);
   if(!await one(db,'SELECT 1 FROM members WHERE email_hash=$1 AND NOT frozen',h))return res.json({ok:true,wait:60});
   const config=mail?null:await smtpConfig(db);
   if(!mail&&!config)fail(503,'MAIL_FAILED');
   const code=String(randomInt(1000000)).padStart(6,'0'),now=Date.now();
   const digest=mac('otp:'+h+code);
   if(!await one(db,'INSERT INTO challenges VALUES($1,$2,0,$3) ON CONFLICT(email_hash) DO UPDATE SET code_hash=$2,attempts=0,created=$3 WHERE challenges.created<$4 RETURNING created',h,digest,now,now-60000))fail(429,'WAIT');
   try{if(mail)await mail(email,code);else await send(config,email,code)}catch{await rows(db,'DELETE FROM challenges WHERE email_hash=$1 AND code_hash=$2',h,digest);fail(502,'MAIL_FAILED')}
   res.json({ok:true,wait:60});
 });
 async function grant(c,m,days,kind,id){
   const ok=await one(c,'INSERT INTO grants VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id',id,m.id,kind,days,Date.now());
   if(!ok)return;
   await rows(c,'UPDATE members SET plan=$1,expires=GREATEST(expires,$2::bigint)+$3::bigint,trial=TRUE WHERE id=$4',kind==='trial'?'trial':'vip',Date.now(),days*day,m.id);
 }
 async function snapshot(c,m,device){
   const cfg=await one(c,'SELECT * FROM settings WHERE id=1');
   const hosts=hostList(cfg);
   const count=await one(c,"SELECT count(*) AS used FROM tracks WHERE owner=$1 AND month=$2 AND status NOT IN ('cancelled','expired')",m.id,month());
   const plan=caps(m);
   return {member:m.id,email:open(m.email),salt:mac('salt:'+m.id),plan,expires:Number(m.expires),device,devices:await devices(c,m.id),
     deviceLimit:limit(m),trialDays:m.trial?0:cfg.trial,used:Number(count.used),quota:plan==='free'?cfg.monthly:null,
     links:plan!=='free'&&hosts.length>0,linkHosts:plan!=='free'?hosts:[],enabled:cfg.active&&!!(cfg.public_origin||fallback),now:Date.now()};
 }
 app.post(['/v1/auth/verify','/v1/auth/login'],gate(20,600000),async(req,res)=>{
   const b=req.body,email=emailOf(b),h=mac('email:'+email);
   const passwordLogin=req.path.endsWith('/login');
   check(uuid(b.installation)&&(passwordLogin||/^\d{6}$/.test(b.code)));
   const proof=passwordLogin?await verifyPassword(h,b.password):null;
   const data=await db.transaction(async c=>{
     if(!passwordLogin){
     const ticket=await one(c,'SELECT * FROM challenges WHERE email_hash=$1 FOR UPDATE',h);
     if(!ticket||ticket.attempts>=5||Number(ticket.created)<Date.now()-300000)return null;
     if(!eq(ticket.code_hash,mac('otp:'+h+b.code))){
       await rows(c,'UPDATE challenges SET attempts=attempts+1 WHERE email_hash=$1',h);return null;
     }
     }
     const m=await one(c,'SELECT * FROM members WHERE email_hash=$1 FOR UPDATE',h);
     if(!m||passwordLogin&&m.password_hash!==proof)fail(401,'LOGIN');
     if(m.frozen)fail(403,'FROZEN');
     const installation=mac('device:'+b.installation);
     const existing=await one(c,'SELECT id FROM devices WHERE owner=$1 AND installation=$2',m.id,installation);
     const list=await devices(c,m.id);
     if(!list.some(d=>d.id===existing?.id)&&list.length>=limit(m)){
       if(!list.some(d=>d.id===b.replace))return {replace:true,devices:list};
       await rows(c,'DELETE FROM devices WHERE owner=$1 AND id=$2',m.id,b.replace);
       if(list.length>limit(m))return {replace:true,devices:await devices(c,m.id)};
     }
     const token=randomBytes(32).toString('hex'),id=existing?.id||uid();
     await rows(c,'DELETE FROM challenges WHERE email_hash=$1',h);
     await rows(c,'INSERT INTO devices VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO UPDATE SET seen=$5, expires=$6,credential=$7,name=$4',id,m.id,installation,trim(b.name,40)||'邮笺',Date.now(),Date.now()+30*day,mac(token));
     return {token,...await snapshot(c,m,id)};
   });
   if(!data)fail(401,'OTP_INVALID');
   res.json(data);
 });
 const member=(path,fn)=>app.post('/v1/'+path,async(req,res)=>{
   const token=session(req);
   if(!token&&path==='translate'&&!req.get('authorization')){
     check(uuid(req.body?.installation),'SESSION');
     const result=await db.transaction(c=>fn(c,{guest:mac('device:'+req.body.installation)},req.body));
     return res.json(typeof result==='function'?await result():result);
   }
   if(!token)fail(401,'SESSION');
   const result=await db.transaction(async c=>{
     const m=await one(c,'SELECT m.*,d.id AS device FROM members m JOIN devices d ON d.owner=m.id WHERE d.credential=$1 AND d.expires>$2 FOR UPDATE OF m',mac(token),Date.now());
     if(!m||m.frozen)fail(401,'SESSION');
     const list=await devices(c,m.id);
     if(!list.slice(0,limit(m)).some(x=>x.id===m.device))fail(401,'SESSION');
     const updated=await one(c,'UPDATE devices SET seen=$1 WHERE id=$2 AND credential=$3 RETURNING id',Date.now(),m.device,mac(token));
     if(!updated)fail(401,'SESSION');
     return await fn(c,m,req.body||{})??await snapshot(c,await one(c,'SELECT * FROM members WHERE id=$1',m.id),m.device);
   });
   res.json(typeof result==='function'?await result():result);
 });
 const relayConfig=async c=>{
   const record=await one(c,'SELECT secret FROM translation_config WHERE id=1');
   return record?open(record.secret):{base:'',token:''};
 };
 member('translate',async(c,m,b)=>{
   const date=Math.floor((Date.now()+28800000)/day);
   const unlimited=!m.guest&&caps(m)!=='free';
   const scope=m.guest||mac('member:'+m.id);
   const {base,token}=await relayConfig(c);
   const summary=async()=>{
     const row=await one(c,'SELECT count(*) AS n FROM translation_usage WHERE scope=$1 AND day_no=$2 AND success',scope,date);
     return {used:Number(row.n),limit:unlimited?null:5,ready:!!base,revision:mac('relay:'+base),day:date};
   };
   if(b.op==='config')return summary();
   check(typeof b.mail==='string'&&/^[a-f0-9]{64}$/.test(b.mail),'MAIL_ID');
   const mail=mac('translated:'+b.mail);
   if(b.op==='complete'){
     if(!unlimited)await rows(c,'UPDATE translation_usage SET reported=true WHERE scope=$1 AND day_no=$2 AND mail=$3 AND success',scope,date,mail);
     return summary();
   }
   check(typeof b.text==='string'&&b.text.trim()&&b.text.length<=12000);
   if(!base)fail(503,'RELAY');
   if(!unlimited){
     await rows(c,'INSERT INTO translation_days VALUES($1,$2) ON CONFLICT DO NOTHING',scope,date);
     await one(c,'SELECT scope FROM translation_days WHERE scope=$1 AND day_no=$2 FOR UPDATE',scope,date);
     const n=await one(c,'SELECT count(*) AS n FROM translation_usage WHERE scope=$1 AND day_no=$2 AND mail<>$3 AND (success OR (active>0 AND stamp>$4))',scope,date,mail,Date.now()-90000);
     if(Number(n.n)>=5)fail(429,'TRANSLATION_LIMIT');
     await rows(c,'INSERT INTO translation_usage(scope,day_no,mail,active,stamp) VALUES($1,$2,$3,1,$4) ON CONFLICT(scope,day_no,mail) DO UPDATE SET active=translation_usage.active+1,stamp=$4',scope,date,mail,Date.now());
   }
   return async()=>{
     let result;
     try{
       const r=await fetch(base+'/v1/translate',{method:'POST',redirect:'error',signal:AbortSignal.timeout(18000),
        headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},
        body:JSON.stringify({text:b.text,target:b.target==='zh-TW'?'zh-TW':'zh-CN',source:b.source==='en'?'en':'auto'})});
       if(r.ok){const {translatedText}=await r.json();if(typeof translatedText==='string'&&translatedText.trim())result=translatedText}
     }catch{}
     if(!unlimited)await rows(db,'UPDATE translation_usage SET active=GREATEST(0,active-1),success=success OR $4 WHERE scope=$1 AND day_no=$2 AND mail=$3',scope,date,mail,!!result);
     if(!result)fail(503,'RELAY');
     return {translatedText:result};
   };
 });
 member('me',async()=>{});
 member('mailboxes',async(c,m,b)=>{
   const op=b.op??'list';
   check(['list','save','remove'].includes(op));
   if(op!=='list'){
     const address=emailOf({email:b.address}),key=mac('mailbox:'+m.id+':'+address);
     if(op==='remove'){
       await rows(c,'DELETE FROM mailbox_bindings WHERE owner=$1 AND address_key=$2',m.id,key);
       await eraseSignatures(c,m.id,key);
       if(!await one(c,'SELECT 1 FROM mailbox_bindings WHERE owner=$1 LIMIT 1',m.id))await eraseSignatures(c,m.id,mac('mailbox:'+m.id+':'));
     }
     else{
       const endpoint=(v,smtp)=>{
         check(v&&typeof v.host==='string'&&/^[a-z0-9.-]{1,253}$/i.test(v.host));
         const port=Number(v.port);
         check(Number.isInteger(port)&&port>0&&port<=65535&&['tls','starttls'].includes(v.security));
         check(!(smtp&&port===465&&v.security!=='tls'));
         check(typeof v.user==='string'&&v.user.length<=320&&!/[\r\n]/.test(v.user));
         return {host:v.host,port,user:v.user,security:v.security};
       };
       const data={address,name:trim(b.name||'',100),imap:endpoint(b.imap,false),smtp:endpoint(b.smtp,true)};
       const count=await one(c,'SELECT COUNT(*) AS n FROM mailbox_bindings WHERE owner=$1 AND address_key<>$2',m.id,key);
       if(caps(m)==='free'&&Number(count.n)>=5&&!await one(c,'SELECT 1 FROM mailbox_bindings WHERE owner=$1 AND address_key=$2',m.id,key))fail(403,'MAILBOX_LIMIT');
       await rows(c,'INSERT INTO mailbox_bindings VALUES($1,$2,$3,$4) ON CONFLICT(owner,address_key) DO UPDATE SET config=excluded.config,updated=excluded.updated',m.id,key,seal({owner:m.id,key,data}),Date.now());
     }
   }
   const configs=await rows(c,'SELECT address_key,config FROM mailbox_bindings WHERE owner=$1 ORDER BY updated DESC',m.id);
   return {mailboxes:configs.map(r=>{
     const value=open(r.config);
     check(value.owner===m.id&&value.key===r.address_key);
     return value.data;
   })};
 });
 async function eraseSignatures(c,owner,key){
   await rows(c,'DELETE FROM signature_versions WHERE owner=$1 AND address_key=$2',owner,key);
   await rows(c,'DELETE FROM signature_chunks WHERE owner=$1 AND address_key=$2',owner,key);
 }
 // The member transaction serializes commits. Incomplete uploads never replace the active revision.
 member('business',async(c,m,b)=>{
   const items=await rows(c,'SELECT revision,stamp FROM business_backups WHERE owner=$1 ORDER BY stamp DESC',m.id);
   if(b.op==='list')return {items};
   if(b.op==='get'){
     if(!items.some(x=>x.revision===b.revision))fail(404,'BACKUP_MISSING');
     return one(c,'SELECT payload FROM business_backups WHERE owner=$1 AND revision=$2',m.id,b.revision);
   }
   if((items[0]?.revision||'')!==b.base)fail(409,'BUSINESS_CONFLICT');
   if(b.op==='clear'){
     await c.query('DELETE FROM business_backups WHERE owner=$1',[m.id]);
     return {ok:true};
   }
   if(caps(m)==='free')fail(403,'BUSINESS_VIP');
   check(b.op==='put'&&typeof b.payload==='string'&&b.payload.length<=980000&&/^[A-Za-z0-9+/]{60,}={0,2}$/.test(b.payload)&&Buffer.from(b.payload,'base64').subarray(0,8).toString()==='YJDATA01','PAYLOAD');
   const revision=uid(),stamp=Math.max(Date.now(),Number(items[0]?.stamp||0)+1);
   await c.query('INSERT INTO business_backups VALUES($1,$2,$3,$4)',[m.id,revision,stamp,b.payload]);
   for(const old of items.slice(2))await c.query('DELETE FROM business_backups WHERE owner=$1 AND revision=$2',[m.id,old.revision]);
   return {revision,stamp};
 });
 member('signatures',async(c,m,b)=>{
   const bindings=await rows(c,'SELECT address_key,config FROM mailbox_bindings WHERE owner=$1',m.id);
   const scope=address=>mac('mailbox:'+m.id+':'+address);
   const apply=bindings.map(r=>open(r.config).data.address);
   if(apply.length)apply.push('');
   if(b.op==='list'){
     const versions=await rows(c,'SELECT address_key,revision,parts FROM signature_versions WHERE owner=$1',m.id);
     return {items:apply.map(address=>{
       const v=versions.find(row=>row.address_key===scope(address));
       return {address,revision:v?.revision||'',parts:v?.parts||0};
     })};
   }
   check(apply.includes(b.address),'BIND_FIRST');
   const key=scope(b.address),part=b.part;
   check(uuid(b.revision)&&Number.isInteger(part)&&part>=0&&part<24);
   const active=await one(c,'SELECT revision,parts FROM signature_versions WHERE owner=$1 AND address_key=$2',m.id,key);
   if(b.op==='read'){
     if(active?.revision!==b.revision||part>=active.parts)fail(409,'SIGNATURE_CHANGED');
     const row=await one(c,'SELECT payload FROM signature_chunks WHERE owner=$1 AND address_key=$2 AND revision=$3 AND part=$4',m.id,key,b.revision,part);
     const data=open(row.payload);
     check(data.key===key&&data.revision===b.revision&&data.part===part);
     return {chunk:data.chunk};
   }
   check(b.op==='write'&&Number.isInteger(b.parts)&&b.parts>part&&b.parts<=24&&typeof b.chunk==='string'&&b.chunk.length>0&&b.chunk.length<=600000&&/^[a-zA-Z0-9+/=]+$/.test(b.chunk));
   if((active?.revision||'')!==b.base||active?.revision===b.revision)fail(409,'SIGNATURE_CHANGED');
   if(part===0){
     await rows(c,'DELETE FROM signature_chunks WHERE owner=$1 AND address_key=$2 AND revision<>$3',m.id,key,active?.revision||b.revision);
   }else{
     const prev=await one(c,'SELECT count(*) n FROM signature_chunks WHERE owner=$1 AND address_key=$2 AND revision=$3 AND part<$4',m.id,key,b.revision,part);
     check(Number(prev.n)===part,'SIGNATURE_CHANGED');
   }
   await rows(c,'INSERT INTO signature_chunks VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(owner,address_key,revision,part) DO UPDATE SET payload=excluded.payload,updated=excluded.updated',m.id,key,b.revision,part,seal({key,revision:b.revision,part,chunk:b.chunk}),Date.now());
   if(part+1===b.parts){
     await rows(c,'INSERT INTO signature_versions VALUES ($1,$2,$3,$4) ON CONFLICT(owner,address_key) DO UPDATE SET revision=excluded.revision,parts=excluded.parts',m.id,key,b.revision,b.parts);
     await rows(c,'DELETE FROM signature_chunks WHERE owner=$1 AND address_key=$2 AND revision<>$3',m.id,key,b.revision);
   }
   return {ok:true};
 });
 member('logout',async(c,m)=>{await rows(c,'DELETE FROM devices WHERE id=$1',m.device);return {ok:true}});
 member('unbind',async(c,m,b)=>{
   check(uuid(b.id)&&b.id!==m.device);
   await rows(c,'DELETE FROM devices WHERE id=$1 AND owner=$2',b.id,m.id);
 });
 member('trial',async(c,m)=>{
   const cfg=await one(c,'SELECT trial FROM settings');
   if(!m.trial&&cfg.trial)await grant(c,m,cfg.trial,'trial','trial:'+m.id);
 });
 member('redeem',async(c,m,b)=>{
   const h=mac('voucher:'+trim(b.code,100).toUpperCase());
   const v=await one(c,'SELECT * FROM vouchers WHERE digest=$1 FOR UPDATE',h);
   if(v?.used_by===m.id)return;
   if(!v||v.used_by||v.revoked||Number(v.expires)<=Date.now())fail(409,'INVALID_CODE');
   await rows(c,'UPDATE vouchers SET used_by=$1 WHERE digest=$2',m.id,h);
   await grant(c,m,v.days,'voucher',h);
 });
 function publicUrl(id,slot,origin=''){
   const route=slot===-1?'o':'l';
   return origin+'/'+route+'/'+id+'/'+slot+'/'+mac('track:'+id+':'+slot)+(slot===-1?'.gif':'');
 }
 function safeLink(s,origin,hosts){
   if(typeof s!=='string'||s.length>1024||/[%?#@\\]|(?:token|reset|unsubscribe|login|auth|password|sign[-_]?in)/i.test(s))return false;
   try{
     const u=new URL(s);
     return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.origin!==origin&&hosts.includes(u.hostname)&&!u.hostname.match(/^[\d.]+$|:/);
   }catch{return false}
 }
 member('tracks/reserve',async(c,m,b)=>{
   const cfg=await one(c,'SELECT * FROM settings WHERE id=1');
   const origin=cfg.public_origin||fallback,hosts=hostList(cfg);
   if(!origin)fail(503,'PAUSED');
   check(uuid(b.sendKey)&&/^[a-f0-9]{64}$/.test(b.digest)&&Array.isArray(b.links)&&b.links.length<=20&&b.links.every(s=>safeLink(s,origin,hosts)),'INVALID_LINK');
   check(typeof b.pixel==='boolean'&&(b.pixel||b.links.length));
   const hash=mac(JSON.stringify([b.digest,b.pixel,b.links]));
   const existing=await one(c,'SELECT * FROM tracks WHERE owner=$1 AND send_key=$2',m.id,b.sendKey);
   const id=existing?.id||uid();
   if(existing){
     if(existing.request_hash!==hash||existing.status!=='reserved')fail(409,'STATE');
   }else{
     const info=await snapshot(c,m,m.device);
     if(!info.enabled)fail(503,'PAUSED');
     if(b.links.length&&!info.links)fail(403,'VIP_REQUIRED');
     if(info.quota!==null&&info.used>=info.quota)fail(422,'QUOTA');
     const premium=info.plan!=='free',now=Date.now();
     await rows(c,"INSERT INTO tracks VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'reserved',$11)",id,m.id,b.sendKey,b.digest,hash,month(),premium,now,now+day*(premium?365:7),b.pixel,seal(b.links));
   }
   return {trackId:id,pixelUrl:b.pixel?publicUrl(id,-1,origin):'',redirects:b.links.map((_,i)=>publicUrl(id,i,origin))};
 });
 async function find(c,m,b){
   check(uuid(b.trackId));
   const t=await one(c,'SELECT * FROM tracks WHERE id=$1 AND owner=$2 FOR UPDATE',b.trackId,m.id);
   if(!t)fail(404,'NOT_FOUND');
   return t;
 }
 member('tracks/confirm',async(c,m,b)=>{
   const t=await find(c,m,b);
   if(t.status==='active')return {ok:true};
   if(t.status==='expired'){
     if(Number(t.expires)<=Date.now())return {expired:true};
     const used=await one(c,"SELECT count(*) AS n FROM tracks WHERE owner=$1 AND month=$2 AND status NOT IN ('cancelled','expired')",m.id,t.month);
     if(!t.premium&&Number(used.n)>=(await one(c,'SELECT monthly FROM settings')).monthly)return {expired:true};
   }else if(t.status!=='reserved')return {expired:true};
   await rows(c,"UPDATE tracks SET status='active' WHERE id=$1",t.id);
   await rows(c,"UPDATE events SET published=true,seq=nextval('events_seq_seq') WHERE track=$1 AND NOT published",t.id);
   return {ok:true};
 });
 member('tracks/cancel',async(c,m,b)=>{
   const t=await find(c,m,b);
   if(t.status==='reserved'){
     await rows(c,"UPDATE tracks SET status='cancelled',links=$2 WHERE id=$1",t.id,seal([]));
     await rows(c,'DELETE FROM events WHERE track=$1',t.id);
   }
   return {ok:true};
 });
 for(const op of ['stop','delete'])member('tracks/'+op,async(c,m,b)=>{
   const t=await find(c,m,b);
   if(t.status==='active')await rows(c,"UPDATE tracks SET status='stopped' WHERE id=$1",t.id);
   if(op==='delete')await rows(c,'DELETE FROM events WHERE track=$1',t.id);
   return {ok:true};
 });
 member('tracks/list',async(c,m,b)=>{
   const list=await rows(c,"SELECT id,digest,status,created,expires FROM tracks WHERE owner=$1 AND status IN ('active','stopped') AND expires>$2 ORDER BY created DESC,id LIMIT 100 OFFSET $3",m.id,Date.now(),Math.max(0,Number(b.offset)||0));return {list};
 });
 member('events',async(c,m,b)=>{
   check(Number.isSafeInteger(b.after)&&b.after>=0);
   const events=await rows(c,"SELECT e.seq,t.send_key AS id,t.digest,t.id AS track,e.kind,e.slot,e.stamp,e.signal,e.source_detail FROM events e JOIN tracks t ON e.track=t.id WHERE t.owner=$1 AND t.expires>$2 AND e.published AND e.seq>$3 ORDER BY e.seq LIMIT 500",m.id,Date.now(),b.after);
   return {events:events.map(({source_detail,...e})=>{
     const result={...e,seq:Number(e.seq),stamp:Number(e.stamp)};
     if(source_detail){
       try{
         const {ip,client}=open(source_detail);
         return {...result,ip,client};
       }catch{/* A damaged source should not block the feed. */}
     }
     return result;
   })};
 });
 function classify(req){
   const ua=req.get('user-agent')||'';
   if(/prefetch|prerender/i.test(req.get('purpose')||req.get('sec-purpose')||'')||/Apple ?Mail|Mail\/[\d.]+ CFNetwork|Outlook.*Preview/i.test(ua))return 'prefetch';
   if(/imageproxy|mailproxy|mailprivacy/i.test(ua))return 'proxy';
   if(!ua||/bot|scanner|safe.?links|crawler|spider|curl|wget|headless|mimecast|proofpoint|barracuda/i.test(ua))return 'scanner';
   return 'unconfirmed';
 }
 const collect=async(req,res)=>{
   const pixel=req.path.startsWith('/o/');
   const {id,s,token}=req.params;
   const slot=Number(s);
   let target='';
   try{
     if(!uuid(id)||!(pixel?s==='-1':/^(?:[0-9]|1[0-9])$/.test(s))||!eq(req.path,publicUrl(id,slot)))return;
     const row=await one(db,'SELECT owner,links,created,status FROM tracks WHERE id=$1',id);
     if(!row||Date.now()-Number(row.created)>=365*day||row.status==='cancelled')return;
     if(!pixel)target=open(row.links)[slot]||'';
     if(req.method!=='GET'||(!pixel&&!target))return;
     await db.transaction(async c=>{
       const m=await one(c,'SELECT frozen FROM members WHERE id=$1 FOR UPDATE',row.owner);
       const t=await one(c,'SELECT * FROM tracks WHERE id=$1 FOR UPDATE',id);
       if(!t||!m||m.frozen||!['active','reserved'].includes(t.status)||Number(t.expires)<=Date.now()||pixel&&!t.pixel)return;
       const signal=classify(req),stamp=Date.now();
       if(!t.premium&&await one(c,'SELECT 1 FROM events WHERE track=$1 AND signal=$2',id,signal))return;
       const source=pixel?requestSource(req,signal):null;
       const fingerprint=source&&t.premium?mac(JSON.stringify(['open',id,source])):'';
       await rows(c,'INSERT INTO events(track,kind,slot,signal,stamp,bucket,published,source_detail,source_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING',id,pixel?'open':'click',slot,signal,stamp,Math.floor(stamp/300000),t.status==='active',source?seal(source):null,fingerprint);
     });
   }catch{console.error('collector: database unavailable')}
   finally{
     if(pixel)res.status(200).type('image/gif').end(gif);
     else if(target)res.redirect(302,target);
     else res.status(410).send('链接已失效');
   }
 };
 app.get(['/o/:id/:s/:token','/l/:id/:s/:token'],gate(600,60000),collect);
 const readOps=operations({one,rows,caps,devices,limit,mac,open,month,day,check,uuid});
 const admins=new Map(),lifetime=30*60000;
 const adminCookie='__Host-youjian-admin';
 const cookieOptions={secure:true,httpOnly:true,sameSite:'strict',path:'/'};
 const cookieKey=req=>mac('admin:'+((req.get('cookie')||'').match(/(?:^|;\s*)__Host-youjian-admin=([0-9a-f]{64})(?:;|$)/)?.[1]||''));
 let lastStep=-1;
 app.get('/v1/admin/session',(req,res)=>{
   res.json({lifetime:Math.max(0,(admins.get(cookieKey(req))||0)-Date.now())});
 });
 app.post('/v1/admin/login',gate(10,60000),async(req,res)=>{
   if(!req.is('application/json'))fail(415,'JSON');
   const {token,otp}=req.body||{};
   if(typeof token!=='string'||!eq(token,env.ADMIN_TOKEN))fail(401,'ADMIN_TOKEN');
   const now=Date.now();
   if(typeof otp!=='string'||!/^\d{6}$/.test(otp))fail(401,'ADMIN_OTP');
   const delta=totp.validate({token:otp,timestamp:now,window:1});
   if(delta===null){
     const drift=totp.validate({token:otp,timestamp:now,window:10});
     fail(401,drift===null?'ADMIN_OTP':'ADMIN_CLOCK');
   }
   const step=Math.floor(now/30000)+delta;
   if(step<=lastStep)fail(401,'ADMIN_USED');
   lastStep=step;
   for(const [key,until] of admins)if(until<=now)admins.delete(key);
   admins.delete(cookieKey(req));
   const value=randomBytes(32).toString('hex');
   admins.set(mac('admin:'+value),now+lifetime);
   res.cookie(adminCookie,value,{...cookieOptions,maxAge:lifetime});
   res.json({ok:true,lifetime});
 });
 app.post('/v1/admin/:op',gate(120,60000),async(req,res)=>{
   if(!req.is('application/json'))fail(415,'JSON');
   const key=cookieKey(req);
   if(req.params.op==='logout'){
     admins.delete(key);
     res.clearCookie(adminCookie,cookieOptions);
     return res.json({ok:true});
   }
   if((admins.get(key)||0)<=Date.now())fail(401,'ADMIN_SESSION');
   const op=req.params.op,b=req.body||{},reason=trim(b.reason,100);
   if(op==='relaySave'){
     let base=trim(b.base,500).replace(/\/+$/,'');
     if(base&&!base.includes('://'))base='http://'+base+(base.includes(':')?'':':3000');
     check(!base||/^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i.test(base));
     const old=await relayConfig(db),token=trim(b.token,2048)||(base===old.base&&!b.clear?old.token:'');
     await rows(db,'INSERT INTO translation_config VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET secret=excluded.secret',seal({base,token}));
     return res.json({base,hasToken:!!token});
   }
   if(op==='resend'||op==='cancelInvite'){
     check(reason.length>=2&&/^[a-f0-9]{64}$/.test(b.ref));
     const pending=await one(db,"SELECT email FROM activation_links WHERE digest=$1 AND kind='register' AND expires>$2",b.ref,Date.now());
     check(pending);
     if(op==='resend')await issue(open(pending.email),'register');
     else await rows(db,'DELETE FROM activation_links WHERE digest=$1',b.ref);
     await rows(db,'INSERT INTO audit(action,subject,stamp,reason) VALUES($1,$2,$3,$4)',op,b.ref.slice(-8),Date.now(),reason);
     return res.json({ok:true});
   }
   if(op==='smtpTest'||op==='smtpSave')return res.json(await smtpAdmin(op,b));
   const result=await db.transaction(async c=>{
     if(['members','detail','vouchers','audit'].includes(op))return readOps(c,op,b);
     if(op==='overview'){
       const cfg=await one(c,'SELECT * FROM settings');
       const smtp=await smtpConfig(c);
       if(smtp)delete smtp.password;
       const relay=await relayConfig(c);
       return {relay:{base:relay.base,hasToken:!!relay.token},...await readOps(c,'metrics',b),config:{...cfg,public_origin:cfg.public_origin||fallback,link_hosts:hostList(cfg).join(',')},smtp,
         audit:await rows(c,'SELECT * FROM audit ORDER BY seq DESC LIMIT 5')};
     }
     check(reason.length>=2);
     const days=b.days,valid=Number.isInteger(days)&&days>0&&days<=3660;
     let data={ok:true};
     if(op==='issue'){
       check(valid&&Number.isInteger(b.count)&&b.count>=1&&b.count<=100);
       data.codes=[];
       for(let i=0;i<b.count;i++){
         const code=randomBytes(16).toString('hex').toUpperCase();
         await rows(c,'INSERT INTO vouchers(digest,suffix,days,expires) VALUES($1,$2,$3,$4)',mac('voucher:'+code),code.slice(-6),days,Date.now()+90*day);
         data.codes.push(code);
       }
     }else if(op==='site'){
       const origin=publicOrigin(trim(b.origin,300));
       let url;
       try{url=new URL(origin)}catch{fail(400,'SITE')}
       check(url.protocol==='https:'&&url.origin===origin&&domain.test(url.hostname),'SITE');
       check(typeof b.links==='string'&&b.links.length<=4096,'SITE');
       const hosts=hostList({link_hosts:b.links});
       check(hosts.every(h=>domain.test(h)&&h!==url.hostname),'SITE');
       await rows(c,'UPDATE settings SET public_origin=$1,link_hosts=$2 WHERE id=1',origin,[...new Set(hosts)].join(','));
     }else if(op==='settings'){
       check(Number.isInteger(b.monthly)&&b.monthly>=0&&b.monthly<=10000&&Number.isInteger(b.trial)&&b.trial>=0&&b.trial<=90&&typeof b.active==='boolean');
       await rows(c,'UPDATE settings SET monthly=$1,trial=$2,active=$3',b.monthly,b.trial,b.active);
     }else if(op==='revoke'){
       if(!await one(c,'UPDATE vouchers SET revoked=true WHERE digest=$1 AND used_by IS NULL RETURNING suffix',mac('voucher:'+trim(b.code,100).toUpperCase())))fail(404,'CODE');
     }else{
       check(uuid(b.id));
       const m=await one(c,'SELECT * FROM members WHERE id=$1 FOR UPDATE',b.id);
       if(!m)fail(404,'NOT_FOUND');
       if(op==='grant'){check(valid&&uuid(b.requestId));await grant(c,m,days,'manual','manual:'+m.id+':'+b.requestId)}
       else if(op==='note'){
         check(typeof b.note==='string'&&b.note.length<=1000);
         await rows(c,'UPDATE members SET note=$2 WHERE id=$1',m.id,b.note.trim());
       }else if(op==='unbind'){
         check(uuid(b.device));
         check(await one(c,'DELETE FROM devices WHERE owner=$1 AND id=$2 RETURNING id',m.id,b.device));
       }else if(op==='signout'){
         await rows(c,'DELETE FROM devices WHERE owner=$1',m.id);
       }else if(op==='endPlan'){
         check(Number(m.expires)>Date.now());
         await rows(c,"UPDATE members SET expires=$2,plan='free' WHERE id=$1",m.id,Date.now());
       }else if(['freeze','restore'].includes(op)){
         await rows(c,'UPDATE members SET frozen=$1 WHERE id=$2',op==='freeze',b.id);
         if(op==='freeze')await rows(c,'DELETE FROM devices WHERE owner=$1',b.id);
       }else fail(404,'NO_OP');
     }
     await rows(c,'INSERT INTO audit(action,subject,stamp,reason) VALUES($1,$2,$3,$4)',op,b.id||String(b.count||''),Date.now(),reason);
     return data;
   });
   res.json(result);
 });
 app.use((err,req,res,next)=>{
   if(!err.reason&&!err.status)console.error('activation request failed',err.code||err.name);
   res.status(err.status||500).json({error:err.reason||'SERVER'});
 });
 async function prune(){
   await rows(db,'DELETE FROM translation_days WHERE day_no<$1',Math.floor((Date.now()+28800000)/day)-1);
   await rows(db,'DELETE FROM signature_chunks WHERE updated<$1 AND NOT EXISTS (SELECT 1 FROM signature_versions v WHERE v.owner=signature_chunks.owner AND v.address_key=signature_chunks.address_key AND v.revision=signature_chunks.revision)',Date.now()-day);
   await rows(db,'DELETE FROM activation_links WHERE expires<$1',Date.now());
   await rows(db,'DELETE FROM challenges WHERE created<$1',Date.now()-300000);
   await rows(db,'DELETE FROM devices WHERE expires<$1',Date.now());
   await rows(db,"UPDATE tracks SET status='expired' WHERE status='reserved' AND created<$1",Date.now()-day);
   await rows(db,'DELETE FROM events USING tracks WHERE track=tracks.id AND tracks.expires<$1',Date.now());
   await rows(db,'DELETE FROM tracks WHERE created<$1',Date.now()-365*day);
   await rows(db,'DELETE FROM audit WHERE stamp<$1',Date.now()-180*day);
 }
 return {app,prune};
}
