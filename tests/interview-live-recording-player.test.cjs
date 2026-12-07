'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const load=()=>import('../client/interview-live-recording-player.mjs');
test('saved PCM byte boundaries map to exact positions in the full recording',async()=>{
 const {turnAudioRange}=await load();
 assert.deepEqual(turnAudioRange({audioStartBytes:144000,audioEndBytes:384000}),{start:3,end:8,duration:5});
 assert.deepEqual(turnAudioRange({audioStartBytes:0,audioEndBytes:48000}),{start:0,end:1,duration:1});
});
test('legacy, malformed and empty boundaries never produce guessed playback segments',async()=>{
 const {turnAudioRange}=await load();
 for(const turn of [null,{}, {audioStartBytes:0,audioEndBytes:0},{audioStartBytes:-2,audioEndBytes:48000},{audioStartBytes:48000,audioEndBytes:2},{audioStartBytes:'0',audioEndBytes:48000},{audioStartBytes:1,audioEndBytes:48000},{audioStartBytes:0,audioEndBytes:Infinity},{audioStartBytes:0,audioEndBytes:60000002}])assert.equal(turnAudioRange(turn),null);
});
test('missing audio and old recordings retain an explicit whole-recording fallback',async()=>{
 const {renderTurnAudio,audioClock}=await load();
 assert.match(renderTurnAudio({},0,true),/전체 녹음/);assert.doesNotMatch(renderTurnAudio({},0,true),/data-turn-listen/);
 assert.doesNotMatch(renderTurnAudio({audioStartBytes:0,audioEndBytes:48000},0,false),/data-turn-listen/);
 assert.match(renderTurnAudio({audioStartBytes:48000,audioEndBytes:144000},1,true),/2번 문답 구간 듣기/);
 assert.equal(audioClock(65.9),'1:05');
});
