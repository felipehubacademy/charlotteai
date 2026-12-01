-- Campanha "Ano novo, vida nova" (26/12/2026 a 04/01/2027).
-- 1) Tipos de registro dos envios (push e e-mail).
-- 2) campaign_sends: agenda de cada envio. Sai sozinho pelo cron /api/cron/campaigns, mas SÓ depois de aprovado no /admin.
--    O teste para o Felipe sai sozinho 3 h antes do horário.
-- 3) email_events: aberturas e cliques dos e-mails de campanha (sem dado pessoal além do id do aluno).
alter table notifications.notification_logs drop constraint if exists notification_logs_notification_type_check;
alter table notifications.notification_logs add constraint notification_logs_notification_type_check check (notification_type = any (array[
  'streak_reminder','daily_reminder','charlotte_message','xp_milestone','goal_reminder','weekly_challenge','streak_saver',
  'streak_milestone_ahead','level_imminent','micro_checkin','cadence_drop','weekly_recap','charlotte_checkin',
  'trial_ending_72h','trial_ending_24h','sub_expired_1d','streak_broken','reengagement_3d','reengagement_7d',
  'reengagement_14d','reengagement_30d','practice_reminder','achievement','marketing','scheduler_lock',
  'buddy_rivalry','rally_update','rally_reminder','rally_result','web_sub_notice','taste_daily','taste_nudge',
  'taste_ended','taste_offer','rank_up','rank_lost','rank_threat','rank_week_won','legacy_trial_ended',
  'release_update','family_grows','app_update','app_update_ios','app_update_android','winback',
  'release_update_email','family_grows_email','app_update_email','app_update_ios_email','app_update_android_email','winback_email',
  'bf_teaser','bf_offer','bf_sat','bf_sat_night','bf_last','bf_hours','bf_midnight','cm_noon','cm_evening','cm_midnight',
  'bf_teaser_email','bf_offer_email','bf_sat_email','bf_sat_night_email','bf_last_email','bf_hours_email','bf_midnight_email','cm_noon_email','cm_evening_email','cm_midnight_email',
  'ny_teaser','ny_open','ny_remind','ny_lastday','ny_newyear','ny_monday',
  'ny_teaser_email','ny_open_email','ny_remind_email','ny_lastday_email','ny_newyear_email','ny_monday_email'
]::text[]));

create table if not exists public.campaign_sends (
  id            text primary key,                 -- = id da campanha no release-broadcast (ny_teaser, ...)
  label         text not null,
  channels      text[] not null,
  send_at       timestamptz not null,
  test_at       timestamptz not null,
  approved_at   timestamptz,
  approved_by   text,
  test_sent_at  timestamptz,
  test_result   jsonb,
  started_at    timestamptz,
  finished_at   timestamptz,
  bounces_at    timestamptz,
  lock_until    timestamptz,
  status        text not null default 'scheduled' check (status in ('scheduled','sending','sent','expired','cancelled','failed')),
  result        jsonb,
  created_at    timestamptz not null default now()
);
alter table public.campaign_sends enable row level security;

-- Horários de Brasília (UTC-3).
insert into public.campaign_sends (id, label, channels, send_at, test_at) values
  ('ny_teaser',  'Sáb 26/12 19h: teaser "sua meta de 2027"',              array['push','email'], '2026-12-26T22:00:00Z', '2026-12-26T19:00:00Z'),
  ('ny_open',    'Dom 27/12 19h: abertura',                                array['push','email'], '2026-12-27T22:00:00Z', '2026-12-27T19:00:00Z'),
  ('ny_remind',  'Ter 29/12 21h: lembrete (só push)',                      array['push'],         '2026-12-30T00:00:00Z', '2026-12-29T21:00:00Z'),
  ('ny_lastday', 'Qui 31/12 21h: último do ano',                           array['push','email'], '2027-01-01T00:00:00Z', '2026-12-31T21:00:00Z'),
  ('ny_newyear', 'Sex 01/01 11h: ano novo, vida nova',                     array['push','email'], '2027-01-01T14:00:00Z', '2027-01-01T11:00:00Z'),
  ('ny_monday',  'Seg 04/01 19h: primeira segunda do ano, comece hoje',    array['push','email'], '2027-01-04T22:00:00Z', '2027-01-04T19:00:00Z')
on conflict (id) do nothing;

create table if not exists public.email_events (
  id          bigserial primary key,
  user_id     uuid not null,
  campaign    text not null,
  kind        text not null check (kind in ('open','click')),
  created_at  timestamptz not null default now()
);
create index if not exists email_events_campaign_idx on public.email_events (campaign, kind);
alter table public.email_events enable row level security;
