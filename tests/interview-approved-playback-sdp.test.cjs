'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {audioDirections,requireInputOnlyOffer,requireInputOnlyAnswer}=require('../lib/interview-approved-playback-sdp.cjs');
const sdp=direction=>'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na='+direction+'\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
test('input-only SDP must disable model audio before media negotiation',()=>{
 assert(requireInputOnlyOffer(sdp('sendonly')));assert(requireInputOnlyAnswer(sdp('recvonly')));
 for(const d of ['sendrecv','recvonly','inactive'])assert.throws(()=>requireInputOnlyOffer(sdp(d)),/approved_playback_media_unavailable/);
 for(const d of ['sendrecv','sendonly','inactive'])assert.throws(()=>requireInputOnlyAnswer(sdp(d)),/approved_playback_media_unavailable/);
});
test('session direction inheritance cannot hide an unsafe active audio line',()=>{
 assert.deepEqual(audioDirections('v=0\na=sendonly\nm=audio 9 RTP/AVP 0\n'),['sendonly']);
 assert.throws(()=>requireInputOnlyOffer('v=0\na=sendonly\nm=audio 9 RTP/AVP 0\na=sendrecv\n'),/approved_playback_media_unavailable/);
 assert.throws(()=>requireInputOnlyOffer(sdp('sendonly')+'m=audio 9 RTP/AVP 0\na=sendrecv\n'),/approved_playback_media_unavailable/);
 assert.throws(()=>requireInputOnlyOffer('v=0\nm=audio 0 RTP/AVP 0\na=sendonly\n'),/approved_playback_media_unavailable/);
});
