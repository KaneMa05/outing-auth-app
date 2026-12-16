'use strict';
const fs=require('node:fs'),path=require('node:path');
const CONTROL=path.resolve(__dirname,'../.tmp/interview-worker-control/stop.json');
function stopRequested(file=CONTROL){
 try{return JSON.parse(fs.readFileSync(file,'utf8')).mode==='drain';}
 catch(error){if(error.code==='ENOENT')return false;return true;}
}
module.exports={CONTROL,stopRequested};
