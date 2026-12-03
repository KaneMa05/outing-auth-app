'use strict';

// Direction is negotiated before any media starts. Never rewrite a provider's
// answer or fall back to an offer that permits unreviewed incoming audio.
function audioDirections(sdp){
 if(typeof sdp!=='string'||!sdp.startsWith('v=0'))throw Error('invalid_request');
 let inherited='sendrecv',sessionDirectionSeen=false,media=null;const audio=[];
 for(const line of sdp.split(/\r?\n/u)){
  if(line.startsWith('m=')){
   const fields=line.slice(2).trim().split(/\s+/u);
   media={type:fields[0],active:fields[1]!== '0',direction:inherited,directionSeen:false};
   if(media.type==='audio')audio.push(media);
  }else if(/^a=(sendrecv|sendonly|recvonly|inactive)$/u.test(line)){
   const direction=line.slice(2);
   if(media){if(media.directionSeen)throw Error('approved_playback_media_unavailable');media.directionSeen=true;media.direction=direction;}
   else{if(sessionDirectionSeen)throw Error('approved_playback_media_unavailable');sessionDirectionSeen=true;inherited=direction;}
  }
 }
 return audio.filter(m=>m.active).map(m=>m.direction);
}
function requireDirection(sdp,direction){
 const directions=audioDirections(sdp);
 if(directions.length!==1||directions[0]!==direction)throw Error('approved_playback_media_unavailable');
 return true;
}
const requireInputOnlyOffer=sdp=>requireDirection(sdp,'sendonly');
const requireInputOnlyAnswer=sdp=>requireDirection(sdp,'recvonly');
module.exports={audioDirections,requireInputOnlyOffer,requireInputOnlyAnswer};
