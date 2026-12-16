import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useFocusEffect, useNavigation } from 'expo-router';
import { useAchievementsContext } from '@/components/achievements/AchievementsProvider';
import {
  View, ScrollView, TouchableOpacity, TextInput,
  Platform, Animated, Linking, AppState,
  ActivityIndicator, Pressable, Modal, useWindowDimensions,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBottomInset } from '@/lib/useBottomInset';
import { router, useLocalSearchParams } from 'expo-router';
import { addTrailVocab } from '@/lib/trailVocab';
import { ArrowLeft, ArrowRight, CheckCircle, XCircle, LightbulbFilament, BookOpen, Microphone, SpeakerLow, SpeakerHigh, Play, Pause, ThumbsUp, ThumbsDown, Phone } from 'phosphor-react-native';
import AnimatedXPBadge from '@/components/ui/AnimatedXPBadge';
import * as SecureStore from 'expo-secure-store';
import * as Haptics from '@/lib/hapticsGated';
import { soundEngine } from '@/lib/soundEngine';
import { voiceSFX } from '@/lib/voiceSFX';
import { extraTrack, unitImpression as impressionOfUnit } from '@/lib/tracks';
import { getModule, listModules } from '@/lib/curriculum-v2/loader';
import { characterInfo } from '@/lib/characters';
import { TrackHostReaction } from '@/components/trail/TrackHostReaction';
import { systemIsPt } from '@/lib/systemLang';
import { bestSpeechMatch, normalizeSpeech } from '@/lib/speechMatch';
import { gradeSpeech, decideTake, SPEECH_PASS_PCT, MAX_SPEECH_RETRIES } from '@/lib/speechGrade';
import { logAttempt } from '@/lib/learnAttempts';
import { checkGrammarAnswer, repeatsPrompt } from '@/lib/grammarAnswer';
import { ReportIssueButton } from '@/components/ui/ReportIssue';
import { track } from '@/lib/analytics';
import * as FileSystem from 'expo-file-system/legacy';
import { useAudioRecorder, setAudioModeAsync, setIsAudioActiveAsync, RecordingPresets, requestRecordingPermissionsAsync, getRecordingPermissionsAsync } from 'expo-audio';
import { useAudioSessionKeeper } from '@/hooks/useAudioSessionKeeper';
import { Image } from 'expo-image';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';

// Guard: module is only available after a native build that includes expo-speech-recognition.
// On older builds the native module is absent — disable ASR to prevent render crash.
const ASR_AVAILABLE = !!ExpoSpeechRecognitionModule?.start;
import Constants from 'expo-constants';
import { useAuth } from '@/hooks/useAuth';
import { usePaywallContext } from '@/lib/paywallContext';
import { useStreak } from '@/components/streak/StreakProvider';
import { useTotalXP } from '@/hooks/useTotalXP';
import { fetchDayProgress, type DayProgress } from '@/lib/dayProgress';
import { AppText } from '@/components/ui/Text';
import { TranslatableText } from '@/components/ui/TranslatableText';
import CharlotteAvatar from '@/components/ui/CharlotteAvatar';
import { QueizyWave } from '@/components/ui/QueizyWave';
import { useMessageAudioPlayer } from '@/hooks/useMessageAudioPlayer';
import type { TrailLevel, GrammarEx, PronStep } from '@/data/trailTypes';
import { askPushAfterFirstWin } from '@/hooks/usePushNotifications';
import { prenoviceOnboardingEnabled } from '@/lib/welcome';
import { getV2TopicForUnit } from '@/lib/curriculum-v2/adapter';
import type { Level as V2Level } from '@/lib/curriculum-v2/types';
import { useLearnProgressV2 } from '@/hooks/useLearnProgressV2';
import BluetoothMicHint from '@/components/BluetoothMicHint';
import { supabase } from '@/lib/supabase';
import { appAlert } from '@/components/ui/AppAlert';
import { useRequireOnline } from '@/lib/offlineGate';
import { goBack } from '@/lib/goBack';
import { clearFirstLessonPending } from '@/lib/welcome';
import { sendOrQueue } from '@/lib/offlineQueue';

