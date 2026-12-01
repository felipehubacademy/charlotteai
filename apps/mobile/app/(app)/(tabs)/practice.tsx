// app/(app)/(tabs)/practice.tsx
// Practice tab unificada — 3 modos (chat / grammar / pronunciation) com toggle
// pill no topo. Substitui o trail antigo + as 3 rotas separadas
// (/grammar, /pronunciation, /chat) que viraram redirects.

import React, { useCallback, useState, useMemo, useEffect, useRef } from 'react';
import {
  View, TouchableOpacity, Platform, Modal,
  Pressable, Animated, Easing, ScrollView, Dimensions, StatusBar, useWindowDimensions,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { Question, X, ClockCounterClockwise, XCircle, CaretRight, Trash, Plus, DotsThree } from 'phosphor-react-native';
import { useLocalSearchParams, router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import * as SecureStore from 'expo-secure-store';
import { useAuth } from '@/hooks/useAuth';
import { characterInfo, impressionInfo, personaDisplay } from '@/lib/characters';
import { systemIsPt } from '@/lib/systemLang';
import { HeaderPills } from '@/components/ui/HeaderPills';
import Constants from 'expo-constants';
import { AppText } from '@/components/ui/Text';
import ChatBox from '@/components/chat/ChatBox';
import ChatInputBar from '@/components/chat/ChatInputBar';
import AchievementNotification from '@/components/achievements/AchievementNotification';
import { TooltipAnchor } from '@/components/ui/TooltipBalloon';
import { PracticeSuggestionTooltip } from '@/components/practice/PracticeSuggestionTooltip';
import { Topic } from '@/components/practice/TopicPills';
import { PracticeEmptyState } from '@/components/practice/PracticeEmptyState';
import CharacterAvatar from '@/components/ui/CharacterAvatar';
import { PronunciationPhraseHint } from '@/components/practice/PronunciationPhraseHint';
import { useChat } from '@/hooks/useChat';
import { useMessageAudioPlayer } from '@/hooks/useMessageAudioPlayer';
import { usePaywallContext } from '@/lib/paywallContext';
import { Achievement } from '@/lib/types/achievement';
import { UserLevel } from '@/lib/levelConfig';
import { supabase } from '@/lib/supabase';
import { fetchStreakStatus } from '@/lib/streak';
import { lastHeaderStats, loadHeaderStats, saveHeaderStats } from '@/lib/headerStats';
import { fetchMyRank } from '@/lib/myRank';
import { localTodayStr } from '@/lib/dateUtils';
import { getLevelAccent } from '@/lib/levelColors';
import { appAlert } from '@/components/ui/AppAlert';

type Mode = 'chat' | 'grammar' | 'pronunciation';

const MODES: { id: Mode; labelPt: string; labelEn: string }[] = [
  { id: 'chat',          labelPt: 'Free Chat',     labelEn: 'Free Chat' },
  { id: 'grammar',       labelPt: 'Gramática',     labelEn: 'Grammar' },
  { id: 'pronunciation', labelPt: 'Pronúncia',     labelEn: 'Pronunciation' },
];

// practice_types gravados em charlotte_practices, agrupados por modo do toggle.
const MODE_PRACTICE_TYPES: Record<Mode, string[]> = {
  chat:          ['text_message', 'chat'],
  grammar:       ['grammar_message', 'grammar'],
  pronunciation: ['audio_message', 'pronunciation'],
};

const C = {
  bg:        '#FAF7F0',
  navy:      '#16131F',
  navyMid:   '#4D4858',
  navyLight: '#8A8494',
  navyGhost: 'rgba(22,19,31,0.06)',
  border:    'rgba(22,19,31,0.10)',
  greenAccent: '#DCFF4A',
  red:       '#D12A64',
};

interface ChatSession {
  id:            string;
  started_at:    string;
  ended_at:      string | null;
  summary:       string | null;
  title:         string | null;
  message_count: number;
  character?:    string | null; // Família Queizy: com quem foi a conversa
  impression?:   string | null; // conversa inteira com uma imitação (ex.: Presidente)
}

const API_BASE_URL =
  (Constants.expoConfig?.extra?.apiBaseUrl as string) ?? 'https://charlotte.hubacademybr.com';

export default function PracticeTab() {
  const { profile, signOut } = useAuth();
  const { openPaywall } = usePaywallContext();

  const userLevel = (profile?.charlotte_level ?? 'Novice') as UserLevel;
  const userName  = profile?.name ?? profile?.email?.split('@')[0] ?? 'Student';
  const userId    = profile?.id ?? '';
  const isPt      = systemIsPt; // chrome da practice: idioma do device
  const accent    = getLevelAccent(userLevel);

  // Mode state — vem do URL ?mode=, default 'chat'
  const params = useLocalSearchParams<{ mode?: string; words?: string; character?: string; impression?: string }>();
  // "Treinar" em Palavras para caprichar (Minha evolução) traz as palavras.
  const [targetWords, setTargetWords] = useState<string[] | null>(null);
  useEffect(() => {
    const list = (params.words ?? '').split(',').map(w => w.trim()).filter(Boolean);
    if (list.length) setTargetWords(list);
  }, [params.words]);
  const rawMode = (params.mode ?? 'chat') as string;
  const mode: Mode = MODES.some(m => m.id === rawMode) ? (rawMode as Mode) : 'chat';

  // useChat com mode dinâmico — re-monta quando mode troca
  const {
    messages, isProcessing, isProcessingAudio, historyLoading,
    sessionXP, totalXP, rateLimited,
    sendTextMessage, sendAudioMessage, sendSilentMessage, resetMessages,
    activeSessionId, closeSession, loadSession,
    character, impression, startConversationWith,
  } = useChat({ userLevel, userName, userId, mode });

  // Família Queizy: o Free Chat começa com a pessoa escolhida na Família (Perfil > Família Queizy).
  // Só quando não há conversa em andamento; "Conversar com" continua trocando para esta conversa.
  // Gramática e Pronúncia seguem com a Charlotte.
  const preferredCharacter = characterInfo(profile?.active_character).id;
  useEffect(() => {
    if (mode !== 'chat' || historyLoading || activeSessionId) return;
    if (messages.length <= 1 && preferredCharacter !== character) startConversationWith(preferredCharacter);
  }, [preferredCharacter, mode, historyLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Família Queizy: "Conversar" na tela da Família abre o Free Chat com o personagem ou com uma imitação dele.
  // Escolha feita na Família: começa a conversa nova com quem foi escolhido (a atual vai para o histórico).
  useEffect(() => {
    const wanted = params.character;
    if (!wanted || mode !== 'chat') return;
    const wantedImp = params.impression && impressionInfo(characterInfo(wanted), params.impression) ? params.impression : null;
    if ((wanted === 'charlotte' || wanted === 'igorfina') && (wanted !== character || wantedImp !== (impression ?? null) || messages.length > 1)) {
      startConversationWith(wanted, wantedImp as any);
    }
    router.setParams({ character: undefined, impression: undefined } as any);
  }, [params.character, params.impression]); // eslint-disable-line react-hooks/exhaustive-deps

  const { playingMessageId, toggle } = useMessageAudioPlayer();
  const [achievements, setAchievements] = useState<Achievement[]>([]);
  const [showHelp, setShowHelp] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [recentSessions, setRecentSessions] = useState<ChatSession[]>([]);
  // daysSince por modo (-1 = nunca / não carregado, 0 = hoje, ...). 999 = nunca tentou
  const [daysSince, setDaysSince] = useState<Record<Mode, number>>({
    chat: -1, grammar: -1, pronunciation: -1,
  });
  // Streak + rank pra HeaderPills (mesmo padrão das outras tabs)
  const [streak, setStreak] = useState<number | null>(() => lastHeaderStats(userId)?.streak ?? null);
  const [rank,   setRank]   = useState<number | null>(null);
  // XP do header lido junto com streak/rank (o do useChat pode chegar 0 se a
  // primeira leitura falhar); mostra o maior dos dois.
  const [headerXP, setHeaderXP] = useState<number | null>(() => lastHeaderStats(userId)?.totalXP ?? null);
  const trialDaysLeft = useMemo(() => {
    if (!profile || profile.is_institutional) return null;
    if (profile.subscription_status !== 'trial') return null;
    if (!profile.trial_ends_at) return null;
    const diff = new Date(profile.trial_ends_at).getTime() - Date.now();
    const days = Math.ceil(diff / (1000 * 60 * 60 * 24));
    return days > 0 ? days : 0;
  }, [profile]);
  const insets = useSafeAreaInsets();
  const narrow = useWindowDimensions().width < 360; // aparelho pequeno ou zoom de tela
  const tabBarHeight = useBottomTabBarHeight();
  const screenW = Dimensions.get('window').width;
  const drawerW = Math.round(screenW * 0.82);

  // Fetch das práticas dos últimos 30 dias pra calcular daysSince por mode
  const fetchDaysSince = useCallback(async () => {
    if (!userId) return;
    const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const { data } = await supabase
      .from('charlotte_practices')
      .select('practice_type, created_at')
      .eq('user_id', userId)
      .gte('created_at', cutoff)
      .order('created_at', { ascending: false });

    const result: Record<Mode, number> = { chat: 999, grammar: 999, pronunciation: 999 };
    if (data) {
      const now = Date.now();
      for (const m of MODES) {
        const types = MODE_PRACTICE_TYPES[m.id];
        const last = data.find(p => types.includes(p.practice_type));
        if (last) {
          result[m.id] = Math.floor((now - new Date(last.created_at).getTime()) / 86_400_000);
        }
      }
    }
    setDaysSince(result);
  }, [userId]);

  useFocusEffect(useCallback(() => { fetchDaysSince(); }, [fetchDaysSince]));

  // Refetch daysSince ao trocar de modo (focus only não cobre mode-switch
  // dentro da tab) e quando uma nova msg é enviada (rastreado por messages.length).
  useEffect(() => { fetchDaysSince(); }, [mode, fetchDaysSince]);
  useEffect(() => {
    if (messages.length > 1) fetchDaysSince();
  }, [messages.length, fetchDaysSince]);

  // Fetch streak + rank pra header pills (mesmo padrão das outras tabs)
  const fetchHeaderStats = useCallback(async (attempt = 0): Promise<void> => {
    if (!userId) return;
    const prog = await supabase.from('charlotte_progress')
      .select('streak_days, last_practice_date, total_xp')
      .eq('user_id', userId)
      .maybeSingle();
    // Falha de rede/token na primeira leitura: tenta de novo em vez de mostrar 0.
    if (prog.error && attempt < 2) {
      setTimeout(() => { void fetchHeaderStats(attempt + 1); }, 1500);
      return;
    }
    if (prog.error) {
      // Sem internet: mantém o último valor conhecido em vez de 0 (modo offline).
      const last = await loadHeaderStats(userId);
      if (last) { setStreak(last.streak); setHeaderXP(last.totalXP); }
      return;
    }
    const userTotalXP = Math.max(prog.data?.total_xp ?? 0, totalXP);
    const myRank = await fetchMyRank(userId, userLevel, userTotalXP);
    setHeaderXP(userTotalXP);
    const todayStr = localTodayStr();
    const yesterdayStr = (() => {
      const d = new Date(); d.setDate(d.getDate() - 1);
      return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    })();
    const lastPractice = prog.data?.last_practice_date ?? null;
    const alive = lastPractice === todayStr || lastPractice === yesterdayStr;
    const streakNow = alive ? (prog.data?.streak_days ?? 0) : 0;
    setStreak(streakNow);
    saveHeaderStats(userId, { streak: streakNow, totalXP: userTotalXP });
    fetchStreakStatus().then(s => { if (s) { setStreak(s.streak); saveHeaderStats(userId, { streak: s.streak }); } }); // conta a proteção da semana
    setRank(myRank.rank);
  }, [userId, userLevel, totalXP]);

  useFocusEffect(useCallback(() => { fetchHeaderStats(); }, [fetchHeaderStats]));

  // Fetch das sessions encerradas (chat mode only)
  const fetchSessions = useCallback(async () => {
    if (!userId || mode !== 'chat') return;
    const { data } = await supabase
      .from('charlotte_chat_sessions')
      .select('id,started_at,ended_at,summary,title,message_count,character,impression')
      .eq('user_id', userId)
      .not('ended_at', 'is', null)
      .order('started_at', { ascending: false })
      .limit(20);
    setRecentSessions(data ?? []);

    // Conversas antigas sem título: gera (até 6 por vez) e atualiza a lista.
    const untitled = (data ?? []).filter(s => !s.title && s.message_count > 0).slice(0, 6);
    if (untitled.length === 0) return;
    const results = await Promise.all(untitled.map(s =>
      fetch(`${API_BASE_URL}/api/chat-title`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: s.id, userId, lang: isPt ? 'pt' : 'en' }),
      }).then(r => r.json()).then(j => [s.id, j?.title ?? null] as const).catch(() => [s.id, null] as const),
    ));
    const titles = new Map(results.filter(([, t]) => !!t));
    if (titles.size) setRecentSessions(prev => prev.map(s => (titles.has(s.id) ? { ...s, title: titles.get(s.id)! } : s)));
  }, [userId, mode, isPt]);

  useFocusEffect(useCallback(() => { fetchSessions(); }, [fetchSessions]));

  // ── Sugestão diária (tooltip ancorado no pill) ──
  // Lógica: ignora modo atual. Prioriza atrasado (d>=3 e !=999, mais antigo
  // primeiro), depois novo (d===999, Free Chat preferido). Todos recentes →
  // não sugere. Mostra 1x/dia (SecureStore flag por data).
  const [suggestionAnchor, setSuggestionAnchor] = useState<TooltipAnchor | null>(null);
  const [suggestionMode,   setSuggestionMode]   = useState<Mode | null>(null);
  const [suggestionShown,  setSuggestionShown]  = useState(false);
  const pillRefs = useRef<Partial<Record<Mode, View | null>>>({});

  const suggestedMode = useMemo<Mode | null>(() => {
    const others = MODES.filter(m => m.id !== mode);
    if (others.some(m => daysSince[m.id] < 0)) return null;     // ainda carregando
    const overdue = others
      .filter(m => daysSince[m.id] >= 3 && daysSince[m.id] !== 999)
      .sort((a, b) => daysSince[b.id] - daysSince[a.id]);
    if (overdue[0]) return overdue[0].id;
    const fresh = others.filter(m => daysSince[m.id] === 999);
    if (fresh.length) return (fresh.find(m => m.id === 'chat') ?? fresh[0]).id;
    return null;
  }, [mode, daysSince]);

  const suggestionText = useMemo(() => {
    if (!suggestionMode) return '';
    const labels: Record<Mode, { pt: string; en: string }> = {
      chat:          { pt: 'Free Chat',  en: 'Free Chat' },
      grammar:       { pt: 'Gramática',  en: 'Grammar' },
      pronunciation: { pt: 'Pronúncia',  en: 'Pronunciation' },
    };
    const l = labels[suggestionMode];
    return isPt ? `Que tal praticar ${l.pt} hoje?` : `Try ${l.en} today?`;
  }, [suggestionMode, isPt]);

  // Carrega flag "já mostrado hoje" 1x ao montar
  useEffect(() => {
    SecureStore.getItemAsync(`practice_suggestion_${localTodayStr()}`)
      .then(v => { if (v) setSuggestionShown(true); })
      .catch(() => {});
  }, []);

  // Quando suggestedMode aparece e ainda não foi mostrado hoje, mede o pill
  useEffect(() => {
    if (!suggestedMode || suggestionShown) return;
    const t = setTimeout(() => {
      const ref = pillRefs.current[suggestedMode];
      if (!ref) return;
      ref.measureInWindow((x, y, w, h) => {
        if (!w) return;     // layout ainda não pronto
        // Android: measureInWindow retorna Y relativo ao content area (sem
        // status bar, com translucent=false), mas o <absoluteFill> da
        // tooltip está dentro do screen do tab navigator que aplica padding
        // top do status bar — então o tooltip fica ~24dp acima do pill.
        // Compensar adicionando StatusBar.currentHeight. iOS mede certo
        // porque o safe area top do navigator funciona diferente lá.
        const yAdj = Platform.OS === 'android'
          ? y + (StatusBar.currentHeight ?? 0)
          : y;
        setSuggestionAnchor({ x, y: yAdj, width: w, height: h });
        setSuggestionMode(suggestedMode);
        setSuggestionShown(true);
        SecureStore
          .setItemAsync(`practice_suggestion_${localTodayStr()}`, '1')
          .catch(() => {});
      });
    }, 600);
    return () => clearTimeout(t);
  }, [suggestedMode, suggestionShown]);

  const dismissSuggestion = useCallback(() => {
    setSuggestionAnchor(null);
    setSuggestionMode(null);
  }, []);

  // Auto-fecha drawer/help/etc ao sair da tab (não persiste ao voltar)
  useFocusEffect(useCallback(() => {
    return () => {
      setShowHistory(false);
      setShowHelp(false);
      setSuggestionAnchor(null);
      setSuggestionMode(null);
    };
  }, []));

  // Trocar de modo:
  // - chat → outro: encerra session (vai pro histórico) + limpa state
  // - outro → outro: só troca (state local zera via effect do useChat)
  const handleModeSwitch = useCallback(async (newMode: Mode) => {
    if (newMode === mode) return;
    // Limpa tooltip de sugestão se estiver visível (evita ficar ancorado num
    // pill que já não faz sentido após a troca).
    setSuggestionAnchor(null);
    setSuggestionMode(null);

    if (mode === 'chat' && messages.length >= 2) {
      appAlert(
        isPt ? 'Encerrar conversa?' : 'End conversation?',
        isPt
          ? 'A conversa será salva no histórico e você poderá retomar depois.'
          : 'The conversation will be saved to history and you can resume it later.',
        [
          { text: isPt ? 'Cancelar' : 'Cancel', style: 'cancel' },
          {
            text: isPt ? 'Encerrar' : 'End',
            onPress: async () => {
              await closeSession();
              router.setParams({ mode: newMode });
              // Refresh sessions list (chamado pelo useFocusEffect quando voltar)
            },
          },
        ],
      );
    } else {
      // Outros modos não tem session persistente — só troca
      router.setParams({ mode: newMode });
    }
  }, [mode, messages.length, isPt, closeSession]);

  // Tap em session do drawer: fecha drawer + carrega no ChatBox
  const handleLoadSession = useCallback(async (sessionId: string) => {
    setShowHistory(false);
    await loadSession(sessionId);
    fetchSessions();
  }, [loadSession, fetchSessions]);

  const handleDeleteSession = useCallback(async (sessionId: string) => {
    setRecentSessions(prev => prev.filter(s => s.id !== sessionId));
    // Apaga sessão + mensagens associadas
    await supabase.from('chat_messages').delete().eq('session_id', sessionId);
    const { error } = await supabase.from('charlotte_chat_sessions').delete().eq('id', sessionId);
    if (error) {
      console.warn('[practice] delete session failed:', error.message);
      fetchSessions();
    }
  }, [fetchSessions]);

  // Tap em pill de tópico (Novice Free Chat) — silent prompt, Charlotte abre
  // o tópico com pergunta. User não vê própria msg, só o typing indicator.
  const handleTopicSelect = useCallback((topic: Topic) => {
    if (isProcessing) return;
    sendSilentMessage(topic.prompt, isPt ? topic.labelPt : topic.labelEn);
  }, [isProcessing, sendSilentMessage]);

  // Botão "+" — força nova conversa. Se vazia, no-op. Se tem msgs, confirma.
  const handleNewSession = useCallback(() => {
    if (messages.length <= 1) return;        // só welcome → já está em conversa nova
    appAlert(
      isPt ? 'Iniciar nova conversa?' : 'Start a new conversation?',
      isPt
        ? 'A conversa atual será salva no histórico e você poderá retomar depois.'
        : 'The current conversation will be saved to history and you can resume it later.',
      [
        { text: isPt ? 'Cancelar' : 'Cancel', style: 'cancel' },
        {
          text: isPt ? 'Nova conversa' : 'New conversation',
          onPress: async () => { await closeSession(); fetchSessions(); },
        },
      ],
    );
  }, [messages.length, isPt, closeSession, fetchSessions]);

  // Explain more (grammar only)
  const handleExplainMore = useCallback((_originalCorrection: string) => {
    const prompt = isPt
      ? 'Me explique melhor essa correção, com mais detalhes e exemplos em português.'
      : 'Please explain that correction in more detail, with examples.';
    sendSilentMessage(prompt);
  }, [isPt, sendSilentMessage]);

  // Stats nav params
  const statsParams = useMemo(() => ({
    sessionXP: String(sessionXP), totalXP: String(totalXP),
    userId, userLevel, userName,
  }), [sessionXP, totalXP, userId, userLevel, userName]);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>

      <HeaderPills
        streak={streak}
        totalXP={headerXP === null ? null : Math.max(totalXP, headerXP)}
        rank={rank}
        statsParams={statsParams}
        trialDaysLeft={trialDaysLeft}
        onPaywallOpen={openPaywall}
        isPt={isPt}
      />

      {/* Body wrapper — drawer absolute fica DENTRO deste wrapper, não cobre
          HeaderPills (que tá acima) nem tab bar (que tá fora do screen). */}
      <View style={{ flex: 1, position: 'relative' }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        // 'padding' soma um padding interno = parte do bloco coberta pelo teclado.
        // iOS: offset = tab bar + área inferior (ajuste fino que já funcionava).
        // Android: offset = tab bar + barra de status. Sem a barra de status, o campo ficava meio coberto
        // pelo teclado (Samsung com tela inteira: faltavam exatamente os ~36 pt da barra de status).
        behavior="padding"
        keyboardVerticalOffset={
          Platform.OS === 'ios'
            ? tabBarHeight + insets.bottom + 12
            : tabBarHeight + insets.top
        }
      >
        {/* ── Toggle pill (3 modos) + menu ⋯ (nova conversa, histórico, ajuda) ── */}
        {/* Tela estreita (aparelho pequeno ou zoom de tela): pills encolhem em vez de passar da borda. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingTop: 12, paddingBottom: 8, paddingHorizontal: 12 }}>
          <View style={{
            flexDirection: 'row', flexShrink: 1,
            backgroundColor: '#FFFFFF',
            borderRadius: 22,
            padding: 4,
            borderWidth: 1, borderColor: C.border,
            shadowColor: 'rgba(22,19,31,0.08)',
            shadowOpacity: 1, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
            elevation: 2,
          }}>
            {MODES.map(m => {
              const active = m.id === mode;
              const d = daysSince[m.id];
              // Dot só pra pills inativos: Pink = 3+ dias sem praticar
              // (inclui nunca tentou). Em dia = sem dot.
              const dotColor =
                active || d < 0 ? null
                : d >= 3 ? '#FF4F8B'
                         : null;
              return (
                <TouchableOpacity
                  key={m.id}
                  ref={(r) => { pillRefs.current[m.id] = r as unknown as View | null; }}
                  onPress={() => handleModeSwitch(m.id)}
                  activeOpacity={0.7}
                  style={{
                    paddingHorizontal: narrow ? 9 : 14, paddingVertical: 7, flexShrink: 1,
                    borderRadius: 18,
                    backgroundColor: active ? C.navy : 'transparent',
                  }}
                >
                  <AppText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{
                    fontSize: 13, fontWeight: '700',
                    color: active ? '#FFFFFF' : C.navyMid,
                  }}>
                    {isPt ? m.labelPt : m.labelEn}
                  </AppText>
                  {dotColor && (
                    <View style={{
                      position: 'absolute',
                      top: 4, right: 6,
                      width: 6, height: 6, borderRadius: 3,
                      backgroundColor: dotColor,
                    }} />
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
          <TouchableOpacity
            onPress={() => setShowMenu(true)}
            accessibilityLabel={isPt ? 'Mais opções' : 'More options'}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={{
              width: 38, height: 38, borderRadius: 19,
              backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: C.border,
              alignItems: 'center', justifyContent: 'center',
            }}
          >
            <DotsThree size={20} color={C.navyMid} weight="bold" />
          </TouchableOpacity>
        </View>


        {/* ── Área de mensagens ── */}
        <View style={{ flex: 1 }}>
          <ChatBox
            // O estado inicial (balão + sugestões) substitui o welcome local:
            // ele nunca aparece, nem depois que a conversa começa.
            messages={messages.filter(m => m.id !== 'welcome-0')}
            transcript=""
            finalTranscript=""
            isProcessingMessage={isProcessing}
            isProcessingAudio={mode === 'chat' ? isProcessingAudio : false}
            historyLoading={historyLoading}
            userLevel={userLevel}
            mode={mode}
            onPlayAudio={toggle}
            playingMessageId={playingMessageId}
            onExplainMore={mode === 'grammar' ? handleExplainMore : undefined}
            character={character}
            impression={impression}
          />

          {/* Estado inicial (só o welcome): balão da Charlotte + sugestões */}
          {messages.length <= 1 && !historyLoading && (
            // Rolável: em tela baixa (aparelho pequeno, fonte ou zoom grandes) os temas ficavam atrás do campo.
            <ScrollView style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
              contentContainerStyle={{ paddingBottom: 16 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <PracticeEmptyState
                mode={mode}
                isPt={isPt}
                disabled={isProcessing || !!rateLimited}
                onTopic={handleTopicSelect}
                onSample={sendTextMessage}
                character={character}
                impression={impression}
                onCharacter={startConversationWith}
              />
            </ScrollView>
          )}
        </View>

        {/* ── Pronunciation phrase hint (sempre Novice; toggle pra Inter/Adv) ── */}
        {mode === 'pronunciation' && (
          <PronunciationPhraseHint
            userLevel={userLevel}
            isPt={isPt}
            accent={accent}
            onPhraseChange={resetMessages}
            targetWords={targetWords}
            onExitTargets={() => { setTargetWords(null); router.setParams({ words: undefined } as any); }}
          />
        )}

        {/* ── Input bar — varia por modo ── */}
        <ChatInputBar
          onSendText={mode === 'pronunciation' ? () => {} : sendTextMessage}
          onSendAudio={mode === 'grammar' ? undefined : sendAudioMessage}
          onUpgradePress={openPaywall}
          disabled={isProcessing || !!rateLimited}
          mode={mode}
          userLevel={userLevel}
          rateLimited={rateLimited}
        />
      </KeyboardAvoidingView>

      {/* ── Drawer de histórico (Free Chat only) — DENTRO do body wrapper ── */}
      <ChatSessionsDrawer
        sessions={recentSessions}
        isOpen={showHistory}
        isPt={isPt}
        drawerWidth={drawerW}
        topInset={0}
        bottomInset={0}
        activeSessionId={activeSessionId}
        onClose={() => setShowHistory(false)}
        onNew={() => { setShowHistory(false); setTimeout(handleNewSession, 250); }}
        onSelect={handleLoadSession}
        onDelete={handleDeleteSession}
      />
      </View>
      {/* /body wrapper */}

      {/* ── Sugestão diária ancorada ABAIXO do pill, fica até user fechar ── */}
      <PracticeSuggestionTooltip
        visible={!!suggestionAnchor && !!suggestionMode}
        text={suggestionText}
        anchor={suggestionAnchor}
        onClose={dismissSuggestion}
      />

      {/* ── Achievement notification (grammar + pronunciation) ── */}
      {(mode === 'grammar' || mode === 'pronunciation') && (
        <AchievementNotification
          achievements={achievements}
          onDismiss={id => setAchievements(prev => prev.filter(a => a.id !== id))}
          isPt={isPt}
        />
      )}

      {/* ── Help modal (bottom sheet style) — fica acima do tab bar pra navbar continuar visível ── */}
      {/* Menu ⋯ — ações da Practice */}
      <Modal visible={showMenu} transparent animationType="fade" onRequestClose={() => setShowMenu(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(22,19,31,0.35)', justifyContent: 'flex-end' }} onPress={() => setShowMenu(false)}>
          <Pressable onPress={(e) => e.stopPropagation()} style={{
            backgroundColor: '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24,
            paddingTop: 10, paddingBottom: insets.bottom + 12, paddingHorizontal: 12,
          }}>
            <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(22,19,31,0.15)', alignSelf: 'center', marginBottom: 10 }} />
            {[
              ...(mode === 'chat' ? [
                { key: 'new',  Icon: Plus,                  label: isPt ? 'Nova conversa' : 'New conversation',         onPress: handleNewSession },
                { key: 'hist', Icon: ClockCounterClockwise, label: isPt ? 'Conversas anteriores' : 'Previous conversations', onPress: () => setShowHistory(true) },
              ] : []),
              ...(mode === 'grammar' ? [
                { key: 'new',  Icon: Plus,                  label: isPt ? 'Nova análise' : 'New check',          onPress: resetMessages },
                { key: 'hist', Icon: ClockCounterClockwise, label: isPt ? 'Minhas correções' : 'My corrections', onPress: () => router.push({ pathname: '/(app)/practice-history', params: { mode: 'grammar' } }) },
              ] : []),
              ...(mode === 'pronunciation' ? [
                { key: 'new',  Icon: Plus,                  label: isPt ? 'Nova análise' : 'New check', onPress: resetMessages },
                { key: 'hist', Icon: ClockCounterClockwise, label: isPt ? 'Meu histórico' : 'My history', onPress: () => router.push({ pathname: '/(app)/practice-history', params: { mode: 'pronunciation' } }) },
              ] : []),
              { key: 'help', Icon: Question, label: isPt ? 'Como funciona' : 'How it works', onPress: () => setShowHelp(true) },
            ].map(item => (
              <TouchableOpacity
                key={item.key}
                onPress={() => { setShowMenu(false); setTimeout(item.onPress, 200); }}
                activeOpacity={0.7}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingHorizontal: 8 }}
              >
                <item.Icon size={20} color={C.navy} weight="regular" />
                <AppText style={{ fontSize: 15, fontWeight: '600', color: C.navy }}>{item.label}</AppText>
              </TouchableOpacity>
            ))}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={showHelp} transparent animationType="fade" onRequestClose={() => setShowHelp(false)}>
        <View style={{ flex: 1 }}>
          <Pressable
            onPress={() => setShowHelp(false)}
            style={{
              position: 'absolute',
              top: 0, left: 0, right: 0,
              bottom: tabBarHeight,
              backgroundColor: 'rgba(0,0,0,0.4)',
            }}
          />
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              left: 0, right: 0,
              bottom: tabBarHeight,
              backgroundColor: '#FFFFFF',
              borderTopLeftRadius: 24, borderTopRightRadius: 24,
              paddingHorizontal: 24, paddingTop: 18, paddingBottom: 28,
            }}
          >
            <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(22,19,31,0.15)', alignSelf: 'center', marginBottom: 16 }} />

            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 14 }}>
              <AppText style={{ fontSize: 17, fontWeight: '800', color: C.navy, flex: 1 }}>
                {isPt ? 'Como usar' : 'How it works'}
              </AppText>
              <TouchableOpacity onPress={() => setShowHelp(false)}>
                <X size={20} color={C.navyLight} weight="bold" />
              </TouchableOpacity>
            </View>

            <View style={{ gap: 14 }}>
              <HelpRow
                title={isPt ? 'Free Chat' : 'Free Chat'}
                desc={isPt
                  ? 'Conversa livre com a Charlotte. Toque pra digitar ou segure o microfone pra falar.'
                  : 'Open conversation with Charlotte. Type or hold the mic to speak.'}
              />
              <HelpRow
                title={isPt ? 'Gramática' : 'Grammar'}
                desc={isPt
                  ? 'Digite uma frase em inglês e a Charlotte corrige com explicação em português.'
                  : 'Type an English sentence and Charlotte will correct grammar, spelling and style.'}
              />
              <HelpRow
                title={isPt ? 'Pronúncia' : 'Pronunciation'}
                desc={isPt
                  ? 'Segure o microfone pra gravar uma frase. A Charlotte analisa sua pronúncia e dá feedback.'
                  : 'Hold the mic to record a phrase. Charlotte analyses your pronunciation and gives feedback.'}
              />
              <HelpRow
                title={isPt ? 'Trocar de modo' : 'Switch mode'}
                desc={isPt
                  ? 'No Free Chat a conversa é salva no histórico ao trocar de modo. Grammar e Pronúncia descartam a conversa.'
                  : 'In Free Chat your conversation is saved to history when you switch mode. Grammar and Pronunciation discard the conversation.'}
              />
            </View>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}

