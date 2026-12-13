// Run after install.mjs. Uses an in-memory database only.
const {resolve,join}=require('node:path');
const {createRequire}=require('node:module');
const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
const {createHmac,randomBytes}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const base=resolve(process.argv[2]);
const load=createRequire(join(base,'package.json'));
load('ts-node').register({transpileOnly:true,project:join(base,'tsconfig.json')});
const {NestFactory}=load('@nestjs/core');
const {Module}=load('@nestjs/common');
const {ConfigService}=load('@nestjs/config');
const {PrismaService}=load('./src/prisma/prisma.service');
const {EmailTrackingService}=load('./src/modules/emails/email-tracking.service');
const {YoujianController}=load('./src/modules/emails/youjian.controller');
const {TransformInterceptor}=load('./src/common/interceptors/transform.interceptor');
const key=randomBytes(32).toString('hex'),another=randomBytes(32).toString('hex');
const db=new PGlite();
function adapt(conn){
  const query=(parts,...args)=>conn.query(parts.reduce((s,p,i)=>s+'$'+i+p),args.map(x=>String(x)));
  return {$executeRaw:query,$queryRaw:async(...params)=>(await query(...params)).rows,
    $transaction:fn=>db.transaction(tx=>fn(adapt(tx)))};
}
class TestModule{}
Module({controllers:[YoujianController],providers:[
  EmailTrackingService,{provide:PrismaService,useValue:adapt(db)},
  {provide:ConfigService,useValue:{get:k=>k==='YOUJIAN_TRACK_KEYS'?key+','+another:undefined}}
]})(TestModule);
async function main(){
  await db.exec(readFileSync(join(__dirname,'migration.sql'),'utf8'));
  const app=await NestFactory.create(TestModule,{logger:false,abortOnError:false});
  try{
    app.setGlobalPrefix('api');app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0,'127.0.0.1');
    const base=(await app.getUrl())+'/api/youjian';
    const token=randomBytes(16).toString('hex');
    const uri=base+'/o/'+token+'/'+createHmac('sha256',key).update(token).digest('hex')+'.gif';
    const events=(k,after=0)=>fetch(base+'/events?after='+after,{headers:{Authorization:'Bearer '+k}});
    assert.equal((await events('wrong')).status,401);
    assert.equal((await events(key,'abc')).status,400);
    await fetch(uri,{method:'HEAD'});
    await fetch(uri.replace(token,'0'.repeat(32)));
    assert.equal((await (await events(key)).json()).events.length,0);
    for(const ua of ['Mail reader','Mail reader','GoogleImageProxy','Apple Mail','curl']){
      const r=await fetch(uri,{headers:{'User-Agent':ua}});
      assert.equal(r.headers.get('content-type'),'image/gif');
      assert.ok((await r.arrayBuffer()).byteLength);
    }
    const feed=await (await events(key)).json();
    assert.equal(feed.service,'youjian-crm');
    assert.deepEqual(feed.events.map(e=>e.signal),['unconfirmed','proxy','prefetch','scanner']);
    assert.equal((await (await events(another)).json()).events.length,0);
    assert.equal((await (await events(key,feed.events.at(-1).seq)).json()).events.length,0);
    if(process.argv[3]){
      const {pathToFileURL}=require('node:url');
      const root=resolve(process.argv[3],'server/src');
      const {receipts}=await import(pathToFileURL(join(root,'receipts.js')));
      const {openStore}=await import(pathToFileURL(join(root,'store.js')));
      const s=openStore(':memory:');
      try{
        const owner='a'.repeat(64);
        s.run('INSERT INTO devices VALUES (?,0)',owner);
        s.run("INSERT INTO accounts(id,owner,address,name,config) VALUES('a',?,'a@example.test','QA','')",owner);
        const client=receipts(s,async(url,{headers})=>(await fetch(url.replace('https://crm.test/api/youjian',base),{headers})).json());
        await client.configure(owner,{crm:true,url:'https://crm.test',key,enabled:true});
        const id=require('node:crypto').randomUUID();
        const pixel=client.pixel(owner,id);
        assert.ok(pixel.startsWith('https://crm.test/api/youjian/o/'));
        s.run("INSERT INTO messages(id,account,thread,stamp,folder,subject,sender,recipient,plain,html,status,extra) VALUES(?,'a',?,0,'sent','','','','','','sent',?)",id,id,JSON.stringify({receipt:true,pixel}));
        await fetch(pixel.replace('https://crm.test/api/youjian',base));
        await client.poll(owner);await client.poll(owner);
        assert.equal(JSON.parse(s.one("SELECT extra FROM messages WHERE id=?",id).extra).opens,1);
        console.log('Desktop to CRM and back OK');
      }finally{s.close()}
    }
    console.log('CRM route, SQL, authentication, isolation and classification OK');
  }finally{await app.close();await db.close()}
}
main().catch(err=>{console.error(err);process.exitCode=1});
