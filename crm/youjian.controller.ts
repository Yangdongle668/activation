import {Controller, Get, Param, Query, Req, Res} from '@nestjs/common';
import {ConfigService} from '@nestjs/config';
import {Cron} from '@nestjs/schedule';
import {Request, Response} from 'express';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {Public} from '../../common/decorators/roles.decorator';
import {PrismaService} from '../../prisma/prisma.service';
import {EmailTrackingService} from './email-tracking.service';

const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
const scope=(key:string)=>createHash('sha256').update('youjian:'+key).digest('hex');
const same=(a:string,b:string)=>timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));

@Controller('youjian')
export class YoujianController {
  private readonly keys:string[];
  constructor(private db:PrismaService, private tracker:EmailTrackingService,config:ConfigService){
    const raw=config.get<string>('YOUJIAN_TRACK_KEYS')?.trim();
    this.keys=raw?raw.split(',').map(s=>s.trim()):[];
    if(this.keys.length>100||this.keys.some(k=>!/^[a-f0-9]{64}$/.test(k)))
      throw new Error('Invalid YOUJIAN_TRACK_KEYS');
  }

  @Public()
  @Get('o/:id/:file')
  async open(@Param('id') id:string,@Param('file') file:string,@Req() req:Request,@Res() res:Response){
    res.set({'Cache-Control':'private, no-store','Content-Type':'image/gif','Referrer-Policy':'no-referrer'});
    try{
      if(req.method!=='GET'||!/^[a-f0-9]{32}$/.test(id)||!/^([a-f0-9]{64})\.gif$/.test(file))return;
      const key=this.keys.find(k=>same(createHmac('sha256',k).update(id).digest('hex'),file.slice(0,-4)));
      if(!key)return;
      const owner=scope(key);
      const kind=this.tracker.classifyUserAgent(req.get('user-agent'));
      const signal=/prefetch|prerender/i.test(req.get('sec-purpose')||req.get('purpose')||'')?'prefetch':
        kind==='HUMAN'?'unconfirmed':kind==='PROXY'?'proxy':kind==='PREFETCH'?'prefetch':'scanner';
      const stamp=Date.now(), bucket=Math.floor(stamp/300000);
      // Serialize commits per owner so a cursor cannot skip a slower transaction.
      await this.db.$transaction(async tx=>{
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${owner}))`;
        await tx.$executeRaw`INSERT INTO youjian_open_events(owner, id, stamp, signal, bucket)
          VALUES (${owner},${id},${BigInt(stamp)},${signal},${bucket})
          ON CONFLICT(owner,id,signal,bucket) DO NOTHING`;
      });
    }catch{
      console.warn('Youjian event storage unavailable');
    }finally{
      res.status(200).end(gif);
    }
  }

  @Public()
  @Get('events')
  async events(@Query('after') after:string,@Req() req:Request,@Res() res:Response){
    res.set('Cache-Control','private, no-store');
    const token=/^Bearer ([a-f0-9]{64})$/.exec(req.get('authorization')||'')?.[1];
    const key=token&&this.keys.find(k=>same(k,token));
    if(!key)return res.status(401).end();
    if(typeof after!=='string'||!/^\d{1,15}$/.test(after))return res.status(400).end();
    const rows=await this.db.$queryRaw<Array<{seq:bigint,id:string,stamp:bigint,signal:string}>>`
      SELECT seq,id,stamp,signal FROM youjian_open_events
      WHERE owner=${scope(key)} AND seq>${BigInt(after)} AND stamp>=${BigInt(Date.now()-90*86400000)}
      ORDER BY seq LIMIT 500`;
    res.json({service:'youjian-crm',version:1,events:rows.map(r=>({...r,seq:Number(r.seq),stamp:Number(r.stamp)}))});
  }

  @Cron('0 15 3 * * *')
  async prune(){
    await this.db.$executeRaw`DELETE FROM youjian_open_events WHERE stamp<${BigInt(Date.now()-90*86400000)}`;
  }
}
