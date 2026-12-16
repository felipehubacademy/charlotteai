-- Cópia do push só para aparelho usado nos últimos 14 dias (16/12/2026).
-- Antes eram 60 dias. Um cadastro parado continuava recebendo cópia de todos os pushes; quando ele é uma
-- segunda instalação do app no mesmo celular (versão de testes, por exemplo), o aluno via o mesmo push
-- duas vezes. Com 14 dias, um aparelho que a pessoa usa de verdade continua recebendo, e um cadastro
-- esquecido para de receber sozinho. Volta a receber se o app for aberto nele de novo.
-- A promoção do aparelho principal (gatilho push_token_takeover) segue com 60 dias: ali a falta de
-- aparelho tiraria a conta de todos os envios.
create or replace function public.push_extra_devices(p_tokens text[])
returns table (primary_token text, token text)
language sql stable security definer set search_path = charlotte, public, pg_temp as $$
  select p.token, d.token
  from charlotte.push_devices p
  join charlotte.push_devices d on d.user_id = p.user_id and d.token <> p.token
  where p.token = any(p_tokens)
    and d.last_seen_at > now() - interval '14 days'
    and d.language is not distinct from p.language
$$;
revoke execute on function public.push_extra_devices(text[]) from public, anon, authenticated;
grant execute on function public.push_extra_devices(text[]) to service_role;
