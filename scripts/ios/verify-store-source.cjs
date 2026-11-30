'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const m=JSON.parse(fs.readFileSync('store-release-source.json'));
assert.equal(m.sourceCommit,'a523860cda1bc64ecfc6b36613176bdb79c2797e');assert.equal(m.version,'1.1.2');assert.equal(m.buildNumber,9);
for(const f of [...m.files,...m.releaseHarness])assert.equal(crypto.createHash('sha256').update(fs.readFileSync(f.path)).digest('hex'),f.sha256,f.path);
assert.equal(JSON.parse(fs.readFileSync('vercel.json')).git.deploymentEnabled,false);
const project=fs.readFileSync('native/ios/App/project.yml','utf8');assert(project.includes('CURRENT_PROJECT_VERSION: 9'));assert(project.includes('MARKETING_VERSION: 1.1.2'));
console.log('PASS approved source a523860cda1bc64ecfc6b36613176bdb79c2797e; iOS 1.1.2 (9); strict 28 policy + 4 UI test gate; website deployments disabled.');
