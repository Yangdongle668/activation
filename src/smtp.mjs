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
 const link=code&&typeof code==='object'?code:null;
 const action=link?.kind==='reset'?'重设会员密码':'激活邮笺会员';
 const result=link?await smtp.sendMail({from,to,subject:'邮笺 · '+action,
  text:action+'，请在 30 分钟内打开以下一次性链接：\n'+link.url+'\n若非本人操作请忽略，请勿转发。',
  html:'<div style="max-width:520px;margin:auto;padding:32px;color:#182b44;font:16px/1.8 sans-serif"><b style="color:#365fce">邮笺 · 会员服务</b><h2>'+action+'</h2><p>请在 30 分钟内打开链接并设置会员密码。链接仅可使用一次。</p><p><a style="display:inline-block;padding:10px 24px;border-radius:10px;background:#235ddd;color:white;text-decoration:none" href="'+link.url+'">'+action+'</a></p><p style="font-size:13px;color:#54677d">请勿转发此邮件。若非本人操作，请忽略。</p></div>'
 }):await smtp.sendMail({from,to,subject:code?'邮笺会员登录验证码':'邮笺 · 发件测试',
  text:code?'本次验证码为 '+code+'，五分钟内有效。请勿转发。若非本人操作，请忽略。':'这是一封来自邮笺管理后台的发件测试邮件。'});
 if(!result.accepted.length)throw Error('not accepted');
}
