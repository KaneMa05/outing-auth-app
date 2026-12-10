// Keep these options aligned with lib/interview-tracks.json (verified by tests).
export const interviewTracks=Object.freeze([
  '공채','항해','기관','방제','관제',
  '구급(응급구조)','구조','항공','특공(전술)','전산','통신','특임',
  '함정정비','간부','수사','홍보','정책','중국어','기타'
]);
export function interviewTrackMatches(track,contentTracks){
 if(!interviewTracks.includes(track)||!Array.isArray(contentTracks))return false;
 const specialties=interviewTracks.slice(5,-1);
 return !contentTracks.length||contentTracks.includes(track)||
  (track==='기타'&&contentTracks.some(value=>specialties.includes(value)))||
  (specialties.includes(track)&&contentTracks.includes('기타'));
}
