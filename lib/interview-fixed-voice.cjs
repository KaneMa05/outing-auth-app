'use strict';
const {createHash}=require('node:crypto');
const plan=require('./data/interview-fixed-voice-v1.json');
const previousPlan=require('./data/interview-fixed-voice-v1-20261203.json');
const versionHash=createHash('sha256').update(JSON.stringify(plan)).digest('hex');
const previousVersionHash=createHash('sha256').update(JSON.stringify(previousPlan)).digest('hex');
const formats=require('./interview-live-format.cjs');
const planFor=run=>run?.test_scenario_version===previousVersionHash?previousPlan:plan;
const metadata=run=>{const p=planFor(run);return {id:p.id,version:p.version,versionHash:p===plan?versionHash:previousVersionHash,label:p.label,minimumSeconds:p.minimumSeconds,completionMinimumSeconds:p.completionMinimumSeconds,maximumSeconds:p.maximumSeconds,completionPolicy:p.completionPolicy,answerSilenceSeconds:2,noAnswerSeconds:run?formats.noAnswerSeconds(run)??2:formats.CURRENT_NO_ANSWER_SECONDS,mainQuestions:5,followupsPerQuestion:2,supplementQuestions:0,...(p===plan?{maxFollowupsByCategory:formats.FOLLOWUP_LIMITS,plannedQuestions:12}:{})};};
const fixed=run=>run?.test_scenario_id===plan.id;
function checked(run,actor){
 if(!fixed(run)){if(actor?.fixedVoiceTest)throw Error('fixed_test_unavailable');return null;}
 if(actor?.type!=='student'||actor.testApp!==true||actor.fixedVoiceTest!==plan.id||actor.mixed15!==true||![versionHash,previousVersionHash].includes(run.test_scenario_version))throw Error('fixed_test_unavailable');
 const p=planFor(run);
 if(run.questions?.length!==5||run.questions.some((q,i)=>q.id!==p.questions[i].id||q.prompt!==p.questions[i].sourcePrompt||q.revision!==p.questions[i].revision||q.category!==p.questions[i].category))throw Error('fixed_test_source_changed');
 return p;
}
const makeBasics=p=>p.questions.flatMap((q,mainIndex)=>[
 {id:q.key+'-M',question:q.spokenPrompt,kind:'initial',parentQuestionId:q.id,mainIndex,followupIndex:0},
 ...q.followups.map((f,index)=>({id:f.id,question:f.question,kind:'followup',parentQuestionId:q.id,mainIndex,followupIndex:index+1}))
]);
const basics=makeBasics(plan),previousBasics=makeBasics(previousPlan);
const basicsFor=run=>planFor(run)===previousPlan?previousBasics:basics;
function nextMainCursor(cursor,run){const steps=basicsFor(run),next=steps.findIndex((s,i)=>i>cursor&&s.kind==='initial');return next<0?steps.length:next;}
function step(cursor,elapsedSeconds,run){
 if(!Number.isSafeInteger(cursor)||cursor<0)throw Error('invalid_fixed_step');
 const steps=basicsFor(run);
 if(cursor<steps.length)return {...steps[cursor],cycle:0};
 return null;
}
function current(step){return {question:step.question,kind:step.kind,parentQuestionId:step.parentQuestionId,fixedStepId:step.id,fixedCycle:step.cycle,expectedQuestion:step.question,testMode:'fixed_voice',sourceMainQuestion:plan.questions[step.mainIndex].sourcePrompt,...(step.supplemental?{supplemental:true}:{})};}
function availableFor(actor,config,allowed=()=>false){return config?.fixedVoice===true&&actor?.type==='student'&&actor.testApp===true&&allowed(actor.id)===true;}
module.exports={plan,versionHash,previousVersionHash,planFor,metadata,fixed,checked,step,current,basics,basicsFor,nextMainCursor,availableFor};
