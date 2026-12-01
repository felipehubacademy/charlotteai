// Abertura de conta nova (rota mantida como 'charlotte-intro' por compatibilidade com o AuthGuard).
// Três passos, sem sair da tela: a Charlotte dá oi pelo nome (com voz), o aluno escolhe o ritmo do dia
// e vê o plano dos 7 dias (aceitar = entra no desafio dos 7 dias). Depois vem o aviso de IA e, dele,
// direto a 1ª lição (lib/welcome.ts). "Pular" vai direto ao aviso, com o ritmo padrão e sem o desafio.
// No fim marca first_welcome_done e garante o nível padrão (com guard para não sobrescrever).

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, TouchableOpacity, Animated, Easing, StatusBar, BackHandler, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Image } from 'expo-image';
import Svg, { Defs, RadialGradient, Stop, Rect, Ellipse } from 'react-native-svg';
import { createAudioPlayer, setAudioModeAsync, AudioPlayer } from 'expo-audio';
import { ArrowLeft, Check, Gift, Microphone } from 'phosphor-react-native';
import * as Haptics from '@/lib/hapticsGated';
import { AppText } from '@/components/ui/Text';
import { Flame } from '@/components/streak/StreakCelebration';
import { QueizyWave } from '@/components/ui/QueizyWave';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { hasAiConsent } from '@/lib/aiConsent';
import { acceptStreakChallenge } from '@/lib/streak';
import { splashGate } from '@/lib/splashGate';
import { systemIsPt } from '@/lib/systemLang';
import { track } from '@/lib/analytics';
import {
  RHYTHM_OPTIONS, DEFAULT_RHYTHM, firstName, prefetchWelcomeVoice, saveRhythm, markFirstLessonPending,
  firstLessonRoute, welcomeV2Enabled, WELCOME_FALLBACK_PT, WELCOME_FALLBACK_EN,
  prenoviceOnboardingEnabled, PRENOVICE_CONTROL_SHARE,
} from '@/lib/welcome';
import { getAula } from '@/lib/aulas';
import { prefetchAula } from '@/lib/aulaCache';
import { levelCheckAudio } from '@/lib/levelCheck';
import { SpeakerHigh } from 'phosphor-react-native';

const isPt = systemIsPt;
const INK = '#16131F';
const VOLT = '#DCFF4A';
const CREAM = '#FAF7F0';
const MUTED = '#5E5868';
const GREEN = '#08804A';
const VOICE_WAIT_MS = 3000; // espera a fala com o nome; depois disso toca a gravada

type Step = 'hello' | 'level' | 'check' | 'rhythm' | 'plan';
type LevelAnswer = 'nada' | 'algumas' | 'conversa' | 'nao_sei';

