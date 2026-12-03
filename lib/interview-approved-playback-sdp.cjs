'use strict';

// This protocol keeps Live's normal bidirectional RTP negotiation. Native must
// retain its pre-created receiver track, disabled with gain zero BEFORE offer,
// for the whole call. SDP shape validation alone does not mute received audio.
function audioDirections(sdp){
 if(typeof sdp!=='string'||sdp.length>240000||sdp.includes('\0'))throw Error('invalid_request');
 const lines=sdp.split(/\r\n|\r|\n/u).map(line=>line.trim()).filter(Boolean);
 if(lines[0]!=='v=0')throw Error('invalid_request');
 let inherited='sendrecv',sessionDirectionSeen=false,media=null;const audio=[];
 for(const line of lines){
  if(line.startsWith('m=')){
   const fields=line.slice(2).trim().split(/\s+/u);
   if(fields.length<4||!/^\d+$/u.test(fields[1])||Number(fields[1])>65535)throw Error('approved_playback_media_unavailable');
   media={type:fields[0],active:Number(fields[1])!==0,direction:inherited,directionSeen:false};
   if(media.type==='audio')audio.push(media);
  }else if(/^a=(sendrecv|sendonly|recvonly|inactive)$/u.test(line)){
   const direction=line.slice(2);
   if(media){if(media.directionSeen)throw Error('approved_playback_media_unavailable');media.directionSeen=true;media.direction=direction;}
   else{if(sessionDirectionSeen)throw Error('approved_playback_media_unavailable');sessionDirectionSeen=true;inherited=direction;}
  }
 }
 return audio.filter(m=>m.active).map(m=>m.direction);
}
function requireMutedRtc(sdp){
 const directions=audioDirections(sdp);
 if(directions.length!==1||directions[0]!=='sendrecv')throw Error('approved_playback_media_unavailable');
 return true;
}
const requireMutedRtcOffer=sdp=>requireMutedRtc(sdp);
const requireMutedRtcAnswer=sdp=>requireMutedRtc(sdp);
module.exports={audioDirections,requireMutedRtcOffer,requireMutedRtcAnswer};
