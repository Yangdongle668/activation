import pg from 'pg';
import nodemailer from 'nodemailer';
import {readFile} from 'node:fs/promises';
import {createApp} from './service.mjs';
const env=process.env;
for(const k of ['DATABASE_URL','PUBLIC_ORIGIN','APP_SECRET','ADMIN_TOKEN','ADMIN_TOTP','SMTP_URL','MAIL_FROM'])
  if(!env[k])throw Error('Missing '+k);
if(!/^smtps?:/.test(env.SMTP_URL))throw Error('SMTP URL required');
const url=new URL(env.SMTP_URL);
if(url.search||url.hash)throw Error('SMTP options are not supported');
const secure=url.protocol==='smtps:';
const port=Number(url.port||(secure?465:587));
if(port===465&&!secure)throw Error('Use smtps for port 465');
const smtp=nodemailer.createTransport({
 host:url.hostname,port,secure,requireTLS:true,tls:{servername:url.hostname,rejectUnauthorized:true},
 connectionTimeout:20000,greetingTimeout:20000,socketTimeout:30000,
 auth:{user:decodeURIComponent(url.username),pass:decodeURIComponent(url.password)},
 disableFileAccess:true,disableUrlAccess:true
});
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
const {app,prune}=createApp(db,env,async(to,code)=>{
 const result=await smtp.sendMail({from:env.MAIL_FROM,to,subject:'邮笺会员登录验证码',text:'本次验证码为 '+code+'，五分钟内有效。请勿转发。若非本人操作，请忽略。'});
 if(!result.accepted.length)throw Error('not delivered');
});
await prune();
setInterval(()=>prune().catch(()=>console.error('retention failed')),600000).unref();
const server=app.listen(Number(env.PORT||8080),env.HOST||'127.0.0.1',()=>console.log('Youjian V2 ready'));
process.once('SIGTERM',()=>server.close(()=>pool.end()));
