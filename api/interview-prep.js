const {keywordRule}=require('../lib/interview-keyword-rules.cjs');
const {validateConceptCriteria}=require('../lib/interview-concept-rules.cjs');
const auth = require('./teacher-auth-utils');
const { requestSupabase } = require('./curriculum')._private;
const { authenticateStudent } = require('./criminal-law-ox')._private;
const { isPreviewStudent } = require('../lib/interview-preview-access');
const { authenticatePortal } = require('../lib/interview-web-auth');
const { interviewReportClosed } = require('../client/interview-report-deadline.mjs');
const writingSubmissionOpensAt=Date.parse('2026-11-23T00:00:00+09:00');
const scheduledWritingKinds=new Set(['introduction','motivation','public_service']);
const questionCollectionAction='admin_interview_question_collection';
const questionRosterAction='admin_interview_collection_roster';
const questionRegionSaveAction='admin_interview_collection_region_save';
const reportRegions=new Set(['headquarters','central','west','south','east','jeju']);
const reportTypes=['pre_questionnaire','job','personality'];
const reportBatchAction='interview_report_submit_all';
const reportBatchMaxBytes=1_000_000;
const reportSubmitActions=new Set(['interview_report_submit','interview_report_submit_with_contact',reportBatchAction]);
const completeReportActions=new Set(['interview_report_gift_defaults',...reportSubmitActions]);
const reportContactAction='interview_report_gift_contact_save';
const reportAnswerAction='interview_report_answer';
const reportWriteActions=new Set([...reportSubmitActions,reportAnswerAction,reportContactAction]);
const reportActions=new Set(['interview_report_list','interview_report_defaults',reportAnswerAction,'interview_report_history',
  'admin_interview_report_board','admin_interview_report_detail','admin_interview_report_history','admin_interview_report_feedback','admin_interview_report_delete',
  reportContactAction,...completeReportActions]);
const actions = new Set(['admin_question_example_detail','admin_question_example_save','practice_reference','admin_app_feedback_list','admin_app_feedback_update','admin_mock_monitor','admin_cli_status','admin_question_taxonomy_save','admin_draft_worker_status','admin_assignment_detail','admin_ai_usage','admin_assignment_overview','practice_bootstrap','mock_status','status','home','bootstrap','questions','question_detail','note_save','history',
  'admin_enrollment_list','admin_enrollment_history','admin_enrollment_reason_save','admin_enrollment_change',
  'admin_mock_score_roster','admin_mock_score_detail',
  'admin_catalog','admin_enabled','admin_members','admin_member_save','admin_contact_save','admin_questions',
  'admin_question_detail','admin_question_save','admin_question_delete','admin_question_publish','admin_question_publication','admin_topic_save','admin_feedback','admin_history','admin_note_detail',
  'admin_analysis_catalog','admin_analysis_questions','admin_analysis_detail','admin_analysis_save','admin_core_questions','core_questions',
  'life_get','life_save','diagnosis_get','diagnosis_save','admin_life_get','admin_life_feedback','admin_applications','admin_application_decide','admin_application_product_save',
  'admin_writing_board','admin_writing_delete','writing_list','writing_save','writing_history','admin_writing_history','admin_writing_list','admin_writing_feedback','admin_review_students','admin_review_detail',
  'admin_rubric_list','admin_rubric_detail','admin_rubric_save',questionCollectionAction,questionRosterAction,questionRegionSaveAction,...reportActions]);
const reads = new Set([questionCollectionAction,questionRosterAction,'admin_question_example_detail','admin_app_feedback_list','admin_mock_monitor','admin_cli_status','admin_draft_worker_status','admin_assignment_detail','admin_ai_usage','admin_assignment_overview','admin_writing_board','admin_writing_history','admin_catalog','admin_members','admin_questions','admin_question_detail','admin_history','admin_note_detail',
  'admin_enrollment_list','admin_enrollment_history','admin_interview_report_board','admin_interview_report_detail','admin_interview_report_history',
  'admin_mock_score_roster','admin_mock_score_detail',
  'admin_analysis_catalog','admin_analysis_questions','admin_analysis_detail','admin_core_questions','admin_life_get','admin_applications','admin_writing_list','admin_review_students','admin_review_detail','admin_rubric_list','admin_rubric_detail']);