// ── Color helper — rgba() for Android hex+alpha compatibility ──
function a(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

// Quebra padrões de diálogo "A: ... B: ..." em duas linhas. Match em
// " Name: " (palavra capitalizada seguida de ":" e espaço) precedida
// de espaço — só insere \n quando há um segundo speaker mid-sentence.
function formatDialogue(s: string): string {
  return s.replace(/\s+([A-Z][a-zA-Z]*): /g, '\n$1: ');
}

// ── Palette ────────────────────────────────────────────────────
// Quantas vezes a tela "Agora é sua vez de falar" aparece antes do Listening & Speaking (por conta, por aparelho).
const LS_INTRO_TIMES = 3;

const C = {
  bg:        '#FAF7F0',
  card:      '#FFFFFF',
  navy:      '#16131F',
  navyMid:   '#4D4858',
  navyLight: '#8A8494',
  ghost:     'rgba(22,19,31,0.06)',
  border:    'rgba(22,19,31,0.10)',
  // Grammar usa Tinta sobre Volt claro; Speaking usa violeta. Erro = rosa
  // escuro (a paleta não tem vermelho).
  gold:      '#16131F',
  goldBg:    '#F1FFB8',
  green:     '#08804A',
  greenBg:   '#E3F6EC',
  red:       '#D12A64',
  redBg:     'rgba(255,79,139,0.08)',
  violet:    '#6B4BFF',
  violetBg:  '#EFECFF',
};

const shadow = Platform.select({
  ios:     { shadowColor: 'rgba(22,19,31,0.10)', shadowOpacity: 1, shadowRadius: 14, shadowOffset: { width: 0, height: 3 } },
  android: { elevation: 3 },
});

const API_BASE_URL = (Constants.expoConfig?.extra?.apiBaseUrl as string) ?? 'https://charlotte.hubacademybr.com';

// ── Step types ─────────────────────────────────────────────────
type StepKind = 'grammar' | 'pronunciation';
interface GrammarStep  { kind: 'grammar';       exercise: GrammarEx }
interface PronStepWrap { kind: 'pronunciation'; phrase: PronStep }
type SessionStep = GrammarStep | PronStepWrap;

// ── Grammar helpers ────────────────────────────────────────────
// Corretor de gramática = fonte única compartilhada em lib/grammarAnswer.ts
// (aceita contração <-> forma cheia, inclusive "solta" no fill_gap). Este
// wrapper só adapta a assinatura GrammarEx.
function checkGrammar(ex: GrammarEx, answer: string): boolean {
  return checkGrammarAnswer(ex.type, answer, ex.answer, ex.accepts, ex.sentence);
}

// ── Pronunciation helpers ──────────────────────────────────────
// Rotacao de feedbacks positivos pra Novice (PT-BR). Evita repeticao
// quando o aluno faz 5 frases seguidas e tira o tom "Pronuncia ok"
// que soava morno demais.
const NOVICE_CORRECT_MESSAGES_PT = [
  'Mandou bem! Pronúncia clara.',
  'Show! Saiu direitinho.',
  'Boa! {host} entendeu de primeira.',
  'Isso aí! Você falou redondo.',
  'Manda mais — pronúncia limpa.',
];
function pickNoviceCorrectMessage(host = 'Charlotte'): string {
  return NOVICE_CORRECT_MESSAGES_PT[Math.floor(Math.random() * NOVICE_CORRECT_MESSAGES_PT.length)].replace('{host}', host);
}

// Comparação da fala com a frase: lib/speechMatch (números por extenso = algarismos, contrações).

// ── Main screen ────────────────────────────────────────────────
export default function LearnSessionScreen() {
  const params = useLocalSearchParams<{
    level: string; moduleIndex?: string; topicIndex?: string;
    // Trilha (v2): v=v2 + moduleId/unitId + activity
    v?: string; moduleId?: string; unitId?: string; activity?: string;
    first?: string; // '1' = 1ª lição da conta, vinda da abertura (lib/welcome)
    intro?: string; // '1' = Listening & Speaking logo depois da Gramática: antes, a tela "Agora é sua vez de falar"
    extra?: string; // '1' = degustação: "atividade extra" do tópico de amanhã (lib/tasteExtra); no fim, a oferta
  }>();
  const level       = (params.level ?? 'Novice') as TrailLevel;
  const moduleIndex = parseInt(params.moduleIndex ?? '0', 10);
  const topicIndex  = parseInt(params.topicIndex  ?? '0', 10);
  const isV2        = params.v === 'v2' && !!params.moduleId && !!params.unitId;

  const { profile, refreshProfile, isTaster } = useAuth();
  const { openPaywall } = usePaywallContext();
  const isTasteExtra = params.extra === '1' && isTaster;
  const { celebrateStreak, status: streakStatus } = useStreak();
  const firstLesson = params.first === '1';
  // Tela "Agora é sua vez de falar" antes do L&S que vem logo depois da Gramática. Muita gente saía em segundos
  // sem tocar no microfone (lugar onde não dá para falar?); "Agora não dá pra falar" volta depois, sem travar.
  // Só nas 3 primeiras vezes da conta (neste aparelho): depois disso o aluno já conhece a sequência.
  const lsIntroAsked = params.intro === '1' && params.activity === 'ls';
  // Modo offline leve: só a Gramática funciona sem internet (Listening & Speaking usa o servidor).
  useRequireOnline(params.activity !== 'grammar');
  const [lsIntroState, setLsIntroState] = useState<'checking' | 'show' | 'hide'>(lsIntroAsked ? 'checking' : 'hide');
  const showLsIntro = lsIntroState === 'show';
  const setShowLsIntro = (v: boolean) => setLsIntroState(v ? 'show' : 'hide');
  const lsIntroRef = useRef<{ gate: Promise<void>; open: () => void; later: boolean } | null>(null);
  if (!lsIntroRef.current) {
    let open = () => {};
    const gate = lsIntroAsked ? new Promise<void>(r => { open = r; }) : Promise.resolve();
    lsIntroRef.current = { gate, open, later: false };
  }
  useEffect(() => {
    if (!lsIntroAsked) return;
    if (!profile?.id) { setLsIntroState('show'); return; }
    const key = `ls_intro_seen_${profile.id}`;
    SecureStore.getItemAsync(key).catch(() => null).then(v => {
      const seen = Number(v) || 0;
      if (seen >= LS_INTRO_TIMES) { setLsIntroState('hide'); lsIntroRef.current?.open(); return; }
      SecureStore.setItemAsync(key, String(seen + 1)).catch(() => {});
      setLsIntroState('show');
    });
  }, [lsIntroAsked, profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const userId      = profile?.id;
  const userLevel   = (profile?.charlotte_level ?? 'Novice') as string;
  // Camada de SUPORTE/chrome (enunciados, feedback, botões) segue o idioma do
  // DEVICE. O conteúdo pedagógico (dados do exercício em inglês + explicação
  // gerada no servidor por `userLevel`) NÃO é afetado por esta flag.
  const isPortuguese = systemIsPt;
  // Trilhas extras (ex.: Igorfina) seguem as regras do Novice (pronúncia binária etc.).
  // Primeiros passos (Pré-Novice, chave beta aula_motion): Palavras + 1 fala curta no fim, sem reprovar.
  const isPreNovice = (level as string) === 'PreNovice';
  const isNoviceLike = level === 'Novice' || !!extraTrack(level) || isPreNovice;
  // As APIs (Me ajuda, explicação do erro) não conhecem o Pré-Novice: vão como Novice.
  const apiLevel = isPreNovice ? 'Novice' : level;
  const baseTotalXP = useTotalXP(userId);
  const insets      = useSafeAreaInsets();
  const bottomInset = useBottomInset();
  // Charlotte de corpo inteiro encolhe em telas mais baixas para as opções caberem sem rolar.
  const { height: winH } = useWindowDimensions();
  // Progresso da atividade vai para learn_history_v2 (v2Progress); aqui cada resposta grava
  // o XP em charlotte_practices (pill da home, ranking, progresso global).
  const saveExercise = useCallback(async (ex: any) => {
    if (!isV2) return;
    // Gramática: cada resposta vai para learn_attempts (a fala é registrada em finishPronAttempt,
    // com as leituras do reconhecimento).
    if (ex?.exerciseType && ex.exerciseType !== 'repeat') {
      logAttempt(userId, {
        // A unidade vem da rota (o argumento só traz a resposta): antes, module_id e unit_id iam nulos.
        level, moduleId: params.moduleId ?? null, unitId: params.unitId ?? null, activityType: 'grammar',
        stepIdx: stepIdxRef.current, expected: ex.exerciseData?.correctAnswer ?? ex.exerciseData?.question ?? null,
        // Primeiros passos: passo de revisão (item de unidade anterior) sai como 'review', para o /admin medir
        // o que o aluno lembra no dia 3 e no dia 5.
        answer: ex.exerciseData?.userAnswer ?? null, passed: !!ex.isCorrect,
        source: ex.review ? 'review' : 'typed',
      });
    }
    // v2 path: só XP via charlotte_practices (sem learn_history v1)
    if (!userId || typeof ex?.xpEarned !== 'number') return;
    // Sem internet, o XP vai para a fila do modo offline (lib/offlineQueue) e chega quando a conexão voltar.
    await sendOrQueue(userId, { kind: 'insert', table: 'charlotte_practices', row: {
      user_id:       userId,
      practice_type: 'learn_exercise',
      xp_earned:     ex.xpEarned,
    } });
  }, [isV2, userId, level, params.moduleId, params.unitId]);
  const v2Progress        = useLearnProgressV2(userId, level as V2Level);

  // v2 score trackers — populated during the session, persisted on completion
  // Score POR STEP — a retry no mesmo step OVERWRITE. No fim, médio do
  // valor final de cada step (não acumula tentativas falhas).
  const pronScoresRef    = useRef<Map<number, number>>(new Map());
  const grammarTotalRef  = useRef(0);
  const grammarCorrectRef = useRef(0);
  const { pauseNotifications, waitForCelebration } = useAchievementsContext();


  const topic = isV2
    ? getV2TopicForUnit(
        level as V2Level,
        params.moduleId!,
        params.unitId!,
        (params.activity as 'grammar' | 'ls' | 'both') ?? 'both'
      )
    : null;

  // Sem os parâmetros da trilha (link antigo da trilha removida): volta para a tela inicial.
  useEffect(() => {
    if (!isV2) router.replace('/(app)/(tabs)' as any);
  }, [isV2]);

  // 1ª atividade da trilha (gramática da 1ª unidade do nível, ou a unidade grátis da trilha extra):
  // só 5 exercícios e sem reprovação. Quase metade das contas novas parava antes de terminar os 10,
  // e 1 em cada 5 que terminavam reprovava logo na primeira experiência.
  const isFirstActivity = useMemo(() => {
    if (!isV2 || params.activity !== 'grammar' || !params.moduleId || !params.unitId) return false;
    const t = extraTrack(level);
    if (t) return t.tasteUnit.moduleId === params.moduleId && t.tasteUnit.unitId === params.unitId;
    const first = listModules(level as V2Level)[0];
    return !!first && first.id === params.moduleId && first.units[0]?.id === params.unitId;
  }, [isV2, level, params.activity, params.moduleId, params.unitId]);
  const FIRST_ACTIVITY_EXERCISES = 5;

  // ── Build flat steps array ─────────────────────────────────
  const steps: SessionStep[] = [
    ...((isFirstActivity && !isPreNovice ? topic?.grammar.slice(0, FIRST_ACTIVITY_EXERCISES) : topic?.grammar)?.map(ex => ({ kind: 'grammar' as const, exercise: ex })) ?? []),
    ...(topic?.pronunciation.map(ph => ({ kind: 'pronunciation' as const, phrase: ph })) ?? []),
  ];
  const totalSteps = steps.length;

  // ── Session XP accumulator ─────────────────────────────────
  const [sessionXP, setSessionXP] = useState(0);
  const [sessionErrors, setSessionErrors] = useState(0);

  // ── Step index — with resume from SecureStore ──────────────
  const resumeKey = userId && isV2
    ? `learn_step_v2_${userId}_${params.moduleId}_${params.unitId}_${params.activity ?? 'both'}`
    : null;

  const [stepIdx, setStepIdx]         = useState(0);
  const stepIdxRef = useRef(0);
  stepIdxRef.current = stepIdx;
  const [isComplete, setIsComplete]   = useState(false);
  // Palavras do tópico que entraram agora no Vocabulário (lib/trailVocab): aparece na tela de conclusão.
  const [newWords, setNewWords]       = useState(0);
  // Atividade concluída: a tela da sequência do dia (1x por dia, depois das conquistas).
  useEffect(() => { if (isComplete) celebrateStreak(); }, [isComplete]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (isComplete && firstLesson && userId) clearFirstLessonPending(userId); }, [isComplete, firstLesson, userId]);
  // Conta nova: a permissão de notificação é pedida aqui, depois da 1ª lição concluída (uma vez só).
  useEffect(() => { if (isComplete && userId) setTimeout(() => { askPushAfterFirstWin(userId).catch(() => {}); }, 1500); }, [isComplete, userId]);
  // Resumo do dia na tela de conclusão: o que o aluno fez hoje, somando esta lição (a gravação chega logo depois).
  const [dayProgress, setDayProgress] = useState<DayProgress | null>(null);
  useEffect(() => {
    if (!isComplete || !userId || isTasteExtra) return;
    const t = setTimeout(() => { fetchDayProgress(userId).then(setDayProgress).catch(() => {}); }, 900);
    return () => clearTimeout(t);
  }, [isComplete, userId, isTasteExtra]);
  // Começou e largou: lesson_started ao abrir, lesson_abandoned ao sair sem terminar (em que passo parou).
  const isCompleteRef = useRef(false);
  isCompleteRef.current = isComplete;
  const totalStepsRef = useRef(0);
  totalStepsRef.current = totalSteps;
  useEffect(() => {
    if (!isV2 || !userId) return;
    const base = { level, moduleId: params.moduleId ?? null, unitId: params.unitId ?? null, activity: params.activity ?? 'both', first: isFirstActivity };
    track('lesson_started', { ...base, total: totalStepsRef.current });
    return () => {
      if (!isCompleteRef.current && !lsIntroRef.current?.later) track('lesson_abandoned', { ...base, step: stepIdxRef.current, total: totalStepsRef.current });
    };
  }, [isV2, userId, params.moduleId, params.unitId, params.activity]); // eslint-disable-line react-hooks/exhaustive-deps
  // Conquista não interrompe exercício: o card fica na fila e aparece na tela de conclusão,
  // antes da próxima atividade (que espera ele fechar para tocar áudio).
  // Só pausa depois que a conquista da atividade anterior (se houver) já apareceu e foi fechada.
  const [celebrationClear, setCelebrationClear] = useState(false);
  useEffect(() => { waitForCelebration().then(() => setCelebrationClear(true)); }, [waitForCelebration]);
  useFocusEffect(
    useCallback(() => {
      if (isComplete || !celebrationClear) return;
      pauseNotifications(true);
      return () => pauseNotifications(false);
    }, [pauseNotifications, isComplete, celebrationClear])
  );
  // Pulse anim para o botao redondo de mic durante gravacao
  const micRingAnim = useRef(new Animated.Value(0)).current;
  // "Me ajuda" — explicacao contextual via LLM (PT-BR Novice, EN Inter+)
  const [helpExplanation, setHelpExplanation] = useState<string | null>(null);
  const [helpLoading, setHelpLoading]         = useState(false);
  // v2: armazena score+threshold da atividade recem concluida pra
  // mostrar banner "precisa X% pra desbloquear proxima" quando passa
  // sem bater threshold.
  const [completedActivityScore, setCompletedActivityScore] = useState<{
    score: number; threshold: number; activityType: 'grammar' | 'speaking' | 'roleplay' | 'chat';
    previous: number | null; // melhor nota anterior nesta atividade (para o destaque "na hora")
  } | null>(null);
  const stepLoadedRef = useRef(false);
  const scrollRef = useRef<InstanceType<typeof ScrollView>>(null);

  // ── Tour refs ──────────────────────────────────────────────

  // Reset contador de acertos consecutivos ao iniciar a sessao
  // (Tier 4 — voiceSFX dispara em 3/5/10 acertos seguidos)
  useEffect(() => { soundEngine.resetStreak(); }, []);
  // Trilha do Igorfina: os bordões dele ("CRAZY!", "SLICED!", "Cuaaaeezy...") no lugar das falas da Charlotte.
  useEffect(() => {
    voiceSFX.setCharacter(level === 'Igorfina' ? 'igorfina' : 'charlotte');
    return () => voiceSFX.setCharacter('charlotte');
  }, [level]);

  // Silent loop (volume 0) mantem AVAudioSession ativa entre Charlotte/SFX.
  // Sem isso Spotify volta a tocar nos gaps. Per-screen, morre no unmount.
  useAudioSessionKeeper();

  // Pausar Spotify/outros apps de audio enquanto a licao toca. Modelo
  // Duolingo: foco total durante exercicio, libera ao sair.
  //
  // CRITICO: setAudioModeAsync({doNotMix}) so configura a CATEGORIA do
  // AVAudioSession. Pra iOS de fato pausar Spotify, precisa ATIVAR a sessao
  // via setIsAudioActiveAsync(true). Sem isso, o doNotMix nao tem efeito.
  useEffect(() => {
    (async () => {
      await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'doNotMix' }).catch(() => {});
      await setIsAudioActiveAsync(true).catch(() => {});
    })();
    return () => {
      (async () => {
        await setIsAudioActiveAsync(false).catch(() => {});
        await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' }).catch(() => {});
      })();
    };
  }, []);

  // Load saved step on mount (resume mid-topic)
  useEffect(() => {
    if (!resumeKey || stepLoadedRef.current) return;
    stepLoadedRef.current = true;
    SecureStore.getItemAsync(resumeKey).then(saved => {
      if (saved) {
        const idx = parseInt(saved, 10);
        if (idx > 0 && idx < totalSteps) setStepIdx(idx);
      }
    });
  }, [resumeKey, totalSteps]);

  // Save step whenever it advances
  useEffect(() => {
    if (!resumeKey || !stepLoadedRef.current) return;
    if (stepIdx === 0) return; // don't save initial state
    SecureStore.setItemAsync(resumeKey, String(stepIdx));
  }, [stepIdx, resumeKey]);

  // Clear saved step on completion
  useEffect(() => {
    if (isComplete && resumeKey) SecureStore.deleteItemAsync(resumeKey);
  }, [isComplete, resumeKey]);

  // ── Grammar state ──────────────────────────────────────────
  const [gStatus, setGStatus]           = useState<'answering' | 'submitted'>('answering');

  // Sair no meio da rodada (seta, voltar do Android ou gesto do iOS): confirma antes.
  // O passo atual fica salvo (resumeKey), então ao voltar o aluno continua desta pergunta.
  const navigation = useNavigation();
  const inProgressRef = useRef(false);
  const exitInfoRef = useRef({ userId, level });
  exitInfoRef.current = { userId, level };
  inProgressRef.current = !isComplete && (stepIdx > 0 || gStatus === 'submitted');
  useEffect(() => {
    const sub = navigation.addListener('beforeRemove', (e: any) => {
      if (!inProgressRef.current) return;
      e.preventDefault();
      appAlert(
        isPortuguese ? 'Sair do exercício?' : 'Leave the exercise?',
        isPortuguese ? 'Quando voltar, você continua desta pergunta.' : "When you come back, you'll pick up from this question.",
        [
          { text: isPortuguese ? 'Continuar' : 'Keep going', style: 'cancel' },
          { text: isPortuguese ? 'Sair' : 'Leave', style: 'destructive', onPress: () => {
            // Saída no meio da atividade: registra em que passo o aluno parou.
            logAttempt(exitInfoRef.current.userId, { level: exitInfoRef.current.level, moduleId: params.moduleId ?? null, unitId: params.unitId ?? null,
              activityType: params.activity === 'ls' ? 'speaking' : 'grammar', stepIdx: stepIdxRef.current, event: 'exit' });
            navigation.dispatch(e.data.action);
          } },
        ],
      );
    });
    return sub;
  }, [navigation, isPortuguese]);
  const [userAnswer, setUserAnswer]     = useState('');
  const [isCorrect, setIsCorrect]       = useState<boolean | null>(null);
  const [repeatedPrompt, setRepeatedPrompt] = useState(false); // "corrigir o erro": mandou a frase do enunciado sem mudar
  // Primeiros passos: no 1º erro do passo o aluno tenta de novo (a opção errada fica apagada); a resposta
  // aparece só no 2º erro. Acerto de primeira vale 10 XP; na 2ª tentativa, 5.
  const [preMissed, setPreMissed] = useState<string[]>([]);
  const preRetryRef = useRef(false);
  const [showHint, setShowHint]         = useState(false);
  const [shuffledOptions, setShuffledOptions] = useState<string[]>([]);
  const [shuffledChoices, setShuffledChoices] = useState<string[]>([]);
  const [wordOrderPlaced, setWordOrderPlaced] = useState<string[]>([]);
  const [wordOrderPool, setWordOrderPool]     = useState<string[]>([]);
  const feedbackAnim = useRef(new Animated.Value(0)).current;

  // ── Explain error modal ──────────────────────────────────────────────────────
  const [showExplain, setShowExplain]         = useState(false);
  const [explainLoading, setExplainLoading]   = useState(false);
  const [explainContent, setExplainContent]   = useState<string | null>(null);
  const [explainRating, setExplainRating]     = useState<1 | -1 | null>(null);
  const explainIdRef = useRef<string | null>(null); // DB row id for thumb update

  // ── Pronunciation state ────────────────────────────────────
  type PronStatus = 'loading_audio' | 'listening' | 'recording' | 'assessing' | 'result' | 'error' | 'retry';
  type PronFeedbackState = 'correct' | 'close' | 'error';
  // missing = palavras esperadas que não apareceram; listenAgain = 2ª falha seguida na frase.
  type PronFeedback = { state: PronFeedbackState; message: string; xp: number; missing?: string[]; listenAgain?: boolean } | null;
  const [pronStatus, setPronStatus]           = useState<PronStatus>('loading_audio');
  const [charlotteAudioUri, setCharlotteAudioUri] = useState<string | null>(null);
  const [listenWriteAnswer, setListenWriteAnswer] = useState('');
  const [listenWriteCorrect, setListenWriteCorrect] = useState<boolean | null>(null);
  const [pronFeedback, setPronFeedback]       = useState<PronFeedback>(null);
  // minimal_pairs state
  const [mpChosen, setMpChosen]       = useState<'word1' | 'word2' | null>(null);
  const [mpCorrect, setMpCorrect]     = useState<boolean | null>(null);
  // sentence_stress state
  const [stressTapped, setStressTapped]   = useState<string | null>(null);
  const [stressCorrect, setStressCorrect] = useState<boolean | null>(null);
  const pronFeedbackAnim = useRef(new Animated.Value(0)).current;
  // on-device ASR transcript (repeat)
  const speechTranscriptRef = useRef('');
  // Todas as leituras do reconhecimento (o celular devolve mais de uma); a correção fica com a melhor.
  const speechAltsRef = useRef<string[]>([]);
  // Último erro do reconhecimento nesta gravação; se for de serviço indisponível (ex.: Android sem
  // inglês instalado), as próximas gravações passam a ser conferidas pelo servidor.
  const asrErrorRef = useRef<string | null>(null);
  const asrBrokenRef = useRef(false);
  const usedAsrRef = useRef(false);
  // Falhas seguidas na frase atual (zera ao trocar de frase).
  const stepFailsRef = useRef(0);
  // Pedidos de "fale de novo" na frase atual (fala vazia ou cortada não reprova; depois de 2, conta como erro).
  const stepRetriesRef = useRef(0);
  // Microfone abre sozinho quando a frase termina de tocar (o aluno não precisa segurar o botão).
  // Armado ao entrar na frase, no "Tentar de novo" e depois de um "fale de novo".
  const autoArmRef = useRef(false);
  // Dedo no botão: enquanto segura, quem para é o soltar (modo antigo, "segurar para falar").
  const holdingRef = useRef(false);
  const pressInAtRef = useRef(0);
  const stopOnReleaseRef = useRef(false);
  // Vigia do silêncio: para a gravação ~1,2 s depois que o aluno termina de falar.
  const vadTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Gravação atual: aberta sozinha (sem toque)? Já ouviu fala? O aparelho informa o nível do som?
  // Com o microfone aberto sozinho e sem fala ouvida, o 1º toque não para (o aluno achou que precisava
  // tocar para começar); só reinicia o prazo de "sem fala".
  const autoOpenedRef = useRef(false);
  const heardRef = useRef(false);
  const meterOkRef = useRef(false);
  const tapIgnoredRef = useRef(false);
  const noSpeechFromRef = useRef(0);
  // Por que a gravação parou (vai para learn_attempts.stop_reason; o relatório separa os "fale de novo").
  type StopReason = 'silence' | 'no_speech' | 'max' | 'tap' | 'release' | 'tap_before_speech';
  const stopReasonRef = useRef<StopReason | null>(null);
  const [micReady, setMicReady] = useState(false);
  // Microfone negado: mostra aviso com atalho para os Ajustes, em vez de o botão não fazer nada.
  const [micBlocked, setMicBlocked] = useState(false);
  // Microfone ainda não liberado: o botão vira "toque para liberar" e o toque só pede a permissão.
  // Antes o pedido do sistema abria no meio do "segurar para falar": o aluno soltava o dedo com o
  // aviso na tela e a primeira gravação dava erro (AudioRecorder.stop rejeitado, ~1 em cada aluno novo no Android).
  const [micAsk, setMicAsk] = useState(false);
  // Aviso curto embaixo do microfone depois de um toque rápido demais ("segure, não é só tocar").
  const [pronHint, setPronHint] = useState<string | null>(null);
  const pronHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Cada gravação ganha um número; resultado que chega depois de trocar de frase (ou do tempo-limite) é ignorado.
  const pronAttemptRef = useRef(0);
  // Dedo no botão, gravador ainda ligando: "Espere…" (o "Pode falar" só aparece quando já está gravando).
  const [micStarting, setMicStarting] = useState(false);
  const showPronHint = (msg: string) => {
    if (pronHintTimerRef.current) clearTimeout(pronHintTimerRef.current);
    setPronHint(msg);
    pronHintTimerRef.current = setTimeout(() => setPronHint(null), 4000);
  };
  useEffect(() => () => { if (pronHintTimerRef.current) clearTimeout(pronHintTimerRef.current); }, []);

  // Loop de pulso do mic ring durante gravacao.
  // (declarado aqui, apos o useState de pronStatus, para evitar TDZ.)
  useEffect(() => {
    if (pronStatus === 'recording') {
      micRingAnim.setValue(0);
      const loop = Animated.loop(
        Animated.timing(micRingAnim, {
          toValue: 1, duration: 1400, useNativeDriver: true,
        })
      );
      loop.start();
      return () => loop.stop();
    } else {
      micRingAnim.setValue(0);
    }
  }, [pronStatus, micRingAnim]);

  // ── Speech recognition events (no-op on builds without native module) ──
  useSpeechRecognitionEvent('result', (event) => {
    if (!ASR_AVAILABLE) return;
    const alts = (event.results ?? []).map(r => r?.transcript).filter((t): t is string => !!t);
    if (alts.length) { speechTranscriptRef.current = alts[0]; speechAltsRef.current = alts; }
  });
  useSpeechRecognitionEvent('error', (event) => {
    // Mantém o que já foi entendido; guarda o motivo para decidir o plano B.
    asrErrorRef.current = (event as { error?: string })?.error ?? 'unknown';
  });

  const { playingMessageId, toggle: toggleAudio, stop: stopAudio } = useMessageAudioPlayer();
  const charlottePlayId = 'learn-session-phrase';
  const isPlaying = playingMessageId === charlottePlayId;
  const isPlayingRef = useRef(false);
  // Microfone travado na 1ª vez que a frase toca em cada exercício (o aluno ouve antes de falar).
  // Sempre destrava: quando o áudio termina, ou pelos limites de tempo abaixo (áudio que não começa ou não avisa o fim).
  const [micLocked, setMicLocked] = useState(false);
  isPlayingRef.current = isPlaying;

  // Charlotte animated WebPs com alpha (rembg + isnet + alpha-matting).
  // expo-image faz loop nativo; trocar source faz cross-fade entre idle/cheering.
  const idleSrc = require('@/assets/charlotte-livevoice.webp');
  const cheerSrc = require('@/assets/charlotte-goals.webp');
  const errorSrc = require('@/assets/charlotte-error.webp');

  // WAV/PCM 16kHz mono — required by Azure Speech SDK (M4A causes NoMatch)
  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    // Nível do som durante a gravação: o app percebe quando o aluno terminou de falar e para sozinho.
    isMeteringEnabled: true,
    ios: {
      extension: '.wav',
      outputFormat: 'lpcm' as any,
      audioQuality: 127,
      sampleRate: 16000,
      linearPCMBitDepth: 16,
      linearPCMIsBigEndian: false,
      linearPCMIsFloat: false,
    },
  }); // duration handled by recordingRef auto-stop
  const recordingRef      = useRef(false);
  const recordingStartRef = useRef(0);

  // ── Colour by step kind ────────────────────────────────────
  const currentStep  = steps[stepIdx];
  const accent       = !currentStep ? C.gold
    : currentStep.kind === 'grammar' ? C.gold : C.violet;
  const accentBg     = !currentStep ? C.goldBg
    : currentStep.kind === 'grammar' ? C.goldBg : C.violetBg;

  // Estado da Charlotte no grammar: cheering (acertou), error (errou) ou idle.
  const showCheering = currentStep?.kind === 'grammar' && gStatus === 'submitted' && isCorrect === true;
  const showError    = currentStep?.kind === 'grammar' && gStatus === 'submitted' && isCorrect === false;
  const charlotteSrc = showCheering ? cheerSrc : showError ? errorSrc : idleSrc;
  const hostTrack    = extraTrack(level);
  // Tópico com imitação (persona_outfit igorfina_president/hoops): o L&S sai na voz da imitação.
  const unitImpression = isV2 && hostTrack
    ? impressionOfUnit(getModule(level as any, params.moduleId!)?.units.find(u => u.id === params.unitId))
    : undefined;
  // Quem fala na lição: a Charlotte, ou o anfitrião da trilha extra (ex.: Igorfina).
  const hostName     = hostTrack ? characterInfo(hostTrack.character).name : 'Charlotte';
  const hostSaidPt   = hostTrack ? 'ele disse' : 'ela disse';

  // ── Explain error ────────────────────────────────────────────────────────────
  const fetchExplainError = useCallback(async () => {
    if (!currentStep || currentStep.kind !== 'grammar') return;
    const ex = currentStep.exercise;
    setShowExplain(true);
    setExplainLoading(true);
    setExplainContent(null);
    setExplainRating(null);
    explainIdRef.current = null;
    try {
      const res = await fetch(`${API_BASE_URL}/api/assistant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(userId ? { 'x-user-id': userId } : {}) },
        body: JSON.stringify({
          transcription: ex.sentence ?? (ex as any).question ?? '',
          userAnswer,
          correctAnswer: ex.answer ?? '',
          exerciseType: ex.type,
          userLevel: apiLevel,
          mode: 'explain_error',
        }),
      });
      const data = await res.json();
      const text = data?.result?.feedback ?? '';
      setExplainContent(text);

      // Persist for analytics
      if (userId && text) {
        const { data: row } = await supabase
          .from('explain_feedback')
          .insert({
            user_id: userId,
            exercise_type: ex.type,
            level,
            sentence: ex.sentence ?? (ex as any).question ?? '',
            user_answer: userAnswer,
            correct_answer: ex.answer ?? '',
            explanation: text,
          })
          .select('id')
          .single();
        if (row?.id) explainIdRef.current = row.id;
      }
    } catch {
      setExplainContent(isPortuguese
        ? 'Não foi possível carregar a explicação. Tente novamente.'
        : 'Could not load the explanation. Please try again.');
    } finally {
      setExplainLoading(false);
    }
  }, [currentStep, userAnswer, userId, level, isPortuguese]);

  const saveExplainRating = useCallback(async (rating: 1 | -1) => {
    setExplainRating(rating);
    if (!explainIdRef.current) return;
    try {
      await supabase
        .from('explain_feedback')
        .update({ rating })
        .eq('id', explainIdRef.current);
    } catch { /* fire-and-forget */ }
  }, []);

  // ── TTS — local cache → pre-generated file → ElevenLabs API ──
  const fetchTTS = useCallback(async (text: string, preferredUrl?: string): Promise<string | null> => {
    try {
      const cacheDir = `${FileSystem.documentDirectory}tts_cache/`;
      await FileSystem.makeDirectoryAsync(cacheDir, { intermediates: true }).catch(() => {});
      const fileKey  = text.slice(0, 80).replace(/[^a-zA-Z0-9]/g, '_').toLowerCase();
      // Trilha do Igorfina: as frases saem na voz dele (cache separado do da Charlotte).
      const isIgor   = level === 'Igorfina';
      const localUri = `${cacheDir}${isIgor ? `igor${unitImpression ? `_${unitImpression}` : ''}` : 'el'}_${fileKey}.mp3`;

      // 0. Curriculum v2 pre-generated audio (CDN URL stamped at compile time).
      // Cache key derived from URL hash so different voices/versions don't collide.
      if (preferredUrl) {
        // Nome do arquivo termina na extensão de verdade (".flac"/".mp3"): com a versão no fim do endereço
        // (".flac?v=2") o nome virava ".flac_v_2" e o iPhone não reconhecia o áudio (frase muda).
        const [pathPart, query = ''] = preferredUrl.split('?');
        const base = pathPart.split('/').pop() ?? '';
        const dot = base.lastIndexOf('.');
        const stem = (dot > 0 ? base.slice(0, dot) : base).replace(/[^a-zA-Z0-9]/g, '_') || fileKey;
        const ext = dot > 0 ? base.slice(dot + 1).replace(/[^a-zA-Z0-9]/g, '') : 'mp3';
        const ver = (query.match(/(?:^|&)v=([^&]+)/)?.[1] ?? '').replace(/[^a-zA-Z0-9]/g, '');
        const urlKey = `${stem}${ver ? `_v${ver}` : ''}.${ext}`;
        const v2Uri  = `${cacheDir}v2_${urlKey}`;
        const v2Info = await FileSystem.getInfoAsync(v2Uri);
        if (v2Info.exists) return v2Uri;
        const v2Dl = await FileSystem.downloadAsync(preferredUrl, v2Uri);
        if (v2Dl.status === 200) return v2Uri;
        await FileSystem.deleteAsync(v2Uri, { idempotent: true });
        // fall through to legacy flow on miss (network error etc)
      }

      // 1. Local cache hit — instant
      const info = await FileSystem.getInfoAsync(localUri);
      if (info.exists) return localUri;

      // 2. Pre-generated file served as static asset from Vercel CDN (voz da Charlotte)
      if (!isIgor) {
        const fileUrl = `${API_BASE_URL}/tts/${fileKey}.mp3`;
        const dl = await FileSystem.downloadAsync(fileUrl, localUri);
        if (dl.status === 200) return localUri;
        await FileSystem.deleteAsync(localUri, { idempotent: true });
      }

      // 3. Fallback: generate via ElevenLabs API and cache
      const res = await fetch(`${API_BASE_URL}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, source: 'learn', ...(userId ? { userId } : {}), ...(isIgor ? { character: 'igorfina', ...(unitImpression ? { impression: unitImpression } : {}) } : {}) }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data.audio) return null;
      await FileSystem.writeAsStringAsync(localUri, data.audio, { encoding: 'base64' as any });
      return localUri;
    } catch { return null; }
  }, [level, unitImpression]); // voz do Igorfina (ou da imitação do tópico) na trilha dele

  // ── Load grammar step ──────────────────────────────────────
  const loadGrammarStep = useCallback((ex: GrammarEx) => {
    setGStatus('answering');
    setUserAnswer('');
    setIsCorrect(null);
    setRepeatedPrompt(false);
    setPreMissed([]);
    preRetryRef.current = false;
    setShowHint(false);
    setHelpExplanation(null);
    setHelpLoading(false);
    feedbackAnim.setValue(0);
    if (ex.options) setShuffledOptions([...ex.options].sort(() => Math.random() - 0.5));
    if (ex.choices) setShuffledChoices([...ex.choices].sort(() => Math.random() - 0.5));
    if (ex.type === 'word_order' && ex.words) {
      setWordOrderPool([...ex.words].sort(() => Math.random() - 0.5));
      setWordOrderPlaced([]);
    } else {
      setWordOrderPool([]);
      setWordOrderPlaced([]);
    }
  }, [feedbackAnim]);

  // ── Load pronunciation step ────────────────────────────────
  const lastPhraseText = useRef<string | null>(null);
  // Ref sincronizada com charlotteAudioUri pra usar dentro de loadPronStep
  // sem precisar re-criar o callback a cada uri mudar.
  const charlotteAudioUriRef = useRef<string | null>(null);
  useEffect(() => { charlotteAudioUriRef.current = charlotteAudioUri; }, [charlotteAudioUri]);

  const loadPronStep = useCallback(async (ph: PronStep) => {
    pronAttemptRef.current += 1; // resultado atrasado da frase anterior não aparece nesta
    setPronHint(null);
    setPronStatus('loading_audio');
    setPronFeedback(null);
    stepFailsRef.current = 0;
    stepRetriesRef.current = 0;
    autoArmRef.current = ph.type === 'repeat';
    pronFeedbackAnim.setValue(0);
    setListenWriteAnswer('');
    setListenWriteCorrect(null);
    setMpChosen(null);
    setMpCorrect(null);
    setStressTapped(null);
    setStressCorrect(null);
    speechTranscriptRef.current = '';
    stopAudio();

    // Captura uri local pra usar no autoplay no fim — evita race com state.
    let autoplayUri: string | null = null;

    try {
      if (ph.type === 'sentence_stress') {
        // No audio needed for sentence_stress
        setCharlotteAudioUri(null);
        lastPhraseText.current = null;
      } else if (ph.type === 'minimal_pairs') {
        // Fetch TTS for the target word
        const targetWord = ph.target === 'word2' ? ph.word2 : ph.word1;
        if (targetWord && targetWord !== lastPhraseText.current) {
          const uri = await fetchTTS(targetWord);
          if (uri) {
            setCharlotteAudioUri(uri);
            lastPhraseText.current = targetWord;
            autoplayUri = uri;
          } else {
            setCharlotteAudioUri(null);
            lastPhraseText.current = null;
          }
        } else if (targetWord === lastPhraseText.current) {
          autoplayUri = charlotteAudioUriRef.current;
        }
      } else if (ph.text) {
        // repeat, listen_write — use ph.text
        if (ph.text !== lastPhraseText.current) {
          const uri = await fetchTTS(ph.text, ph.audio_url);
          if (uri) {
            setCharlotteAudioUri(uri);
            lastPhraseText.current = ph.text;
            autoplayUri = uri;
          } else {
            setCharlotteAudioUri(null);
            lastPhraseText.current = null;
          }
        } else {
          autoplayUri = charlotteAudioUriRef.current;
        }
      }
      // Modo de PLAYBACK (Charlotte fala primeiro). Antes ficavamos
      // pre-warmando allowsRecording:true e dava swap PlayAndRecord ->
      // Playback ~600ms depois — esse swap fazia iOS renegociar rota dos
      // AirPods e cortava a Charlotte no meio. Pre-warm de recording
      // acontece sob demanda no startRecording (aceitavel 100-300ms hit).
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, shouldRouteThroughEarpiece: false, interruptionMode: 'doNotMix' }).catch(() => {});
      await setIsAudioActiveAsync(true).catch(() => {});
      if (Platform.OS === 'ios') recorderPreparedRef.current = false; // modo de tocar desfaz o gravador pronto
      phrasePlayedRef.current = false;
      setMicLocked(!!autoplayUri && ph.type === 'repeat');
    } catch {}

    // Always transition to listening — record button must always appear
    setPronStatus('listening');

    // Autoplay (padrao Duolingo): toca uma vez ao entrar no step.
    // Categoria ja foi setada acima — toggleAudio nao precisa fazer swap.
    if (autoplayUri && ph.type !== 'sentence_stress') {
      const uri = autoplayUri;
      setTimeout(() => {
        // Card de conquista da atividade anterior na tela: toca só depois que ele fechar.
        waitForCelebration().then(() => lsIntroRef.current?.gate).then(() => {
          try { toggleAudio(charlottePlayId, uri); } catch {}
        });
      }, 600);
    }
  }, [fetchTTS, stopAudio, pronFeedbackAnim, toggleAudio, waitForCelebration]);

  // ── Initialise & step transitions ──────────────────────────
  useEffect(() => {
    if (!currentStep) return;
    if (currentStep.kind === 'grammar') {
      loadGrammarStep(currentStep.exercise);
    } else {
      loadPronStep(currentStep.phrase);
    }
  // Unidade na chave também: um link para outra unidade reaproveita a tela e pode cair no mesmo passo.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepIdx, params.moduleId, params.unitId, params.activity]);

  // ── Grammar: botão "Ouvir" (exercícios sobre som) ──────────
  const [grammarListenLoading, setGrammarListenLoading] = useState(false);
  const playGrammarListen = useCallback(async (text: string, key?: string) => {
    if (grammarListenLoading) return;
    setGrammarListenLoading(true);
    try {
      const uri = await fetchTTS(text);
      if (!uri) return;
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, shouldRouteThroughEarpiece: false, interruptionMode: 'doNotMix' }).catch(() => {});
      toggleAudio(key ?? `grammar-listen-${stepIdx}`, uri);
    } finally {
      setGrammarListenLoading(false);
    }
  }, [fetchTTS, toggleAudio, stepIdx, grammarListenLoading]);

  // Primeiros passos, 1º erro do passo (escolha ou montar a frase): registra o erro e deixa tentar de novo,
  // sem mostrar a resposta. Devolve true quando tratou o erro (quem chamou para por aí).
  const preNoviceFirstMiss = (correct: boolean, answerText: string): boolean => {
    if (!isPreNovice || correct || preRetryRef.current || !currentStep || currentStep.kind !== 'grammar') return false;
    const ex = currentStep.exercise;
    if (ex.type !== 'multiple_choice' && ex.type !== 'word_order') return false;
    preRetryRef.current = true;
    saveExercise({ level, moduleIndex, topicIndex, exerciseType: ex.type, review: ex.review, isCorrect: false, xpEarned: 0,
      exerciseData: { question: ex.prompt, correctAnswer: ex.answer, userAnswer: answerText } });
    setSessionErrors(prev => prev + 1);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    soundEngine.play('answer_wrong').catch(() => {});
    if (ex.type === 'word_order') setPreMissed(['*']);
    return true;
  };

  // Balão da tradução: toca o som da palavra tocada (Novice, Igorfina e Primeiros passos).
  const speakWord = useCallback((word: string) => { playGrammarListen(word, `word-${word.toLowerCase()}`); }, [playGrammarListen]);

  // ── Grammar: check answer ──────────────────────────────────
  const handleGrammarSubmit = () => {
    if (!currentStep || currentStep.kind !== 'grammar') return;

    const ex = currentStep.exercise;

    // short_write: free-form — always correct if non-trivial length
    if (ex.type === 'short_write') {
      if (userAnswer.trim().length <= 5) return;
      setIsCorrect(true);
      setGStatus('submitted');
      setSessionXP(prev => prev + 8);
      saveExercise({ level, moduleIndex, topicIndex, exerciseType: ex.type, review: ex.review, isCorrect: true, xpEarned: 8,
        exerciseData: { question: ex.prompt, correctAnswer: ex.answer, userAnswer: userAnswer.trim() } });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      soundEngine.play('answer_correct').catch(() => {});
      Animated.spring(feedbackAnim, { toValue: 1, useNativeDriver: true, friction: 8, tension: 60 }).start();
      return;
    }

    // word_order: check placed words against answer
    if (ex.type === 'word_order') {
      if (wordOrderPlaced.length === 0) return;
      const answerText = wordOrderPlaced.join(' ');
      const correct = checkGrammar(ex, answerText);
      if (preNoviceFirstMiss(correct, answerText)) {
        setWordOrderPool([...(ex.words ?? [])].sort(() => Math.random() - 0.5));
        setWordOrderPlaced([]);
        return;
      }
      const xp = correct ? (preRetryRef.current ? 5 : 10) : 0;
      setIsCorrect(correct);
      setGStatus('submitted');
      setSessionXP(prev => prev + xp);
      saveExercise({ level, moduleIndex, topicIndex, exerciseType: ex.type, review: ex.review, isCorrect: correct, xpEarned: xp,
        exerciseData: { question: ex.prompt, correctAnswer: ex.answer, userAnswer: answerText } });
      if (correct) { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); soundEngine.play('answer_correct').catch(() => {}); }
      else         { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);   soundEngine.play('answer_wrong').catch(() => {}); if (!preRetryRef.current) setSessionErrors(prev => prev + 1); }
      Animated.spring(feedbackAnim, { toValue: 1, useNativeDriver: true, friction: 8, tension: 60 }).start();
      return;
    }

    if (!userAnswer.trim()) return;

    const correct = checkGrammar(ex, userAnswer);
    if (preNoviceFirstMiss(correct, userAnswer.trim())) {
      setPreMissed(m => [...m, userAnswer]);
      setUserAnswer('');
      return;
    }
    const xp = correct ? (preRetryRef.current ? 5 : 10) : 0;
    setIsCorrect(correct);
    setRepeatedPrompt(!correct && ex.type === 'fix_error' && repeatsPrompt(userAnswer, ex.sentence));
    setGStatus('submitted');
    setSessionXP(prev => prev + xp);

    saveExercise({
      level, moduleIndex, topicIndex,
      exerciseType: ex.type, review: ex.review,
      isCorrect: correct, xpEarned: xp,
      exerciseData: { question: ex.prompt, correctAnswer: ex.answer, userAnswer: userAnswer.trim() },
    });

    if (correct) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      soundEngine.play('answer_correct').catch(() => {});
    } else {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      soundEngine.play('answer_wrong').catch(() => {});
      if (!preRetryRef.current) setSessionErrors(prev => prev + 1);
    }
    Animated.spring(feedbackAnim, { toValue: 1, useNativeDriver: true, friction: 8, tension: 60 }).start();
  };

  // ── Pronunciation: play ────────────────────────────────────
  const handlePlayCharlotte = () => {
    if (!charlotteAudioUri) return;
    // Gravando: cancela, toca a frase e o microfone abre de novo quando ela terminar.
    if (recordingRef.current) {
      autoArmRef.current = true;
      cancelRecording().then(() => playPhrase(charlotteAudioUri));
      return;
    }
    playPhrase(charlotteAudioUri);
  };

  // Ondas animadas no icone de speaker quando audio toca: alterna entre
  // SpeakerLow (1 onda) e SpeakerHigh (2 ondas) a cada 300ms, dando
  // sensacao de som emanando. SpeakerSimpleNone foi removido pq tem
  // design diferente (sem espacamento branco no tail) e quebrava o ciclo.
  const [speakerWave, setSpeakerWave] = useState<0 | 1>(1);
  useEffect(() => {
    if (!isPlaying) { setSpeakerWave(1); return; }
    const iv = setInterval(() => {
      setSpeakerWave(prev => (prev === 0 ? 1 : 0));
    }, 300);
    return () => clearInterval(iv);
  }, [isPlaying]);
  const SpeakerIcon = speakerWave === 0 ? SpeakerLow : SpeakerHigh;

  // ── Pronunciation: show result panel ──────────────────────
  const showPronResult = (feedback: NonNullable<PronFeedback>) => {
    setPronFeedback(feedback);
    setSessionXP(prev => prev + feedback.xp);
    Animated.spring(pronFeedbackAnim, { toValue: 1, useNativeDriver: true, friction: 8, tension: 60 }).start();
    setPronStatus('result');
  };

  const handleRetryPron = () => {
    stopAudio();
    setPronFeedback(null);
    pronFeedbackAnim.setValue(0);
    speechTranscriptRef.current = '';
    speechAltsRef.current = [];
    autoArmRef.current = true;
    setPronStatus('listening');
  };

  // Pular a frase (registra para o painel de onde os alunos travam).
  const handleSkipPron = () => {
    logAttempt(userId, { ...pronLogBase(), event: 'skip', score: pronScoresRef.current.get(stepIdx) ?? null });
    handleNext();
  };

  // "Ouvir de novo" depois de errar duas vezes: volta para a frase e toca o áudio.
  const handleListenAgain = () => {
    handleRetryPron();
    setTimeout(() => { if (charlotteAudioUriRef.current) playPhrase(charlotteAudioUriRef.current); }, 150);
  };

  const pronLogBase = () => ({
    level, moduleId: params.moduleId ?? null, unitId: params.unitId ?? null, activityType: 'speaking' as const,
    stepIdx, expected: currentStep?.kind === 'pronunciation' ? (currentStep.phrase.text ?? null) : null,
  });

  // Palavras da frase como aparecem na tela, marcando as que faltaram (para "Faltou: ...").
  const missingDisplay = (phrase: string, missing: string[]): string[] => {
    if (!missing.length) return [];
    const miss = new Set(missing);
    const out: string[] = [];
    for (const tok of phrase.split(/\s+/)) {
      const clean = tok.replace(/^[^\w$]+|[^\w%]+$/g, '');
      if (!clean) continue;
      const norm = normalizeSpeech(clean).split(' ').filter(Boolean);
      if (norm.length && norm.some(w => miss.has(w))) out.push(clean);
    }
    return out.slice(0, 6);
  };

  // Corrige a tentativa (todas as leituras do reconhecimento) e mostra o resultado (lib/speechGrade).
  // Fala vazia ou cortada no meio pede "fale de novo" e reabre o microfone, sem reprovar; só depois de
  // MAX_SPEECH_RETRIES pedidos na mesma frase conta como erro.
  const finishPronAttempt = (alts: string[], source: 'device' | 'server') => {
    if (!currentStep || currentStep.kind !== 'pronunciation') return;
    const phraseText = currentStep.phrase.text ?? '';
    const g = gradeSpeech(alts, phraseText);
    const pct = g.percent;
    // Sem a pontuação final da transcrição (senão a mensagem fica com 'thank you.".').
    const transcript = (g.transcript ?? '').replace(/[.!?…]+\s*$/, '');
    const missing = missingDisplay(phraseText, g.missing);
    const missLine = missing.length && transcript
      ? (isPortuguese ? ` Faltou: ${missing.join(', ')}.` : ` Missing: ${missing.join(', ')}.`) : '';
    // O corretor de antes (para o relatório mostrar o que o novo salvou ou deixou de aprovar).
    const legacy = alts.length ? bestSpeechMatch(alts, phraseText, { legacy: true }).percent : 0;
    const legacyPassed = isNoviceLike
      ? (legacy >= 70 || (isPreNovice && (legacy >= 50 || (stepFailsRef.current >= 1 && alts.length > 0))))
      : legacy >= 85;

    // A frase é uma pergunta e o aluno RESPONDEU ("I'm fine", "Yes, I was") em vez de repetir: diz isso.
    const answered = /\?\s*["')]*\s*$/.test(phraseText.trim()) && !!transcript
      && /^(yes|yeah|yep|no|nope|i|i'm|im|fine|good|great|ok|okay|sure|we|it|my|they|he|she)\b/i.test(transcript.trim());
    const answeredMsg = isPortuguese
      ? `É para repetir a pergunta, não responder. Entendemos: "${transcript}". Ouça e diga a pergunta igual.`
      : `Repeat the question, don't answer it. We heard: "${transcript}". Listen and say the same question.`;

    // Nada entendido (depois dos pedidos de "fale de novo"): microfone longe ou fala baixa demais.
    const noSpeechMsg = isPortuguese
      ? 'Não ouvimos sua voz. Fale perto do celular quando o botão ficar vermelho, com a frase inteira.'
      : "We couldn't hear you. Speak close to the phone when the button turns red, and say the whole phrase.";

    // Novice: binário (acerto/erro) a partir de 70%. Inter/Advanced: passa com 80%, "quase" de 50% a 80%.
    // Pré-Novice: aceita o oi sem o nome (ou só o nome) e aprova na 2ª tentativa em que algo foi ouvido.
    const preNovicePass = isPreNovice && !g.empty && (pct >= 50 || stepFailsRef.current >= 1);
    let outcome = decideTake(g, {
      passPct: isNoviceLike ? 70 : SPEECH_PASS_PCT,
      closePct: isNoviceLike ? null : 50,
      retriesSoFar: answered ? MAX_SPEECH_RETRIES : stepRetriesRef.current,
    });
    if (preNovicePass && !g.negationMismatch) outcome = 'pass';

    const logBase = { ...pronLogBase(), answer: transcript, alternatives: alts, score: pct, source,
      errorCode: asrErrorRef.current, legacyScore: legacy, legacyPassed, stopReason: stopReasonRef.current };

    if (outcome === 'retry') {
      stepRetriesRef.current += 1;
      logAttempt(userId, { ...logBase, event: 'retry', passed: null, outcome: 'retry' });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      showPronHint(g.empty
        ? (isPortuguese ? 'Não ouvimos sua voz. Fale de novo: o microfone já vai abrir.' : "We couldn't hear you. Say it again: the mic will open.")
        : (isPortuguese ? `Faltou o fim da frase. Diga a frase inteira de novo.` : 'The end of the phrase was missing. Say the whole phrase again.'));
      autoArmRef.current = true;
      setPronStatus('listening');
      return;
    }

    let feedback: NonNullable<PronFeedback>;
    if (outcome === 'pass') {
      feedback = { state: 'correct', xp: 15, message: isNoviceLike
        ? (isPortuguese ? pickNoviceCorrectMessage(hostName) : 'Nice! Pronunciation ok.')
        : (isPortuguese ? 'Perfeito! Ótima pronúncia.' : 'Perfect! Great pronunciation.') };
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      soundEngine.play('answer_correct').catch(() => {});
    } else if (outcome === 'close') {
      feedback = { state: 'close', xp: 8, message: answered ? answeredMsg : isPortuguese ? `Quase! Entendemos: "${transcript}".${missLine} Tente de novo.` : `Close! We heard: "${transcript}".${missLine} Try again.` };
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    } else {
      feedback = { state: 'error', xp: 0, message: transcript
        ? (answered ? answeredMsg : isPortuguese ? `Tente de novo. Entendemos: "${transcript}".${missLine}` : `Try again. We heard: "${transcript}".${missLine}`)
        : noSpeechMsg };
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      soundEngine.play('answer_wrong').catch(() => {});
      setSessionErrors(prev => prev + 1);
    }
    if (feedback.state === 'correct') stepFailsRef.current = 0;
    else { stepFailsRef.current += 1; if (stepFailsRef.current >= 2) feedback.listenAgain = true; }
    stepRetriesRef.current = 0;
    feedback.missing = missing;
    // v2: Novice binário (100/0), outros níveis score real. Map por stepIdx
    // garante que retry sobrescreve a tentativa anterior do mesmo step.
    if (isV2) {
      pronScoresRef.current.set(stepIdx,
        isNoviceLike ? (feedback.state === 'correct' ? 100 : 0) : (feedback.state === 'correct' ? Math.max(pct, SPEECH_PASS_PCT) : Math.min(pct, SPEECH_PASS_PCT - 1))
      );
    }
    saveExercise({ level, moduleIndex, topicIndex, exerciseType: 'repeat', isCorrect: feedback.state === 'correct', xpEarned: feedback.xp,
      exerciseData: { question: phraseText, score: pct, userAnswer: transcript } });
    logAttempt(userId, { ...logBase, passed: feedback.state === 'correct', outcome });
    showPronResult(feedback);
  };

  // ── Pronunciation: record (repeat = on-device ASR, fallback = Whisper) ──
  // Erros do reconhecimento que significam "serviço indisponível neste aparelho" (sem inglês
  // instalado, sem serviço de voz, rede do serviço fora): daí em diante a conferência vai pelo
  // servidor. "no-speech", "speech-timeout" e "aborted" são normais (o aluno não falou / soltou).
  // "not-allowed" = reconhecimento de fala negado nos Ajustes do iPhone (o microfone pode estar liberado):
  // vai direto para o servidor em vez de tentar o aparelho a cada frase.
  const ASR_BROKEN = new Set(['language-not-supported', 'service-not-allowed', 'not-allowed', 'network', 'client', 'busy', 'audio-capture', 'unknown']);

  const blockMic = () => {
    recordingRef.current = false;
    stopVad();
    setMicReady(false);
    // Volta dos Ajustes confere de novo (o AppState só reconfere enquanto o microfone não está pronto).
    micReadyRef.current = false;
    recorderPreparedRef.current = false;
    setMicAsk(false);
    setMicBlocked(true);
    setPronStatus('listening');
    logAttempt(userId, { ...pronLogBase(), event: 'mic_blocked' });
  };

  // Grava DESDE O TOQUE (gravador do aparelho, que liga em milissegundos) e só depois reconhece:
  //   iPhone: o reconhecimento do próprio iPhone lê o arquivo WAV (grátis, no aparelho);
  //   Android (o reconhecimento só lê PCM bruto, que o gravador não gera) ou se o iPhone falhar: servidor.
  // Antes o app ligava o reconhecimento ao vivo no toque, que demorava até ~1 s para começar a ouvir e
  // cortava o começo da fala ("Good morning, everyone!" virava "Ever won").
  const micReadyRef = useRef(false);
  // Android: o gravador leva ~0,6 s para se preparar; fica preparado antes do toque (o toque só grava).
  const recorderPreparedRef = useRef(false);
  // Uma preparação por vez: duas seguidas (ex.: o toque que liberou o microfone e a volta do app ao
  // primeiro plano) deixavam o gravador do Android travado e o "segurar para falar" não gravava.
  const preparingRef = useRef<Promise<void> | null>(null);
  const prepareRecorderAhead = async () => {
    if (Platform.OS !== 'android' || recorderPreparedRef.current || recordingRef.current) return;
    if (preparingRef.current) return preparingRef.current;
    preparingRef.current = (async () => {
      try {
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, interruptionMode: 'doNotMix' });
        await recorder.prepareToRecordAsync();
        recorderPreparedRef.current = true;
      } catch { recorderPreparedRef.current = false; }
    })();
    try { await preparingRef.current; } finally { preparingRef.current = null; }
  };
  // iPhone: no modo de gravar o iOS manda o som para o alto-falante de ligação. Por isso o gravador só fica
  // pronto DEPOIS que a frase da Charlotte (ou do Igorfina) termina; o toque no microfone grava na hora.
  // Ouvir de novo volta antes para o modo de tocar (alto-falante principal).
  const phrasePlayedRef = useRef(false);
  const prepareIosWhenQuiet = async () => {
    if (Platform.OS !== 'ios' || recorderPreparedRef.current || recordingRef.current || !micReadyRef.current) return;
    if (preparingRef.current) return preparingRef.current;
    preparingRef.current = (async () => {
      try {
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, interruptionMode: 'doNotMix' });
        await setIsAudioActiveAsync(true).catch(() => {});
        await recorder.prepareToRecordAsync();
        recorderPreparedRef.current = true;
      } catch { recorderPreparedRef.current = false; }
    })();
    try { await preparingRef.current; } finally { preparingRef.current = null; }
  };
  const playPhrase = async (uri: string) => {
    if (Platform.OS === 'ios' && recorderPreparedRef.current && !recordingRef.current) {
      recorderPreparedRef.current = false;
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, shouldRouteThroughEarpiece: false, interruptionMode: 'doNotMix' }).catch(() => {});
      await setIsAudioActiveAsync(true).catch(() => {});
    }
    toggleAudio(charlottePlayId, uri);
  };
  // A frase tocou e acabou (e o aluno está na hora de falar): prepara o gravador no iPhone.
  useEffect(() => {
    // Vale nos dois sistemas: sem isso o Android só destravava o microfone 4 s depois de a frase acabar.
    if (isPlaying) { phrasePlayedRef.current = true; return; }
    if (Platform.OS !== 'ios') return;
    if (!phrasePlayedRef.current || pronStatus !== 'listening') return;
    if (!currentStep || currentStep.kind !== 'pronunciation' || currentStep.phrase.type !== 'repeat') return;
    const t = setTimeout(() => { if (!isPlayingRef.current) prepareIosWhenQuiet(); }, 250);
    return () => clearTimeout(t);
  }, [isPlaying, pronStatus, stepIdx]); // eslint-disable-line react-hooks/exhaustive-deps
  // Destrava: a frase terminou; ou tocou e não avisou o fim em 12 s; ou não começou em 4 s (com a lição à vista).
  useEffect(() => {
    if (!micLocked) return;
    if (!isPlaying && phrasePlayedRef.current) { setMicLocked(false); return; }
    if (lsIntroState !== 'hide') return;
    const t = setTimeout(() => setMicLocked(false), isPlaying ? 12000 : 4000);
    return () => clearTimeout(t);
  }, [micLocked, isPlaying, lsIntroState]);
  const fileAsrEndRef = useRef<(() => void) | null>(null);
  useSpeechRecognitionEvent('end', () => { fileAsrEndRef.current?.(); });

  const micGranted = async () => {
    if (micReadyRef.current) return;
    micReadyRef.current = true;
    if (Platform.OS === 'ios' && ASR_AVAILABLE) await ExpoSpeechRecognitionModule.requestPermissionsAsync().catch(() => null);
    setMicAsk(false);
    setMicBlocked(false);
    await prepareRecorderAhead();
    setMicReady(true);
  };

  // Quando o exercício de fala aparece, só CONFERE a permissão (sem abrir o pedido do sistema).
  const checkMicPermission = async () => {
    try {
      const perm = await getRecordingPermissionsAsync();
      if (perm.granted) { await micGranted(); return; }
      if (perm.canAskAgain) setMicAsk(true);
      else { setMicAsk(false); setMicBlocked(true); }
    } catch { setMicAsk(true); }
  };
  useEffect(() => {
    if (!currentStep || currentStep.kind !== 'pronunciation' || currentStep.phrase.type !== 'repeat' || micReadyRef.current) return;
    checkMicPermission();
  }, [stepIdx]); // eslint-disable-line react-hooks/exhaustive-deps
  // Volta dos Ajustes do celular: confere de novo (o aluno pode ter liberado lá).
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => {
      if (st === 'active' && !micReadyRef.current && (micBlocked || micAsk)) checkMicPermission();
    });
    return () => sub.remove();
  }, [micBlocked, micAsk]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Toque no botão enquanto o microfone não está liberado: pede a permissão (sem gravar). */
  const requestMic = async () => {
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (perm.granted) { await micGranted(); return; }
      if (!perm.canAskAgain) { setMicAsk(false); blockMic(); }
    } catch { /* continua em "toque para liberar" */ }
  };
  /** Toque com o microfone bloqueado: tenta o pedido do sistema (o Android às vezes marca "não pedir
   *  de novo" sem ser verdade) e, se ele não liberar, abre os Ajustes do app. */
  const openMicSettings = async () => {
    const perm = await requestRecordingPermissionsAsync().catch(() => null);
    if (perm?.granted) { await micGranted(); return; }
    Linking.openSettings().catch(() => {});
  };

  /** Frase e palavras da frase atual, como dica para o reconhecimento do iPhone. */
  const phraseHintWords = (): string[] => {
    const text = currentStep?.kind === 'pronunciation' ? (currentStep.phrase.text ?? '') : '';
    if (!text) return [];
    const words = text.replace(/[^\p{L}\p{N}' ]+/gu, ' ').split(/\s+/).filter(w => w.length > 2);
    return [...new Set([text, ...words])].slice(0, 20);
  };

  /** Reconhecimento do iPhone sobre o arquivo gravado. Devolve as leituras (vazio se não entendeu). */
  const recognizeFile = (uri: string): Promise<string[]> => new Promise(resolve => {
    speechTranscriptRef.current = '';
    speechAltsRef.current = [];
    asrErrorRef.current = null;
    let done = false;
    const finish = () => {
      if (done) return; done = true; fileAsrEndRef.current = null;
      resolve(speechAltsRef.current.length ? speechAltsRef.current : (speechTranscriptRef.current ? [speechTranscriptRef.current] : []));
    };
    fileAsrEndRef.current = finish;
    setTimeout(finish, 6000);
    try {
      ExpoSpeechRecognitionModule.start({ lang: 'en-US', interimResults: false, maxAlternatives: 3, audioSource: { uri },
        // Dica para o reconhecimento: as palavras da frase (nomes e gíria, como "Felipe" e "bro"). Quem decide é o corretor.
        contextualStrings: phraseHintWords() });
    } catch { finish(); }
  });

  // Gravação em andamento: o toque inicia (startPromiseRef) e o soltar só para DEPOIS de o início terminar.
  // Antes, no Android, soltar enquanto o gravador ainda se preparava fazia o stop chegar antes do record():
  // o gravador seguia gravando sem ninguém parar, e os toques seguintes não faziam nada ("não para").
  const startPromiseRef = useRef<Promise<void> | null>(null);
  const recordStartedAtRef = useRef(0); // quando o record() de fato rodou (0 = não começou)
  const stoppingRef = useRef(false);    // parando/processando: o botão não aceita novo toque

  const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
  const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

  /** Microfone negado no sistema? (o iPhone grava silêncio sem avisar quando o microfone está bloqueado) */
  const micDenied = async () => {
    const perm = await getRecordingPermissionsAsync().catch(() => null);
    return !!perm && !perm.granted;
  };

  const resetAudioAfterRecording = async () => {
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, interruptionMode: 'doNotMix' }).catch(() => {});
    await setIsAudioActiveAsync(true).catch(() => {});
  };

  /** Para o gravador. O Android recusa parar logo depois de começar (ainda sem som gravado): espera e tenta de novo.
   *  Devolve true só se parou de verdade com um arquivo válido. */
  const stopRecorderSafely = async (): Promise<boolean> => {
    // Garante um mínimo de gravação real antes de parar (o MediaRecorder do Android recusa parar sem dados).
    const since = recordStartedAtRef.current ? Date.now() - recordStartedAtRef.current : 0;
    if (Platform.OS === 'android' && since < 600) await wait(600 - since);
    for (let i = 0; i < 2; i++) {
      try { await withTimeout(recorder.stop(), 4000); return true; } catch { /* tenta de novo */ }
      let still = false;
      try { still = !!recorder.getStatus().isRecording; } catch { /* sem status */ }
      if (!still) return false; // o sistema já soltou o gravador; o arquivo não vale
      await wait(500);
    }
    return false;
  };

  // ── Vigia do silêncio ──
  // Lê o nível do som a cada 100 ms. Depois que o aluno falou, ~1,2 s de silêncio para a gravação; sem fala
  // nenhuma em 7 s (10 s no Novice M01), para também (vira "não ouvimos, fale de novo"); no máximo 15 s. O ruído de fundo de cada
  // lugar é aprendido na hora (o menor nível ouvido), e "fala" é ficar bem acima dele.
  const VAD = { tickMs: 100, silenceMs: 1200, noSpeechMs: 7000, maxMs: 15000, minSpeechMs: 250 };
  // Primeiras frases do curso (Novice M01): o aluno ainda está entendendo o microfone; 10 s antes do "sem fala".
  const noSpeechMs = () => (level === 'Novice' && params.moduleId === 'M01' ? 10000 : VAD.noSpeechMs);
  const stopVad = () => {
    if (vadTimerRef.current) { clearInterval(vadTimerRef.current); vadTimerRef.current = null; }
  };
  const startVad = (attempt: number) => {
    stopVad();
    const t0 = Date.now();
    noSpeechFromRef.current = t0;
    heardRef.current = false;
    meterOkRef.current = false;
    let floor = Infinity;
    let speechMs = 0;
    let quietSince = 0;
    vadTimerRef.current = setInterval(() => {
      if (!recordingRef.current || pronAttemptRef.current !== attempt) { stopVad(); return; }
      const now = Date.now();
      const elapsed = now - t0;
      // Segurando o botão: quem para é o soltar (mas a fala continua sendo medida).
      const holding = holdingRef.current;
      if (elapsed >= VAD.maxMs && !holding) { stopVad(); stopRecording('max'); return; }
      let level: number | undefined;
      try { level = recorder.getStatus().metering; } catch { /* sem nível */ }
      // Sem leitura de nível (aparelho que não informa): para só pelo tempo máximo ou pelo toque.
      if (typeof level !== 'number' || Number.isNaN(level)) return;
      meterOkRef.current = true;
      // Silêncio total (o Android informa -160 quando a amplitude é zero): conta como silêncio, mas não
      // entra no ruído de fundo (senão qualquer som baixo passaria a valer como fala).
      if (!isFinite(level) || level <= -100) level = -100;
      else floor = Math.min(floor, level);
      const f = floor === Infinity ? -65 : Math.min(Math.max(floor, -65), -35);
      if (level > Math.max(f + 12, -50)) {
        speechMs += VAD.tickMs;
        quietSince = 0;
        if (speechMs >= VAD.minSpeechMs) heardRef.current = true;
      } else if (level < f + 6) {
        if (holding) return;
        if (heardRef.current) {
          if (!quietSince) quietSince = now;
          if (now - quietSince >= VAD.silenceMs) { stopVad(); stopRecording('silence'); }
        } else if (now - noSpeechFromRef.current >= noSpeechMs()) { stopVad(); stopRecording('no_speech'); }
      } else {
        quietSince = 0; // entre o ruído e a fala: ainda não é silêncio
      }
    }, VAD.tickMs);
  };
  useEffect(() => () => stopVad(), []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Cancela a gravação sem corrigir (ex.: o aluno pediu para ouvir a frase de novo). */
  const cancelRecording = async () => {
    if (!recordingRef.current) return;
    stopVad();
    pronAttemptRef.current += 1; // o que chegar desta gravação é ignorado
    recordingRef.current = false;
    holdingRef.current = false;
    setMicStarting(false);
    if (startPromiseRef.current) await withTimeout(startPromiseRef.current, 5000).catch(() => {});
    if (recordStartedAtRef.current) await stopRecorderSafely().catch(() => false);
    await resetAudioAfterRecording();
    setPronStatus('listening');
  };

  const startRecording = (auto = false) => {
    if (recordingRef.current || stoppingRef.current) return;
    if (!currentStep || currentStep.kind !== 'pronunciation') return;
    // Sem permissão o botão está em "toque para liberar" (requestMic); aqui nunca abre o pedido do sistema.
    if (!micReadyRef.current) return;

    // Para o áudio de referência se estiver tocando. Antes o mic ficava
    // desabilitado enquanto a frase tocava (isPlaying), e ao pedir pra repetir
    // o usuário "não conseguia repetir" se o áudio ainda estava/ficava tocando.
    stopAudio();

    pronAttemptRef.current += 1;
    recordingRef.current = true;
    autoOpenedRef.current = auto;
    tapIgnoredRef.current = false;
    heardRef.current = false;
    meterOkRef.current = false;
    stopReasonRef.current = null;
    recordingStartRef.current = Date.now();
    recordStartedAtRef.current = 0;
    speechTranscriptRef.current = '';
    speechAltsRef.current = [];
    asrErrorRef.current = null;
    setPronHint(null);
    setMicBlocked(false);
    setMicStarting(true);
    usedAsrRef.current = false;

    const p = (async () => {
      try {
        if (preparingRef.current) await preparingRef.current;
        if (recorderPreparedRef.current) {
          recorderPreparedRef.current = false;
        } else {
          await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, interruptionMode: 'doNotMix' });
          await setIsAudioActiveAsync(true).catch(() => {});
          try { await recorder.prepareToRecordAsync(); } catch {
            // Gravador preso de uma tentativa anterior: solta e prepara de novo.
            await recorder.stop().catch(() => {});
            await recorder.prepareToRecordAsync();
          }
        }
        recorder.record();
        recordStartedAtRef.current = Date.now();
        if (recordingRef.current) startVad(pronAttemptRef.current);
        // O "sinal": o botão fica vermelho com "Pode falar" e vibra só quando o gravador já está gravando.
        // Antes ficava vermelho no toque, e quem falava logo perdia o começo (ou tudo, se soltava rápido).
        setMicStarting(false);
        if (recordingRef.current) {
          setPronStatus('recording');
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        }
        // Quanto o gravador levou do toque até gravar, por aparelho (diagnóstico).
        track('mic_start', { ms: Date.now() - recordingStartRef.current, platform: Platform.OS });
      } catch {
        recordStartedAtRef.current = 0;
        setMicStarting(false);
        if (recordingRef.current) {
          recordingRef.current = false;
          if (await micDenied()) blockMic(); else setPronStatus('listening');
        }
      }
    })();
    startPromiseRef.current = p;
    p.finally(() => { if (startPromiseRef.current === p) startPromiseRef.current = null; });
  };

  const stopRecording = async (reason: StopReason = 'tap') => {
    if (!recordingRef.current || stoppingRef.current || !currentStep || currentStep.kind !== 'pronunciation') return;
    // Toque (ou soltar) antes de qualquer fala ouvida: se vier vazia, não é "fale de novo" nem erro.
    const tapBeforeSpeech = (reason === 'tap' || reason === 'release') && meterOkRef.current && !heardRef.current;
    stopReasonRef.current = tapBeforeSpeech ? 'tap_before_speech' : reason;

    stopVad();
    holdingRef.current = false;
    const attempt = pronAttemptRef.current;
    const stale = () => pronAttemptRef.current !== attempt;
    const heldMs = Date.now() - recordingStartRef.current;
    recordingRef.current = false;
    stoppingRef.current = true;
    setMicStarting(false);
    // "Processando": o botão some até o gravador parar de verdade e a fala ser conferida.
    setPronStatus('assessing');

    // Tempo-limite de segurança: o botão nunca fica preso (gravador ou internet que não respondem).
    const safety = setTimeout(() => {
      if (stale()) return;
      pronAttemptRef.current += 1; // o que chegar depois é ignorado
      stoppingRef.current = false;
      logAttempt(userId, { ...pronLogBase(), event: 'asr_error', errorCode: 'stop_timeout' });
      resetAudioAfterRecording();
      setPronStatus('error');
    }, 25000);

    try {
      // Espera o início terminar (o gravador pode ainda estar ligando).
      if (startPromiseRef.current) await withTimeout(startPromiseRef.current, 5000).catch(() => {});
      if (stale()) return;
      const started = recordStartedAtRef.current > 0;

      // Toque rápido (sem segurar) ou soltou antes de o microfone ligar: não corrige, só orienta.
      if (!started || heldMs < 300) {
        if (started) await stopRecorderSafely();
        await resetAudioAfterRecording();
        if (stale()) return;
        if (!started && await micDenied()) { blockMic(); return; }
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        showPronHint(isPortuguese ? 'Fale a frase depois que o botão ficar vermelho.' : 'Say the phrase after the button turns red.');
        setPronStatus('listening');
        return;
      }

      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      const stopped = await stopRecorderSafely();
      await resetAudioAfterRecording();
      if (stale()) return;
      if (!stopped) {
        // O sistema não entregou a gravação (Android). Não é erro do aluno: pede para gravar de novo.
        logAttempt(userId, { ...pronLogBase(), event: 'asr_error', errorCode: 'stop_rejected' });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        showPronHint(isPortuguese ? 'Não deu para gravar. Toque no microfone e fale a frase de novo.' : "Couldn't record that. Tap the mic and say the phrase again.");
        setPronStatus('listening');
        return;
      }
      const audioUri = recorder.uri;
      if (!audioUri) { setPronStatus('error'); return; }
      const isWav = audioUri.toLowerCase().endsWith('.wav');

      // iPhone: reconhecimento do aparelho sobre o arquivo.
      if (Platform.OS === 'ios' && isWav && ASR_AVAILABLE && !asrBrokenRef.current) {
        const alts = await recognizeFile(audioUri);
        // O reconhecimento usa a sessão de áudio: devolve o som para o alto-falante.
        await resetAudioAfterRecording();
        if (stale()) return;
        if (alts.length) { usedAsrRef.current = true; finishPronAttempt(alts, 'device'); return; }
        const err = asrErrorRef.current;
        if (err && ASR_BROKEN.has(err)) {
          asrBrokenRef.current = true;
          logAttempt(userId, { ...pronLogBase(), event: 'asr_error', errorCode: err });
        }
        // Nada entendido no aparelho: confere pelo servidor antes de reprovar.
      }

      // Android (e reserva do iPhone): transcrição pelo servidor.
      const formData = new FormData();
      formData.append('audio', { uri: audioUri, name: isWav ? 'recording.wav' : 'recording.m4a', type: isWav ? 'audio/wav' : 'audio/x-m4a' } as unknown as Blob);
      if (userId) formData.append('userId', userId);
      // Dica para a transcrição: a frase que o aluno está treinando (quem decide se acertou é o corretor).
      if (currentStep.phrase.text) formData.append('target', currentStep.phrase.text.slice(0, 200));

      const res = await fetch(`${API_BASE_URL}/api/transcribe`, { method: 'POST', body: formData });
      if (!res.ok) throw new Error('Transcription failed');
      const data = await res.json();
      if (stale()) return;

      const transcript = (data.transcription as string) ?? '';
      // Nada ouvido e microfone negado: mostra o caminho para liberar em vez de "não ouvimos" de novo.
      if (!transcript && await micDenied()) { if (!stale()) blockMic(); return; }
      if (stale()) return;
      if (!transcript && tapBeforeSpeech) {
        // Parou no toque antes de falar e nada foi dito: só orienta e reabre o microfone.
        logAttempt(userId, { ...pronLogBase(), event: 'mic_tap', source: 'server', stopReason: 'tap_before_speech' });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        showPronHint(isPortuguese ? 'Pode falar a frase: o microfone abre de novo e para sozinho quando você terminar.' : 'Go ahead and say the phrase: the mic opens again and stops by itself when you finish.');
        autoArmRef.current = true;
        setPronStatus('listening');
        return;
      }
      finishPronAttempt(transcript ? [transcript] : [], 'server');
    } catch (e) {
      if (stale()) return;
      logAttempt(userId, { ...pronLogBase(), event: 'asr_error', errorCode: e instanceof Error ? e.message.slice(0, 60) : 'erro' });
      setPronStatus('error');
    } finally {
      clearTimeout(safety);
      stoppingRef.current = false;
      prepareRecorderAhead(); // próxima tentativa (ou próxima frase) já com o gravador pronto
    }
  };

  // Microfone abre sozinho: quando a frase termina de tocar (ou no "Tentar de novo"), sem precisar do botão.
  useEffect(() => {
    if (!autoArmRef.current) return;
    if (pronStatus !== 'listening' || micLocked || isPlaying || !micReady || micAsk || micBlocked || lsIntroState !== 'hide') return;
    if (!currentStep || currentStep.kind !== 'pronunciation' || currentStep.phrase.type !== 'repeat') return;
    // Só depois de a frase tocar (se ela tem áudio): nunca grava por cima da voz da Charlotte.
    if (charlotteAudioUriRef.current && !phrasePlayedRef.current) return;
    const t = setTimeout(() => {
      if (!autoArmRef.current || recordingRef.current || stoppingRef.current || isPlayingRef.current) return;
      autoArmRef.current = false;
      startRecording(true);
    }, 450);
    return () => clearTimeout(t);
  }, [pronStatus, micLocked, isPlaying, micReady, micAsk, micBlocked, lsIntroState, stepIdx, charlotteAudioUri]); // eslint-disable-line react-hooks/exhaustive-deps

  // Botão do microfone: toque abre (e para sozinho no silêncio); toque com ele aberto para; segurar e
  // soltar também funciona (quem já se acostumou a segurar não perde a fala).
  const onMicPressIn = () => {
    pressInAtRef.current = Date.now();
    if (recordingRef.current) {
      // Microfone aberto sozinho e nada ouvido ainda: o aluno tocou para começar. Não para; segue gravando,
      // reinicia o prazo de "sem fala" e avisa. Só o 1º toque (o 2º para, para ninguém ficar preso) e só
      // em aparelho que informa o nível do som (sem ele não dá para saber se já houve fala).
      if (autoOpenedRef.current && meterOkRef.current && !heardRef.current && !tapIgnoredRef.current) {
        tapIgnoredRef.current = true;
        noSpeechFromRef.current = Date.now();
        stopOnReleaseRef.current = false;
        holdingRef.current = true; // se segurar e falar, o soltar para (como no "segurar para falar")
        logAttempt(userId, { ...pronLogBase(), event: 'mic_tap', stopReason: 'tap_before_speech' });
        showPronHint(isPortuguese ? 'Pode falar, o microfone já está aberto.' : 'Go ahead, the mic is already open.');
        return;
      }
      stopOnReleaseRef.current = true;
      return;
    }
    stopOnReleaseRef.current = false;
    holdingRef.current = true;
    autoArmRef.current = false;
    startRecording();
  };
  const onMicPressOut = () => {
    const held = Date.now() - pressInAtRef.current;
    const wasHolding = holdingRef.current;
    holdingRef.current = false;
    if (stopOnReleaseRef.current) { stopOnReleaseRef.current = false; stopRecording('tap'); return; }
    if (wasHolding && held >= 600 && recordingRef.current) stopRecording('release');
  };

  // ── Pronunciation: listen_write check ─────────────────────
  const checkListenWrite = () => {
    if (!currentStep || currentStep.kind !== 'pronunciation') return;
    if (!listenWriteAnswer.trim()) return;
    const u = listenWriteAnswer.trim().toLowerCase().replace(/[.,!?]/g, '');
    const c = (currentStep.phrase.text ?? '').toLowerCase().replace(/[.,!?]/g, '');
    const words   = c.split(' ').filter(w => w.length > 2);
    const matched = words.filter(w => u.includes(w)).length;
    const correct = matched >= Math.ceil(words.length * 0.7);
    setListenWriteCorrect(correct);
    const xp = correct ? 8 : 0;
    saveExercise({ level, moduleIndex, topicIndex, exerciseType: 'listen_write', isCorrect: correct, xpEarned: xp,
      exerciseData: { question: currentStep.phrase.text, correctAnswer: currentStep.phrase.text, userAnswer: listenWriteAnswer.trim() } });
    if (correct) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      soundEngine.play('answer_correct').catch(() => {});
    } else {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      soundEngine.play('answer_wrong').catch(() => {});
      setSessionErrors(prev => prev + 1);
    }
    const message = correct
      ? (isPortuguese ? 'Correto! Boa escuta.' : 'Correct! Great listening.')
      : (isPortuguese ? 'Quase lá — ouça novamente.' : 'Almost there — listen again.');
    showPronResult({ state: correct ? 'correct' : 'error', message, xp });
  };

  // ── Advance step ───────────────────────────────────────────
  const handleNext = async () => {
    stopAudio(); // para o áudio do step atual ao avançar (inclusive pron → grammar)
    setWordOrderPlaced([]);
    setWordOrderPool([]);
    const next = stepIdx + 1;
    if (next >= totalSteps) {
      // v2 progress write — compute score, save to learn_history_v2.
      // 1 retentativa de exercício não conta como erro extra (sessionErrors
      // só incrementa na PRIMEIRA falha de cada step). Score = % de steps
      // sem erro. Ajustes finos vêm quando rolarmos métricas de produção.
      if (isV2 && params.moduleId && params.unitId && totalSteps > 0) {
        const activityType: 'grammar' | 'speaking' =
          params.activity === 'ls' ? 'speaking' : 'grammar';
        // Speaking: média do ÚLTIMO score de cada step (retry sobrescreve).
        // Grammar: 100 − % de erros entre as tentativas. Igual antes.
        let rawScore: number;
        if (activityType === 'speaking') {
          const map = pronScoresRef.current;
          const values = Array.from(map.values());
          rawScore = values.length > 0
            ? Math.round(values.reduce((s, x) => s + x, 0) / values.length)
            : 0;
        } else {
          rawScore = Math.round(((totalSteps - sessionErrors) / totalSteps) * 100);
        }
        const finalScore = Math.max(0, Math.min(100, rawScore));
        const threshold = isFirstActivity || isPreNovice ? 0 : activityType === 'grammar' ? 70 : activityType === 'speaking' ? 60 : 100;
        const prevRow = v2Progress.get(params.moduleId, params.unitId, activityType);
        const previous = typeof prevRow?.score === 'number' && (prevRow?.attempts ?? 0) > 0 ? prevRow.score : null;
        setCompletedActivityScore({ score: finalScore, threshold, activityType, previous });
        try {
          await v2Progress.saveAttempt(
            params.moduleId, params.unitId, activityType, finalScore, isFirstActivity || isPreNovice,
          );
        } catch (e) {
          console.warn('[v2Progress] save attempt failed', e);
        }
      }

      if (isV2 && userId && params.moduleId && params.unitId) {
        addTrailVocab(userId, level, params.moduleId, params.unitId).then(n => { if (n > 0) setNewWords(n); });
      }
      setIsComplete(true);
      if (userId) track('lesson_completed', { level, module: moduleIndex, topic: topicIndex, isReview: false, v2: isV2 });
      // O som de tópico/módulo concluído sai do saveAttempt quando a atividade fecha a unidade (useLearnProgressV2).
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
      setTimeout(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy), 120);
      setTimeout(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success), 280);
    } else {
      setStepIdx(next);
    }
  };

  const progress = totalSteps > 0 ? (stepIdx + 1) / totalSteps : 0;

  const topicTitle = topic?.title ?? '';
  const tenseTag   = (topic && (topic as any).tense) ? String((topic as any).tense) : '';

  // ── Completion screen ──────────────────────────────────────
  // Correção de rota (Primeiros passos): N01 com 2 ou mais erros nos 5 primeiros exercícios.
  const routeOffer = isComplete && level === 'Novice' && isFirstActivity && sessionErrors >= 2
    && !profile?.start_from_zero && profile?.prenovice_group !== 'control' && prenoviceOnboardingEnabled(profile);
  const acceptRouteOffer = async () => {
    track('route_offer_accepted', { to: 'prenovice' });
    let ok = false;
    try {
      if (userId) {
        const { error } = await supabase.from('charlotte_users').update({ start_from_zero: true }).eq('id', userId);
        ok = !error;
      }
      if (ok) await refreshProfile();
    } catch { ok = false; }
    // Sem gravar, a trilha não mostraria os Primeiros passos: fica aqui e deixa tentar de novo.
    if (!ok) {
      appAlert(
        systemIsPt ? 'Não foi possível salvar' : "Couldn't save",
        systemIsPt ? 'Confira a internet e toque de novo em "Começar pelos Primeiros passos".' : 'Check your connection and tap "Start with First Steps" again.',
      );
      return;
    }
    router.replace({ pathname: '/(app)/aula', params: { id: 'pre-novice-01' } } as any);
  };
  useEffect(() => { if (routeOffer) track('route_offer_shown', { to: 'prenovice' }); }, [routeOffer]); // eslint-disable-line react-hooks/exhaustive-deps
  if (isComplete) {
    const done = completedActivityScore;
    const passedNow = !!done && done.score >= done.threshold;
    const nextLabel = isV2 && passedNow && !isTasteExtra && !isPreNovice
      ? (done!.activityType === 'grammar' ? 'Listening & Speaking' : done!.activityType === 'speaking' ? 'Role-play' : null)
      : null;
    const firstDay = !isTasteExtra && !!profile?.created_at && Date.now() - new Date(profile.created_at).getTime() < 24 * 3600000;
    const callHost = characterInfo(profile?.active_character).name;
    // ── Tela de conclusão: APRENDIZADO NORMAL ──────────────────
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'left', 'right']}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
          {firstLesson ? (
            // 1ª lição da conta: a Charlotte comemorando, de corpo inteiro.
            <Image
              source={require('@/assets/charlotte-cheer-full.webp')}
              style={{ height: 220, aspectRatio: 420 / 868, marginBottom: 12 }}
              contentFit="contain"
              accessibilityLabel="Charlotte"
            />
          ) : (
            <View style={{
              width: 88, height: 88, borderRadius: 44,
              backgroundColor: '#DCFF4A',
              alignItems: 'center', justifyContent: 'center', marginBottom: 24,
            }}>
              <CheckCircle size={44} color={C.navy} weight="fill" />
            </View>
          )}
          <AppText display style={{ fontSize: 30, fontWeight: '800', color: C.navy, marginBottom: 8, textAlign: 'center' }}>
            {firstLesson
              ? (isPortuguese ? 'Primeira lição concluída!' : 'First lesson done!')
              : (isPortuguese ? 'Tópico concluído!' : 'Topic complete!')}
          </AppText>
          <AppText style={{ fontSize: 15, color: C.navyMid, textAlign: 'center', lineHeight: 22, marginBottom: 14 }}>
            {firstLesson
              ? (isPortuguese ? 'Seu inglês começou hoje. Amanhã tem mais.' : 'Your English started today. More tomorrow.')
              : topicTitle}
          </AppText>
          {/* Correção de rota (Primeiros passos): errou 2 ou mais dos 5 primeiros exercícios do N01. Não vale para
              o grupo de controle do teste, nem para quem já começou do zero. */}
          {routeOffer && (
            <View style={{ width: '100%', maxWidth: 360, backgroundColor: C.navy, borderRadius: 18, padding: 16, marginBottom: 14, gap: 12 }}>
              <AppText style={{ fontSize: 15, lineHeight: 21, color: '#FFF' }}>
                {isPortuguese
                  ? 'Quer começar pelos Primeiros passos? São aulas curtas em vídeo com as palavras do dia a dia, para chegar aqui com mais segurança.'
                  : 'Want to start with First Steps? Short video lessons with everyday words, so you come back here more confident.'}
              </AppText>
              <TouchableOpacity onPress={acceptRouteOffer} activeOpacity={0.85}
                style={{ backgroundColor: '#DCFF4A', borderRadius: 14, paddingVertical: 12, alignItems: 'center' }}>
                <AppText style={{ fontSize: 15, fontWeight: '800', color: C.navy }}>{isPortuguese ? 'Começar pelos Primeiros passos' : 'Start with First Steps'}</AppText>
              </TouchableOpacity>
            </View>
          )}
          {/* Desafio dos 7 dias aceito na abertura: o 1º dia já conta. */}
          {firstLesson && streakStatus?.challenge?.status === 'active' && (
            <View style={{ width: '100%', maxWidth: 360, backgroundColor: C.navy, borderRadius: 18, padding: 14, marginBottom: 14, gap: 10 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <AppText display style={{ fontSize: 17, fontWeight: '800', color: '#FFF' }}>
                  {isPortuguese ? `Dia ${Math.max(1, streakStatus.challenge.day)} de 7` : `Day ${Math.max(1, streakStatus.challenge.day)} of 7`}
                </AppText>
                <AppText style={{ fontSize: 12, fontWeight: '700', color: '#DCFF4A' }}>
                  {isPortuguese ? 'Desafio dos 7 dias' : '7-day challenge'}
                </AppText>
              </View>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {Array.from({ length: 7 }, (_, i) => (
                  <View key={i} style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: i < Math.max(1, streakStatus.challenge!.day) ? '#DCFF4A' : 'rgba(255,255,255,0.14)' }} />
                ))}
              </View>
            </View>
          )}
          {/* Destaque "na hora": o que esta sessão teve de especial. */}
          {(() => {
            const c = completedActivityScore;
            const pt = isPortuguese;
            let text: string | null = null;
            if (c && c.score >= c.threshold) {
              const fmt = (n: number) => (c.activityType === 'speaking' ? (pt ? `nota ${n}` : `a score of ${n}`) : `${n}%`);
              if (c.previous != null && c.score > c.previous) {
                text = pt ? `Subiu de ${fmt(c.previous)} para ${fmt(c.score)}. Seu melhor nesta atividade!` : `Up from ${fmt(c.previous)} to ${fmt(c.score)}. Your best on this activity!`;
              } else if (c.score === 100) {
                text = c.activityType === 'speaking'
                  ? (pt ? 'Pronúncia nota 100. Impecável!' : 'Pronunciation score 100. Flawless!')
                  : (pt ? 'Sem nenhum erro. Mandou muito bem!' : 'Not a single mistake. Great job!');
              } else if (c.previous == null) {
                text = c.activityType === 'speaking'
                  ? (pt ? `Nota ${c.score} na pronúncia logo de primeira.` : `A pronunciation score of ${c.score} on your first try.`)
                  : (pt ? `${totalSteps - sessionErrors} de ${totalSteps} certas logo de primeira.` : `${totalSteps - sessionErrors} of ${totalSteps} right on your first try.`);
              }
            } else if (!c && totalSteps > 0) {
              text = sessionErrors === 0
                ? (pt ? 'Sem nenhum erro. Mandou muito bem!' : 'Not a single mistake. Great job!')
                : (pt ? `${totalSteps - sessionErrors} de ${totalSteps} certas.` : `${totalSteps - sessionErrors} of ${totalSteps} right.`);
            }
            if (!text) return null;
            return (
              <View style={{ backgroundColor: 'rgba(8,128,74,0.10)', borderRadius: 14, paddingHorizontal: 16, paddingVertical: 10, marginBottom: 14, maxWidth: 340 }}>
                <AppText style={{ fontSize: 14, fontWeight: '700', color: '#08804A', textAlign: 'center', lineHeight: 20 }}>{text}</AppText>
              </View>
            );
          })()}
          <View style={{ backgroundColor: C.navy, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 6, marginBottom: newWords > 0 ? 12 : 32 }}>
            <AppText style={{ fontSize: 14, fontWeight: '800', color: '#DCFF4A' }}>
              +{sessionXP} XP
            </AppText>
          </View>
          {/* A coleção cresce sozinha: as palavras do tópico entraram no Vocabulário (revisão a partir de amanhã). */}
          {newWords > 0 && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F1FFB8', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 9, marginBottom: 32, maxWidth: 340 }}>
              <BookOpen size={17} color={C.navy} weight="fill" />
              <AppText style={{ flexShrink: 1, fontSize: 13.5, fontWeight: '700', color: C.navy, lineHeight: 19 }}>
                {isPortuguese
                  ? `${newWords} ${newWords === 1 ? 'palavra nova entrou' : 'palavras novas entraram'} no seu Vocabulário`
                  : `${newWords} new ${newWords === 1 ? 'word' : 'words'} added to your Vocabulary`}
              </AppText>
            </View>
          )}
          {/* Resumo do dia: o aluno sai sabendo o que fez hoje e quanto falta para a meta. */}
          {dayProgress && dayProgress.activities > 0 && (() => {
            const p = dayProgress; const pt = isPortuguese;
            const hit = p.activities >= p.goal;
            const cell = (big: string, small: string) => (
              <View style={{ flex: 1, alignItems: 'center' }}>
                <AppText display style={{ fontSize: 22, fontWeight: '800', color: C.navy }}>{big}</AppText>
                <AppText style={{ fontSize: 11.5, fontWeight: '600', color: C.navyMid, marginTop: 1 }}>{small}</AppText>
              </View>
            );
            return (
              <View style={{ width: '100%', maxWidth: 360, borderRadius: 18, borderWidth: 1, borderColor: C.border, backgroundColor: C.card, paddingVertical: 14, paddingHorizontal: 12, marginTop: newWords > 0 ? -18 : 0, marginBottom: 24 }}>
                <AppText style={{ fontSize: 11, fontWeight: '800', color: C.navyLight, letterSpacing: 0.8, textTransform: 'uppercase', textAlign: 'center', marginBottom: 10 }}>
                  {pt ? 'Seu dia até agora' : 'Your day so far'}
                </AppText>
                <View style={{ flexDirection: 'row' }}>
                  {cell(`${p.activities}`, pt ? (p.activities === 1 ? 'atividade' : 'atividades') : (p.activities === 1 ? 'activity' : 'activities'))}
                  {cell(`+${p.xp}`, 'XP')}
                  {cell(`${p.minutes}`, pt ? 'min de estudo' : 'min studied')}
                </View>
                <View style={{ marginTop: 12, borderRadius: 10, paddingVertical: 8, alignItems: 'center', backgroundColor: hit ? '#F1FFB8' : C.bg }}>
                  <AppText style={{ fontSize: 13, fontWeight: '700', color: C.navy, textAlign: 'center' }}>
                    {hit
                      ? (pt ? 'Meta de hoje cumprida' : "Today's goal done")
                      : (pt ? `Falta ${p.goal - p.activities} ${p.goal - p.activities === 1 ? 'atividade' : 'atividades'} para a meta de hoje` : `${p.goal - p.activities} more for today's goal`)}
                  </AppText>
                </View>
              </View>
            );
          })()}

          {/* Banner: score < threshold ⇒ proxima atividade nao destrava */}
          {(() => {
            const c = completedActivityScore;
            if (!c || c.score >= c.threshold) return null;
            const nextActivityLabel = c.activityType === 'grammar'
              ? (isPortuguese ? 'Listening & Speaking' : 'Listening & Speaking')
              : c.activityType === 'speaking'
              ? (isPortuguese ? 'Role-play' : 'Role-play')
              : (isPortuguese ? 'Guided Chat' : 'Guided Chat');
            return (
              <View style={{
                width: '100%', maxWidth: 360,
                backgroundColor: 'rgba(255,79,139,0.08)',
                borderWidth: 1, borderColor: 'rgba(255,79,139,0.25)',
                borderRadius: 16, padding: 18, marginBottom: 20, alignItems: 'center',
              }}>
                <AppText style={{ fontSize: 14, color: '#D12A64', fontWeight: '700', textAlign: 'center', marginBottom: 6 }}>
                  {isPortuguese
                    ? `Você fez ${c.score}%. Precisa de ${c.threshold}% pra desbloquear ${nextActivityLabel}.`
                    : `You scored ${c.score}%. Need ${c.threshold}% to unlock ${nextActivityLabel}.`}
                </AppText>
                <TouchableOpacity
                  onPress={() => {
                    // Refazer: re-route mesmo path/params, reseta estado
                    router.replace({
                      pathname: '/(app)/learn-session',
                      params: { ...params } as any,
                    });
                  }}
                  style={{
                    marginTop: 10, backgroundColor: '#D12A64',
                    borderRadius: 12, paddingVertical: 11, paddingHorizontal: 22,
                  }}
                >
                  <AppText style={{ fontSize: 14, fontWeight: '800', color: '#FFF' }}>
                    {isPortuguese ? 'Refazer' : 'Try again'}
                  </AppText>
                </TouchableOpacity>
              </View>
            );
          })()}

          {/* "Continuar" so faz sentido se passou (tem proxima activity)
              OU se eh v1 (fluxo legado sem threshold). v2 + nao passou:
              esconde botao (banner ja oferece Refazer; link Voltar abaixo). */}
          {(() => {
            const c = completedActivityScore;
            const v2NotPassed = isV2 && c && c.score < c.threshold;
            if (v2NotPassed) return null;
            return (
              <TouchableOpacity
                onPress={() => {
                  // Atividade extra da degustação: o resto do tópico libera amanhã; agora, a oferta.
                  if (isTasteExtra) {
                    track('taste_extra_done', { level, passed: !!(c && c.score >= c.threshold) });
                    router.replace('/(app)/(tabs)' as any);
                    setTimeout(() => openPaywall('taste_extra'), 400);
                    return;
                  }
                  // Primeiros passos: Palavras é a última atividade da unidade; volta para a trilha.
                  if (isPreNovice) { router.replace('/(app)/(tabs)' as any); return; }
                  if (isV2) {
                    const passed = c && c.score >= c.threshold;
                    if (passed && params.moduleId && params.unitId) {
                      if (c.activityType === 'grammar') {
                        router.replace({
                          pathname: '/(app)/learn-session',
                          params: { v: 'v2', level, moduleId: params.moduleId, unitId: params.unitId, activity: 'ls', intro: '1' } as any,
                        });
                        return;
                      }
                      if (c.activityType === 'speaking') {
                        router.replace({
                          pathname: '/(app)/roleplay-exercise' as any,
                          params: { level, moduleId: params.moduleId, unitId: params.unitId } as any,
                        });
                        return;
                      }
                    }
                    router.replace('/(app)/(tabs)' as any);
                  }
                }}
                style={{ backgroundColor: C.navy, borderRadius: 16, paddingVertical: 15, paddingHorizontal: 40, marginBottom: nextLabel ? 8 : 16 }}
              >
                <AppText style={{ fontSize: 15, fontWeight: '800', color: '#FFF' }}>{isPortuguese ? 'Continuar trilha' : 'Continue trail'}</AppText>
              </TouchableOpacity>
            );
          })()}
          {/* O que vem agora: quem faz 4+ atividades no 1º dia volta 2x mais no dia seguinte. */}
          {nextLabel && (
            <AppText style={{ fontSize: 13, color: C.navyLight, fontWeight: '600', marginBottom: 16, textAlign: 'center' }}>
              {isPortuguese ? `Próximo: ${nextLabel}` : `Next: ${nextLabel}`}
            </AppText>
          )}
          {/* 1º dia: a ligação com o personagem como alternativa para seguir agora. */}
          {firstDay && (
            <TouchableOpacity
              onPress={() => { track('lesson_end_call_tap', { level, activity: params.activity ?? 'both' }); router.replace('/(app)/(tabs)/livevoice' as any); }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderColor: C.border, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 22, marginBottom: 16 }}
            >
              <Phone size={16} color={C.navy} weight="fill" />
              <AppText style={{ fontSize: 14, fontWeight: '700', color: C.navy }}>
                {isPortuguese ? `Ou ligue para ${callHost}` : `Or call ${callHost}`}
              </AppText>
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={() => router.replace('/(app)/(tabs)' as any)}>
            <AppText style={{ fontSize: 14, color: C.navyLight, fontWeight: '600' }}>{isPortuguese ? 'Voltar' : 'Back'}</AppText>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (lsIntroState === 'checking') return <View style={{ flex: 1, backgroundColor: C.navy }} />;

  if (showLsIntro) {
    const n = totalSteps || 5;
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: C.navy }} edges={['top', 'bottom', 'left', 'right']}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
          <View style={{ width: 112, height: 112, borderRadius: 56, backgroundColor: '#DCFF4A', alignItems: 'center', justifyContent: 'center' }}>
            <Microphone size={52} color={C.navy} weight="fill" />
          </View>
          <AppText display style={{ fontSize: 32, lineHeight: 37, fontWeight: '800', color: '#FFFFFF', textAlign: 'center', letterSpacing: -0.8, marginTop: 28 }}>
            {isPortuguese ? 'Agora é sua vez\nde falar' : 'Now it’s your\nturn to speak'}
          </AppText>
          <AppText style={{ fontSize: 17, lineHeight: 25, color: 'rgba(255,255,255,0.78)', textAlign: 'center', marginTop: 12 }}>
            {isPortuguese
              ? `${n} frases, cerca de 1 minuto. Ouça e repita em voz alta.`
              : `${n} sentences, about 1 minute. Listen and repeat out loud.`}
          </AppText>
        </View>
        <View style={{ paddingHorizontal: 24, paddingBottom: 16 }}>
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => { track('ls_intro_go', { level, unitId: params.unitId ?? null }); setShowLsIntro(false); lsIntroRef.current?.open(); }}
            style={{ height: 58, borderRadius: 29, backgroundColor: '#DCFF4A', alignItems: 'center', justifyContent: 'center' }}
          >
            <AppText display style={{ fontSize: 18, fontWeight: '800', color: C.navy }}>{isPortuguese ? 'Bora!' : "Let's go!"}</AppText>
          </TouchableOpacity>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => {
              track('ls_intro_later', { level, unitId: params.unitId ?? null });
              if (lsIntroRef.current) lsIntroRef.current.later = true;
              router.replace('/(app)/(tabs)' as any);
            }}
            style={{ alignSelf: 'center', paddingVertical: 16, paddingHorizontal: 20 }}
          >
            <AppText style={{ fontSize: 15, fontWeight: '600', color: 'rgba(255,255,255,0.7)' }}>{isPortuguese ? 'Agora não dá pra falar' : "I can't speak right now"}</AppText>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (!currentStep) return null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.card }} edges={['top', 'left', 'right']}>

      {/* ── Header ── */}
      <View style={{
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingHorizontal: 16, height: 52,
        borderBottomWidth: 1, borderBottomColor: C.border,
        position: 'relative',
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, zIndex: 2 }}>
          <TouchableOpacity onPress={() => goBack()} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
            <ArrowLeft size={22} color={C.navy} weight="bold" />
          </TouchableOpacity>
          {/* Reportar problema neste exercício (vai com o que está na tela). */}
          <ReportIssueButton
            kind={currentStep.kind === 'pronunciation' ? 'speech' : 'grammar'}
            getContext={() => ({
              screen: 'learn-session', level, moduleId: params.moduleId ?? null, unitId: params.unitId ?? null,
              activity: params.activity ?? null, stepIdx,
              exercise: (currentStep.kind === 'pronunciation' ? currentStep.phrase : currentStep.exercise) as unknown as Record<string, unknown>,
              userAnswer: currentStep.kind === 'pronunciation' ? null : (userAnswer || null),
              transcript: currentStep.kind === 'pronunciation' ? (speechTranscriptRef.current || null) : null,
            })}
          />
        </View>
        {/* Titulo absoluto — centraliza na largura TOTAL do header, nao
            entre o arrow e o badge. pointerEvents:none deixa toques passarem. */}
        <View pointerEvents="none" style={{ position: 'absolute', left: 100, right: 100, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
          <AppText display style={{ fontSize: 18, fontWeight: '800', color: C.navy, letterSpacing: -0.3, maxWidth: '100%', textAlign: 'center' }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
            {topicTitle}
          </AppText>
          {!!tenseTag && (
            <AppText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ fontSize: 9, fontWeight: '700', color: C.navyLight, textTransform: 'uppercase', letterSpacing: 1, marginTop: 2 }}>
              {tenseTag}
            </AppText>
          )}
        </View>
        <TouchableOpacity onPress={() => router.push({ pathname: '/(app)/stats', params: { sessionXP: String(sessionXP), totalXP: String(baseTotalXP + sessionXP), userId: userId ?? '', userLevel: userLevel ?? 'Inter', userName: '' } })} activeOpacity={0.7} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} style={{ zIndex: 2 }}>
          <AnimatedXPBadge xp={baseTotalXP + sessionXP} iconSize={13} fontSize={13} padH={10} padV={5} />
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: '#FAF7F0' }} behavior="padding">
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1, backgroundColor: '#FAF7F0' }}
          contentContainerStyle={{
            padding: 20,
            // Espaco extra no fim quando o footer (resultado / botao Verificar)
            // sobe — sem isso a ultima opcao de MC longo fica atras do footer.
            paddingBottom: currentStep.kind === 'pronunciation' && pronStatus === 'result'
              ? 300
              : (currentStep.kind === 'grammar' && gStatus === 'submitted' ? 280 : 80),
            flexGrow: 1,
          }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          // Sempre rolável (sem elástico quando cabe): com fonte/zoom grandes ou teclado aberto, a frase do
          // fill_gap/word_bank ficava escondida atrás de Dica/Verificar e não dava para rolar.
          alwaysBounceVertical={false}
        >
          {/* ── Progress (sem chip de tipo, mesmo padrao do grammar) ── */}
          <View style={{ marginBottom: 20 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', marginBottom: 8 }}>
              <AppText style={{ fontSize: 12, color: C.navyLight, fontWeight: '600' }}>
                {stepIdx + 1} / {totalSteps}
              </AppText>
            </View>
            <QueizyWave progress={progress} height={14} strokeWidth={4} />
          </View>

          {/* 1ª lição da conta: a Charlotte tranquiliza no 1º exercício. */}
          {firstLesson && stepIdx === 0 && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.navy, borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14, marginBottom: 16 }}>
              <CharlotteAvatar size="md" />
              <AppText style={{ flex: 1, fontSize: 14, lineHeight: 20, color: '#FFF' }}>
                <AppText style={{ fontSize: 14, fontWeight: '800', color: '#DCFF4A' }}>{isPortuguese ? 'Sua primeira lição! ' : 'Your first lesson! '}</AppText>
                {isPortuguese ? 'Errar faz parte. Se travar, toque em "Me ajuda" que eu explico.' : 'Mistakes are part of it. If you get stuck, tap "Help me" and I\'ll explain.'}
              </AppText>
            </View>
          )}

          {/* ── Cartão de palavras (Primeiros passos): as palavras novas antes de qualquer pergunta. ── */}
          {currentStep.kind === 'grammar' && currentStep.exercise.type === 'learn_card' && (
            <View style={{ flex: 1 }}>
              <View style={{ backgroundColor: accentBg, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 16, alignSelf: 'center' }}>
                <AppText style={{ fontSize: 12, color: accent, fontWeight: '700', textAlign: 'center' }}>
                  {isPortuguese ? 'Toque em cada uma para ouvir.' : 'Tap each one to listen.'}
                </AppText>
              </View>
              <AppText display style={{ fontSize: 24, fontWeight: '800', color: C.navy, marginBottom: 14 }}>
                {isPortuguese ? (currentStep.exercise.sentence ?? 'Palavras de hoje') : 'New words'}
              </AppText>
              <View style={{ gap: 10 }}>
                {(currentStep.exercise.cards ?? []).map((card, i) => (
                  <TouchableOpacity
                    key={i}
                    onPress={() => playGrammarListen(card.en.split(' / ')[0], `card-${stepIdx}-${i}`)}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel={`${card.en}: ${card.pt}`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 14, borderWidth: 2, borderColor: C.border, backgroundColor: C.card, paddingHorizontal: 16, paddingVertical: 14 }}
                  >
                    <SpeakerHigh size={22} color={accent} weight="fill" />
                    <View style={{ flex: 1 }}>
                      <AppText style={{ fontSize: 17, fontWeight: '800', color: C.navy }}>{card.en}</AppText>
                      {isPortuguese && <AppText style={{ fontSize: 14, color: C.navyMid, marginTop: 2 }}>{card.pt}</AppText>}
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
              {isPortuguese && !!currentStep.exercise.explanation && (
                <AppText style={{ fontSize: 14, color: C.navyMid, lineHeight: 20, marginTop: 16 }}>{currentStep.exercise.explanation}</AppText>
              )}
            </View>
          )}

          {/* ── GRAMMAR (full-screen, no card wrapper) ── */}
          {currentStep.kind === 'grammar' && currentStep.exercise.type !== 'learn_card' && (
            <View style={{ flex: 1 }}>
              {/* Instruction — bubble na cor do nível, sem avatar, centralizado */}
              <View style={{ backgroundColor: accentBg, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 16, alignSelf: 'center' }}>
                <AppText style={{ fontSize: 12, color: accent, fontWeight: '700', textAlign: 'center' }}>
                  {currentStep.exercise.type === 'multiple_choice' && currentStep.exercise.tap && isPortuguese
                    // Treino do toque (Primeiros passos): o aluno descobre que tocar na palavra mostra a tradução.
                    ? `Toque em ${currentStep.exercise.tap} para ver a tradução. Depois, escolha a opção correta.`
                    : currentStep.exercise.type === 'multiple_choice' && currentStep.exercise.listen
                    ? (isPortuguese ? 'Ouça e escolha a opção correta.' : 'Listen and choose the correct option.')
                    : currentStep.exercise.type === 'multiple_choice'
                    ? (() => {
                        // Label smart: passage = leia texto / gap = completar frase /
                        // resto = escolha generica (perguntas tipo 'Qual soa MAIS natural?').
                        if (currentStep.exercise.passage) {
                          return isPortuguese ? 'Leia o texto e escolha a opção correta.' : 'Read the text and choose the correct option.';
                        }
                        if ((currentStep.exercise.sentence ?? '').includes('_____')) {
                          return isPortuguese ? 'Escolha a opção correta para completar a frase.' : 'Choose the correct option to complete the sentence.';
                        }
                        return isPortuguese ? 'Escolha a opção correta.' : 'Choose the correct option.';
                      })()
                    : currentStep.exercise.type === 'word_bank'      ? (isPortuguese ? 'Toque na palavra correta para preencher o espaço.' : 'Tap the correct word to fill the blank.')
                    : currentStep.exercise.type === 'fill_gap'       ? (isPortuguese ? 'Digite a palavra que falta na lacuna.'            : 'Type the missing word in the blank.')
                    : currentStep.exercise.type === 'fix_error'      ? (isPortuguese ? 'Encontre o erro e reescreva a frase corretamente, em inglês.'  : 'Find the mistake and rewrite the sentence correctly.')
                    : currentStep.exercise.type === 'word_order'     ? (isPortuguese ? 'Toque nas palavras abaixo para montar a frase na ordem correta.' : 'Tap the words below to build the sentence in the correct order.')
                    : currentStep.exercise.type === 'short_write'    ? (isPortuguese ? 'Escreva sua resposta em inglês. Depois, veja o exemplo.' : 'Write your answer in English. Then see the model answer.')
                    :                                                   (isPortuguese ? 'Leia o texto e responda à pergunta.'                : 'Read the text and answer the question.')}
                </AppText>
              </View>

              {/* Exercício sobre som: botão para ouvir a palavra/frase (sem símbolo fonético na escrita). */}
              {!!currentStep.exercise.listen && (
                <TouchableOpacity
                  onPress={() => playGrammarListen(currentStep.exercise.listen!)}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel={isPortuguese ? 'Ouvir' : 'Listen'}
                  style={{ alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 999, borderWidth: 1.5, borderColor: accent, paddingHorizontal: 18, paddingVertical: 10, marginBottom: 14 }}
                >
                  {grammarListenLoading
                    ? <ActivityIndicator size="small" color={accent} />
                    : <SpeakerHigh size={18} color={accent} weight="fill" />}
                  <AppText style={{ fontSize: 14.5, fontWeight: '800', color: accent }}>{isPortuguese ? 'Ouvir' : 'Listen'}</AppText>
                </TouchableOpacity>
              )}

              {/* Row: Charlotte LEFT + sentence/passage RIGHT (Duo style).
                  WebP com alpha real — sem crop hack. */}
              {(() => { const CHAR_H = winH >= 920 ? 196 : winH >= 780 ? 112 : 88; const CHAR_W = Math.round(CHAR_H * 110 / 196); return (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: winH >= 920 ? 18 : 10 }}>
                <View style={{ width: hostTrack ? Math.max(CHAR_W, Math.min(96, CHAR_H)) + 8 : CHAR_W, alignItems: 'center' }}>
                  {hostTrack ? (
                    // Trilha extra: o anfitrião (ex.: Igorfina) reage no lugar da Charlotte.
                    <TrackHostReaction character={hostTrack.character} impression={unitImpression} trackId={hostTrack.id} size={Math.max(CHAR_W, Math.min(96, CHAR_H))}
                      mood={showCheering ? 'cheer' : showError ? 'error' : 'idle'} />
                  ) : (
                  <Image
                    source={charlotteSrc}
                    style={{ width: CHAR_W, height: CHAR_H }}
                    contentFit="contain"
                    transition={150}
                  />
                  )}
                  {/* Sombra elíptica abaixo dos pés (só a Charlotte de corpo inteiro) */}
                  {!hostTrack && <View style={{
                    width: Math.round(CHAR_W * 0.73), height: 10, marginTop: -2,
                    borderRadius: 60,
                    backgroundColor: 'rgba(22,19,31,0.16)',
                    transform: [{ scaleY: 0.4 }],
                  }} />}
                </View>

                {/* Right col: passage + sentence/question */}
                <View style={{ flex: 1 }}>
                  {/* Passage (read_answer e multiple_choice com passage) */}
                  {(currentStep.exercise.type === 'read_answer' || currentStep.exercise.type === 'multiple_choice') && currentStep.exercise.passage && (
                    <View style={{ backgroundColor: C.ghost, borderRadius: 14, padding: 14, marginBottom: 12, borderLeftWidth: 3, borderLeftColor: accent }}>
                      {isPortuguese
                        ? <TranslatableText onSpeak={speakWord} text={formatDialogue(currentStep.exercise.passage)} style={{ fontSize: 14, color: C.navy, lineHeight: 22 }} />
                        : <AppText style={{ fontSize: 14, color: C.navy, lineHeight: 22 }}>{formatDialogue(currentStep.exercise.passage)}</AppText>
                      }
                    </View>
                  )}

                  {/* Bubble com sentence — só multiple_choice. Mesmo padrão
                      do word_bank: gap inline preenchido pelo userAnswer
                      (substitui dinamicamente quando troca de opção). */}
                  {currentStep.exercise.type === 'multiple_choice' && !!currentStep.exercise.sentence && (() => {
                    const GAP = '_____';
                    const sentence = formatDialogue(currentStep.exercise.sentence ?? '');
                    const parts = sentence.split(GAP);
                    const beforeRaw = parts[0] ?? '';
                    const afterRaw  = parts[1] ?? '';
                    const hasGap    = parts.length > 1;
                    const gapColor  = gStatus === 'submitted' ? (isCorrect ? C.green : C.red) : accent;
                    const gapText   = userAnswer || '______';
                    const beforeLines = beforeRaw.split('\n');
                    const afterLines  = afterRaw.split('\n');
                    const lastBefore  = beforeLines[beforeLines.length - 1];
                    const firstAfter  = afterLines[0];
                    const preLines    = beforeLines.slice(0, -1);
                    const postLines   = afterLines.slice(1);
                    const baseStyle   = { fontSize: 16, color: C.navy, fontWeight: '700' as const, lineHeight: 22 };
                    return (
                      <View style={{
                        backgroundColor: '#FFF',
                        borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12,
                        borderWidth: 1, borderColor: C.border,
                      }}>
                        {hasGap ? (
                          <View>
                            {preLines.map((ln, i) => ln.length > 0 && (
                              <AppText key={`pre${i}`} style={[baseStyle, { marginBottom: 2 }]}>{ln}</AppText>
                            ))}
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                              {lastBefore.length > 0 && <AppText style={baseStyle}>{lastBefore}</AppText>}
                              <AppText style={{ ...baseStyle, color: gapColor, textDecorationLine: 'underline' }}>{gapText}</AppText>
                              {firstAfter.length > 0 && <AppText style={baseStyle}>{firstAfter}</AppText>}
                            </View>
                            {postLines.map((ln, i) => ln.length > 0 && (
                              <AppText key={`post${i}`} style={[baseStyle, { marginTop: 2 }]}>{ln}</AppText>
                            ))}
                          </View>
                        ) : currentStep.exercise.tap && isPortuguese ? (
                          <TranslatableText onSpeak={speakWord} text={sentence} style={baseStyle} />
                        ) : (
                          <AppText style={baseStyle}>{sentence}</AppText>
                        )}
                      </View>
                    );
                  })()}

                  {/* Sentence / Question — escondida pra multiple_choice (já no bubble) */}
                  {currentStep.exercise.type !== 'multiple_choice' && (
              (currentStep.exercise.type === 'fill_gap' || currentStep.exercise.type === 'word_bank') ? (
                /* ── Fill-gap & Word-bank: sentence with inline gap ── */
                (() => {
                  const GAP = '_____';
                  const sentence = currentStep.exercise.sentence ?? '';
                  const parts    = sentence.split(GAP);
                  const before   = formatDialogue(parts[0] ?? '');
                  const after    = formatDialogue(parts[1] ?? '');
                  const gapColor = gStatus === 'submitted' ? (isCorrect ? C.green : C.red) : accent;
                  const gapAnswer = userAnswer || '______';
                  const isWordBank = currentStep.exercise.type === 'word_bank';
                  const isFillGapAnswering = !isWordBank && gStatus === 'answering';
                  const inputWidth = userAnswer.length > 0
                    ? Math.min(userAnswer.length * 12 + 16, 200)
                    : 64;
                  const ts = { fontSize: 18, fontWeight: '500' as const, color: C.navy, lineHeight: 28 };
                  // Split por linha (formatDialogue inseriu \n entre speakers).
                  // O input fica inline na linha que tem o GAP — outras linhas
                  // viram blocos de texto acima/abaixo.
                  const beforeLines = before.split('\n');
                  const afterLines  = after.split('\n');
                  const lastBefore  = beforeLines[beforeLines.length - 1];
                  const firstAfter  = afterLines[0];
                  const preLines    = beforeLines.slice(0, -1);  // linhas antes da do gap
                  const postLines   = afterLines.slice(1);       // linhas depois da do gap
                  const renderText = (txt: string, key?: string) => isPortuguese
                    ? <TranslatableText onSpeak={speakWord} key={key} text={txt} style={ts} />
                    : <AppText key={key} style={ts}>{txt}</AppText>;
                  return (
                    <View style={{ marginBottom: isWordBank ? 24 : 16 }}>
                      {preLines.map((ln, i) => ln.length > 0 && (
                        <View key={`pre${i}`} style={{ marginBottom: 4 }}>{renderText(ln)}</View>
                      ))}
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                        {lastBefore.length > 0 && renderText(lastBefore.replace(/\s+$/, ''), 'lastBefore')}
                        {/* TranslatableText engole espaço de ponta — injetamos manual */}
                        {/\s$/.test(lastBefore) && <AppText style={ts}>{' '}</AppText>}
                        {isFillGapAnswering ? (
                          <TextInput maxFontSizeMultiplier={1.15}
                            value={userAnswer}
                            onChangeText={setUserAnswer}
                            autoFocus
                            autoCorrect={false}
                            autoCapitalize="none"
                            returnKeyType="done"
                            onSubmitEditing={handleGrammarSubmit}
                            style={{
                              fontSize: 18, fontWeight: '700', color: accent,
                              borderBottomWidth: 2.5, borderBottomColor: accent,
                              width: inputWidth,
                              height: 30,
                              paddingHorizontal: 4,
                              paddingVertical: 0,
                            }}
                          />
                        ) : (
                          <AppText style={{ fontSize: 18, fontWeight: '700', color: gapColor, textDecorationLine: 'underline', lineHeight: 28 }}>
                            {gapAnswer}
                          </AppText>
                        )}
                        {/^\s/.test(firstAfter) && <AppText style={ts}>{' '}</AppText>}
                        {firstAfter.length > 0 && renderText(firstAfter.replace(/^\s+/, ''), 'firstAfter')}
                      </View>
                      {postLines.map((ln, i) => ln.length > 0 && (
                        <View key={`post${i}`} style={{ marginTop: 4 }}>{renderText(ln)}</View>
                      ))}
                    </View>
                  );
                })()
              ) : isPortuguese ? (
                <TranslatableText
                  text={formatDialogue(currentStep.exercise.type === 'read_answer' ? (currentStep.exercise.question ?? '') : (currentStep.exercise.sentence ?? ''))}
                  style={{
                    fontSize: currentStep.exercise.type === 'read_answer' ? 16 : 22,
                    fontWeight: currentStep.exercise.type === 'read_answer' ? '700' : '500',
                    color: C.navy,
                    lineHeight: currentStep.exercise.type === 'read_answer' ? 26 : 34,
                  }}
                />
              ) : (
                <AppText style={{
                  fontSize: currentStep.exercise.type === 'read_answer' ? 16 : 22,
                  fontWeight: currentStep.exercise.type === 'read_answer' ? '700' : '500',
                  color: C.navy,
                  lineHeight: currentStep.exercise.type === 'read_answer' ? 26 : 34,
                  marginBottom: gStatus === 'answering' ? 0 : 20,
                }}>
                  {formatDialogue(String((currentStep.exercise.type === 'read_answer' ? currentStep.exercise.question : currentStep.exercise.sentence) ?? ''))}
                </AppText>
              )
              )}
                </View>
              </View>
              ); })()}

              {/* Multiple choice */}
              {currentStep.exercise.type === 'multiple_choice' && (
                <View style={{ gap: 10 }}>
                  {shuffledOptions.map((opt, i) => {
                    const selected = userAnswer === opt;
                    const isCorrectOpt = opt === currentStep.exercise.answer || !!currentStep.exercise.accepts?.includes(opt);
                    const missed = preMissed.includes(opt); // Primeiros passos: errou esta na 1ª tentativa
                    // locked state colours (after submit)
                    let borderColor = selected ? accent : C.border;
                    let bgColor     = selected ? accentBg : C.card;
                    let dotBg       = selected ? accent : C.ghost;
                    let dotText     = selected ? '#FFF' : C.navyMid;
                    let trailIcon   = selected ? <CheckCircle size={18} color={accent} weight="fill" /> : null;
                    if (gStatus === 'submitted') {
                      if (isCorrectOpt)                        { borderColor = C.green; bgColor = 'rgba(8,128,74,0.08)';    dotBg = C.green;  dotText = '#FFF'; trailIcon = <CheckCircle size={18} color={C.green} weight="fill" />; }
                      else if (selected && !isCorrectOpt)      { borderColor = C.red;   bgColor = 'rgba(255,79,139,0.06)';  dotBg = C.red;    dotText = '#FFF'; trailIcon = <XCircle    size={18} color={C.red}   weight="fill" />; }
                      else                                     { borderColor = C.border; bgColor = C.card; dotBg = C.ghost; dotText = C.navyMid; trailIcon = null; }
                    }
                    return (
                      <TouchableOpacity
                        key={i}
                        onPress={() => gStatus === 'answering' && !missed && setUserAnswer(selected ? '' : opt)}
                        activeOpacity={gStatus === 'submitted' || missed ? 1 : 0.7}
                        disabled={missed && gStatus === 'answering'}
                        style={{
                          opacity: missed && gStatus === 'answering' ? 0.4 : 1,
                          flexDirection: 'row', alignItems: 'center', gap: 14,
                          borderRadius: 14, borderWidth: 2,
                          borderColor, backgroundColor: bgColor,
                          paddingHorizontal: 16, paddingVertical: 16,
                        }}
                      >
                        <View style={{
                          width: 30, height: 30, borderRadius: 15,
                          backgroundColor: dotBg,
                          alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                        }}>
                          <AppText style={{ fontSize: 13, fontWeight: '800', color: dotText }}>
                            {String.fromCharCode(65 + i)}
                          </AppText>
                        </View>
                        {/* Primeiros passos: opção em inglês sem tradução ao toque quando ela entregaria a
                            resposta ("Como se diz tchau em inglês?"). Nos de ouvir, a tradução não entrega. */}
                        {isPortuguese && !(isPreNovice && !currentStep.exercise.listen)
                          ? <View style={{ flex: 1 }}><TranslatableText onSpeak={speakWord} text={opt} style={{ fontSize: 15, fontWeight: '600', color: C.navy }} /></View>
                          : <AppText style={{ fontSize: 15, fontWeight: '600', color: C.navy, flex: 1 }}>{opt}</AppText>
                        }
                        {trailIcon}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              {/* Word bank — chips only, selected word appears inline in sentence above */}
              {currentStep.exercise.type === 'word_bank' && gStatus === 'answering' && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between' }}>
                  {shuffledChoices.map((chip, i) => {
                    const used = chip === userAnswer;
                    return (
                      <TouchableOpacity
                        key={i}
                        onPress={() => setUserAnswer(used ? '' : chip)}
                        activeOpacity={0.7}
                        style={{
                          width: '48%', minHeight: 70,
                          paddingHorizontal: 16, paddingVertical: 18,
                          borderRadius: 14, borderWidth: 1.5,
                          borderColor: used ? accent : C.border,
                          backgroundColor: used ? accentBg : C.card,
                          opacity: used ? 0.85 : 1,
                          alignItems: 'center', justifyContent: 'center',
                        }}
                      >
                        {isPortuguese
                          ? <TranslatableText onSpeak={speakWord} text={chip} style={{ fontSize: 17, fontWeight: '700', color: used ? accent : C.navy }} />
                          : <AppText style={{ fontSize: 17, fontWeight: '700', color: used ? accent : C.navy }}>{chip}</AppText>
                        }
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              {/* ── Word Order ── */}
              {currentStep.exercise.type === 'word_order' && gStatus === 'answering' && (
                <View style={{ gap: 12 }}>
                  {/* Context in PT */}
                  {currentStep.exercise.context_pt && (
                    <AppText style={{ fontSize: 14, color: C.navyMid, fontStyle: 'italic', textAlign: 'center' }}>
                      {currentStep.exercise.context_pt}
                    </AppText>
                  )}

                  {/* Sentence builder — placed words */}
                  <View style={{
                    minHeight: 52, backgroundColor: C.ghost, borderRadius: 14,
                    borderWidth: 1.5, borderColor: C.border,
                    flexDirection: 'row', flexWrap: 'wrap', padding: 10, gap: 8, alignItems: 'center',
                  }}>
                    {wordOrderPlaced.length === 0 && (
                      <AppText style={{ color: C.navyLight, fontSize: 14 }}>
                        {isPortuguese ? 'Toque nas palavras abaixo...' : 'Tap words below...'}
                      </AppText>
                    )}
                    {wordOrderPlaced.map((w, i) => (
                      <TouchableOpacity
                        key={i}
                        onPress={() => {
                          setWordOrderPlaced(prev => prev.filter((_, idx) => idx !== i));
                          setWordOrderPool(prev => [...prev, w]);
                        }}
                        style={{ backgroundColor: C.violet, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 }}
                      >
                        <AppText style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>{w}</AppText>
                      </TouchableOpacity>
                    ))}
                  </View>

                  {/* Word pool — available chips (centralizadas) */}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                    {wordOrderPool.map((w, i) => (
                      <TouchableOpacity
                        key={i}
                        onPress={() => {
                          setWordOrderPool(prev => prev.filter((_, idx) => idx !== i));
                          setWordOrderPlaced(prev => [...prev, w]);
                        }}
                        style={{ backgroundColor: C.card, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: C.border }}
                      >
                        <AppText style={{ color: C.navy, fontWeight: '600', fontSize: 15 }}>{w}</AppText>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {/* ── Short Write ── */}
              {currentStep.exercise.type === 'short_write' && gStatus === 'answering' && (
                <View style={{ gap: 12 }}>
                  {currentStep.exercise.prompt && (
                    <View style={{ backgroundColor: C.goldBg, borderRadius: 12, padding: 14 }}>
                      <AppText style={{ fontSize: 14, color: C.gold, fontWeight: '700', marginBottom: 4 }}>
                        {isPortuguese ? 'Sua tarefa:' : 'Your task:'}
                      </AppText>
                      <AppText style={{ fontSize: 15, color: C.navy, lineHeight: 22 }}>
                        {currentStep.exercise.prompt}
                      </AppText>
                    </View>
                  )}
                  <TextInput maxFontSizeMultiplier={1.15}
                    value={userAnswer}
                    onChangeText={setUserAnswer}
                    placeholder={isPortuguese ? 'Escreva sua resposta em inglês...' : 'Write your answer in English...'}
                    placeholderTextColor={C.navyLight}
                    style={{
                      borderWidth: 1.5, borderColor: C.border, borderRadius: 14,
                      paddingHorizontal: 16, paddingVertical: 14,
                      fontSize: 15, color: C.navy, minHeight: 110,
                      textAlignVertical: 'top', backgroundColor: C.card,
                    }}
                    multiline
                    autoCorrect={false}
                    autoCapitalize="sentences"
                    onFocus={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 300)}
                  />
                </View>
              )}

              {/* Text input (fix_error / read_answer) — fill_gap usa lacuna inline na frase acima */}
              {(currentStep.exercise.type === 'fix_error' || currentStep.exercise.type === 'read_answer') && gStatus === 'answering' && (
                <>
                  <View style={{ flex: 1 }} />
                  <TextInput maxFontSizeMultiplier={1.15}
                    value={userAnswer}
                    onChangeText={setUserAnswer}
                    placeholder={
                      currentStep.exercise.type === 'fix_error' ? (isPortuguese ? 'Reescreva a frase completa…'  : 'Rewrite the full sentence…')
                      :                                            (isPortuguese ? 'Sua resposta…'               : 'Your answer…')
                    }
                    placeholderTextColor={C.navyLight}
                    style={{
                      borderWidth: 1.5, borderColor: C.border, borderRadius: 14,
                      paddingHorizontal: 16, paddingVertical: 14,
                      fontSize: 16, color: C.navy, backgroundColor: '#FAF7F0',
                      minHeight: 110,
                      textAlignVertical: 'top',
                    }}
                    multiline
                    returnKeyType="default"
                    onSubmitEditing={handleGrammarSubmit}
                    autoCorrect={false}
                    autoCapitalize="none"
                    onFocus={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 300)}
                  />
                </>
              )}

            </View>
          )}

          {/* ── PRONUNCIATION — sem card, mesmo padrao do grammar (direto na lavanda) ── */}
          {currentStep.kind === 'pronunciation' && (() => { const preNoviceReply = isPreNovice && isPortuguese && currentStep.phrase.type === 'repeat' && !!currentStep.phrase.focus; return (
            <View style={{ flex: 1 }}>
              {/* Bubble centralizada (sem avatar embedded) */}
              <View style={{ backgroundColor: accentBg, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 16, alignSelf: 'center', maxWidth: '100%' }}>
                {preNoviceReply && (
                  // Primeiros passos: a fala final é uma resposta à Charlotte, com o contexto da unidade.
                  <AppText style={{ fontSize: 15, color: accent, fontWeight: '800', textAlign: 'center', marginBottom: 2 }}>
                    Responda em voz alta
                  </AppText>
                )}
                {currentStep.phrase.type === 'repeat' && !preNoviceReply && (
                  // Título em destaque: é para REPETIR em voz alta. Alunos respondiam "I'm fine, thanks"
                  // a "Hi! How are you?" em vez de repetir a frase.
                  <AppText style={{ fontSize: 15, color: accent, fontWeight: '800', textAlign: 'center', marginBottom: 2 }}>
                    {(currentStep.phrase.text ?? '').trim().endsWith('?')
                      ? (isPortuguese ? 'Repita a pergunta em voz alta' : 'Repeat the question out loud')
                      : (isPortuguese ? 'Repita a frase em voz alta' : 'Repeat the phrase out loud')}
                  </AppText>
                )}
                <AppText style={{ fontSize: 12, color: accent, fontWeight: '700', textAlign: 'center' }}>
                  {preNoviceReply
                    ? currentStep.phrase.focus
                    : currentStep.phrase.type === 'repeat'
                    ? ((currentStep.phrase.text ?? '').trim().endsWith('?')
                      ? (isPortuguese ? `Diga igual ${hostTrack ? 'o' : 'a'} ${hostName}. Não é para responder.` : `Say it just like ${hostName}. Don't answer it.`)
                      : (isPortuguese ? `Ouça ${hostTrack ? 'o' : 'a'} ${hostName} e diga igual.` : `Listen to ${hostName} and say it the same way.`))
                    : currentStep.phrase.type === 'minimal_pairs'
                    ? (isPortuguese ? `Ouça ${hostTrack ? 'o' : 'a'} ${hostName} e toque na palavra que ${hostSaidPt}.` : `Listen to ${hostName} and tap the word you heard.`)
                    : currentStep.phrase.type === 'sentence_stress'
                    ? (isPortuguese ? 'Toque na palavra que tem a sílaba mais forte na frase.' : 'Tap the word that carries the strongest stress in this sentence.')
                    : (isPortuguese ? `Ouça ${hostTrack ? 'o' : 'a'} ${hostName} e escreva o que ouviu.` : `Listen to ${hostName} and write what you hear.`)}
                </AppText>
              </View>

              {/* Focus label removido da UI — metadata pedagogica fica no
                  markdown da unidade (referencia pro autor), nao distrai
                  o aluno no momento da execucao. */}

              {/* Phrase + play icon inline (estilo Duolingo).
                  O proprio icone pulsa (escala) quando audio toca — sem
                  ring externo, animacao no proprio glifo. */}
              {(currentStep.phrase.type === 'repeat' || pronStatus === 'result') && currentStep.phrase.text && (
                // Frase longa quebra linha dentro da tela (flexShrink); nunca passa das laterais.
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, marginBottom: 24, alignSelf: 'stretch', paddingHorizontal: 4 }}>
                  {currentStep.phrase.type !== 'sentence_stress' && pronStatus !== 'loading_audio' && (
                    <TouchableOpacity onPress={handlePlayCharlotte} activeOpacity={0.7} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={{ flexShrink: 0 }}>
                      <SpeakerIcon size={32} color={accent} weight="fill" />
                    </TouchableOpacity>
                  )}
                  <AppText style={{ flexShrink: 1, fontSize: 22, fontWeight: '500', color: C.navy, lineHeight: 34, textAlign: 'center' }}>
                    {currentStep.phrase.text}
                  </AppText>
                </View>
              )}

              {/* Botao redondo de mic — centralizado, com aneis animados durante gravacao.
                  Aparece pra repeat (pre-result), antes era inline pill no bottom strip. */}
              {currentStep.phrase.type === 'repeat'
                && pronStatus !== 'result' && pronStatus !== 'error'
                && pronStatus !== 'loading_audio' && pronStatus !== 'assessing' && (() => {
                  const isRec = pronStatus === 'recording';
                  // Microfone não liberado: botão apagado com balão; o toque pede a permissão
                  // (ou abre os Ajustes, se o aluno negou de vez).
                  const needsMic = !isRec && (micAsk || micBlocked);
                  const locked = !isRec && !needsMic && micLocked; // ouvindo a frase: cinza, sem texto
                  const bg = isRec ? '#D12A64' : (needsMic || locked) ? '#B9B4C9' : '#6B4BFF';
                  return (
                    // Mic encostado no fim do espaço disponível (marginTop auto): cabe em qualquer altura de
                    // tela sem cortar o "Segure para falar" (antes era marginTop fixo de 420).
                    <View style={{ alignItems: 'center', marginTop: 'auto', paddingTop: 24, marginBottom: 8 }}>
                      <View style={{ width: 160, height: 160, alignItems: 'center', justifyContent: 'center' }}>
                        {/* Aneis pulsantes (so quando recording) */}
                        {isRec && [0, 0.3, 0.6].map((delay, idx) => (
                          <Animated.View
                            key={idx}
                            pointerEvents="none"
                            style={{
                              position: 'absolute', width: 120, height: 120, borderRadius: 60,
                              borderWidth: 2, borderColor: '#D12A64',
                              opacity: micRingAnim.interpolate({
                                inputRange: [0, delay, delay + 0.4, 1],
                                outputRange: [0, 0.55, 0, 0],
                                extrapolate: 'clamp',
                              }),
                              transform: [{
                                scale: micRingAnim.interpolate({
                                  inputRange: [0, delay, delay + 0.4, 1],
                                  outputRange: [1, 1, 1.6, 1.6],
                                  extrapolate: 'clamp',
                                }),
                              }],
                            }}
                          />
                        ))}
                        {needsMic && (
                          <View pointerEvents="none" style={{ position: 'absolute', top: -30, left: -90, right: -90, alignItems: 'center', zIndex: 2 }}>
                            <View style={{ backgroundColor: C.navy, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8 }}>
                              <AppText style={{ fontSize: 13, fontWeight: '700', color: '#FFF', textAlign: 'center' }}>
                                {micBlocked
                                  ? (Platform.OS === 'ios'
                                    ? (isPortuguese ? 'Microfone bloqueado: toque para abrir os Ajustes' : 'Microphone blocked: tap to open Settings')
                                    : (isPortuguese ? 'Microfone bloqueado: toque para abrir as Configurações' : 'Microphone blocked: tap to open Settings'))
                                  : (isPortuguese ? 'Toque aqui para liberar o microfone' : 'Tap here to allow the microphone')}
                              </AppText>
                            </View>
                            <View style={{ width: 0, height: 0, borderLeftWidth: 7, borderRightWidth: 7, borderTopWidth: 7, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: C.navy }} />
                          </View>
                        )}
                        <TouchableOpacity
                          activeOpacity={0.85}
                          onPress={needsMic ? (micBlocked ? openMicSettings : requestMic) : undefined}
                          disabled={locked}
                          onPressIn={needsMic || locked ? undefined : onMicPressIn}
                          onPressOut={needsMic || locked ? undefined : onMicPressOut}
                          style={{
                            width: 120, height: 120, borderRadius: 60,
                            backgroundColor: bg,
                            alignItems: 'center', justifyContent: 'center',
                            opacity: 1,
                            shadowColor: bg,
                            shadowOpacity: 0.35, shadowRadius: 18, shadowOffset: { width: 0, height: 8 },
                            elevation: 8,
                            transform: [{ scale: isRec ? 1.06 : 1 }],
                          }}
                        >
                          <Microphone size={56} color="#FFF" weight="fill" />
                        </TouchableOpacity>
                      </View>
                      <AppText style={{
                        marginTop: 14, fontSize: 12, color: C.navyLight,
                        fontWeight: '600', letterSpacing: 0.4,
                      }}>
                        {locked
                          ? ' '
                          : isRec
                          // O sinal de que o microfone está ouvindo: botão vermelho + vibração + "Pode falar".
                          ? (isPortuguese ? 'Pode falar! Paramos quando você terminar' : 'Speak now! We stop when you finish')
                          : needsMic
                            ? (isPortuguese ? 'Microfone ainda não liberado' : 'Microphone not allowed yet')
                            : micStarting
                            ? (isPortuguese ? 'Espere, ligando o microfone…' : 'Wait, turning on the mic…')
                            : (isPortuguese ? 'Toque para falar' : 'Tap to speak')}
                      </AppText>
                      {!needsMic && !locked && (!micStarting || !!pronHint) && (
                        // Dica curta: o aluno só começa a falar depois do sinal ("Pode falar"); gravando, o toque para.
                        <AppText style={{ marginTop: 4, fontSize: 12, color: pronHint ? '#D12A64' : C.navyLight, fontWeight: pronHint ? '700' : '500', textAlign: 'center', maxWidth: 300 }}>
                          {pronHint ?? (isRec
                            ? (isPortuguese ? 'Terminou antes? Toque no microfone' : 'Done early? Tap the mic')
                            : (isPortuguese ? 'Fale quando aparecer "Pode falar"' : 'Start talking when you see "Speak now"'))}
                        </AppText>
                      )}
                      {!isRec && !needsMic && (
                        <BluetoothMicHint level={level} style={{ marginTop: 14, marginHorizontal: 0, maxWidth: 320 }} />
                      )}
                    </View>
                  );
                })()}
              {/* listen_write / minimal_pairs pre-result: play icon centralizado, sem texto */}
              {(currentStep.phrase.type === 'listen_write' || currentStep.phrase.type === 'minimal_pairs') && pronStatus !== 'result' && pronStatus !== 'loading_audio' && (
                <View style={{ alignItems: 'center', marginBottom: 24 }}>
                  <TouchableOpacity onPress={handlePlayCharlotte} activeOpacity={0.7} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                    <SpeakerIcon size={56} color={accent} weight="fill" />
                  </TouchableOpacity>
                </View>
              )}

              {/* sentence_stress: show tappable words */}
              {currentStep.phrase.type === 'sentence_stress' && currentStep.phrase.text && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 24 }}>
                  {currentStep.phrase.text.split(' ').map((word, i) => {
                    const tapped = stressTapped === word;
                    const isCorrectWord = stressCorrect !== null && word === currentStep.phrase.stressed_word;
                    const isWrongTap    = stressCorrect === false && tapped;
                    return (
                      <TouchableOpacity
                        key={i}
                        disabled={stressTapped !== null}
                        onPress={() => {
                          const correct = word === currentStep.phrase.stressed_word;
                          setStressTapped(word);
                          setStressCorrect(correct);
                          const xp = correct ? 8 : 0;
                          saveExercise({ level, moduleIndex, topicIndex, exerciseType: 'sentence_stress', isCorrect: correct, xpEarned: xp });
                          if (correct) {
                            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                            soundEngine.play('answer_correct').catch(() => {});
                          } else {
                            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
                            soundEngine.play('answer_wrong').catch(() => {});
                            setSessionErrors(prev => prev + 1);
                          }
                          const stressedWord = currentStep.phrase.stressed_word ?? '';
                          const message = correct
                            ? (isPortuguese ? 'Exato! Essa é a palavra tônica.' : "Exactly! That's the stressed word.")
                            : (isPortuguese ? `Quase! A palavra tônica é "${stressedWord}".` : `Almost! The stressed word is "${stressedWord}".`);
                          showPronResult({ state: correct ? 'correct' : 'error', message, xp });
                        }}
                        style={{
                          paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10,
                          borderWidth: 2,
                          borderColor: isCorrectWord ? C.green : isWrongTap ? C.red : tapped ? accent : C.border,
                          backgroundColor: isCorrectWord ? C.greenBg : isWrongTap ? C.redBg : tapped ? accentBg : C.card,
                        }}
                      >
                        <AppText style={{
                          fontSize: 17, fontWeight: '700',
                          color: isCorrectWord ? C.green : isWrongTap ? C.red : C.navy,
                        }}>
                          {word}
                        </AppText>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              {/* Loading state (audio nao chegou ainda) */}
              {currentStep.phrase.type !== 'sentence_stress' && pronStatus === 'loading_audio' && (
                <View style={{ alignItems: 'center', paddingVertical: 16, marginBottom: 12 }}>
                  <ActivityIndicator color={accent} />
                </View>
              )}

              {/* minimal_pairs: word choice buttons */}
              {currentStep.phrase.type === 'minimal_pairs' && pronStatus === 'listening' && currentStep.phrase.word1 && currentStep.phrase.word2 && (
                <View style={{ flexDirection: 'row', gap: 12, marginBottom: 16 }}>
                  {(['word1', 'word2'] as const).map(key => {
                    const word = currentStep.phrase[key] as string;
                    return (
                      <TouchableOpacity
                        key={key}
                        onPress={() => {
                          const correct = key === currentStep.phrase.target;
                          setMpChosen(key);
                          setMpCorrect(correct);
                          const xp = correct ? 8 : 0;
                          saveExercise({ level, moduleIndex, topicIndex, exerciseType: 'minimal_pairs', isCorrect: correct, xpEarned: xp });
                          if (correct) {
                            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                            soundEngine.play('answer_correct').catch(() => {});
                          } else {
                            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
                            soundEngine.play('answer_wrong').catch(() => {});
                            setSessionErrors(prev => prev + 1);
                          }
                          const correctWord = currentStep.phrase.target === 'word2' ? currentStep.phrase.word2 : currentStep.phrase.word1;
                          const message = correct
                            ? (isPortuguese ? 'Correto! Você ouviu a diferença.' : 'Correct! You heard the difference.')
                            : (isPortuguese ? `Quase lá — ${hostName} disse "${correctWord}".` : `Not quite — ${hostName} said "${correctWord}".`);
                          showPronResult({ state: correct ? 'correct' : 'error', message, xp });
                        }}
                        style={{
                          flex: 1, paddingVertical: 18, borderRadius: 14,
                          borderWidth: 2, borderColor: C.border,
                          backgroundColor: C.card, alignItems: 'center',
                        }}
                      >
                        <AppText display style={{ fontSize: 20, fontWeight: '800', color: C.navy }}>{word}</AppText>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              {/* Listen & Write: text input */}
              {currentStep.phrase.type === 'listen_write' && (pronStatus === 'listening' || pronStatus === 'result') && (
                <>
                  <TextInput maxFontSizeMultiplier={1.15}
                    value={listenWriteAnswer}
                    onChangeText={setListenWriteAnswer}
                    placeholder={isPortuguese ? 'Digite o que você ouviu…' : 'Type what you heard…'}
                    placeholderTextColor={C.navyLight}
                    editable={pronStatus === 'listening'}
                    style={{
                      borderWidth: 1.5, borderColor: C.border, borderRadius: 14,
                      paddingHorizontal: 16, paddingVertical: 14,
                      fontSize: 16, color: C.navy, backgroundColor: '#FAF7F0',
                      minHeight: 80, textAlignVertical: 'top', marginBottom: 16,
                    }}
                    autoCorrect={false} autoCapitalize="none" multiline
                    onFocus={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 300)}
                  />
                  {pronStatus === 'listening' && (
                    <TouchableOpacity
                      onPress={checkListenWrite}
                      disabled={!listenWriteAnswer.trim()}
                      style={{
                        backgroundColor: listenWriteAnswer.trim() ? accent : C.ghost,
                        borderRadius: 16, paddingVertical: 15, alignItems: 'center',
                      }}
                    >
                      <AppText style={{ fontSize: 15, fontWeight: '800', color: listenWriteAnswer.trim() ? '#FFF' : C.navyLight }}>
                        {isPortuguese ? 'Verificar' : 'Check'}
                      </AppText>
                    </TouchableOpacity>
                  )}
                </>
              )}

              {/* Error fallback — shown when assessment failed */}
              {pronStatus === 'error' && (
                <AppText style={{ color: C.red, fontSize: 13, textAlign: 'center', marginBottom: 12, marginTop: 8 }}>
                  {isPortuguese ? 'Não foi possível conferir agora. Tente de novo ou pule esta frase.' : "Couldn't check it right now. Try again or skip this phrase."}
                </AppText>
              )}

            </View>
          ); })()}
        </ScrollView>

        {/* ── Bottom CTA — lavanda sem border-top, integral com o body
            tanto pra grammar quanto pra pronunciation ── */}
        <View style={{
          paddingHorizontal: 20, paddingTop: 12,
          paddingBottom: bottomInset + 12,
          backgroundColor: '#FAF7F0',
        }}>
          {/* ── Grammar ── */}
          {currentStep.kind === 'grammar' && currentStep.exercise.type === 'learn_card' && (
            <TouchableOpacity onPress={handleNext} activeOpacity={0.85}
              style={{ backgroundColor: C.navy, borderRadius: 16, paddingVertical: 15, alignItems: 'center' }}>
              <AppText style={{ fontSize: 15, fontWeight: '800', color: '#FFF' }}>{isPortuguese ? 'Entendi' : 'Got it'}</AppText>
            </TouchableOpacity>
          )}
          {currentStep.kind === 'grammar' && currentStep.exercise.type !== 'learn_card' && gStatus === 'answering' && (() => {
            const ex = currentStep.exercise;
            const canSubmit =
              ex.type === 'word_order'  ? wordOrderPlaced.length > 0 :
              ex.type === 'short_write' ? userAnswer.trim().length > 5 :
              !!userAnswer.trim();
            return (
              <View style={{ gap: 10 }}>
                {preMissed.length > 0 && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFEEF4', borderRadius: 12, padding: 12 }}>
                    <XCircle size={18} color={C.red} weight="fill" />
                    <AppText style={{ flex: 1, fontSize: 14, color: '#D12A64', fontWeight: '700' }}>
                      {isPortuguese ? 'Ainda não. Tente de novo!' : 'Not yet. Try again!'}
                    </AppText>
                  </View>
                )}
                {ex.hint && showHint && (
                  <View style={{ backgroundColor: accentBg, borderRadius: 12, padding: 12 }}>
                    <AppText style={{ fontSize: 14, color: accent, lineHeight: 19 }}>{ex.hint}</AppText>
                  </View>
                )}
                {helpExplanation && (
                  <View style={{ backgroundColor: '#EFECFF', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#D6CCFF' }}>
                    <AppText style={{ fontSize: 14, color: '#6B4BFF', lineHeight: 20 }}>{helpExplanation}</AppText>
                  </View>
                )}
                <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
                  {ex.hint && (
                    <TouchableOpacity
                      onPress={() => setShowHint(v => !v)}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 }}
                    >
                      <LightbulbFilament size={16} color={accent} weight="fill" />
                      <AppText style={{ fontSize: 13, color: accent, fontWeight: '700' }}>
                        {showHint ? (isPortuguese ? 'Ocultar dica' : 'Hide hint') : (isPortuguese ? 'Dica' : 'Hint')}
                      </AppText>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    onPress={async () => {
                      if (helpLoading) return;
                      // Se ja tem explicacao, botao vira "Fechar" (limpa estado)
                      if (helpExplanation) {
                        setHelpExplanation(null);
                        return;
                      }
                      setHelpLoading(true);
                      try {
                        const correctAnswer = String(ex.answer ?? '');
                        const questionText = ex.passage ?? ex.sentence ?? ex.prompt ?? ex.question ?? '';
                        const res = await fetch(`${API_BASE_URL}/api/exercise-help`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            question:       questionText,
                            correct_answer: correctAnswer,
                            user_attempt:   userAnswer.trim() || undefined,
                            exercise_type:  ex.type,
                            options:        ex.options ?? ex.choices,
                            level: apiLevel,
                            ...(userId ? { user_id: userId } : {}),
                          }),
                        });
                        if (!res.ok) throw new Error(`HTTP ${res.status}`);
                        const data = await res.json();
                        setHelpExplanation(data.explanation || (isPortuguese ? 'Não consegui gerar uma dica agora — tenta de novo.' : 'Could not generate help now — try again.'));
                      } catch (e) {
                        setHelpExplanation(isPortuguese ? 'Erro ao buscar ajuda. Tenta de novo.' : 'Error fetching help. Try again.');
                      } finally {
                        setHelpLoading(false);
                      }
                    }}
                    disabled={helpLoading}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4, opacity: helpLoading ? 0.5 : 1 }}
                  >
                    <BookOpen size={16} color="#6B4BFF" weight="fill" />
                    <AppText style={{ fontSize: 13, color: '#6B4BFF', fontWeight: '700' }}>
                      {helpLoading
                        ? (isPortuguese ? 'Carregando...' : 'Loading...')
                        : helpExplanation
                          ? (isPortuguese ? 'Fechar explicação' : 'Close explanation')
                          : (isPortuguese ? 'Me ajuda' : 'Help me')}
                    </AppText>
                  </TouchableOpacity>
                </View>
                <TouchableOpacity onPress={handleGrammarSubmit} disabled={!canSubmit}
                  style={{ backgroundColor: canSubmit ? C.navy : C.ghost, borderRadius: 16, paddingVertical: 15, alignItems: 'center' }}>
                  <AppText style={{ fontSize: 15, fontWeight: '800', color: canSubmit ? '#FFF' : C.navyLight }}>{isPortuguese ? 'Verificar' : 'Check'}</AppText>
                </TouchableOpacity>
              </View>
            );
          })()}

          {/* ── Pronunciation: Repeat — bottom strip apenas pra estados auxiliares.
                Botao redondo de mic renderiza no main area acima (centralizado). */}
          {currentStep.kind === 'pronunciation' && currentStep.phrase.type === 'repeat' && (
            pronStatus === 'error' ? (
              <View>
                <TouchableOpacity onPress={handleRetryPron}
                  style={{ backgroundColor: C.navy, borderRadius: 16, paddingVertical: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                  <AppText style={{ fontSize: 15, fontWeight: '800', color: '#FFF' }}>{isPortuguese ? 'Tentar de novo' : 'Try again'}</AppText>
                </TouchableOpacity>
                <TouchableOpacity onPress={handleSkipPron} style={{ alignItems: 'center', marginTop: 12 }}>
                  <AppText style={{ fontSize: 13, color: C.navyLight, fontWeight: '600' }}>
                    {stepIdx + 1 >= totalSteps ? (isPortuguese ? 'Concluir mesmo assim' : 'Finish anyway') : (isPortuguese ? 'Pular' : 'Skip')}
                  </AppText>
                </TouchableOpacity>
              </View>
            ) : micBlocked && pronStatus === 'listening' ? (
              <View style={{ backgroundColor: 'rgba(255,79,139,0.08)', borderRadius: 16, padding: 14, gap: 10 }}>
                <AppText style={{ fontSize: 13.5, color: C.navy, lineHeight: 19, textAlign: 'center' }}>
                  {Platform.OS === 'ios'
                    ? (isPortuguese
                      ? 'O Queizy está sem acesso ao microfone. Toque em "Abrir Ajustes", ative o Microfone e volte para o app.'
                      : 'Queizy can\'t access your microphone. Tap "Open Settings", turn on Microphone and come back to the app.')
                    : (isPortuguese
                      ? 'O Queizy está sem acesso ao microfone. Toque em "Abrir Configurações", depois em Permissões > Microfone, escolha Permitir e volte para o app.'
                      : 'Queizy can\'t access your microphone. Tap "Open Settings", then Permissions > Microphone, choose Allow and come back to the app.')}
                </AppText>
                <TouchableOpacity onPress={openMicSettings}
                  style={{ backgroundColor: C.navy, borderRadius: 14, paddingVertical: 13, alignItems: 'center' }}>
                  <AppText style={{ fontSize: 14.5, fontWeight: '800', color: '#FFF' }}>
                    {Platform.OS === 'ios'
                      ? (isPortuguese ? 'Abrir Ajustes' : 'Open Settings')
                      : (isPortuguese ? 'Abrir Configurações' : 'Open Settings')}
                  </AppText>
                </TouchableOpacity>
                <TouchableOpacity onPress={handleSkipPron} style={{ alignItems: 'center' }}>
                  <AppText style={{ fontSize: 13, color: C.navyLight, fontWeight: '600' }}>
                    {stepIdx + 1 >= totalSteps ? (isPortuguese ? 'Concluir mesmo assim' : 'Finish anyway') : (isPortuguese ? 'Pular' : 'Skip')}
                  </AppText>
                </TouchableOpacity>
              </View>
            ) : pronStatus === 'loading_audio' ? (
              <View style={{ alignItems: 'center', paddingVertical: 12 }}>
                <ActivityIndicator color={accent} />
              </View>
            ) : pronStatus === 'assessing' ? (
              <View style={{ alignItems: 'center', paddingVertical: 12 }}>
                <ActivityIndicator color={accent} />
                <AppText style={{ color: C.navyLight, fontSize: 13, marginTop: 6 }}>{isPortuguese ? 'Processando sua fala…' : 'Processing your speech…'}</AppText>
              </View>
            ) : null
          )}

          {/* ── Pronunciation: Listen & Write ── */}
          {currentStep.kind === 'pronunciation' && currentStep.phrase.type === 'listen_write' && pronStatus === 'error' && (
            <TouchableOpacity onPress={handleNext}
              style={{ backgroundColor: C.navy, borderRadius: 16, paddingVertical: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <AppText style={{ fontSize: 15, fontWeight: '800', color: '#FFF' }}>{stepIdx + 1 >= totalSteps ? (isPortuguese ? 'Concluir' : 'Finish') : (isPortuguese ? 'Próximo' : 'Next')}</AppText>
              {stepIdx + 1 < totalSteps && <ArrowRight size={18} color="#FFF" weight="bold" />}
            </TouchableOpacity>
          )}

          {/* ── Pronunciation: Minimal Pairs / Sentence Stress — error fallback only ── */}
          {currentStep.kind === 'pronunciation' && (currentStep.phrase.type === 'minimal_pairs' || currentStep.phrase.type === 'sentence_stress') && pronStatus === 'error' && (
            <TouchableOpacity onPress={handleNext}
              style={{ backgroundColor: C.navy, borderRadius: 16, paddingVertical: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <AppText style={{ fontSize: 15, fontWeight: '800', color: '#FFF' }}>{stepIdx + 1 >= totalSteps ? (isPortuguese ? 'Concluir' : 'Finish') : (isPortuguese ? 'Próximo' : 'Next')}</AppText>
              {stepIdx + 1 < totalSteps && <ArrowRight size={18} color="#FFF" weight="bold" />}
            </TouchableOpacity>
          )}
        </View>
      </KeyboardAvoidingView>

      {/* ── Grammar feedback panel — slides up from bottom (placement-test style) ── */}
      {currentStep.kind === 'grammar' && gStatus === 'submitted' && isCorrect !== null && (
        <Animated.View style={{
          position: 'absolute', bottom: 0, left: 0, right: 0,
          backgroundColor: isCorrect ? '#F1FFB8' : '#FFEEF4',
          borderTopLeftRadius: 24, borderTopRightRadius: 24,
          paddingHorizontal: 24, paddingTop: 20,
          paddingBottom: bottomInset + 20,
          transform: [{ translateY: feedbackAnim.interpolate({ inputRange: [0, 1], outputRange: [300, 0] }) }],
        }}>
          {/* Header row: icon + title + XP badge */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            {isCorrect
              ? <CheckCircle size={24} color={C.green}  weight="fill" />
              : <XCircle     size={24} color={C.red}    weight="fill" />}
            <AppText style={{ fontSize: 17, fontWeight: '800', color: isCorrect ? C.green : C.red, flex: 1 }}>
              {isCorrect
                ? (isPortuguese ? 'Correto!' : 'Correct!')
                : (isPortuguese ? 'Quase lá…' : 'Almost there…')}
            </AppText>
            <View style={{ backgroundColor: isCorrect ? 'rgba(8,128,74,0.12)' : 'rgba(255,79,139,0.10)', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4 }}>
              <AppText style={{ fontSize: 12, fontWeight: '800', color: isCorrect ? C.green : C.red }}>
                +{!isCorrect ? 0 : currentStep.exercise.type === 'short_write' ? 8 : preRetryRef.current ? 5 : 10} XP
              </AppText>
            </View>
          </View>

          {/* Aluno repetiu a frase do enunciado no "corrigir o erro" */}
          {!isCorrect && repeatedPrompt && (
            <View style={{ padding: 12, backgroundColor: 'rgba(107,75,255,0.08)', borderRadius: 12, marginBottom: 10 }}>
              <AppText style={{ fontSize: 14, color: C.navy, lineHeight: 20 }}>
                {isPortuguese
                  ? 'Você repetiu a frase do exercício. A ideia é encontrar o erro e reescrever a frase já corrigida.'
                  : 'You repeated the sentence from the exercise. Find the mistake and rewrite the sentence correctly.'}
              </AppText>
            </View>
          )}

          {/* Correct answer (wrong only) */}
          {!isCorrect && (
            <View style={{ padding: 12, backgroundColor: 'rgba(255,79,139,0.07)', borderRadius: 12, marginBottom: 10 }}>
              <AppText style={{ fontSize: 11, fontWeight: '700', color: C.red, textTransform: 'uppercase', letterSpacing: 0.7, marginBottom: 4 }}>
                {isPortuguese ? 'Resposta correta' : 'Correct answer'}
              </AppText>
              {isPortuguese
                ? <TranslatableText onSpeak={speakWord} text={currentStep.exercise.answer ?? ''} style={{ fontSize: 15, color: C.navy, fontWeight: '600' }} />
                : <AppText style={{ fontSize: 15, color: C.navy, fontWeight: '600' }}>{currentStep.exercise.answer}</AppText>}
            </View>
          )}

          {/* Model answer for short_write */}
          {currentStep.exercise.type === 'short_write' && currentStep.exercise.example_answer && (
            <View style={{ padding: 12, backgroundColor: 'rgba(8,128,74,0.07)', borderRadius: 12, marginBottom: 10 }}>
              <AppText style={{ fontSize: 11, fontWeight: '700', color: C.green, textTransform: 'uppercase', letterSpacing: 0.7, marginBottom: 4 }}>
                {isPortuguese ? 'Exemplo de resposta' : 'Model answer'}
              </AppText>
              <AppText style={{ fontSize: 14, color: C.navy, fontStyle: 'italic', lineHeight: 20 }}>
                "{currentStep.exercise.example_answer}"
              </AppText>
            </View>
          )}

          {/* Why / Por quê */}
          <View style={{ padding: 12, backgroundColor: 'rgba(22,19,31,0.06)', borderRadius: 12, marginBottom: !isCorrect ? 10 : 16 }}>
            <AppText style={{ fontSize: 11, fontWeight: '700', color: isCorrect ? C.green : C.red, textTransform: 'uppercase', letterSpacing: 0.7, marginBottom: 4 }}>
              {isPortuguese ? 'Por quê' : 'Why'}
            </AppText>
            <AppText style={{ fontSize: 13, color: isCorrect ? '#08804A' : '#D12A64', lineHeight: 19 }}>
              {currentStep.exercise.explanation}
            </AppText>
          </View>

          {/* Explain my error button — wrong answers only */}
          {!isCorrect && (
            <TouchableOpacity
              onPress={fetchExplainError}
              activeOpacity={0.8}
              style={{
                flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
                borderWidth: 1.5, borderColor: 'rgba(255,79,139,0.35)',
                borderRadius: 12, paddingVertical: 11, marginBottom: 16,
              }}
            >
              <AppText style={{ fontSize: 13, fontWeight: '700', color: C.red }}>
                {isPortuguese ? 'Por que errei?' : 'Explain my error'}
              </AppText>
            </TouchableOpacity>
          )}

          {/* Next button */}
          <TouchableOpacity
            onPress={handleNext}
            activeOpacity={0.85}
            style={{
              backgroundColor: isCorrect ? C.green : C.red,
              borderRadius: 16, paddingVertical: 15,
              flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
            }}
          >
            <AppText style={{ fontSize: 15, fontWeight: '800', color: '#FFF' }}>
              {stepIdx + 1 >= totalSteps ? (isPortuguese ? 'Concluir' : 'Finish') : (isPortuguese ? 'Próximo' : 'Next')}
            </AppText>
            {stepIdx + 1 < totalSteps && <ArrowRight size={18} color="#FFF" weight="bold" />}
          </TouchableOpacity>
        </Animated.View>
      )}

      {/* ── Pronunciation feedback panel — slides up from bottom ── */}
      {currentStep.kind === 'pronunciation' && pronStatus === 'result' && pronFeedback !== null && (() => {
        const fb = pronFeedback;
        const isCorrectState = fb.state === 'correct';
        const isCloseState   = fb.state === 'close';
        const panelBg    = isCorrectState ? '#F1FFB8' : isCloseState ? '#EFECFF' : '#FFEEF4';
        const panelBorder = isCorrectState ? 'rgba(8,128,74,0.25)' : isCloseState ? 'rgba(107,75,255,0.30)' : 'rgba(255,79,139,0.30)';
        const textColor   = isCorrectState ? C.green : isCloseState ? C.violet : C.red;
        const btnColor    = isCorrectState ? C.green : isCloseState ? C.violet : C.red;
        const xpBg        = isCorrectState ? 'rgba(8,128,74,0.12)' : isCloseState ? 'rgba(107,75,255,0.12)' : 'rgba(255,79,139,0.12)';
        const title       = isCorrectState
          ? (isPortuguese ? 'Correto!' : 'Correct!')
          : isCloseState
          ? (isPortuguese ? 'Quase lá!' : 'Almost!')
          : (isPortuguese ? 'Tente de novo' : 'Try again');
        const canRetry = currentStep.phrase.type === 'repeat' && !isCorrectState;
        return (
          <Animated.View style={{
            position: 'absolute', bottom: 0, left: 0, right: 0,
            backgroundColor: panelBg,
            borderTopLeftRadius: 24, borderTopRightRadius: 24,
            paddingHorizontal: 24, paddingTop: 20,
            paddingBottom: bottomInset + 20,
            transform: [{ translateY: pronFeedbackAnim.interpolate({ inputRange: [0, 1], outputRange: [300, 0] }) }],
          }}>
            {/* Header: icon + title + XP badge */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              {isCorrectState
                ? <CheckCircle size={24} color={C.green} weight="fill" />
                : isCloseState
                ? <Play size={24} color={C.violet} weight="fill" />
                : <XCircle size={24} color={C.red} weight="fill" />}
              <AppText style={{ fontSize: 17, fontWeight: '800', color: textColor, flex: 1 }}>{title}</AppText>
              <View style={{ backgroundColor: xpBg, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4 }}>
                <AppText style={{ fontSize: 12, fontWeight: '800', color: textColor }}>+{fb.xp} XP</AppText>
              </View>
            </View>

            {/* Feedback message */}
            <View style={{ padding: 12, backgroundColor: 'rgba(22,19,31,0.06)', borderRadius: 12, marginBottom: 14 }}>
              <AppText style={{ fontSize: 13, color: isCorrectState ? '#08804A' : isCloseState ? '#6B4BFF' : '#D12A64', lineHeight: 19 }}>
                {fb.message}
              </AppText>
            </View>

            {/* Errou uma frase com número (fifty x fifteen): a dica de força da unidade, só no erro.
                Só aparece quando o "context" do markdown marca a sílaba forte (FIF-ty, thir-TEEN). */}
            {(() => {
              const focus = currentStep.phrase.focus ?? '';
              if (isCorrectState || !isPortuguese || currentStep.phrase.type !== 'repeat') return null;
              if (!/\b[A-Z]{2,5}-[a-z]{1,4}\b|\b[a-z]{2,5}-[A-Z]{2,5}\b/.test(focus)) return null;
              const tip = focus.includes('·') ? focus.split('·').pop()!.trim() : focus.trim();
              return (
                <View style={{ paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: panelBorder, marginBottom: 14 }}>
                  <AppText style={{ fontSize: 13, color: C.navy, lineHeight: 19 }}>
                    <AppText style={{ fontWeight: '800', color: textColor }}>Dica: </AppText>{tip}
                  </AppText>
                </View>
              );
            })()}

            {/* listen_write: show correct answer when wrong */}
            {currentStep.phrase.type === 'listen_write' && !isCorrectState && (
              <View style={{ padding: 12, backgroundColor: 'rgba(255,79,139,0.07)', borderRadius: 12, marginBottom: 14 }}>
                <AppText style={{ fontSize: 11, fontWeight: '700', color: C.red, textTransform: 'uppercase', letterSpacing: 0.7, marginBottom: 4 }}>
                  {isPortuguese ? 'Resposta correta' : 'Correct answer'}
                </AppText>
                <AppText style={{ fontSize: 15, color: C.navy, fontWeight: '600' }}>{currentStep.phrase.text}</AppText>
              </View>
            )}

            {/* Segunda falha seguida na frase: ouvir de novo antes de tentar */}
            {canRetry && fb.listenAgain && !!charlotteAudioUri && (
              <TouchableOpacity onPress={handleListenAgain} activeOpacity={0.85}
                style={{ borderRadius: 16, paddingVertical: 13, marginBottom: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1.5, borderColor: btnColor }}>
                <SpeakerHigh size={18} color={btnColor} weight="fill" />
                <AppText style={{ fontSize: 14.5, fontWeight: '800', color: btnColor }}>{isPortuguese ? 'Ouvir a frase de novo' : 'Hear the phrase again'}</AppText>
              </TouchableOpacity>
            )}

            {/* Primary button */}
            <TouchableOpacity
              onPress={canRetry && !isCorrectState ? handleRetryPron : handleNext}
              activeOpacity={0.85}
              style={{ backgroundColor: btnColor, borderRadius: 16, paddingVertical: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}
            >
              <AppText style={{ fontSize: 15, fontWeight: '800', color: '#FFF' }}>
                {canRetry && !isCorrectState
                  ? (isPortuguese ? 'Tentar de novo' : 'Try again')
                  : stepIdx + 1 >= totalSteps ? (isPortuguese ? 'Concluir' : 'Finish') : (isPortuguese ? 'Próximo' : 'Next')}
              </AppText>
              {(!canRetry || isCorrectState) && stepIdx + 1 < totalSteps && <ArrowRight size={18} color="#FFF" weight="bold" />}
            </TouchableOpacity>

            {/* Skip link for close/error on audio types */}
            {canRetry && (
              <TouchableOpacity onPress={handleSkipPron} style={{ alignItems: 'center', marginTop: 12 }}>
                <AppText style={{ fontSize: 13, color: textColor, fontWeight: '600', opacity: 0.7 }}>
                  {stepIdx + 1 >= totalSteps ? (isPortuguese ? 'Concluir mesmo assim' : 'Finish anyway') : (isPortuguese ? 'Pular' : 'Skip')}
                </AppText>
              </TouchableOpacity>
            )}
          </Animated.View>
        );
      })()}

      {/* ── Explain Error Modal ──────────────────────────────────────────────── */}
      <Modal
        visible={showExplain}
        transparent
        animationType="fade"
        onRequestClose={() => setShowExplain(false)}
      >
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <View style={{
            backgroundColor: '#FFF',
            borderTopLeftRadius: 24, borderTopRightRadius: 24,
            paddingHorizontal: 24, paddingTop: 20,
            paddingBottom: bottomInset + 24,
          }}>
            {/* Handle */}
            <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(22,19,31,0.15)', alignSelf: 'center', marginBottom: 20 }} />

            {/* Header */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
              <AppText style={{ fontSize: 16, fontWeight: '800', color: C.navy, flex: 1 }}>
                {isPortuguese ? 'Por que errei?' : 'Explain my error'}
              </AppText>
              <TouchableOpacity onPress={() => setShowExplain(false)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <XCircle size={22} color="rgba(22,19,31,0.3)" weight="fill" />
              </TouchableOpacity>
            </View>

            {/* Content */}
            {explainLoading ? (
              <View style={{ gap: 10, marginBottom: 24 }}>
                {[1, 0.7, 0.5].map((opacity, i) => (
                  <View key={i} style={{ height: 14, borderRadius: 7, backgroundColor: `rgba(22,19,31,${opacity * 0.1})`, width: `${85 - i * 15}%` }} />
                ))}
                <ActivityIndicator size="small" color={C.red} style={{ marginTop: 8 }} />
              </View>
            ) : (
              <View style={{ marginBottom: 20 }}>
                <AppText style={{ fontSize: 14, color: C.navy, lineHeight: 22 }}>
                  {explainContent ?? ''}
                </AppText>
              </View>
            )}

            {/* Thumbs feedback */}
            {!explainLoading && explainContent && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 20 }}>
                <AppText style={{ fontSize: 12, color: 'rgba(22,19,31,0.45)', flex: 1 }}>
                  {isPortuguese ? 'Esta explicação foi útil?' : 'Was this helpful?'}
                </AppText>
                <TouchableOpacity
                  onPress={() => saveExplainRating(1)}
                  style={{
                    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: explainRating === 1 ? 'rgba(8,128,74,0.15)' : 'rgba(22,19,31,0.06)',
                  }}
                >
                  <ThumbsUp size={18} color={explainRating === 1 ? C.green : 'rgba(22,19,31,0.35)'} weight={explainRating === 1 ? 'fill' : 'regular'} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => saveExplainRating(-1)}
                  style={{
                    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: explainRating === -1 ? 'rgba(255,79,139,0.12)' : 'rgba(22,19,31,0.06)',
                  }}
                >
                  <ThumbsDown size={18} color={explainRating === -1 ? C.red : 'rgba(22,19,31,0.35)'} weight={explainRating === -1 ? 'fill' : 'regular'} />
                </TouchableOpacity>
              </View>
            )}

            {/* Continue button */}
            <TouchableOpacity
              onPress={() => { setShowExplain(false); handleNext(); }}
              activeOpacity={0.85}
              style={{
                backgroundColor: C.navy, borderRadius: 14, paddingVertical: 15,
                flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
              }}
            >
              <AppText style={{ fontSize: 15, fontWeight: '800', color: '#FFF' }}>
                {stepIdx + 1 >= totalSteps
                  ? (isPortuguese ? 'Concluir' : 'Finish')
                  : (isPortuguese ? 'Continuar' : 'Continue')}
              </AppText>
              {stepIdx + 1 < totalSteps && <ArrowRight size={18} color="#FFF" weight="bold" />}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

    </SafeAreaView>
  );
}
