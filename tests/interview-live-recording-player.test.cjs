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
 assert.match(renderTurnAudio({audioStartBytes:48000,audioEndBytes:144000},1,true),/2번 문답 질문과 답변 함께 듣기/);
 assert.equal(audioClock(65.9),'1:05');
});

class DeferredAudio extends EventTarget{
 constructor(){super();this.readyState=0;this.networkState=0;this.duration=30;this.seeking=false;this._time=0;}
 load(){this.networkState=2;}
 get currentTime(){return this._time;}
 set currentTime(value){this._time=value;this.seeking=true;this.readyState=1;}
 metadata(){this.readyState=1;this.dispatchEvent(new Event('loadedmetadata'));}
 completeSeek(){this.readyState=4;this.seeking=false;this.dispatchEvent(new Event('seeked'));}
}
test('cold playback waits for metadata and the completed seek before becoming ready',async()=>{
 const {seekAudioReady}=await load(),audio=new DeferredAudio();let ready=false;
 const pending=seekAudioReady(audio,5).then(()=>{ready=true;});
 assert.equal(ready,false);audio.metadata();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(audio.currentTime,5);assert.equal(audio.seeking,true);assert.equal(ready,false);
 audio.completeSeek();await pending;assert.equal(ready,true);
});
test('leaving while the start position is loading cancels the pending playback preparation',async()=>{
 const {seekAudioReady}=await load(),audio=new DeferredAudio(),cancel=new AbortController();
 const pending=seekAudioReady(audio,5,{signal:cancel.signal});cancel.abort();
 await assert.rejects(pending,error=>error.name==='AbortError');
 audio.metadata();audio.completeSeek();
});
test('a missing start or a metadata failure never silently falls back to another position',async()=>{
 const {seekAudioReady}=await load(),audio=new DeferredAudio();audio.readyState=1;
 await assert.rejects(seekAudioReady(audio,31),/recording_range_unavailable/);
 const broken=new DeferredAudio(),pending=seekAudioReady(broken,2);broken.dispatchEvent(new Event('error'));
 await assert.rejects(pending,/recording_unavailable/);
});
