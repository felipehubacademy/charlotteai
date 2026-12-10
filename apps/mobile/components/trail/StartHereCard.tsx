// components/trail/StartHereCard.tsx — "Comece aqui": o primeiro tópico como um caminho na tela inicial.
// Para quem está no começo (Pre-Novice e Novice): mostra as atividades do 1º tópico em ordem, com a próxima
// pulsando, a Charlotte de corpo inteiro ao lado e um botão que abre direto a próxima atividade. Some quando o
// 1º tópico é concluído ou quando o aluno fecha o cartão.
import React, { useEffect } from 'react';
import { View, TouchableOpacity, Platform } from 'react-native';
import { Image } from 'expo-image';
import Animated, {
  useSharedValue, useAnimatedStyle, withRepeat, withTiming, withSpring, withDelay, withSequence,
  Easing, FadeInDown, ZoomIn, useReducedMotion,
} from 'react-native-reanimated';
import { BookOpen, Microphone, FilmStrip, ChatCircleDots, PlayCircle, Flame, Check, ArrowRight, X } from 'phosphor-react-native';
import { AppText } from '@/components/ui/Text';
import { MarkerText } from '@/components/ui/MarkerText';
import { systemIsPt } from '@/lib/systemLang';
import { useTheme } from '@/lib/theme';
import type { FirstTopic } from '@/components/trail/TrailContent';
import { track } from '@/lib/analytics';

const NAVY = '#16131F';
const VOLT = '#DCFF4A';
const PINK = '#D12A64';
const GREEN = '#08804A';
const MUTED = '#8A8494';
const NODE = 40;

const shadow = Platform.select({
  ios:     { shadowColor: 'rgba(22,19,31,0.10)', shadowOpacity: 1, shadowRadius: 18, shadowOffset: { width: 0, height: 6 } },
  android: { elevation: 3 },
});

type StepType = FirstTopic['steps'][number]['type'];

function StepIcon({ type, color, size }: { type: StepType | 'tomorrow'; color: string; size: number }) {
  switch (type) {
    case 'aula':     return <PlayCircle size={size} color={color} weight="fill" />;
    case 'grammar':  return <BookOpen size={size} color={color} weight="fill" />;
    case 'speaking': return <Microphone size={size} color={color} weight="fill" />;
    case 'roleplay': return <FilmStrip size={size} color={color} weight="fill" />;
    case 'chat':     return <ChatCircleDots size={size} color={color} weight="fill" />;
    case 'tomorrow': return <Flame size={size} color={color} weight="fill" />;
    default:         return <BookOpen size={size} color={color} weight="fill" />;
  }
}

/** Anel que pulsa em volta do passo atual. */
function Pulse({ reduce }: { reduce: boolean }) {
  const t = useSharedValue(0);
  useEffect(() => {
    if (reduce) return;
    t.value = withRepeat(withTiming(1, { duration: 1500, easing: Easing.out(Easing.quad) }), -1, false);
  }, [reduce, t]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.55 * (1 - t.value),
    transform: [{ scale: 1 + t.value * 0.6 }],
  }));
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', width: NODE, height: NODE, borderRadius: NODE / 2, backgroundColor: VOLT }, style]} />;
}

