'use strict';
// Runs only with the existing protected App Store Connect environment. Never log
// review credentials, private signing keys, tokens or raw response payloads.
const {createPrivateKey,sign}=require('node:crypto');
const APP='6827374000',VERSION='1.2.1',BUILD='32',UNSHIPPED=[];
// Store metadata and reviewer access are inherited from the newest version Apple has released.
const RELEASED=['READY_FOR_DISTRIBUTION','READY_FOR_SALE'];
function newerVersion(a,b){const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++)if((x[i]||0)!==(y[i]||0))return (x[i]||0)>(y[i]||0);return false;}
function token(){
 const e=process.env,now=Math.floor(Date.now()/1000),enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 if(!e.RONPARK_ASC_PRIVATE_KEY_B64)throw Error('Protected App Store credentials unavailable');
 const input=enc({alg:'ES256',kid:e.RONPARK_ASC_KEY_ID,typ:'JWT'})+'.'+enc({iss:e.RONPARK_ASC_ISSUER_ID,iat:now,exp:now+180,aud:'appstoreconnect-v1'});
 return input+'.'+sign('sha256',Buffer.from(input),{key:createPrivateKey(Buffer.from(e.RONPARK_ASC_PRIVATE_KEY_B64,'base64')),dsaEncoding:'ieee-p1363'}).toString('base64url');
}
function createAPI({fetchImpl=fetch,getToken=token,approved=false}={}){return async(path,{method='GET',query={},body}={})=>{
 const read=method==='GET'&&(/^\/v1\/(apps\/6827374000\/(appStoreVersions|reviewSubmissions)|builds|appStoreVersions\/[A-Za-z0-9-]+(?:\/(appStoreVersionLocalizations|appStoreReviewDetail|build))?|appStoreVersionLocalizations\/[A-Za-z0-9-]+\/appScreenshotSets|appScreenshotSets\/[A-Za-z0-9-]+\/appScreenshots|reviewSubmissions\/[A-Za-z0-9-]+(?:\/items)?)$/.test(path));
 const write=approved&&['POST','PATCH'].includes(method)&&/^\/v1\/(appStoreVersions(?:\/[A-Za-z0-9-]+(?:\/relationships\/build)?)?|appStoreVersionLocalizations(?:\/[A-Za-z0-9-]+)?|appStoreReviewDetails(?:\/[A-Za-z0-9-]+)?|builds\/[A-Za-z0-9-]+|reviewSubmissions(?:\/[A-Za-z0-9-]+)?|reviewSubmissionItems)$/.test(path);
 if(!read&&!write)throw Error('Unapproved App Store operation');
 const u=new URL(path,'https://api.appstoreconnect.apple.com');u.search=new URLSearchParams(query);
 const r=await fetchImpl(u,{method,headers:{Authorization:'Bearer '+getToken(),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(25000)});
 if(!r.ok){let codes=[];try{codes=(await r.json()).errors?.map(e=>e.code+' '+(e.source?.pointer||e.source?.parameter||''))||[];}catch{}throw Error('App Store HTTP '+r.status+' '+method+' '+path+' '+codes.join(','));}
 return r.status===204?{}:r.json();
};}
async function inspect(api){
 const versions=(await api('/v1/apps/'+APP+'/appStoreVersions',{query:{'filter[platform]':'IOS',include:'build',limit:20}}));
 const baseline=versions.data.filter(r=>r.attributes.versionString!==VERSION&&RELEASED.includes(r.attributes.appVersionState||r.attributes.appStoreState)).reduce((best,r)=>!best||newerVersion(r.attributes.versionString,best.attributes.versionString)?r:best,null);if(!baseline)throw Error('Released baseline version missing');
 const current=versions.data.find(r=>r.attributes.versionString===VERSION)||versions.data.find(r=>UNSHIPPED.includes(r.attributes.versionString)&&(r.attributes.appVersionState||r.attributes.appStoreState)==='PREPARE_FOR_SUBMISSION');
 const builds=await api('/v1/builds',{query:{'filter[app]':APP,include:'preReleaseVersion',sort:'-uploadedDate',limit:50}});
 const trains=new Map((builds.included||[]).map(r=>[r.id,r.attributes.version]));
 const build=builds.data.find(r=>r.attributes.version===BUILD&&trains.get(r.relationships?.preReleaseVersion?.data?.id)===VERSION);
 const locales=async v=>{const data=(await api('/v1/appStoreVersions/'+v.id+'/appStoreVersionLocalizations')).data;return Promise.all(data.map(async l=>{
  const sets=(await api('/v1/appStoreVersionLocalizations/'+l.id+'/appScreenshotSets')).data;
  const screenshots=await Promise.all(sets.map(async s=>({type:s.attributes.screenshotDisplayType,count:(await api('/v1/appScreenshotSets/'+s.id+'/appScreenshots')).data.length})));
  return {record:l,screenshots};
 }));};
 const detail=async v=>{try{return (await api('/v1/appStoreVersions/'+v.id+'/appStoreReviewDetail')).data;}catch(e){if(e.message.includes('HTTP 404'))return null;throw e;}};
 const [oldLocales,oldReview,newLocales,newReview,submissions]=await Promise.all([locales(baseline),detail(baseline),current?locales(current):[],current?detail(current):null,api('/v1/apps/'+APP+'/reviewSubmissions',{query:{limit:50}})]);
 const summary={app:APP,version:VERSION,build:BUILD,baselineVersion:baseline.attributes.versionString,baselineState:baseline.attributes.appVersionState||baseline.attributes.appStoreState,versionState:current?.attributes.appVersionState||current?.attributes.appStoreState||'NOT_CREATED',releaseType:current?.attributes.releaseType||null,buildState:build?.attributes.processingState||'NOT_UPLOADED',baselineReview:{loginRequired:oldReview?.attributes.demoAccountRequired,credentialsPresent:!!(oldReview?.attributes.demoAccountName&&oldReview?.attributes.demoAccountPassword)},locales:oldLocales.map(l=>({locale:l.record.attributes.locale,descriptionPresent:!!l.record.attributes.description,screenshots:l.screenshots})),newLocales:newLocales.map(l=>({locale:l.record.attributes.locale,screenshots:l.screenshots})),submissions:submissions.data.map(s=>({id:s.id,state:s.attributes.state}))};
 console.log(JSON.stringify(summary));return {baseline,current,build,oldLocales,oldReview,newLocales,newReview,submissions:submissions.data,summary};
}
const notes="1.2.1 updates interview practice so job-practice questions are offered for every registered track and its related fields (for example rescue, aviation, IT and investigation tracks), not only the earlier five tracks. No new permissions or data collection. Existing reviewer access instructions and full student app behavior remain unchanged.\n\n";
// Each release prepends a "1.1.x ..." paragraph to the inherited review notes. Drop the oldest
// of those release paragraphs until the notes fit Apple's limit; every other paragraph
// (reviewer access instructions) is kept as is.
function fitReviewNotes(lead,inheritedNotes,limit=4000){
 const SEP='\n\n',parts=inheritedNotes.split(SEP),isRelease=t=>/^\d+\.\d+\.\d+ /.test(t.trim());
 while((lead+parts.join(SEP)).length>limit){const i=parts.map(isRelease).lastIndexOf(true);if(i<0)break;parts.splice(i,1);}
 return lead+parts.join(SEP);
}
async function prepare(api){
 let s=await inspect(api),v=s.current;
 if(!s.build||s.build.attributes.processingState!=='VALID')throw Error('Public build '+BUILD+' must finish processing before preparation');
 if(v&&!['PREPARE_FOR_SUBMISSION','DEVELOPER_REJECTED','REJECTED','METADATA_REJECTED'].includes(v.attributes.appVersionState||v.attributes.appStoreState))throw Error('Version is already submitted or not editable');
 if(!v)v=(await api('/v1/appStoreVersions',{method:'POST',body:{data:{type:'appStoreVersions',attributes:{platform:'IOS',versionString:VERSION,releaseType:'AFTER_APPROVAL'},relationships:{app:{data:{type:'apps',id:APP}}}}}})).data;
 else await api('/v1/appStoreVersions/'+v.id,{method:'PATCH',body:{data:{type:'appStoreVersions',id:v.id,attributes:{versionString:VERSION,releaseType:'AFTER_APPROVAL'}}}});
 if(s.build.attributes.usesNonExemptEncryption==null)await api('/v1/builds/'+s.build.id,{method:'PATCH',body:{data:{type:'builds',id:s.build.id,attributes:{usesNonExemptEncryption:false}}}});
 await api('/v1/appStoreVersions/'+v.id+'/relationships/build',{method:'PATCH',body:{data:{type:'builds',id:s.build.id}}});
 const existing=(await api('/v1/appStoreVersions/'+v.id+'/appStoreVersionLocalizations')).data;
 for(const old of s.oldLocales){
  const locale=old.record.attributes.locale,found=existing.find(l=>l.attributes.locale===locale);
  const attributes={};for(const k of ['description','keywords','marketingUrl','promotionalText','supportUrl'])if(old.record.attributes[k]!=null)attributes[k]=old.record.attributes[k];
  attributes.whatsNew=locale.startsWith('ko')?'작은 버그들을 찾아 고쳤습니다.':'Bug fixes and small improvements.';
  if(found)await api('/v1/appStoreVersionLocalizations/'+found.id,{method:'PATCH',body:{data:{type:'appStoreVersionLocalizations',id:found.id,attributes}}});
  else await api('/v1/appStoreVersionLocalizations',{method:'POST',body:{data:{type:'appStoreVersionLocalizations',attributes:{...attributes,locale},relationships:{appStoreVersion:{data:{type:'appStoreVersions',id:v.id}}}}}});
 }
 if(!s.oldReview)throw Error('Existing review details are missing; do not invent review login');
 const attributes={};for(const k of ['contactFirstName','contactLastName','contactPhone','contactEmail','demoAccountName','demoAccountPassword','demoAccountRequired'])if(s.oldReview.attributes[k]!=null)attributes[k]=s.oldReview.attributes[k];
 attributes.notes=fitReviewNotes(notes,s.oldReview.attributes.notes||'');
 if(attributes.notes.length>4000)throw Error('Review notes exceed Apple limit; keep existing access instructions intact');
 let review;try{review=(await api('/v1/appStoreVersions/'+v.id+'/appStoreReviewDetail')).data;}catch(e){if(!e.message.includes('HTTP 404'))throw e;}
 if(review)await api('/v1/appStoreReviewDetails/'+review.id,{method:'PATCH',body:{data:{type:'appStoreReviewDetails',id:review.id,attributes}}});
 else await api('/v1/appStoreReviewDetails',{method:'POST',body:{data:{type:'appStoreReviewDetails',attributes,relationships:{appStoreVersion:{data:{type:'appStoreVersions',id:v.id}}}}}});
 s=await inspect(api);
 if(!s.newLocales.length||s.newLocales.some(l=>!l.screenshots.some(x=>x.count>0)))throw Error('Public screenshots were not inherited; prepare screenshots before submission');
 return s;
}
async function submit(api){
 const s=await inspect(api),v=s.current;
 if(!v||!s.build||s.build.attributes.processingState!=='VALID'||v.relationships?.build?.data?.id!==s.build.id)throw Error('Selected public build mismatch');
 if(['WAITING_FOR_REVIEW','IN_REVIEW','PENDING_APPLE_RELEASE','PENDING_DEVELOPER_RELEASE','READY_FOR_DISTRIBUTION'].includes(s.summary.versionState))return;
 if(!['PREPARE_FOR_SUBMISSION','DEVELOPER_REJECTED'].includes(s.summary.versionState))throw Error('Version not ready for a fresh submission');
 if(!s.newReview||!s.newLocales.length||s.newLocales.some(l=>!l.record.attributes.whatsNew||!l.screenshots.some(x=>x.count>0)))throw Error('Review metadata or screenshots incomplete');
 const active=s.submissions.filter(x=>!['COMPLETE','CANCELED'].includes(x.attributes.state));
 if(active.some(x=>x.attributes.state!=='READY_FOR_REVIEW'))throw Error('Another review submission is in progress');
 if(active.length>1)throw Error('Multiple pending review submissions require inspection');
 const submission=active[0]||(await api('/v1/reviewSubmissions',{method:'POST',body:{data:{type:'reviewSubmissions',attributes:{platform:'IOS'},relationships:{app:{data:{type:'apps',id:APP}}}}}})).data;
 const items=(await api('/v1/reviewSubmissions/'+submission.id+'/items',{query:{include:'appStoreVersion'}})).data;
 if(items.some(x=>x.relationships?.appStoreVersion?.data?.id&&x.relationships.appStoreVersion.data.id!==v.id))throw Error('Unrelated review item present');
 if(!items.some(x=>x.relationships?.appStoreVersion?.data?.id===v.id))await api('/v1/reviewSubmissionItems',{method:'POST',body:{data:{type:'reviewSubmissionItems',relationships:{reviewSubmission:{data:{type:'reviewSubmissions',id:submission.id}},appStoreVersion:{data:{type:'appStoreVersions',id:v.id}}}}}});
 await api('/v1/reviewSubmissions/'+submission.id,{method:'PATCH',body:{data:{type:'reviewSubmissions',id:submission.id,attributes:{submitted:true}}}});
 await inspect(api);
}
// Withdraws the pending review of this version only (to edit locked metadata), then waits
// until Apple releases the version back to an editable state.
async function cancel(api,{wait=ms=>new Promise(r=>setTimeout(r,ms)),attempts=20}={}){
 let s=await inspect(api);
 if(['PREPARE_FOR_SUBMISSION','DEVELOPER_REJECTED'].includes(s.summary.versionState))return;
 if(s.summary.versionState!=='WAITING_FOR_REVIEW')throw Error('Only a version waiting for review can be withdrawn: '+s.summary.versionState);
 const pending=s.submissions.filter(x=>x.attributes.state==='WAITING_FOR_REVIEW');
 if(pending.length!==1)throw Error('Expected one waiting review submission');
 const items=(await api('/v1/reviewSubmissions/'+pending[0].id+'/items',{query:{include:'appStoreVersion'}})).data;
 if(items.length!==1||items[0].relationships?.appStoreVersion?.data?.id!==s.current.id)throw Error('Waiting submission is not only this version');
 await api('/v1/reviewSubmissions/'+pending[0].id,{method:'PATCH',body:{data:{type:'reviewSubmissions',id:pending[0].id,attributes:{canceled:true}}}});
 for(let i=0;i<attempts;i++){
  await wait(15000);s=await inspect(api);
  const busy=s.submissions.some(x=>['CANCELING','WAITING_FOR_REVIEW','IN_REVIEW','UNRESOLVED_ISSUES'].includes(x.attributes.state));
  if(!busy&&['PREPARE_FOR_SUBMISSION','DEVELOPER_REJECTED'].includes(s.summary.versionState))return;
 }
 throw Error('Review withdrawal did not finish in time');
}
async function main(){const mode=process.argv[2],approved=process.env.RONPARK_PUBLIC_RELEASE_APPROVED==='true';if(!['inspect','prepare','submit','cancel'].includes(mode)||mode!=='inspect'&&!approved)throw Error('Final public release approval required');const api=createAPI({approved});await ({inspect,prepare,submit,cancel})[mode](api);}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={createAPI,inspect,prepare,submit,releaseNotes:notes,fitReviewNotes};
