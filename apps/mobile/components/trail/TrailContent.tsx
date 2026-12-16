// components/trail/TrailContent.tsx — v8 (card list + accordion, level-color identity)
// Each module = card vertical. Atual auto-expandido. Tap pra expandir/colapsar.
// Barra segmentada 4 partes (tipos: grammar/speaking/roleplay/chat).
// Cor de estado vem do nivel (violet para Inter, gold para Novice, teal para Advanced).

import { systemIsPt } from '@/lib/systemLang';
import React, { useCallback, useMemo, useState, useEffect, useRef } from 'react';
import {
  View, TouchableOpacity, ActivityIndicator, Platform,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import {
  BookOpen, Microphone, Play, ChatCircle, CaretRight, CaretDown, Lock, CheckCircle,
} from 'phosphor-react-native';
import { AppText } from '@/components/ui/Text';
import type { TrailLevel } from '@/data/trailTypes';
import { listModules as listV2Modules } from '@/lib/curriculum-v2/loader';
import { usePlacementSkips } from '@/lib/curriculum-v2/usePlacementSkips';
import type { Level as V2LevelType } from '@/lib/curriculum-v2/types';
import type { Level as V2Level } from '@/lib/curriculum-v2/types';
import { useLearnProgressV2 } from '@/hooks/useLearnProgressV2';
import * as SecureStore from 'expo-secure-store';
import { useAuth } from '@/hooks/useAuth';
import { usePaywallContext } from '@/lib/paywallContext';
import { LEVEL_ACCENT } from '@/lib/levelColors';
import { extraTrack, unitImpression } from '@/lib/tracks';
import { track as trackEvent } from '@/lib/analytics';
import { TASTE_DAYS, tasteDayNumber, tasteFreeUnits } from '@/lib/tasteDays';
import { ImpressionTag } from '@/components/trail/ImpressionTag';
import { StageDoneModal } from '@/components/trail/StageDoneModal';
import Animated, { FadeIn } from 'react-native-reanimated';
import { aulaForUnit, aulaForPreNovice, aulaLength, AULA_BETA_KEY } from '@/lib/aulas';
import { PRE_NOVICE_BLOCK1, PRE_NOVICE_MODULE, isBlock1, preNoviceActivities, preNoviceUnits } from '@/lib/prenovice';
import { LEVEL_ACCENT_BG } from '@/lib/levelColors';
import type { CharacterId, ImpressionId } from '@/lib/characters';

// ── Helpers ───────────────────────────────────────────────────────────────────
function a(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

// ── Palette ───────────────────────────────────────────────────────────────────
const C = {
  navy:      '#16131F',
  navyMid:   '#4D4858',
  navyLight: '#8A8494',
  card:      '#FFFFFF',
  bg:        '#EFEBE4',
  border:    'rgba(22,19,31,0.06)',
  borderMid: 'rgba(22,19,31,0.12)',
  hairline:  'rgba(22,19,31,0.04)',
  ghost:     'rgba(22,19,31,0.06)',
};
const LEVEL_COLOR = LEVEL_ACCENT;

// ── Node types — fixed cycle per position within module ───────────────────────
type NodeType = 'grammar' | 'speaking' | 'roleplay' | 'chat';

const NODE_CONFIG: Record<NodeType, {
  color: string; Icon: any; label: string; labelPt: string;
}> = {
  grammar:  { color: '#D12A64', Icon: BookOpen,   label: 'Grammar',     labelPt: 'Gramática'  },
  speaking: { color: '#6B4BFF', Icon: Microphone, label: 'Speaking',    labelPt: 'Pronúncia'  },
  roleplay: { color: '#08804A', Icon: Play,        label: 'Role-play',   labelPt: 'Role-play'  },
  chat:     { color: '#16131F', Icon: ChatCircle,  label: 'Guided Chat', labelPt: 'Chat Guiado' },
};

const NEXT_GREEN = '#DCFF4A'; // Volt — próximo passo da trilha

// ── Domain ────────────────────────────────────────────────────────────────────
type LessonState = 'done' | 'next' | 'locked';

interface Lesson {
  key:        string;
  label:      string;
  type:       NodeType;
  state:      LessonState;
  hasContent: boolean;
  moduleIdx:  number;
  topicIdx:   number;        // -1 quando intro
  score?:     number | null; // 0-100, calculado de learn_history
  // v2 — preenchido quando o trail vem do curriculum v2
  v2ModuleId?: string;
  v2UnitId?:   string;
  v2Activity?: NodeType;
  /** Cadeado da degustação: tocável, abre a oferta (com X para seguir na degustação). */
  paywall?:    boolean;
}

interface ModuleData {
  idx:            number;
  title:          string;
  lessons:        Lesson[];
  completedCount: number;
  totalCount:     number;
  pct:            number;
  state:          'done' | 'active' | 'locked';
  avgScore:       number | null; // média dos scores das lessons concluídas
  impression?:    ImpressionId;  // trilha do Igorfina: tópico com imitação (selo no cartão)
  paywall?:       boolean;       // travado só pela degustação: o toque abre a oferta
  /** Aula em vídeo do tópico (só com a chave beta aula_motion). No Novice fica fora das 4 atividades e da
   *  contagem; nos Primeiros passos (aulaCounts) é a 1ª atividade da unidade. */
  aula?:          { id: string; length: string; done?: boolean; counts?: boolean };
  aulaCounts?:    boolean;
  /** Selo do cartão no lugar do número (Primeiros passos). */
  chipLabel?:     string;
}

// ── Score colors (lógica da marca: abaixo da meta = queizy, passou = crazy) ──
const SCORE_PASSED = '#08804A'; // Verde Crazy (texto)
const SCORE_BELOW  = '#D12A64'; // Pink Queizy (texto)

// ── Segmented progress bar (4 segments, type-tinted) ──────────────────────────
function SegmentedProgress({ lessons, accent }: { lessons: Lesson[]; accent: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 4, marginTop: 16 }}>
      {lessons.map((l, i) => {
        const isDone = l.state === 'done';
        return (
          <View
            key={i}
            style={{
              flex: 1, height: 6, borderRadius: 3,
              backgroundColor: isDone ? accent : C.ghost,
            }}
          />
        );
      })}
    </View>
  );
}

// ── Number chip ───────────────────────────────────────────────────────────────
function NumberChip({
  n, state, accent,
}: { n: number; state: ModuleData['state']; accent: string }) {
  const isDone   = state === 'done';
  const isActive = state === 'active';
  const isLocked = state === 'locked';

  const bg = isActive
    ? accent
    : isDone
    ? a(accent, 0.12)
    : C.ghost;
  const fg = isActive
    ? '#FFF'
    : isDone
    ? accent
    : C.navyLight;

  return (
    <View style={{
      width: 34, height: 34, borderRadius: 12,
      backgroundColor: bg,
      alignItems: 'center', justifyContent: 'center',
    }}>
      {isLocked ? (
        <Lock size={16} color={fg} weight="regular" />
      ) : (
        <AppText style={{ fontSize: 14, fontWeight: '700', color: fg }}>{n}</AppText>
      )}
    </View>
  );
}

