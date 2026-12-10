'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {audioDirections,requireMutedRtcOffer,requireMutedRtcAnswer}=require('../lib/interview-approved-playback-sdp.cjs');
const sdp=direction=>'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na='+direction+'\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
test('approved PCM retains the normal sendrecv transport; native must mute its receiver before offer',()=>{
 assert(requireMutedRtcOffer(sdp('sendrecv')));assert(requireMutedRtcAnswer(sdp('sendrecv')));
 for(const d of ['sendonly','recvonly','inactive']){
  assert.throws(()=>requireMutedRtcOffer(sdp(d)),/approved_playback_media_unavailable/);
  assert.throws(()=>requireMutedRtcAnswer(sdp(d)),/approved_playback_media_unavailable/);
 }
 assert.deepEqual(Object.keys(require('../lib/interview-approved-playback-sdp.cjs')).sort(),['audioDirections','requireMutedRtcAnswer','requireMutedRtcOffer']);
});
test('session inheritance and defaults still require exactly one active sendrecv audio section',()=>{
 assert.deepEqual(audioDirections('v=0\na=sendrecv\nm=audio 9 RTP/AVP 0\n'),['sendrecv']);
 assert(requireMutedRtcOffer('v=0\nm=audio 9 RTP/AVP 0\n'));
 assert.throws(()=>requireMutedRtcOffer('v=0\na=sendrecv\nm=audio 9 RTP/AVP 0\na=sendonly\n'),/approved_playback_media_unavailable/);
 assert.throws(()=>requireMutedRtcOffer(sdp('sendrecv')+'m=audio 9 RTP/AVP 0\na=sendrecv\n'),/approved_playback_media_unavailable/);
 assert.throws(()=>requireMutedRtcOffer('v=0\nm=audio 0 RTP/AVP 0\na=sendrecv\n'),/approved_playback_media_unavailable/);
});
test('duplicate direction declarations at either level cannot hide an unsupported negotiation',()=>{
 for(const value of [sdp('sendrecv').replace('a=sendrecv','a=sendrecv\r\na=sendonly'),sdp('sendrecv').replace('a=sendrecv','a=sendrecv\r\na=sendrecv'),'v=0\na=sendrecv\na=sendrecv\nm=audio 9 RTP/AVP 0\n']){
  assert.throws(()=>requireMutedRtcOffer(value),/approved_playback_media_unavailable/);assert.throws(()=>requireMutedRtcAnswer(value),/approved_playback_media_unavailable/);
 }
});
test('malformed versions, ports and embedded NUL cannot pass a shape guard',()=>{
 for(const value of ['v=0bad\nm=audio 9 RTP/AVP 0\na=sendrecv\n',sdp('sendrecv')+'\0',sdp('sendrecv').replace('audio 9','audio -1'),sdp('sendrecv').replace('audio 9','audio 65536'),sdp('sendrecv').replace('audio 9','audio 9/2'),'v=0\nm=audio 9\n'])assert.throws(()=>requireMutedRtcOffer(value));
});
