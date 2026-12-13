import qr from 'qrcode-terminal';
import {TOTP} from 'otpauth';
const secret=process.env.ADMIN_TOTP;
if(!/^[A-Z2-7]{32,}$/.test(secret||''))throw Error('Missing ADMIN_TOTP');
const uri=new TOTP({secret,issuer:'Youjian',label:'Activation Admin',algorithm:'SHA1',digits:6,period:30}).toString();
console.log('Microsoft Authenticator → 添加账户 → 其他账户。此二维码等同于验证器密钥，请勿分享或截图。');
qr.generate(uri,{small:true},output=>{
 const lines=output.trimEnd().split('\n');
 const border='█'.repeat(lines[0].length+8);
 console.log([border,border,...lines.map(line=>'████'+line+'████'),border,border].join('\n'));
});
console.log('服务器 UTC 时间',new Date().toISOString());
