import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const cwd=fileURLToPath(new URL('../',import.meta.url));
const available=spawnSync('docker',['compose','version']).status===0;
function init(proxy,domain='cloud.example.org'){
 const input=[domain,'smtp.example.org',proxy?'587':'465','qa@example.org',"a#@ %$'/?:+=",'qa@example.org',''].join('\n');
 return spawnSync(process.execPath,['init.mjs','--stdin',...(proxy?['--proxy']:[])],{cwd,input,encoding:'utf8'});
}
test('reject URLs in place of a hostname without creating credentials',()=>{
 const r=init(false,'https://example.org/');
 assert.notEqual(r.status,0);assert.equal(r.stdout,'');
});
for(const proxy of [false,true])test(proxy?'local proxy 1763':'public HTTPS 1763',()=>{
 const r=init(proxy);
 assert.equal(r.status,0,r.stderr);
 const config=Object.fromEntries(r.stdout.trim().split(/\r?\n/).map(line=>line.split('=')));
 assert.equal(decodeURIComponent(new URL(config.SMTP_URL).password),"a#@ %$'/?:+=");
 assert.equal(new URL(config.SMTP_URL).protocol,proxy?'smtp:':'smtps:');
 assert.match(config.ADMIN_TOTP,/^[A-Z2-7]{32}$/);
 assert.notEqual(config.ADMIN_TOKEN,config.APP_SECRET);
 if(!available)return;
 const dir=mkdtempSync(join(tmpdir(),'activation-'));
 try{
  const path=join(dir,'.env');
  writeFileSync(path,r.stdout,{mode:0o600});
  const env={...process.env};
  for(const key of [...Object.keys(config),'COMPOSE_FILE','PUBLIC_SUFFIX','WEB_PORT','COMPOSE_PROFILES'])delete env[key];
  const args=['compose','--env-file',path,'-f','compose.yaml',...(proxy?['-f','compose.proxy.yaml']:[]),'config','--format','json'];
  const result=spawnSync('docker',args,{cwd,env,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  const {services:s}=JSON.parse(result.stdout);
  assert.equal(s.db.ports,undefined);
  assert.equal(s.app.environment.PUBLIC_ORIGIN,'https://cloud.example.org'+(proxy?'':':1763'));
  if(proxy){
   assert.equal(s.web,undefined);
   assert.equal(s.app.ports[0].host_ip,'127.0.0.1');
   assert.equal(String(s.app.ports[0].published),'1763');
  }else{
   assert.equal(s.app.ports,undefined);
   assert.deepEqual(s.web.ports.map(p=>Number(p.published)).sort((a,b)=>a-b),[80,1763]);
  }
 }finally{rmSync(dir,{recursive:true,force:true})}
});
