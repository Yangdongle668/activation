import {existsSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
if(!process.argv[2]) throw Error('Usage: node install.mjs <CRM/backend>');
const root=resolve(process.argv[2]), here=dirname(fileURLToPath(import.meta.url));
const mail=join(root,'src/modules/emails'),prisma=join(root,'prisma');
const mod=join(mail,'emails.module.ts'),schema=join(prisma,'schema.prisma');
const read=f=>readFileSync(f,'utf8');
let text=read(mod),models=read(schema);
if(!text.includes('YoujianController')){
 if(!text.includes('controllers: [EmailsController]'))throw Error('Review EmailsModule before integrating');
 text="import { YoujianController } from './youjian.controller';\n"+text.replace('controllers: [EmailsController]','controllers: [EmailsController, YoujianController]');
}
if(!models.includes('model YoujianOpenEvent '))models+=`
model YoujianOpenEvent {
  seq    BigInt @id @default(autoincrement())
  owner  String @db.VarChar(64)
  id     String @db.VarChar(32)
  stamp  BigInt
  signal String @db.VarChar(16)
  bucket Int

  @@unique([owner,id,signal,bucket], map: "youjian_open_events_owner_id_signal_bucket_key")
  @@index([owner,seq], map: "youjian_feed")
  @@index([stamp], map: "youjian_retention")
  @@map("youjian_open_events")
}
`;
const files=[[join(mail,'youjian.controller.ts'),read(join(here,'youjian.controller.ts'))],
 [join(prisma,'migrations/20261213000000_youjian_opens/migration.sql'),read(join(here,'migration.sql'))]];
for(const [f,v] of files)if(existsSync(f)&&read(f)!==v)throw Error('Existing file differs: '+f);
for(const [f,v] of [...files,[mod,text],[schema,models]]){
 if(existsSync(f)&&read(f)===v)continue;
 mkdirSync(dirname(f),{recursive:true});
 writeFileSync(f,v);
}
console.log('Local sources ready. No database or deployment changes.');
