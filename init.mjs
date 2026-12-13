import {writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
const hex=()=>randomBytes(32).toString('hex');
const otp=Array.from(randomBytes(32),b=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[b&31]).join('');
writeFileSync('.env',[
 'DOMAIN=','SMTP_URL=','MAIL_FROM=','LINK_HOSTS=',
 'DB_PASSWORD='+hex(),'APP_SECRET='+hex(),'ADMIN_TOKEN='+hex(),'ADMIN_TOTP='+otp,''
].join('\n'),{flag:'wx',mode:0o600});
console.log('Created .env. Set DOMAIN, SMTP_URL, MAIL_FROM and optional LINK_HOSTS before starting.');
