// Preview-only Cloudflare backend. Database and file access are enforced server-side.
const CONTENT = {
 home_profiles:'name professional_title hero_text profile_image_url resume_url qr_code_url social_links achievements stats',
 about_sections:'title body sort_order', experiences:'role organization location start_date end_date description sort_order',
 education:'degree institution location year description sort_order', skills:'name category percentage sort_order',
 certifications:'title issuer issue_date certificate_url image_url description sort_order',
 teaching_materials:'title course material_type document_url description sort_order',
 projects:'title client_or_context project_date image_url document_url description sort_order',
 consultancy_projects:'title client consultancy_date report_url image_url description sort_order',
 gallery_items:'title category image_url sort_order', testimonials:'name role quote image_url sort_order',
 contact_info:'phone email website_url office_address social_links',
 site_settings:'key value', contact_messages:'name email message'
};
const JSON_COLS = new Set(['social_links','achievements','stats','value']);
const BUCKETS = new Set(['portfolio-assets','documents','certificates','gallery']);
const LEGACY = 'https://odnzdwdamzsocsdtlwxw.supabase.co/storage/v1/object/public/';
const SAFE_TYPES = new Set(['image/jpeg','image/png','image/webp','image/gif','image/avif','image/svg+xml','application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel','application/octet-stream']);
const COOKIE='__Host-portfolio_session';
const SESSION_SECONDS=12*60*60;
const enc=new TextEncoder();
const qid=s=>'"'+s+'"';
const error=(status,message)=>Object.assign(new Error(message),{status});
const json=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
function checkPath(bucket,path) {
 if (!BUCKETS.has(bucket) || typeof path!=='string' || !path || path.length>400 || path.split('/').some(p=>!p||p==='.'||p==='..'||!/^[-\w. ()+@]+$/u.test(p))) throw error(400,'Invalid file path.');
 return bucket+'/'+path;
}
const fileUrl=key=>'/api/files/'+key.split('/').map(encodeURIComponent).join('/');
function mapUrls(value) {
 if (typeof value==='string' && value.startsWith(LEGACY)) {
  try {const [bucket,...rest]=value.slice(LEGACY.length).split('/');return fileUrl(checkPath(bucket,rest.map(decodeURIComponent).join('/')));}catch{return value;}
 }
 if(Array.isArray(value))return value.map(mapUrls);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,mapUrls(v)]));
 return value;
}
function decodeRow(row){const out={...row};for(const k of JSON_COLS)if(typeof out[k]==='string'){try{out[k]=JSON.parse(out[k]);}catch{}}return mapUrls(out);}
async function body(req,max=100000) {
 const length=Number(req.headers.get('content-length')||0); if (length>max)throw error(413,'Request is too large.');
 const raw=await req.text();if(enc.encode(raw).byteLength>max)throw error(413,'Request is too large.');
 try { const obj=JSON.parse(raw);if (!obj || Array.isArray(obj)||typeof obj!=='object')throw 0;return obj;}catch{throw error(400,'Invalid JSON.');}
}
async function sha(value) {return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(value))),v=>v.toString(16).padStart(2,'0')).join('');}
function token(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');}
const cookie=(value,age)=>COOKIE+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+age;
function sessionToken(req){const m=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE+'='));const t=m?.slice(COOKIE.length+1);return /^[a-f0-9]{64}$/.test(t||'')?t:null;}
async function admin(req,env){
 const t=sessionToken(req); if(!t)return null;
 return await env.DB.prepare('SELECT a.id,a.email FROM portfolio_sessions s JOIN admin_users a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at>?').bind(await sha(t),Date.now()).first();
}
async function requireAdmin(req,env){const a=await admin(req,env);if(!a)throw error(401,'Admin login required.');return a;}
async function rate(req,env,prefix,limit,windowMs,globalLimit){
 const now=Date.now(), window=Math.floor(now/windowMs),ip=req.headers.get('CF-Connecting-IP')||'unknown';
 for(const [key,n] of [[prefix+':global',globalLimit],[prefix+':'+await sha(ip),limit]]){
  const result=await env.DB.prepare('INSERT INTO portfolio_rate_limits(key,window,attempts) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN window=excluded.window THEN attempts+1 ELSE 1 END,window=excluded.window RETURNING attempts').bind(key,window).first();
  if(!result||result.attempts>n)throw error(429,'Too many requests. Please try again later.');
 }
 // Bounded cleanup of previous windows for this route.
 await env.DB.prepare('DELETE FROM portfolio_rate_limits WHERE key IN (SELECT key FROM portfolio_rate_limits WHERE key LIKE ? AND window<? LIMIT 100)').bind(prefix+':%',window-2).run();
}
function payloadFor(table,data){
 const fields=CONTENT[table].split(' '),keys=Object.keys(data);
 if(!keys.length||keys.some(k=>!fields.includes(k)))throw error(400,'Unsupported record fields.');
 return keys.map(k=>{let v=mapUrls(data[k]);if(JSON_COLS.has(k)&&v!==null)v=JSON.stringify(v);else if(v!==null&&!['string','number','boolean'].includes(typeof v))throw error(400,'Invalid field value.');if(typeof v==='boolean')v=Number(v);return [k,v];});
}
export async function onRequest({request:req,env}) {
 try{
 if(!env.DB||!env.FILES)throw error(503,'Cloudflare database or file storage is not configured.');
 const url=new URL(req.url),parts=url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent),method=req.method;
 if(!['GET','HEAD'].includes(method)&&req.headers.get('origin')!==url.origin)throw error(403,'Invalid request origin.');

 // Temporary one-hour, manifest-only migration capability. No CMS or arbitrary file access.
 if(parts[0]==='migration'&&parts[1]==='ready'&&method==='GET'){
   const p=env.PORTFOLIO_ADMIN_PASSWORD;
   return json({adminSecret:typeof p!=='string'||!p?'missing':p.length<12?'too_short':'configured'});
 }
 if(parts[0]==='migration'&&parts[1]==='import'&&method==='POST'){
   const p=await body(req,4096);
   if(typeof p.token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(p.token)||!Number.isInteger(p.id)||p.id<1||p.id>19)throw error(400,'Invalid import request.');
   const control=await env.DB.prepare('SELECT token_hash,expires_at FROM portfolio_import_control WHERE id=1').first();
   if(!control||control.expires_at<=Date.now()||!crypto.subtle.timingSafeEqual(enc.encode(await sha(p.token)),enc.encode(control.token_hash)))throw error(403,'Import authorization expired or invalid.');
   const f=await env.DB.prepare('SELECT bucket,path,bytes,done FROM portfolio_import_manifest WHERE id=?').bind(p.id).first();
   if(!f)throw error(404,'File not in the approved manifest.');
   if(f.done)return json({id:p.id,bytes:f.bytes,alreadyImported:true});
   const key=checkPath(f.bucket,f.path);
   const r=await fetch(LEGACY+key.split('/').map(encodeURIComponent).join('/'),{redirect:'error'});
   if(!r.ok)throw error(502,'Source file could not be read.');
   const n=Number(r.headers.get('content-length')||0);if(n>20*1024*1024)throw error(413,'Source file is too large.');
   const bytes=await r.arrayBuffer();if(bytes.byteLength!==f.bytes)throw error(409,'Source file size differs from snapshot.');
   const ct=(r.headers.get('content-type')||'application/octet-stream').split(';')[0];
   await env.FILES.put(key,bytes,{metadata:{contentType:SAFE_TYPES.has(ct)?ct:'application/octet-stream'}});
   await env.DB.prepare('UPDATE portfolio_import_manifest SET done=1 WHERE id=?').bind(p.id).run();
   return json({id:p.id,bytes:bytes.byteLength});
 }
 if(parts[0]==='auth'&&parts[1]==='session'&&method==='GET')return json({user:await admin(req,env)});
 if(parts[0]==='auth'&&parts[1]==='login'&&method==='POST'){
  if(typeof env.PORTFOLIO_ADMIN_PASSWORD!=='string'||!env.PORTFOLIO_ADMIN_PASSWORD)throw error(503,'Admin password secret is missing from this deployment.');
  if(env.PORTFOLIO_ADMIN_PASSWORD.length<12)throw error(503,'Admin password secret must contain at least 12 characters.');
  const p=await body(req,4096);if(typeof p.usernameOrEmail!=='string'||typeof p.password!=='string'||p.usernameOrEmail.length>254||p.password.length>512)throw error(400,'Invalid credentials.');
  await rate(req,env,'login',8,900000,80);
  const a=await env.DB.prepare('SELECT id,email FROM admin_users WHERE lower(username)=lower(?) OR lower(email)=lower(?) LIMIT 2').bind(p.usernameOrEmail.trim(),p.usernameOrEmail.trim()).all();
  const actual=await crypto.subtle.digest('SHA-256',enc.encode(p.password)),expected=await crypto.subtle.digest('SHA-256',enc.encode(env.PORTFOLIO_ADMIN_PASSWORD));
  if(!crypto.subtle.timingSafeEqual(actual,expected)||a.results.length!==1)throw error(401,'Invalid username or password.');
  if((await env.DB.prepare('SELECT COUNT(*) AS n FROM admin_users').first()).n!==1)throw error(503,'Multiple administrators require individual credentials.');
  const t=token(),user=a.results[0],old=sessionToken(req);
  if(old)await env.DB.prepare('DELETE FROM portfolio_sessions WHERE token_hash=?').bind(await sha(old)).run();
  await env.DB.batch([env.DB.prepare('DELETE FROM portfolio_sessions WHERE expires_at<=?').bind(Date.now()),env.DB.prepare('INSERT INTO portfolio_sessions(token_hash,admin_id,expires_at) VALUES (?,?,?)').bind(await sha(t),user.id,Date.now()+SESSION_SECONDS*1000)]);
  return json({user},200,{'Set-Cookie':cookie(t,SESSION_SECONDS)});
 }
 if(parts[0]==='auth'&&parts[1]==='logout'&&method==='POST'){const t=sessionToken(req);if(t)await env.DB.prepare('DELETE FROM portfolio_sessions WHERE token_hash=?').bind(await sha(t)).run();return json({ok:true},200,{'Set-Cookie':cookie('',0)});}
 if(parts[0]==='files'&&['GET','HEAD'].includes(method)){
  const key=checkPath(parts[1],parts.slice(2).join('/')),value=await env.FILES.getWithMetadata(key,'arrayBuffer');
  if(!value.value)throw error(404,'File not found.');
  const ct=SAFE_TYPES.has(value.metadata?.contentType)?value.metadata.contentType:'application/octet-stream';
  return new Response(method==='HEAD'?null:value.value,{headers:{'Content-Type':ct,'Content-Length':String(value.value.byteLength),'Cache-Control':'public, max-age=3600','Content-Security-Policy':"sandbox; default-src 'none'",'X-Content-Type-Options':'nosniff',...(ct.startsWith('image/')||ct==='application/pdf'?{}:{'Content-Disposition':'attachment'})}});
 }
 if(parts[0]==='upload'&&method==='POST'){
  await requireAdmin(req,env);
  const length=Number(req.headers.get('content-length')||0);if(length>22*1024*1024)throw error(413,'File is too large.');
  const f=await req.formData(),file=f.get('file'),bucket=f.get('bucket'),folder=f.get('folder');
  if(!(file instanceof File)||file.size>20*1024*1024||file.size<1||typeof bucket!=='string'||typeof folder!=='string')throw error(400,'Invalid file or size.');
  const key=checkPath(bucket,folder+'/'+crypto.randomUUID()+'-'+file.name.toLowerCase().replace(/[^a-z0-9.]+/g,'-'));
  await env.FILES.put(key,await file.arrayBuffer(),{metadata:{contentType:SAFE_TYPES.has(file.type)?file.type:'application/octet-stream'}});
  return json({url:fileUrl(key)});
 }
 // Temporary preview migration route: authenticated admins only. Fetches only the fixed legacy public bucket origin, never an arbitrary URL.
 if(parts[0]==='migrate-file'&&method==='POST'){
  await requireAdmin(req,env);const p=await body(req,4096),key=checkPath(p.bucket,p.path);
  const r=await fetch(LEGACY+key.split('/').map(encodeURIComponent).join('/'),{redirect:'error'});
  if(!r.ok)throw error(502,'Legacy file could not be read.');
  const size=Number(r.headers.get('content-length')||0);if(size>20*1024*1024)throw error(413,'Legacy file exceeds size limit.');
  const bytes=await r.arrayBuffer();if(bytes.byteLength>20*1024*1024||bytes.byteLength===0)throw error(413,'Invalid legacy file size.');
  const ct=(r.headers.get('content-type')||'application/octet-stream').split(';')[0];
  await env.FILES.put(key,bytes,{metadata:{contentType:SAFE_TYPES.has(ct)?ct:'application/octet-stream'}});
  return json({url:fileUrl(key),bytes:bytes.byteLength});
 }
 if(parts[0]!=='data'||parts.length!==2||!Object.hasOwn(CONTENT,parts[1]))throw error(404,'Not found.');
 const table=parts[1],fieldList=CONTENT[table].split(' ');
 if(method==='GET'){
  if(table==='contact_messages')await requireAdmin(req,env);
  const order=url.searchParams.get('order'),limit=url.searchParams.get('limit');
  const allowedOrder=['updated_at','sort_order','created_at'];
  if(order&&!allowedOrder.includes(order))throw error(400,'Invalid ordering.');
  const n=limit===null?null:Number(limit);if(n!==null&&(!Number.isInteger(n)||n<1||n>1000))throw error(400,'Invalid limit.');
  let sql='SELECT * FROM '+qid(table);
  if(order)sql+=' ORDER BY '+qid(order)+(url.searchParams.get('ascending')==='false'?' DESC':' ASC');
  if(n!==null)sql+=' LIMIT '+n;
  const result=await env.DB.prepare(sql).all();
  return json({data:result.results.map(decodeRow)});
 }
 if(method==='POST'&&table==='contact_messages'){
  const p=await body(req,16000);
  if(!['name','email','message'].every(k=>typeof p[k]==='string'&&p[k].trim())||p.name.length>120||p.email.length>254||p.message.length>4000||!p.email.includes('@'))throw error(400,'Please enter valid contact details.');
  await rate(req,env,'contact',5,3600000,100);
  await env.DB.prepare('INSERT INTO contact_messages(name,email,message) VALUES (?,?,?)').bind(p.name.trim(),p.email.trim(),p.message.trim()).run();
  return json({data:null},201);
 }
 await requireAdmin(req,env);
 const id=url.searchParams.get('id');
 if(method==='DELETE'){if(!id||table==='site_settings')throw error(400,'Invalid record.');await env.DB.prepare('DELETE FROM '+qid(table)+' WHERE id=?').bind(id).run();return json({data:null});}
 if(table==='contact_messages')throw error(405,'Unsupported message operation.');
 if(method==='PUT'){
  if(table!=='site_settings')throw error(405,'Unsupported upsert.');
  const p=await body(req);if(typeof p.key!=='string'||!['branding','typography','colors','layout','images','seo','social'].includes(p.key)||!p.value||typeof p.value!=='object')throw error(400,'Invalid setting.');
  await env.DB.prepare("INSERT INTO site_settings(key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(p.key,JSON.stringify(mapUrls(p.value)),new Date().toISOString()).run();
  return json({data:null});
 }
 if(table==='site_settings')throw error(405,'Unsupported settings operation.');
 if(!['POST','PATCH'].includes(method))throw error(405,'Unsupported operation.');
 const fields=payloadFor(table,await body(req));
 if(method==='POST'){
  await env.DB.prepare('INSERT INTO '+qid(table)+' ('+fields.map(x=>qid(x[0])).join(',')+') VALUES ('+fields.map(()=>'?').join(',')+')').bind(...fields.map(x=>x[1])).run();
 }else{
  if(!id)throw error(400,'Record ID required.');
  await env.DB.prepare('UPDATE '+qid(table)+' SET '+fields.map(x=>qid(x[0])+'=?').join(',')+',updated_at=? WHERE id=?').bind(...fields.map(x=>x[1]),new Date().toISOString(),id).run();
 }
 return json({data:null});
 }catch(e){if(e.status)return json({error:e.message},e.status);console.error('Portfolio backend error',e?.name||'Error');return json({error:'Cloudflare backend request failed.'},500);}
}
