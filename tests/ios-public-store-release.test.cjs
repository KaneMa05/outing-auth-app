'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAPI,inspect,prepare,submit}=require('../scripts/ios/store-public-release.cjs');
function fixture({state='PREPARE_FOR_SUBMISSION',uploaded=true,mismatch=false}={}){
 const calls=[];const review={id:'review',attributes:{demoAccountRequired:true,demoAccountName:'private-review-user',demoAccountPassword:'private-review-password'}};
 const current={id:'candidate',attributes:{versionString:'1.1.3',appVersionState:state,releaseType:'AFTER_APPROVAL'},relationships:{build:{data:{id:mismatch?'wrong':'public29'}}}};
 const records={
 '/v1/apps/6827374000/appStoreVersions':{data:[{id:'prior',attributes:{versionString:'1.1.2',appVersionState:'READY_FOR_DISTRIBUTION'}},current]},
 '/v1/builds':{data:uploaded?[{id:'public29',attributes:{version:'29',processingState:'VALID'},relationships:{preReleaseVersion:{data:{id:'train'}}}}]:[],included:[{id:'train',attributes:{version:'1.1.3'}}]},
 '/v1/apps/6827374000/reviewSubmissions':{data:[]},
 };
 const api=async(path,options={})=>{calls.push({path,...options});if(options.method&&options.method!=='GET')throw Error('Unexpected write');if(records[path])return records[path];if(path.endsWith('/appStoreReviewDetail'))return {data:review};if(path.endsWith('/appStoreVersionLocalizations'))return {data:[{id:path.includes('prior')?'old-ko':'new-ko',attributes:{locale:'ko',description:'Public app',whatsNew:'Update'}}]};if(path.endsWith('/appScreenshotSets'))return {data:[{id:'screenshots',attributes:{screenshotDisplayType:'APP_IPHONE_67'}}]};if(path.endsWith('/appScreenshots'))return {data:[{id:'shot'}]};throw Error('Unknown read '+path);};
 return {api,calls};
}
test('Apple write API rejects unapproved mutations and unrelated endpoints before touching the network',async()=>{
 let requests=0;const api=createAPI({fetchImpl:async()=>{requests++;throw Error('network');},getToken:()=> 'not-a-secret'});
 await assert.rejects(api('/v1/appStoreVersions',{method:'POST',body:{}}),/Unapproved/);
 await assert.rejects(api('/v1/users'),/Unapproved/);assert.equal(requests,0);
});
test('App Store inspection redacts existing review login and password and performs only reads',async()=>{
 const f=fixture(),logs=[],old=console.log;console.log=x=>logs.push(x);try{await inspect(f.api);}finally{console.log=old;}
 const text=logs.join('');assert(!text.includes('private-review'));assert(text.includes('credentialsPresent'));assert(f.calls.every(x=>!x.method||x.method==='GET'));
});
test('missing uploaded public build stops preparation before writes',async()=>{
 const f=fixture({uploaded:false});await assert.rejects(prepare(f.api),/finish processing/);assert(f.calls.every(x=>!x.method));
});
test('submission cannot use a different binary or TestFlight-only root',async()=>{
 const f=fixture({mismatch:true});await assert.rejects(submit(f.api),/build mismatch/);assert(f.calls.every(x=>!x.method));
});
test('already waiting for review is read-only and never blindly resubmits',async()=>{
 const f=fixture({state:'WAITING_FOR_REVIEW'});await submit(f.api);assert(f.calls.every(x=>!x.method));
});

test('public review summary preserves room for the existing login and business notes',()=>{const {releaseNotes}=require('../scripts/ios/store-public-release.cjs');assert(releaseNotes.length<500);assert(releaseNotes.includes('OpenAI'));assert(releaseNotes.includes('Other'));});
