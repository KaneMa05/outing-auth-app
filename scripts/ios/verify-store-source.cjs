'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const args=process.argv.slice(2);assert(args.every(a=>a==='--candidate')&&args.length<=1,'Unsupported verification argument');
const candidate=args.includes('--candidate'),m=JSON.parse(fs.readFileSync('store-release-source.json'));
const SOURCE='56bf327e201ce051d2279a5267b658371d5c0194';
const migrations=['20261203110010_interview_job_first_order','20261203110539_interview_feedback_failure_diagnostics'];
assert.equal(m.awaitingFinalUserApproval,candidate,'Final user approval is required before cloud signing');
assert.equal(m.backendDeploymentRequired,true);assert.deepEqual(m.requiredDatabaseMigrations,migrations);
assert.equal(m.kind,'ronpark-focused-testflight');assert.equal(m.version,'1.1.3');assert.equal(m.buildNumber,26);
assert.equal(m.sourceCommit,SOURCE);assert.equal(m.nativeTestsExecutedOn,SOURCE);assert.equal(m.backendSourceCommit,SOURCE);
assert(m.includedCommits.includes('402772fd5178d75bb9cc69f27ea612b21822cf65'));
assert.equal(m.actualDeviceVoiceFlowVerified,false);assert.equal(m.deviceStartupVerificationRequired,true);
assert.equal(m.newTestersInvited,false);assert.equal(m.submittedForReview,false);assert.equal(m.publicReleaseApproved,false);
if(candidate){
 assert.equal(m.backendDeploymentState,'PENDING_APPROVAL');assert.equal(m.backendPublicDomainsVerified,false);
 assert.equal(m.databaseChangesPerformedForThisDelivery,false);assert.deepEqual(m.appliedDatabaseMigrations,[]);
}else{
 assert.equal(m.backendDeploymentState,'READY');assert.equal(m.backendPublicDomainsVerified,true);
 assert(/^dpl_[A-Za-z0-9]+$/.test(m.backendDeployment||''));
 assert.equal(m.databaseChangesPerformedForThisDelivery,true);assert.deepEqual(m.appliedDatabaseMigrations,migrations);
}
for(const f of [...m.files,...m.releaseHarness])assert.equal(crypto.createHash('sha256').update(fs.readFileSync(f.path)).digest('hex'),f.sha256,f.path);
assert.equal(m.files.filter(f=>f.path.startsWith('native/')).length,64);
assert.equal(JSON.parse(fs.readFileSync('vercel.json')).git.deploymentEnabled,false);
const project=fs.readFileSync('native/ios/App/project.yml','utf8');
assert(project.includes('CURRENT_PROJECT_VERSION: 26'));assert(project.includes('MARKETING_VERSION: 1.1.3'));
assert(fs.readFileSync('scripts/ios/build-signed-review.sh','utf8').includes('INTERVIEW_TEST_APP'));
const workflow=fs.readFileSync('.github/workflows/ios-app-review-signed.yml','utf8');
assert(workflow.includes('verify-captured-release.py'));assert(workflow.includes("RONPARK_BUILD_NUMBER: '26'"));
for(const action of ['preflight','assign'])assert(workflow.includes('assign-internal-testflight.cjs '+action+' 1.1.3 26'));
const voice=JSON.parse(fs.readFileSync('docs/testing/speaker-check-ko.json'));
assert.equal(voice.voice,'onyx');assert.equal(voice.runtimeNetworkRequired,false);
assert.equal(voice.sha256,crypto.createHash('sha256').update(fs.readFileSync('native/ios/InterviewNative/Sources/InterviewNative/Resources/speaker-check-ko.wav')).digest('hex'));
console.log(candidate?'PASS exact 1.1.3 (26) local candidate; final approval, two DB migrations and server rollout pending; no signing or upload authorized':'PASS exact 1.1.3 (26) internal-only approved delivery; required server and DB readiness verified');
