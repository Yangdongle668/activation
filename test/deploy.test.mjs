import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const cwd=fileURLToPath(new URL('../',import.meta.url));
test('1Panel deployment requires no interactive settings and only publishes loopback HTTP 1763',()=>{
 const r=spawnSync(process.execPath,['init.mjs','--stdout'],{cwd,encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);
 const config=Object.fromEntries(r.stdout.trim().split(/\r?\n/).map(line=>line.split('=')));
 assert.deepEqual(Object.keys(config).sort(),['ADMIN_TOKEN','ADMIN_TOTP','APP_SECRET','DB_PASSWORD']);
 assert.match(config.ADMIN_TOTP,/^[A-Z2-7]{32}$/);
 assert.notEqual(config.ADMIN_TOKEN,config.APP_SECRET);
 if(spawnSync('docker',['compose','version']).status!==0)return;
 const dir=mkdtempSync(join(tmpdir(),'activation-'));
 try{
  const path=join(dir,'.env');
  writeFileSync(path,r.stdout,{mode:0o600});
  const env={...process.env};
  for(const key of [...Object.keys(config),'COMPOSE_FILE','DOMAIN','SMTP_URL','MAIL_FROM'])delete env[key];
  const result=spawnSync('docker',['compose','--env-file',path,'-f','compose.yaml','config','--format','json'],{cwd,env,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  const {services:s}=JSON.parse(result.stdout);
  assert.equal(s.db.ports,undefined);
  assert.equal(s.web,undefined);
  assert.equal(s.app.ports.length,1);
  assert.equal(s.app.ports[0].host_ip,'127.0.0.1');
  assert.equal(String(s.app.ports[0].published),'1763');
 }finally{rmSync(dir,{recursive:true,force:true})}
});
