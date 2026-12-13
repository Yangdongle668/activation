import {writeFileSync,readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
const hex=()=>randomBytes(32).toString('hex');
const otp=Array.from(randomBytes(32),b=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[b&31]).join('');
const interactive=process.argv.includes('--stdin');
const proxy=process.argv.includes('--proxy');
const [domain='',host='',port='',user='',password='',from='',links='']=interactive
  ?readFileSync(0,'utf8').split(/\r?\n/):[];
const dns=/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
function check(ok,label){if(!ok)throw Error('请检查'+label+'，未写入配置')}
let smtp='';
if(interactive){
  check(dns.test(domain),'公网域名');
  check(dns.test(host),'SMTP 主机名');
  check(['465','587'].includes(port),'SMTP 端口');
  check(user&&password,'SMTP 账号和密码');
  check(/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/i.test(from),'发件地址');
  check(!links||links.split(',').every(x=>dns.test(x)),'链接域名列表');
  const enc=x=>encodeURIComponent(x).replaceAll("'","%27");
  smtp=(port==='465'?'smtps':'smtp')+'://'+enc(user)+':'+enc(password)+'@'+host+':'+port;
}
const config=[
 'DOMAIN='+domain.toLowerCase(),'SMTP_URL='+smtp,'MAIL_FROM='+from,'LINK_HOSTS='+links.toLowerCase(),
 ...(proxy?['COMPOSE_FILE=compose.yaml:compose.proxy.yaml']:['WEB_PORT=1763','PUBLIC_SUFFIX=:1763']),
 'DB_PASSWORD='+hex(),'APP_SECRET='+hex(),'ADMIN_TOKEN='+hex(),'ADMIN_TOTP='+otp,''
].join('\n');
if(interactive)process.stdout.write(config);
else writeFileSync('.env',config,{flag:'wx',mode:0o600});
