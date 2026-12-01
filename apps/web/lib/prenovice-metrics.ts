// lib/prenovice-metrics.ts — medição dos Primeiros passos (Pré-Novice) contra o grupo de controle.
// Proposta v3, seção 6 (docs/pre-novice-proposta.md). Quem responde "Nada" no onboarding cai em um de dois
// grupos (charlotte_users.prenovice_group): 'prenovice' (85%, começa pelo PN01) ou 'control' (15%, vai
// para o N01 como antes). "Outros do zero" = quem começa pelos Primeiros passos por outro caminho
// ("Não sei dizer" com poucos acertos, teste de nível ou "Começar do zero").
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { readAll, readIn } from '@/lib/db-batch';

const DAY = 86400000;
const PN_UNITS = ['PN01', 'PN02', 'PN03', 'PN04', 'PN05', 'PN06', 'PN07', 'PN08', 'PN09', 'PN10'];

type GroupId = 'prenovice' | 'control' | 'other_zero';
interface UserRow {
  id: string; created_at: string; onboarding_level_answer: string | null; prenovice_group: string | null;
  start_from_zero: boolean | null; subscription_status: string | null; subscription_expires_at: string | null;
}
interface AttemptRow {
  user_id: string; created_at: string; level: string; module_id: string | null; unit_id: string | null;
  activity_type: string; step_idx: number | null; event: string | null; passed: boolean | null; source: string | null;
}

export interface GroupStats {
  group: GroupId;
  users: number;
  /** % com prática no dia 1, 3 e 7 depois do cadastro (só contas com idade suficiente). */
  retention: { d1: number | null; d3: number | null; d7: number | null; base: { d1: number; d3: number; d7: number } };
  /** % com plano ativo hoje (teste da loja ou assinatura). */
  withPlan: number | null;
  /** Erro na 1ª tentativa no N01 (Gramática), para comparar quem fez os Primeiros passos com o controle. */
  n01FirstTryError: number | null;
  n01Answers: number;
}

export interface PrenoviceReport {
  days: number;
  answers: Record<string, number>;
  groups: GroupStats[];
  /** Por unidade: quantos concluíram a aula e Palavras (grupo Primeiros passos + outros do zero). */
  units: { unit: string; aula: number; palavras: number; ls: number }[];
  /** Erro na 1ª tentativa por passo de Palavras (os 15 passos com mais erro). */
  hardestSteps: { unit: string; step: number; answers: number; firstTryError: number }[];
  /** Acerto de primeira nos passos de revisão do PN03 (dia 3) e do PN05 (dia 5). */
  review: { unit: string; answers: number; accuracy: number | null }[];
  /** Falas: tentativas reprovadas pelo microfone que o aluno acertou depois (no mesmo passo). */
  speech: { attempts: number; fails: number; failsLaterPassed: number };
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null);

