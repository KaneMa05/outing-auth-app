'use strict';
const formats=require('./interview-live-format.cjs');

// Only the TestFlight random interview prepares work early. Fixed voice QA and
// the ordinary app keep their existing generation and timing paths.
class FollowupPreparation {
 constructor({enabled=true,now=Date.now,generate,onTiming=()=>{}}){Object.assign(this,{enabled,now,generate,onTiming});}
 enabledFor(live){return this.enabled&&live.actor.testApp===true&&live.run.session_format==='focused12'&&!formats.fixed(live.run);}
 report(value){try{this.onTiming(value);}catch{/* Observability must not stop an interview. */}}
 plan(live,completed){
  const history=live.turns.filter(t=>t.parentQuestionId===live.current.parentQuestionId)
   .map(t=>({kind:t.kind,question:t.question,answer:t.answer}));
  const remainingFollowups=formats.remainingFollowups(live,this.now());
  const context={question:live.current.question,originalQuestion:live.run.questions[live.index].prompt,
   answer:live.answer,asked:[...history.map(t=>t.question),live.current.question],remainingFollowups,
   category:live.run.questions[live.index].category,history,testApp:true,
   ...(live.actor.approvedPlayback===true&&formats.questionsComplete(live.run)?{answerCompletionPolicy:'application_silence_2s'}:{})};
  const plan={context,supplemental:false};
  // Once the final planned follow-up is exhausted, both completion and the
  // next supplementary question can be decided in ONE validated request.
  if(!formats.questionsComplete(live.run)&&!formats.minimumReached(live,this.now())&&(live.supplementIndex||live.index===live.run.questions.length-1&&remainingFollowups===0)){
   const index=(live.supplementIndex||0)%live.run.questions.length,anchor=live.run.questions[index],all=[...live.turns,completed];
   const prior=all.filter(t=>t.parentQuestionId===anchor.id&&t.complete&&t.answer.trim()),source=prior.at(-1);
   if(source){
    plan.supplemental=true;plan.index=index;
    plan.context={question:source.question,originalQuestion:anchor.prompt,answer:source.answer,
     asked:all.map(t=>t.question),remainingFollowups:1,history:prior.map(t=>({kind:t.kind,question:t.question,answer:t.answer})),
     testApp:true,category:anchor.category,supplemental:true,
     completion:{question:live.current.question,answer:live.answer}};
   }
  }
  plan.key=JSON.stringify(plan.context);return plan;
 }
 matches(live,plan){const work=live.preparedFollowup;return work&&!work.invalidated&&work.version===live.version&&work.key===plan.key;}
 start(live,plan,early){
  const work={version:live.version,key:plan.key,early,startedAt:this.now(),invalidated:false};
  live.preparedFollowup=work;
  live.followupTasks??=new Set();
  work.promise=(async()=>{
   try{return {value:await this.generate(live,plan,work)};}catch(error){work.failed=true;return {error};}
   finally{
    work.finishedAt=this.now();
    if(work.early)this.report({type:'interview.followup-preparation',outcome:work.invalidated||live.ending||work.version!==live.version?'discarded':work.failed?'failed':'ready',paidRequestStarted:work.generationStartedAt!==undefined,durationMs:Math.max(0,work.finishedAt-work.startedAt)});
   }
  })();
  live.followupTasks.add(work.promise);
  void work.promise.then(()=>live.followupTasks.delete(work.promise));
  return work;
 }
 prefetch(live,completed){
  const quiet=this.now()-Math.max(live.lastInput,live.lastVoice||0);
  const quietWindow=formats.questionsComplete(live.run)?2000:4000;
  if(!this.enabledFor(live)||live.preparedOnce||live.processing||live.ending||live.completed||live.forcedTransition||
   live.focus?.waiting||live.focus?.muted||!live.focus?.hasStudentSpeech||live.answer.trim().length<12||
   quiet<quietWindow/2||quiet>=quietWindow||formats.minimumReached(live,this.now())||live.calls>=479)return;
  live.preparedOnce=true;this.start(live,this.plan(live,completed),true);
 }
 take(live,plan){return this.matches(live,plan)?live.preparedFollowup:this.start(live,plan,false);}
 invalidate(live){if(live.preparedFollowup)live.preparedFollowup.invalidated=true;}
 reset(live){this.invalidate(live);live.preparedFollowup=null;live.preparedOnce=false;}
 async settle(live){await Promise.all(live.followupTasks||[]);}
}
module.exports={FollowupPreparation};
