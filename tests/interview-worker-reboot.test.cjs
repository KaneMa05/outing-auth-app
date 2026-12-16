'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {prepare,freshStopRequest,remoteControl}=require('../scripts/interview-workers-control.cjs');
const {stopRequested}=require('../lib/interview-worker-control.cjs');

test('successful preparation keeps the drain; any failure lets the next automatic start resume workers',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'reboot-control-')),controlFile=path.join(folder,'stop.json');
 const base={controlFile,control:async()=>({paused:true,active:{core25:0}}),inspect:()=>({workers:[]}),pending:()=>({}),stopLegacy:()=>{},wait:async()=>{}};
 const bootAt='2026-01-01T00:00:00Z';
 try{
  assert.equal((await prepare(base)).readyToReboot,true);
  assert.equal(stopRequested(controlFile),true);
  assert.equal(freshStopRequest(JSON.parse(fs.readFileSync(controlFile,'utf8')),bootAt),true);
  for(const [options,error] of [
   [{control:async()=>{throw Error('server_control_http_404');}},/server_control_http_404/],
   [{pending:()=>({UNCERTAIN:1})},/reboot_blocked_pending_results/],
   [{timeoutMs:0,inspect:()=>({workers:[{id:'answers',pids:[123]}]}),pending:()=>({RUNNING:1})},/drain_timeout_no_process_was_killed/],
  ]){
   await assert.rejects(prepare({...base,...options}),error);
   assert.equal(stopRequested(controlFile),false);
   assert.equal(freshStopRequest(JSON.parse(fs.readFileSync(controlFile,'utf8')),bootAt),false);
  }
 }finally{fs.rmSync(folder,{recursive:true});}
});

test('a missing server endpoint allows resume but never a pause; other errors still block resume',async context=>{
 let status=404;
 context.mock.method(fs,'readFileSync',()=>'INTERVIEW_CORE25_ORIGIN=https://example.test\nINTERVIEW_CORE25_WORKER_TOKEN='+'a'.repeat(43));
 context.mock.method(globalThis,'fetch',async()=>({ok:false,status}));
 assert.deepEqual(await remoteControl('resume'),{paused:false});
 await assert.rejects(remoteControl('pause'),/server_control_http_404/);
 status=500;await assert.rejects(remoteControl('resume'),/server_control_http_500/);
});