// ── Lesson row (expanded view) ────────────────────────────────────────────────
function LessonRow({
  lesson, isLast, onPress, isPt, isPrimary,
}: { lesson: Lesson; isLast: boolean; onPress: () => void; isPt: boolean; isPrimary: boolean }) {
  const cfg = NODE_CONFIG[lesson.type];
  const isDone   = lesson.state === 'done';
  const isNext   = lesson.state === 'next';
  const isLocked = lesson.state === 'locked';

  const iconBg = C.ghost;
  const iconColor = isLocked ? C.navyLight : C.navy;

  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={isLocked && !lesson.paywall}
      activeOpacity={0.7}
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 12,
        paddingVertical: 12,
        borderBottomWidth: isLast ? 0 : 1,
        borderBottomColor: C.hairline,
      }}
    >
      {/* Square rounded icon — 32x32, radius 10 — distinguishes from circular module dots */}
      <View style={{
        width: 32, height: 32, borderRadius: 10,
        backgroundColor: iconBg,
        alignItems: 'center', justifyContent: 'center',
      }}>
        <cfg.Icon size={18} color={iconColor} weight="fill" />
      </View>

      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText
          numberOfLines={1}
          style={{
            fontSize: 14, fontWeight: '600',
            color: isLocked ? C.navyLight : C.navy, lineHeight: 18,
          }}>
          {lesson.label}
        </AppText>
        {/* Subtitulo: SO score/threshold. Nao exibe label de tipo (ex.: o
            "SPEAKING" que so aparecia no Listening & Speaking) — os exercicios
            mostram apenas o titulo, sem sublabel. */}
        {(() => {
          const hasScore = typeof lesson.score === 'number';
          // Threshold por tipo (sincronizado com useLearnProgressV2)
          const threshold = lesson.type === 'grammar' ? 70 : lesson.type === 'speaking' ? 60 : 100;
          const belowThreshold = hasScore && !isDone && (lesson.score as number) < threshold;
          if (!hasScore && !belowThreshold) return null;
          return (
            <AppText style={{
              fontSize: 10, fontWeight: '700',
              color: C.navyLight, letterSpacing: 0.8, marginTop: 2,
              textTransform: 'uppercase',
            }}>
              {isDone && hasScore && (
                <AppText style={{ color: SCORE_PASSED }}>
                  {`${Math.round(lesson.score!)}%`}
                </AppText>
              )}
              {belowThreshold && (
                <AppText style={{ color: SCORE_BELOW }}>
                  {`${Math.round(lesson.score!)}% — ${isPt ? `precisa ${threshold}%` : `need ${threshold}%`}`}
                </AppText>
              )}
            </AppText>
          );
        })()}
      </View>

      {/* All action pills share size: paddingHorizontal:10 paddingVertical:6 borderRadius:10 */}
      {/* All action pills share the same dimensions: minWidth 56, padding 10/6, radius 10 */}
      {isDone && (
        <View style={{
          minWidth: 56,
          paddingHorizontal: 10, paddingVertical: 6,
          borderRadius: 10,
          borderWidth: 1, borderColor: C.borderMid,
          backgroundColor: 'transparent',
          alignItems: 'center', justifyContent: 'center',
        }}>
          <AppText style={{ fontSize: 11, fontWeight: '600', color: C.navyMid }}>
            {isPt ? 'Refazer' : 'Redo'}
          </AppText>
        </View>
      )}
      {isNext && (
        <View style={{
          minWidth: 56,
          paddingHorizontal: 10, paddingVertical: 6,
          borderRadius: 10,
          backgroundColor: isPrimary ? NEXT_GREEN : 'transparent',
          borderWidth: isPrimary ? 0 : 1, borderColor: C.borderMid,
          alignItems: 'center', justifyContent: 'center',
        }}>
          <AppText style={{ fontSize: 11, fontWeight: '700', color: C.navy }}>
            {isPt ? 'Começar' : 'Start'}
          </AppText>
        </View>
      )}
      {isLocked && (
        <View style={{
          minWidth: 56,
          paddingHorizontal: 10, paddingVertical: 6,
          borderRadius: 10,
          borderWidth: 1, borderColor: C.borderMid,
          backgroundColor: 'transparent',
          alignItems: 'center', justifyContent: 'center',
        }}>
          <Lock size={13} color={C.navyLight} weight="regular" />
        </View>
      )}
    </TouchableOpacity>
  );
}

// ── Aula em vídeo (beta aula_motion) ─────────────────────────────────────────
function AulaRow({ aula, isPt, locked }: { aula: { id: string; length: string; done?: boolean; counts?: boolean }; isPt: boolean; locked?: boolean }) {
  return (
    <TouchableOpacity
      onPress={() => router.push({ pathname: '/(app)/aula' as any, params: { id: aula.id } })}
      activeOpacity={0.7}
      disabled={locked}
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 12,
        paddingVertical: 12,
        borderBottomWidth: 1, borderBottomColor: C.hairline,
      }}
    >
      <View style={{
        width: 32, height: 32, borderRadius: 10,
        backgroundColor: C.navy,
        alignItems: 'center', justifyContent: 'center',
      }}>
        <Play size={16} color={NEXT_GREEN} weight="fill" />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText numberOfLines={1} style={{ fontSize: 14, fontWeight: '600', color: C.navy, lineHeight: 18 }}>
          {isPt ? 'Aula em vídeo' : 'Video lesson'}
        </AppText>
        <AppText style={{ fontSize: 10, fontWeight: '700', color: C.navyLight, letterSpacing: 0.8, marginTop: 2, textTransform: 'uppercase' }}>
          {aula.counts ? aula.length : `${aula.length} · beta`}
        </AppText>
      </View>
      <View style={{
        minWidth: 56, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10,
        borderWidth: 1, borderColor: C.borderMid,
        alignItems: 'center', justifyContent: 'center',
      }}>
        <AppText style={{ fontSize: 11, fontWeight: aula.done ? '600' : '700', color: aula.done ? C.navyMid : C.navy }}>
          {aula.done ? (isPt ? 'Rever' : 'Rewatch') : (isPt ? 'Assistir' : 'Watch')}
        </AppText>
      </View>
    </TouchableOpacity>
  );
}

// ── Próximo passo: botão Volt no tópico atual (início da trilha) ─────────────
// "Começar" no 1º tópico, "Continuar" nos seguintes. Leva direto à próxima atividade em aberto.
function NextStepButton({ isPt, first, label, onPress }: { isPt: boolean; first: boolean; label: string; onPress: () => void }) {
  return (
    <Animated.View entering={FadeIn.delay(250).duration(300)} style={{ marginTop: 10, marginBottom: 6 }}>
      <TouchableOpacity onPress={onPress} activeOpacity={0.85} accessibilityRole="button"
        style={{ backgroundColor: NEXT_GREEN, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: C.navy, alignItems: 'center', justifyContent: 'center' }}>
          <Play size={15} color={NEXT_GREEN} weight="fill" />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText style={{ fontSize: 17, fontWeight: '800', color: C.navy }}>
            {first ? (isPt ? 'Começar' : 'Start') : (isPt ? 'Continuar' : 'Continue')}
          </AppText>
          <AppText numberOfLines={1} style={{ fontSize: 12.5, fontWeight: '600', color: C.navy, opacity: 0.75, marginTop: 1 }}>{label}</AppText>
        </View>
      </TouchableOpacity>
    </Animated.View>
  );
}