function useFadeIn(delay: number, deps: unknown[] = []) {
  const o = useRef(new Animated.Value(0)).current;
  const y = useRef(new Animated.Value(14)).current;
  useEffect(() => {
    o.setValue(0); y.setValue(14);
    Animated.parallel([
      Animated.timing(o, { toValue: 1, duration: 420, delay, useNativeDriver: true }),
      Animated.timing(y, { toValue: 0, duration: 420, delay, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]).start();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { opacity: o, transform: [{ translateY: y }] };
}

// A barra do app: a onda do Queizy que vai endireitando (queizy → crazy).
function ProgressBar({ value, dark }: { value: number; dark?: boolean }) {
  return (
    <View style={{ flex: 1 }}>
      <QueizyWave progress={value} height={14} strokeWidth={4} doneColor={dark ? VOLT : GREEN} />
    </View>
  );
}

function PrimaryButton({ label, onPress, dark, busy }: { label: string; onPress: () => void; dark?: boolean; busy?: boolean }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={busy}
      activeOpacity={0.85}
      style={{ height: 58, borderRadius: 29, backgroundColor: dark ? INK : VOLT, alignItems: 'center', justifyContent: 'center' }}
    >
      {busy
        ? <ActivityIndicator color={dark ? VOLT : INK} />
        : <AppText display style={{ fontSize: 18, fontWeight: '800', color: dark ? VOLT : INK }}>{label}</AppText>}
    </TouchableOpacity>
  );
}

// ── Passo 1: oi da Charlotte ────────────────────────────────────────────────────
function SpeakingBars({ active }: { active: boolean }) {
  const bars = [useRef(new Animated.Value(0.35)).current, useRef(new Animated.Value(0.35)).current,
    useRef(new Animated.Value(0.35)).current, useRef(new Animated.Value(0.35)).current];
  useEffect(() => {
    if (!active) { bars.forEach(b => b.setValue(0.35)); return; }
    const loops = bars.map((b, i) => Animated.loop(Animated.sequence([
      Animated.delay(i * 120),
      Animated.timing(b, { toValue: 1, duration: 320, useNativeDriver: true }),
      Animated.timing(b, { toValue: 0.35, duration: 320, useNativeDriver: true }),
    ])));
    loops.forEach(l => l.start());
    return () => loops.forEach(l => l.stop());
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, height: 18 }}>
      {bars.map((b, i) => (
        <Animated.View key={i} style={{ width: 3, height: 18, borderRadius: 2, backgroundColor: VOLT, transform: [{ scaleY: b }] }} />
      ))}
    </View>
  );
}

function HelloStep({ name, speaking, played, onReplay, onNext, onSkip }: {
  name: string; speaking: boolean; played: boolean; onReplay: () => void; onNext: () => void; onSkip: () => void;
}) {
  const insets = useSafeAreaInsets();
  const a1 = useFadeIn(200), a2 = useFadeIn(550), a3 = useFadeIn(900);
  const glow = useRef(new Animated.Value(0.75)).current;
  useEffect(() => {
    const l = Animated.loop(Animated.sequence([
      Animated.timing(glow, { toValue: 1, duration: 2200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(glow, { toValue: 0.75, duration: 2200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    l.start();
    return () => l.stop();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={{ flex: 1, backgroundColor: INK, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 24, paddingTop: 8 }}>
        <TouchableOpacity onPress={onSkip} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
          <AppText style={{ fontSize: 14, fontWeight: '600', color: 'rgba(255,255,255,0.6)' }}>{isPt ? 'Pular' : 'Skip'}</AppText>
        </TouchableOpacity>
      </View>

      <View style={{ flex: 1, minHeight: 240, alignItems: 'center', justifyContent: 'flex-end' }}>
        {/* Luz de palco: degradê do Volt que some antes das bordas (nada de disco chapado), respirando devagar. */}
        <Animated.View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, opacity: glow }}>
          <Svg width="100%" height="100%">
            <Defs>
              <RadialGradient id="welcomeLight" cx="50%" cy="52%" r="50%">
                <Stop offset="0" stopColor={VOLT} stopOpacity={0.22} />
                <Stop offset="0.45" stopColor={VOLT} stopOpacity={0.085} />
                <Stop offset="0.8" stopColor={VOLT} stopOpacity={0.022} />
                <Stop offset="1" stopColor={VOLT} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill="url(#welcomeLight)" />
          </Svg>
        </Animated.View>
        {/* Sombra no chão: elipse esfumada colada aos pés. */}
        <View pointerEvents="none" style={{ position: 'absolute', bottom: -12, width: 210, height: 34 }}>
          <Svg width={210} height={34}>
            <Defs>
              <RadialGradient id="welcomeShadow" cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor="#000000" stopOpacity={0.9} />
                <Stop offset="0.55" stopColor="#000000" stopOpacity={0.45} />
                <Stop offset="1" stopColor="#000000" stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Ellipse cx={105} cy={17} rx={105} ry={17} fill="url(#welcomeShadow)" />
          </Svg>
        </View>
        <Image
          source={require('@/assets/charlotte-welcome.webp')}
          style={{ height: '96%', aspectRatio: 420 / 868 }}
          contentFit="contain"
          accessibilityLabel="Charlotte"
        />
      </View>

      <View style={{ paddingHorizontal: 28, paddingTop: 20, gap: 12 }}>
        <Animated.View style={a1}>
          <TouchableOpacity onPress={onReplay} activeOpacity={0.7} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'flex-start' }}>
            <SpeakingBars active={speaking} />
            <AppText style={{ fontSize: 13, fontWeight: '600', color: VOLT }}>
              {played && !speaking ? (isPt ? 'Ouvir de novo' : 'Play again') : (isPt ? 'Charlotte falando' : 'Charlotte is speaking')}
            </AppText>
          </TouchableOpacity>
        </Animated.View>
        <Animated.View style={a2}>
          <AppText display style={{ fontSize: 38, lineHeight: 42, fontWeight: '800', color: '#FFFFFF', letterSpacing: -1 }}>
            {isPt ? `Oi${name ? `, ${name}` : ''}!\nEu sou a Charlotte.` : `Hi${name ? `, ${name}` : ''}!\nI'm Charlotte.`}
          </AppText>
        </Animated.View>
        <Animated.View style={a3}>
          <AppText style={{ fontSize: 17, lineHeight: 25, color: 'rgba(255,255,255,0.78)' }}>
            {isPt ? 'Em 5 minutos você vai falar sua primeira frase em inglês. Bora?' : "In 5 minutes you'll say your first sentence in English. Ready?"}
          </AppText>
        </Animated.View>
      </View>

      <View style={{ paddingHorizontal: 24, paddingTop: 32, paddingBottom: 24 }}>
        <PrimaryButton label={isPt ? 'Bora!' : "Let's go!"} onPress={onNext} />
      </View>
    </View>
  );
}

// ── Passo 2 (Primeiros passos): quanto inglês você já sabe? ──────────────────────────
const LEVEL_OPTIONS: { id: LevelAnswer; pt: string; en: string; subPt: string; subEn: string }[] = [
  { id: 'nada',     pt: 'Nada',                 en: 'Nothing',                subPt: 'Vou começar do zero',            subEn: "I'm starting from scratch" },
  { id: 'algumas',  pt: 'Sei umas palavras',    en: 'I know a few words',     subPt: 'Hello, thank you, coisas assim', subEn: 'Hello, thank you, things like that' },
  { id: 'conversa', pt: 'Já converso um pouco', en: 'I can talk a little',    subPt: 'Faço o teste de nível',          subEn: "I'll take the placement test" },
  { id: 'nao_sei',  pt: 'Não sei dizer',        en: "I'm not sure",           subPt: 'Faço 3 perguntas rápidas',       subEn: "I'll answer 3 quick questions" },
];

function LevelStep({ value, onPick, onBack, onNext }: { value: LevelAnswer | null; onPick: (v: LevelAnswer) => void; onBack: () => void; onNext: () => void }) {
  const insets = useSafeAreaInsets();
  const a1 = useFadeIn(80), a2 = useFadeIn(260);
  return (
    <View style={{ flex: 1, backgroundColor: CREAM, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingTop: 8 }}>
        <TouchableOpacity onPress={onBack} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} accessibilityLabel={isPt ? 'Voltar' : 'Back'}>
          <ArrowLeft size={22} color={INK} weight="bold" />
        </TouchableOpacity>
        <ProgressBar value={1 / 4} />
      </View>
      <View style={{ flex: 1, justifyContent: 'center', paddingVertical: 16 }}>
        <Animated.View style={[{ flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 24 }, a1]}>
          <Image source={require('@/assets/charlotte-avatar.png')} style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: INK }} />
          <View style={{ flex: 1, backgroundColor: '#FFFFFF', borderRadius: 20, borderBottomLeftRadius: 6, paddingHorizontal: 18, paddingVertical: 16 }}>
            <AppText display style={{ fontSize: 21, lineHeight: 26, fontWeight: '800', color: INK }}>
              {isPt ? 'Quanto inglês você já sabe?' : 'How much English do you know?'}
            </AppText>
          </View>
        </Animated.View>
        <Animated.View style={[{ paddingHorizontal: 24, paddingTop: 24, gap: 10 }, a2]}>
          {LEVEL_OPTIONS.map(o => {
            const sel = o.id === value;
            return (
              <TouchableOpacity
                key={o.id}
                onPress={() => { Haptics.selectionAsync(); onPick(o.id); }}
                activeOpacity={0.85}
                style={{
                  flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 15, paddingHorizontal: 18,
                  borderRadius: 20, borderWidth: 2, borderColor: sel ? INK : 'rgba(22,19,31,0.08)', backgroundColor: sel ? INK : '#FFFFFF',
                }}
              >
                <View style={{ flex: 1 }}>
                  <AppText style={{ fontSize: 17, fontWeight: '800', color: sel ? VOLT : INK }}>{isPt ? o.pt : o.en}</AppText>
                  <AppText style={{ fontSize: 14, color: sel ? 'rgba(255,255,255,0.75)' : MUTED, marginTop: 2 }}>{isPt ? o.subPt : o.subEn}</AppText>
                </View>
                {sel && <Check size={22} color={VOLT} weight="bold" />}
              </TouchableOpacity>
            );
          })}
        </Animated.View>
      </View>
      <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 24 }}>
        <PrimaryButton label={isPt ? 'Continuar' : 'Continue'} onPress={onNext} dark />
      </View>
    </View>
  );
}

// "Não sei dizer": 3 perguntas com áudio. Acertou 2 ou mais = N01; menos = Primeiros passos.
// As alternativas seguem o idioma do aparelho (o áudio é sempre em inglês). A 1ª alternativa é a certa.
const CHECK_QUESTIONS = [
  { audio: 'Thank you!',
    pt: ['Obrigado!', 'Por favor!', 'Desculpa!'],
    en: ['Thanks!', 'Please!', 'Sorry!'] },
  { audio: "What's your name?",
    pt: ['Qual é o seu nome?', 'Onde você mora?', 'Quantos anos você tem?'],
    en: ['Asking for your name', 'Asking where you live', 'Asking your age'] },
  { audio: 'How are you?',
    pt: ['Tudo bem?', 'De onde você é?', 'Que horas são?'],
    en: ['Asking how you are', 'Asking where you are from', 'Asking the time'] },
].map(q => {
  const options = isPt ? q.pt : q.en;
  return { audio: q.audio, options, answer: options[0] };
});
function CheckStep({ onBack, onDone }: { onBack: () => void; onDone: (correct: number) => void }) {
  const insets = useSafeAreaInsets();
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const score = useRef(0);
  // Gera os áudios uma vez só (não a cada renderização).
  const audios = useRef<Promise<string | null>[] | null>(null);
  if (!audios.current) audios.current = CHECK_QUESTIONS.map(q => levelCheckAudio(q.audio));
  const player = useRef<AudioPlayer | null>(null);
  const q = CHECK_QUESTIONS[i];
  const options = useRef(CHECK_QUESTIONS.map(x => [...x.options].sort(() => Math.random() - 0.5))).current;
  // Cada toque ganha um número; áudio que chega depois de trocar de pergunta ou sair da tela não toca.
  const playSeq = useRef(0);
  useEffect(() => () => { playSeq.current += 1; }, []);
  const play = useCallback(async () => {
    const seq = ++playSeq.current;
    setLoading(true);
    let uri = await audios.current![i];
    // Falhou antes (sem internet, erro do servidor): tenta gerar de novo ao tocar.
    if (!uri && seq === playSeq.current) { audios.current![i] = levelCheckAudio(q.audio); uri = await audios.current![i]; }
    if (seq !== playSeq.current) return;
    setLoading(false);
    if (!uri) return;
    try { player.current?.remove(); const p = createAudioPlayer({ uri }); player.current = p; p.play(); } catch {}
  }, [i]);
  useEffect(() => { setPicked(null); play(); }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { try { player.current?.remove(); } catch {} }, []);
  const next = () => {
    if (!picked) return;
    if (picked === q.answer) score.current += 1;
    if (i + 1 < CHECK_QUESTIONS.length) setI(i + 1);
    else onDone(score.current);
  };
  return (
    <View style={{ flex: 1, backgroundColor: CREAM, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingTop: 8 }}>
        <TouchableOpacity onPress={onBack} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} accessibilityLabel={isPt ? 'Voltar' : 'Back'}>
          <ArrowLeft size={22} color={INK} weight="bold" />
        </TouchableOpacity>
        <ProgressBar value={(i + 1) / (CHECK_QUESTIONS.length + 1)} />
      </View>
      <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 24, gap: 18 }}>
        <AppText style={{ fontSize: 13, fontWeight: '700', letterSpacing: 1.2, color: MUTED, textAlign: 'center' }}>
          {isPt ? `PERGUNTA ${i + 1} DE ${CHECK_QUESTIONS.length}` : `QUESTION ${i + 1} OF ${CHECK_QUESTIONS.length}`}
        </AppText>
        <AppText display style={{ fontSize: 22, lineHeight: 27, fontWeight: '800', color: INK, textAlign: 'center' }}>
          {isPt ? 'Ouça e escolha o que quer dizer.' : 'Listen and choose what it means.'}
        </AppText>
        <TouchableOpacity onPress={play} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={isPt ? 'Ouvir' : 'Listen'}
          style={{ alignSelf: 'center', width: 84, height: 84, borderRadius: 42, backgroundColor: INK, alignItems: 'center', justifyContent: 'center' }}>
          {loading ? <ActivityIndicator color={VOLT} /> : <SpeakerHigh size={36} color={VOLT} weight="fill" />}
        </TouchableOpacity>
        <View style={{ gap: 10 }}>
          {options[i].map(o => {
            const sel = picked === o;
            return (
              <TouchableOpacity key={o} onPress={() => { Haptics.selectionAsync(); setPicked(o); }} activeOpacity={0.85}
                style={{ paddingVertical: 15, paddingHorizontal: 18, borderRadius: 18, borderWidth: 2, borderColor: sel ? INK : 'rgba(22,19,31,0.08)', backgroundColor: sel ? INK : '#FFFFFF' }}>
                <AppText style={{ fontSize: 16, fontWeight: '700', color: sel ? VOLT : INK }}>{o}</AppText>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity onPress={() => { setPicked('?'); }} activeOpacity={0.85}
            style={{ paddingVertical: 12, alignItems: 'center' }}>
            <AppText style={{ fontSize: 15, fontWeight: '700', color: picked === '?' ? INK : MUTED, textDecorationLine: picked === '?' ? 'underline' : 'none' }}>
              {isPt ? 'Não sei' : "I don't know"}
            </AppText>
          </TouchableOpacity>
        </View>
      </View>
      <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 24 }}>
        <PrimaryButton label={isPt ? 'Continuar' : 'Continue'} onPress={next} dark />
      </View>
    </View>
  );
}

