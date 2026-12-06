-- Pushes: fuso do aluno conferido numa tabela fixa em vez de pg_timezone_names.
-- 06/12/2026 12h: a rodada de engajamento parou com "statement timeout" (limite de 8 s da API).
-- pg_timezone_names lê os arquivos de fuso do sistema a cada chamada (0,5 s sozinho, até 3 s com o banco
-- ocupado), e as rodadas de hora em hora chamam várias funções que fazem isso ao mesmo tempo.
-- public.tz_names guarda os nomes uma vez (os fusos da IANA mudam raramente; para atualizar, rode de novo
-- o insert abaixo). Só as funções dos pushes leem a tabela.

create table if not exists public.tz_names (name text primary key);
alter table public.tz_names enable row level security;
revoke all on table public.tz_names from public, anon, authenticated;
insert into public.tz_names (name) select name from pg_timezone_names on conflict do nothing;

create or replace function public.push_engagement_candidates(p_types text[], p_shard int default 0, p_shards int default 1, p_now timestamptz default now())
returns table (
  id uuid, name text, expo_push_token text, charlotte_level text, app_language text, timezone text,
  last_practice_at timestamptz, trial_ends_at timestamptz, subscription_status text, subscription_expires_at timestamptz,
  is_institutional boolean, reminder_hour smallint,
  streak_days int, total_xp int, practiced_today boolean, practices_this_week int, practices_prev_4weeks int,
  usual_hour int, engaged_today boolean
)
language sql stable security definer set search_path = public, pg_temp as $$
  with u as (
    select cu.*, coalesce(tz.name, 'America/Sao_Paulo') as tzn
    from public.charlotte_users cu
    left join public.tz_names tz on tz.name = cu.timezone
    where cu.expo_push_token like 'ExponentPushToken[%'
      and public.push_shard_of(cu.id, p_shards) = p_shard
  ),
  w as (select * from u where extract(hour from p_now at time zone u.tzn) between 9 and 20),
  p as (
    select pr.user_id, pr.created_at, w.tzn
    from public.charlotte_practices pr join w on w.id = pr.user_id
    where pr.created_at >= p_now - interval '28 days'
  ),
  agg as (
    select user_id,
      bool_or(created_at >= date_trunc('day', p_now at time zone 'UTC') at time zone 'UTC') as today,
      count(*) filter (where created_at >= p_now - interval '7 days')::int as wk,
      count(*) filter (where created_at < p_now - interval '7 days')::int as prev,
      count(*)::int as n
    from p group by user_id
  ),
  hr as (
    select distinct on (user_id) user_id, h
    from (select user_id, extract(hour from created_at at time zone tzn)::int as h, count(*) as c from p group by 1, 2) x
    order by user_id, c desc, h asc
  )
  select w.id, w.name, w.expo_push_token, w.charlotte_level, w.app_language, w.timezone,
    w.last_practice_at, w.trial_ends_at, w.subscription_status, w.subscription_expires_at,
    w.is_institutional, w.reminder_hour,
    case when g.last_practice_date >= (p_now at time zone 'UTC')::date - 2 then coalesce(g.streak_days, 0) else 0 end,
    coalesce(g.total_xp, 0),
    coalesce(a.today, false), coalesce(a.wk, 0), coalesce(a.prev, 0),
    case when coalesce(a.n, 0) >= 5 then hr.h end,
    exists (select 1 from public.notification_logs nl
            where nl.user_id = w.id and nl.status = 'sent' and nl.notification_type = any(p_types)
              and nl.created_at >= date_trunc('day', p_now at time zone 'UTC') at time zone 'UTC')
  from w
  left join public.charlotte_progress g on g.user_id = w.id
  left join agg a on a.user_id = w.id
  left join hr on hr.user_id = w.id
$$;

create or replace function public.push_users_at_hour(p_mode text, p_shard int default 0, p_shards int default 1, p_now timestamptz default now())
returns table (
  id uuid, name text, expo_push_token text, charlotte_level text, app_language text, timezone text,
  reminder_hour smallint, streak_days int, total_xp int
)
language sql stable security definer set search_path = public, pg_temp as $$
  with u as (
    select cu.*, coalesce(tz.name, 'America/Sao_Paulo') as tzn
    from public.charlotte_users cu
    left join public.tz_names tz on tz.name = cu.timezone
    where cu.expo_push_token like 'ExponentPushToken[%'
      and public.push_shard_of(cu.id, p_shards) = p_shard
  )
  select u.id, u.name, u.expo_push_token, u.charlotte_level, u.app_language, u.timezone, u.reminder_hour,
    coalesce(g.streak_days, 0), coalesce(g.total_xp, 0)
  from u left join public.charlotte_progress g on g.user_id = u.id
  where case p_mode
    when 'daily' then extract(hour from p_now at time zone u.tzn) = coalesce(u.reminder_hour, 11)
      and g.last_practice_date is distinct from (p_now at time zone u.tzn)::date
    when 'praise' then extract(hour from p_now at time zone u.tzn) = 18
      and g.last_practice_date = (p_now at time zone u.tzn)::date
    else false end
$$;