// ── Module card ───────────────────────────────────────────────────────────────
function ModuleCard({
  data, accent, expanded, onToggle, onStartLesson, isPt, isCurrentModule, onRef, onLayoutY, host, tagBg, nextStep,
}: {
  /** Início da trilha: botão Volt com o próximo passo deste tópico ("first" = 1º tópico, diz "Começar"). */
  nextStep?: { first: boolean };
  host?:          CharacterId;   // anfitrião da trilha extra (para o selo de imitação)
  tagBg?:         string;
  data:           ModuleData;
  accent:         string;
  expanded:       boolean;
  onToggle:       () => void;
  onStartLesson:  (lesson: Lesson) => void;
  isPt:           boolean;
  isCurrentModule: boolean;
  onRef?:         (r: View | null) => void;
  onLayoutY?:     (y: number) => void;
}) {
  const isDone   = data.state === 'done';
  const isActive = data.state === 'active';
  const isLocked = data.state === 'locked';

  const elevation = isActive ? Platform.select({
    ios:     { shadowColor: 'rgba(22,19,31,0.20)', shadowOpacity: 1, shadowRadius: 24, shadowOffset: { width: 0, height: 8 } },
    android: { elevation: 4 },
  }) : Platform.select({
    ios:     { shadowColor: 'rgba(22,19,31,0.10)', shadowOpacity: 1, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
    android: { elevation: 1 },
  });

  return (
    <View
      ref={onRef as any}
      collapsable={false}
      onLayout={onLayoutY ? (e) => onLayoutY(e.nativeEvent.layout.y) : undefined}
      style={{
        marginHorizontal: 20, marginBottom: 14,
        backgroundColor: C.card,
        borderRadius: 20,
        overflow: 'hidden',
        borderWidth: 1, borderColor: C.border,
        ...elevation,
      }}>
      <TouchableOpacity
        onPress={isLocked && data.paywall && data.lessons[0] ? () => onStartLesson(data.lessons[0]) : onToggle}
        disabled={isLocked && !data.paywall}
        activeOpacity={0.85}
        style={{ paddingHorizontal: 18, paddingVertical: 16 }}
      >
        {/* Head row */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {data.chipLabel ? (
            <View style={{ minWidth: 34, height: 34, borderRadius: 12, paddingHorizontal: 6, backgroundColor: data.state === 'done' ? a(accent, 0.12) : accent, alignItems: 'center', justifyContent: 'center' }}>
              <AppText style={{ fontSize: 12, fontWeight: '800', color: data.state === 'done' ? accent : '#FFF' }}>{data.chipLabel}</AppText>
            </View>
          ) : (
            <NumberChip n={data.idx + 1} state={data.state} accent={accent} />
          )}

          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText style={{
              fontSize: 11, fontWeight: '500', color: C.navyLight, marginBottom: 2,
            }}>
              {isLocked
                ? (isPt ? `${data.totalCount} atividades · bloqueado` : `${data.totalCount} activities · locked`)
                : `${data.completedCount} ${isPt ? 'de' : 'of'} ${data.totalCount} ${isPt ? 'concluídos' : 'completed'}`}
            </AppText>
            <AppText
              display
              numberOfLines={2}
              style={{
                fontSize: 17, fontWeight: '800',
                color: isLocked ? C.navyLight : C.navy, lineHeight: 21,
              }}>
              {data.title}
            </AppText>
            {host && data.impression ? (
              <ImpressionTag character={host} impression={data.impression} isPt={isPt}
                color={accent} bg={tagBg ?? accent + '1A'} />
            ) : null}
          </View>

          {!isLocked && (
            <AppText style={{
              fontSize: 13, fontWeight: '600',
              color: isActive ? accent : isDone ? accent : C.navyLight,
            }}>
              {data.pct}%
            </AppText>
          )}

          {!isLocked && (
            <CaretDown
              size={14}
              color={C.navyLight}
              weight="bold"
              style={{ transform: [{ rotate: expanded ? '0deg' : '-90deg' }] }}
            />
          )}
        </View>

        {/* Segmented progress bar */}
        {!isLocked && <SegmentedProgress accent={accent}
          lessons={data.aulaCounts && data.aula ? [{ state: data.aula.done ? 'done' : 'next' } as Lesson, ...data.lessons] : data.lessons} />}
      </TouchableOpacity>

      {/* Expanded lessons list */}
      {expanded && !isLocked && (
        <View style={{
          paddingHorizontal: 18, paddingBottom: 16,
          borderTopWidth: 1, borderTopColor: C.border,
          paddingTop: 6,
        }}>
          {nextStep && (() => {
            const aulaOpen = !!data.aula && !data.aula.done && !!data.aulaCounts;
            const next = data.lessons.find(x => x.state === 'next');
            if (!aulaOpen && !next) return null;
            const label = aulaOpen ? `${isPt ? 'Aula em vídeo' : 'Video lesson'} · ${data.aula!.length}` : next!.label;
            const go = aulaOpen ? () => router.push({ pathname: '/(app)/aula' as any, params: { id: data.aula!.id } }) : () => onStartLesson(next!);
            return <NextStepButton isPt={isPt} first={nextStep.first} label={label} onPress={go} />;
          })()}
          {data.aula && (
            <AulaRow aula={data.aula} isPt={isPt} />
          )}
          {data.lessons.map((l, i) => (
            <React.Fragment key={l.key}>
            <LessonRow
              key={l.key}
              lesson={l}
              isLast={i === data.lessons.length - 1}
              onPress={() => onStartLesson(l)}
              isPt={isPt}
              isPrimary={i === data.lessons.findIndex(x => x.state === 'next')}
            />
            </React.Fragment>
          ))}
        </View>
      )}
    </View>
  );
}

// ── Props ─────────────────────────────────────────────────────────────────────
interface TrailContentProps {
  userId:             string | undefined;
  level:              TrailLevel;
  showBanner?:        boolean;
  onCurrentTopicRef?: (node: View | null) => void;
  /** Backup do measureLayout — onLayout reporta y do modulo ativo direto.
   *  Pra trails grandes (Inter/Advanced) onde measureLayout falha silencioso. */
  onActiveModuleY?:   (y: number) => void;
  /** Sinaliza ao pai se a trilha esta finalizada (nenhum modulo ativo).
   *  Fonte de verdade pro FAB decidir "down = fim" vs "down = modulo ativo". */
  onTrailFinished?:   (finished: boolean) => void;
  /** Degustação: terminou o tópico do dia. O pai pode mostrar algo antes da oferta (convite do teste de nível)
   *  e chamar openOffer depois; devolve true se cuidou disso, false para a oferta abrir direto. */
  onTasteTopicDone?:  (openOffer: () => void) => boolean;
  /** Primeiro tópico da trilha: avisa a tela inicial se ele já foi concluído (null enquanto carrega). */
  onFirstTopic?:      (t: FirstTopic | null) => void;
  /** Etapa "Primeiros passos" (quem começa do zero, antes de fechar o PN05): progresso dela para o cartão do topo; null fora da etapa. */
  onPreStage?:        (s: { done: number; total: number } | null) => void;
}

export interface FirstTopic {
  done: boolean;
  /** Início da trilha (Primeiros passos e Novice M01–M02): tela inicial enxuta, só o próximo passo. */
  early: boolean;
}

// ── Main ──────────────────────────────────────────────────────────────────────
export function TrailContent({ userId, level, onCurrentTopicRef, onActiveModuleY, onTrailFinished, onTasteTopicDone, onFirstTopic, onPreStage }: TrailContentProps) {
  const track   = extraTrack(level);
  const isPt    = systemIsPt; // chrome da trilha: idioma do aparelho (o conteúdo dos exercícios não muda)
  const accent  = LEVEL_COLOR[level];

  // v2: cada UNIT vira um card. Dentro: 4 rows fixas, uma por atividade.
  const modules = useMemo(() => {
    const labels = {
      grammar:  isPt ? 'Gramática'            : 'Grammar',
      speaking: isPt ? 'Listening & Speaking' : 'Listening & Speaking',
      roleplay: isPt ? 'Role-play'            : 'Role-play',
      chat:     isPt ? 'Guided Chat'          : 'Guided Chat',
    } as const;
    const allModules = listV2Modules(level as V2Level);
    return allModules.flatMap((m, mIdx) =>
      m.units.map((u, uIdx) => {
        // Cascade cross-module: primeira unit do M(n>0) depende da ULTIMA unit
        // do M(n-1). Demais units do mesmo modulo dependem da unit anterior local.
        let prevUnitId: string | undefined;
        let prevModuleId: string | undefined;
        if (uIdx > 0) {
          prevUnitId   = m.units[uIdx - 1].id;
          prevModuleId = m.id;
        } else if (mIdx > 0) {
          const prevMod = allModules[mIdx - 1];
          const lastUnit = prevMod.units[prevMod.units.length - 1];
          prevUnitId   = lastUnit?.id;
          prevModuleId = prevMod.id;
        }
        return {
          title:           u.title,
          _v2ModuleId:     m.id,
          _v2ModuleTitle:  m.title,
          _v2PrevUnitId:   prevUnitId,
          _v2PrevModuleId: prevModuleId,
          _impression:     unitImpression(u),
          topics: (['grammar', 'speaking', 'roleplay', 'chat'] as const).map(act => ({
            title:        labels[act],
            _v2ModuleId:  m.id,
            _v2UnitId:    u.id,
            _v2Activity:  act,
          })),
        };
      })
    );
  }, [level, isPt]);

  // Placement skips: nivel pulado → cascade desligado (tudo destravado).
  const { cascadeMode, isAccessible } = usePlacementSkips();
  // Degustação (conta nova sem assinatura): 1 tópico por dia nos 3 níveis, inclusive nos níveis
  // ainda não liberados. Os outros abrem a oferta.
  const { isTaster, profile } = useAuth();
  // Degustação diária: 1 tópico novo por dia (lib/tasteDays). Recalcula ao voltar para a tela.
  const [tasteNow, setTasteNow] = useState(() => new Date());
  useFocusEffect(useCallback(() => { setTasteNow(new Date()); }, []));
  const tasteDay = tasteDayNumber(profile?.created_at, tasteNow);
  const freeUnits = tasteFreeUnits(profile?.created_at, tasteNow);
  // Unidades da degustação por posição na trilha. Trilha extra: a unidade do "uau" primeiro, depois as do início.
  const tasteOrder = useMemo(() => {
    const keys = modules.map(m => `${m._v2ModuleId}/${m.topics[0]._v2UnitId}`);
    if (!track) return keys;
    const uau = `${track.tasteUnit.moduleId}/${track.tasteUnit.unitId}`;
    return [uau, ...keys.filter(k => k !== uau)];
  }, [modules, track]);
  const tasteRank = useCallback((moduleId: string, unitId: string) => tasteOrder.indexOf(`${moduleId}/${unitId}`), [tasteOrder]);
  // Revisão (equipe e dono da trilha, chave reviewFlag): todas as unidades abertas. Alunos seguem em ordem.
  const reviewAll = !!track?.reviewFlag && !isTaster && (profile?.beta_features ?? []).includes(track.reviewFlag);
  const v2Cascade = reviewAll ? 'unlocked' : cascadeMode(level as V2LevelType);
  // Preview mode: aluno entrou em nivel ainda nao desbloqueado.
  // Tudo aparece lockado (read-only sneak peek do curriculo).
  const { openPaywall } = usePaywallContext();
  const isPreview = !isTaster && !isAccessible(level as V2LevelType);

  const v2Progress = useLearnProgressV2(userId, level as V2Level, v2Cascade);
  useFocusEffect(useCallback(() => {
    v2Progress.refetch();
  }, [v2Progress.refetch])); // eslint-disable-line react-hooks/exhaustive-deps

  // Primeiros passos (Pré-Novice): no topo da trilha do Novice para quem começa do zero (onboarding ou teste
  // de nível) e para a equipe com a chave beta aula_motion. Cada unidade é um cartão com a aula em motion,
  // Palavras e, no bloco 2, Listening & Speaking (lib/prenovice). As unidades abrem em ordem. Quem começa do
  // zero só abre o N01 depois do bloco 1 (PN01 a PN05), que são os 5 dias da degustação.
  const startFromZero = !!profile?.start_from_zero;
  const showPreNovice = level === 'Novice' && !isPreview
    && (startFromZero || (profile?.beta_features ?? []).includes(AULA_BETA_KEY));
  const preProgress = useLearnProgressV2(showPreNovice ? userId : undefined, 'PreNovice');
  useFocusEffect(useCallback(() => {
    if (showPreNovice) preProgress.refetch();
  }, [showPreNovice, preProgress.refetch])); // eslint-disable-line react-hooks/exhaustive-deps
  const preUnits = useMemo(() => (showPreNovice ? preNoviceUnits() : []), [showPreNovice]);
  const preTaste = isTaster && startFromZero; // degustação de quem começa do zero: dia N = PN0N
  const preBlock1Done = !preProgress.loading
    && PRE_NOVICE_BLOCK1.every(u => preProgress.isUnitComplete(PRE_NOVICE_MODULE, u));
  // Quem começa do zero: o Novice fica travado até o fim do bloco 1.
  const noviceGated = showPreNovice && startFromZero && !preBlock1Done;
  const preNovice: ModuleData[] = useMemo(() => {
    if (!showPreNovice) return [];
    return preUnits.map((unit, i) => {
      const prev = i > 0 ? preUnits[i - 1].id : undefined;
      const unitOpen = !prev || preProgress.isUnitComplete(PRE_NOVICE_MODULE, prev);
      const tasteLocked = preTaste && i >= freeUnits;
      const aulaDef = aulaForPreNovice(unit.id);
      const aulaDone = !!preProgress.get(PRE_NOVICE_MODULE, unit.id, 'aula')?.completed;
      const acts = preNoviceActivities(unit.id).filter(a => a !== 'aula') as ('grammar' | 'speaking')[];
      const lessons: Lesson[] = acts.map((act, k) => {
        const row = preProgress.get(PRE_NOVICE_MODULE, unit.id, act);
        const done = !!row?.completed;
        const open = unitOpen && !tasteLocked
          && preProgress.isActivityUnlocked(PRE_NOVICE_MODULE, unit.id, act, prev);
        return {
          key: `pre_${unit.id}_${act}`,
          label: act === 'grammar' ? (isPt ? 'Palavras' : 'Words') : 'Listening & Speaking',
          type: act, state: done ? 'done' : open ? 'next' : 'locked', hasContent: true,
          moduleIdx: -1, topicIdx: k,
          score: typeof row?.score === 'number' ? row.score : null,
          v2ModuleId: PRE_NOVICE_MODULE, v2UnitId: unit.id, v2Activity: act,
          paywall: tasteLocked && !done,
        };
      });
      const total = lessons.length + (aulaDef ? 1 : 0);
      const completedCount = lessons.filter(l => l.state === 'done').length + (aulaDef && aulaDone ? 1 : 0);
      const anyOpen = lessons.some(l => l.state === 'next') || (!!aulaDef && unitOpen && !tasteLocked && !aulaDone);
      const state: ModuleData['state'] = completedCount === total ? 'done' : anyOpen ? 'active' : 'locked';
      return {
        idx: -1 - i, title: unit.title, lessons, completedCount, totalCount: total,
        pct: total > 0 ? Math.round((completedCount / total) * 100) : 0, state, avgScore: null,
        paywall: state === 'locked' && tasteLocked,
        aula: aulaDef ? { id: aulaDef.id, length: aulaLength(aulaDef), done: aulaDone, counts: true } : undefined,
        aulaCounts: true,
        chipLabel: unit.id,
      };
    });
  }, [showPreNovice, preUnits, preProgress.rows, preProgress.loading, isPt, preTaste, freeUnits]); // eslint-disable-line react-hooks/exhaustive-deps
  // Cartão aberto: o da unidade em andamento (o aluno pode abrir e fechar os outros).
  const preActiveId = preNovice.find(m => m.state === 'active')?.chipLabel ?? null;
  const [preOpen, setPreOpen] = useState<Record<string, boolean>>({});
  const preExpanded = (id: string) => preOpen[id] ?? id === preActiveId;
  // Bloco 1 concluído: os 5 cartões ficam recolhidos numa linha ("ver"), e o bloco 2 aparece como recomendado.
  const [showDoneBlock1, setShowDoneBlock1] = useState(false);
  const startPreNovice = useCallback((lesson: Lesson) => {
    if (lesson.paywall) { openPaywall('taste_today', null); return; }
    if (lesson.state === 'locked' || !lesson.v2ModuleId || !lesson.v2UnitId) return;
    // Bloco 1: Palavras termina com a fala curta (grammar + a frase do L&S). Bloco 2: cada atividade à parte.
    const activity = lesson.type === 'speaking' ? 'ls' : isBlock1(lesson.v2UnitId) ? 'both' : 'grammar';
    router.push({
      pathname: '/(app)/learn-session',
      params: { v: 'v2', level: 'PreNovice', moduleId: lesson.v2ModuleId, unitId: lesson.v2UnitId, activity },
    });
  }, [openPaywall]);

  // Build module data — cada unidade vira um card com as 4 atividades (Gramática, L&S, Role-play, Guided Chat).
  // Estado (locked/next/done) e nota vêm do useLearnProgressV2.
  const moduleData: ModuleData[] = useMemo(() => {
    return modules.map((mod, mIdx) => {
      const fixed: Lesson[] = mod.topics.map((topic, tIdx) => {
        const v2Activity = topic._v2Activity;
        const row = v2Progress.get(topic._v2ModuleId, topic._v2UnitId, v2Activity);
        const complete = !isPreview && !!row?.completed;
        // Degustação numa trilha extra: a unidade grátis abre como se fosse a primeira.
        const isTasteUnit = !!track && isTaster
          && track.tasteUnit.moduleId === topic._v2ModuleId && track.tasteUnit.unitId === topic._v2UnitId;
        // Degustação: libera 1 tópico por dia (posição < tópicos liberados hoje). O resto aparece com
        // cadeado, e o toque abre a oferta (com X para seguir).
        // Quem começa do zero e ainda não terminou o bloco 1 dos Primeiros passos: o Novice espera.
        const tasterLocked = !noviceGated && isTaster && tasteRank(topic._v2ModuleId, topic._v2UnitId) >= freeUnits;
        // Tópico grátis da trilha extra: as 4 atividades abertas desde o início, em qualquer ordem.
        const locked = isPreview || noviceGated || tasterLocked || (!isTasteUnit && !v2Progress.isActivityUnlocked(
          topic._v2ModuleId, topic._v2UnitId, v2Activity,
          isTasteUnit ? undefined : mod._v2PrevUnitId, isTasteUnit ? undefined : mod._v2PrevModuleId,
        ));
        return {
          key:        `m${mIdx}_t${tIdx}`,
          label:      topic.title,
          type:       v2Activity,
          state:      complete ? 'done' : locked ? 'locked' : 'next',
          hasContent: true,
          moduleIdx:  mIdx,
          topicIdx:   tIdx,
          score:      isPreview ? null : (typeof row?.score === 'number' ? row.score : null),
          v2ModuleId: topic._v2ModuleId,
          v2UnitId:   topic._v2UnitId,
          v2Activity,
          paywall:    tasterLocked && !complete,
        };
      });

      const completedCount = fixed.filter(l => l.state === 'done').length;
      const totalCount     = fixed.length;
      const pct            = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

      let state: ModuleData['state'];
      if (completedCount === totalCount && totalCount > 0)         state = 'done';
      else if (fixed.some(l => l.state === 'next'))                state = 'active';
      else                                                          state = 'locked';

      const paywall = state === 'locked' && fixed.some(l => l.paywall);
      const scored = fixed.filter(l => typeof l.score === 'number') as (Lesson & { score: number })[];
      const avgScore = scored.length > 0
        ? scored.reduce((s, l) => s + l.score, 0) / scored.length
        : null;

      // Aula em vídeo do tópico: só para a chave beta, fora das atividades e da contagem.
      const aulaDef = isPreview ? null
        : aulaForUnit(profile?.beta_features, String(level), mod.topics[0]._v2ModuleId, mod.topics[0]._v2UnitId);
      const aula = aulaDef ? { id: aulaDef.id, length: aulaLength(aulaDef) } : undefined;

      return {
        idx: mIdx, title: mod.title, lessons: fixed, impression: mod._impression,
        completedCount, totalCount, pct, state, avgScore, paywall, aula,
      };
    });
  }, [modules, v2Progress.rows, isPreview, track, isTaster, freeUnits, tasteRank, profile?.beta_features, level, noviceGated]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeIdx = useMemo(
    () => moduleData.findIndex(m => m.state === 'active'),
    [moduleData],
  );

  // Reporta ao pai se a trilha esta finalizada: ha modulos carregados mas
  // nenhum esta 'active' (todos 'done'). Fonte de verdade pro FAB — evita
  // inferir "fim" a partir de um Y de modulo ativo que pode estar obsoleto.
  useEffect(() => {
    if (!onTrailFinished) return;
    onTrailFinished(moduleData.length > 0 && activeIdx === -1);
  }, [activeIdx, moduleData.length, onTrailFinished]);

  // Expansion state — auto-expand active module on mount / when active changes
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);
  useEffect(() => {
    if (activeIdx >= 0) setExpandedIdx(activeIdx);
  }, [activeIdx]);

  // Degustação: terminou os tópicos liberados até hoje → oferta uma vez por dia (por nível). Nos dias
  // seguintes ela diz que amanhã libera mais; no último, que a degustação acabou.
  // Só com a Home em foco: a trilha fica montada por baixo do exercício e não pode abrir o
  // paywall por cima da tela "Missão concluída"; abre quando o aluno toca em Continuar.
  const isFocused = useIsFocused();
  // Quem começa do zero: a degustação são os Primeiros passos (dia N = PN0N).
  const tasteDone = preTaste
    ? !preProgress.loading && preUnits.length > 0
      && preUnits.slice(0, freeUnits).every(u => preProgress.isUnitComplete(PRE_NOVICE_MODULE, u.id))
    : isTaster && tasteOrder.length > 0 && tasteOrder.slice(0, freeUnits).every(k => {
      const [m, u] = k.split('/');
      return v2Progress.isUnitComplete(m, u);
    });
  const lastTasteDay = tasteDay >= TASTE_DAYS;
  // Próximo tópico (o que libera amanhã): vira a "atividade extra" da oferta do fim do tópico (lib/tasteExtra).
  const tasteNext = useMemo(() => {
    // Primeiros passos: sem atividade extra (a aula do dia seguinte ensina antes de cobrar).
    if (!isTaster || preTaste || lastTasteDay || freeUnits >= tasteOrder.length) return null;
    const [moduleId, unitId] = tasteOrder[freeUnits].split('/');
    return moduleId && unitId ? { level: String(level), moduleId, unitId } : null;
  }, [isTaster, preTaste, lastTasteDay, freeUnits, tasteOrder, level]);
  const onTasteTopicDoneRef = useRef(onTasteTopicDone);
  onTasteTopicDoneRef.current = onTasteTopicDone;
  useEffect(() => {
    if (!tasteDone || !isFocused) return;
    const key = `taste_paywall_${level}_${Math.min(tasteDay, TASTE_DAYS)}`;
    let cancelled = false;
    (async () => {
      const seen = await SecureStore.getItemAsync(key).catch(() => null);
      if (seen || cancelled) return;
      await SecureStore.setItemAsync(key, '1').catch(() => {});
      const openOffer = () => openPaywall(lastTasteDay ? 'taste_done' : 'taste_today', tasteNext);
      if (onTasteTopicDoneRef.current?.(openOffer)) return;
      openOffer();
    })();
    return () => { cancelled = true; };
  }, [tasteDone, isFocused, level, openPaywall, tasteDay, lastTasteDay, tasteNext]);

  const handleStartLesson = useCallback((lesson: Lesson) => {
    // Trilha extra na degustação: só a unidade grátis; o resto (até com cadeado) abre o paywall.
    // Degustação: tópico ainda não liberado. Se libera num dos próximos dias, a oferta diz isso.
    if (isTaster && !noviceGated && lesson.v2ModuleId && lesson.v2UnitId) {
      const rank = tasteRank(lesson.v2ModuleId, lesson.v2UnitId);
      if (rank >= freeUnits) {
        // Tocou no tópico de amanhã depois de terminar o de hoje: a oferta traz a atividade extra.
        openPaywall(rank < TASTE_DAYS ? 'taste_today' : track ? 'track' : 'trail', rank === freeUnits && tasteDone ? tasteNext : null);
        return;
      }
    }
    if (lesson.state === 'locked' || !lesson.hasContent) return;
    if (lesson.v2ModuleId && lesson.v2UnitId) {
      // O tipo da atividade (grammar/speaking/roleplay/chat) define qual fatia da unidade abre.
      switch (lesson.type) {
        case 'grammar':
          router.push({
            pathname: '/(app)/learn-session',
            params: { v: 'v2', level, moduleId: lesson.v2ModuleId, unitId: lesson.v2UnitId, activity: 'grammar' },
          });
          return;
        case 'speaking':
          router.push({
            pathname: '/(app)/learn-session',
            params: { v: 'v2', level, moduleId: lesson.v2ModuleId, unitId: lesson.v2UnitId, activity: 'ls' },
          });
          return;
        case 'roleplay':
          router.push({
            pathname: '/(app)/roleplay-exercise' as any,
            params: { level, moduleId: lesson.v2ModuleId, unitId: lesson.v2UnitId },
          });
          return;
        case 'chat':
          router.push({
            pathname: '/(app)/guided-chat-exercise' as any,
            params: { level, moduleId: lesson.v2ModuleId, unitId: lesson.v2UnitId },
          });
          return;
      }
    }
  }, [level, isTaster, openPaywall, track, tasteRank, freeUnits, tasteDone, tasteNext]);

  // "Comece aqui": o primeiro tópico (o 1º dos Primeiros passos para quem começa do zero, senão o 1º da trilha).
  const firstTopicDone = preNovice[0] ? preNovice[0].state === 'done'
    : moduleData[0] && !v2Progress.loading ? moduleData[0].state === 'done' : null;
  // Início da trilha: Primeiros passos (enquanto o Novice está travado) ou Novice M01 e M02.
  const earlyStage = level === 'Novice' && (noviceGated
    || (activeIdx >= 0 && ['M01', 'M02'].includes(moduleData[activeIdx]?.lessons[0]?.v2ModuleId ?? '')));
  const onFirstTopicRef = useRef(onFirstTopic);
  onFirstTopicRef.current = onFirstTopic;
  useEffect(() => {
    onFirstTopicRef.current?.(firstTopicDone === null ? null : { done: firstTopicDone, early: earlyStage });
  }, [firstTopicDone, earlyStage]);

  // Etapa própria "Primeiros passos": enquanto o Novice está travado, o cartão do topo mostra só esta etapa.
  const block1DoneCount = PRE_NOVICE_BLOCK1.filter(u => preProgress.isUnitComplete(PRE_NOVICE_MODULE, u)).length;
  const onPreStageRef = useRef(onPreStage);
  onPreStageRef.current = onPreStage;
  useEffect(() => {
    // A etapa que abre o Novice é o bloco 1 (PN01 a PN05); PN06 a PN10 aparecem à parte, como reforço.
    onPreStageRef.current?.(noviceGated && !preProgress.loading ? { done: block1DoneCount, total: PRE_NOVICE_BLOCK1.length } : null);
  }, [noviceGated, preProgress.loading, block1DoneCount]);

  // Fechou o PN05: a Charlotte comemora o fim da etapa uma vez (por conta).
  const [stageDone, setStageDone] = useState(false);
  useEffect(() => {
    if (!startFromZero || !preBlock1Done || !isFocused || !userId || v2Progress.loading) return;
    const key = `pre_stage_done_${userId}`;
    // Quem já começou o Novice antes desta versão não vê a comemoração (ela é a porta de entrada do Novice).
    const noviceStarted = moduleData.some(m => m.lessons.some(l => l.state === 'done'));
    let cancelled = false;
    SecureStore.getItemAsync(key).then(seen => {
      if (seen || cancelled) return;
      SecureStore.setItemAsync(key, '1').catch(() => {});
      if (noviceStarted) return;
      trackEvent('pre_stage_done');
      setStageDone(true);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [startFromZero, preBlock1Done, isFocused, userId, v2Progress.loading]); // eslint-disable-line react-hooks/exhaustive-deps
  const reinforce = preNovice.find(m => !isBlock1(m.chipLabel!) && m.state !== 'done');

  // Ref pra scroll-to-active module
  const activeRef = useRef<View | null>(null);
  // Guard: identifica o ultimo node ja dispatchado pra evitar re-trigger
  // a cada render (ref callback eh nova func a cada render, dispararia loop).
  const dispatchedNodeRef = useRef<View | null>(null);
  useEffect(() => {
    if (onCurrentTopicRef && activeRef.current && dispatchedNodeRef.current !== activeRef.current) {
      dispatchedNodeRef.current = activeRef.current;
      onCurrentTopicRef(activeRef.current);
    }
  }, [activeIdx, onCurrentTopicRef]);
  // Re-dispatch ref no focus — volta de exercicio re-scrolla pro ativo
  useFocusEffect(useCallback(() => {
    if (onCurrentTopicRef && activeRef.current) {
      // No focus, RE-dispatcha mesmo no mesmo node (volta de exercicio)
      dispatchedNodeRef.current = activeRef.current;
      onCurrentTopicRef(activeRef.current);
    }
  }, [onCurrentTopicRef]));

  // Progresso ainda não conhecido (abertura a frio): carregando em vez de tudo em 0 e travado por um instante.
  if (v2Progress.loading && userId && !isPreview) {
    return (
      <View style={{ paddingTop: 48, paddingBottom: 40, alignItems: 'center' }}>
        <ActivityIndicator color={accent} />
      </View>
    );
  }

  return (
    <View style={{ paddingTop: 4, paddingBottom: 40 }}>
      {isPreview && (
        <View style={{
          marginHorizontal: 20, marginBottom: 16, padding: 14,
          backgroundColor: 'rgba(107,75,255,0.08)',
          borderRadius: 12,
          borderWidth: 1, borderColor: 'rgba(107,75,255,0.15)',
        }}>
          <AppText style={{ fontSize: 13, fontWeight: '700', color: '#6B4BFF', marginBottom: 2 }}>
            {isPt ? 'Pré-visualização' : 'Preview'}
          </AppText>
          <AppText style={{ fontSize: 12, color: '#6B4BFF', lineHeight: 17 }}>
            {isPt
              ? 'Você está vendo o curriculum deste nível. Complete o nível atual pra desbloquear as atividades.'
              : 'You are previewing this level. Complete the current level to unlock activities.'}
          </AppText>
        </View>
      )}
      {preNovice.length > 0 && (() => {
        const card = (m: ModuleData) => (
          <ModuleCard
            key={`pre_${m.chipLabel}`}
            data={m}
            accent={accent}
            expanded={preExpanded(m.chipLabel!)}
            onToggle={() => setPreOpen(o => ({ ...o, [m.chipLabel!]: !preExpanded(m.chipLabel!) }))}
            onStartLesson={startPreNovice}
            isPt={isPt}
            isCurrentModule={m.chipLabel === preActiveId}
            nextStep={noviceGated && m.chipLabel === preActiveId ? { first: m === preNovice[0] && m.completedCount === 0 } : undefined}
          />
        );
        const block1 = preNovice.filter(m => isBlock1(m.chipLabel!));
        const block2 = preNovice.filter(m => !isBlock1(m.chipLabel!));
        return (
          <>
          {!noviceGated && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4, marginBottom: 10, paddingHorizontal: 4 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: C.borderMid }} />
            <AppText style={{ fontSize: 11, fontWeight: '700', color: C.navyLight, letterSpacing: 1.2, textTransform: 'uppercase' }}>
              {isPt ? 'Primeiros passos' : 'First steps'}
            </AppText>
            <View style={{ flex: 1, height: 1, backgroundColor: C.borderMid }} />
          </View>}
            {preBlock1Done && !showDoneBlock1 ? (
              <TouchableOpacity
                onPress={() => setShowDoneBlock1(true)}
                activeOpacity={0.8}
                style={{ marginHorizontal: 20, marginBottom: 14, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: C.border, backgroundColor: C.card, flexDirection: 'row', alignItems: 'center', gap: 10 }}
              >
                <CheckCircle size={20} color={accent} weight="fill" />
                <AppText style={{ flex: 1, fontSize: 14, fontWeight: '700', color: C.navy }}>
                  {isPt ? 'PN01 a PN05 concluídos' : 'PN01 to PN05 completed'}
                </AppText>
                <AppText style={{ fontSize: 13, fontWeight: '700', color: accent }}>{isPt ? 'Ver' : 'Show'}</AppText>
              </TouchableOpacity>
            ) : block1.map(card)}
            {noviceGated && (() => {
              // Correção de rota: acertou tudo no PN01 e no PN02 → convite em destaque para o "Já sei isso".
              const perfect = ['PN01', 'PN02'].every(u => preProgress.get(PRE_NOVICE_MODULE, u, 'grammar')?.score === 100);
              const openJaSei = () => {
                if (perfect) trackEvent('route_offer_accepted', { to: 'novice' });
                router.push('/(app)/ja-sei' as any);
              };
              return perfect ? (
                <View style={{ marginHorizontal: 20, marginBottom: 14, padding: 16, borderRadius: 16, backgroundColor: accent + '1A', gap: 10 }}>
                  <AppText style={{ fontSize: 14, lineHeight: 20, color: C.navy }}>
                    {isPt ? 'Você acertou tudo no PN01 e no PN02. Já sabe isso? Faça um teste rápido e vá direto para o Novice.'
                          : 'You got everything right in PN01 and PN02. Already know this? Take a quick test and go straight to Novice.'}
                  </AppText>
                  <TouchableOpacity onPress={openJaSei} activeOpacity={0.85}
                    style={{ alignSelf: 'flex-start', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, backgroundColor: accent }}>
                    <AppText style={{ fontSize: 14, fontWeight: '800', color: '#FFF' }}>{isPt ? 'Já sei isso' : 'I know this'}</AppText>
                  </TouchableOpacity>
                </View>
              ) : (
                <AppText style={{ marginHorizontal: 24, marginBottom: 14, fontSize: 13, color: C.navyMid, lineHeight: 19, textAlign: 'center' }}>
                  {isPt ? 'Conclua o PN05 para abrir o Novice. ' : 'Finish PN05 to unlock Novice. '}
                  <AppText onPress={openJaSei} style={{ fontSize: 13, fontWeight: '800', color: accent }}>{isPt ? 'Já sei isso' : 'I know this'}</AppText>
                </AppText>
              );
            })()}
            {block2.length > 0 && (
              <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4, marginBottom: 10, paddingHorizontal: 4 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: C.borderMid }} />
            <AppText style={{ fontSize: 11, fontWeight: '700', color: C.navyLight, letterSpacing: 1.2, textTransform: 'uppercase' }}>
              {isPt ? 'Primeiros passos 2 · recomendado' : 'First steps 2 · recommended'}
            </AppText>
            <View style={{ flex: 1, height: 1, backgroundColor: C.borderMid }} />
          </View>
                {block2.map(card)}
              </>
            )}
          </>
        );
      })()}
      {noviceGated && (
        <View style={{ marginHorizontal: 20, marginTop: 10, marginBottom: 14, padding: 16, borderRadius: 20, borderWidth: 1, borderStyle: 'dashed', borderColor: C.borderMid, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 34, height: 34, borderRadius: 12, backgroundColor: C.ghost, alignItems: 'center', justifyContent: 'center' }}>
            <Lock size={16} color={C.navyLight} weight="regular" />
          </View>
          <View style={{ flex: 1 }}>
            <AppText style={{ fontSize: 11, fontWeight: '700', color: C.navyLight, letterSpacing: 1.2, textTransform: 'uppercase' }}>
              {isPt ? 'Próxima etapa' : 'Next stage'}
            </AppText>
            <AppText display style={{ fontSize: 17, fontWeight: '800', color: C.navy, marginTop: 2 }}>Novice</AppText>
            <AppText style={{ fontSize: 12, color: C.navyLight, marginTop: 2 }}>
              {(() => { const n = new Set(modules.map(m => m._v2ModuleId).filter(Boolean)).size; return isPt ? `${n} módulos · abre quando você concluir o PN05` : `${n} modules · opens when you finish PN05`; })()}
            </AppText>
          </View>
        </View>
      )}
      <StageDoneModal
        visible={stageDone}
        isPt={isPt}
        onClose={() => setStageDone(false)}
        onNovice={() => {
          setStageDone(false);
          // Próxima atividade do Novice, onde quer que esteja na trilha.
          for (const m of moduleData) {
            const next = m.lessons.find(l => l.state === 'next');
            if (next) { handleStartLesson(next); break; }
          }
        }}
        onReinforce={reinforce ? () => {
          setStageDone(false);
          if (reinforce.aula && !reinforce.aula.done) { router.push({ pathname: '/(app)/aula' as any, params: { id: reinforce.aula.id } }); return; }
          const next = reinforce.lessons.find(l => l.state === 'next');
          if (next) startPreNovice(next);
        } : null}
      />
      {!noviceGated && moduleData.map((m, i) => {
        const prevModId = i > 0 ? modules[i - 1]?._v2ModuleId : undefined;
        const currModId = modules[i]?._v2ModuleId;
        const showDivider = !!currModId && currModId !== prevModId;
        const divTitle    = modules[i]?._v2ModuleTitle;
        return (
          <React.Fragment key={`mod_${m.idx}`}>
            {showDivider && divTitle && (
              <View style={{
                flexDirection: 'row', alignItems: 'center', gap: 10,
                marginTop: i === 0 ? 4 : 18, marginBottom: 10, paddingHorizontal: 4,
              }}>
                <View style={{ flex: 1, height: 1, backgroundColor: C.borderMid }} />
                <AppText style={{
                  fontSize: 11, fontWeight: '700', color: C.navyLight,
                  letterSpacing: 1.2, textTransform: 'uppercase',
                }}>
                  {divTitle}
                </AppText>
                <View style={{ flex: 1, height: 1, backgroundColor: C.borderMid }} />
              </View>
            )}
            <ModuleCard
              data={m}
              accent={accent}
              host={track?.character}
              tagBg={LEVEL_ACCENT_BG[level]}
              expanded={expandedIdx === i}
              onToggle={() => setExpandedIdx(k => k === i ? null : i)}
              onStartLesson={handleStartLesson}
              isPt={isPt}
              isCurrentModule={i === activeIdx}
              nextStep={earlyStage && !noviceGated && i === activeIdx ? { first: i === 0 && m.completedCount === 0 } : undefined}
              onRef={i === activeIdx ? (r) => {
                activeRef.current = r;
                // Dispatch SO se for um node novo (primeira attach pra esse
                // node) — evita re-trigger em re-renders normais que ficariam
                // re-rolando pra trilha toda vez que user scrolla.
                if (r && onCurrentTopicRef && dispatchedNodeRef.current !== r) {
                  dispatchedNodeRef.current = r;
                  onCurrentTopicRef(r);
                }
              } : undefined}
              onLayoutY={i === activeIdx && onActiveModuleY ? onActiveModuleY : undefined}
            />
          </React.Fragment>
        );
      })}
      {/* Divisor final indicando proximo nivel (so v2, com modulos compilados) */}
      {moduleData.length > 0 && !noviceGated && (() => {
        const nextLabel = level === 'Novice' ? 'INTERMEDIATE'
          : level === 'Inter' ? 'ADVANCED' : null;
        if (!nextLabel) return null;
        return (
          <View style={{
            flexDirection: 'row', alignItems: 'center', gap: 10,
            marginTop: 24, marginBottom: 4, paddingHorizontal: 4,
          }}>
            <View style={{ flex: 1, height: 1, backgroundColor: C.borderMid }} />
            <AppText style={{
              fontSize: 11, fontWeight: '700', color: C.navyLight,
              letterSpacing: 1.2, textTransform: 'uppercase',
            }}>
              {isPt ? `Próximo nível · ${nextLabel}` : `Next level · ${nextLabel}`}
            </AppText>
            <View style={{ flex: 1, height: 1, backgroundColor: C.borderMid }} />
          </View>
        );
      })()}
    </View>
  );
}
