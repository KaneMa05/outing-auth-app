async function roster(read) {
  const students = await read('GET', 'ip_in_person_mock_roster?select=id,name,group_label,track,average,rank,score_count,reviews:ip_in_person_mock_reviews(day,round_label,interviewer,score,status,needs_review)&order=id.asc&reviews.order=day.asc,round_label.asc');
  return { ok: true, students };
}

async function detail(read, rosterId) {
  const reviews = await read('GET', `ip_in_person_mock_reviews?roster_id=eq.${rosterId}&select=day,round_label,time_slot,interviewer,score,status,feedback,feedback_original,notes,needs_review&order=day.asc,time_slot.asc`);
  return { ok: true, reviews };
}

module.exports = { roster, detail };
