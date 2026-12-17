import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID as id} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {TOTP} from 'otpauth';
import {createApp} from '../src/service.mjs';

test('independent cloud',async t=>{
 const db=new PGlite();
 await db.exec(await readFile(new URL('../src/schema.sql',import.meta.url),'utf8'));
 const env={ONE_PROXY:'1',ADMIN_TOKEN:'a'.repeat(64),ADMIN_TOTP:'J'.repeat(32),APP_SECRET:'c'.repeat(64),LINK_HOSTS:'products.test',PUBLIC_ORIGIN:'https://cloud.test:1763'};
 let code;
 const {app,prune}=createApp(db,env,async(_,c)=>{code=c});
 const server=app.listen(0,'127.0.0.1');
 await new Promise(r=>server.once('listening',r));
 t.after(async()=>{server.close();await db.close()});
 const base='http://127.0.0.1:'+server.address().port;
 let cookie='';
 const call=async(path,b={},token='',status=200)=>{
   const r=await fetch(base+'/v1/'+path,{method:'POST',body:JSON.stringify(b),headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{}),cookie:token===env.ADMIN_TOKEN?cookie:''}});
   if(path==='admin/login')cookie=r.headers.get('set-cookie').split(';')[0];
   const o=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(o));return o;
 };
 await call('admin/login',{token:env.ADMIN_TOKEN,otp:new TOTP({secret:env.ADMIN_TOTP}).generate()});
 const admin=(p,b)=>call('admin/'+p,{reason:'test',...b},env.ADMIN_TOKEN);
 const registered=new Set();
 const login=async(email)=>{
   if(!registered.has(email)){
    await call('auth/register',{email});
    await call('auth/activate',{token:new URL(code.url).hash.slice(1),password:'example password'});
    registered.add(email);
   }
   await call('auth/code',{email});
   const b={code,email,installation:id(),name:'test'};
   await call('auth/verify',{...b,code:code==='111111'?'222222':'111111'},'',401);
   const user=await call('auth/verify',b);
   await call('auth/verify',b,'',401);
   return user;
 };
 const a=await login('one@example.test'),b=await login('two@example.test');
 await t.test('translation only, no hosted AI, free plan allows three devices',async t=>{
   assert.equal(a.deviceLimit,3);
   const original=global.fetch;
   t.after(()=>global.fetch=original);
   global.fetch=async(url,opts)=>{
     if(String(url).startsWith(base))return original(url,opts);
     assert.equal(url,'http://192.0.2.1:3000/v1/translate');
     assert.equal(opts.headers.authorization,'Bearer private-key');
     if(JSON.parse(opts.body).text==='failure')return new Response('',{status:503});
     return Response.json({translatedText:'你好'});
   };
   await admin('relaySave',{base:'192.0.2.1',token:'private-key'});
   assert.doesNotMatch(JSON.stringify(await admin('overview')),/private-key/);
   const input=i=>({mail:String(i).padStart(64,'0'),text:'Hello'});
   await call('translate',{...input(0),text:'failure'},a.token,503);
   for(const i of [1,1,2,3,4,5])assert.equal((await call('translate',input(i),a.token)).translatedText,'你好');
   assert.equal((await call('translate',{...input(1),op:'complete'},a.token)).used,5);
   await call('translate',input(6),a.token,429);
   const installation=id();
   for(let i=1;i<=5;i++)await call('translate',{...input(i),installation});
   await call('translate',{...input(6),installation},'',429);
   await call('translate',{...input(1),installation});
   await call('translate',input(1),b.token);

   assert.equal((await fetch(base+'/v1/ai',{method:'POST'})).status,404);
 });

 await t.test('mailbox settings persist, isolated by member, without secrets',async()=>{
   const settings={host:'mail.example.test',user:'sales',security:'tls',port:993,password:'neverstore'};
   const config={op:'save',address:'Sales@example.test',name:'Sales',imap:settings,smtp:{...settings,port:465},password:'neverstore'};
   await call('mailboxes',{},'',401);
   const saved=await call('mailboxes',config,a.token);
   assert.equal(saved.mailboxes.length,1);
   assert.equal(JSON.stringify(saved).includes('neverstore'),false);
   const stored=(await db.query('SELECT config FROM mailbox_bindings')).rows[0].config;
   assert.ok(!stored.includes('example.test'));
   assert.deepEqual(await call('mailboxes',{},a.token),saved);
   const address=saved.mailboxes[0].address,revision=id();
   const w={op:'write',address,revision,base:'',parts:2,part:0,chunk:'dGVzdA=='};
   await call('signatures',w,'',401);
   await call('signatures',w,b.token,400);
   await call('signatures',w,a.token);
   assert.equal((await call('signatures',{op:'list'},a.token)).items[0].revision,'');
   await call('signatures',{...w,part:1},a.token);
   const r={op:'read',address,revision,part:0};
   assert.equal((await call('signatures',r,a.token)).chunk,w.chunk);
   await call('signatures',r,b.token,400);
   await call('signatures',{...w,revision:id()},a.token,409);
   assert.ok(!(await db.query('SELECT payload FROM signature_chunks')).rows[0].payload.includes(w.chunk));
   assert.equal((await call('mailboxes',{...config,name:'Changed'},a.token)).mailboxes.length,1);
   assert.deepEqual((await call('mailboxes',{},b.token)).mailboxes,[]);
   await call('mailboxes',{op:'remove',address:config.address},b.token);
   assert.equal((await call('mailboxes',{},a.token)).mailboxes[0].name,'Changed');
   await call('mailboxes',{...config,smtp:{...settings,port:465,security:'starttls'}},a.token,400);
   assert.deepEqual((await call('mailboxes',{op:'remove',address:config.address},a.token)).mailboxes,[]);
   assert.equal((await db.query('SELECT * FROM signature_chunks')).rows.length,0);
 });
 const reserve=(u,key=id(),links=[],s=200)=>call('tracks/reserve',{sendKey:key,digest:'a'.repeat(64),links,pixel:true},u.token,s);
 const key=id(),hit=(url,ua='Mail Client')=>fetch(url.replace('https://cloud.test',base),{redirect:'manual',headers:{'user-agent':ua}});
 const feed=u=>call('events',{after:0},u.token);
 await t.test('last slot, cancellation, ownership and retry',async()=>{
   await admin('settings',{active:true,monthly:1,trial:14});
   const {trackId,pixelUrl}=await reserve(a,key);
   assert.equal(new URL(pixelUrl).origin,'https://cloud.test');
   assert.equal((await reserve(a,key)).trackId,trackId);
   await reserve(a,id(),[],422);
   await call('tracks/confirm',{trackId},b.token,404);
   await hit(pixelUrl);
   assert.equal((await feed(a)).events.length,0);
   await call('tracks/cancel',{trackId},a.token);
   assert.equal((await call('me',{},a.token)).used,0);
   const results=await Promise.allSettled([reserve(a),reserve(a)]);
   assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
   const v=results.find(r=>r.status==='fulfilled').value;
   await hit(v.pixelUrl,'GoogleImageProxy');
   for(let i=0;i<2;i++)await call('tracks/confirm',{trackId:v.trackId},a.token);
   await hit(v.pixelUrl);await hit(v.pixelUrl);
   assert.deepEqual((await feed(a)).events.map(e=>e.signal),['proxy','unconfirmed']);
   assert.equal((await feed(b)).events.length,0);
 });
 await t.test('trial, redemption and entitlement enforcement',async()=>{
   await reserve(b,id(),['https://products.test/'],403);
   const started=await call('trial',{},a.token);
   assert.equal(started.plan,'trial');
   assert.equal((await call('translate',{op:'config'},a.token)).limit,null);
   assert.equal((await call('trial',{},a.token)).expires,started.expires);
   const [code]=(await admin('issue',{days:30,count:1})).codes;
   const vip=await call('redeem',{code},a.token);
   const upload={op:'put',base:'',payload:Buffer.from('YJDATA01'+'x'.repeat(64)).toString('base64')};
   await call('business',upload,b.token,403);
   const first=await call('business',upload,a.token);
   await call('business',upload,a.token,409);
   const download={op:'get',revision:first.revision};
   await call('business',download,b.token,404);
   assert.equal((await call('business',download,a.token)).payload,upload.payload);
   upload.base=first.revision;
   for(let i=0;i<3;i++)upload.base=(await call('business',upload,a.token)).revision;
   assert.equal((await call('business',{op:'list'},a.token)).items.length,3);
   await call('business',download,a.token,404);
   await call('business',{op:'clear',base:upload.base},a.token);
   assert.equal(vip.plan,'vip');
   assert.equal((await call('redeem',{code},a.token)).expires,vip.expires);
   await call('redeem',{code},b.token,409);
   await call('admin/overview',{},b.token,401);
 });
 await t.test('encrypted source, one proxy hop, IPv6 and same-bucket device separation',async()=>{
   const {trackId,pixelUrl}=await reserve(a);
   await call('tracks/confirm',{trackId},a.token);
   const fire=(ip,ua)=>fetch(pixelUrl.replace('https://cloud.test',base),{headers:{'x-forwarded-for':'192.0.2.111, '+ip,'user-agent':ua}});
   for(let n=0;n<2;n++)await fire('203.0.113.21','Thunderbird/128.0 Windows');
   await fire('203.0.113.21','Outlook/16.0 Windows');
   await fire('2001:db8::2','Outlook/16.0 Windows');
   await fire('::ffff:203.0.113.52','GoogleImageProxy');
   const events=(await feed(a)).events.filter(e=>e.track===trackId);
   assert.deepEqual(events.map(e=>[e.ip,e.client]),[
     ['203.0.113.21','Thunderbird · Windows'],['203.0.113.21','Microsoft Outlook · Windows'],
     ['2001:db8::2','Microsoft Outlook · Windows'],['203.0.113.52','Google 图片代理']]);
   assert.ok(events.every(e=>Number.isSafeInteger(e.stamp)&&!e.source_detail&&!e.source_key));
   assert.equal((await feed(b)).events.length,0);
   const saved=await db.query('SELECT * FROM events WHERE track=$1',[trackId]);
   assert.doesNotMatch(JSON.stringify(saved.rows),/203\.0\.113|2001:db8|Thunderbird|Outlook|GoogleImageProxy/);
   await call('tracks/delete',{trackId},a.token);
   assert.equal((await db.query('SELECT * FROM events WHERE track=$1',[trackId])).rows.length,0);
 });
 await t.test('links, confirmation, stop and erase',async()=>{
   for(const url of ['http://localhost','https://unauthorized.test','https://products.test/reset?key=0'])await reserve(a,id(),[url],400);
   const {trackId,redirects,pixelUrl}=await reserve(a,id(),['https://products.test/list']);
   await call('tracks/confirm',{trackId},a.token);
   assert.equal((await hit(redirects[0])).headers.get('location'),'https://products.test/list');
   assert.equal((await feed(a)).events.at(-1).kind,'click');
   await call('tracks/stop',{trackId},a.token);
   await hit(pixelUrl);
   assert.equal((await feed(a)).events.filter(e=>e.track===trackId).length,1);
   await call('tracks/delete',{trackId},a.token);
   assert.equal((await hit(redirects[0])).status,302);
   assert.equal((await feed(a)).events.filter(e=>e.track===trackId).length,0);
 });
 await t.test('expiry, unbinding and freeze',async()=>{
   await db.query("UPDATE challenges SET created=0");
   await db.query("UPDATE devices SET seen=1");
   await db.query("UPDATE tracks SET expires=0");
   await prune();assert.equal((await feed(a)).events.length,0);
   const more=await login('one@example.test');
   await call('unbind',{id:more.device},a.token);
   await call('me',{},more.token,401);
   await admin('freeze',{id:a.member});await call('me',{},a.token,401);
 });
});
