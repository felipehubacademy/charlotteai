// lib/vocabOffline.ts — revisão de vocabulário no modo offline leve (2.0.4).
// Com internet, os cartões do dia (até 20, os que já venceram) ficam guardados no aparelho: na abertura
// do app (prefetchVocabDue) e ao abrir a revisão. Sem internet, a revisão usa essa cópia; cada cartão
// revisado sai da cópia e a nota vai para a fila (lib/offlineQueue).
import { supabase } from '@/lib/supabase';
import { cacheGet, cacheSet } from '@/lib/offlineCache';
import { isNetworkError } from '@/lib/offlineQueue';

export const VOCAB_REVIEW_SELECT =
  'id, term, definition, example, example_translation, phonetic, category, ease_factor, interval_days, repetitions';

const key = (userId: string) => `vocab_due_${userId}`;

export async function fetchDueCards<T extends { id: string }>(userId: string, limit = 20): Promise<{ cards: T[]; offline: boolean }> {
  try {
    const { data, error } = await supabase
      .from('user_vocabulary')
      .select(VOCAB_REVIEW_SELECT)
      .eq('user_id', userId)
      .lte('next_review_at', new Date().toISOString())
      .order('next_review_at', { ascending: true })
      .limit(limit);
    if (error) throw error;
    const cards = (data ?? []) as unknown as T[];
    cacheSet(key(userId), cards);
    return { cards, offline: false };
  } catch (e) {
    if (!isNetworkError(e)) return { cards: [], offline: false };
    return { cards: (await cacheGet<T[]>(key(userId))) ?? [], offline: true };
  }
}

/** Tira o cartão revisado da cópia do aparelho (não volta na mesma revisão offline). */
export async function dropCachedCard(userId: string, cardId: string): Promise<void> {
  const list = await cacheGet<{ id: string }[]>(key(userId));
  if (list) await cacheSet(key(userId), list.filter(c => c.id !== cardId));
}

/** Guarda os cartões do dia na abertura do app, para revisar mesmo se a internet cair depois. */
export function prefetchVocabDue(userId: string): void {
  fetchDueCards(userId).catch(() => {});
}

/** Quantos cartões do dia estão guardados no aparelho (entrada da revisão quando a contagem online falha). */
export async function cachedDueCount(userId: string): Promise<number> {
  return ((await cacheGet<{ id: string }[]>(key(userId))) ?? []).length;
}
