const $=id=>document.getElementById(id);
let offset=0,busy=false,timer;
const date=t=>Number(t)?new Date(Number(t)).toLocaleString():'—';
async function req(op,b={}){
 const r=await fetch('/v1/admin/'+op,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});
 if(!r.ok)await explain(r);
 return r.json()
}
async function explain(r){
 const {error}=await r.json().catch(()=>({}));
 if(error==='ADMIN_SESSION'&&!$('work').hidden){
  location.replace('/admin/?expired=1');
  throw Error('会话已过期');
 }
 throw Error(({SMTP_INPUT:'请核对 SMTP 主机名、加密方式和账号。',SMTP_PASSWORD:'首次配置或更换主机、账号、端口时需填写密码。',SMTP_AUTH:'登录失败，请核对 SMTP 账号和授权码。',SMTP_FAILED:'发件失败，请检查服务器、TLS 证书、网络和发件地址。',EMAIL:'邮箱地址格式错误。',SITE:'请填写 HTTPS 根地址及有效的目标域名，目标不能是本站。',ADMIN_TOKEN:'后台访问令牌不匹配。请核对当前 app 容器的 ADMIN_TOKEN。',ADMIN_OTP:'令牌正确。请使用邮笺的 6 位动态码，核对绑定和自动时间。',ADMIN_CLOCK:'验证码与服务器时间有偏差，请校准手机和服务器时间。',ADMIN_USED:'这个验证码已经用过，请等下一组数字刷新再登录。',ADMIN_SESSION:'未收到登录会话。请通过 HTTPS 访问并允许本站 Cookie。',RATE_LIMIT:'尝试过于频繁，请等待一分钟。'})[error]||'操作失败，请核对输入和登录状态。');
}
async function run(fn){if(busy)return;busy=true;$('msg').textContent='';try{await fn()}catch(e){$('msg').textContent=e.message;window.scrollTo(0,0)}finally{busy=false}}
function row(box,label,items=[]){
 const line=document.createElement('div'),text=document.createElement('span');text.textContent=label;line.className='line';line.append(text);
 for(const [name,action] of items){const b=document.createElement('button');b.textContent=name;b.onclick=()=>run(action);line.append(b)}
 $(box).append(line)
}
async function load(){
 const {stats,members,audit,config,smtp}=await req('overview',{offset});
 const site=$('site').elements,mail=$('smtp').elements;
 if(!$('site').dataset.dirty){
  site.origin.value=config.public_origin||(location.protocol==='https:'?location.origin:'');
  site.links.value=config.link_hosts;
 }
 $('siteState').textContent=config.public_origin?'已配置':'待保存';
 $('mailState').textContent=smtp?'已启用':'待配置';
 if(!$('smtp').dataset.dirty){
  for(const k of ['host','port','user','from'])mail[k].value=smtp?.[k]??(k==='port'?465:'');
  mail.password.value='';
  mail.password.placeholder=smtp?'留空沿用，变更账号或服务器需重填':'输入密码或授权码';
 }
 $('exit').hidden=false;$('login').hidden=true;$('work').hidden=false;
 $('stats').textContent='会员 '+stats.members+'　　追踪中 '+stats.tracks+'　　事件 '+stats.events;
 $('members').replaceChildren();$('history').replaceChildren();
 for(const m of members)row('members',m.email+' · '+m.plan+' · '+date(m.expires)+' · '+m.id,[
 ['开通或续期',()=>change('grant',{id:m.id,days:Number(prompt('增加会员天数')),requestId:crypto.randomUUID()})],
 [m.frozen?'解冻':'冻结',()=>change(m.frozen?'restore':'freeze',{id:m.id})]]);
 $('prev').disabled=!offset;$('next').disabled=members.length<100;
 for(const a of audit)row('history',date(a.stamp)+' · '+a.action+' · '+a.subject+' · '+a.reason);
 const f=$('settings').elements;f.monthly.value=config.monthly;f.trial.value=config.trial;f.active.checked=config.active;
}
async function change(op,b){
 const reason=prompt('确认操作，请填写原因（至少两个字）');if(!reason)return;
 const data=await req(op,{...b,reason});
 if(data.codes)$('codes').textContent=data.codes.join('\n');
 await load()
}
for(const id of ['site','smtp'])$(id).oninput=()=>{$(id).dataset.dirty='1'};
$('site').onsubmit=e=>{
 e.preventDefault();
 const f=e.target.elements;
 run(async()=>{
  await req('site',{origin:f.origin.value,links:f.links.value,reason:'更新网站和追踪域名'});
  delete $('site').dataset.dirty;
  await load();
  $('siteState').textContent='已保存';
 });
};
$('smtp').onsubmit=e=>{
 e.preventDefault();
 const op=e.submitter?.value||'smtpTest',form=e.target;
 const data=Object.fromEntries(new FormData(form));
 data.port=Number(data.port);data.secure=data.port===465;
 run(async()=>{
  const status=$('mailResult');
  status.textContent='正在发送测试邮件…';
  const buttons=form.querySelectorAll('button,input,select');
  for(const button of buttons)button.disabled=true;
  try{
   await req(op,data);
   const saved=op==='smtpSave';
   status.textContent=saved?'邮件服务器已接受测试邮件，新配置已启用。':'邮件服务器已接受测试邮件，配置尚未保存。';
   if(saved){
    form.elements.password.value='';
    delete form.dataset.dirty;
    await load();
   }
  }catch(err){status.textContent=err.message+' 未更改已保存的配置。'}
  finally{for(const button of buttons)button.disabled=false}
 });
};
$('login').onsubmit=e=>{
 e.preventDefault();
 run(async()=>{
  const token=$('key').value.trim().replace(/^ADMIN_TOKEN\s*=\s*/i,'').replace(/\s/g,'');
  const otp=$('otp').value.normalize('NFKC').replace(/[\s\u200b-\u200f]/g,'');
  if(!/^[a-f0-9]{64}$/.test(token))throw Error('后台访问令牌应是 64 位小写字母和数字，请复制 ADMIN_TOKEN 的完整值。');
  if(!/^\d{6}$/.test(otp))throw Error('请输入验证器中邮笺账户的 6 位数字。');
  $('enter').disabled=true;
  try{
   const {lifetime}=await req('login',{token,otp});
   $('key').value='';
   clearTimeout(timer);
   timer=setTimeout(()=>location.replace('/admin/?expired=1'),lifetime);
   await load();
  }finally{
   $('enter').disabled=false;
   $('otp').value='';
   if(!$('login').hidden)$('otp').focus();
  }
 });
};
$('settings').onsubmit=e=>{e.preventDefault();const f=e.target.elements;run(()=>change('settings',{monthly:+f.monthly.value,trial:+f.trial.value,active:f.active.checked}))};
$('issue').onsubmit=e=>{e.preventDefault();const f=e.target.elements;run(()=>change('issue',{count:+f.count.value,days:+f.days.value}))};
$('revoke').onclick=()=>run(()=>change('revoke',{code:prompt('要作废的兑换码')}));
$('prev').onclick=()=>{offset=Math.max(0,offset-100);run(load)};
$('next').onclick=()=>{offset+=100;run(load)};
$('exit').onclick=async()=>{try{await req('logout')}finally{location.replace('/admin/')}};
if(location.search==='?expired=1')$('msg').textContent='管理会话已到期，请重新登录。';
else fetch('/v1/admin/session').then(r=>r.json()).then(({lifetime})=>{
 if(lifetime>0&&!busy&&!$('login').hidden){
  timer=setTimeout(()=>location.replace('/admin/?expired=1'),lifetime);
  run(load);
 }
}).catch(()=>{});
