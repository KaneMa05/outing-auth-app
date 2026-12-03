'use strict';
const normalize=value=>value.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'').toLocaleLowerCase('en');
const ending=text=>/[?？]\s*$|(?:습니까|까요|나요|세요|시오)[.!。]?\s*$/u.test(text);
let catalogs;
function spokenMain(question){
 if(!question||!['job','personality'].includes(question.category))return null;
 catalogs??=[require('../assets/interview-job-audio/catalog.json'),require('../assets/interview-personality-audio/catalog.json')]
  .map(data=>new Map(data.clips.map(clip=>[clip.id,clip])));
 for(const catalog of catalogs){const clip=catalog.get(question.id);if(clip?.prompt===question.prompt&&typeof clip.spokenPrompt==='string')return clip.spokenPrompt;}
 return null;
}
function exactSpan(text,target){
 const expected=normalize(target);if(!expected)return null;
 let actual='',positions=[];
 for(let i=0;i<text.length;){const point=String.fromCodePoint(text.codePointAt(i)),part=normalize(point);for(const char of part){actual+=char;positions.push({start:i,end:i+point.length});}i+=point.length;}
 const index=actual.lastIndexOf(expected);if(index<0)return null;
 let start=positions[index].start;const end=positions[index+expected.length-1].end;
 const opening=target.match(/^[^\p{L}\p{N}]+/u)?.[0];
 if(opening&&start>=opening.length&&text.slice(start-opening.length,start).normalize('NFKC')===opening.normalize('NFKC'))start-=opening.length;
 // Progress is the question content, never separators appended by a later
 // utterance. Keep one actually heard terminal mark in the displayed wording.
 const displayEnd=end<text.length&&/[?!？.!。]/u.test(text[end])?end+1:end;
 return {text:text.slice(start,displayEnd).trim(),end};
}
// Catalogs provide reviewed wording only. Selection, publication and revision
// remain in run.questions. An uncatalogued source note has no safe paraphrase
// proof; it must receive reviewed spoken wording before this mode can confirm it.
function deliveredQuestion(current,question,spoken,{fixed=false}={}){
 if(typeof spoken!=='string'||!spoken.trim())return null;
 const raw=spoken.trim(),target=current.expectedQuestion||current.question;
 const formal=fixed||current.kind==='followup'||!!current.expectedQuestion;
 if(formal){
  const match=exactSpan(raw,target);
  if(match&&ending(match.text))return {...match,proof:'exact-current-question'};
  return null;
 }
 const canonical=spokenMain(question);
 if(canonical){const match=exactSpan(raw,canonical);return match&&ending(match.text)?{...match,proof:'exact-current-main-catalog'}:null;}
 if(ending(target)){const match=exactSpan(raw,target);if(match&&ending(match.text))return {...match,proof:'exact-current-question'};}
 return null;
}
module.exports={deliveredQuestion,spokenMain};
