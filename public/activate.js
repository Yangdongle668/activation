const token=location.hash.slice(1);
history.replaceState(null,'',location.pathname);
const form=document.querySelector('form'),result=document.getElementById('result'),button=form.querySelector('button');
function invalid(){result.textContent='链接无效、已使用或已过期。请在客户端重新申请。';button.disabled=true}
if(!token)invalid();
fetch('/v1/auth/plans',{method:'POST'}).then(r=>r.json()).then(p=>{
 if(!Number.isInteger(p.monthly))return;
 document.getElementById('terms').textContent='免费版每月可追踪 '+p.monthly+' 封 · 7 天首次信号 · 3 台设备 · 5 个邮箱 · 每天翻译 5 封。VIP 支持 10 台设备、无限量翻译、自备 AI API、客户分析与时间线。'+(p.trial?'符合条件的新会员可领取 '+p.trial+' 天试用，到期恢复免费权益，不自动扣费。':'可通过兑换码开通。')+(p.links?'VIP 支持授权域名链接追踪。':'');
}).catch(()=>{});
form.onsubmit=async e=>{
 e.preventDefault();
 const password=document.getElementById('password').value;
 if(password!==document.getElementById('again').value){result.textContent='两次输入的密码不一致。';return}
 button.disabled=true;
 try{
  const r=await fetch('/v1/auth/activate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,password})});
  const data=await r.json();
  if(data.ok){
   form.reset();document.getElementById('benefits').hidden=true;
   form.querySelector('h1').textContent=data.kind==='reset'?'密码已更新':'会员已激活';
   form.querySelector('p').textContent='请返回邮笺客户端，使用会员邮箱和新密码登录。';
   form.querySelectorAll('label,button').forEach(el=>el.remove());result.textContent='';return;
  }
  if(data.error==='LINK')return invalid();
  result.textContent=data.error==='PASSWORD'?'密码至少需要 10 个非首尾空格字符。':'暂时无法提交，请稍后再试。';
 }catch{result.textContent='连接中断，请检查网络后重试。'}
 button.disabled=false;
};
