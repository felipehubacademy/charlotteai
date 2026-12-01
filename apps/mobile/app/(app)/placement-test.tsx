// app/(app)/placement-test.tsx
//
// Placement test — assigns Charlotte level: Novice / Inter / Advanced
// Adaptive 3-block logic:
//   Block 1 (5 q, vocab)       — if <4 correct → Novice (stop)
//   Block 2 (5 q, basic gram.) — if <4 correct → Novice
//   Block 3 (5 q, advanced)    — if >=3 correct → Advanced, else Inter

import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  View, TouchableOpacity, ScrollView,
  ActivityIndicator, Animated, Platform, Dimensions,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { usePaywallContext } from '@/lib/paywallContext';
import { getOffering, getTrialDays } from '@/lib/purchases';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ReportIssueButton } from '@/components/ui/ReportIssue';
import { useBottomInset } from '@/lib/useBottomInset';
import { StatusBar } from 'expo-status-bar';
import Constants from 'expo-constants';
import {
  Headphones, Play, Pause, ArrowRight, CheckCircle, XCircle,
} from 'phosphor-react-native';
import { QueizyWave } from '@/components/ui/QueizyWave';
import { AppText } from '@/components/ui/Text';
import CharlotteAvatar from '@/components/ui/CharlotteAvatar';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { systemIsPt } from '@/lib/systemLang';
import { useMessageAudioPlayer } from '@/hooks/useMessageAudioPlayer';
import { soundEngine } from '@/lib/soundEngine';
import { prenoviceOnboardingEnabled } from '@/lib/welcome';
import * as Haptics from '@/lib/hapticsGated';

const SCREEN_W     = Dimensions.get('window').width;
const API_BASE_URL = (Constants.expoConfig?.extra?.apiBaseUrl as string) ?? 'https://charlotte.hubacademybr.com';

// ── Palette ───────────────────────────────────────────────────────────────────
const C = {
  bg:        '#FAF7F0',
  card:      '#FFFFFF',
  navy:      '#16131F',
  navyMid:   '#4D4858',
  navyLight: '#8A8494',
  border:    'rgba(22,19,31,0.10)',
  green:     '#DCFF4A',
  greenDark: '#08804A',
  shadow: Platform.select({
    ios: {
      shadowColor: 'rgba(22,19,31,0.12)',
      shadowOpacity: 1,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
    },
    android: { elevation: 4 },
  }),
};

const LEVEL_TAG: Record<string, string> = {
  Novice:   'NOVICE',
  Inter:    'INTERMEDIATE',
  Advanced: 'ADVANCED',
};

// ── Question types ────────────────────────────────────────────────────────────
type GrammarQ = {
  kind: 'grammar';
  id: number;
  block: number;
  difficulty?: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
};

type ListeningQ = {
  kind: 'listening';
  id: number;
  block: number;
  forLevel: 'Inter' | 'Advanced';
  audioText: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation: string;
};

type AnyQuestion = GrammarQ | ListeningQ;

// ── Block 1 — Very Basic (vocab/translation) ──────────────────────────────────
const BLOCK1: GrammarQ[] = [
  {
    kind: 'grammar', id: 101, block: 1,
    question: 'Como se diz "casa" em inglês?',
    options: ['house', 'horse', 'mouse', 'noise'],
    correctIndex: 0,
    explanation: '"House" significa casa. "Horse" é cavalo.',
  },
  {
    kind: 'grammar', id: 102, block: 1,
    question: 'Qual palavra significa "obrigado" em inglês?',
    options: ['Sorry', 'Please', 'Thank you', 'Excuse me'],
    correctIndex: 2,
    explanation: '"Thank you" é a forma de agradecer em inglês.',
  },
  {
    kind: 'grammar', id: 103, block: 1,
    question: 'Qual é a cor do céu em inglês?',
    options: ['red', 'green', 'blue', 'yellow'],
    correctIndex: 2,
    explanation: '"Blue" significa azul — a cor do céu.',
  },
  {
    kind: 'grammar', id: 104, block: 1,
    question: 'Que número vem depois de "two" (dois)?',
    options: ['one', 'four', 'three', 'five'],
    correctIndex: 2,
    explanation: '"Three" é o número 3 — vem depois de "two" (2).',
  },
  {
    kind: 'grammar', id: 105, block: 1,
    question: 'Como se diz "bom dia" em inglês?',
    options: ['Good night', 'Good morning', 'Good afternoon', 'Goodbye'],
    correctIndex: 1,
    explanation: '"Good morning" é bom dia. "Good night" é boa noite.',
  },
];

// ── Block 2 — Novice/Intermediate (basic grammar) ─────────────────────────────
const BLOCK2: GrammarQ[] = [
  {
    kind: 'grammar', id: 201, block: 2,
    question: 'She ___ to school every day.',
    options: ['go', 'goes', 'going', 'gone'],
    correctIndex: 1,
    explanation: 'Com "she/he/it", usamos "goes" (simple present com -es).',
  },
  {
    kind: 'grammar', id: 202, block: 2,
    question: 'I ___ a student.',
    options: ['am', 'is', 'are', 'be'],
    correctIndex: 0,
    explanation: 'Com "I", o verbo "to be" é "am": I am a student.',
  },
  {
    kind: 'grammar', id: 203, block: 2,
    question: 'Yesterday, I ___ dinner at home.',
    options: ['eat', 'eats', 'eating', 'ate'],
    correctIndex: 3,
    explanation: '"Ate" é o passado de "eat". Yesterday indica passado simples.',
  },
  {
    kind: 'grammar', id: 204, block: 2,
    question: 'There ___ many people in the park.',
    options: ['is', 'are', 'was', 'am'],
    correctIndex: 1,
    explanation: '"People" é plural, então usamos "are": There are many people.',
  },
  {
    kind: 'grammar', id: 205, block: 2,
    question: 'How ___ books do you have?',
    options: ['much', 'more', 'many', 'most'],
    correctIndex: 2,
    explanation: '"Many" é usado com substantivos contáveis no plural, como "books".',
  },
];

