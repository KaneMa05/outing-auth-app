'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
function verify(root='.'){
 const read=p=>fs.readFileSync(root+'/'+p),m=JSON.parse(read('store-release-source.json')),p=JSON.parse(read('docs/releases/appstore-20261204/executed-release.json'));
 assert.equal(m.kind,'ronpark-public-appstore');assert.equal(m.version,'1.1.3');assert.equal(m.buildNumber,29);assert.equal(m.publicReleaseApproved,true);assert.equal(m.awaitingFinalUserApproval,false);
 assert.equal(m.nativeTestsExecutedOn,p.testedSourceCommit);
 assert.equal(m.backendDeploymentState,'READY');assert.equal(m.backendSourceCommit,m.sourceCommit);assert(/^dpl_[A-Za-z0-9]+$/.test(m.backendDeployment));
 assert.deepEqual(m.appliedDatabaseMigrations,['interview_public_live_access']);assert.equal(m.fixedQuestionsInPublicApp,false);assert.equal(m.preparationSkipInPublicApp,false);
 assert.equal(p.kind,'executed-public-release');assert.equal(p.publicPassed,21);assert.equal(p.internalFinalPassed,188);assert.equal(p.serverTestsPassed,457);assert.equal(p.browserChecksPassed,25);
 assert.equal(p.paidVoiceCallsByAgent,0);assert.equal(p.studentMediaDownloaded,false);
 const native=m.files.filter(f=>f.path.startsWith('native/ios/'));assert.equal(native.length,68);assert.deepEqual(native.map(f=>f.path).sort(),Object.keys(p.nativeInputs).sort());
 for(const f of [...m.files,...m.releaseHarness]){assert.equal(hash(read(f.path)),f.sha256,f.path);if(f.path.startsWith('native/ios/'))assert.equal(f.sha256,p.nativeInputs[f.path]);}
 const byFlag={};for(const s of p.sessions){assert.equal(s.configuration,'Release');const counts={Passed:0,Failed:0,Skipped:0};assert.equal(s.cases.length,s.summary.totalTestCount);
  for(const c of s.cases){assert(Object.hasOwn(counts,c.result));counts[c.result]++;(byFlag[s.compilationCondition]??=new Map()).set(c.id,c.result);}
  assert.equal(counts.Passed,s.summary.passedTests);assert.equal(counts.Failed,s.summary.failedTests);assert.equal(counts.Skipped,s.summary.skippedTests);
 }
 for(const [flag,n] of [['INTERVIEW_PRODUCTION',21],['INTERVIEW_TEST_APP',188]]){assert.equal(byFlag[flag].size,n);assert([...byFlag[flag].values()].every(v=>v==='Passed'));}
 const cases=[...byFlag.INTERVIEW_PRODUCTION.keys()];assert.equal(cases.filter(k=>k.includes('/InterviewPublicReleasePolicyTests/')).length,6);assert.equal(cases.filter(k=>k.includes('/InterviewRecordedAnswerPlaybackTests/')).length,14);assert(cases.some(k=>k.includes('/AppStorePublicRootUITests/testPublicBuildKeepsTheWholeStudentWebAppAndHasNoTestRoot')));
 const signing=read('scripts/ios/build-signed-review.sh').toString();assert(signing.includes('INTERVIEW_PRODUCTION'));assert(!signing.includes('INTERVIEW_TEST_APP'));
 assert.equal(JSON.parse(read('vercel.json')).git.deploymentEnabled,false);
 assert(read('native/ios/App/project.yml').toString().includes('CURRENT_PROJECT_VERSION: 29'));
 console.log('PASS public App Store 1.1.3 (29): 68 exact native inputs; 21 public and 188 final internal Release checks; 457 server and 25 browser checks; eligible course access; QA controls hidden');
}
if(require.main===module)verify();module.exports={verify};
