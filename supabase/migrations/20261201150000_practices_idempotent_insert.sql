-- Modo offline leve (app 2.0.4): a fila do aparelho reenvia práticas que não tiveram resposta.
-- Se o servidor gravou mas a resposta se perdeu, o reenvio creditaria o XP de novo.
-- Agora o app manda o id da prática; repetir o mesmo id não grava nada (ON CONFLICT DO NOTHING),
-- então rn_on_practice_insert (AFTER INSERT) não roda de novo. Sem id, tudo segue como antes.
create or replace function public.compat_charlotte_practices_ins()
returns trigger
language plpgsql
as $function$
begin
  insert into charlotte.practices (id, user_id, practice_type, xp_earned)
  values (coalesce(new.id, gen_random_uuid()), new.user_id, new.practice_type, coalesce(new.xp_earned, 0))
  on conflict (id) do nothing;
  return new;
end;
$function$;
