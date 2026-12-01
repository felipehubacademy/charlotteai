/**
 * useLearnProgressV2 — Curriculum v2 progress hook
 *
 * One row per (user × level × module × unit × activity) in `learn_history_v2`.
 * Upserts on retry: `score` reflects the LATEST attempt; `completed` latches
 * to true once threshold is met (never reverts).
 *
 * Thresholds (see memory: curriculum_v2_progress_schema.md):
 *   Grammar  ≥ 70%
 *   Speaking ≥ 60%
 *   Role-play / Chat = 100% (all sub-objectives)
 *
 * Lock cascade: within a unit, activities unlock left→right by completion.
 * Between units: N02 unlocks only when all 4 of N01 are completed.
 */
import { useEffect, useState, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useAchievementsContext } from '@/components/achievements/AchievementsProvider';
import { soundEngine } from '@/lib/soundEngine';
import { getModule } from '@/lib/curriculum-v2/loader';
import { noteTopicCompleted } from '@/lib/storeReview';
import { cacheGet, cacheSet } from '@/lib/offlineCache';
import { enqueue, isNetworkError, pendingLearnRows, withQueueLock } from '@/lib/offlineQueue';
import { preNoviceActivities } from '@/lib/prenovice';

// 'aula' = aula em motion interativa, que conta como atividade só no Pré-Novice.
export type V2Activity = 'grammar' | 'speaking' | 'roleplay' | 'chat' | 'aula';
export type V2Level    = 'Novice' | 'Inter' | 'Advanced' | 'Igorfina' | 'PreNovice';

interface V2Row {
  module_id:     string;
  unit_id:       string;
  activity_type: V2Activity;
  score:         number | null;
  completed:     boolean;
  attempts:      number;
}

// COMPLETION-BASED gating pra roleplay e chat (decisao 2026-06-10):
// Aluno trava na trilha quando LLM judge falha ocasional — frustrante e
// gera ticket. Mudamos pra: terminou a sessao com engajamento minimo
// (>= 1 mensagem) -> unlock proxima activity. Score continua salvo pra
// telemetria e XP escalonado, mas NAO bloqueia progressao.
// Grammar e Speaking continuam com threshold (objetivos determinsiticos).
const THRESHOLD: Record<V2Activity, number> = {
  grammar:  70,
  speaking: 60,
  roleplay: 0,
  chat:     0,
  aula:     0,
};

const ACTIVITY_ORDER: V2Activity[] = ['grammar', 'speaking', 'roleplay', 'chat'];
// Primeiros passos (Pré-Novice): a unidade tem 2 ou 3 atividades (aula, Palavras e, no bloco 2, L&S).
export function unitActivities(level: V2Level, unitId?: string): V2Activity[] {
  if (level === 'PreNovice') return unitId ? preNoviceActivities(unitId) : ['aula', 'grammar'];
  return ACTIVITY_ORDER;
}

export function meetsThreshold(activity: V2Activity, score: number): boolean {
  return score >= THRESHOLD[activity];
}

export type CascadeMode = 'linear' | 'unlocked';

const progressCacheKey = (userId: string, level: string) => `learn_v2_${userId}_${level}`;

// Último progresso conhecido, em memória e compartilhado por todas as telas que usam o hook. Uma tela que
// remonta (ex.: o widget abre o app de novo) começa com os números certos em vez de 0 por um instante.
const memory = new Map<string, V2Row[]>();

/** Junta os resultados ainda na fila do modo offline: maior nota, concluída não volta atrás. */
function mergePending(base: V2Row[], pending: Record<string, unknown>[]): V2Row[] {
  const out = base.slice();
  for (const p of pending) {
    const i = out.findIndex(r => r.module_id === p.module_id && r.unit_id === p.unit_id && r.activity_type === p.activity_type);
    const cur = i >= 0 ? out[i] : null;
    const row: V2Row = {
      module_id: String(p.module_id), unit_id: String(p.unit_id), activity_type: p.activity_type as V2Activity,
      score: Math.max(Number(cur?.score ?? 0), Number(p.score ?? 0)),
      completed: !!cur?.completed || !!p.completed,
      attempts: Math.max(Number(cur?.attempts ?? 0), Number(p.attempts ?? 0)),
    };
    if (i >= 0) out[i] = row; else out.push(row);
  }
  return out;
}

