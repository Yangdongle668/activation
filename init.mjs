import {writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
const hex=()=>randomBytes(32).toString('hex');
const otp=Array.from(randomBytes(32),b=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[b&31]).join('');
const config=[
 'DB_PASSWORD='+hex(),'APP_SECRET='+hex(),'ADMIN_TOKEN='+hex(),'ADMIN_TOTP='+otp,''
].join('\n');
if(process.argv.includes('--stdout'))process.stdout.write(config);
else writeFileSync('.env',config,{flag:'wx',mode:0o600});
