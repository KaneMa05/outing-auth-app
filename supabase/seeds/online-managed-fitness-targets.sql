-- 온관반 주간 체력 목표 1~14주차(남·여 개수, 제한 시간(초)). 성별 목표를 지원하는 앱을 배포한 뒤 실행한다.
-- 이미 마감한 과제는 건드리지 않는다.
with plan as (
  select '{
    "1": {"pushup":25,"pushup_female":5,"pushup_seconds":60,"situp":30,"situp_female":20,"situp_seconds":60,"squat":40,"squat_seconds":60},
    "2": {"pushup":30,"pushup_female":7,"pushup_seconds":60,"situp":35,"situp_female":25,"situp_seconds":60,"squat":45,"squat_seconds":60},
    "3": {"pushup":35,"pushup_female":10,"pushup_seconds":60,"situp":40,"situp_female":30,"situp_seconds":60,"squat":50,"squat_seconds":60},
    "4": {"pushup":40,"pushup_female":13,"pushup_seconds":60,"situp":45,"situp_female":35,"situp_seconds":60,"squat":65,"squat_seconds":120},
    "5": {"pushup":45,"pushup_female":15,"pushup_seconds":60,"situp":50,"situp_female":40,"situp_seconds":60,"squat":70,"squat_seconds":120},
    "6": {"pushup":50,"pushup_female":18,"pushup_seconds":60,"situp":65,"situp_female":55,"situp_seconds":120,"squat":75,"squat_seconds":120},
    "7": {"pushup":55,"pushup_female":20,"pushup_seconds":60,"situp":70,"situp_female":60,"situp_seconds":120,"squat":80,"squat_seconds":120},
    "8": {"pushup":60,"pushup_female":25,"pushup_seconds":120,"situp":72,"situp_female":60,"situp_seconds":120,"squat":85,"squat_seconds":120},
    "9": {"pushup":65,"pushup_female":27,"pushup_seconds":120,"situp":75,"situp_female":65,"situp_seconds":120,"squat":90,"squat_seconds":120},
    "10": {"pushup":65,"pushup_female":27,"pushup_seconds":100,"situp":80,"situp_female":70,"situp_seconds":120,"squat":110,"squat_seconds":180},
    "11": {"pushup":65,"pushup_female":27,"pushup_seconds":90,"situp":80,"situp_female":70,"situp_seconds":120,"squat":110,"squat_seconds":180},
    "12": {"pushup":65,"pushup_female":30,"pushup_seconds":80,"situp":80,"situp_female":70,"situp_seconds":120,"squat":115,"squat_seconds":180},
    "13": {"pushup":65,"pushup_female":30,"pushup_seconds":70,"situp":65,"situp_female":60,"situp_seconds":80,"squat":120,"squat_seconds":180},
    "14": {"pushup":65,"pushup_female":30,"pushup_seconds":60,"situp":63,"situp_female":60,"situp_seconds":70,"squat":125,"squat_seconds":180}
  }'::jsonb as targets
), saved as (
  update public.online_managed_config c
  set data = jsonb_set(c.data, '{fitnessTargets}', coalesce(c.data->'fitnessTargets', '{}'::jsonb) || plan.targets), updated_at = now()
  from plan where c.id = 'default'
  returning coalesce(c.data->>'cohort', '') as cohort
)
update public.online_managed_tasks t
set targets = plan.targets->(t.week_number::text), updated_at = now()
from plan, saved
where t.kind = 'weekly_fitness' and coalesce(t.cohort::text, '') = saved.cohort
  and plan.targets ? t.week_number::text and t.due_at > now()
returning t.week_number, t.targets;