const fail = (code,status=400) => { throw Object.assign(new Error(code),{status}); };
function validateReport(body) {
  const {action,groups,items,itemId,revision,targetStudentId,status,text,feedback,interviewType,interviewDate}=body;
  const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
  const content=(value,max)=>typeof value==='string'&&value.length<=max&&!!value.trim();
  const submission=reportSubmitActions.has(action);
  if(body.giftPhone!==undefined||action===reportContactAction){
    if(![reportContactAction,'interview_report_submit_with_contact',reportBatchAction].includes(action))fail('invalid_request');
    try{body.giftPhone=require('../lib/interview-admin-contacts.cjs').normalizePhone(body.giftPhone);}
    catch{fail('invalid_phone');}
    if(!body.giftPhone)fail('invalid_phone');
  }
  if(interviewType!==undefined){
    const allowed=submission?reportTypes:
      ['interview_report_list','admin_interview_report_board'].includes(action)?['',...reportTypes,'unclassified']:[];
    if(!allowed.includes(interviewType))fail('invalid_request');
  }
  if(interviewDate!==undefined&&(!submission||
    interviewDate!==null&&(typeof interviewDate!=='string'||!/^2026-12-1[4-7]$/.test(interviewDate))))fail('invalid_request');
  if(submission){
    const batch=action===reportBatchAction;
    if(batch&&(items!==undefined||interviewType!==undefined||!reportRegions.has(body.interviewRegion)||
      !Array.isArray(groups)||groups.length<1||groups.length>reportTypes.length||
      groups.some(group=>!reportTypes.includes(group?.interviewType))||
      new Set(groups.map(group=>group.interviewType)).size!==groups.length))fail('invalid_request');
    const ids=new Set();
    for(const group of batch?groups:[{interviewType,items}]){
      const questionOnly=group.interviewType==='pre_questionnaire';
      const maxItems=batch&&questionOnly?2:10;
      if(!Array.isArray(group.items)||group.items.length<1||group.items.length>maxItems)fail('invalid_request');
      for(const item of group.items){
        if(!item||!uuid(item.id)||ids.has(item.id)||!content(item.question,1000)||
          (questionOnly?item.answer!=null:item.answer!==null&&!content(item.answer,4000))||
          (item.followups!==undefined&&(!Array.isArray(item.followups)||item.followups.length>(questionOnly?0:5)||
            item.followups.some(question=>!content(question,600)))))fail('invalid_request');
        ids.add(item.id);
      }
    }
    return;
  }
  if(['interview_report_list','interview_report_defaults','interview_report_gift_defaults',reportContactAction].includes(action))return;
  if(action==='admin_interview_report_board'){
    if(!['submitted','needs_revision','approved','question_only'].includes(status))fail('invalid_request');
    return;
  }
  if(!uuid(itemId)||(action.startsWith('admin_')&&!targetStudentId))fail('invalid_request');
  if(['interview_report_answer','admin_interview_report_feedback','admin_interview_report_delete'].includes(action)&&
    (!Number.isInteger(revision)||revision<1))fail('invalid_request');
  if(action==='interview_report_answer'&&!content(text,4000))fail('invalid_request');
  if(action==='admin_interview_report_feedback'&&(!['needs_revision','approved'].includes(status)||typeof feedback!=='string'))fail('invalid_request');
}
function validate(body) {
  if (!body || Array.isArray(body) || !actions.has(body.action)) fail('unsupported_action');
  if(body.action.startsWith('admin_enrollment_'))require('../lib/interview-enrollment.cjs').validate(body);
  if(body.includeNotices!==undefined&&(body.action!=='bootstrap'||typeof body.includeNotices!=='boolean'))fail('invalid_request');
  if(body.includeMockInterviewResult!==undefined&&
    (body.action!=='bootstrap'||typeof body.includeMockInterviewResult!=='boolean'))fail('invalid_request');
  if(body.action==='admin_mock_score_detail'&&
    (!Number.isSafeInteger(body.rosterId)||body.rosterId<1||body.rosterId>2147483647))fail('invalid_request');
  if(body.includeContacts!==undefined&&(body.action!=='admin_members'||typeof body.includeContacts!=='boolean'))fail('invalid_request');
  if(body.action==='admin_contact_save'){
    if(!Number.isInteger(body.revision)||body.revision<0||body.revision>999999999)fail('invalid_request');
    try{body.phone=require('../lib/interview-admin-contacts.cjs').normalizePhone(body.phone);}catch{fail('invalid_phone');}
  }
  if(body.accessProduct!==undefined&&(!['admin_member_save','admin_application_product_save','admin_application_decide'].includes(body.action)||!['interview_package','interview_only','aptitude_only'].includes(body.accessProduct)))fail('invalid_request');
  if(body.expectedProduct!==undefined&&(body.action!=='admin_application_product_save'||!['interview_package','interview_only','aptitude_only'].includes(body.expectedProduct)))fail('invalid_request');
  if(body.action==='admin_application_product_save'&&(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.id)||!Number.isInteger(body.revision)))fail('invalid_request');
  if(body.text!==undefined&&(typeof body.text!=='string'||body.text.length>10000))fail('invalid_request');
  if(body.itemId!==undefined&&(typeof body.itemId!=='string'||body.itemId.length>120))fail('invalid_request');
  for(const key of ['studentId','deviceToken','id','topicId','targetStudentId','search','prompt','title','guidance','feedback','examNumber','track','expiresOn','status','noteStatus','kind','category','elementId','disposition','analysisStatus','answerForm','rationale','coreKind','reviewNote']) {
    if(body[key]!==undefined && (typeof body[key]!=='string' || body[key].length>({prompt:4000,guidance:4000,rationale:4000,feedback:8000,reviewNote:2000,deviceToken:256,search:200}[key] || 120))) fail('invalid_request');
  }
  for(const key of ['revision','topicRevision','questionRevision','page','sortOrder'])
    if(body[key]!==undefined && (!Number.isInteger(body[key]) || body[key]<0 || body[key]>100000)) fail('invalid_request');
  for(const key of ['pilot','mockTestEnabled','enabled','required','active','registeredOnly','approved'])
    if(body[key]!==undefined && typeof body[key]!=='boolean') fail('invalid_request');
  for(const key of ['topicIds','tracks','elementIds'])
    if(body[key]!==undefined && (!Array.isArray(body[key]) || body[key].length>50 || body[key].some(v=>typeof v!=='string'||v.length>120))) fail('invalid_request');
  if(body.answer!==undefined&&(typeof body.answer!=='string'||body.answer.length>20000))fail('invalid_request');
  if(body.action==='practice_reference'&&(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.runId||'')||!Number.isInteger(body.number)||body.number<1||body.number>20||!['job','personality'].includes(body.mode)||typeof body.questionId!=='string'||!body.questionId||body.questionId.length>120||typeof body.questionPrompt!=='string'||!body.questionPrompt||body.questionPrompt.length>4000))fail('invalid_request');
  if(body.action==='admin_question_example_save'&&(!body.answer?.trim()||!Number.isInteger(body.revision)||!Number.isInteger(body.questionRevision)))fail('invalid_request');
  const required={
    admin_question_example_detail:['id'],admin_question_example_save:['id','revision','questionRevision','answer'],
    writing_history:['kind','itemId'],admin_writing_history:['targetStudentId','kind','itemId'],
    admin_review_detail:['targetStudentId'],admin_assignment_detail:['targetStudentId'],
    writing_save:['kind','itemId','text','status','revision'],admin_writing_list:['targetStudentId'],
    admin_writing_delete:['targetStudentId','kind','itemId','revision'],
    admin_writing_feedback:['targetStudentId','kind','itemId','revision','status','feedback'],
    admin_application_decide:['id','revision','status','reviewNote'],
    admin_application_product_save:['id','revision','accessProduct','expectedProduct'],
    life_save:['revision','content','status'],admin_life_get:['targetStudentId'],
    diagnosis_save:['topicId','revision','prompts','answers'],
    admin_life_feedback:['targetStudentId','revision','status','feedback'],
    note_save:['topicId','topicRevision','revision','fields','status'],
    admin_question_save:['prompt','category','topicIds','tracks','status','revision'],
    admin_question_delete:['id','revision'],
    admin_question_publication:['id','revision','approved'],
    admin_topic_save:['title','kind','guidance','required','active','tracks','sortOrder','revision'],
    admin_member_save:['targetStudentId','track','examNumber','enabled'],
    admin_contact_save:['targetStudentId','phone','revision'],
    admin_feedback:['targetStudentId','topicId','revision','status','feedback'],
    admin_enabled:['enabled'],admin_note_detail:['targetStudentId','topicId'],
    admin_analysis_save:['id','revision','questionRevision','elementIds','disposition','answerForm','rationale','status'],
    admin_analysis_detail:['id'],
  };
  if((required[body.action]||[]).some(key=>body[key]===undefined||body[key]===null))fail('invalid_request');
  if(['admin_questions','admin_question_taxonomy_save'].includes(body.action))require('../lib/interview-taxonomy.cjs').validateTaxonomy(body);
  if(body.action==='admin_ai_usage')require('../lib/interview-ai-usage.cjs').validate(body);
  if(body.annotations!==undefined&&(!Array.isArray(body.annotations)||body.annotations.length>100||body.annotations.some(m=>!m||!['underline','strike','bracket','comment','color'].includes(m.type)||!Number.isInteger(m.start)||!Number.isInteger(m.end)||m.start<0||(m.type==='comment'?m.start>m.end:m.start>=m.end)||m.end>10000||typeof m.note!=='string'||m.note.length>1000||(m.type==='comment'&&!m.note.trim())||((m.color!==undefined||m.type==='color')&&(typeof m.color!=='string'||!/^#[0-9a-f]{6}$/i.test(m.color))))))fail('invalid_request');
  if(body.action==='note_save' && (!body.fields || typeof body.fields!=='object'||Array.isArray(body.fields)))fail('invalid_request');
  if(body.action==='life_save' && (!body.content || typeof body.content!=='object'||Array.isArray(body.content)))fail('invalid_request');
  if(body.action==='diagnosis_save'&&(!Array.isArray(body.answers)||body.answers.length!==5||body.answers.some(v=>typeof v!=='string'||[...v].length>2000)||!Array.isArray(body.prompts)||body.prompts.length!==5||body.prompts.some(v=>typeof v!=='string'||!v.trim()||[...v].length>600)))fail('invalid_request');
  if(body.action.startsWith('admin_rubric_')){
    if(body.originDisposition!==undefined&&!['job_source','knowledge_review','context_needed'].includes(body.originDisposition))fail('invalid_request');
    if(body.action!=='admin_rubric_list'&&(typeof body.id!=='string'||!body.id))fail('invalid_request');
    if(body.action==='admin_rubric_save'){
      if(!Number.isInteger(body.revision)||!Number.isInteger(body.questionRevision)||
        !['job_knowledge','personality_experience','personality_opinion','profile','followup','practical','hold'].includes(body.kind)||
        !['draft','reviewed'].includes(body.status)||typeof body.rationale!=='string'||body.rationale.trim().length<10||
        typeof body.verificationNote!=='string'||body.verificationNote.length>4000||
        !Array.isArray(body.criteria)||body.criteria.length>20||!Array.isArray(body.criticalErrors)||body.criticalErrors.length>20)fail('invalid_request');
      const text=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.length<=n;
      for(const c of body.criteria)if(!c||!text(c.label,200)||!text(c.context,2000)||!text(c.reject_context,2000)||
        !Array.isArray(c.terms)||c.terms.length<1||c.terms.length>30||c.terms.some(t=>!text(t,120)))fail('invalid_request');
      try { body.criteria.forEach(keywordRule);validateConceptCriteria(body.criteria);if(body.kind!=='job_knowledge'&&body.criteria.some(c=>c.assessment!==undefined))fail('invalid_request'); } catch { fail('invalid_request'); }
      if(body.criticalErrors.some(t=>!text(t,2000)))fail('invalid_request');
      if(body.scoreMap!==null){const s=body.scoreMap;if(!s||!['O','partial','X'].every(k=>Number.isFinite(s[k]))||!(s.O>s.partial&&s.partial>s.X&&s.X>=0&&s.O<=10000))fail('invalid_request');}
    }
  }
  if(body.category!==undefined && !['personality','job'].includes(body.category))fail('invalid_request');
  if([questionCollectionAction,questionRosterAction].includes(body.action)){
    const {interviewDate,interviewType}=body;
    if(interviewDate!==undefined&&interviewDate!==null&&
      (typeof interviewDate!=='string'||!/^2026-12-1[4-7]$/.test(interviewDate)))fail('invalid_request');
    if(interviewType!==undefined&&![...reportTypes,'unclassified'].includes(interviewType))fail('invalid_request');
  }
  if(body.interviewRegion!==undefined){
    const acceptsMissing=[questionRosterAction,questionRegionSaveAction].includes(body.action);
    if(!(acceptsMissing||reportSubmitActions.has(body.action))||
      !(reportRegions.has(body.interviewRegion)||(acceptsMissing&&body.interviewRegion===null)))fail('invalid_request');
  }
  if(body.action===questionRegionSaveAction&&(!body.targetStudentId||body.interviewRegion===undefined||
    !(body.expectedRegion===null||reportRegions.has(body.expectedRegion))))fail('invalid_request');
  if(body.missingContact!==undefined&&(body.action!==questionRosterAction||typeof body.missingContact!=='boolean'))fail('invalid_request');
  if(reportActions.has(body.action))validateReport(body);
  if(body.action==='admin_question_publication'&&(!body.id||body.revision<1))fail('invalid_request');
  if(body.action==='admin_question_publish' && (!Array.isArray(body.items)||body.items.length<1||body.items.length>30||
    body.items.some(q=>!q||typeof q.id!=='string'||q.id.length>120||!Number.isInteger(q.revision)||q.revision<1)))fail('invalid_request');
}
function createHandler({authenticate=authenticateStudent, previewAllowed=isPreviewStudent,authenticateWeb=authenticatePortal,read=requestSupabase,now=Date.now,
  invoke=(action,actor,body)=>requestSupabase('POST',action===questionCollectionAction?'rpc/ip_interview_question_collection':[questionRosterAction,questionRegionSaveAction].includes(action)?'rpc/ip_interview_collection_roster':completeReportActions.has(action)?'rpc/ip_interview_report_complete_service':action===reportContactAction?'rpc/ip_interview_report_gift_service':reportActions.has(action)?'rpc/ip_interview_report_service':['admin_contact_list','admin_contact_save'].includes(action)?'rpc/ip_admin_contacts_service':['admin_question_example_detail','admin_question_example_save','practice_reference'].includes(action)?'rpc/ip_question_example_service':['admin_questions','admin_question_detail','admin_question_taxonomy_save'].includes(action)?'rpc/ip_taxonomy_service':['mock_status','admin_members','admin_member_save'].includes(action)?'rpc/ip_mock_access_service':action==='admin_question_publication'?'rpc/ip_question_publication_service':action==='admin_writing_board'?'rpc/ip_writing_board_service':action==='admin_writing_delete'?'rpc/ip_writing_board_delete_service':action.startsWith('diagnosis_')?'rpc/ip_diagnosis_service':['writing_history','admin_writing_history'].includes(action)?'rpc/ip_writing_history_service':action.startsWith('admin_rubric_')?'rpc/ip_rubric_service':action.startsWith('admin_review_')?'rpc/ip_review_service':/^(admin_)?writing_/.test(action)?'rpc/ip_writing_service':action.startsWith('admin_application')?'rpc/ip_portal_service':/^(admin_)?life_/.test(action)?'rpc/ip_life_service':action.startsWith('admin_analysis_')?'rpc/ip_analysis_service':['core_questions','admin_core_questions'].includes(action)?'rpc/ip_core_service':'rpc/ip_service',{p_action:action,p_actor:actor,p_body:body})}={}) {
  return async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    let action;
    try {
      if(req.method!=='POST'){res.setHeader('Allow','POST');fail('method_not_allowed',405);}
      if(req.headers.origin && new URL(req.headers.origin).host!==req.headers.host) fail('forbidden',403);
      let body=req.body;
      if(!body){
        const chunks=[];
        let bytes=0;
        for await(const chunk of req){
          const buffer=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
          bytes+=buffer.length;
          if(bytes>reportBatchMaxBytes)fail('request_too_large',413);
          chunks.push(buffer);
        }
        body=JSON.parse(Buffer.concat(chunks,bytes).toString('utf8')||'{}');
      }
      if(typeof body==='string')body=JSON.parse(body);
      const maxBytes=body?.action===reportBatchAction?reportBatchMaxBytes:
        ['admin_writing_feedback','admin_interview_report_feedback'].includes(body?.action)?400000:
        reportSubmitActions.has(body?.action)?320000:body?.action==='life_save'?180000:
        body?.action==='admin_rubric_save'?200000:body?.action==='admin_question_example_save'?90000:40000;
      if(Buffer.byteLength(JSON.stringify(body))>maxBytes)fail('request_too_large',413);
      validate(body);
      action=body.action;
      let actor;
      if(body.action.startsWith('admin_')) {
        const session=auth.readSessionToken(auth.readCookie(req,auth.COOKIE_NAME),auth.getConfig().secret);
        if(!session)fail('unauthorized',401);
        if(session.role!=='admin' || !auth.hasPermission(session,reads.has(body.action)?'interview.read':'interview.write'))fail('forbidden',403);
        actor={type:'admin',id:session.username};
      } else {
        const webStudent=await authenticateWeb(req);
        if(webStudent){
          actor={type:'student',id:webStudent.id,...require('../lib/interview-test-app.cjs').testAppFields(req)};
        }else{
        // Deny non-test accounts before any device/DB query. Browser hints are
        // never authorization, including on direct URL/API requests.
        if(!previewAllowed(body.studentId)) {
          if(body.action==='status')return res.status(200).json({ok:true,enabled:false});
          fail('forbidden',403);
        }
        const student=await authenticate(body);
        if(!student)fail('unauthorized',401);
        if(!previewAllowed(student.id))fail('forbidden',403);
        actor={type:'student',id:student.id,...require('../lib/interview-test-app.cjs').testAppFields(req)};
        }
      }
      if(reportWriteActions.has(action)&&interviewReportClosed(now()))fail('interview_report_closed',409);
      if(body.action==='writing_save'&&body.status==='submitted'&&scheduledWritingKinds.has(body.kind)&&now()<writingSubmissionOpensAt)fail('submission_not_open',403);
      if(body.action==='practice_bootstrap') {
        const mode=body.mode||'job';if(!['job','personality','ai'].includes(mode))fail('invalid_request',400);
        const access=await invoke('mock_status',actor,{});
        if(access.allowed!==true&&!(access.betaAllowed===true&&['job','personality'].includes(mode)))fail('forbidden',403);
        const info=await invoke('bootstrap',actor,{});
        const pool=await require('../lib/interview-practice-catalog.cjs').practiceCatalog(read,{track:info.member.track,mode});
        return res.status(200).json({ok:true,accountId:actor.id,track:info.member.track,mode,
          fields:pool.fields||[],questions:['job','personality'].includes(mode)?pool.questions:pool.questions.map(({id,prompt,category,tracks})=>({id,prompt,category,tracks}))});
      }
      const payload={...body};
      for(const key of ['action','studentId','deviceToken','actor','client','includeMockInterviewResult'])delete payload[key];
      const result=body.action.startsWith('admin_enrollment_')
        ?await require('../lib/interview-enrollment.cjs').invoke(body.action,actor,payload,read)
        :body.action.startsWith('admin_app_feedback_')
        ?await require('../lib/interview-app-feedback.cjs').feedback(body.action,actor,payload,read)
        :body.action==='admin_mock_monitor'
        ?await require('../lib/interview-mock-monitor.cjs').monitorStatus(payload,actor,read)
        :body.action==='admin_mock_score_roster'
        ?await require('../lib/interview-admin-mock-scores.cjs').roster(read)
        :body.action==='admin_mock_score_detail'
        ?await require('../lib/interview-admin-mock-scores.cjs').detail(read,body.rosterId)
        :body.action==='admin_cli_status'
        ?await require('../lib/interview-cli-status.cjs').cliStatus(payload,actor,read)
        :body.action==='admin_draft_worker_status'
        ?await require('../lib/interview-draft-worker-status.cjs').workerStatus(payload,actor,read)
        :body.action==='admin_assignment_detail'
        ?await require('../lib/interview-assignment-detail.cjs').assignmentDetail(payload,actor,invoke,read)
        :body.action==='admin_ai_usage'
        ?await require('../lib/interview-ai-usage.cjs').usage(payload,actor,read)
        :body.action==='admin_assignment_overview'
        ?await require('../lib/interview-assignment-overview.cjs').overview(payload,actor,invoke,read)
        :await invoke(body.action,actor,payload);
      if((body.action==='home'||body.action==='bootstrap'&&body.includeNotices===true)&&result?.ok===true){
        try{result.notices=await require('../lib/interview-notices.cjs').publishedInterviewNotices(read);}
        catch{result.notices=[];result.noticesUnavailable=true;}
      }
      if(action==='bootstrap'&&body.includeMockInterviewResult===true&&result?.ok===true&&
        actor.type==='student'&&result.member?.enabled===true&&
        ['interview_package','interview_only'].includes(result.member.access_product)){
        try {
          // The authenticated owner supplies the lookup key, never the request body.
          const filter=new URLSearchParams({student_id:`eq.${actor.id}`,
            select:'average,rank,ranked_count,roster:ip_in_person_mock_roster(reviews:ip_in_person_mock_reviews(interviewer,score,status))',limit:'1'});
          const [score]=await read('GET',`ip_mock_interview_results?${filter}`);
          if(score){
            result.mockInterviewResult={average:score.average,rank:score.rank,rankedCount:score.ranked_count};
            if(Array.isArray(score.roster?.reviews)){
              result.mockInterviewResult.teacherScores=score.roster.reviews
                .map(({interviewer,score,status})=>({interviewer,score,status}))
                .sort((a,b)=>a.interviewer.localeCompare(b.interviewer,'ko-KR'));
            }
          }
        } catch {
          // A score read failure must leave the rest of the My tab usable.
        }
      }
      res.status(200).json(body.action==='admin_members'&&body.includeContacts===true
        ?await require('../lib/interview-admin-contacts.cjs').withAdminContacts(result,actor,invoke):result);
    } catch(error) {
      const known=['not_found','unauthorized','forbidden','not_enrolled','revision_conflict','topic_changed','topic_in_use','invalid_topic','invalid_request','incomplete_note','incomplete_life','help_reason_required','not_submitted','question_unavailable','student_unavailable','unsupported_action','method_not_allowed','request_too_large','review_note_required'];
      known.push('rubric_incomplete','submission_not_open','feedback_pending','invalid_phone','gift_contact_required','report_types_required','interview_report_closed');
      known.push('reason_in_use','enrollment_ended');
      known.push('invalid_experience_date','incomplete_experience_date');
      known.push('invalid_satisfaction');
      const code=known.find(c=>error.message===c || error.message?.includes(`"message":"${c}"`));
      const logicalStatus=['revision_conflict','topic_changed','topic_in_use','feedback_pending'].includes(code)?409:
        ['forbidden','not_enrolled'].includes(code)?403:code==='unauthorized'?401:code==='not_found'?404:code?400:503;
      const useLogicalStatus=code==='report_types_required'||['admin_application_product_save','admin_application_decide'].includes(action)&&code;
      const status=useLogicalStatus?logicalStatus:error.status||logicalStatus;
      res.status(status).json({ok:false,error:code||'interview_unavailable'});
    }
  };
}
module.exports=createHandler();
module.exports.createHandler=createHandler;
module.exports._private={validate};
