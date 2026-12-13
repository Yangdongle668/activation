export function operations({one,rows,caps,devices,limit,mac,open,month,day,check,uuid}){
 const mask=value=>open(value).replace(/^(.).*@/,'$1***@');
 return async function read(c,op,b){
  const now=Date.now(),soon=now+7*day;
  const offset=Number.isSafeInteger(b.offset)&&b.offset>0?b.offset:0;
  const page=list=>({items:list.slice(0,20),more:list.length>20});
  if(op==='metrics'){
    const stats=await one(c,`SELECT count(*) AS members,
     count(*) FILTER(WHERE frozen) AS frozen,
     count(*) FILTER(WHERE created>$1) AS recent,
     count(*) FILTER(WHERE NOT frozen AND expires>$2 AND plan='vip') AS vip,
     count(*) FILTER(WHERE NOT frozen AND expires>$2 AND plan='trial') AS trial,
     count(*) FILTER(WHERE NOT frozen AND expires>$2 AND expires<=$3) AS soon,
     (SELECT count(*) FROM activation_links WHERE kind='register' AND expires>$2) AS pending,
     (SELECT count(*) FROM devices WHERE expires>$2) AS devices,
     (SELECT count(*) FROM tracks WHERE status='active' AND expires>$2) AS tracks,
     (SELECT count(*) FROM events WHERE published AND signal='unconfirmed' AND stamp>$1) AS signals,
     (SELECT count(*) FROM vouchers WHERE NOT revoked AND used_by IS NULL AND expires>$2) AS vouchers
     FROM members`,now-7*day,now,soon);
    const trend=await rows(c,`SELECT (created / 86400000) AS bucket,count(*) AS total FROM members
     WHERE created>=$1 GROUP BY 1`,(Math.floor(now/day)-6)*day);
    return {stats,trend,now};
  }
  if(op==='members'){
    const filter=b.filter||'all',q=String(b.q||'').trim().toLowerCase().slice(0,255);
    if(filter==='pending'){
      const list=await rows(c,`SELECT email,created,expires,digest AS ref FROM activation_links WHERE kind='register' AND expires>$1
       AND ($2='' OR email_hash=$3) ORDER BY created DESC,email_hash LIMIT 21 OFFSET $4`,now,q,mac('email:'+q),offset);
      return page(list.map(x=>({...x,email:mask(x.email),pending:true})));
    }
    const conditions={all:'true',vip:"NOT frozen AND expires>$1 AND plan='vip'",trial:"NOT frozen AND expires>$1 AND plan='trial'",
     free:'NOT frozen AND expires<=$1',frozen:'frozen',expired:'NOT frozen AND expires>0 AND expires<=$1',
     soon:'NOT frozen AND expires>$1 AND expires<=bounds.cutoff',recent:'created>bounds.week_start'};
    check(Object.hasOwn(conditions,filter));
    const list=await rows(c,`SELECT id,email,plan,expires,created,frozen,
      (SELECT max(seen) FROM devices WHERE owner=m.id) AS seen,
      (SELECT count(*) FROM devices WHERE owner=m.id AND expires>$1) AS bound,
      (SELECT count(*) FROM tracks WHERE owner=m.id AND month=$4 AND status NOT IN ('expired','cancelled')) AS used
      FROM members m CROSS JOIN (SELECT $2::bigint AS cutoff,$3::bigint AS week_start) AS bounds WHERE (${conditions[filter]}) AND ($5='' OR email_hash=$6 OR id::text=$5)
      ORDER BY ${filter==='soon'?'expires ASC':'created DESC'},id LIMIT 21 OFFSET $7`,
      now,soon,now-7*day,month(),q,mac('email:'+q),offset);
    return page(list.map(x=>({...x,plan:caps(x),limit:limit(x),email:mask(x.email)})));
  }
  if(op==='detail'){
   check(uuid(b.id));
   const m=await one(c,'SELECT id,email,created,frozen,plan,expires,trial,note FROM members WHERE id=$1',b.id);
   check(m);
   return {...m,plan:caps(m),email:open(m.email),limit:limit(m),devices:await devices(c,m.id),
    grants:await rows(c,'SELECT kind,days,stamp FROM grants WHERE owner=$1 ORDER BY stamp DESC LIMIT 20',m.id),
    usage:await one(c,`SELECT count(*) AS total,count(*) FILTER(WHERE month=$2) AS used FROM tracks WHERE owner=$1 AND status NOT IN ('expired','cancelled')`,m.id,month()),
    audit:await rows(c,'SELECT action,stamp,reason FROM audit WHERE subject=$1 ORDER BY seq DESC LIMIT 15',m.id)};
  }
  if(op==='audit')return page(await rows(c,"SELECT * FROM audit WHERE ($1='' OR action=$1 OR subject=$1) ORDER BY seq DESC LIMIT 21 OFFSET $2",String(b.q||'').trim().slice(0,100),offset));
  if(op==='vouchers'){
   return page(await rows(c,`SELECT suffix,days,expires,used_by,revoked FROM vouchers
    WHERE ($1='' OR suffix=$1) ORDER BY expires DESC,digest LIMIT 21 OFFSET $2`,String(b.q||'').trim().toUpperCase().slice(-6),offset));
  }
 };
}
