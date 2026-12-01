// lib/headerStats.ts — últimos sequência e XP conhecidos das pílulas do topo (tela inicial, Practice, Live Voice).
// Regra do Felipe: nunca mostrar um valor que muda logo depois. As telas começam com o último valor
// conhecido (memória, depois o arquivo do aparelho) e, sem internet, mantêm esse valor em vez de 0.
import { cacheGet, cacheSet } from '@/lib/offlineCache';

export interface HeaderStats { streak: number; totalXP: number }

const memory = new Map<string, HeaderStats>();
const key = (userId: string) => `header_stats_${userId}`;

/** Valor em memória (síncrono), para o estado inicial das telas. null = ainda não conhecido. */
export function lastHeaderStats(userId: string | null | undefined): HeaderStats | null {
  return userId ? memory.get(userId) ?? null : null;
}

/** Valor guardado no aparelho (abertura a frio ou sem internet). */
export async function loadHeaderStats(userId: string): Promise<HeaderStats | null> {
  const m = memory.get(userId);
  if (m) return m;
  const saved = await cacheGet<HeaderStats>(key(userId));
  if (saved) memory.set(userId, saved);
  return saved;
}

/** Guarda o valor lido do servidor. */
export function saveHeaderStats(userId: string, patch: Partial<HeaderStats>): void {
  const next = { streak: 0, totalXP: 0, ...memory.get(userId), ...patch };
  memory.set(userId, next);
  cacheSet(key(userId), next);
}