function HelpRow({ title, desc }: { title: string; desc: string }) {
  return (
    <View>
      <AppText style={{ fontSize: 14, fontWeight: '800', color: C.navy, marginBottom: 2 }}>
        {title}
      </AppText>
      <AppText style={{ fontSize: 13, color: C.navyMid, lineHeight: 19 }}>
        {desc}
      </AppText>
    </View>
  );
}

// ── Drawer in-screen com lista de sessions de Free Chat ──────────────────────
// Mesmo padrão do CallsDrawer da livevoice tab. Slide da direita (oposto ao
// LiveVoice drawer que é da esquerda) — botão histórico do Practice fica na
// direita do header, então drawer entra do mesmo lado.

function ChatSessionsDrawer({
  sessions, isOpen, onClose, onNew, onSelect, onDelete, isPt, drawerWidth, topInset, bottomInset,
  activeSessionId,
}: {
  sessions: ChatSession[];
  isOpen: boolean;
  onClose: () => void;
  onNew: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  isPt: boolean;
  drawerWidth: number;
  topInset: number;
  bottomInset: number;
  activeSessionId: string | null;
}) {
  // Slide da esquerda (mesmo padrão do CallsDrawer no LiveVoice)
  const slideX = React.useRef(new Animated.Value(-drawerWidth)).current;
  const fade   = React.useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(isOpen);

  useEffect(() => {
    if (isOpen) {
      setMounted(true);
      Animated.parallel([
        Animated.timing(slideX, { toValue: 0, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.timing(fade,   { toValue: 1, duration: 200, useNativeDriver: true }),
      ]).start();
    } else {
      Animated.parallel([
        Animated.timing(slideX, { toValue: -drawerWidth, duration: 200, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
        Animated.timing(fade,   { toValue: 0, duration: 160, useNativeDriver: true }),
      ]).start(() => setMounted(false));
    }
  }, [isOpen, drawerWidth, slideX, fade]);

  if (!mounted) return null;

  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 50 }}
    >
      <Animated.View
        pointerEvents={isOpen ? 'auto' : 'none'}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.28)', opacity: fade }}
      >
        <Pressable style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>

      <Animated.View
        style={{
          position: 'absolute',
          top: 0, bottom: 0, left: 0,
          width: drawerWidth,
          backgroundColor: '#FFFFFF',
          paddingTop: topInset + 8,
          paddingBottom: bottomInset + 8,
          transform: [{ translateX: slideX }],
          shadowColor: '#000', shadowOffset: { width: 4, height: 0 }, shadowOpacity: 0.2, shadowRadius: 8,
          elevation: 8,
        }}
      >
        <View style={{
          flexDirection: 'row', alignItems: 'center',
          paddingHorizontal: 18, paddingVertical: 14,
          borderBottomWidth: 1, borderBottomColor: 'rgba(22,19,31,0.08)',
        }}>
          <AppText display style={{ fontSize: 20, fontWeight: '800', color: C.navy, flex: 1 }}>
            {isPt ? 'Conversas' : 'Conversations'}
          </AppText>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <XCircle size={22} color={C.navyLight} weight="fill" />
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          onPress={onNew}
          activeOpacity={0.85}
          style={{
            marginHorizontal: 18, marginTop: 14, marginBottom: 6,
            flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
            backgroundColor: '#DCFF4A', borderRadius: 14, paddingVertical: 12,
          }}
        >
          <Plus size={16} color={C.navy} weight="bold" />
          <AppText style={{ fontSize: 14, fontWeight: '800', color: C.navy }}>
            {isPt ? 'Nova conversa' : 'New conversation'}
          </AppText>
        </TouchableOpacity>

        {sessions.length === 0 ? (
          <View style={{ alignItems: 'center', paddingTop: 40, paddingHorizontal: 20 }}>
            <AppText style={{ color: C.navyLight, fontSize: 13, textAlign: 'center', lineHeight: 19 }}>
              {isPt ? 'Nenhuma conversa salva ainda.' : 'No saved conversations yet.'}
            </AppText>
          </View>
        ) : (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 4, paddingBottom: 16 }}
            showsVerticalScrollIndicator={false}
          >
            {sessions.map(s => (
              <ChatSessionItem
                key={s.id}
                session={s}
                isPt={isPt}
                isActive={s.id === activeSessionId}
                onPress={() => onSelect(s.id)}
                onDelete={() => onDelete(s.id)}
              />
            ))}
          </ScrollView>
        )}
      </Animated.View>
    </View>
  );
}