// ── Listening questions (reused in Block 3) ───────────────────────────────────
const LISTENING_INTER: ListeningQ = {
  kind: 'listening', id: 20, block: 3, forLevel: 'Inter',
  audioText:
    "Hi, my name is Sarah. I moved to London about a year ago for work. " +
    "At first, I found it quite difficult to understand different accents, " +
    "but I've gotten much better over time. " +
    "My colleagues have been really helpful — they speak more slowly whenever I ask them to. " +
    "The hardest part is still understanding people on the phone, " +
    "because you can't see their lips or expressions.",
  prompt: 'According to Sarah, what has helped her most with understanding accents?',
  options: [
    'Taking extra English lessons after work',
    'Watching British TV shows with subtitles',
    'Her colleagues slowing down when she asks',
    'Living in London for more than two years',
  ],
  correctIndex: 2,
  explanation: 'Listen carefully to the audio and choose the best answer that matches what was said.',
};

const LISTENING_ADVANCED: ListeningQ = {
  kind: 'listening', id: 21, block: 3, forLevel: 'Advanced',
  audioText:
    "The recent surge in artificial intelligence adoption has sparked considerable debate among economists. " +
    "While proponents argue that automation will ultimately create more jobs than it displaces — " +
    "much as previous technological revolutions did — " +
    "critics contend that the pace of this transition is unprecedented. " +
    "The concern isn't merely about job losses, " +
    "but about whether workers can adapt quickly enough " +
    "to the demands of an increasingly automated economy.",
  prompt: 'What do critics specifically highlight as different about the current AI transition?',
  options: [
    'The total number of jobs that will be permanently eliminated',
    'The unprecedented speed at which the change is happening',
    'The absence of government regulation in the tech sector',
    'The fact that only low-skilled roles are at risk',
  ],
  correctIndex: 1,
  explanation: 'Listen carefully to the audio and choose the best answer that matches what was said.',
};

// ── Block 3 — Advanced (grammar, listening, grammar, listening, grammar) ───────
const BLOCK3: AnyQuestion[] = [
  {
    kind: 'grammar', id: 6, block: 3, difficulty: 'Advanced',
    question: 'A new bridge ___ across the river by the end of next year.',
    options: [
      'is going to build',
      'will have been built',
      'is going to be building',
      'will have built',
    ],
    correctIndex: 1,
    explanation: '"will have been built" — passive voice in the future perfect.',
  },
  LISTENING_INTER,
  {
    kind: 'grammar', id: 8, block: 3, difficulty: 'Expert',
    question: 'Not until the final results were announced ___ how close the election had been.',
    options: [
      'the public realized',
      'did the public realize',
      'the public did realize',
      'realized the public',
    ],
    correctIndex: 1,
    explanation: '"did the public realize" — inverted word order after negative adverbial "not until".',
  },
  LISTENING_ADVANCED,
  {
    kind: 'grammar', id: 10, block: 3, difficulty: 'Expert',
    question: 'Scarcely ___ the building when the fire alarm went off.',
    options: ['we had entered', 'had we entered', 'we entered', 'did we enter'],
    correctIndex: 1,
    explanation: '"had we entered" — subject-auxiliary inversion required after "scarcely".',
  },
];

// ── Level logic ───────────────────────────────────────────────────────────────
type Level = 'Novice' | 'Inter' | 'Advanced';

function computeLevel(
  block1Correct: number,
  block2Correct: number,
  block3Correct: number,
): Level {
  if (block1Correct < 4) return 'Novice';
  if (block2Correct < 4) return 'Novice';
  if (block3Correct >= 3) return 'Advanced';
  return 'Inter';
}

// Chrome do resultado = idioma do DEVICE (pt/en por campo). O conteúdo
// pedagógico (questões/explicações) NÃO é alterado — só esta tela de resumo.
type Loc = { pt: string; en: string };
const LEVEL_META: Record<Level, {
  label: string; tagline: Loc; description: Loc; charlotteMessage: Loc;
}> = {
  Novice: {
    label: 'Novice',
    tagline: {
      pt: 'Você está começando sua jornada!',
      en: 'You’re starting your journey!',
    },
    description: {
      pt: 'Sem problema — todo expert já foi iniciante. Vou te guiar passo a passo, com conversas simples e as bases que você precisa para evoluir com confiança.',
      en: 'No worries — every expert was once a beginner. I’ll guide you step by step, with simple conversations and the foundations you need to grow with confidence.',
    },
    charlotteMessage: {
      pt: 'Estou aqui para te apoiar em cada etapa. Vamos juntos!',
      en: 'I’m here to support you every step of the way. Let’s do this together!',
    },
  },
  Inter: {
    label: 'Intermediate',
    tagline: {
      pt: 'Você tem uma base sólida!',
      en: 'You have a solid foundation!',
    },
    description: {
      pt: 'Seu inglês é funcional — agora vamos além. Vou te desafiar com conversas reais, gramática mais complexa e as nuances que separam o bom do fluente.',
      en: "Your English is functional — now let's take it further. I'll challenge you with real conversations, complex grammar, and the nuances that separate good from fluent.",
    },
    charlotteMessage: {
      pt: 'Mal posso esperar para levar seu inglês ao próximo nível. Vamos!',
      en: "I can't wait to push your English to the next level. Let's go!",
    },
  },
  Advanced: {
    label: 'Advanced',
    tagline: {
      pt: 'Seu inglês é impressionante!',
      en: 'Your English is impressive!',
    },
    description: {
      pt: 'Você está operando em alto nível. Vou te engajar em discussões sofisticadas, afiar suas nuances e ajudar você a alcançar a fluência quase nativa que busca.',
      en: "You're operating at a high level. I'll engage you in sophisticated discussions, sharpen your nuances, and help you reach that native-like fluency you're after.",
    },
    charlotteMessage: {
      pt: 'Vamos ter conversas de verdade — estou animada para trabalhar com você.',
      en: "Let's have some real conversations — I'm excited to work with you.",
    },
  },
};

