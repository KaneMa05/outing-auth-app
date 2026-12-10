'use strict';
const tracks=require('./interview-tracks.json');
const primary=new Set(['공채','항해','기관','방제','관제']);
const specialties=tracks.filter(track=>!primary.has(track)&&track!=='기타');
const validTrack=track=>tracks.includes(track);
// Keep practice access aligned with public.ip_track_matches, including legacy 기타 accounts.
function trackScope(track){
 if(!validTrack(track))throw Error('invalid_request');
 return track==='기타'?[track,...specialties]:specialties.includes(track)?[track,'기타']:[track];
}
function matchesTrack(track,content){
 return validTrack(track)&&Array.isArray(content)&&(!content.length||trackScope(track).some(value=>content.includes(value)));
}
function trackFilter(track){
 return '('+trackScope(track).map(value=>'tracks.cs.{'+(/[(),]/.test(value)?JSON.stringify(value):value)+'}').concat('tracks.eq.{}').join(',')+')';
}
module.exports={validTrack,matchesTrack,trackFilter};
