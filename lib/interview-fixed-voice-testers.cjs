'use strict';
const {createHash}=require('node:crypto');
const config=require('../interview-fixed-voice-testers.json');
// Only fixed voice QA. Do not expand the general preview audience or enrollment.
function isFixedVoiceTester(id){
 const hashes=config.studentIdHashes;
 if(typeof id!=='string'||!id||!Array.isArray(hashes)||!hashes.length||!hashes.every(h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h)))return false;
 return hashes.includes(createHash('sha256').update('interview-preview-v1:'+id).digest('hex'));
}
module.exports={isFixedVoiceTester};
