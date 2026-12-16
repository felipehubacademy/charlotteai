// lib/dayProgress.ts — o dia do aluno em números simples, para a meta do início da trilha e o resumo do dia.
// Meta em atividades (não em XP) no começo: o ritmo escolhido na abertura (Leve 1, Ideal 2, Intenso 3).
import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { localMidnightUTC } from './dateUtils';
import { getRhythm, RHYTHM_OPTIONS } from './welcome';

export interface DayProgress {
  activities: number;   // atividades concluídas hoje (aula, gramática, pronúncia, role-play, conversa)
  xp: number;           // XP de hoje (práticas)
  minutes: number;      // minutos estimados de estudo hoje
  goal: number;         // meta de hoje, em atividades
}

const MIN_PER_ACTIVITY = 4;

// Último resultado conhecido por aluno, compartilhado entre telas: o fim da lição já busca o dia atualizado,
// e a tela inicial, ao voltar, mostra esse número na hora em vez do antigo por um instante.
const memory = new Map<string, { p: DayProgress; day: string }>();

const PAGE = 1000;
/** Lê todas as páginas. Leitura que falha (sem internet, erro do servidor) lança: quem chama fica com o
 *  último valor conhecido em vez de um dia zerado. */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export async function fetchDayProgress(userId: string): Promise<DayProgress> {
  const today = localMidnightUTC().toISOString();
  // As duas leituras em páginas: a resposta do banco para em 1.000 linhas.
  const [hist, prac, rhythm] = await Promise.all([
    readAll<{ module_id: string; unit_id: string; activity_type: string }>((from, to) => supabase
      .from('learn_history_v2').select('module_id, unit_id, activity_type')
      .eq('user_id', userId).eq('completed', true).gte('updated_at', today)
      .order('module_id').order('unit_id').order('activity_type').range(from, to)),
    readAll<{ xp_earned: number | null }>((from, to) => supabase
      .from('charlotte_practices').select('id, xp_earned').eq('user_id', userId).gte('created_at', today)
      .order('id').range(from, to)),
    getRhythm(userId),
  ]);
  const activities = new Set(hist.map(r => `${r.module_id}|${r.unit_id}|${r.activity_type}`)).size;
  const xp = prac.reduce((s, p) => s + (p.xp_earned ?? 0), 0);
  const goal = RHYTHM_OPTIONS.find(o => o.minutes === rhythm)?.lessons ?? 2;
  const p = { activities, xp, minutes: activities * MIN_PER_ACTIVITY, goal };
  memory.set(userId, { p, day: today });
  return p;
}

/** O que já se sabe de hoje (só do mesmo dia: depois da meia-noite, não vale). */
function known(userId: string | undefined): DayProgress | null {
  if (!userId) return null;
  const m = memory.get(userId);
  return m && m.day === localMidnightUTC().toISOString() ? m.p : null;
}

/** Recarrega quando `tick` muda (ex.: a tela voltou ao foco). */
export function useDayProgress(userId: string | undefined, tick: unknown = 0): DayProgress | null {
  const [p, setP] = useState<DayProgress | null>(() => known(userId));
  const load = useCallback(() => {
    if (!userId) return;
    // O que se sabe de hoje, ou nada (virou o dia: o número de ontem não aparece nem por um instante).
    setP(known(userId));
    fetchDayProgress(userId).then(setP).catch(() => {});
  }, [userId]);
  useEffect(() => { load(); }, [load, tick]);
  return p;
}
