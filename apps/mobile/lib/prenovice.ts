// lib/prenovice.ts — Primeiros passos (Pré-Novice): regras que valem para a trilha, a sessão, a aula e a
// degustação. Proposta v3 em docs/pre-novice-proposta.md.
//
// - Bloco 1 (PN01 a PN05): aula em motion + Palavras (que termina com 1 fala curta). São os 5 dias da degustação
//   de quem começa do zero, e o N01 do Novice abre quando o bloco 1 termina.
// - Bloco 2 (PN06 a PN10): aula + Palavras + Listening & Speaking. Recomendado, não trava o Novice.
// - Unidade sem aula publicada ainda: conta só as outras atividades.
import { getModule } from '@/lib/curriculum-v2/loader';
import { aulaForPreNovice } from '@/lib/aulas';

export type PreNoviceActivity = 'aula' | 'grammar' | 'speaking';

export const PRE_NOVICE_MODULE = 'M01';
export const PRE_NOVICE_BLOCK1 = ['PN01', 'PN02', 'PN03', 'PN04', 'PN05'];

export function isBlock1(unitId: string): boolean {
  return PRE_NOVICE_BLOCK1.includes(unitId);
}

/** Atividades da unidade, na ordem em que liberam. */
export function preNoviceActivities(unitId: string): PreNoviceActivity[] {
  const acts: PreNoviceActivity[] = [];
  if (aulaForPreNovice(unitId)) acts.push('aula');
  acts.push('grammar');
  if (!isBlock1(unitId)) acts.push('speaking');
  return acts;
}

/** Unidades dos Primeiros passos, na ordem da trilha. */
export function preNoviceUnits(): { id: string; title: string }[] {
  const mod = getModule('PreNovice' as any, PRE_NOVICE_MODULE);
  return mod ? mod.units.map(u => ({ id: u.id, title: u.title })) : [];
}