// ── Main component ────────────────────────────────────────────────────────────
type Phase = 'intro' | 'test' | 'saving' | 'result';
type BlockNum = 1 | 2 | 3;

export default function PlacementTestScreen() {
  const { session, refreshProfile, profile, isTaster } = useAuth();
  // Degustação: o teste é livre; a oferta vem depois do resultado ("seguir no nível certo"), não antes.
  const { openPaywall } = usePaywallContext();
  const { toggle: toggleAudio, playingMessageId, stop: stopAudio } = useMessageAudioPlayer();

  const firstName = (profile?.name ?? '').split(' ')[0] || (systemIsPt ? 'você' : 'you');

  const insets = useSafeAreaInsets();

  const bottomInset = useBottomInset();

  // Reset contador Tier 4 ao iniciar o teste
  useEffect(() => { soundEngine.resetStreak(); }, []);

  // `direct=1` (vindo do pop da Home ou do "Refazer teste" no perfil): o usuário
  // JÁ escolheu fazer o teste, então pulamos o IntroScreen e vamos direto às
  // questões — sem repetir o chooser "Descobrir meu nível / Começar do zero".
  const { direct } = useLocalSearchParams<{ direct?: string }>();
  const startDirect = direct === '1';

  // Primeiros passos (docs/pre-novice-proposta.md, seção 4): "Começar do zero" e 0 a 2 acertos no 1º bloco
  // levam aos Primeiros passos (start_from_zero), e o 1º bloco ganha a opção "Não sei".
  const preNovice = prenoviceOnboardingEnabled(profile) || !!profile?.start_from_zero;
  const [startFromZero, setStartFromZero] = useState(false);
  const [phase, setPhase]         = useState<Phase>(startDirect ? 'test' : 'intro');
  const [block, setBlock]         = useState<BlockNum>(1);
  const [blockQuestions, setBlockQuestions] = useState<AnyQuestion[]>(BLOCK1);
  const [qIndex, setQIndex]       = useState(0);
  const [selected, setSelected]   = useState<number | null>(null);
  const [locked, setLocked]       = useState(false);
  const [verified, setVerified]   = useState(false);
  const [answers, setAnswers]     = useState<{ block: BlockNum; idx: number; correct: boolean }[]>([]);
  const [level, setLevel]         = useState<Level>('Novice');
  const [saveError, setSaveError] = useState<string | null>(null);

  const [audioUri, setAudioUri]         = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const LISTEN_ID = 'placement-listen';
  const isPlaying  = playingMessageId === LISTEN_ID;

  const slideAnim    = useRef(new Animated.Value(0)).current;
  const feedbackAnim = useRef(new Animated.Value(0)).current;

  const slideIn = useCallback((fromRight = true) => {
    slideAnim.setValue(fromRight ? SCREEN_W : -SCREEN_W);
    Animated.spring(slideAnim, { toValue: 0, friction: 8, tension: 55, useNativeDriver: true }).start();
  }, [slideAnim]);

  const handleSkipToNovice = () => {
    setLevel('Novice');
    setStartFromZero(preNovice);
    setPhase('saving');
    saveResult('Novice', preNovice);
  };

  const handleStart = () => {
    setBlock(1);
    setBlockQuestions(BLOCK1);
    setQIndex(0);
    setAnswers([]);
    setSelected(null);
    setLocked(false);
    setVerified(false);
    setPhase('test');
    slideIn();
  };

  // Entrada animada da 1ª questão quando pulamos o intro (direct=1).
  useEffect(() => {
    if (startDirect) slideIn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Static pre-generated audio hosted on Vercel — instant load, no TTS call at runtime
  const STATIC_AUDIO: Record<number, string> = {
    20: `${API_BASE_URL}/audio/placement_inter.mp3`,
    21: `${API_BASE_URL}/audio/placement_advanced.mp3`,
  };

  useEffect(() => {
    if (phase !== 'test') return;
    // Sempre para o áudio da questão anterior ao trocar de questão/página —
    // inclusive quando a próxima questão NÃO é de listening (senão o áudio
    // continuava tocando após avançar).
    stopAudio();
    const q = blockQuestions[qIndex];
    if (!q || q.kind !== 'listening') {
      setAudioUri(null);
      return;
    }
    const uri = STATIC_AUDIO[q.id] ?? null;
    setAudioUri(uri);
    setAudioLoading(false);
  }, [phase, qIndex, blockQuestions]);

  // Select only — no auto-advance (Duolingo style)
  const handleSelect = (idx: number) => {
    if (locked) return;
    setSelected(idx);
  };

  // Verificar — lock selection and show feedback panel
  const handleVerify = () => {
    if (selected === null) return;
    setLocked(true);
    setVerified(true);
    const isCorrect = selected === currentQ.correctIndex;
    if (isCorrect) {
      soundEngine.play('answer_correct');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else {
      soundEngine.play('answer_wrong');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
    Animated.spring(feedbackAnim, { toValue: 1, friction: 8, tension: 60, useNativeDriver: true }).start();
  };

  // handleNext — record answer then advance through blocks
  const handleNext = () => {
    // Para o áudio da questão atual imediatamente ao avançar (não espera a
    // animação de saída, que levava ~350ms com o áudio ainda tocando).
    stopAudio();
    const currentBlock = block;
    const currentBlockQuestions = blockQuestions;
    const isCorrect = selected !== null && selected === currentQ.correctIndex;
    const newAnswers = [...answers, { block: currentBlock, idx: qIndex, correct: isCorrect }];

    Animated.timing(feedbackAnim, { toValue: 0, duration: 150, useNativeDriver: true }).start(() => {
      setVerified(false);
      setLocked(false);

      const isLastInBlock = qIndex + 1 >= currentBlockQuestions.length;

      if (!isLastInBlock) {
        // Advance to next question in same block
        setAnswers(newAnswers);
        Animated.timing(slideAnim, { toValue: -SCREEN_W, duration: 200, useNativeDriver: true }).start(() => {
          setSelected(null);
          setQIndex(qIndex + 1);
          slideIn(true);
        });
        return;
      }

      // Block ended — count correct answers for this block
      const blockCorrect = newAnswers.filter(a => a.block === currentBlock && a.correct).length;

      if (currentBlock === 1) {
        if (blockCorrect < 4) {
          // Early exit — Novice (com 0 a 2 acertos, pelos Primeiros passos)
          finalize(newAnswers, 'Novice', preNovice && blockCorrect <= 2);
        } else {
          // Advance to Block 2
          setAnswers(newAnswers);
          Animated.timing(slideAnim, { toValue: -SCREEN_W, duration: 200, useNativeDriver: true }).start(() => {
            setSelected(null);
            setBlock(2);
            setBlockQuestions(BLOCK2);
            setQIndex(0);
            slideIn(true);
          });
        }
        return;
      }

      if (currentBlock === 2) {
        if (blockCorrect < 4) {
          finalize(newAnswers, 'Novice');
        } else {
          // Advance to Block 3
          setAnswers(newAnswers);
          Animated.timing(slideAnim, { toValue: -SCREEN_W, duration: 200, useNativeDriver: true }).start(() => {
            setSelected(null);
            setBlock(3);
            setBlockQuestions(BLOCK3);
            setQIndex(0);
            slideIn(true);
          });
        }
        return;
      }

      // Block 3 ended
      const block3Correct = newAnswers.filter(a => a.block === 3 && a.correct).length;
      const finalLevel: Level = block3Correct >= 3 ? 'Advanced' : 'Inter';
      finalize(newAnswers, finalLevel);
    });
  };

  const finalize = (
    finalAnswers: { block: BlockNum; idx: number; correct: boolean }[],
    finalLevel: Level,
    zero = false,
  ) => {
    setLevel(finalLevel);
    setStartFromZero(zero);
    setAnswers(finalAnswers);
    setPhase('saving');
    saveResult(finalLevel, zero);
  };

  const saveResult = async (assignedLevel: Level, zero = false) => {
    setSaveError(null);
    try {
      const userId = session?.user?.id;
      if (!userId) throw new Error('Not authenticated');
      // Fase 1: placement é opcional e roda DEPOIS do onboarding, então o
      // trial já foi iniciado no charlotte-intro. Aqui só definimos o nível
      // e marcamos o placement como feito (para de oferecer o pop na Home).
      const { error } = await supabase
        .from('charlotte_users')
        .update({
          charlotte_level:     assignedLevel,
          placement_test_done: true,
          // Correção de rota: o teste decide se a pessoa começa pelos Primeiros passos.
          ...(preNovice ? { start_from_zero: zero } : {}),
        })
        .eq('id', userId);
      if (error) throw error;

      // Placement skips: registra niveis pulados pra destravar cascade
      // (todas units acessiveis, sem marcar como done — aluno ainda pode
      //  voltar e ganhar XP fazendo de verdade).
      const skipped: Array<{ user_id: string; level: 'Novice' | 'Inter' }> = [];
      if (assignedLevel === 'Inter')    skipped.push({ user_id: userId, level: 'Novice' });
      if (assignedLevel === 'Advanced') {
        skipped.push({ user_id: userId, level: 'Novice' });
        skipped.push({ user_id: userId, level: 'Inter' });
      }
      if (skipped.length > 0) {
        const { error: skipErr } = await supabase
          .from('placement_skips')
          .upsert(skipped, { onConflict: 'user_id,level', ignoreDuplicates: true });
        if (skipErr) console.warn('[PlacementTest] placement_skips error:', skipErr);
      }

      // O teste de nível não manda e-mail (antes mandava "seu teste gratuito está ativo" a cada teste feito).

      // Do NOT call refreshProfile() here — it would trigger AuthGuard
      // (placement_test_done: true && !first_welcome_done → charlotte-intro)
      // before the ResultScreen has a chance to render.
      // refreshProfile is called in onFinish, after the user reads the result.
      setPhase('result');
    } catch (e: any) {
      console.error('[PlacementTest] save error:', e);
      setSaveError(systemIsPt ? 'Erro ao salvar resultado. Seu nível foi definido localmente.' : 'Error saving result. Your level was set locally.');
      setPhase('result');
    }
  };

  if (phase === 'intro')  return <IntroScreen firstName={firstName} onStart={handleStart} onSkip={handleSkipToNovice} />;
  if (phase === 'saving') return <SavingScreen />;
  if (phase === 'result') return (
    <ResultScreen
      level={level}
      startFromZero={startFromZero}
      firstName={firstName}
      saveError={saveError}
      offer={isTaster}
      onOffer={() => {
        router.replace('/(app)/(tabs)');
        refreshProfile().catch(() => {}).finally(() => openPaywall('placement'));
      }}
      onFinish={() => {
        // Navigate first, then refresh profile in background.
        // Fase 1: vindo do pop da Home ou do "Refazer teste" (direct=1), o
        // usuário JÁ passou pelas boas-vindas → volta direto pra Home (não
        // replay do charlotte-intro). Fallback legado: charlotte-intro.
        // Primeiros passos: segue direto para a aula do PN01.
        if (startFromZero) router.replace({ pathname: '/(app)/aula', params: { id: 'pre-novice-01' } } as any);
        else router.replace(startDirect ? '/(app)/(tabs)' : '/(app)/charlotte-intro');
        refreshProfile().catch(() => {});
      }}
    />
  );

  const currentQ = blockQuestions[qIndex];
  if (!currentQ) return null;

  const progress = (qIndex + 1) / blockQuestions.length;
  const currentIsCorrect = selected !== null && selected === currentQ.correctIndex;
  const feedbackTranslateY = feedbackAnim.interpolate({ inputRange: [0, 1], outputRange: [300, 0] });

  // Charlotte instruction bubble text per block/kind
  let instructionText: string;
  if (block === 1) {
    instructionText = 'Escolha a alternativa correta.';
  } else if (block === 2) {
    instructionText = 'Complete a frase corretamente.';
  } else if (currentQ.kind === 'listening') {
    instructionText = 'Listen to the audio and choose the best answer.';
  } else {
    instructionText = 'Choose the correct option to complete the sentence.';
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top']}>

      {/* Progress header */}
      <View style={{ paddingHorizontal: 24, paddingTop: 16, paddingBottom: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <AppText style={{ fontSize: 11, fontWeight: '700', color: C.navyLight, letterSpacing: 0.5 }}>
            {systemIsPt ? `Etapa ${block} de 3` : `Step ${block} of 3`}
          </AppText>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <AppText style={{ fontSize: 11, fontWeight: '600', color: C.navyLight }}>
              {`${qIndex + 1} / ${blockQuestions.length}`}
            </AppText>
            {/* Reportar problema nesta pergunta. */}
            <ReportIssueButton
              kind="grammar" size={18}
              getContext={() => ({ screen: 'placement', activity: `block_${block}`, stepIdx: qIndex,
                exercise: currentQ as unknown as Record<string, unknown>,
                userAnswer: selected !== null ? String(currentQ?.options?.[selected] ?? selected) : null })}
            />
          </View>
        </View>
        <QueizyWave progress={progress} height={14} strokeWidth={4} />
      </View>

      {/* Scrollable content */}
      <Animated.View style={{ flex: 1, transform: [{ translateX: slideAnim }] }}>
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 16, paddingBottom: verified ? 280 : 16 }}
          showsVerticalScrollIndicator={false}
        >
          {/* Charlotte instruction */}
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 0, marginBottom: 28 }}>
            <CharlotteAvatar size="sm" />
            <View style={{
              width: 0, height: 0,
              borderTopWidth: 5, borderTopColor: 'transparent',
              borderBottomWidth: 5, borderBottomColor: 'transparent',
              borderRightWidth: 7, borderRightColor: C.card,
              marginTop: 10, marginLeft: 4,
            }} />
            <View style={{
              flex: 1, backgroundColor: C.card,
              borderRadius: 18, borderTopLeftRadius: 4,
              paddingHorizontal: 16, paddingVertical: 12,
            }}>
              <AppText style={{ fontSize: 14, color: C.navy, fontWeight: '700', lineHeight: 20 }}>
                {instructionText}
              </AppText>
            </View>
          </View>

          {/* Listening audio player */}
          {currentQ.kind === 'listening' && (
            <View style={{
              flexDirection: 'row', alignItems: 'center',
              backgroundColor: C.navy, borderRadius: 14,
              paddingHorizontal: 16, paddingVertical: 12,
              marginBottom: 20, gap: 12,
            }}>
              <Headphones size={16} color={C.green} weight="duotone" />
              <AppText style={{ flex: 1, fontSize: 13, fontWeight: '600', color: 'rgba(255,255,255,0.65)' }}>
                {isPlaying ? (systemIsPt ? 'Tocando…' : 'Playing…') : (systemIsPt ? 'Toque para ouvir' : 'Tap to listen')}
              </AppText>
              {audioLoading ? (
                <ActivityIndicator size="small" color={C.green} />
              ) : (
                <TouchableOpacity
                  onPress={() => audioUri && toggleAudio(LISTEN_ID, audioUri)}
                  activeOpacity={0.8}
                  disabled={!audioUri}
                  style={{
                    width: 36, height: 36, borderRadius: 18,
                    backgroundColor: C.green,
                    alignItems: 'center', justifyContent: 'center',
                    opacity: audioUri ? 1 : 0.4,
                  }}
                >
                  {isPlaying
                    ? <Pause size={16} color={C.navy} weight="fill" />
                    : <Play  size={16} color={C.navy} weight="fill" />}
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Question — large and prominent */}
          <AppText display style={{ fontSize: 26, fontWeight: '800', color: C.navy, lineHeight: 32, marginBottom: 28 }}>
            {currentQ.kind === 'grammar' ? currentQ.question : currentQ.prompt}
          </AppText>

          {/* Options */}
          <OptionList
            options={currentQ.options}
            selected={selected}
            locked={locked}
            correctIndex={currentQ.correctIndex}
            onSelect={handleSelect}
          />
          {/* Primeiros passos: no 1º bloco, quem não sabe não precisa chutar. */}
          {preNovice && block === 1 && (
            <TouchableOpacity onPress={() => handleSelect(-1)} disabled={locked} activeOpacity={0.75}
              style={{ marginTop: 10, paddingVertical: 14, alignItems: 'center', borderRadius: 14, borderWidth: 2,
                borderColor: selected === -1 ? C.navy : 'transparent', backgroundColor: selected === -1 && !locked ? '#F1FFB8' : 'transparent' }}>
              <AppText style={{ fontSize: 15, fontWeight: '700', color: C.navyMid }}>{systemIsPt ? 'Não sei' : "I don't know"}</AppText>
            </TouchableOpacity>
          )}

        </ScrollView>
      </Animated.View>

      {/* Verificar button — fixed above bottom safe area */}
      {!verified && (
        <View style={{ paddingHorizontal: 24, paddingBottom: bottomInset + 16, paddingTop: 12, backgroundColor: C.bg }}>
          <TouchableOpacity
            onPress={handleVerify}
            disabled={selected === null}
            activeOpacity={0.85}
            style={{
              backgroundColor: selected !== null ? C.navy : 'rgba(22,19,31,0.08)',
              borderRadius: 16, paddingVertical: 16,
              alignItems: 'center',
            }}
          >
            <AppText style={{ fontSize: 15, fontWeight: '800', color: selected !== null ? '#FFFFFF' : C.navyLight }}>
              {systemIsPt ? 'Verificar' : 'Check'}
            </AppText>
          </TouchableOpacity>
        </View>
      )}

      {/* Feedback panel — slides up from bottom */}
      {verified && (
        <Animated.View style={{
          position: 'absolute', bottom: 0, left: 0, right: 0,
          backgroundColor: currentIsCorrect ? '#F1FFB8' : '#FFEEF4',
          borderTopLeftRadius: 24, borderTopRightRadius: 24,
          borderTopWidth: 1,
          borderColor: currentIsCorrect ? '#DCFF4A40' : '#D12A6440',
          paddingHorizontal: 24, paddingTop: 24,
          paddingBottom: bottomInset + 20,
          transform: [{ translateY: feedbackTranslateY }],
        }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            {currentIsCorrect
              ? <CheckCircle size={24} color={C.greenDark} weight="fill" />
              : <XCircle    size={24} color="#D12A64"     weight="fill" />}
            <AppText style={{
              fontSize: 17, fontWeight: '800',
              color: currentIsCorrect ? C.greenDark : '#D12A64',
            }}>
              {currentIsCorrect ? (systemIsPt ? 'Correto!' : 'Correct!') : (systemIsPt ? 'Não foi dessa vez' : 'Not this time')}
            </AppText>
          </View>
          {!currentIsCorrect && (
            <AppText style={{ fontSize: 13, color: '#D12A64', marginBottom: 8 }}>
              {`${systemIsPt ? 'Resposta certa' : 'Correct answer'}: "${currentQ.options[currentQ.correctIndex]}"`}
            </AppText>
          )}
          <AppText style={{
            fontSize: 13,
            color: currentIsCorrect ? C.greenDark : '#D12A64',
            marginBottom: 16,
            lineHeight: 19,
          }}>
            {currentQ.explanation}
          </AppText>
          <TouchableOpacity
            onPress={handleNext}
            activeOpacity={0.85}
            style={{
              backgroundColor: currentIsCorrect ? C.greenDark : '#D12A64',
              borderRadius: 16, paddingVertical: 16, alignItems: 'center',
            }}
          >
            <AppText style={{ fontSize: 15, fontWeight: '800', color: '#FFFFFF' }}>
              {systemIsPt ? 'Próxima →' : 'Next →'}
            </AppText>
          </TouchableOpacity>
        </Animated.View>
      )}

    </SafeAreaView>
  );
}


// ── Option list ───────────────────────────────────────────────────────────────

function OptionList({
  options, selected, locked, correctIndex, onSelect,
}: {
  options: string[];
  selected: number | null;
  locked: boolean;
  correctIndex: number;
  onSelect: (idx: number) => void;
}) {
  return (
    <View style={{ gap: 10 }}>
      {options.map((option, idx) => {
        const isSelected = selected === idx;
        const isCorrect  = idx === correctIndex;

        let borderColor = C.border;
        let bgColor = C.card;
        if (locked) {
          if (isCorrect)                    { borderColor = C.greenDark; bgColor = 'rgba(8,128,74,0.08)'; }
          else if (isSelected && !isCorrect){ borderColor = '#D12A64';   bgColor = 'rgba(255,79,139,0.06)'; }
        } else {
          if (isSelected) { borderColor = C.navy; bgColor = '#F1FFB8'; }
        }

        return (
          <TouchableOpacity
            key={idx}
            onPress={() => onSelect(idx)}
            activeOpacity={locked ? 1 : 0.75}
            style={{
              borderRadius: 14, borderWidth: 2,
              borderColor, backgroundColor: bgColor,
              paddingHorizontal: 16, paddingVertical: 16,
              alignItems: 'center',
            }}
          >
            <AppText style={{ fontSize: 16, fontWeight: '600', color: C.navy, textAlign: 'center', lineHeight: 22 }}>
              {option}
            </AppText>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// ── Intro screen ──────────────────────────────────────────────────────────────

function IntroScreen({ firstName, onStart, onSkip }: { firstName: string; onStart: () => void; onSkip: () => void }) {
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const pulse1   = useRef(new Animated.Value(1)).current;
  const pulse2   = useRef(new Animated.Value(1)).current;
  const bubbleY  = useRef(new Animated.Value(12)).current;
  const bubbleO  = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(fadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }).start();

    // Pulse rings around avatar
    const ring = (anim: Animated.Value, delay: number) =>
      Animated.loop(Animated.sequence([
        Animated.delay(delay),
        Animated.timing(anim, { toValue: 1.15, duration: 1000, useNativeDriver: true }),
        Animated.timing(anim, { toValue: 1,    duration: 1000, useNativeDriver: true }),
      ]));
    ring(pulse1, 0).start();
    ring(pulse2, 500).start();

    // Speech bubble entrance
    Animated.parallel([
      Animated.timing(bubbleO, { toValue: 1, duration: 380, delay: 350, useNativeDriver: true }),
      Animated.timing(bubbleY, { toValue: 0, duration: 380, delay: 350, useNativeDriver: true }),
    ]).start();
  }, []);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'bottom']}>
      <Animated.View style={{
        flex: 1, opacity: fadeAnim,
        justifyContent: 'center', alignItems: 'center',
        paddingHorizontal: 32, paddingVertical: 40,
      }}>

        {/* Avatar with pulse rings */}
        <View style={{ alignItems: 'center', justifyContent: 'center', marginBottom: 32 }}>
          <Animated.View style={{
            position: 'absolute',
            width: 152, height: 152, borderRadius: 76,
            backgroundColor: 'rgba(220,255,74,0.08)',
            transform: [{ scale: pulse1 }],
          }} />
          <Animated.View style={{
            position: 'absolute',
            width: 124, height: 124, borderRadius: 62,
            backgroundColor: 'rgba(220,255,74,0.13)',
            transform: [{ scale: pulse2 }],
          }} />
          <CharlotteAvatar size="xxl" />
        </View>

        {/* Charlotte speech bubble */}
        <Animated.View style={{
          opacity: bubbleO,
          transform: [{ translateY: bubbleY }],
          width: '100%', marginBottom: 36,
        }}>
          {/* Bubble tail pointing up to avatar */}
          <View style={{
            alignSelf: 'center',
            width: 0, height: 0,
            borderLeftWidth: 10, borderLeftColor: 'transparent',
            borderRightWidth: 10, borderRightColor: 'transparent',
            borderBottomWidth: 12, borderBottomColor: C.navy,
            marginBottom: -1,
          }} />
          <View style={{
            backgroundColor: C.navy, borderRadius: 20,
            paddingHorizontal: 22, paddingVertical: 20,
            ...C.shadow,
          }}>
            <AppText style={{
              fontSize: 11, fontWeight: '800', color: C.green,
              letterSpacing: 0.8, marginBottom: 10,
            }}>
              CHARLOTTE
            </AppText>
            <AppText style={{ fontSize: 17, color: '#FFFFFF', lineHeight: 26, fontWeight: '500' }}>
              {systemIsPt ? `Olá, ${firstName}! Qual é o seu nível de inglês?` : `Hi, ${firstName}! What’s your English level?`}
            </AppText>
            <AppText style={{ fontSize: 15, color: 'rgba(255,255,255,0.65)', lineHeight: 23, marginTop: 8 }}>
              {systemIsPt
                ? 'Me responde algumas questões rápidas e eu adapto as conversas e o conteúdo ao seu nível.'
                : 'Answer a few quick questions and I’ll adapt the conversations and content to your level.'}
            </AppText>
          </View>
        </Animated.View>

        {/* CTAs */}
        <View style={{ width: '100%', gap: 12 }}>

          {/* Primário — fazer o teste */}
          <TouchableOpacity
            onPress={onStart}
            activeOpacity={0.85}
            style={{
              backgroundColor: C.green, borderRadius: 16,
              paddingVertical: 18, width: '100%',
              alignItems: 'center', justifyContent: 'center',
              overflow: 'visible',
            }}
          >
            {/* Badge RECOMENDADO — vaza fora do botão no canto superior direito */}
            <View style={{
              position: 'absolute', top: -13, right: -4,
              backgroundColor: C.navy,
              borderRadius: 6, paddingHorizontal: 9, paddingVertical: 4,
            }}>
              <AppText style={{ fontSize: 10, fontWeight: '800', color: C.green, letterSpacing: 0.6 }}>
                {systemIsPt ? 'RECOMENDADO' : 'RECOMMENDED'}
              </AppText>
            </View>
            <AppText style={{ fontSize: 16, fontWeight: '800', color: C.navy }}>{systemIsPt ? 'Descobrir meu nível' : 'Find my level'}</AppText>
          </TouchableOpacity>

          {/* Secundário — começar do zero */}
          <TouchableOpacity
            onPress={onSkip}
            activeOpacity={0.85}
            style={{
              borderRadius: 16, paddingVertical: 16, width: '100%',
              borderWidth: 2, borderColor: 'rgba(22,19,31,0.15)',
              alignItems: 'center',
            }}
          >
            <AppText style={{ fontSize: 15, fontWeight: '700', color: C.navyMid }}>
              {systemIsPt ? 'Começar do zero' : 'Start from scratch'}
            </AppText>
          </TouchableOpacity>

        </View>

      </Animated.View>
    </SafeAreaView>
  );
}

// ── Saving screen ─────────────────────────────────────────────────────────────

function SavingScreen() {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' }}>
      <CharlotteAvatar size="xl" />
      <ActivityIndicator size="large" color={C.navy} style={{ marginTop: 24 }} />
      <AppText style={{ marginTop: 14, fontSize: 15, color: C.navyMid, fontWeight: '500' }}>
        {systemIsPt ? 'Calculando seu nível...' : 'Calculating your level...'}
      </AppText>
    </SafeAreaView>
  );
}

// ── Result screen ──────────────────────────────────────────────────────────────

function ResultScreen({
  level, firstName, saveError, onFinish, offer, onOffer, startFromZero,
}: {
  level: Level; firstName: string; saveError: string | null; onFinish: () => void;
  /** Vai começar pelos Primeiros passos (as palavras do primeiro dia antes do Novice). */
  startFromZero?: boolean;
  /** Degustação: o botão principal leva à oferta dos 7 dias grátis; "Agora não" segue na degustação. */
  offer?: boolean; onOffer?: () => void;
}) {
  const meta   = LEVEL_META[level];
  const insets = useSafeAreaInsets();
  const bottomInset = useBottomInset();
  const L: 'pt' | 'en' = systemIsPt ? 'pt' : 'en'; // resultado no idioma do device

  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(anim, { toValue: 1, duration: 480, delay: 80, useNativeDriver: true }).start();
  }, []);
  const translateY = anim.interpolate({ inputRange: [0, 1], outputRange: [24, 0] });
  // Dias de teste grátis a que a pessoa tem direito (quem já usou o teste na loja não ganha de novo).
  const [trial, setTrial] = useState(0);
  useEffect(() => {
    if (!offer) return;
    let alive = true;
    getOffering().then(o => (o ? getTrialDays(o.availablePackages) : {} as Record<string, number>))
      .then(t => { if (alive) setTrial(Math.max(0, ...Object.values(t))); }).catch(() => {});
    return () => { alive = false; };
  }, [offer]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.navy }} edges={['top']}>
      <StatusBar style="light" />
      <Animated.View style={{ flex: 1, opacity: anim, transform: [{ translateY }] }}>

        {/* Navy hero — compact, avatar + level + tagline */}
        <View style={{ alignItems: 'center', paddingTop: 32, paddingBottom: 28, paddingHorizontal: 28 }}>
          <CharlotteAvatar size="xl" />
          <View style={{
            marginTop: 16, backgroundColor: 'rgba(220,255,74,0.15)',
            borderRadius: 100, paddingHorizontal: 18, paddingVertical: 6,
            borderWidth: 1, borderColor: 'rgba(220,255,74,0.3)',
          }}>
            <AppText style={{ fontSize: 10, fontWeight: '900', color: C.green, letterSpacing: 2 }}>
              {startFromZero ? (L === 'pt' ? 'PRIMEIROS PASSOS' : 'FIRST STEPS') : LEVEL_TAG[level]}
            </AppText>
          </View>
          <AppText display style={{ fontSize: 20, fontWeight: '800', color: '#FFFFFF', textAlign: 'center', lineHeight: 28, marginTop: 12 }}>
            {startFromZero
              ? (L === 'pt' ? 'Vamos começar do começo!' : "Let's start from the very beginning!")
              : meta.tagline[L]}
          </AppText>
        </View>

        {/* White sheet */}
        <View style={{ flex: 1, backgroundColor: C.card, borderTopLeftRadius: 28, borderTopRightRadius: 28 }}>
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{
              paddingHorizontal: 28, paddingTop: 28,
              paddingBottom: bottomInset + 16,
              flexGrow: 1,
            }}
          >
            <AppText style={{ fontSize: 15, color: C.navyMid, lineHeight: 24, marginBottom: 24 }}>
              {startFromZero
                ? (L === 'pt'
                  ? 'Você vai começar pelos Primeiros passos: aulas curtas em vídeo com as palavras do dia a dia, sem pressa. Depois do PN05, o Novice abre.'
                  : "You'll start with First Steps: short video lessons with everyday words, at your own pace. After PN05, Novice opens.")
                : meta.description[L]}
            </AppText>

            {/* Charlotte quote */}
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 0 }}>
              <CharlotteAvatar size="sm" />
              <View style={{
                width: 0, height: 0,
                borderTopWidth: 5, borderTopColor: 'transparent',
                borderBottomWidth: 5, borderBottomColor: 'transparent',
                borderRightWidth: 7, borderRightColor: 'rgba(22,19,31,0.08)',
                marginTop: 10, marginLeft: 2,
              }} />
              <View style={{
                flex: 1, backgroundColor: 'rgba(22,19,31,0.06)',
                borderRadius: 14, borderTopLeftRadius: 4,
                paddingHorizontal: 14, paddingVertical: 12,
              }}>
                <AppText style={{ fontSize: 14, color: C.navy, fontStyle: 'italic', lineHeight: 22 }}>
                  "{meta.charlotteMessage[L]}"
                </AppText>
              </View>
            </View>

            {saveError && (
              <View style={{
                backgroundColor: 'rgba(255,79,139,0.07)', borderRadius: 12,
                borderWidth: 1, borderColor: 'rgba(255,79,139,0.2)',
                padding: 12, marginTop: 20,
              }}>
                <AppText style={{ fontSize: 13, color: '#D12A64', textAlign: 'center', lineHeight: 20 }}>
                  {saveError}
                </AppText>
              </View>
            )}

            <View style={{ height: 32 }} />

            {/* CTA */}
            {offer && (
              <AppText style={{ fontSize: 15, fontWeight: '700', color: C.navy, textAlign: 'center', lineHeight: 22, marginBottom: 14 }}>
                {systemIsPt
                  ? `Seu nível é ${level}. ${trial ? `Comece os ${trial} dias grátis` : 'Assine'} para seguir sua trilha no nível certo.`
                  : `Your level is ${level}. ${trial ? `Start your ${trial}-day free trial` : 'Subscribe'} to follow your path at the right level.`}
              </AppText>
            )}
            <TouchableOpacity
              onPress={offer && onOffer ? onOffer : onFinish}
              activeOpacity={0.85}
              style={{
                backgroundColor: C.green, borderRadius: 16, paddingVertical: 17,
                flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
              }}
            >
              <AppText style={{ fontSize: 16, fontWeight: '800', color: C.navy }}>
                {offer
                  ? (trial
                    ? (systemIsPt ? `Começar os ${trial} dias grátis` : `Start my ${trial}-day free trial`)
                    : (systemIsPt ? 'Seguir no nível certo' : 'Continue at the right level'))
                  : (systemIsPt ? 'Começar a aprender' : 'Start learning')}
              </AppText>
              <ArrowRight size={18} color={C.navy} weight="bold" />
            </TouchableOpacity>
            {offer && (
              <TouchableOpacity onPress={onFinish} activeOpacity={0.7} style={{ alignSelf: 'center', paddingVertical: 14, paddingHorizontal: 20, marginTop: 4 }}>
                <AppText style={{ fontSize: 15, fontWeight: '600', color: C.navyMid }}>{systemIsPt ? 'Agora não' : 'Not now'}</AppText>
              </TouchableOpacity>
            )}
          </ScrollView>
        </View>

      </Animated.View>
    </SafeAreaView>
  );
}
