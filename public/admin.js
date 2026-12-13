const $=id=>document.getElementById(id);
let key='',offset=0,busy=false;
const date=t=>Number(t)?new Date(Number(t)).toLocaleString():'—';
async function req(op,b={}){
 const r=await fetch('/v1/admin/'+op,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+key,'x-otp':$('otp').value},body:JSON.stringify(b)});
 if(r.status===401){$('otp').value=prompt('请输入当前动态验证码')||'';if($('otp').value)return reqOnce(op,b)}
 if(!r.ok)throw Error('操作未完成，请检查输入及验证信息。');
 return r.json()
}
async function reqOnce(op,b){const r=await fetch('/v1/admin/'+op,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+key,'x-otp':$('otp').value},body:JSON.stringify(b)});if(!r.ok)throw Error('验证失败或操作受限');return r.json()}
async function run(fn){if(busy)return;busy=true;$('msg').textContent='';try{await fn()}catch(e){$('msg').textContent=e.message;window.scrollTo(0,0)}finally{busy=false}}
function row(box,label,items=[]){
 const line=document.createElement('div'),text=document.createElement('span');text.textContent=label;line.className='line';line.append(text);
 for(const [name,action] of items){const b=document.createElement('button');b.textContent=name;b.onclick=()=>run(action);line.append(b)}
 $(box).append(line)
}
async function load(){
 const {stats,members,audit,config}=await req('overview',{offset});
 $('login').hidden=true;$('work').hidden=false;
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
$('login').onsubmit=e=>{e.preventDefault();key=$('key').value;$('key').value='';run(load)};
$('settings').onsubmit=e=>{e.preventDefault();const f=e.target.elements;run(()=>change('settings',{monthly:+f.monthly.value,trial:+f.trial.value,active:f.active.checked}))};
$('issue').onsubmit=e=>{e.preventDefault();const f=e.target.elements;run(()=>change('issue',{count:+f.count.value,days:+f.days.value}))};
$('revoke').onclick=()=>run(()=>change('revoke',{code:prompt('要作废的兑换码')}));
$('prev').onclick=()=>{offset=Math.max(0,offset-100);run(load)};
$('next').onclick=()=>{offset+=100;run(load)};
$('exit').onclick=()=>location.reload();
setTimeout(()=>location.reload(),1800000);