// ── Passo 2: ritmo ──────────────────────────────────────────────────────────────
function RhythmStep({ value, onPick, onBack, onNext }: { value: number; onPick: (m: number) => void; onBack: () => void; onNext: () => void }) {
  const insets = useSafeAreaInsets();
  const a1 = useFadeIn(80), a2 = useFadeIn(260);
  return (
    <View style={{ flex: 1, backgroundColor: CREAM, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingTop: 8 }}>
        <TouchableOpacity onPress={onBack} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} accessibilityLabel={isPt ? 'Voltar' : 'Back'}>
          <ArrowLeft size={22} color={INK} weight="bold" />
        </TouchableOpacity>
        <ProgressBar value={1 / 3} />
      </View>

      <View style={{ flex: 1, justifyContent: 'center', paddingVertical: 16 }}>
      <Animated.View style={[{ flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 24 }, a1]}>
        <Image source={require('@/assets/charlotte-avatar.png')} style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: INK }} />
        <View style={{ flex: 1, backgroundColor: '#FFFFFF', borderRadius: 20, borderBottomLeftRadius: 6, paddingHorizontal: 18, paddingVertical: 16 }}>
          <AppText display style={{ fontSize: 21, lineHeight: 26, fontWeight: '800', color: INK }}>
            {isPt ? 'Quanto tempo por dia você quer praticar comigo?' : 'How much time a day do you want to practice with me?'}
          </AppText>
        </View>
      </Animated.View>

      <Animated.View style={[{ paddingHorizontal: 24, paddingTop: 28, gap: 12 }, a2]}>
        {RHYTHM_OPTIONS.map(o => {
          const sel = o.minutes === value;
          return (
            <TouchableOpacity
              key={o.minutes}
              onPress={() => { Haptics.selectionAsync(); onPick(o.minutes); }}
              activeOpacity={0.85}
              style={{
                flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 18, paddingHorizontal: 20,
                borderRadius: 20, borderWidth: 2, borderColor: sel ? INK : 'rgba(22,19,31,0.08)', backgroundColor: sel ? INK : '#FFFFFF',
              }}
            >
              <AppText display style={{ fontSize: 24, fontWeight: '800', width: 84, color: sel ? VOLT : INK }}>{o.minutes} min</AppText>
              <View style={{ flex: 1 }}>
                <AppText style={{ fontSize: 16, fontWeight: '700', color: sel ? '#FFFFFF' : INK }}>{isPt ? o.pt : o.en}</AppText>
                <AppText style={{ fontSize: 14, color: sel ? 'rgba(255,255,255,0.75)' : MUTED, marginTop: 2 }}>
                  {isPt ? `${o.lessons} ${o.lessons === 1 ? 'lição' : 'lições'} por dia` : `${o.lessons} ${o.lessons === 1 ? 'lesson' : 'lessons'} a day`}
                </AppText>
              </View>
              {sel && <Check size={24} color={VOLT} weight="bold" />}
            </TouchableOpacity>
          );
        })}
      </Animated.View>
      </View>

      <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 24 }}>
        <PrimaryButton label={isPt ? 'Continuar' : 'Continue'} onPress={onNext} dark />
      </View>
    </View>
  );
}

