'use strict';
// Routing markers never grant access. Public clients still need active interview
// enrollment; QA clients retain their separate mock-test grant and allowlist.
function testAppFields(req){
 if(req.headers?.['x-interview-live-app']==='1')return {testApp:true,publicLive:true};
 return req.headers?.['x-interview-test-app']==='1'?{testApp:true}:{};
}
module.exports={testAppFields};