export async function prenoviceReport(days: number): Promise<PrenoviceReport> {
  const supabase = getSupabaseAdmin();
  const since = new Date(Date.now() - days * DAY).toISOString();
  const users = await readAll<UserRow>('primeiros passos: contas', () => supabase
    .from('charlotte_users')
    .select('id, created_at, onboarding_level_answer, prenovice_group, start_from_zero, subscription_status, subscription_expires_at')
    .gte('created_at', since)
    // Quem respondeu a pergunta do onboarding, ou começa do zero por outro caminho (teste de nível, convite).
    .or('onboarding_level_answer.not.is.null,start_from_zero.eq.true')
    .order('id'));

  const answers: Record<string, number> = {};
  for (const u of users) if (u.onboarding_level_answer) answers[u.onboarding_level_answer] = (answers[u.onboarding_level_answer] ?? 0) + 1;

  const groupOf = (u: UserRow): GroupId | null =>
    u.prenovice_group === 'prenovice' ? 'prenovice'
      : u.prenovice_group === 'control' ? 'control'
        : u.start_from_zero ? 'other_zero' : null;
  const inStudy = users.filter(u => groupOf(u));
  const ids = inStudy.map(u => String(u.id));

  const [practices, attempts, history] = ids.length ? await Promise.all([
    readIn<{ user_id: string; created_at: string }>('primeiros passos: práticas', ids, c => supabase
      .from('charlotte_practices').select('id, user_id, created_at').in('user_id', c).order('id')),
    readIn<AttemptRow>('primeiros passos: tentativas', ids, c => supabase
      .from('learn_attempts').select('id, user_id, created_at, level, module_id, unit_id, activity_type, step_idx, event, passed, source')
      .in('user_id', c).in('level', ['PreNovice', 'Novice']).order('id')),
    readIn<{ user_id: string; unit_id: string; activity_type: string; completed: boolean }>('primeiros passos: trilha', ids, c => supabase
      .from('learn_history_v2').select('id, user_id, unit_id, activity_type, completed')
      .in('user_id', c).eq('level', 'PreNovice').eq('completed', true).order('id')),
  ]) : [[], [], []];

  // Dias com prática, por aluno (dia contado a partir do cadastro).
  const created = new Map(inStudy.map(u => [String(u.id), Date.parse(u.created_at)]));
  const activeDays = new Map<string, Set<number>>();
  for (const p of practices) {
    const c = created.get(String(p.user_id));
    if (c === undefined) continue;
    const d = Math.floor((Date.parse(p.created_at) - c) / DAY);
    if (!activeDays.has(String(p.user_id))) activeDays.set(String(p.user_id), new Set());
    activeDays.get(String(p.user_id))!.add(d);
  }

  // 1ª tentativa de cada aluno em cada passo (as tentativas vêm em ordem de id = ordem de gravação).
  const firstTry = new Map<string, AttemptRow>();
  for (const a of attempts) {
    if ((a.event ?? 'attempt') !== 'attempt' || a.passed === null) continue;
    const k = `${a.user_id}|${a.level}|${a.module_id}|${a.unit_id}|${a.activity_type}|${a.step_idx}`;
    if (!firstTry.has(k)) firstTry.set(k, a);
  }
  const firsts = [...firstTry.values()];

  const now = Date.now();
  const groups: GroupStats[] = (['prenovice', 'control', 'other_zero'] as GroupId[]).map(g => {
    const us = inStudy.filter(u => groupOf(u) === g);
    const ret = (k: number) => {
      const base = us.filter(u => now - Date.parse(u.created_at) >= (k + 1) * DAY);
      return { base: base.length, hit: base.filter(u => activeDays.get(String(u.id))?.has(k)).length };
    };
    const r1 = ret(1), r3 = ret(3), r7 = ret(7);
    const gIds = new Set(us.map(u => String(u.id)));
    const n01 = firsts.filter(a => gIds.has(String(a.user_id)) && a.level === 'Novice' && a.module_id === 'M01' && a.unit_id === 'N01' && a.activity_type === 'grammar');
    return {
      group: g,
      users: us.length,
      retention: { d1: pct(r1.hit, r1.base), d3: pct(r3.hit, r3.base), d7: pct(r7.hit, r7.base), base: { d1: r1.base, d3: r3.base, d7: r7.base } },
      // Com plano = teste da loja ou assinatura com acesso hoje (cancelada conta até a data de vencimento).
      withPlan: pct(us.filter(u => u.subscription_status === 'active' || u.subscription_status === 'trial'
        || (u.subscription_status === 'cancelled' && !!u.subscription_expires_at && Date.parse(u.subscription_expires_at) > now)).length, us.length),
      n01FirstTryError: pct(n01.filter(a => !a.passed).length, n01.length),
      n01Answers: n01.length,
    };
  });

  // Conclusão por unidade (quem faz os Primeiros passos).
  const units = PN_UNITS.map(unit => {
    const rows = history.filter(h => h.unit_id === unit);
    const count = (act: string) => new Set(rows.filter(r => r.activity_type === act).map(r => String(r.user_id))).size;
    return { unit, aula: count('aula'), palavras: count('grammar'), ls: count('speaking') };
  }).filter(u => u.aula + u.palavras + u.ls > 0);

  // Passos de Palavras com mais erro de primeira.
  const stepMap = new Map<string, { unit: string; step: number; answers: number; wrong: number }>();
  for (const a of firsts) {
    if (a.level !== 'PreNovice' || a.activity_type !== 'grammar' || a.step_idx === null || !a.unit_id) continue;
    const k = `${a.unit_id}|${a.step_idx}`;
    const s = stepMap.get(k) ?? { unit: a.unit_id, step: a.step_idx + 1, answers: 0, wrong: 0 };
    s.answers += 1; if (!a.passed) s.wrong += 1;
    stepMap.set(k, s);
  }
  const hardestSteps = [...stepMap.values()]
    .filter(s => s.answers >= 3)
    .map(s => ({ unit: s.unit, step: s.step, answers: s.answers, firstTryError: Math.round((s.wrong / s.answers) * 100) }))
    .sort((a, b) => b.firstTryError - a.firstTryError || b.answers - a.answers)
    .slice(0, 15);

  // Revisão do dia 3 (PN03) e do dia 5 (PN05): passos marcados como revisão (source = 'review').
  const review = ['PN03', 'PN05'].map(unit => {
    const rs = firsts.filter(a => a.level === 'PreNovice' && a.unit_id === unit && a.source === 'review');
    return { unit, answers: rs.length, accuracy: pct(rs.filter(a => a.passed).length, rs.length) };
  });

  // Falas: reprovação do microfone seguida de acerto no mesmo passo.
  const speechRows = attempts.filter(a => a.level === 'PreNovice' && a.activity_type === 'speaking' && (a.event ?? 'attempt') === 'attempt' && a.passed !== null);
  const byStep = new Map<string, AttemptRow[]>();
  for (const a of speechRows) {
    const k = `${a.user_id}|${a.unit_id}|${a.step_idx}`;
    if (!byStep.has(k)) byStep.set(k, []);
    byStep.get(k)!.push(a);
  }
  let fails = 0, failsLaterPassed = 0;
  for (const list of byStep.values()) {
    list.forEach((a, i) => {
      if (a.passed) return;
      fails += 1;
      if (list.slice(i + 1).some(b => b.passed)) failsLaterPassed += 1;
    });
  }

  return {
    days, answers, groups, units, hardestSteps, review,
    speech: { attempts: speechRows.length, fails, failsLaterPassed },
  };
}
