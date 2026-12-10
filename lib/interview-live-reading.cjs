'use strict';

// GPT-Live instructions request literal speech; they are not an output mute or
// proof of playback. Keep the approved text inside a quoted <say> passage.
function readingInstruction(text){
 if(typeof text!=='string'||!text.trim())throw Error('invalid_output');
 const quoted=text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
 return '다음 내용만 정확히 한 번 낭독하세요. 소개나 설명을 덧붙이지 마세요.\n<say>'+quoted+'</say>';
}
module.exports={readingInstruction};
