'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {sessionConfig,VOICE_INSTRUCTIONS,TEST_VOICE_INSTRUCTIONS,TEST_INTERVIEWERS}=require('../lib/interview-live-policy');
const {testVoiceProfile}=require('../lib/interview-live-test-voices.cjs');
const sha=value=>createHash('sha256').update(value).digest('hex');

test('unmarked legacy voice instructions and default session configuration remain byte-for-byte unchanged',()=>{
 assert.equal(sha(VOICE_INSTRUCTIONS),'8c41d6faac2ec345d3102f94f74f4517c1fce5dfd987a9dfb7cce22f2b6c876c');
 assert.equal(sha(TEST_VOICE_INSTRUCTIONS),'bce3479c9208d787044fd8abc5e6aea344d3b03dbf7804c9d1352ad8da9ccc68');
 assert.equal(sha(JSON.stringify(sessionConfig({model:'gpt-live-1'}))),'6a1302a1ccbc15c95fbf575e400fb2a427ba7c142411491f7fd405e77d02aa03');
 for(const voice of ['noeul','meridian'])assert.equal(sessionConfig({model:'gpt-live-1',voice}).instructions,VOICE_INSTRUCTIONS);
 for(const voice of Object.values(TEST_INTERVIEWERS)){
  assert.equal(sessionConfig({model:'gpt-live-1',voice}).instructions,'Voice identity and delivery:\n'+testVoiceProfile(voice).description+'\n\n'+TEST_VOICE_INSTRUCTIONS);
 }
 assert.equal(sessionConfig({model:'gpt-live-1',quietDelegation:true}).instructions,VOICE_INSTRUCTIONS,'The existing delegation marker alone does not alter voice behavior');
});

test('unmarked focused and fixed sessions keep their exact legacy configuration when the new marker is absent',()=>{
 const expected=[
  [{focused12:true},'e808491ba748474b99c016ee96b04f71c7a9302569be59dbd818e9e078c932ae','082adde7f7e2a82df7ffd434b59ed9ef7a1a0f8cc10f04a4e65ad222b04d38b3'],
  [{fixedTest:true},'95e743cb221c860351bda43e97ea3c23350b24337bb7995989c44ff232c07d3a','8b1536100644c2512d506cff6dcd7b6b677bfc8e5fffff7cc5e1248f636114e7'],
  [{focused12:true,fixedTest:true},'e09e2a2302baa67920604d02cdeacfdb764ea1ee63d4b2dbef00d8cae8f7fd7d','f1dd668a1e328aad2e26626ab3af3b10f2725c65941ced093403ceb40c32fea9']
 ];
 for(const [flags,builtIn,custom] of expected)for(const [voice,digest] of [['noeul',builtIn],[TEST_INTERVIEWERS['interviewer-woman'],custom]]){
  for(const quietDelegation of [undefined,false]){
   const config=sessionConfig({model:'gpt-live-1',voice,...flags,quietDelegation});
   assert.equal(sha(JSON.stringify(config)),digest,'The scope flags alone must not rewrite an unmarked session');
   assert(config.instructions.includes('acknowledgements are sparse and neutral'));
   assert(!config.instructions.includes('APPLICATION-OWNED SPEECH'));
  }
 }
});

for(const flags of [{focused12:true},{fixedTest:true},{focused12:true,fixedTest:true}]){
 const scope=Object.keys(flags).join('+');
 for(const voice of ['noeul',TEST_INTERVIEWERS['interviewer-woman']])test(scope+' forbids autonomous speech and reads only application instructions for '+(typeof voice==='string'?voice:'custom voice'),()=>{
  const baseline=sessionConfig({model:'gpt-live-1',voice,quietDelegation:true}),configured=sessionConfig({model:'gpt-live-1',voice,...flags,quietDelegation:true}),text=configured.instructions;
  assert.equal(configured.model,'gpt-live-1');
  assert.deepEqual({...configured,instructions:baseline.instructions},baseline,'Only the scoped voice instructions change; voice/model/transport/delegation remain unchanged');
  assert(text.includes('Backchanneling is entirely disallowed'));
  assert(text.includes('while the student speaks, thinks, pauses, or has not answered'));
  for(const prohibited of ['mouth or tongue clicks','taps','humming','fillers','listening sounds','네, 음, or 확인하겠습니다'])assert(text.includes(prohibited));
  assert(text.includes('Speak only the application-authored text inside <say>...</say> supplied by session.instructions.append'));
  assert(text.includes('Read that text exactly once and in full'));
  assert(text.includes('never repeat it autonomously'));assert(text.includes('never ask for repetition or clarification autonomously'));
  assert(text.includes('Do not paraphrase, coach, correct an answer, provide reassurance, fill silence, repeat a question, or generate an additional question on your own'));
  assert(text.includes('remain silent even after an incorrect, short, unclear, or missing answer'));
  assert(!/application commentary/iu.test(text));
  assert(!text.includes('acknowledgements are sparse and neutral'));assert(!text.includes('at most say 확인하겠습니다 once'));
  assert(!text.includes('If they ask to repeat, repeat only the current question'));
  assert(!text.includes('If speech is unclear, ask them to repeat'));assert(!text.includes('At the start, say exactly'));
  if(flags.focused12){assert(text.includes('the application supplies the final professional Korean wording'));assert(!text.includes('phrase every supplied'));}
  // This validates policy construction, not physical playback or model silence.
  // Only application media controls and actual audio can establish those facts.
 });
}
