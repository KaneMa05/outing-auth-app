'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const tracks=require('../lib/interview-tracks.json');
const {validTrack,matchesTrack,trackFilter}=require('../lib/interview-practice-tracks.cjs');
const {practiceCatalog}=require('../lib/interview-practice-catalog.cjs');
const {validate}=require('../api/interview-practice-records');
const {practiceReferences}=require('../lib/interview-practice-examples.cjs');
const primary=tracks.slice(0,5),specialties=tracks.slice(5,-1);
const question=(id,track,field='coast_guard',extra={})=>({id,prompt:id,category:'job',status:'published',tracks:[track],taxonomy:{primary_field:field,related_fields:[],review_status:'classified',source_prompt:id,source_category:'job'},occurrences:[{region:'본청',source:{track:'기타'}}],...extra});

test('server and web track matching preserve named specialties and legacy 기타 without crossing named tracks',async()=>{
 const web=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync('client/interview-tracks.js','utf8')).toString('base64'));
 for(const track of tracks){
  assert(validTrack(track));
  for(const other of tracks){
   const expected=track===other||track==='기타'&&specialties.includes(other)||other==='기타'&&specialties.includes(track);
   assert.equal(matchesTrack(track,[other]),expected,`${track}/${other}`);
   assert.equal(web.interviewTrackMatches(track,[other]),expected,`${track}/${other}`);
  }
  assert(matchesTrack(track,[]));assert(web.interviewTrackMatches(track,[]));
 }
 assert(!validTrack('forged'));assert(!matchesTrack('forged',[]));assert(!matchesTrack('중국어',null));
 assert.equal(trackFilter('중국어'),'(tracks.cs.{중국어},tracks.cs.{기타},tracks.eq.{})');
 assert(trackFilter('기타').includes('tracks.cs.{"구급(응급구조)"}'));
 for(const track of primary)assert(!trackFilter('기타').includes(`tracks.cs.{${track}}`));
 for(const file of ['native/android/interview/src/main/java/com/ronpark/interview/InterviewPracticeQuestion.java','native/ios/InterviewNative/Sources/InterviewNative/InterviewPracticePolicy.swift']){
  const source=fs.readFileSync(file,'utf8'),list=source.match(/(?:TRACKS=Arrays.asList\(|static let tracks = \[)([^\n]+)/)[1];
  assert.deepEqual([...list.matchAll(/"([^"]+)"/g)].map(m=>m[1]),tracks,file);
 }
});

test('specialty catalog returns only published in-scope questions, reviewed fields, matching source regions and scoped labels',async()=>{
 const pool=[question('chinese','중국어','criminal_law_investigation'),question('investigation','수사','special_operations'),question('officer','간부','special_operations'),question('legacy','기타'),question('foreign','기관'),question('draft','중국어','navigation',{status:'draft'}),question('stale','중국어','it_security',{prompt:'changed'})];
 for(const [track,ids] of [['중국어',['chinese','legacy','stale']],['수사',['investigation','legacy']],['간부',['officer','legacy']],['기타',['chinese','investigation','officer','legacy','stale']]]){
  const result=await practiceCatalog(async(_method,path)=>{assert.equal(new URL('http://test/'+path).searchParams.get('or'),trackFilter(track));return pool;},{track,mode:'job'});
  assert.deepEqual(result.questions.map(q=>q.id),ids);assert(result.questions.every(q=>q.regions.includes('본청')));
  assert(!result.fields.some(f=>f.id==='it_security'));
  const special=result.fields.find(f=>f.id==='special_operations');
  if(special)assert.equal(special.label,track==='기타'?'특공·대테러':'무기사용·현장대응');
 }
 const normal=await practiceCatalog(async()=>[question('normal','공채','special_operations')],{track:'공채',mode:'job'});
 assert.equal(normal.fields[0].label,'특공·대테러');
});

test('each registered track can save recording metadata and read examples with the authenticated enrollment',async()=>{
 const runId='11111111-1111-4111-8111-111111111111',actor={type:'student',id:'owner'};
 for(const track of tracks){
  const b={action:'sync',runId,mode:'job',track,fieldId:'',fieldLabel:'',region:'',recordedAt:new Date().toISOString(),questionCount:1,completed:true,finished:true,turns:[]};
  assert.doesNotThrow(()=>validate(b));assert.throws(()=>validate({...b,track:'forged'}),/invalid_request/);
  const result=await practiceReferences(async(_method,path,body)=>{
   if(path==='rpc/ip_service')return {member:{track}};
   assert.equal(body.p_track,track);return {answer:'검토된 예시답변'};
  },{actor,runId,mode:'job',data:{run:{id:runId,student_id:actor.id,mode:'job',completed:true,finished:true},turns:[{number:1,question_id:'q',question:'질문',uploaded:true,audio_bytes:128}]}});
  assert.equal(result.references[0].status,'ready');
 }
});

test('all registered tracks expose primary and related fields without a track-specific whitelist',async()=>{
 const {fields}=require('../lib/interview-taxonomy.json');
 for(const track of tracks){
  const pool=fields.map((field,index)=>question(track+'-'+index,track,fields[(index+1)%fields.length].id,{taxonomy:{primary_field:fields[(index+1)%fields.length].id,related_fields:[field.id],review_status:'classified',source_prompt:track+'-'+index,source_category:'job'}}));
  const result=await practiceCatalog(async()=>pool,{track,mode:'job'});
  assert.deepEqual(result.fields.map(f=>f.id),fields.map(f=>f.id),track);
  for(let index=0;index<fields.length;index++)assert(result.questions[index].fieldIds.includes(fields[index].id),track+' related '+fields[index].id);
 }
});
