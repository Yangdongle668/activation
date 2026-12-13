import nodemailer from 'nodemailer';
export const domain=/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
export function legacy(env){
 if(!env.SMTP_URL||!env.MAIL_FROM)return null;
 try{
  const u=new URL(env.SMTP_URL),secure=u.protocol==='smtps:';
  if(!['smtp:','smtps:'].includes(u.protocol)||u.search||u.hash)return null;
  return {host:u.hostname,port:Number(u.port||(secure?465:587)),secure,user:decodeURIComponent(u.username),password:decodeURIComponent(u.password),from:env.MAIL_FROM};
 }catch{return null}
}
export async function deliver(config,to,code){
 const {host,port,secure,user,password,from}=config;
 const smtp=nodemailer.createTransport({
  host,port,secure,requireTLS:true,tls:{servername:host,rejectUnauthorized:true},
  connectionTimeout:20000,greetingTimeout:20000,socketTimeout:30000,
  auth:{user,pass:password},disableFileAccess:true,disableUrlAccess:true
 });
 const result=await smtp.sendMail({from,to,subject:code?'邮笺会员登录验证码':'邮笺 · 发件测试',
  text:code?'本次验证码为 '+code+'，五分钟内有效。请勿转发。若非本人操作，请忽略。':'这是一封来自邮笺管理后台的发件测试邮件。'});
 if(!result.accepted.length)throw Error('not accepted');
}
