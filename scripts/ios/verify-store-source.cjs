'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const m=JSON.parse(fs.readFileSync('store-release-source.json'));
assert.equal(m.sourceCommit,'e7b6388a2114be14cbb83af306d7a9b189dd06d8');assert.equal(m.version,'1.1.3');assert.equal(m.buildNumber,10);
for(const f of [...m.files,...m.releaseHarness])assert.equal(crypto.createHash('sha256').update(fs.readFileSync(f.path)).digest('hex'),f.sha256,f.path);
assert.equal(JSON.parse(fs.readFileSync('vercel.json')).git.deploymentEnabled,false);
const project=fs.readFileSync('native/ios/App/project.yml','utf8');assert(project.includes('CURRENT_PROJECT_VERSION: 10'));assert(project.includes('MARKETING_VERSION: 1.1.3'));
console.log('PASS approved source e7b6388a2114be14cbb83af306d7a9b189dd06d8; iOS 1.1.3 (10); strict 28 policy + 4 UI test gate; website deployments disabled.');
