// components/trail/TrailBanner.tsx
// Card-resumo do módulo: level icon + nome + N módulos · M tópicos + % + barra
// + "X de Y concluídos". Usado no hero da Home (fixo) e na tela das trilhas extras (track).
// TrailContent pode ocultar via showBanner={false} pra não duplicar.

import { systemIsPt } from '@/lib/systemLang';
import React, { useCallback } from 'react';
import { View, Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { BookOpen } from 'phosphor-react-native';
import { AppText } from '@/components/ui/Text';
import { QueizyWave } from '@/components/ui/QueizyWave';
import type { TrailLevel } from '@/data/trailTypes';
import { useLearnProgressV2 } from '@/hooks/useLearnProgressV2';
import { LevelDropdown } from './LevelDropdown';
import type { Level } from '@/lib/curriculum-v2/types';
import { listModules, listModuleSummaries } from '@/lib/curriculum-v2/loader';
import { LEVEL_ACCENT } from '@/lib/levelColors';

function a(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

const C = {
  card:      '#FFFFFF',
  navy:      '#16131F',
  navyLight: '#8A8494',
  ghost:     'rgba(22,19,31,0.06)',
  border:    'rgba(22,19,31,0.10)',
};

const shadow = Platform.select({
  ios:     { shadowColor: 'rgba(22,19,31,0.10)', shadowOpacity: 1, shadowRadius: 10, shadowOffset: { width: 0, height: 2 } },
  android: {},
});

const LEVEL_LABELS: Record<TrailLevel, string> = {
  Novice:   'Novice',
  Inter:    'Intermediate',
  Advanced: 'Advanced',
  Igorfina: 'Manual do F#did@',
};

const LEVEL_COLOR = LEVEL_ACCENT;

interface TrailBannerProps {
  userId: string | undefined;
  level:  TrailLevel;
  /** Sem padding/margin externos (default false). Use quando o banner já vive
   *  dentro de outro card (hero da Home). */
  flush?: boolean;
  /** Nivel "max" liberado pelo perfil — controla cadeado no dropdown.
   *  Default = level (sem dropdown lock). */
  currentLevel?: TrailLevel;
  /** Callback ao trocar de nivel via dropdown. Se ausente, dropdown nao aparece. */
  onLevelChange?: (level: TrailLevel) => void;
  /** Etapa "Primeiros passos" (quem começa do zero, antes do PN05): o cartão mostra só ela. */
  preStage?: { done: number; total: number } | null;
}

export function TrailBanner({ userId, level, flush = false, currentLevel, onLevelChange, preStage }: TrailBannerProps) {
  const isPortuguese = systemIsPt; // chrome: idioma do aparelho
  const accent       = LEVEL_COLOR[level];
  const modules      = listModuleSummaries(level as Level);
  const v2Progress   = useLearnProgressV2(userId, level as Level);

  useFocusEffect(useCallback(() => {
    v2Progress.refetch();
  }, [v2Progress.refetch])); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Contagem ──
  // Hierarquia: Nivel > Modulos (22) > Topicos (110 = 22*5) > Exercicios (440 = 110*4)
  // Progresso por TOPICOS completos (= unidade com todas 4 atividades done): sensação de progresso a cada tópico fechado.
  const allUnits    = listModules(level as Level).flatMap(m => m.units.map(u => ({ moduleId: m.id, unitId: u.id })));
  const total       = preStage ? preStage.total : allUnits.length;
  const completed   = preStage ? preStage.done : allUnits.filter(u => v2Progress.isUnitComplete(u.moduleId, u.unitId)).length;
  const moduleCount = modules.length;
  const title       = preStage ? (isPortuguese ? 'Primeiros passos' : 'First steps') : LEVEL_LABELS[level];
  const subtitle    = preStage
    ? (isPortuguese ? `${preStage.total} tópicos · depois, o Novice` : `${preStage.total} topics · then Novice`)
    : `${moduleCount} ${isPortuguese ? 'módulos' : 'modules'}`;
  const itemLabel   = isPortuguese ? 'tópicos' : 'topics';
  const pct       = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  // Progresso ainda não conhecido (abertura a frio): os números ficam invisíveis em vez de mostrar 0.
  // Primeiros passos: os números chegam prontos do TrailContent (só depois de carregar).
  const hide      = !preStage && v2Progress.loading ? { opacity: 0 } : null;

  const wrapperStyle = flush
    ? { padding: 20 }
    : {
        backgroundColor: C.card,
        borderRadius:    20,
        padding:         20,
        marginHorizontal: 20,
        marginBottom:    24,
        borderWidth:     1,
        borderColor:     C.border,
        ...shadow,
      };

  return (
    <View style={wrapperStyle}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <View style={{
          width: 40, height: 40, borderRadius: 12,
          backgroundColor: a(accent, 0.094),
          alignItems: 'center', justifyContent: 'center',
        }}>
          <BookOpen size={22} color={accent} weight="fill" />
        </View>
        <View style={{ flex: 1 }}>
          <AppText display style={{ fontSize: 16, fontWeight: '800', color: C.navy }}>
            {title}
          </AppText>
          <AppText style={{ fontSize: 12, color: C.navyLight, fontWeight: '500' }}>
            {subtitle}
          </AppText>
        </View>
        {onLevelChange && !preStage ? (
          <LevelDropdown
            selectedLevel={level as Level}
            currentLevel={(currentLevel ?? level) as Level}
            onSelect={(l) => onLevelChange(l as TrailLevel)}
            userId={userId}
          />
        ) : preStage && flush ? null : (
          <AppText display style={[{ fontSize: 18, fontWeight: '900', color: accent }, hide]}>{pct}%</AppText>
        )}
      </View>
      {flush ? (
        // Home: o progresso do nível é a onda da marca — 0% é o "queizy"
        // (torto, rosa), 100% é o "crazy" (reto, verde).
        <View>
          <View style={hide}><QueizyWave progress={total > 0 ? completed / total : 0} /></View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
            <AppText style={[{ fontSize: 12, color: C.navyLight, fontWeight: '600' }, hide]}>
              {completed} {isPortuguese ? 'de' : 'of'} {total} {itemLabel} {isPortuguese ? 'concluídos' : 'completed'}
            </AppText>
            <AppText style={[{ fontSize: 13, fontWeight: '800', color: accent }, hide]}>
              {pct}%
            </AppText>
          </View>
        </View>
      ) : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <View style={hide}><QueizyWave progress={pct / 100} height={14} strokeWidth={4} /></View>
            </View>
            {onLevelChange && (
              <AppText style={[{ fontSize: 13, fontWeight: '800', color: accent, minWidth: 36, textAlign: 'right' }, hide]}>
                {pct}%
              </AppText>
            )}
          </View>
          <AppText style={[{ fontSize: 11, color: C.navyLight, fontWeight: '600', marginTop: 6 }, hide]}>
            {completed} {isPortuguese ? 'de' : 'of'} {total} {itemLabel} {isPortuguese ? 'concluídos' : 'completed'}
          </AppText>
        </>
      )}
    </View>
  );
}
