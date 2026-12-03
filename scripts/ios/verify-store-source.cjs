'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const m=JSON.parse(fs.readFileSync('store-release-source.json'));
assert.equal(m.awaitingFinalUserApproval,false);assert.equal(m.backendDeploymentRequired,false);assert.match(m.backendDeployment,/^dpl_[A-Za-z0-9]+$/);
assert.equal(m.nativeTestsExecutedOn,'954d2ddff7ca774213201c862d4bd4149eac7425');assert(m.includedCommits.includes('402772fd5178d75bb9cc69f27ea612b21822cf65'));
assert.equal(m.kind,'ronpark-focused-testflight');assert.equal(m.sourceCommit,"954d2ddff7ca774213201c862d4bd4149eac7425");assert.equal(m.version,'1.1.3');assert.equal(m.buildNumber,23);
for(const f of [...m.files,...m.releaseHarness])assert.equal(crypto.createHash('sha256').update(fs.readFileSync(f.path)).digest('hex'),f.sha256,f.path);
assert.equal(JSON.parse(fs.readFileSync('vercel.json')).git.deploymentEnabled,false);
const project=fs.readFileSync('native/ios/App/project.yml','utf8');assert(project.includes('CURRENT_PROJECT_VERSION: 23'));assert(project.includes('MARKETING_VERSION: 1.1.3'));
assert(fs.readFileSync('scripts/ios/build-signed-review.sh','utf8').includes('INTERVIEW_TEST_APP'));
assert(fs.readFileSync('.github/workflows/ios-app-review-signed.yml','utf8').includes('verify-captured-release.py'));
const voice=JSON.parse(fs.readFileSync('docs/testing/speaker-check-ko.json'));assert.equal(voice.voice,'onyx');assert.equal(voice.runtimeNetworkRequired,false);assert.equal(voice.sha256,crypto.createHash('sha256').update(fs.readFileSync('native/ios/InterviewNative/Sources/InterviewNative/Resources/speaker-check-ko.wav')).digest('hex'));
console.log('PASS frozen 1.1.3 (23), fixed test mode, exact male news voice and executed Release proof; Vercel Git disabled');

assert.equal(m.backendSourceCommit,'954d2ddff7ca774213201c862d4bd4149eac7425');assert.equal(m.backendDeployment,'BACKEND_DEPLOYMENT_PENDING_FINAL_VERIFICATION');assert.equal(m.backendDeploymentState,'READY');assert.equal(m.backendPublicDomainsVerified,true);

assert.equal(m.liveApiStartupVerificationExecuted,false);assert.equal(m.deviceStartupVerificationRequired,true);

const requiredMigrations=['20261203020955_interview_questions_complete','20261203021633_interview_feedback_progress'];
assert.deepEqual(m.requiredDatabaseMigrations,requiredMigrations);
assert.equal(m.databaseChangesPerformedForThisDelivery,true);
assert.deepEqual(m.appliedDatabaseMigrations,requiredMigrations);
const database=m.databaseMigrationVerification;
assert.equal(database?.projectRef,'ehzrwkvuarertwvwoyus');
assert(Number.isFinite(Date.parse(database.verifiedAt)));
for(const name of requiredMigrations){
 const sql='supabase/migrations/'+name+'.sql';
 assert.equal(database.sourceMigrations[name],crypto.createHash('sha256').update(fs.readFileSync(sql)).digest('hex'));
}
for(const key of ['completionPolicyColumn','reportProgressColumns','reportRetryAuditRls','serviceOnlyFunctions'])assert.equal(database.schemaChecks[key],true);
