'use strict';

async function loadStudentNames(ids,request=require('../api/curriculum')._private.requestSupabase){
 const unique=[...new Set(ids.filter(id=>typeof id==='string'&&id.length>0&&id.length<=160))];
 if(!unique.length)return [];
 // The directory includes interview-only iw_ accounts as well as existing students.
 const filter=unique.map(id=>JSON.stringify(id)).join(',');
 return request('GET','ip_student_directory?select=id,name&id=in.('+encodeURIComponent(filter)+')&limit='+unique.length);
}

async function withStudentNames(data,action,load){
 if(!['admin_list','admin_get'].includes(action)||!load)return data;
 const runs=action==='admin_list'?(data.runs||[]):data.run?[data.run]:[];
 const ids=[...new Set(runs.map(run=>run.student_id).filter(id=>typeof id==='string'&&id))];
 let rows=[];
 try{if(ids.length)rows=await load(ids);}catch{/* Keep records accessible if the directory is temporarily unavailable. */}
 const names=new Map((rows||[]).filter(row=>ids.includes(row.id)&&typeof row.name==='string'&&row.name.trim()).map(row=>[row.id,row.name.trim()]));
 const named=run=>({...run,student_name:names.get(run.student_id)||null});
 return action==='admin_list'?{...data,runs:runs.map(named)}:data.run?{...data,run:named(data.run)}:data;
}

module.exports={loadStudentNames,withStudentNames};
