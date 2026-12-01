// lib/offlineQueue.ts — modo offline leve (2.0.4, aprovado pelo Felipe em 01/12/2026, opção A).
// Fila no aparelho para o que não chegou ao servidor por falta de internet: resultado da atividade
// (learn_history_v2), XP (charlotte_practices), tentativas (learn_attempts) e revisão de vocabulário
// (user_vocabulary). Envia quando a internet volta, quando o app volta para a frente e ao abrir.
// Regra da sequência (opção A): o servidor conta o dia em que o envio CHEGA; nada de data do aparelho.
// Só entra na fila erro de rede. Erro do servidor (permissão, regra do XP) não adianta repetir: descarta.
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from '@/lib/supabase';
import { cacheGet, cacheSet } from '@/lib/offlineCache';

type Row = Record<string, unknown>;

export type QueuedOp =
  | { kind: 'insert'; table: 'charlotte_practices' | 'learn_attempts'; row: Row }
  | { kind: 'upsert'; table: 'learn_history_v2'; row: Row; onConflict: string }
  | { kind: 'update'; table: 'user_vocabulary'; match: Row; values: Row };

interface Stored { op: QueuedOp; userId: string; at: number }

const KEY = 'offline_outbox';
const MAX_ITEMS = 500;
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;

let items: Stored[] | null = null;
let flushing: Promise<void> | null = null;
let started = false;
const listeners = new Set<(pending: number) => void>();

let loading: Promise<Stored[]> | null = null;

// Trava única para o envio da fila e as gravações diretas de progresso: uma leitura-junta-grava da fila
// não pode se cruzar com um resultado novo gravado online (senão o antigo apagaria o novo).
let lockTail: Promise<unknown> = Promise.resolve();
export function withQueueLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = lockTail.then(fn, fn);
  lockTail = run.catch(() => undefined);
  return run;
}

/** Uma única leitura do arquivo, compartilhada por chamadas simultâneas (senão uma apagaria a outra). */
function load(): Promise<Stored[]> {
  if (items) return Promise.resolve(items);
  if (!loading) {
    loading = cacheGet<Stored[]>(KEY).then(v => {
      if (!items) items = v ?? [];
      return items;
    });
  }
  return loading;
}

// Gravações no arquivo uma de cada vez, sempre com a fila como está NA HORA de gravar: uma gravação
// antiga nunca termina depois de uma nova e apaga um item.
let saveTail: Promise<void> = Promise.resolve();
function save(): Promise<void> {
  saveTail = saveTail.then(async () => {
    await cacheSet(KEY, (items ?? []).slice());
    const n = items?.length ?? 0;
    listeners.forEach(l => { try { l(n); } catch { /* nada */ } });
  }).catch(() => undefined);
  return saveTail;
}

/** Erro de rede (sem internet, tempo esgotado). Erro com código do banco é do servidor, não de rede. */
export function isNetworkError(err: unknown): boolean {
  if (!err) return false;
  const e = err as { message?: string; code?: string; name?: string };
  if (e.code && /^[0-9A-Z]{5}$|^PGRST/.test(e.code)) return false;
  const msg = `${e.name ?? ''} ${e.message ?? String(err)}`;
  return /network request failed|failed to fetch|fetch failed|network|timed? ?out|abort|internet|offline/i.test(msg);
}

async function exec(op: QueuedOp): Promise<{ error: unknown }> {
  try {
    if (op.kind === 'insert') {
      const { error } = await supabase.from(op.table).insert(op.row);
      return { error };
    }
    if (op.kind === 'upsert') {
      // Resultado feito offline pode ter saído de um retrato antigo (outro aparelho avançou no meio).
      // Junta com o que está no servidor: maior nota, concluída nunca volta atrás, tentativas somam.
      let row = op.row;
      const keys = op.onConflict.split(',');
      let sel = supabase.from(op.table).select('score, completed, attempts');
      for (const k of keys) sel = sel.eq(k, row[k] as never);
      const { data: cur, error: readErr } = await sel.maybeSingle();
      if (readErr) return { error: readErr };
      if (cur) {
        const c = cur as { score: number | null; completed: boolean; attempts: number | null };
        row = {
          ...row,
          score: Math.max(Number(c.score ?? 0), Number(row.score ?? 0)),
          completed: !!c.completed || !!row.completed,
          attempts: Math.max(Number(c.attempts ?? 0) + 1, Number(row.attempts ?? 0)),
        };
      }
      const { error } = await supabase.from(op.table).upsert(row, { onConflict: op.onConflict });
      return { error };
    }
    let q = supabase.from(op.table).update(op.values);
    for (const [k, v] of Object.entries(op.match)) q = q.eq(k, v as never);
    const { error } = await q;
    return { error };
  } catch (e) {
    return { error: e };
  }
}