function Node({ state, type, reduce, index }: { state: 'done' | 'next' | 'locked'; type: StepType | 'tomorrow'; reduce: boolean; index: number }) {
  if (state === 'done') {
    return (
      <Animated.View entering={reduce ? undefined : ZoomIn.delay(250 + index * 90).springify().damping(12)}
        style={{ width: NODE, height: NODE, borderRadius: NODE / 2, backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center' }}>
        <Check size={20} color="#FFFFFF" weight="bold" />
      </Animated.View>
    );
  }
  if (state === 'next') {
    return (
      <View style={{ width: NODE, height: NODE, alignItems: 'center', justifyContent: 'center' }}>
        <Pulse reduce={reduce} />
        <View style={{ width: NODE, height: NODE, borderRadius: NODE / 2, backgroundColor: VOLT, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: NAVY }}>
          <StepIcon type={type} color={NAVY} size={20} />
        </View>
      </View>
    );
  }
  return (
    <View style={{ width: NODE, height: NODE, borderRadius: NODE / 2, backgroundColor: '#F1EEE8', alignItems: 'center', justifyContent: 'center' }}>
      <StepIcon type={type} color="#B5AFBD" size={19} />
    </View>
  );
}

/** Linha do caminho entre dois passos: enche de verde quando o de cima foi feito. */
function Connector({ filled, reduce, index }: { filled: boolean; reduce: boolean; index: number }) {
  const h = useSharedValue(reduce ? (filled ? 1 : 0) : 0);
  useEffect(() => {
    h.value = reduce ? (filled ? 1 : 0) : withDelay(300 + index * 120, withTiming(filled ? 1 : 0, { duration: 450, easing: Easing.out(Easing.cubic) }));
  }, [filled, reduce, index, h]);
  const fill = useAnimatedStyle(() => ({ height: `${h.value * 100}%` }));
  return (
    <View style={{ width: 4, height: 14, borderRadius: 2, backgroundColor: '#E8E3DA', marginLeft: NODE / 2 - 2, marginVertical: 3, overflow: 'hidden' }}>
      <Animated.View style={[{ width: 4, borderRadius: 2, backgroundColor: GREEN }, fill]} />
    </View>
  );
}

export function StartHereCard({ topic, onDismiss }: { topic: FirstTopic; onDismiss: () => void }) {
  const { colors: T } = useTheme();
  const isPt = systemIsPt;
  const reduce = !!useReducedMotion();

  const doneCount = topic.steps.filter(s => s.state === 'done').length;
  const total = topic.steps.length;
  const next = topic.steps.find(s => s.state === 'next');
  const started = doneCount > 0;

  // A Charlotte "respira" (sobe e desce de leve) e a setinha do botão cutuca para a direita.
  const bob = useSharedValue(0);
  const nudge = useSharedValue(0);
  useEffect(() => {
    if (reduce) return;
    bob.value = withRepeat(withTiming(1, { duration: 1800, easing: Easing.inOut(Easing.sin) }), -1, true);
    nudge.value = withRepeat(withSequence(withTiming(1, { duration: 380 }), withTiming(0, { duration: 380 }), withDelay(700, withTiming(0, { duration: 1 }))), -1, false);
  }, [reduce, bob, nudge]);
  const bobStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -4 * bob.value }] }));
  const nudgeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: 4 * nudge.value }] }));

  const bubble = !started
    ? (isPt ? 'Oi! Começa por aqui, comigo.' : 'Hi! Start right here, with me.')
    : doneCount < total
      ? (isPt ? 'Mandou bem! Bora pra próxima?' : 'Nice! Ready for the next one?')
      : (isPt ? 'Tópico feito!' : 'Topic done!');

  const cta = next
    ? `${started ? (isPt ? 'Continuar' : 'Continue') : (isPt ? 'Começar' : 'Start')}: ${next.label}`
    : (isPt ? 'Ver a trilha' : 'See the trail');

  const rows: { key: string; type: StepType | 'tomorrow'; label: string; state: 'done' | 'next' | 'locked'; hint?: string }[] = [
    ...topic.steps.map(s => ({
      key: s.key, type: s.type, label: s.label, state: s.state,
      hint: s.state === 'next' ? (isPt ? 'Agora' : 'Now') : undefined,
    })),
    { key: 'tomorrow', type: 'tomorrow', label: isPt ? 'Volte amanhã' : 'Come back tomorrow', state: 'locked', hint: isPt ? 'Sua sequência começa' : 'Your streak starts' },
  ];

  return (
    <Animated.View
      entering={reduce ? undefined : FadeInDown.duration(450).springify().damping(16)}
      style={{ marginHorizontal: 20, marginBottom: 20, borderRadius: 24, backgroundColor: T.card, padding: 18, paddingBottom: 16, overflow: 'visible', ...shadow }}
    >
      {/* Topo: título com marca-texto e o X para dispensar. */}
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText style={{ fontSize: 11, fontWeight: '800', letterSpacing: 1, color: PINK }}>
            {isPt ? 'SEU PRIMEIRO TÓPICO' : 'YOUR FIRST TOPIC'}
          </AppText>
          <View style={{ marginTop: 4, alignSelf: 'flex-start' }}>
            <MarkerText display style={{ fontSize: 24, fontWeight: '800', color: NAVY, lineHeight: 30 }}>
              {isPt ? 'Comece aqui' : 'Start here'}
            </MarkerText>
          </View>
          <AppText numberOfLines={1} style={{ fontSize: 13, color: T.textSecondary, marginTop: 2 }}>
            {topic.title} · {doneCount} {isPt ? 'de' : 'of'} {total}
          </AppText>
        </View>
        <TouchableOpacity onPress={onDismiss} hitSlop={12} accessibilityRole="button" accessibilityLabel={isPt ? 'Fechar o Comece aqui' : 'Close Start here'}
          style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: '#F4F1EB', alignItems: 'center', justifyContent: 'center' }}>
          <X size={14} color={MUTED} weight="bold" />
        </TouchableOpacity>
      </View>

      {/* Caminho à esquerda, a Charlotte à direita. */}
      <View style={{ flexDirection: 'row', marginTop: 14 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          {rows.map((r, i) => (
            <React.Fragment key={r.key}>
              {i > 0 && <Connector filled={rows[i - 1].state === 'done'} reduce={reduce} index={i} />}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Node state={r.state} type={r.type} reduce={reduce} index={i} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <AppText numberOfLines={1} style={{
                    fontSize: 15, fontWeight: r.state === 'next' ? '800' : '600',
                    color: r.state === 'locked' ? MUTED : NAVY,
                    textDecorationLine: 'none',
                  }}>
                    {r.label}
                  </AppText>
                  {r.hint && (
                    <AppText style={{ fontSize: 11.5, fontWeight: '700', color: r.state === 'next' ? PINK : MUTED, marginTop: 1 }}>
                      {r.hint}
                    </AppText>
                  )}
                </View>
              </View>
            </React.Fragment>
          ))}
        </View>

        <View style={{ width: 112, alignItems: 'center', justifyContent: 'flex-end' }}>
          <Animated.View entering={reduce ? undefined : ZoomIn.delay(500).springify().damping(11)}
            style={{ backgroundColor: NAVY, borderRadius: 14, borderBottomRightRadius: 4, paddingHorizontal: 10, paddingVertical: 7, marginBottom: 6, alignSelf: 'stretch' }}>
            <AppText style={{ fontSize: 12, fontWeight: '700', color: '#FFFFFF', lineHeight: 16 }}>{bubble}</AppText>
          </Animated.View>
          <Animated.View style={bobStyle}>
            <Image
              source={started ? require('@/assets/charlotte-cheer-full.webp') : require('@/assets/charlotte-welcome.webp')}
              style={{ height: 200, aspectRatio: 420 / 868 }}
              contentFit="contain"
              autoplay={!reduce}
              accessibilityLabel="Charlotte"
            />
          </Animated.View>
        </View>
      </View>

      {/* Botão: abre direto a próxima atividade do tópico. */}
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => { track('start_here_start', { done: doneCount }); topic.start(); }}
        accessibilityRole="button"
        accessibilityLabel={cta}
        style={{ marginTop: 14, height: 52, borderRadius: 26, backgroundColor: VOLT, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 2, borderColor: NAVY }}
      >
        <AppText style={{ fontSize: 16, fontWeight: '800', color: NAVY }}>{cta}</AppText>
        <Animated.View style={nudgeStyle}><ArrowRight size={18} color={NAVY} weight="bold" /></Animated.View>
      </TouchableOpacity>
    </Animated.View>
  );
}
