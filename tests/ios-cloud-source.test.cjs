const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {prepare,sourceFiles}=require('../scripts/ios/prepare-cloud.cjs');
const base=path.resolve('.tmp/ios-source-tests');fs.mkdirSync(base,{recursive:true});

test('all native Swift conditional compilation blocks are balanced before a cloud build',()=>{
 for(const file of sourceFiles().filter(file=>file.endsWith('.swift'))){
  const stack=[];
  for(const [index,line] of fs.readFileSync(file,'utf8').split(/\r?\n/).entries()){
   const directive=line.match(/^\s*#(if|elseif|else|endif)\b/);if(!directive)continue;
   const where=file+':'+(index+1),kind=directive[1];
   if(kind==='if')stack.push({where,seenElse:false});
   else if(kind==='endif'){assert(stack.length,'Unexpected #endif at '+where);stack.pop();}
   else {assert(stack.length,'Unexpected #'+kind+' at '+where);assert(!stack.at(-1).seenElse,'Directive after #else at '+where);if(kind==='else')stack.at(-1).seenElse=true;}
  }
  assert.deepEqual(stack,[],'Unclosed conditional compilation block in '+file);
 }
});
test('iOS upload snapshot contains only explicit native source and cannot deploy the website',()=>{
 const parent=fs.mkdtempSync(path.join(base,'allowed-')),target=path.join(parent,'snapshot');const report=prepare({target});
 assert(report.files.some(f=>f.path.endsWith('InterviewCall.swift')));
 assert(!report.files.some(f=>f.path.startsWith('api/')||f.path.startsWith('supabase/')||f.path.includes('.env')||f.path.startsWith('native/android/')));
 assert.equal(JSON.parse(fs.readFileSync(path.join(target,'vercel.json'),'utf8')).git.deploymentEnabled,false);
 assert.equal(report.remotePushPerformed,false);assert.equal(report.cloudBuildPerformed,false);
 for(const entry of report.files)assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(target,entry.path))).digest('hex'),entry.sha256);
 assert.equal(prepare({target}).sourceCount,report.sourceCount);
});
test('snapshot refuses unrelated directories and extra files in Swift source',()=>{
 const existing=fs.mkdtempSync(path.join(base,'unrelated-'));fs.writeFileSync(path.join(existing,'keep.txt'),'keep');
 assert.throws(()=>prepare({target:existing}),/unrecognized/);assert.equal(fs.readFileSync(path.join(existing,'keep.txt'),'utf8'),'keep');
 const source=fs.mkdtempSync(path.join(base,'invalid-'));
 fs.mkdirSync(path.join(source,'native/ios/App/Sources'),{recursive:true});fs.writeFileSync(path.join(source,'native/ios/App/Sources/private.p12'),'synthetic-not-a-secret');
 assert.throws(()=>sourceFiles(source),/Unexpected file/);
});

test('synthetic examples screen and launch hooks are excluded from release compilation',()=>{
 const model=fs.readFileSync('native/ios/InterviewNative/Sources/InterviewNative/InterviewPracticeModel.swift','utf8');
 const navigation=fs.readFileSync('native/ios/App/Sources/NativePracticeNavigation.swift','utf8');
 const debugOnly=(source,needle)=>{
  const stack=[];
  for(const line of source.split(/\r?\n/)){
   const directive=line.match(/^\s*#(if|else|elseif|endif)\b(.*)/);
   if(directive){const [,kind,condition]=directive;if(kind==='if')stack.push(condition.trim()==='DEBUG');else if(kind==='endif')stack.pop();else stack[stack.length-1]=false;}
   if(line.includes(needle))assert(stack.includes(true),'Fixture escaped DEBUG guard: '+needle);
  }
 };
 for(const needle of ['--native-practice-examples-fixture','loadExamplesScreenFixture','PracticeExamplesScreenFixture','native-examples-ui','q-examples-ui'])debugOnly(model,needle);
 debugOnly(navigation,'PracticeExamplesScreenFixture');debugOnly(navigation,'--native-practice-examples-fixture');
 assert(!model.slice(model.indexOf('@MainActor public struct PracticeExamplesScreenFixture')).includes('syncRecords:'));
});