// ── Passo 3: plano dos 7 dias ───────────────────────────────────────────────────
const DAYS_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const DAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function PlanStep({ minutes, busy, onBack, onAccept }: { minutes: number; busy: boolean; onBack: () => void; onAccept: () => void }) {
  const insets = useSafeAreaInsets();
  const today = new Date().getDay();
  const pops = useRef(Array.from({ length: 7 }, () => new Animated.Value(0))).current;
  const flame = useRef(new Animated.Value(0)).current;
  const a1 = useFadeIn(100), aReward = useFadeIn(1200);
  useEffect(() => {
    Animated.stagger(110, pops.map(p => Animated.spring(p, { toValue: 1, friction: 5, tension: 120, useNativeDriver: true }))).start();
    const l = Animated.loop(Animated.sequence([
      Animated.timing(flame, { toValue: 1, duration: 260, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(flame, { toValue: 0.35, duration: 220, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(flame, { toValue: 0.85, duration: 240, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(flame, { toValue: 0, duration: 300, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    l.start();
    return () => l.stop();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={{ flex: 1, backgroundColor: INK, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingTop: 8 }}>
        <TouchableOpacity onPress={onBack} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} accessibilityLabel={isPt ? 'Voltar' : 'Back'}>
          <ArrowLeft size={22} color="#FFFFFF" weight="bold" />
        </TouchableOpacity>
        <ProgressBar value={2 / 3} dark />
      </View>

      <View style={{ flex: 1, justifyContent: 'center', paddingVertical: 16 }}>
      <View style={{ alignItems: 'center' }}>
        {/* Chama tremulando: estica para cima e balança, a partir da base. */}
        <Animated.View style={{ transform: [
          { translateY: flame.interpolate({ inputRange: [0, 1], outputRange: [0, -5] }) },
          { scaleY: flame.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1.1] }) },
          { scaleX: flame.interpolate({ inputRange: [0, 1], outputRange: [1.04, 0.95] }) },
          { rotate: flame.interpolate({ inputRange: [0, 1], outputRange: ['-4deg', '4deg'] }) },
        ] }}>
          <Flame size={128} />
        </Animated.View>
      </View>

      <Animated.View style={[{ paddingHorizontal: 28, paddingTop: 18, alignItems: 'center', gap: 10 }, a1]}>
        <AppText style={{ fontSize: 13, fontWeight: '700', letterSpacing: 1.4, color: VOLT }}>{isPt ? 'SEU PLANO' : 'YOUR PLAN'}</AppText>
        <AppText display style={{ fontSize: 32, lineHeight: 37, fontWeight: '800', color: '#FFFFFF', textAlign: 'center', letterSpacing: -0.8 }}>
          {isPt ? `${minutes} minutos por dia,\n7 dias seguidos.` : `${minutes} minutes a day,\n7 days in a row.`}
        </AppText>
      </Animated.View>

      <View style={{ marginHorizontal: 20, marginTop: 26, paddingVertical: 18, paddingHorizontal: 10, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.06)', flexDirection: 'row' }}>
        {pops.map((p, i) => {
          const first = i === 0, last = i === 6;
          const label = first ? (isPt ? 'Hoje' : 'Today') : (isPt ? DAYS_PT : DAYS_EN)[(today + i) % 7];
          return (
            <View key={i} style={{ flex: 1, alignItems: 'center', gap: 8 }}>
              <AppText style={{ fontSize: 12, fontWeight: first ? '700' : '600', color: first ? VOLT : 'rgba(255,255,255,0.6)' }}>{label}</AppText>
              <Animated.View style={{
                width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
                backgroundColor: last ? VOLT : first ? 'transparent' : 'rgba(255,255,255,0.10)',
                borderWidth: first ? 2.5 : 0, borderColor: VOLT,
                opacity: p, transform: [{ scale: p.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }],
              }}>
                {first && <Flame size={14} />}
                {last && <Gift size={18} color={INK} weight="bold" />}
              </Animated.View>
            </View>
          );
        })}
      </View>

      <Animated.View style={[{ marginHorizontal: 20, marginTop: 16, padding: 16, borderRadius: 20, backgroundColor: VOLT, flexDirection: 'row', alignItems: 'center', gap: 14 }, aReward]}>
        <Microphone size={26} color={INK} weight="bold" />
        <AppText style={{ flex: 1, fontSize: 15, lineHeight: 21, fontWeight: '600', color: INK }}>
          {isPt ? 'Complete os 7 dias e ganhe 10 minutos de conversa por voz com a Charlotte.' : 'Complete all 7 days and earn 10 minutes of voice conversation with Charlotte.'}
        </AppText>
      </Animated.View>
      </View>

      <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 24 }}>
        <PrimaryButton label={isPt ? 'Aceito o desafio' : 'I accept the challenge'} onPress={onAccept} busy={busy} />
      </View>
    </View>
  );
}

// ── Tela ────────────────────────────────────────────────────────────────────────
export default function WelcomeRoute() {
  const { profile } = useAuth();
  if (!profile) return <View style={{ flex: 1, backgroundColor: CREAM }} />;
  return welcomeV2Enabled(profile) ? <WelcomeScreen /> : <LegacyFinish />;
}

// Antes da abertura nova valer para todos (lib/welcome.ts): só conclui a configuração e vai para a tela inicial.
function LegacyFinish() {
  const { profile, refreshProfile } = useAuth();
  const doneRef = useRef(false);
  useEffect(() => {
    if (doneRef.current || !profile?.id) return;
    doneRef.current = true;
    (async () => {
      try {
        const update: Record<string, unknown> = { first_welcome_done: true };
        if (!profile.charlotte_level) update.charlotte_level = 'Novice';
        await supabase.from('charlotte_users').update(update).eq('id', profile.id);
        refreshProfile().catch(() => {});
      } catch {
        // Não crítico
      }
      router.replace('/(app)');
    })();
  }, [profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={{ flex: 1, backgroundColor: CREAM, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator color={INK} />
    </View>
  );
}

function WelcomeScreen() {
  const { profile, refreshProfile } = useAuth();
  const [step, setStep] = useState<Step>('hello');
  const [minutes, setMinutes] = useState<number>(DEFAULT_RHYTHM);
  const [speaking, setSpeaking] = useState(false);
  const [played, setPlayed] = useState(false);
  const [busy, setBusy] = useState(false);
  // Primeiros passos: resposta de "Quanto inglês você já sabe?" e acertos na checagem de 3 perguntas.
  const askLevel = prenoviceOnboardingEnabled(profile);
  const [levelAnswer, setLevelAnswer] = useState<LevelAnswer | null>(null);
  const [checkScore, setCheckScore] = useState<number | null>(null);
  const playerRef = useRef<AudioPlayer | null>(null);
  const voiceUri = useRef<string | number | null>(null);
  const doneRef = useRef(false);
  const name = firstName(profile?.name);

  useEffect(() => { track('welcome_step', { step }); }, [step]);

  const playVoice = useCallback((src: string | number) => {
    try {
      playerRef.current?.remove();
      const p = createAudioPlayer(typeof src === 'string' ? { uri: src } : src);
      playerRef.current = p;
      p.addListener('playbackStatusUpdate', st => { if (st.didJustFinish) setSpeaking(false); });
      setSpeaking(true);
      setPlayed(true);
      p.play();
    } catch { setSpeaking(false); }
  }, []);

  const stopVoice = useCallback(() => {
    try { playerRef.current?.pause(); playerRef.current?.remove(); } catch {}
    playerRef.current = null;
    setSpeaking(false);
  }, []);

  // Fala da Charlotte: com o nome se a geração chegar a tempo; senão a gravada.
  useEffect(() => {
    let alive = true;
    (async () => {
      const named = prefetchWelcomeVoice(profile?.name);
      await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' }).catch(() => {});
      await splashGate;
      const uri = await Promise.race([named, new Promise<null>(r => setTimeout(() => r(null), VOICE_WAIT_MS))]);
      if (!alive) return;
      const src: string | number = uri ?? (isPt ? WELCOME_FALLBACK_PT : WELCOME_FALLBACK_EN);
      voiceUri.current = src;
      track('welcome_voice', { named: !!uri });
      await new Promise(r => setTimeout(r, 350)); // deixa o texto entrar antes
      if (alive) playVoice(src);
    })();
    return () => { alive = false; stopVoice(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const leaveHello = useCallback(() => { stopVoice(); }, [stopVoice]);

  // Conclui a abertura: grava o ritmo, entra no desafio (se aceitou) e segue para o aviso de IA / 1ª lição.
  const finish = useCallback(async (accepted: boolean) => {
    if (doneRef.current || !profile?.id) return;
    doneRef.current = true;
    setBusy(true);
    stopVoice();
    const uid = profile.id;
    track('welcome_done', { accepted, minutes });
    // Primeiros passos: "Nada" vai para o PN01 (15% ficam no grupo de controle e vão para o N01, como antes);
    // "Não sei dizer" com menos de 2 acertos na checagem também vai para o PN01.
    let startFromZero = false;
    let group: 'prenovice' | 'control' | null = null;
    if (levelAnswer === 'nada') {
      group = profile.prenovice_group ?? (Math.random() < PRENOVICE_CONTROL_SHARE ? 'control' : 'prenovice');
      startFromZero = group === 'prenovice';
    } else if (levelAnswer === 'nao_sei') {
      startFromZero = (checkScore ?? 0) < 2;
    }
    if (levelAnswer) track('welcome_level_result', { answer: levelAnswer, group, startFromZero, checkScore });
    try {
      await saveRhythm(uid, minutes);
      await markFirstLessonPending(uid);
      if (accepted) await acceptStreakChallenge();
      const update: Record<string, unknown> = { first_welcome_done: true };
      if (!profile.charlotte_level) update.charlotte_level = 'Novice';
      if (levelAnswer) {
        update.onboarding_level_answer = levelAnswer;
        update.start_from_zero = startFromZero;
        if (group) update.prenovice_group = group;
      }
      // Desde 2026-10-14 o teste grátis de 7 dias é o da loja; conta nova entra na degustação.
      await supabase.from('charlotte_users').update(update).eq('id', uid);
      await refreshProfile().catch(() => {});
    } catch {
      // Não crítico
    }
    // Sem o aceite de IA (conta nova): o AuthGuard leva ao aviso, e dele a 1ª lição.
    const consent = await hasAiConsent(uid, profile.created_at).catch(() => false);
    const lesson = consent ? firstLessonRoute(profile.charlotte_level, { startFromZero, answer: levelAnswer }) : null;
    if (lesson) router.replace(lesson as any);
    else router.replace('/(app)');
  }, [profile?.id, profile?.charlotte_level, profile?.created_at, profile?.prenovice_group, minutes, refreshProfile, stopVoice, levelAnswer, checkScore]); // eslint-disable-line react-hooks/exhaustive-deps

  const skip = useCallback(() => { track('welcome_skip', { step }); finish(false); }, [finish, step]);

  // Voltar do Android: volta um passo; no primeiro, não sai da abertura.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 'plan') setStep('rhythm');
      else if (step === 'rhythm') setStep(askLevel ? 'level' : 'hello');
      else if (step === 'check') setStep('level');
      else if (step === 'level') setStep('hello');
      return true;
    });
    return () => sub.remove();
  }, [step, askLevel]);

  // A aula do PN01 começa a baixar assim que dá para saber que o aluno vai começar do zero.
  const prefetchPn01 = useCallback(() => {
    const a = getAula('pre-novice-01');
    if (a) prefetchAula(a).catch(() => {});
  }, []);
  const leaveLevel = useCallback(() => {
    if (!levelAnswer) return;
    track('welcome_level', { answer: levelAnswer });
    if (levelAnswer === 'nao_sei') { setStep('check'); return; }
    if (levelAnswer === 'nada') prefetchPn01();
    setStep('rhythm');
  }, [levelAnswer, prefetchPn01]);

  const dark = step === 'hello' || step === 'plan';
  return (
    <View style={{ flex: 1, backgroundColor: dark ? INK : CREAM }}>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
      {step === 'hello' && (
        <HelloStep
          name={name}
          speaking={speaking}
          played={played}
          onReplay={() => { if (voiceUri.current != null) playVoice(voiceUri.current); }}
          onNext={() => { leaveHello(); setStep(askLevel ? 'level' : 'rhythm'); }}
          onSkip={() => { leaveHello(); skip(); }}
        />
      )}
      {step === 'level' && (
        <LevelStep value={levelAnswer} onPick={setLevelAnswer} onBack={() => setStep('hello')} onNext={leaveLevel} />
      )}
      {step === 'check' && (
        <CheckStep onBack={() => setStep('level')} onDone={(n) => {
          setCheckScore(n);
          track('welcome_check', { correct: n });
          if (n < 2) prefetchPn01();
          setStep('rhythm');
        }} />
      )}
      {step === 'rhythm' && (
        <RhythmStep value={minutes} onPick={setMinutes} onBack={() => setStep(askLevel ? 'level' : 'hello')} onNext={() => setStep('plan')} />
      )}
      {step === 'plan' && (
        <PlanStep minutes={minutes} busy={busy} onBack={() => setStep('rhythm')} onAccept={() => finish(true)} />
      )}
    </View>
  );
}
