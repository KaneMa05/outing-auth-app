'use strict';
const {createHash}=require('node:crypto');
const plan=require('./data/interview-fixed-voice-v1.json');
const versionHash=createHash('sha256').update(JSON.stringify(plan)).digest('hex');
const metadata=()=>({id:plan.id,version:plan.version,versionHash,label:plan.label,minimumSeconds:plan.minimumSeconds,maximumSeconds:plan.maximumSeconds,mainQuestions:5,followupsPerQuestion:2,supplementQuestions:5});
const fixed=run=>run?.test_scenario_id===plan.id;
function checked(run,actor){
 if(!fixed(run)){if(actor?.fixedVoiceTest)throw Error('fixed_test_unavailable');return null;}
 if(actor?.type!=='student'||actor.testApp!==true||actor.fixedVoiceTest!==plan.id||actor.mixed15!==true||run.test_scenario_version!==versionHash)throw Error('fixed_test_unavailable');
 if(run.questions?.length!==5||run.questions.some((q,i)=>q.id!==plan.questions[i].id||q.prompt!==plan.questions[i].sourcePrompt||q.revision!==plan.questions[i].revision||q.category!==plan.questions[i].category))throw Error('fixed_test_source_changed');
 return plan;
}
const basics=plan.questions.flatMap((q,mainIndex)=>[
 {id:q.key+'-M',question:q.spokenPrompt,kind:'initial',parentQuestionId:q.id,mainIndex,followupIndex:0},
 ...q.followups.map((f,index)=>({id:f.id,question:f.question,kind:'followup',parentQuestionId:q.id,mainIndex,followupIndex:index+1}))
]);
function step(cursor,elapsedSeconds){
 if(!Number.isSafeInteger(cursor)||cursor<0)throw Error('invalid_fixed_step');
 if(cursor<basics.length)return {...basics[cursor],cycle:0};
 if(elapsedSeconds>=plan.minimumSeconds)return null;
 const index=(cursor-basics.length)%plan.questions.length,q=plan.questions[index];
 return {id:q.supplement.id,question:q.supplement.question,kind:'followup',parentQuestionId:q.id,mainIndex:index,followupIndex:0,supplemental:true,cycle:Math.floor((cursor-basics.length)/plan.questions.length)+1};
}
function current(step){return {question:step.question,kind:step.kind,parentQuestionId:step.parentQuestionId,fixedStepId:step.id,fixedCycle:step.cycle,expectedQuestion:step.question,testMode:'fixed_voice',sourceMainQuestion:plan.questions[step.mainIndex].sourcePrompt,...(step.supplemental?{supplemental:true}:{})};}
function availableFor(actor,config,allowed=()=>false){return config?.fixedVoice===true&&actor?.type==='student'&&actor.testApp===true&&allowed(actor.id)===true;}
module.exports={plan,versionHash,metadata,fixed,checked,step,current,basics,availableFor};
