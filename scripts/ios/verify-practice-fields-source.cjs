'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const old=require('../../store-release-source.json'),approved=require('../../practice-fields-release-source.json');
const hash=path=>{const data=fs.readFileSync(path);return crypto.createHash('sha256').update(/\.(png|wav)$/.test(path)?data:data.toString('utf8').replace(/\r\n/g,'\n')).digest('hex');};
const changed=new Set(['native/ios/App/project.yml',...Object.keys(approved.changedNativeInputs)]);
let checked=0;
for(const row of old.files.filter(row=>row.path.startsWith('native/ios/'))){
 if(!changed.has(row.path))assert.equal(hash(row.path),row.sha256,row.path);
 checked++;
}
for(const [path,expected] of Object.entries(approved.changedNativeInputs))assert.equal(hash(path),expected,path);
const project=fs.readFileSync('native/ios/App/project.yml','utf8');
assert(project.includes('CURRENT_PROJECT_VERSION: 30')&&project.includes('MARKETING_VERSION: 1.1.4'));
assert(fs.readFileSync('scripts/ios/build-signed-review.sh','utf8').includes('INTERVIEW_PRODUCTION'));
assert.equal(approved.sourceCommit,'638f179');assert.equal(approved.publicReleaseApproved,true);
assert.equal(JSON.parse(fs.readFileSync('vercel.json','utf8')).git.deploymentEnabled,false);
console.log('PASS '+checked+' native inputs: approved public baseline with only practice policy/tests and version changes');
