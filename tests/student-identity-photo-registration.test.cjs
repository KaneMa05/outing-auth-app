const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createPhotoRegistration } = require('../lib/student-identity-photo-registration.cjs');
const { createHandler } = require('../api/student-devices');
const { createHandler: createPhotoHandler } = require('../api/student-identity-photo');
const photo = 'data:image/jpeg;base64,' + Buffer.from([0xff,0xd8,0xff,0xc0,0,11,8,0,32,0,32,1,1,0x11,0,0xff,0xda,0,2,0,0xff,0xd9]).toString('base64');
const body = {action:'register',studentId:'18002',passwordHash:'password-hash',deviceToken:'device-token'};
async function invoke(handler, payload=body) {
  const res={statusCode:200,setHeader(){},status(code){this.statusCode=code;return this;},json(data){this.data=data;return this;}};
  await handler({method:'POST',headers:{},body:payload},res);return res;
}
function fixture(overrides={}) {
  const student={id:'18002',student_category:'offline',account_type:'student',app_registered_at:null,...overrides};
  let required=false,saved=false,failUpload=false,registers=0;
  const request=async(method,path)=>{
    if(path.startsWith('students?'))return [student];
    if(method==='POST'){required=true;return null;}
    return required?[{student_id:student.id}]:[];
  };
  const storage=async(action)=>{
    if(action==='upload'){if(failUpload)throw Object.assign(new Error('photo_unavailable'),{status:503});saved=true;return;}
    return saved;
  };
  const photoRegistration=createPhotoRegistration({request,storage,enabled:true});
  const handler=createHandler({photoRegistration,register:async()=>{registers++;student.app_registered_at='2026-12-07T12:00:00Z';return {status:'registered',device_id:'test-device',active_count:1};}});
  return {student,handler,photoRegistration,request,storage,get required(){return required;},get saved(){return saved;},get registers(){return registers;},set failUpload(value){failUpload=value;}};
}

test('existing offline students and other categories do not need a photo',async()=>{
  for(const overrides of [{app_registered_at:'2026-01-01T00:00:00Z'},{student_category:'online_managed'},{student_category:'lecture'},{account_type:'teacher'}]){
    const f=fixture(overrides);const result=await invoke(f.handler);
    assert.equal(result.data.ok,true);assert.equal(f.required,false);assert.equal(f.saved,false);
  }
});

test('new offline signup requires either a valid photo or an explicit later choice',async t=>{
  t.mock.method(console,'error',()=>{});
  const f=fixture();
  const missing=await invoke(f.handler);
  assert.equal(missing.data.error,'identity_photo_required');assert.equal(f.required,true);assert.equal(f.registers,0);
  assert.equal((await invoke(f.handler,{...body,deferIdentityPhoto:'true'})).data.error,'identity_photo_required');
  const invalid=await invoke(f.handler,{...body,identityPhoto:'data:image/png;base64,invalid'});
  assert.equal(invalid.data.error,'invalid_photo');assert.equal(f.registers,0);
  const result=await invoke(f.handler,{...body,identityPhoto:photo});
  assert.equal(result.data.ok,true);assert.equal(f.saved,true);assert.equal(f.registers,1);
  assert.equal((await invoke(f.handler)).data.ok,true,'A later login to the registered account does not need a new image');
});

test('photo upload failure stays on the follow-up list without blocking later logins',async t=>{
  t.mock.method(console,'error',()=>{});
  const f=fixture();f.failUpload=true;
  const failed=await invoke(f.handler,{...body,identityPhoto:photo});
  assert.equal(failed.statusCode,503);assert.equal(f.required,true);assert.equal(f.saved,false);assert.equal(f.registers,1);
  const skipped=await invoke(f.handler);
  assert.equal(skipped.data.ok,true);assert.equal(f.required,true);assert.equal(f.saved,false);assert.equal(f.registers,2);
  f.failUpload=false;
  assert.equal((await invoke(f.handler,{...body,identityPhoto:photo})).data.ok,true);assert.equal(f.saved,true);
});

test('a new offline student can defer a photo and sign in again without one',async()=>{
  const f=fixture();
  const deferred=await invoke(f.handler,{...body,deferIdentityPhoto:true});
  assert.equal(deferred.data.ok,true);assert.equal(f.required,true);assert.equal(f.saved,false);
  assert.equal((await invoke(f.handler)).data.ok,true);
  assert.equal((await invoke(f.handler,{...body,identityPhoto:photo})).data.ok,true);assert.equal(f.saved,true);
});

test('mandatory photo owners can view and replace their photo but cannot delete it alone',async()=>{
  let uploads=0,deletes=0;
  const handler=createPhotoHandler({authenticate:async()=>({student_category:'offline'}),required:async()=>true,storage:async action=>{
    if(action==='delete')deletes++;
    if(action==='upload')uploads++;
    return Buffer.from(photo.split(',')[1],'base64');
  }});
  const view=await invoke(handler,{studentId:'18002',action:'view'});
  assert.equal(view.data.required,true);assert.equal(view.data.dataUrl,photo);
  assert.equal((await invoke(handler,{studentId:'18002',action:'delete'})).statusCode,409);assert.equal(deletes,0);
  assert.equal((await invoke(handler,{studentId:'18002',action:'upload',dataUrl:photo})).data.ok,true);assert.equal(uploads,1);
});

test('disabled requirement leaves the existing registration path untouched',async()=>{
  const registration=createPhotoRegistration({enabled:false,request:async()=>assert.fail('Unexpected query'),storage:async()=>assert.fail('Unexpected storage write')});
  assert.equal(await registration.prepare('18002'),null);await registration.complete('18002',null);
});

test('failed password authentication never stores a submitted signup photo',async t=>{
  t.mock.method(console,'error',()=>{});
  const f=fixture();
  const handler=createHandler({photoRegistration:f.photoRegistration,register:async()=>({error:'password_mismatch'})});
  const result=await invoke(handler,{...body,identityPhoto:photo});
  assert.equal(result.statusCode,403);assert.equal(f.saved,false);
});
