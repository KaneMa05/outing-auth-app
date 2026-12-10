'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {MicrophoneGate}=require('../lib/interview-microphone-gate.cjs');
const {speech}=require('./helpers/interview-pcm.cjs');
test('quiet background, DC bias and single click cannot create speech evidence',()=>{
 const gate=new MicrophoneGate();
 for(let n=0;n<100;n++)assert.equal(gate.activity(speech(100,100)).audible,false);
 const dc=Buffer.alloc(4800);for(let n=0;n<dc.length;n+=2)dc.writeInt16LE(6000,n);
 assert.equal(gate.activity(dc.toString('base64')).audible,false);
 assert.equal(gate.activity(speech(20,15000)).audible,false);
 assert.equal(gate.activity(Buffer.alloc(960).toString('base64')).audible,false);
});
test('short quiet speech and 20ms fragmented speech remain detectable',()=>{
 const gate=new MicrophoneGate();gate.observe(speech(1000,60));
 assert.equal(gate.activity(speech(120,400)).audible,true);
 const fragmented=new MicrophoneGate();assert.equal(fragmented.activity(speech(20)).audible,false);
 assert.equal(fragmented.activity(speech(20)).audible,false);assert.equal(fragmented.activity(speech(20)).audible,true);
});
test('muted background calibrates conservatively without a loud frame permanently blocking speech',()=>{
 const gate=new MicrophoneGate();gate.observe(speech(1000,200));gate.observe(speech(20,16000));
 assert.equal(gate.activity(speech(100,200)).audible,false);assert.equal(gate.activity(speech(200,3000)).audible,true);
});
