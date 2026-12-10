'use strict';
const {randomUUID}=require('node:crypto');

// Model the documented Live transport acknowledgment, not audio delivery.
function acknowledgeInput(event,receive){
 if(!['session.input_audio.mute','session.input_audio.unmute'].includes(event.type))return;
 receive({type:event.type==='session.input_audio.mute'?'session.input_audio.muted':'session.input_audio.unmuted',client_event_id:event.event_id,event_id:randomUUID()});
}
function spokenContent(event){
 if(event.type==='session.commentary.append')return event.content;
 if(event.type!=='session.instructions.append')return null;
 const match=/^다음 내용만 정확히 한 번 낭독하세요\. 소개나 설명을 덧붙이지 마세요\.\n<say>([\s\S]*)<\/say>$/.exec(event.content);
 return match?match[1].replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&'):null;
}
function spokenCommands(events){return events.flatMap(event=>{const content=spokenContent(event);return content===null?[]:[{...event,content}];});}
module.exports={acknowledgeInput,spokenContent,spokenCommands};
