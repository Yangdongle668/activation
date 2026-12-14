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
 throw Error(({WAIT:'请在上次发信一分钟后再重试。',MAIL_FAILED:'发送失败，请检查发件邮箱设置。',SMTP_INPUT:'请核对 SMTP 主机名、加密方式和账号。',SMTP_PASSWORD:'首次配置或更换主机、账号、端口时需填写密码。',SMTP_AUTH:'登录失败，请核对 SMTP 账号和授权码。',SMTP_FAILED:'发件失败，请检查服务器、TLS 证书、网络和发件地址。',EMAIL:'邮箱地址格式错误。',SITE:'请填写 HTTPS 根地址及有效的目标域名，目标不能是本站。',ADMIN_TOKEN:'后台访问令牌不匹配。请核对当前 app 容器的 ADMIN_TOKEN。',ADMIN_OTP:'令牌正确。请使用邮笺的 6 位动态码，核对绑定和自动时间。',ADMIN_CLOCK:'验证码与服务器时间有偏差，请校准手机和服务器时间。',ADMIN_USED:'这个验证码已经用过，请等下一组数字刷新再登录。',ADMIN_SESSION:'未收到登录会话。请通过 HTTPS 访问并允许本站 Cookie。',RATE_LIMIT:'尝试过于频繁，请等待一分钟。'})[error]||'操作失败，请核对输入和登录状态。');
}
async function run(fn){if(busy)return;busy=true;$('msg').textContent='';try{await fn()}catch(e){if($('drawer').open)$('detailError').textContent=e.message;else{$('msg').textContent=e.message;window.scrollTo(0,0)}}finally{busy=false}}
function row(box,label,items=[]){
 const line=document.createElement('div'),text=document.createElement('span');text.textContent=label;line.className='line';line.append(text);
 for(const [name,action] of items){const b=document.createElement('button');b.textContent=name;b.onclick=()=>run(action);line.append(b)}
 $(box).append(line)
}
async function load(){
 const overview=await req('overview');const {config,smtp}=overview;
 if(!$('relay').dataset.dirty)fillRelay(overview.relay);
 const site=$('site').elements,mail=$('smtp').elements;
 if(!$('site').dataset.dirty){
  site.origin.value=config.public_origin||(location.protocol==='https:'?'https://'+location.hostname:'');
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
 dashboard(overview);
 const f=$('settings').elements;f.monthly.value=config.monthly;f.trial.value=config.trial;f.active.checked=config.active;
 await renderPage();
}
let tab='home';
const actions={resend:'重发激活邮件',cancelInvite:'撤销激活链接',grant:'开通或续期 VIP',endPlan:'提前结束权益',freeze:'冻结会员',restore:'解除冻结',signout:'退出全部设备',unbind:'解绑设备',settings:'修改权益策略',issue:'签发兑换码',revoke:'作废兑换码',site:'更新网站',smtpSave:'更新发件邮箱',smtpTest:'发件测试',note:'更新备注'};
const plans={trial:'试用',free:'免费',vip:'VIP'};
function el(tag,text,cls){
 const n=document.createElement(tag);if(text!==undefined)n.textContent=text;
 if(cls)n.className=cls;return n;
}
function button(title,fn,cls='secondary'){
 const n=el('button',title,cls);n.type='button';n.onclick=()=>run(fn);return n;
}
function navigate(next,filter='all'){
 tab=next;offset=0;$('filter').value=filter;$('q').value='';
 return renderPage();
}
async function renderPage(){
 for(const n of document.querySelectorAll('[data-tab]')){
  const active=n.dataset.tab===tab;n.setAttribute('aria-pressed',String(active));
  if(active)$('title').textContent=n.textContent;
 }
 for(const id of ['home','config','vouchers'])$(id).hidden=tab!==id;
 const table=['members','vouchers','audit'].includes(tab);
 $('listing').hidden=!table;if(!table)return;
 $('filter').hidden=tab!=='members';
 $('q').placeholder=tab==='members'?'输入完整邮箱或会员 ID':tab==='audit'?'操作英文名或会员 ID':'兑换码末六位';
 const {items,more}=await req(tab,{filter:$('filter').value,q:$('q').value,offset});
 const records=$('records');records.replaceChildren();
 function add(values,head=false){
  const tr=el('tr');
  for(const value of values){const cell=el(head?'th':'td');cell.append(value instanceof Node?value:document.createTextNode(String(value??'—')));tr.append(cell)}
  records.append(tr);
 }
 if(tab==='members'){
  const pending=$('filter').value==='pending';
  add(pending?['会员邮箱','申请时间','链接到期','状态','操作']:['会员邮箱','权益','已绑设备','本月追踪','到期时间','最近在线',''],true);
  for(const m of items){
   if(m.pending){
    const tools=el('div');
    tools.append(button('重发',()=>change('resend',{ref:m.ref},m.email)),button('撤销',()=>change('cancelInvite',{ref:m.ref},m.email)));
    add([m.email,date(m.created),date(m.expires),'等待本人激活',tools]);
   }
   else add([m.email,el('span',m.frozen?'已冻结':plans[m.plan],m.frozen?'pill danger':'pill'),m.bound+' / '+m.limit,m.used,date(m.expires),date(m.seen),button('详情',()=>detail(m.id))]);
  }
 }else if(tab==='vouchers'){
  add(['兑换码尾号','会员天数','截止日期','状态','兑换人'],true);
  for(const v of items)add(['•••• '+v.suffix,v.days,date(v.expires),v.used_by?'已兑换':v.revoked?'已作废':Number(v.expires)<Date.now()?'已过期':'可使用',v.used_by?button('查看会员',()=>detail(v.used_by)):'—']);
 }else{
  add(['时间','操作','对象 / 数量','原因'],true);
  for(const a of items)add([date(a.stamp),actions[a.action]||a.action,a.subject||'—',a.reason]);
 }
 if(!items.length)add(['暂无匹配记录']);
 $('prev').disabled=offset===0;$('next').disabled=!more;$('page').textContent='第 '+(1+offset/20)+' 页';
}
for(const n of document.querySelectorAll('[data-tab]'))n.onclick=()=>run(()=>navigate(n.dataset.tab));
$('reload').onclick=()=>run(load);
$('filter').onchange=()=>run(()=>{offset=0;return renderPage()});
$('search').onsubmit=e=>{e.preventDefault();run(()=>{offset=0;return renderPage()})};
$('dismiss').onclick=()=>$('drawer').close();
async function detail(id){
 const m=await req('detail',{id}),box=$('detail');box.replaceChildren();$('detailError').textContent='';
 const act=(op,extra={})=>change(op,{id,...extra},m.email);
 box.append(el('strong','会员档案'),el('h2',m.email),el('small',id),
  el('p',(m.frozen?'冻结中 · ':'')+plans[m.plan]+'会员　到期 '+date(m.expires)),
  el('p','注册 '+date(m.created)+'　·　本月追踪 '+m.usage.used+' 封'),
  button('开通或续期',()=>act('grant',{requestId:crypto.randomUUID()}),'primary'),
  button(m.frozen?'解除冻结':'冻结会员',()=>act(m.frozen?'restore':'freeze')));
 if(m.plan!=='free')box.append(button('结束权益',()=>act('endPlan')));
 box.append(el('h3','登录设备　'+m.devices.length+' / '+m.limit));
 for(const d of m.devices){
  const line=el('div',undefined,'line');
  line.append(el('span',d.name+' · '+date(d.seen)),button('解绑',()=>act('unbind',{device:d.id})));box.append(line);
 }
 if(m.devices.length)box.append(button('退出全部设备',()=>act('signout')));
 else box.append(el('p','暂无在线设备'));
 box.append(el('h3','内部备注'));
 const note=el('textarea');note.maxLength=1000;note.value=m.note;note.placeholder='仅管理员可见，请勿填写密码或授权码';
 box.append(note,button('保存备注',async()=>{await req('note',{id,note:note.value,reason:'更新会员备注'});await load();await detail(id)}));
 box.append(el('h3','权益变动'));
 for(const g of m.grants)box.append(el('p',date(g.stamp)+' · '+({manual:'人工开通',trial:'试用',voucher:'兑换码',redeem:'兑换码'}[g.kind]||g.kind)+' +'+g.days+' 天'));
 if(!m.grants.length)box.append(el('p','暂无开通记录'));
 box.append(el('h3','最近管理记录'));
 for(const a of m.audit)box.append(el('p',date(a.stamp)+' · '+(actions[a.action]||a.action)+' · '+a.reason));
 if(!$('drawer').open)$('drawer').showModal();
}
function ask(op,subject){
 const modal=$('confirm'),form=$('action');
 form.reset();$('daysBox').hidden=op!=='grant';
 $('actionTitle').textContent=actions[op];
 $('impact').textContent=(subject||'')+' '+({freeze:'立即退出全部设备并暂停该账号追踪。',signout:'所有设备需要重新登录。',endPlan:'立即切换为免费权益，原有邮件仍保留。',unbind:'所选设备将失去会员会话。',issue:'明文只展示一次，请及时保存。'}[op]||'此操作将写入日志。');
 return new Promise(resolve=>{
  modal.onclose=()=>resolve(null);
  $('cancel').onclick=()=>modal.close();
  form.onsubmit=e=>{e.preventDefault();const reason=form.elements.reason.value.trim();if(reason.length<2)return;resolve({reason,...(op==='grant'?{days:+form.elements.days.value}:{})});modal.close()};
  modal.showModal();
 });
}
async function change(op,b,subject){
 const fields=await ask(op,subject);if(!fields)return;
 const data=await req(op,{...b,...fields});
 if(data.codes)$('codes').textContent=data.codes.join('\n');
 await load();
 if(b.id&&$('drawer').open)await detail(b.id);
}
function dashboard({stats,trend,now,config,smtp,audit}){
 $('nav').hidden=false;
 for(const id of ['stats','trend','todo','history','checklist'])$(id).replaceChildren();
 if(!config.public_origin||!smtp)$('checklist').append(button('完成服务配置　·　'+(!config.public_origin?'设置公网地址':'设置发件邮箱')+'　→',()=>navigate('config')));
 for(const [title,k,f] of [['全部会员','members','all'],['VIP 会员','vip','vip'],['试用中','trial','trial'],['有效追踪','tracks'],['近七日打开与点击信号','signals']]){
   const n=f?button('',()=>navigate('members',f),'metric'):el('div',undefined,'metric');
   n.append(el('span',title),el('b',stats[k]));$('stats').append(n);
 }
 for(const [title,k,f] of [['七天内到期','soon','soon'],['待激活邮箱','pending','pending'],['冻结会员','frozen','frozen'],['未兑换的有效码','vouchers']]){
   const n=button('',()=>f?navigate('members',f):navigate('vouchers'),'todoItem');n.append(el('span',title),el('strong',stats[k]+'　›'));$('todo').append(n);
 }
 const day=86400000,top=Math.max(1,...trend.map(t=>Number(t.total)));
 for(let i=6;i>=0;i--){
  const bucket=Math.floor(now/day)-i,v=Number(trend.find(t=>Number(t.bucket)===bucket)?.total||0);
  const bar=el('div'),svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('width','24');svg.setAttribute('height',String(3+112*v/top));
  bar.append(el('b',v),svg,el('small',new Date(bucket*day).toISOString().slice(5,10)));$('trend').append(bar);
 }
 for(const a of audit)row('history',date(a.stamp)+'　'+(actions[a.action]||a.action)+'　'+a.reason);
 if(!audit.length)$('history').append(el('p','暂无操作记录'));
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
$('prev').onclick=()=>run(()=>{offset=Math.max(0,offset-20);return renderPage()});
$('next').onclick=()=>run(()=>{offset+=20;return renderPage()});
$('exit').onclick=async()=>{try{await req('logout')}finally{location.replace('/admin/')}};
if(location.search==='?expired=1')$('msg').textContent='管理会话已到期，请重新登录。';
else fetch('/v1/admin/session').then(r=>r.json()).then(({lifetime})=>{
 if(lifetime>0&&!busy&&!$('login').hidden){
  timer=setTimeout(()=>location.replace('/admin/?expired=1'),lifetime);
  run(load);
 }
}).catch(()=>{});

function fillRelay(r){
 const f=$('relay').elements;
 f.base.value=r?.base||'';f.token.value='';f.clear.checked=false;
 f.token.placeholder=r?.hasToken?'已保存，地址不变时可留空':'可选';
}
$('relay').oninput=()=>$('relay').dataset.dirty='1';
$('relay').onsubmit=e=>{e.preventDefault();run(async()=>{
 const f=e.target.elements;
 const result=await req('relaySave',{base:f.base.value,token:f.token.value,clear:f.clear.checked});
 fillRelay(result);delete e.target.dataset.dirty;
 $('relayStatus').textContent=result.base?'已保存中转地址，请在客户端测试翻译。':'翻译中转已停用。';
})};