function ChatSessionItem({ session, isPt, isActive, onPress, onDelete }: {
  session: ChatSession; isPt: boolean; isActive: boolean;
  onPress: () => void; onDelete: () => void;
}) {
  // Dias de calendário (local): conversa de ontem à noite é "Ontem", não "Hoje".
  const d0 = new Date(session.started_at); const now = new Date();
  const days = Math.max(0, Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    - new Date(d0.getFullYear(), d0.getMonth(), d0.getDate()).getTime()) / 86_400_000));
  const whenLabel = days === 0 ? (isPt ? 'Hoje' : 'Today')
                  : days === 1 ? (isPt ? 'Ontem' : 'Yesterday')
                  : isPt ? `há ${days} dias` : `${days} days ago`;

  const handleDeletePress = () => {
    appAlert(
      isPt ? 'Excluir conversa?' : 'Delete conversation?',
      isPt ? 'Esta ação não pode ser desfeita.' : 'This cannot be undone.',
      [
        { text: isPt ? 'Cancelar' : 'Cancel', style: 'cancel' },
        { text: isPt ? 'Excluir' : 'Delete', style: 'destructive', onPress: onDelete },
      ],
    );
  };

  return (
    <View style={{
      paddingVertical: 12, paddingHorizontal: 10, marginHorizontal: -10,
      borderRadius: 14,
      flexDirection: 'row', alignItems: 'center', gap: 8,
      backgroundColor: isActive ? '#F1FFB8' : 'transparent',
    }}>
      <TouchableOpacity
        onPress={onPress}
        activeOpacity={0.6}
        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}
      >
        {/* Com quem foi a conversa (como no WhatsApp) */}
        <CharacterAvatar character={session.character} impression={session.impression} size="md" />
        <View style={{ flex: 1 }}>
          <AppText display numberOfLines={1} style={{ fontSize: 16, fontWeight: '800', color: C.navy }}>
            {session.title ?? (isPt ? 'Conversa' : 'Conversation')}
          </AppText>
          {!!session.summary && (
            <AppText numberOfLines={1} style={{ fontSize: 13, color: 'rgba(22,19,31,0.65)', marginTop: 2 }}>
              {session.summary}
            </AppText>
          )}
          <AppText style={{ fontSize: 12, fontWeight: '600', color: C.navyLight, marginTop: 3 }}>
            {whenLabel} · {session.message_count} {isPt ? (session.message_count === 1 ? 'mensagem' : 'mensagens') : (session.message_count === 1 ? 'message' : 'messages')}
          </AppText>
        </View>
        <CaretRight size={14} color="rgba(22,19,31,0.3)" weight="bold" />
      </TouchableOpacity>

      <TouchableOpacity
        onPress={handleDeletePress}
        accessibilityLabel={isPt ? 'Excluir esta conversa' : 'Delete this conversation'}
        hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
        style={{
          width: 36, height: 36, borderRadius: 18,
          alignItems: 'center', justifyContent: 'center',
        }}
      >
        <Trash size={16} color="rgba(255,79,139,0.7)" weight="regular" />
      </TouchableOpacity>
    </View>
  );
}