export function useLearnProgressV2(
  userId: string | undefined,
  level: V2Level,
  cascadeMode: CascadeMode = 'linear',
) {
  const memKey = userId ? progressCacheKey(userId, level) : '';
  const [rows,    setRowsState] = useState<V2Row[]>(() => (memKey && memory.get(memKey)) || []);
  // loading = ainda não há nenhum progresso conhecido (nem em memória): as telas mostram carregando, não 0.
  const [loading, setLoading] = useState(() => !(memKey && memory.has(memKey)));
  const setRows = useCallback((next: V2Row[] | ((prev: V2Row[]) => V2Row[])) => {
    setRowsState(prev => {
      const value = typeof next === 'function' ? (next as (p: V2Row[]) => V2Row[])(prev) : next;
      if (memKey) memory.set(memKey, value);
      return value;
    });
  }, [memKey]);
  // Trocou de aluno ou de nível: mostra o que já se sabe desse par (ou carregando), nunca o do anterior.
  const lastKey = useRef(memKey);
  useEffect(() => {
    if (lastKey.current === memKey) return;
    lastKey.current = memKey;
    const known = memKey ? memory.get(memKey) : undefined;
    setRowsState(known ?? []);
    setLoading(!!memKey && !known);
  }, [memKey]);
  const { checkForNewAchievements } = useAchievementsContext();

  const refetch = useCallback(async () => {
    if (!userId) { setRows([]); setLoading(false); return; }
    // Abertura a frio: o que está guardado no aparelho aparece já, enquanto o servidor responde.
    const key = progressCacheKey(userId, level);
    if (!memory.has(key)) {
      const saved = await cacheGet<V2Row[]>(key);
      const known = memory.get(key); // outra tela pode ter preenchido enquanto lia o arquivo
      if (known) {
        setRowsState(known);
        setLoading(false);
      } else if (saved) {
        setRows(mergePending(saved, await pendingLearnRows(userId, level)));
        setLoading(false);
      }
    } else {
      // Esta tela ainda pode estar no estado inicial (montou antes de outra preencher a memória).
      setRowsState(memory.get(key) as V2Row[]);
      setLoading(false);
    }
    const { data, error } = await supabase
      .from('learn_history_v2')
      .select('module_id, unit_id, activity_type, score, completed, attempts')
      .eq('user_id', userId)
      .eq('level',   level);
    let base: V2Row[] | null = null;
    if (!error && data) base = data as V2Row[];
    else base = await cacheGet<V2Row[]>(progressCacheKey(userId, level)); // modo offline: trilha abre sem internet
    if (base) {
      const merged = mergePending(base, await pendingLearnRows(userId, level));
      setRows(merged);
      if (!error && data) cacheSet(progressCacheKey(userId, level), merged);
    }
    setLoading(false);
  }, [userId, level, setRows]);

  useEffect(() => { refetch(); }, [refetch]);

  const get = useCallback((moduleId: string, unitId: string, activity: V2Activity): V2Row | null => {
    return rows.find(r =>
      r.module_id === moduleId && r.unit_id === unitId && r.activity_type === activity
    ) ?? null;
  }, [rows]);

  const isActivityComplete = useCallback((moduleId: string, unitId: string, activity: V2Activity): boolean => {
    return !!get(moduleId, unitId, activity)?.completed;
  }, [get]);

  const isUnitComplete = useCallback((moduleId: string, unitId: string): boolean => {
    return unitActivities(level, unitId).every(a => isActivityComplete(moduleId, unitId, a));
  }, [isActivityComplete, level]);

  /**
   * Activity unlock rule within a unit: each activity destrava só depois que
   * a anterior na ordem (grammar → speaking → roleplay → chat) for completed.
   * Unit unlock: a unit só destrava quando a anterior (mesma module) tá 100%
   * ou quando é a primeira unit do módulo + módulo destrancado.
   *
   * `prevUnitId` = id da unit imediatamente anterior dentro do mesmo módulo
   * (undefined se for a primeira unit).
   */
  const isActivityUnlocked = useCallback((
    moduleId: string, unitId: string, activity: V2Activity,
    prevUnitId?: string,
    prevModuleId?: string,   // novo: pra cascade cross-module (M02 N01 depende de M01 N05)
  ): boolean => {
    // Placement-skip: nivel inteiro liberado sem cascade.
    if (cascadeMode === 'unlocked') return true;
    // Unit gate: anterior precisa estar 100% (se houver)
    if (prevUnitId) {
      const gateModuleId = prevModuleId ?? moduleId;
      if (!isUnitComplete(gateModuleId, prevUnitId)) return false;
    }
    // Activity gate: anteriores da própria unit precisam estar completas
    const order = unitActivities(level, unitId);
    const idx = order.indexOf(activity);
    for (let i = 0; i < idx; i++) {
      if (!isActivityComplete(moduleId, unitId, order[i])) return false;
    }
    return true;
  }, [isActivityComplete, isUnitComplete, cascadeMode, level]);

  /**
   * Save attempt. Upserts the row, increments attempts, updates score (latest),
   * latches `completed` to true if the new score crosses the threshold.
   * Returns the resulting row (so caller can show "now unlocked" feedback).
   */
  const saveAttempt = useCallback(async (
    moduleId: string, unitId: string, activity: V2Activity, score: number,
    /** 1ª atividade da trilha: conclui com qualquer nota (a nota aparece só como incentivo). */
    forcePass = false,
  ): Promise<V2Row | null> => {
    if (!userId) return null;

    const existing      = get(moduleId, unitId, activity);
    const previousScore = existing?.score ?? 0;
    // Sempre guardar a MAIOR nota. Retry com score menor não sobrescreve.
    const bestScore     = Math.max(previousScore, score);
    const newCompleted  = (existing?.completed ?? false) || forcePass || meetsThreshold(activity, bestScore);
    const newAttempts   = (existing?.attempts ?? 0) + 1;

    const payload = {
      user_id:       userId,
      level,
      module_id:     moduleId,
      unit_id:       unitId,
      activity_type: activity,
      score:         bestScore,
      completed:     newCompleted,
      attempts:      newAttempts,
      updated_at:    new Date().toISOString(),
    };

    const onConflict = 'user_id,level,module_id,unit_id,activity_type';
    let next: V2Row;
    try {
      // Na mesma trava do envio da fila do modo offline: os dois nunca se cruzam.
      const { data, error } = await withQueueLock(async () => supabase
        .from('learn_history_v2')
        .upsert(payload, { onConflict })
        .select('module_id, unit_id, activity_type, score, completed, attempts')
        .single());
      if (error && !isNetworkError(error)) return null;
      if (error || !data) throw error ?? new Error('network');
      next = data as V2Row;
    } catch (e) {
      // Sem internet (modo offline, 2.0.4): guarda na fila e segue com o resultado local.
      if (!isNetworkError(e)) return null;
      await enqueue(userId, { kind: 'upsert', table: 'learn_history_v2', row: payload, onConflict });
      next = {
        module_id: moduleId, unit_id: unitId, activity_type: activity,
        score: bestScore, completed: newCompleted, attempts: newAttempts,
      };
    }

    // Tópico = a unidade inteira (as 4 atividades). O "Topic done!" toca quando ESTA atividade
    // fecha a unidade (normalmente o Guided Chat), e "Module complete!" quando fecha o módulo.
    if (next.completed && !existing?.completed) {
      const done = (m: string, u: string, a: V2Activity) =>
        (m === moduleId && u === unitId && a === activity) || rows.some(r => r.module_id === m && r.unit_id === u && r.activity_type === a && r.completed);
      const unitDone = (m: string, u: string) => unitActivities(level, u).every(a => done(m, u, a));
      if (unitDone(moduleId, unitId)) {
        const mod = getModule(level as any, moduleId);
        const moduleDone = !!mod && mod.units.every(u => unitDone(moduleId, u.id));
        setTimeout(() => { soundEngine.play(moduleDone ? 'module_complete' : 'topic_complete').catch(() => {}); }, 400);
        noteTopicCompleted(); // bom momento para pedir avaliação na loja (lib/storeReview)
      }
    }

    // Update local cache so trail re-renders without waiting for refetch
    setRows(prev => {
      const i = prev.findIndex(r =>
        r.module_id === moduleId && r.unit_id === unitId && r.activity_type === activity
      );
      const updated = i >= 0 ? prev.map((r, j) => (j === i ? next : r)) : [...prev, next];
      cacheSet(progressCacheKey(userId, level), updated);
      return updated;
    });

    // Conquistas da trilha (ex.: primeira lição, módulo concluído): confere depois de salvar.
    checkForNewAchievements(1500);
    return next;
  }, [userId, level, get, rows, checkForNewAchievements, setRows]);

  return {
    loading,
    rows,
    refetch,
    get,
    isActivityComplete,
    isUnitComplete,
    isActivityUnlocked,
    saveAttempt,
  };
}
