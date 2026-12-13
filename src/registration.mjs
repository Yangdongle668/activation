import {randomBytes,randomUUID,scrypt} from 'node:crypto';
import {promisify} from 'node:util';
const derive=promisify(scrypt);
async function passwordHash(password,salt=randomBytes(16).toString('hex')){
 const hash=await derive(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024});
 return salt+':'+hash.toString('hex');
}
export function registration(app,{db,gate,seal,open,mac,one,rows,check,fail,emailOf,fallback,smtpConfig,mail,send,eq}){
 const linkGate=gate(8,600000);
 async function issue(email,kind){
  const h=mac('email:'+email);
  const cfg=await one(db,'SELECT public_origin FROM settings WHERE id=1');
  const origin=cfg.public_origin||fallback;
  if(!origin)fail(503,'SITE_REQUIRED');
  const smtp=mail?null:await smtpConfig(db);
  if(!mail&&!smtp)fail(503,'MAIL_FAILED');
  const now=Date.now(),expires=now+1800000;
  const token=Buffer.from(seal({type:'account',kind,expires,nonce:randomBytes(24).toString('hex')}),'base64').toString('base64url');
  const digest=mac('activate:'+token);
  const result=await one(db,`INSERT INTO activation_links VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(email_hash) DO UPDATE SET kind=$3,digest=$4,created=$5,expires=$6
    WHERE activation_links.created<$7 RETURNING digest`,h,seal(email),kind,digest,now,expires,now-60000);
  if(!result)fail(429,'WAIT');
  const data={kind,url:origin+'/activate#'+token};
  try{if(mail)await mail(email,data);else await send(smtp,email,data)}
  catch{await rows(db,'DELETE FROM activation_links WHERE digest=$1',digest);fail(502,'MAIL_FAILED')}
 }
 for(const op of ['register','reset'])app.post('/v1/auth/'+op,linkGate,async(req,res)=>{
  const email=emailOf(req.body||{}),h=mac('email:'+email);
  const m=await one(db,'SELECT frozen FROM members WHERE email_hash=$1',h);
  if((op==='register'&&!m)||(op==='reset'&&m&&!m.frozen))await issue(email,op);
  res.json({ok:true});
 });
 app.post('/v1/auth/activate',gate(20,600000),async(req,res)=>{
  const {token,password}=req.body||{};
  check(typeof token==='string'&&/^[a-zA-Z0-9_-]{80,512}$/.test(token),'LINK');
  check(typeof password==='string'&&password.trim().length>=10&&password.length<=128,'PASSWORD');
  let payload;
  try{payload=open(Buffer.from(token,'base64url').toString('base64'))}catch{fail(400,'LINK')}
  check(payload.type==='account'&&payload.expires>Date.now(),'LINK');
  const digest=mac('activate:'+token);
  check(await one(db,'SELECT 1 FROM activation_links WHERE digest=$1',digest),'LINK');
  const hash=await passwordHash(password);
  await db.transaction(async c=>{
    const link=await one(c,'DELETE FROM activation_links WHERE digest=$1 AND expires>$2 RETURNING *',digest,Date.now());
    check(link&&link.kind===payload.kind,'LINK');
    if(link.kind==='register'){
      check(await one(c,'INSERT INTO members(id,email_hash,email,created,password_hash) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id',randomUUID(),link.email_hash,link.email,Date.now(),hash),'LINK');
    }else{
      const member=await one(c,'UPDATE members SET password_hash=$1 WHERE email_hash=$2 AND NOT frozen RETURNING id',hash,link.email_hash);
      check(member,'LINK');
      await rows(c,'DELETE FROM devices WHERE owner=$1',member.id);
    }
    await rows(c,'DELETE FROM challenges WHERE email_hash=$1',link.email_hash);
  });
  res.json({ok:true,kind:payload.kind});
 });
 return {issue,verifyPassword:async function(h,password){
  check(typeof password==='string'&&password.length>0&&password.length<=128,'LOGIN');
  const m=await one(db,'SELECT password_hash FROM members WHERE email_hash=$1',h);
  const candidate=await passwordHash(password,m?.password_hash?.split(':')[0]);
  if(!m?.password_hash||!eq(candidate,m.password_hash))fail(401,'LOGIN');
  return candidate;
 }};
}
