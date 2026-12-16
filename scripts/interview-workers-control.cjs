'use strict';
// Local operator tooling. Does not change API modes, deploy, or request a reboot.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn,execFileSync}=require('node:child_process');
const {CONTROL}=require('../lib/interview-worker-control.cjs');
const ROOT=path.resolve(__dirname,'..'),DIRECTORY=path.dirname(CONTROL);
const normalize=value=>String(value).replace(/\\/g,'/').toLowerCase();
const quotePS=value=>"'"+String(value).replace(/'/g,"''")+"'";
function powershell(code){
 return execFileSync(path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),
  ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from("$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; "+code,'utf16le').toString('base64')],
  {windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000,maxBuffer:2000000});
}
function answerScript(local){
 const runtime=path.resolve(local,'InterviewDraftWorker');
 const metadata=read(path.join(runtime,'worker.json'),{});
 const script=path.resolve(metadata.scriptPath||path.join(runtime,'worker-code-20261202/worker.py'));
 const relative=path.relative(runtime,script);
 if(relative.startsWith('..')||path.isAbsolute(relative)||path.basename(script)!=='worker.py')throw Error('invalid_answer_worker_path');
 return script;
}
function definitions(root=ROOT,local=process.env.LOCALAPPDATA){
 if(!local)throw Error('local_appdata_missing');
 const python=path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe');
 return [
  {id:'core25',executable:process.execPath,script:path.join(root,'scripts/core25-pc-worker.cjs'),runtime:path.join(root,'.tmp/core25-pc-runtime'),envFile:path.join(root,'.env.core25-worker.local')},
  {id:'questions',executable:process.execPath,script:path.join(root,'scripts/draft-questions-pc-worker.cjs'),runtime:path.join(root,'.tmp/draft-questions-runtime'),envFile:path.join(root,'.env.core25-worker.local')},
  // Keep the server-approved answer guideline bundle used during token renewal.
  {id:'answers',executable:python,script:answerScript(local),runtime:path.join(local,'InterviewDraftWorker'),config:path.join(local,'InterviewDraftWorker/config.json')},
  // Reuse the installed transcription runtime, model, and private server configuration.
  {id:'practice_asr',executable:process.execPath,script:path.join(os.homedir(),'Documents/ChatGPT/면접반관리/work/practice-transcription-admin-20261118/scripts/interview-practice-asr-worker.cjs'),runtime:path.join(os.homedir(),'Documents/ChatGPT/면접반관리/work/practice-transcription-admin-20261118/.tmp/practice-asr'),envFile:path.join(root,'.env.local')}
 ];
}
function inventory(){
 const result=JSON.parse(powershell("[PSCustomObject]@{BootAt=(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().ToString('o');Processes=@(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(node|python|pythonw|codex)\\.exe$' } | ForEach-Object { [PSCustomObject]@{ProcessId=$_.ProcessId;ParentProcessId=$_.ParentProcessId;Name=$_.Name;CommandLine=$_.CommandLine;StartedAt=$_.CreationDate.ToUniversalTime().ToString('o')} })} | ConvertTo-Json -Depth 3"));
 return {bootAt:result.BootAt,processes:result.Processes||[]};
}
function matching(worker,snapshot){
 const script=normalize(worker.script);
 return snapshot.processes.filter(process=>normalize(process.CommandLine).includes(script));
}
function read(file,fallback){try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}catch(error){if(error.code==='ENOENT')return fallback;throw error;}}
function write(file,value){const temporary=file+'.tmp-'+process.pid;fs.writeFileSync(temporary,JSON.stringify(value,null,2)+'\n');fs.renameSync(temporary,file);}
function freshStopRequest(control,bootAt){const requested=Date.parse(control?.requestedAt),boot=Date.parse(bootAt);return control?.mode==='drain'&&(!Number.isFinite(requested)||!Number.isFinite(boot)||requested>=boot);}
function status(snapshot=inventory()){
 const workers=definitions(),inferenceRoots=workers.map(worker=>normalize(worker.id==='answers'?path.join(worker.runtime,'cli-runs'):worker.runtime));
 return {checkedAt:new Date().toISOString(),bootAt:snapshot.bootAt,draining:!!read(CONTROL,null),
  inferencePids:snapshot.processes.filter(process=>/^(codex|python|pythonw)\.exe$/i.test(process.Name)&&inferenceRoots.some(root=>normalize(process.CommandLine).includes(root))).map(process=>process.ProcessId),
  workers:workers.map(worker=>({id:worker.id,pids:matching(worker,snapshot).map(process=>process.ProcessId),legacyPids:matching(worker,snapshot).filter(process=>Date.parse(process.StartedAt)<fs.statSync(worker.script).mtimeMs).map(process=>process.ProcessId)}))};
}
async function remoteControl(action){
 const source=fs.readFileSync(path.join(ROOT,'.env.core25-worker.local'),'utf8'),values={};
 for(const line of source.split(/\r?\n/)){const match=/^(INTERVIEW_CORE25_ORIGIN|INTERVIEW_CORE25_WORKER_TOKEN)\s*=\s*(.*?)\s*$/.exec(line);if(match)values[match[1]]=match[2].replace(/^(['"])(.*)\1$/,'$2');}
 const origin=new URL(values.INTERVIEW_CORE25_ORIGIN||'https://app.ronparkpass.com'),token=values.INTERVIEW_CORE25_WORKER_TOKEN;
 if(origin.protocol!=='https:'||origin.username||origin.password||!/^[A-Za-z0-9_-]{43}$/.test(token||''))throw Error('invalid_control_configuration');
 const response=await fetch(new URL('/api/interview-pc-control',origin),{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action}),signal:AbortSignal.timeout(20000)});
 // A server without this endpoint cannot be holding the queues paused.
 if(action==='resume'&&response.status===404)return {paused:false};
 if(!response.ok)throw Error('server_control_http_'+response.status);
 const result=await response.json();if(result.ok!==true||typeof result.paused!=='boolean'||!result.active)throw Error('invalid_server_control_response');
 return result;
}
function stopIdleLegacy(current){
 const snapshot=inventory(),workers=definitions(),targets=[];
 for(const state of current.workers){const definition=workers.find(worker=>worker.id===state.id);for(const process of matching(definition,snapshot))if(state.legacyPids?.includes(process.ProcessId))targets.push({pid:process.ProcessId,script:definition.script});}
 for(const target of targets)powershell(`$worker=Get-CimInstance Win32_Process -Filter ${quotePS('ProcessId='+target.pid)};if($worker -and $worker.CommandLine.Replace('\\','/').ToLowerInvariant().Contains(${quotePS(normalize(target.script))})){Stop-Process -Id ${target.pid} -ErrorAction Stop}else{throw 'worker_identity_changed'}`);
 return targets.length;
}
async function start({automatic=false,resume=false}={}){
 fs.mkdirSync(DIRECTORY,{recursive:true});
 const lockFile=path.join(DIRECTORY,'start.lock');let lock;
 try{lock=fs.openSync(lockFile,'wx');}catch(error){
  if(error.code!=='EEXIST')throw error;
  const owner=Number(fs.readFileSync(lockFile,'utf8')),snapshot=inventory();let alive=false;
  if(fs.statSync(lockFile).mtimeMs>=Date.parse(snapshot.bootAt)){
   if(!owner&&Date.now()-fs.statSync(lockFile).mtimeMs<30000)return {startAlreadyRunning:true};
   alive=snapshot.processes.some(candidate=>candidate.ProcessId===owner&&normalize(candidate.CommandLine).includes(normalize(__filename)));
  }
  if(alive)return {startAlreadyRunning:true};
  fs.unlinkSync(lockFile);lock=fs.openSync(lockFile,'wx');
 }
 try{
  fs.writeSync(lock,String(process.pid));
  const snapshot=inventory(),control=read(CONTROL,null);
  if(control){
   if(resume||automatic&&!freshStopRequest(control,snapshot.bootAt)){await remoteControl('resume');fs.unlinkSync(CONTROL);}
   else return {paused:true,...status(snapshot)};
  }
  const results=[];
  for(const worker of definitions()){
   const existing=matching(worker,snapshot);
   if(existing.length){results.push({id:worker.id,alreadyRunning:true,pids:existing.map(process=>process.ProcessId)});continue;}
   for(const file of [worker.executable,worker.script,worker.envFile||worker.config])if(!fs.existsSync(file))throw Error('missing_dependency_'+worker.id);
   fs.mkdirSync(worker.runtime,{recursive:true});
   const stamp=new Date().toISOString().replace(/[:.]/g,'-'),out=path.join(worker.runtime,'worker-auto-'+stamp+'.log'),err=path.join(worker.runtime,'worker-auto-'+stamp+'-error.log');
   const outFd=fs.openSync(out,'a'),errFd=fs.openSync(err,'a');let child;
   const args=worker.config?['-B','-u',worker.script,'--config',worker.config,'run']:['--env-file='+worker.envFile,worker.script];
   try{child=spawn(worker.executable,args,{cwd:ROOT,windowsHide:true,detached:true,stdio:['ignore',outFd,errFd]});child.on('error',()=>{});child.unref();}
   finally{fs.closeSync(outFd);fs.closeSync(errFd);}
   if(!child.pid)throw Error('start_failed_'+worker.id);
   if(worker.id==='answers'){
    const metadataFile=path.join(worker.runtime,'worker.json'),metadata=read(metadataFile,{});
    write(metadataFile,{...metadata,pid:child.pid,restartedAt:new Date().toISOString(),stdoutLog:out,stderrLog:err});
   }else fs.writeFileSync(path.join(worker.runtime,'worker.pid'),String(child.pid)+'\n');
   results.push({id:worker.id,started:true,pid:child.pid});
  }
  const result={checkedAt:new Date().toISOString(),bootAt:snapshot.bootAt,workers:results};
  write(path.join(DIRECTORY,'last-start.json'),result);return result;
 }finally{fs.closeSync(lock);fs.unlinkSync(lockFile);}
}
function pendingAnswers(){
 const worker=definitions().find(worker=>worker.id==='answers'),database=path.join(worker.runtime,'state.sqlite3');
 if(!fs.existsSync(database))return {};
 const source="import sqlite3,json,sys; c=sqlite3.connect('file:'+sys.argv[1].replace('\\\\','/')+'?mode=ro',uri=True); print(json.dumps(dict(c.execute(\"select state,count(*) from runs where state<>'DONE' group by state\")))); c.close()";
 return JSON.parse(execFileSync(worker.executable,['-B','-c',source,database],{windowsHide:true,encoding:'utf8',timeout:10000}));
}
async function prepare({timeoutMs=660000,controlFile=CONTROL,inspect=status,pending=pendingAnswers,control=remoteControl,stopLegacy=stopIdleLegacy,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 fs.mkdirSync(path.dirname(controlFile),{recursive:true});write(controlFile,{mode:'drain',requestedAt:new Date().toISOString()});
 try{
  await control('pause');
  const deadline=Date.now()+timeoutMs;let nextNotice=0;
  for(;;){
   const current=inspect(),running=current.workers.filter(worker=>worker.pids.length),server=await control('status');
   if(!server.paused)throw Error('server_pause_lost');
   const serverBusy=Object.values(server.active).some(count=>count>0),localPending=pending();
   if(!serverBusy&&!Object.keys(localPending).length&&!(current.inferencePids||[]).length){
    if(!running.length)return {readyToReboot:true,queuedRequestsPreserved:true,rebootPerformed:false};
    stopLegacy(current);
   }else if(!running.length&&Object.keys(localPending).length)throw Error('reboot_blocked_pending_results');
   if(Date.now()>=deadline)throw Error('drain_timeout_no_process_was_killed');
   if(Date.now()>=nextNotice){console.log(JSON.stringify({waitingFor:running.map(worker=>worker.id)}));nextNotice=Date.now()+20000;}
   await wait(1000);
  }
 }catch(error){
  // The next automatic start resumes the server and restarts the workers, retrying until it succeeds.
  write(controlFile,{mode:'resume',requestedAt:new Date().toISOString()});throw error;
 }
}
function install(){
 const launcher=path.join(ROOT,'scripts/interview-workers-hidden.pyw');
 const pythonw=path.join(path.dirname(definitions().find(worker=>worker.id==='answers').executable),'pythonw.exe');
 if(!fs.existsSync(launcher)||!fs.existsSync(pythonw))throw Error('windowless_launcher_missing');
 const actionArgs='-B "'+launcher+'" "'+process.execPath+'" "'+__filename+'"';
 const code=`$name='RONPARK-InterviewWorkers'; $user=[System.Security.Principal.WindowsIdentity]::GetCurrent().Name;
 $existing=Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue;
 if($existing -and -not (($existing.Actions.Arguments | Out-String).Contains(${quotePS(__filename)}))){throw 'unrelated_task_name_conflict'};
 if($existing){Export-ScheduledTask -TaskName $name | Set-Content -LiteralPath ${quotePS(path.join(DIRECTORY,'scheduled-task-before.xml'))} -Encoding UTF8};
 $action=New-ScheduledTaskAction -Execute ${quotePS(pythonw)} -Argument ${quotePS(actionArgs)} -WorkingDirectory ${quotePS(ROOT)};
 $login=New-ScheduledTaskTrigger -AtLogOn -User $user;
 $watchdog=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 2);
 $settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2);
 $principal=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited;
 Register-ScheduledTask -TaskName $name -Action $action -Trigger @($login,$watchdog) -Settings $settings -Principal $principal -Force | Out-Null;
 $old=Get-ScheduledTask -TaskName 'RONPARK-LifeDraftQuestions' -ErrorAction SilentlyContinue;
 if($old -and (($old.Actions.Arguments | Out-String).Contains(${quotePS(path.join(ROOT,'scripts/start-draft-questions-worker.ps1'))}))){
  Export-ScheduledTask -TaskName $old.TaskName | Set-Content -LiteralPath ${quotePS(path.join(DIRECTORY,'life-draft-task-before.xml'))} -Encoding UTF8;
  Disable-ScheduledTask -TaskName $old.TaskName | Out-Null;
 }
 Get-ScheduledTask -TaskName $name | ForEach-Object { [PSCustomObject]@{Name=$_.TaskName;State=[string]$_.State;User=$_.Principal.UserId;Action=$_.Actions.Arguments} } | ConvertTo-Json`;
 fs.mkdirSync(DIRECTORY,{recursive:true});return JSON.parse(powershell(code));
}
async function main(){
 if(process.platform!=='win32')throw Error('windows_required');
 const [command,...args]=process.argv.slice(2);
 if(args.some(arg=>arg!=='--automatic'))throw Error('invalid_arguments');
 let result;
 if(command==='status')result=status();
 else if(command==='server-status')result=await remoteControl('status');
 else if(command==='start'||command==='resume')result=await start({automatic:args.includes('--automatic'),resume:command==='resume'});
 else if(command==='prepare-reboot')result=await prepare();
 else if(command==='install-autostart')result=install();
 else throw Error('usage_start_status_server-status_prepare-reboot_resume_install-autostart');
 console.log(JSON.stringify(result));
}
if(require.main===module)main().catch(error=>{console.error(/^[a-z0-9_-]+$/.test(error.message)?error.message:'worker_control_failed');process.exitCode=1;});
module.exports={remoteControl,definitions,matching,freshStopRequest,start,status,prepare,pendingAnswers};
