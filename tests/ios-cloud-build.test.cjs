'use strict';
// Exercises the real CI shell flow with synthetic Apple commands, not an iOS build.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),base=path.join(root,'.tmp/ios-cloud-flow-tests');
const bash=process.env.RONPARK_IOS_TEST_BASH||(process.platform==='win32'?'C:/Program Files/Git/bin/bash.exe':'/bin/bash');
let python=process.env.RONPARK_IOS_TEST_PYTHON;
if(!python||!fs.existsSync(python))for(const [command,prefix]of [['python3',[]],['python',[]],['py',['-3']]]){
 const found=cp.spawnSync(command,[...prefix,'-c','import sys; print(sys.executable)'],{encoding:'utf8',timeout:5000,windowsHide:true});
 const executable=found.status===0?found.stdout.trim():'';if(executable&&fs.existsSync(executable)){python=executable;break;}
}
const skip=!fs.existsSync(bash)||!python?'A local Bash and Python are required for synthetic CI flow tests':false;
const posix=file=>process.platform==='win32'?file.replace(/\\/g,'/').replace(/^([A-Za-z]):/,(_,drive)=>'/'+drive.toLowerCase()):file;
const exampleNames=[...fs.readFileSync(path.join(root,'native/ios/App/Tests/Policy/NativePracticeExamplesTests.swift'),'utf8').matchAll(/func (test\w+)\(/g)].map(match=>match[1]);
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value,{mode:0o755});};
function fixture(scenario='success',selection='all'){
 fs.mkdirSync(base,{recursive:true});const dir=fs.mkdtempSync(path.join(base,'flow-')),bin=path.join(dir,'bin');
 fs.mkdirSync(path.join(dir,'native/ios/App'),{recursive:true});fs.mkdirSync(path.join(dir,'temp'));
 for(const name of ['build-cloud.sh','select-simulator.py','prepare-simulator.py','verify-test-results.py'])write(path.join(dir,'scripts/ios',name),fs.readFileSync(path.join(root,'scripts/ios',name),'utf8').replace(/\r\n/g,'\n'));
 write(path.join(bin,'uname'),'#!/usr/bin/env bash\nprintf "Darwin\\n"\n');
 write(path.join(bin,'python3'),'#!/usr/bin/env bash\nexec "$FLOW_PYTHON" "$@"\n');
 write(path.join(bin,'xcodegen'),'#!/usr/bin/env bash\nprintf "xcodegen\\n" >> "$FLOW_CALLS"\nmkdir -p RonparkStudy.xcodeproj\n');
 write(path.join(bin,'xcodebuild'),`#!/usr/bin/env bash
set -eu
printf 'xcodebuild' >> "$FLOW_CALLS"; printf ' <%s>' "$@" >> "$FLOW_CALLS"; printf '\\n' >> "$FLOW_CALLS"
flag_value() { local wanted="$1"; shift; while [[ $# -gt 0 ]]; do if [[ "$1" == "$wanted" ]]; then shift; printf '%s' "$1"; return; fi; shift; done; return 1; }
for argument in "$@"; do
 case "$argument" in
  build-for-testing) derived=$(flag_value -derivedDataPath "$@"); mkdir -p "$derived/Build/Products/Debug-iphonesimulator/RonparkStudy.app" ;;
  test-without-building)
   if [[ "$FLOW_SCENARIO" == test-fails ]]; then printf 'Synthetic failing tests\\n'; exit 65; fi
   result=$(flag_value -resultBundlePath "$@")
   if [[ "$FLOW_SCENARIO" != missing-result ]]; then mkdir -p "$result"; fi
   printf 'Synthetic tests invoked\\n' ;;
  archive) archive=$(flag_value -archivePath "$@"); mkdir -p "$archive" ;;
 esac
done
`);
 write(path.join(bin,'xcrun'),`#!/usr/bin/env bash
set -eu
printf 'xcrun' >> "$FLOW_CALLS"; printf ' <%s>' "$@" >> "$FLOW_CALLS"; printf '\\n' >> "$FLOW_CALLS"
if [[ "$1" == simctl ]]; then
 if [[ "$2" == list ]]; then printf '%s\\n' '{"devices":{"com.apple.CoreSimulator.SimRuntime.iOS-26-0":[{"name":"iPhone Synthetic","udid":"11111111-1111-4111-8111-111111111111","isAvailable":true}]}}'; fi
 exit 0
fi
if [[ "$1" == xcresulttool && "$2" == get && "$3" == test-results ]]; then
 case "$4" in summary) cat "$FLOW_SUMMARY";; tests) cat "$FLOW_RESULTS";; *) exit 98;; esac
 exit 0
fi
if [[ "$1" == xcresulttool && "$2" == export ]]; then exit 0; fi
exit 97
`);
 write(path.join(bin,'ditto'),`#!/usr/bin/env bash
set -eu
printf 'ditto' >> "$FLOW_CALLS"; printf ' <%s>' "$@" >> "$FLOW_CALLS"; printf '\\n' >> "$FLOW_CALLS"
for destination in "$@"; do :; done
mkdir -p "$(dirname "$destination")"; printf 'synthetic archive' > "$destination"
`);
 const selectedNames=selection==='caption-editor'?['testSyntheticCaptionEditor']:exampleNames;
 const suite=selection==='caption-editor'?'NativeCaptionEditorTests':'NativePracticeExamplesTests';
 const names=scenario==='missing-example-test'?selectedNames.slice(0,-1):selectedNames;
 const nodes=names.map((name,index)=>({name:name+'()',nodeIdentifier:suite+'/'+name+'()',nodeType:'Test Case',result:scenario==='failed-summary'&&index===0?'Failed':'Passed'}));
 let tree={testNodes:[{name:'All tests',children:[{name:suite,nodeType:'Test Suite',result:scenario==='failed-summary'?'Failed':'Passed',children:nodes}]}]};
 let testCount=selectedNames.length;
 if(selection==='release-focused'){
  const policy=[...nodes,...Array.from({length:21},(_,i)=>({name:'testPolicy'+i,nodeIdentifier:'Policy/testPolicy'+i,nodeType:'Test Case',result:'Passed'}))];
  const uiNames=['NativePracticeNavigationTests/testBothModesPushNativePreparationAndReturnToList','NativeCaptionEditorTests/testEditingKeepsDraftWhenCancelIsDismissedAndSavesCorrection','NativePracticeExamplesScreenTests/testJobResultsAndHistoryKeepRegisteredExampleAlongsideRecordingAndCaption','NativePracticeExamplesScreenTests/testPersonalityResultsAndHistoryKeepRegisteredExampleAlongsideRecordingAndCaption'];
  if(scenario==='missing-release-ui')uiNames.pop();
  const ui=uiNames.map(name=>({name:name.split('/').at(-1)+'()',nodeIdentifier:name+'()',nodeType:'Test Case',result:'Passed'}));
  tree={testNodes:[{name:'InterviewPolicyTests',children:policy},{name:'InterviewUITests',children:ui}]};testCount=32;
 }
 const total=scenario==='zero-summary'?0:testCount,failed=scenario==='failed-summary'?1:0;
 const summary={result:failed?'Failed':'Passed',totalTestCount:total,passedTests:Math.max(0,total-failed),failedTests:failed,skippedTests:0};
 write(path.join(dir,'summary.json'),JSON.stringify(summary));write(path.join(dir,'tests.json'),JSON.stringify(tree));
 const env={...process.env,PYTHONUTF8:'1',FLOW_BIN:posix(bin),FLOW_SCRIPT:posix(path.join(dir,'scripts/ios/build-cloud.sh')),FLOW_PYTHON:posix(python),FLOW_CALLS:posix(path.join(dir,'calls.log')),FLOW_SCENARIO:scenario,FLOW_SUMMARY:posix(path.join(dir,'summary.json')),FLOW_RESULTS:posix(path.join(dir,'tests.json')),RUNNER_TEMP:posix(path.join(dir,'temp')),RONPARK_IOS_TEST_SELECTION:selection,RONPARK_IOS_SIMULATOR_OS:'',RONPARK_IOS_SIMULATOR_NAME:'',RONPARK_IOS_SIMULATOR_PREWARM:'0',RONPARK_SKIP_UNSIGNED_ARCHIVE:'0',GITHUB_SHA:'synthetic-ci-regression'};
 delete env.MSYS2_ARG_CONV_EXCL;
 const result=cp.spawnSync(bash,['--noprofile','--norc','-c','export PATH="$FLOW_BIN:$PATH"; exec bash "$FLOW_SCRIPT"'],{cwd:dir,env,encoding:'utf8',timeout:60000,maxBuffer:3e6,windowsHide:true});
 const output=(result.stdout||'')+(result.stderr||''),calls=fs.existsSync(path.join(dir,'calls.log'))?fs.readFileSync(path.join(dir,'calls.log'),'utf8'):'';
 const statusFile=path.join(dir,'artifacts/ios-cloud/build-status.json'),status=fs.existsSync(statusFile)?JSON.parse(fs.readFileSync(statusFile,'utf8')):null;
 return {dir,result,output,calls,status,archive:path.join(dir,'artifacts/ios-cloud/RonparkStudy-unsigned.xcarchive.zip')};
}
test('all selection invokes tests, verifies positive results and only then permits an unsigned archive',{skip},()=>{
 assert(exampleNames.length>=7,'Regression must include the real seven example tests');
 const run=fixture();assert.equal(run.result.status,0,run.output);assert(run.calls.includes(' <test-without-building>'),run.calls);assert(run.calls.indexOf(' <test-without-building>')<run.calls.indexOf(' <archive>'),run.calls);assert(fs.existsSync(run.archive));assert.equal(run.status?.success,true);
 const verified=JSON.parse(fs.readFileSync(path.join(run.dir,'artifacts/ios-cloud/test-verification.json'),'utf8'));assert.equal(verified.passed,exampleNames.length);assert.equal(verified.failed,0);assert.equal(verified.exampleTestsPassed.length,exampleNames.length);
});
test('a failed test command propagates failure and prevents archive creation',{skip},()=>{
 const run=fixture('test-fails');assert.notEqual(run.result.status,0,run.output);assert(run.calls.includes(' <test-without-building>'));assert(!run.calls.includes(' <archive>'));assert(!fs.existsSync(run.archive));assert.equal(run.status?.success,false);
});
for(const scenario of ['zero-summary','failed-summary','missing-result','missing-example-test'])test(scenario+' cannot produce a successful build or device archive',{skip},()=>{
 const run=fixture(scenario);assert.notEqual(run.result.status,0,run.output);assert(run.calls.includes(' <test-without-building>'));assert(!run.calls.includes(' <archive>'));assert(!fs.existsSync(run.archive));assert.equal(run.status?.success,false);
});
test('caption-editor selection forwards its only-testing argument and still requires real test evidence',{skip},()=>{
 const run=fixture('success','caption-editor');assert.equal(run.result.status,0,run.output);assert(run.calls.includes(' <-only-testing:InterviewUITests/NativeCaptionEditorTests>'));assert.equal(run.status?.success,true);
});
test('release-focused selection requires 28 policy tests and navigation, caption and both example screens',{skip},()=>{
 const run=fixture('success','release-focused');assert.equal(run.result.status,0,run.output);
 for(const selection of ['InterviewPolicyTests','InterviewUITests/NativePracticeNavigationTests','InterviewUITests/NativeCaptionEditorTests','InterviewUITests/NativePracticeExamplesScreenTests'])assert(run.calls.includes(' <-only-testing:'+selection+'>'),run.calls);
 const verified=JSON.parse(fs.readFileSync(path.join(run.dir,'artifacts/ios-cloud/test-verification.json'),'utf8'));assert.equal(verified.passed,32);assert.equal(verified.policyTestsPassed,28);
});
test('missing actual release UI execution blocks archive even when the summary reports success',{skip},()=>{
 const run=fixture('missing-release-ui','release-focused');assert.notEqual(run.result.status,0,run.output);assert(!run.calls.includes(' <archive>'));assert.equal(run.status?.success,false);
});
