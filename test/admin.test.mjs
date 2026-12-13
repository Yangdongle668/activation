import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {TOTP} from 'otpauth';
import {createApp} from '../src/service.mjs';
test('admin setup without environment mail credentials',async t=>{
 const db=new PGlite();
 const sql=await readFile(new URL('../src/schema.sql',import.meta.url),'utf8');
 await db.exec(sql);
 const env={ADMIN_TOKEN:'a'.repeat(64),ADMIN_TOTP:'J'.repeat(32),APP_SECRET:'c'.repeat(64)};
 const sent=[];
 const send=async(config,to,code)=>{
  if(config.password==='incorrect')throw Object.assign(Error('secret'),{code:'EAUTH'});
  sent.push({config,to,code});
 };
 const server=createApp(db,env,null,send).app.listen(0,'127.0.0.1');
 await new Promise(r=>server.once('listening',r));
 t.after(async()=>{server.close();await db.close()});
 let cookie='';
 const post=async(path,body,status=200,token=env.ADMIN_TOKEN)=>{
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/v1/'+path,{
   method:'POST',headers:{'content-type':'application/json',cookie:token===env.ADMIN_TOKEN?cookie:'',authorization:'Bearer '+token},body:JSON.stringify(body)});
  if(path==='admin/login'&&status===200){
   const header=res.headers.get('set-cookie');
   for(const flag of ['HttpOnly','Secure','SameSite=Strict','Max-Age=1800'])assert.ok(header.includes(flag));
   cookie=header.split(';')[0];
  }
  const out=await res.json();assert.equal(res.status,status,path+' '+out.error);return out;
 };
 await t.test('login once, separate diagnostics, reject drift, replay and logged-out sessions',async()=>{
  const otp=new TOTP({secret:env.ADMIN_TOTP}),token=env.ADMIN_TOKEN;
  const auth=(value,status)=>post('admin/login',{token,otp:value},status);
  assert.equal((await post('admin/login',{token:'x'},401)).error,'ADMIN_TOKEN');
  assert.equal((await auth('123',401)).error,'ADMIN_OTP');
  assert.equal((await auth(otp.generate({timestamp:Date.now()-180000}),401)).error,'ADMIN_CLOCK');
  const old=otp.generate({timestamp:Date.now()-30000});
  await auth(old,200);
  await auth(old,401);
  await post('admin/overview',{});
  await post('admin/logout',{});
  await post('admin/overview',{},401);
  await auth(otp.generate(),200);
 });
 const email='member@example.org',smtp={host:'smtp.example.org',port:465,secure:true,user:'qa',password:'test-private-credential',from:'qa@example.org',to:email};
 await t.test('unconfigured service and rejected settings',async()=>{
  assert.equal((await post('admin/overview',{})).smtp,null);
  await post('auth/code',{email},503);
  await post('admin/smtpSave',smtp,401,'');
  await post('admin/smtpSave',{...smtp,secure:false},400);
  await post('admin/site',{reason:'qa',origin:'http://cloud.test',links:''},400);
  assert.equal(sent.length,0);
 });
 await t.test('test only, encrypted save, failure and credential reuse boundaries',async()=>{
  await post('admin/smtpTest',smtp);
  assert.equal((await post('admin/overview',{})).smtp,null);
  await post('admin/smtpSave',smtp);
  await db.exec(sql);
  assert.ok(!(await db.query('select secret from smtp_config')).rows[0].secret.includes(smtp.password));
  const overview=await post('admin/overview',{});
  assert.ok(!JSON.stringify(overview).includes(smtp.password));
  assert.equal(overview.smtp.password,undefined);
  await post('admin/smtpSave',{...smtp,host:'other.example.org',password:''},400);
  await post('admin/smtpSave',{...smtp,password:'incorrect'},502);
  await post('admin/smtpTest',{...smtp,password:''});
  await post('auth/code',{email});
  assert.equal(sent.at(-1).config.password,smtp.password);
  assert.match(sent.at(-1).code,/^\d{6}$/);
 });
 await t.test('live changes to public HTTPS origin without trusting request headers',async()=>{
  const user=await post('auth/verify',{email,code:sent.at(-1).code,installation:randomUUID()});
  const b={sendKey:randomUUID(),digest:'a'.repeat(64),pixel:true,links:[]};
  await post('tracks/reserve',b,503,user.token);
  await post('admin/site',{reason:'qa',origin:'https://cloud.example.org/',links:'shop.example.org'});
  const r=await post('tracks/reserve',b,200,user.token);
  assert.equal(new URL(r.pixelUrl).origin,'https://cloud.example.org');
  await post('admin/smtpSave',{...smtp,secure:false,port:587});
  assert.equal((await post('admin/overview',{})).smtp.port,587);
 });
});
