import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {createApp} from './service.mjs';
const env=process.env;
for(const k of ['DATABASE_URL','APP_SECRET','ADMIN_TOKEN','ADMIN_TOTP'])
  if(!env[k])throw Error('Missing '+k);
const pool=new pg.Pool({connectionString:env.DATABASE_URL,max:12,statement_timeout:10000});
await pool.query(await readFile(new URL('./schema.sql',import.meta.url),'utf8'));
const db={
 async query(sql,args){return pool.query(sql,args)},
 async transaction(fn){
  const c=await pool.connect();
  try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result}
  catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }
};
const {app,prune}=createApp(db,env);
await prune();
setInterval(()=>prune().catch(()=>console.error('retention failed')),600000).unref();
const server=app.listen(Number(env.PORT||8080),env.HOST||'127.0.0.1',()=>console.log('Youjian V2 ready'));
process.once('SIGTERM',()=>server.close(()=>pool.end()));
