-- Um token de push por aparelho (16/12/2026).
-- O mesmo celular pode ter mais de uma instalação do app (loja, TestFlight, versão de desenvolvimento).
-- Cada instalação tem o seu token, e o envio manda cópia do push para todos os aparelhos da conta
-- (push_extra_devices): com duas instalações no mesmo celular, a pessoa via o mesmo push duas vezes.
-- Agora o app manda, junto com o token, uma identificação do aparelho (push_device_id): no iPhone é a
-- mesma para todos os apps da mesma empresa (identifierForVendor), então loja e versão de testes caem
-- no mesmo aparelho. O banco guarda um token só por aparelho de cada conta: o da instalação aberta por
-- último. A identificação fica na conta só durante a gravação do token (o gatilho apaga em seguida).
-- O app também passa a mandar o sistema (app_platform) junto com o token; antes o cadastro
-- herdava o sistema que a conta tinha no momento e podia sair errado.
--
-- Ordem: esta migration vai ao banco ANTES da atualização do app (o app grava as colunas novas).
-- App antigo continua funcionando como hoje (sem a identificação, nada é apagado).

alter table charlotte.users add column if not exists push_device_id text;
alter table charlotte.push_devices add column if not exists device_id text;
create index if not exists push_devices_user_device_idx on charlotte.push_devices (user_id, device_id) where device_id is not null;

-- View recriada a partir da definição em produção (conferida em 16/12/2026), com a coluna nova no fim.
create or replace view public.charlotte_users with (security_invoker = true) as SELECT users.id,
    users.email,
    users.name,
    users.charlotte_level,
    users.placement_test_done,
    users.first_welcome_done,
    users.is_institutional,
    users.is_active,
    users.subscription_status,
    users.trial_ends_at,
    users.must_change_password,
    users.expo_push_token,
    users.created_at,
    users.updated_at,
    users.live_voice_seconds_used,
    users.live_voice_reset_date,
    users.avatar_url,
    users.timezone,
    users.subscription_product,
    users.subscription_expires_at,
    users.last_practice_at,
    users.beta_features,
    users.is_admin,
    users.last_seen_at,
    users.trial_warning_sent_at,
    users.app_version,
    users.runtime_version,
    users.ota_update_id,
    users.app_platform,
    users.marketing_opt_out,
    users.email_bounced,
    users.live_voice_bonus_seconds,
    users.app_language,
    users.searchable,
    users.username,
    users.active_character,
    users.hide_from_ranking,
    users.reminder_hour,
    users.family_picked_at,
    users.trial_welcome_sent_at,
    users.signup_welcome_sent_at,
    users.streak_celebrated_on,
    users.start_from_zero,
    users.onboarding_level_answer,
    users.prenovice_group,
    users.push_device_id
   FROM charlotte.users;

-- Gatilho de 25/11 (20261125120000_push_devices.sql) com a identificação do aparelho.
create or replace function charlotte.push_token_takeover() returns trigger language plpgsql security definer set search_path = charlotte, public as $$
declare
  v_token text; v_language text; v_platform text;
begin
  if new.expo_push_token like 'ExponentPushToken[%' then
    -- O token passou para esta conta: sai das outras.
    if new.expo_push_token is distinct from old.expo_push_token then
      update charlotte.users set expo_push_token = null where expo_push_token = new.expo_push_token and id <> new.id;
    end if;
    -- O app grava o token junto com o idioma, o sistema e a identificação do aparelho, na mesma atualização.
    insert into charlotte.push_devices (token, user_id, platform, language, device_id, last_seen_at)
    values (new.expo_push_token, new.id, new.app_platform, new.app_language, new.push_device_id, now())
    on conflict (token) do update set user_id = excluded.user_id, platform = coalesce(excluded.platform, charlotte.push_devices.platform),
      language = coalesce(excluded.language, charlotte.push_devices.language),
      device_id = coalesce(excluded.device_id, charlotte.push_devices.device_id), last_seen_at = now();
    -- Outras instalações do mesmo aparelho nesta conta saem: o aparelho fica com o token aberto por último.
    -- Só da mesma conta: outra conta no mesmo celular segue com o seu token.
    if new.push_device_id is not null then
      delete from charlotte.push_devices
      where user_id = new.id and device_id = new.push_device_id and token <> new.expo_push_token;
      -- A identificação vale só para esta gravação: sai da conta logo depois. Assim um app antigo (que não
      -- manda identificação) em outro celular nunca herda a deste. Atualizar só esta coluna não roda o gatilho.
      update charlotte.users set push_device_id = null where id = new.id and push_device_id is not null;
    end if;
  elsif old.expo_push_token is not null and new.expo_push_token is null then
    -- Token apagado (aparelho morto ou levado por outra conta): sai da lista desta conta.
    delete from charlotte.push_devices where token = old.expo_push_token and user_id = new.id;
    -- Se a conta tem outro aparelho ativo, ele vira o principal (senão a conta sairia de todos os envios
    -- até abrir o app de novo). Esta atualização roda o gatilho outra vez, pelo ramo de cima.
    select d.token, d.language, d.platform into v_token, v_language, v_platform
    from charlotte.push_devices d
    where d.user_id = new.id and d.last_seen_at > now() - interval '60 days'
    order by d.last_seen_at desc limit 1;
    if v_token is not null then
      update charlotte.users set expo_push_token = v_token,
        app_language = coalesce(v_language, app_language), app_platform = coalesce(v_platform, app_platform)
      where id = new.id and expo_push_token is null;
    end if;
  end if;
  return new;
end $$;
revoke execute on function charlotte.push_token_takeover() from public, anon, authenticated;

-- Cópias: além dos 14 dias (20261216120000), nunca para outra instalação do mesmo aparelho do principal.
create or replace function public.push_extra_devices(p_tokens text[])
returns table (primary_token text, token text)
language sql stable security definer set search_path = charlotte, public, pg_temp as $fn$
  select p.token, d.token
  from charlotte.push_devices p
  join charlotte.push_devices d on d.user_id = p.user_id and d.token <> p.token
  where p.token = any(p_tokens)
    and d.last_seen_at > now() - interval '14 days'
    and d.language is not distinct from p.language
    and (p.device_id is null or d.device_id is null or d.device_id <> p.device_id)
$fn$;
revoke execute on function public.push_extra_devices(text[]) from public, anon, authenticated;
grant execute on function public.push_extra_devices(text[]) to service_role;
