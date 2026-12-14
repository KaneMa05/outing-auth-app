export const interviewReportRegions={headquarters:'본청',central:'중부청',west:'서해청',south:'남해청',east:'동해청',jeju:'제주청'};

export function interviewRegionOptions(selected){
  return Object.entries(interviewReportRegions).map(([value,label])=>
    `<option value="${value}" ${value===selected?'selected':''}>${label}</option>`).join('');
}
