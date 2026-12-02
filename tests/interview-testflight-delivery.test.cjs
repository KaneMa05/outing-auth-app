'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createAPI,assign}=require('../scripts/ios/assign-internal-testflight.cjs');
test('delivery API denies store review, tester invitations and all writes without approval',async()=>{
 let calls=0;const api=createAPI({getToken:()=>'',fetchImpl:async()=>{calls++;throw Error('unexpected');}});
 for(const [path,method,body] of [['/v1/apps/6827374000/appStoreVersions','POST',{}],['/v1/betaTesters','POST',{}],['/v1/betaGroups/a/relationships/builds','POST',{data:[{type:'builds',id:'b'}]}]])await assert.rejects(api(path,{method,body}),/Unapproved/);
 assert.equal(calls,0);
});
test('only existing internal groups receive the validated build; external groups and testers remain unchanged',async()=>{
 const calls=[];const api=async(path,options={})=>{calls.push([path,options]);
  if(path==='/v1/builds')return {data:[{id:'build11',attributes:{version:'11',processingState:'VALID',usesNonExemptEncryption:false},relationships:{preReleaseVersion:{data:{id:'train'}}}}],included:[{id:'train',attributes:{version:'1.1.3'}}]};
  if(path.endsWith('/betaGroups'))return {data:[{id:'internal',attributes:{isInternalGroup:true}},{id:'external',attributes:{isInternalGroup:false}}]};
  if(path.endsWith('/relationships/builds'))return {};
  if(path==='/v1/betaGroups/internal/builds')return {data:[{id:'build11'}]};throw Error('unexpected');};
 const result=await assign({api,version:'1.1.3',number:'11'});assert.equal(result.existingInternalGroups,1);assert.equal(result.newTestersInvited,false);
 assert.equal(calls.filter(c=>c[1].method==='POST').length,1);assert(!calls.some(c=>c[0].includes('external')));
});
test('failed processing or unconfirmed group access never claims successful TestFlight availability',async()=>{
 const api=async()=>({data:[{id:'b',attributes:{version:'11',processingState:'INVALID'},relationships:{preReleaseVersion:{data:{id:'t'}}}}],included:[{id:'t',attributes:{version:'1.1.3'}}]});
 await assert.rejects(assign({api,version:'1.1.3',number:'11'}),/processing failed/);
});
