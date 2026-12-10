'use strict';
function speech(milliseconds=100,amplitude=3000){
 const pcm=Buffer.alloc(Math.round(milliseconds*24)*2);
 for(let i=0;i<pcm.length/2;i++)pcm.writeInt16LE(Math.round(Math.sin(i*2*Math.PI*220/24000)*amplitude),i*2);
 return pcm.toString('base64');
}
module.exports={speech};
