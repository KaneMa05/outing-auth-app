'use strict';
const {createPrivateKey,sign}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const APP='6827374000';
function token(){
 const e=process.env;if(!e.RONPARK_ASC_KEY_ID||!e.RONPARK_ASC_ISSUER_ID||!e.RONPARK_ASC_PRIVATE_KEY_B64)throw Error('App Store Connect credentials unavailable');
 const now=Math.floor(Date.now()/1000),enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
 const input=enc({alg:'ES256',kid:e.RONPARK_ASC_KEY_ID,typ:'JWT'})+'.'+enc({iss:e.RONPARK_ASC_ISSUER_ID,iat:now,exp:now+180,aud:'appstoreconnect-v1'});
 return input+'.'+sign('sha256',Buffer.from(input),{key:createPrivateKey(Buffer.from(e.RONPARK_ASC_PRIVATE_KEY_B64,'base64')),dsaEncoding:'ieee-p1363'}).toString('base64url');
}
function createAPI({fetchImpl=fetch,getToken=token,approved=false}={}){
 return async(path,{method='GET',query={},body}={})=>{
  const read=method==='GET'&&(/^\/v1\/builds$|^\/v1\/buildBetaDetails$/.test(path)||path==='/v1/apps/'+APP+'/betaGroups'||/^\/v1\/betaGroups\/[A-Za-z0-9-]+\/builds$/.test(path));
  const write=approved&&(method==='PATCH'&&/^\/v1\/builds\/[A-Za-z0-9-]+$/.test(path)&&body?.data?.type==='builds'&&body?.data?.attributes?.usesNonExemptEncryption===false&&Object.keys(body.data.attributes).length===1||method==='POST'&&/^\/v1\/builds\/[A-Za-z0-9-]+\/relationships\/betaGroups$/.test(path)&&body?.data?.length===1&&body.data[0].type==='betaGroups');
  if(!read&&!write)throw Error('Unapproved TestFlight operation');
  const url=new URL(path,'https://api.appstoreconnect.apple.com');url.search=new URLSearchParams(query);
  const r=await fetchImpl(url,{method,headers:{Authorization:'Bearer '+getToken(),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!r.ok){
   let codes=[];try{codes=(await r.json()).errors?.map(e=>String(e.code||'').replace(/[^A-Z0-9_.-]/g,'')+' '+String(e.detail||'').slice(0,240))||[];}catch{}
   throw Error('App Store Connect HTTP '+r.status+' '+method+' '+path+(codes.length?' codes='+codes.join(','):''));
  }return r.status===204?{}:r.json();
 };
}
async function candidate(api,version,number){
 const result=await api('/v1/builds',{query:{'filter[app]':APP,include:'preReleaseVersion',sort:'-uploadedDate',limit:'200'}});
 const trains=new Map((result.included||[]).map(r=>[r.id,r.attributes.version]));
 return {build:result.data.find(r=>r.attributes.version===number&&trains.get(r.relationships?.preReleaseVersion?.data?.id)===version),prior:result.data.find(r=>r.attributes.version!==number&&r.attributes.processingState==='VALID'&&r.attributes.usesNonExemptEncryption===false)};
}
async function assign({api,version,number,wait=delay,attempts=16}){
 if(!/^\d+\.\d+\.\d+$/.test(version)||!/^\d+$/.test(number))throw Error('Invalid candidate version');
 let selected;
 for(let n=0;n<attempts;n++){
  selected=await candidate(api,version,number);
  if(selected.build?.attributes.processingState==='VALID')break;
  if(['INVALID','FAILED'].includes(selected.build?.attributes.processingState))throw Error('Build processing failed');
  if(n===attempts-1)throw Error('Build processing is not complete');await wait(30000);
 }
 const build=selected.build;
 console.log(JSON.stringify({phase:'apple_processing_complete',version,build:number,processingState:build.attributes.processingState,encryptionDeclarationRequired:build.attributes.usesNonExemptEncryption==null}));
 const betaDetails=await api('/v1/buildBetaDetails',{query:{'filter[build]':build.id,'fields[buildBetaDetails]':'internalBuildState,externalBuildState,autoNotifyEnabled'}});
 console.log(JSON.stringify({phase:'testflight_availability',details:betaDetails.data.map(r=>r.attributes)}));
 if(build.attributes.usesNonExemptEncryption==null){
  if(!selected.prior)throw Error('Prior reviewed encryption declaration unavailable');
  await api('/v1/builds/'+build.id,{method:'PATCH',body:{data:{id:build.id,type:'builds',attributes:{usesNonExemptEncryption:false}}}});
 }
 const groups=(await api('/v1/apps/'+APP+'/betaGroups')).data.filter(g=>g.attributes.isInternalGroup===true);
 console.log(JSON.stringify({phase:'existing_internal_groups',count:groups.length}));
 if(!groups.length)throw Error('No existing internal TestFlight group');
 for(const group of groups){
  const list=()=>api('/v1/betaGroups/'+group.id+'/builds',{query:{limit:'200'}});
  let linked=await list();
  console.log(JSON.stringify({phase:'internal_group_access',name:group.attributes.name,alreadyLinked:linked.data.some(r=>r.id===build.id),hasAccessToAllBuilds:group.attributes.hasAccessToAllBuilds??null,recentBuilds:linked.data.slice(0,8).map(r=>r.attributes?.version)}));
  if(!linked.data.some(r=>r.id===build.id)){
   await api('/v1/builds/'+build.id+'/relationships/betaGroups',{method:'POST',body:{data:[{type:'betaGroups',id:group.id}]}});
   linked=await list();
  }
  if(!linked.data.some(r=>r.id===build.id))throw Error('Internal group access is not confirmed');
 }
 return {version,build:number,processingState:'VALID',existingInternalGroups:groups.length,newTestersInvited:false,submittedForReview:false,publicReleasePerformed:false};
}
async function main(){
 const [mode,version,number]=process.argv.slice(2),approved=process.env.RONPARK_TESTFLIGHT_APPROVED==='true',api=createAPI({approved});
 if(!/^\d+\.\d+\.\d+$/.test(version||'')||!/^\d+$/.test(number||''))throw Error('Invalid candidate version');
 if(mode==='preflight'){if((await candidate(api,version,number)).build)throw Error('Build number already exists');console.log('Candidate build number is unused');return;}
 if(mode!=='assign'||!approved)throw Error('TestFlight delivery needs final approval');
 console.log(JSON.stringify(await assign({api,version,number})));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={createAPI,candidate,assign};
