'use strict';
const MIXED=Object.freeze({name:'mixed15',seconds:1200,minimumSeconds:900,mainQuestions:5,personalityQuestions:2,jobQuestions:3,maxFollowups:2});
// Keep legacy wire minimums for installed clients; the explicit policy extension
// carries the effective zero minimum to clients that understand question closure.
const LEGACY_FOCUSED=Object.freeze({name:'focused12',seconds:900,targetSeconds:720,minimumSeconds:720,answerSeconds:90,mainQuestions:5,personalityQuestions:2,jobQuestions:3,maxFollowups:2});
const FOCUSED=Object.freeze({...LEGACY_FOCUSED,completionMinimumSeconds:0,completionPolicy:'questions_complete',answerSilenceSeconds:2,noAnswerSeconds:2});
const FIXED_MIXED=Object.freeze({...MIXED,completionMinimumSeconds:0,completionPolicy:'questions_complete',answerSilenceSeconds:2,noAnswerSeconds:2});
const fixed=run=>run?.test_scenario_id==='fixed-voice-v1';
const questionsComplete=run=>run?.completion_policy==='questions_complete'&&(run.session_format==='focused12'||fixed(run));
const answerQuietMs=run=>questionsComplete(run)?2000:4000;
const CURRENT_NO_ANSWER_SECONDS=4;
const FOLLOWUP_LIMITS=Object.freeze({job:1,personality:2});
// A missing stored value identifies a run reserved under the two-second policy.
// Never infer an active run's timing from the current caller or server default.
const noAnswerSeconds=run=>questionsComplete(run)?(run.no_answer_seconds===4?4:2):null;
const controlled=run=>run?.session_format==='focused12'||fixed(run);
function mixed(run){return ['mixed15','focused12'].includes(run?.session_format);}
function format(run,actor){const limits=questionsComplete(run)&&run.job_followup_limit===1?{maxFollowupsByCategory:FOLLOWUP_LIMITS}:{};return run?.session_format==='focused12'?(questionsComplete(run)?{...FOCUSED,noAnswerSeconds:noAnswerSeconds(run),...limits}:LEGACY_FOCUSED):run?.session_format==='mixed15'?(questionsComplete(run)?{...FIXED_MIXED,noAnswerSeconds:noAnswerSeconds(run),...limits}:MIXED):{name:'legacy',seconds:600,mainQuestions:run?.questions?.length||(actor?.testApp===true?2:3),maxFollowups:2};}
function progress(live){return {mainIndex:live.index+1,mainTotal:live.run.questions.length,followupIndex:live.followups,category:live.run.questions[live.index]?.category||null,...(live.supplementIndex?{supplementIndex:live.supplementIndex}:{}),...(fixed(live.run)?{testStepId:live.current.fixedStepId,testCycle:live.current.fixedCycle||0}:{})};}
function minimumReached(live,now){return !questionsComplete(live.run)&&(!mixed(live.run)||Number.isFinite(live.startedAt)&&now-live.startedAt>=format(live.run).minimumSeconds*1000);}
function followupLimit(live){return questionsComplete(live.run)&&live.run.job_followup_limit===1&&live.run.questions[live.index]?.category==='job'?FOLLOWUP_LIMITS.job:2;}
function remainingFollowups(live,now){
 const remaining=Math.max(0,followupLimit(live)-live.followups);
 if(fixed(live.run))return remaining;
 if(!mixed(live.run))return remaining;
 // Preserve two minutes for each remaining main question before adding another follow-up.
 if(live.supplementIndex||minimumReached(live,now))return 0;
 const budgetSeconds=questionsComplete(live.run)?FOCUSED.targetSeconds:format(live.run).minimumSeconds;
 const seconds=((live.startedAt??now)+budgetSeconds*1000-now)/1000,nextMains=live.run.questions.length-live.index-1;
 return seconds<nextMains*(live.run.session_format==='focused12'?100:120)+45?0:remaining;
}
module.exports={fixed,questionsComplete,answerQuietMs,noAnswerSeconds,CURRENT_NO_ANSWER_SECONDS,FOLLOWUP_LIMITS,controlled,MIXED,FOCUSED,LEGACY_FOCUSED,mixed,format,progress,followupLimit,remainingFollowups,minimumReached};