/** Id da operação (UUID v4) sem módulo nativo: o binário 2.0.3 não tem expo-crypto. */
export function opId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Guarda direto na fila (quem já tentou gravar e recebeu erro de rede). */
export async function enqueue(userId: string, op: QueuedOp): Promise<void> {
  const list = await load();
  list.push({ op, userId, at: Date.now() });
  if (list.length > MAX_ITEMS) list.splice(0, list.length - MAX_ITEMS);
  await save();
}

/**
 * Tenta gravar agora; sem internet, guarda na fila. Devolve 'sent', 'queued' ou 'failed'
 * (erro do servidor, não vai para a fila).
 */
export async function sendOrQueue(userId: string, op: QueuedOp): Promise<'sent' | 'queued' | 'failed'> {
  // Prática com id fixo desde a 1ª tentativa: se o servidor gravou e a resposta se perdeu, o reenvio
  // não credita o XP de novo (migration 20261201150000_practices_idempotent_insert).
  if (op.kind === 'insert' && op.table === 'charlotte_practices' && !op.row.id) op = { ...op, row: { ...op.row, id: opId() } };
  // Com fila pendente, o novo vai atrás (mantém a ordem: XP e resultado chegam na sequência certa).
  if ((await load()).some(s => s.userId === userId)) {
    await enqueue(userId, op);
    flushOfflineQueue();
    return 'queued';
  }
  const { error } = await exec(op);
  if (!error) return 'sent';
  if (isNetworkError(error)) { await enqueue(userId, op); return 'queued'; }
  console.warn('[offlineQueue] erro do servidor, não vai para a fila', op.table, (error as { message?: string }).message);
  return 'failed';
}

async function sameUser(id: string): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user?.id === id;
  } catch { return false; }
}

/** Envia a fila em ordem. Para no primeiro erro de rede; erro do servidor descarta o item. */
export function flushOfflineQueue(): Promise<void> {
  if (flushing) return flushing;
  flushing = withQueueLock(async () => {
    try {
      const { data } = await supabase.auth.getSession();
      const me = data.session?.user?.id;
      if (!me) return;
      const list = await load();
      const now = Date.now();
      // Itens velhos demais saem; itens de outra conta ficam até ela entrar de novo.
      for (let i = list.length - 1; i >= 0; i--) if (now - list[i].at > MAX_AGE_MS) list.splice(i, 1);
      let i = 0;
      while (i < list.length) {
        const s = list[i];
        if (s.userId !== me) { i++; continue; }
        // Saiu da conta ou trocou no meio do envio: para e guarda o resto (com outra sessão daria
        // erro de permissão e o item seria descartado).
        if (!(await sameUser(me))) break;
        const { error } = await exec(s.op);
        if (error && isNetworkError(error)) break;
        if (error && !(await sameUser(me))) break;
        if (error) console.warn('[offlineQueue] descartado', s.op.table, (error as { message?: string }).message);
        list.splice(i, 1);
        await save();
      }
      await save();
    } catch { /* tenta de novo no próximo gatilho */ } finally {
      flushing = null;
    }
  });
  return flushing;
}

/** Resultados da trilha ainda na fila (para a trilha não travar de novo ao recarregar do servidor). */
export async function pendingLearnRows(userId: string, level: string): Promise<Record<string, unknown>[]> {
  return (await load())
    .filter(s => s.userId === userId && s.op.kind === 'upsert' && s.op.table === 'learn_history_v2' && s.op.row.level === level)
    .map(s => (s.op as { row: Record<string, unknown> }).row);
}

/** Cartões de vocabulário com revisão ainda na fila (não podem voltar para a revisão offline). */
export async function pendingVocabIds(userId: string): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const s of await load()) {
    if (s.userId === userId && s.op.kind === 'update' && s.op.table === 'user_vocabulary') ids.add(String(s.op.match.id));
  }
  return ids;
}

export async function pendingCount(): Promise<number> {
  return (await load()).length;
}

export function onPendingChange(fn: (pending: number) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Liga os gatilhos de envio (uma vez, na abertura do app). */
export function startOfflineQueue(): void {
  if (started) return;
  started = true;
  flushOfflineQueue();
  NetInfo.addEventListener(state => { if (state.isConnected) flushOfflineQueue(); });
  AppState.addEventListener('change', s => { if (s === 'active') flushOfflineQueue(); });
}
