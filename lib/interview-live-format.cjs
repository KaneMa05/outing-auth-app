'use strict';
const MIXED=Object.freeze({name:'mixed15',seconds:1200,minimumSeconds:900,mainQuestions:5,personalityQuestions:2,jobQuestions:3,maxFollowups:2});
const FOCUSED=Object.freeze({name:'focused12',seconds:900,targetSeconds:720,minimumSeconds:720,answerSeconds:90,mainQuestions:5,personalityQuestions:2,jobQuestions:3,maxFollowups:2});
const fixed=run=>run?.test_scenario_id==='fixed-voice-v1';
const controlled=run=>run?.session_format==='focused12'||fixed(run);
function mixed(run){return ['mixed15','focused12'].includes(run?.session_format);}
function format(run,actor){return run?.session_format==='focused12'?FOCUSED:run?.session_format==='mixed15'?MIXED:{name:'legacy',seconds:600,mainQuestions:run?.questions?.length||(actor?.testApp===true?2:3),maxFollowups:2};}
function progress(live){return {mainIndex:live.index+1,mainTotal:live.run.questions.length,followupIndex:live.followups,category:live.run.questions[live.index]?.category||null,...(live.supplementIndex?{supplementIndex:live.supplementIndex}:{}),...(fixed(live.run)?{testStepId:live.current.fixedStepId,testCycle:live.current.fixedCycle||0}:{})};}
function minimumReached(live,now){return !mixed(live.run)||Number.isFinite(live.startedAt)&&now-live.startedAt>=format(live.run).minimumSeconds*1000;}
function remainingFollowups(live,now){
 const remaining=2-live.followups;
 if(!mixed(live.run))return remaining;
 // Preserve two minutes for each remaining main question before adding another follow-up.
 if(live.supplementIndex||minimumReached(live,now))return 0;
 const seconds=((live.startedAt??now)+format(live.run).minimumSeconds*1000-now)/1000,nextMains=live.run.questions.length-live.index-1;
 return seconds<nextMains*(live.run.session_format==='focused12'?100:120)+45?0:remaining;
}
module.exports={fixed,controlled,MIXED,FOCUSED,mixed,format,progress,remainingFollowups,minimumReached};
