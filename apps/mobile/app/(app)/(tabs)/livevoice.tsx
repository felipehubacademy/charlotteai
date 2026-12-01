// app/(app)/(tabs)/livevoice.tsx
// Live Voice tab — hero com video da Charlotte + ring de pool mensal +
// resumo da última chamada + botão Start now. Beta only (new_layout).

import { requireOnline } from '@/lib/offlineGate';
import { characterInfo, impressionInfo, personaDisplay, visibleImpressions, type ImpressionId } from '@/lib/characters';
import { FamilyCallModal } from '@/components/voice/FamilyCallModal';
import React, { useState, useCallback, useMemo, useEffect } from 'react';
import {
  View, ScrollView, TouchableOpacity, ActivityIndicator,
  RefreshControl, Modal, Pressable, Dimensions, Animated, Easing, Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path as SvgPath } from 'react-native-svg';
import { useFocusEffect, router, useLocalSearchParams } from 'expo-router';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { Image } from 'expo-image';
import { Phone, XCircle, ClockCounterClockwise, CaretRight, Trash, Question, X, Plus, Crown } from 'phosphor-react-native';
import { AppText } from '@/components/ui/Text';
import { HeaderPills } from '@/components/ui/HeaderPills';
import { useAuth } from '@/hooks/useAuth';
import { usePaywallContext } from '@/lib/paywallContext';
import { supabase } from '@/lib/supabase';
import { fetchStreakStatus } from '@/lib/streak';
import { lastHeaderStats, loadHeaderStats, saveHeaderStats } from '@/lib/headerStats';
import { fetchMyRank } from '@/lib/myRank';
import { UserLevel } from '@/lib/levelConfig';
import { getLiveVoiceStatus, POOL_TRIAL_SECONDS } from '@/lib/liveVoiceUsage';
import { QueizyWave } from '@/components/ui/QueizyWave';
import { systemIsPt } from '@/lib/systemLang';
import { localTodayStr, localMidnightUTC } from '@/lib/dateUtils';
import { soundEngine } from '@/lib/soundEngine';
import { voiceSFX } from '@/lib/voiceSFX';
import LiveVoiceModal from '@/components/voice/LiveVoiceModal';
import { LiveVoiceWave } from '@/components/voice/LiveVoiceWave';
import { LiveVoiceLimitSheet } from '@/components/voice/LiveVoiceLimitSheet';
import { TasteCallSummarySheet } from '@/components/voice/TasteCallSummarySheet';
import { track } from '@/lib/analytics';
import { getLevelAccent } from '@/lib/levelColors';
import { appAlert } from '@/components/ui/AppAlert';

// ── Palette ───────────────────────────────────────────────────────────────────
// Tela full navy — todos os elementos em stack sobre o mesmo fundo.

// TESTE — bg claro (Papel, #FAF7F0) com elementos escuros.
// Nomes textWhite/textMuted/textDim mantidos pra evitar refactor massivo,
// mas os VALORES agora são escuros (legado naming).
const C = {
  stage:       '#FAF7F0',  // papel bem claro
  panel:       '#FFFFFF',
  navyMid:     '#3A3546',
  navyLight:   'rgba(22,19,31,0.55)',
  navyGhost:   'rgba(22,19,31,0.08)',
  textWhite:   '#16131F',  // legado: agora é texto primário escuro
  textMuted:   '#4D4858',
  textDim:     '#8A8494',
  greenAccent: '#DCFF4A',
  greenDark:   '#08804A',
  gold:        '#D12A64',
  red:         '#D12A64',
};

// ── Types ─────────────────────────────────────────────────────────────────────

interface LastCall {
  id:               string;
  started_at:       string;
  duration_seconds: number;
  summary:          string | null;
  transcript:       string | null;
  /** Quem atendeu: 'charlotte' (padrão) ou um membro da Família Queizy. */
  character?:       string | null;
  impression?:      string | null; // ligação inteira com uma imitação (ex.: Presidente)
}

// ── Helpers de label ──────────────────────────────────────────────────────────

function poolStatusLabel(
  isPt: boolean, isLimitReached: boolean, isUnlimited: boolean,
  remainingSec: number, isKnown: boolean, isTaster = false, hostName = 'Charlotte',
): string {
  if (!isKnown) return isPt ? 'Carregando…' : 'Loading…';
  if (isLimitReached && isTaster) return isPt ? 'Degustação usada' : 'Free taste used';
  if (isLimitReached) return isPt ? 'Limite mensal atingido' : 'Monthly limit reached';
  return isPt ? `${hostName} disponível` : `${hostName} available`;
}

/** Dias de calendário (local) entre a data e hoje: 0 = hoje, 1 = ontem. */
function calendarDaysAgo(iso: string): number {
  const d = new Date(iso); const now = new Date();
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

function whenLabelOf(iso: string, isPt: boolean): string {
  const days = calendarDaysAgo(iso);
  return days === 0 ? (isPt ? 'Hoje' : 'Today')
       : days === 1 ? (isPt ? 'Ontem' : 'Yesterday')
       : isPt ? `há ${days} dias` : `${days} days ago`;
}

/** "menos de 1 min" para chamadas curtas, em vez de "0 min". */
function durationLabel(seconds: number, isPt: boolean): string {
  if (seconds < 60) return isPt ? 'menos de 1 min' : 'under 1 min';
  return `${Math.round(seconds / 60)} min`;
}

function formatCallMeta(call: { started_at: string; duration_seconds: number }, isPt: boolean): string {
  return `${whenLabelOf(call.started_at, isPt)} · ${durationLabel(call.duration_seconds, isPt)}`;
}

// ── Pool ring ─────────────────────────────────────────────────────────────────
// Versão dark: ring fino branco com progresso colorido, número grande no centro.

function PoolRing({ used, total, isUnlimited, isPt }: {
  used: number; total: number; isUnlimited: boolean; isPt: boolean;
}) {
  const SIZE = 130, SW = 6;
  const r    = (SIZE - SW) / 2;
  const circ = 2 * Math.PI * r;

  const ratio = isUnlimited ? 0 : Math.min(used / total, 1);
  const color = isUnlimited
    ? C.greenAccent
    : ratio >= 0.85 ? C.red
    : ratio >= 0.6  ? C.gold
                    : C.greenAccent;

  const usedMin  = Math.floor(used / 60);
  const totalMin = Math.floor(total / 60);
  const remainMin = totalMin - usedMin;

  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', height: SIZE, width: SIZE }}>
      <Svg width={SIZE} height={SIZE} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={SIZE/2} cy={SIZE/2} r={r} stroke={C.navyGhost} strokeWidth={SW} fill="none" />
        {!isUnlimited && (
          <Circle
            cx={SIZE/2} cy={SIZE/2} r={r}
            stroke={color} strokeWidth={SW} fill="none"
            strokeDasharray={circ}
            strokeDashoffset={circ * (1 - ratio)}
            strokeLinecap="round"
          />
        )}
      </Svg>
      <View style={{ alignItems: 'center' }}>
        {isUnlimited ? (
          <>
            <AppText display style={{ fontSize: 28, fontWeight: '900', color: C.greenAccent }}>∞</AppText>
            <AppText style={{ fontSize: 10, color: C.textMuted, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1, marginTop: 2 }}>
              {isPt ? 'Ilimitado' : 'Unlimited'}
            </AppText>
          </>
        ) : (
          <>
            <AppText display style={{ fontSize: 30, fontWeight: '900', color: C.textWhite, lineHeight: 34 }}>{remainMin}</AppText>
            <AppText style={{ fontSize: 10, color: C.textMuted, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1, marginTop: 2 }}>
              {isPt ? 'min restantes' : 'min remaining'}
            </AppText>
          </>
        )}
      </View>
    </View>
  );
}

// ── Item da lista do drawer ───────────────────────────────────────────────────
// Card clicável (abre transcrição) + botão lixeira separado (com confirmação).

function CallListItem({ call, isPt, onPress, onDelete }: {
  call: LastCall; isPt: boolean; onPress: () => void; onDelete: () => void;
}) {
  const hasTranscript = !!(call.transcript && call.transcript.trim().length > 0);
  const whenLabel = whenLabelOf(call.started_at, isPt);
  const durLabel  = durationLabel(call.duration_seconds, isPt);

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
      paddingVertical: 14, paddingHorizontal: 4,
      borderBottomWidth: 1, borderBottomColor: 'rgba(22,19,31,0.06)',
      flexDirection: 'row', alignItems: 'center', gap: 8,
    }}>
      <TouchableOpacity
        onPress={onPress}
        activeOpacity={hasTranscript ? 0.6 : 1}
        disabled={!hasTranscript}
        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}
      >
        <Image source={personaDisplay(call.character, call.impression, isPt).avatar} style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: '#16131F' }} />
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <AppText style={{ fontSize: 13, fontWeight: '800', color: '#16131F' }}>{personaDisplay(call.character, call.impression, isPt).name}</AppText>
            <View style={{ width: 3, height: 3, borderRadius: 1.5, backgroundColor: 'rgba(22,19,31,0.3)' }} />
            <AppText style={{ fontSize: 12, fontWeight: '700', color: 'rgba(22,19,31,0.55)' }}>{whenLabel}</AppText>
            <View style={{ width: 3, height: 3, borderRadius: 1.5, backgroundColor: 'rgba(22,19,31,0.3)' }} />
            <AppText style={{ fontSize: 12, fontWeight: '600', color: 'rgba(22,19,31,0.55)' }}>{durLabel}</AppText>
          </View>
          <AppText
            style={{ fontSize: 13, color: 'rgba(22,19,31,0.7)', lineHeight: 18 }}
            numberOfLines={2}
          >
            {call.summary ?? (isPt ? 'Sem resumo disponível.' : 'No summary available.')}
          </AppText>
        </View>
        {hasTranscript && <CaretRight size={14} color="rgba(22,19,31,0.3)" weight="bold" />}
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

// ── Drawer lateral (in-screen, não cobre HeaderPills nem tab bar) ─────────────
// Posicionado absoluto dentro do content area, com slide animation translateX.

function CallsDrawer({ calls, isOpen, onClose, onSelectCall, onDeleteCall, isPt, drawerWidth }: {
  calls: LastCall[]; isOpen: boolean; onClose: () => void;
  onSelectCall: (call: LastCall) => void;
  onDeleteCall: (callId: string) => void;
  isPt: boolean; drawerWidth: number;
}) {
  const slideX = React.useRef(new Animated.Value(-drawerWidth)).current;
  const fade   = React.useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = React.useState(isOpen);

  React.useEffect(() => {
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
      {/* Backdrop dim — atrás do drawer */}
      <Animated.View
        pointerEvents={isOpen ? 'auto' : 'none'}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.28)', opacity: fade }}
      >
        <Pressable style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>

      {/* Drawer panel — slide from left */}
      <Animated.View
        style={{
          position: 'absolute',
          top: 0, bottom: 0, left: 0,
          width: drawerWidth,
          backgroundColor: '#FFFFFF',
          transform: [{ translateX: slideX }],
          shadowColor: '#000', shadowOffset: { width: 4, height: 0 }, shadowOpacity: 0.2, shadowRadius: 8,
          elevation: 8,
        }}
      >
        {/* Header */}
        <View style={{
          flexDirection: 'row', alignItems: 'center',
          paddingHorizontal: 18, paddingVertical: 14,
          borderBottomWidth: 1, borderBottomColor: 'rgba(22,19,31,0.08)',
        }}>
          <AppText style={{ fontSize: 15, fontWeight: '800', color: '#16131F', flex: 1 }}>
            {isPt ? 'Conversas anteriores' : 'Previous conversations'}
          </AppText>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <XCircle size={20} color="rgba(22,19,31,0.3)" weight="fill" />
          </TouchableOpacity>
        </View>

        {/* Lista */}
        {calls.length === 0 ? (
          <View style={{ alignItems: 'center', paddingTop: 40, paddingHorizontal: 20 }}>
            <AppText style={{ color: '#8A8494', fontSize: 13, textAlign: 'center', lineHeight: 19 }}>
              {isPt ? 'Você ainda não fez nenhuma chamada.' : 'No calls yet.'}
            </AppText>
          </View>
        ) : (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 4, paddingBottom: 16 }}
            showsVerticalScrollIndicator={false}
          >
            {calls.map(call => (
              <CallListItem
                key={call.id}
                call={call}
                isPt={isPt}
                onPress={() => onSelectCall(call)}
                onDelete={() => onDeleteCall(call.id)}
              />
            ))}
          </ScrollView>
        )}
      </Animated.View>
    </View>
  );
}

// ── Transcript bottom sheet ───────────────────────────────────────────────────
// Mesmo padrão do "Por que errei?" da learn-session: sheet sobe do fundo,
// dim overlay com tap-outside pra fechar. Parse "User: ...\nCharlotte: ..."
// em turnos e renderiza bolhas iMessage.

function TranscriptModal({ call, isOpen, onClose, isPt }: {
  call: LastCall | null; isOpen: boolean; onClose: () => void; isPt: boolean;
}) {
  const insets = useSafeAreaInsets();
  const screenH = Dimensions.get('window').height;
  // Tab bar height fica visível debaixo do sheet — backdrop e sheet param em tabBarHeight.
  const tabBarHeight = useBottomTabBarHeight();
  const sheetMaxH = Math.round(screenH * 0.85);

  const turns = useMemo(() => {
    if (!call?.transcript) return [] as Array<{ role: 'user' | 'assistant'; text: string }>;
    return call.transcript.split('\n').reduce((acc, line) => {
      const m = line.match(/^(User|[A-Z][A-Za-z]+):\s*(.+)$/);
      if (m) {
        acc.push({ role: m[1] === 'User' ? 'user' : 'assistant', text: m[2] });
      } else if (acc.length > 0) {
        // Linha de continuação — append na última
        acc[acc.length - 1].text += '\n' + line;
      }
      return acc;
    }, [] as Array<{ role: 'user' | 'assistant'; text: string }>);
  }, [call?.transcript]);

  if (!call) return null;

  return (
    <Modal visible={isOpen} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1 }}>
        {/* Backdrop dim — ocupa só ATÉ o topo do tab bar pra deixar o navbar visível. */}
        <Pressable
          onPress={onClose}
          style={{
            position: 'absolute',
            top: 0, left: 0, right: 0,
            bottom: tabBarHeight,
            backgroundColor: 'rgba(0,0,0,0.45)',
          }}
        />
        {/* Sheet ancorado acima do tab bar — View (não Pressable) para não
            consumir gestos do ScrollView no Android. Como o backdrop é
            absoluto e fica atrás do sheet, touches no sheet não chegam nele. */}
        <View
          style={{
            position: 'absolute',
            left: 0, right: 0,
            bottom: tabBarHeight,
            backgroundColor: '#FFFFFF',
            borderTopLeftRadius: 24, borderTopRightRadius: 24,
            height: sheetMaxH,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {/* Handle */}
          <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(22,19,31,0.15)', alignSelf: 'center', marginTop: 10, marginBottom: 14 }} />

          {/* Header */}
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 24, marginBottom: 16 }}>
            <AppText style={{ fontSize: 16, fontWeight: '800', color: '#16131F', flex: 1 }}>
              {isPt ? `Conversa com ${personaDisplay(call.character, call.impression, isPt).name}` : `Conversation with ${personaDisplay(call.character, call.impression, isPt).name}`}
            </AppText>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <XCircle size={22} color="rgba(22,19,31,0.3)" weight="fill" />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={{ flex: 1, minHeight: 0 }}
            contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 24, gap: 12 }}
            showsVerticalScrollIndicator={true}
            nestedScrollEnabled
          >
            {/* Resumo no topo */}
            {call.summary && (
              <View style={{
                backgroundColor: '#F3F0E8', borderRadius: 12, padding: 14,
                borderLeftWidth: 3, borderLeftColor: '#6B4BFF',
                marginBottom: 4,
              }}>
                <AppText style={{ fontSize: 10, fontWeight: '700', color: '#6B4BFF', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>
                  {isPt ? 'Resumo' : 'Summary'}
                </AppText>
                <AppText style={{ fontSize: 14, color: '#16131F', lineHeight: 20 }}>
                  {call.summary}
                </AppText>
              </View>
            )}

            {turns.length === 0 ? (
              <View style={{ alignItems: 'center', paddingTop: 30, paddingHorizontal: 12 }}>
                <AppText style={{ color: '#8A8494', fontSize: 14, textAlign: 'center', lineHeight: 20 }}>
                  {isPt ? 'Transcrição não disponível para esta chamada.' : 'No transcript available for this call.'}
                </AppText>
              </View>
            ) : (
              turns.map((turn, i) => {
                const isUser = turn.role === 'user';
                return (
                  <View key={i} style={{ flexDirection: 'row', justifyContent: isUser ? 'flex-end' : 'flex-start' }}>
                    {!isUser && (
                      <Image
                        source={personaDisplay(call.character, call.impression, isPt).avatar}
                        style={{ width: 26, height: 26, borderRadius: 13, marginRight: 8, marginTop: 2, flexShrink: 0, backgroundColor: '#16131F' }}
                      />
                    )}
                    <View style={{
                      maxWidth: '78%',
                      backgroundColor: isUser ? '#DCFF4A' : '#FAF7F0',
                      borderRadius: 16,
                      borderBottomRightRadius: isUser ? 4 : 16,
                      borderBottomLeftRadius: isUser ? 16 : 4,
                      paddingHorizontal: 13, paddingVertical: 9,
                    }}>
                      <AppText style={{ fontSize: 14, fontWeight: '500', color: '#16131F', lineHeight: 20 }}>
                        {turn.text}
                      </AppText>
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function LiveVoiceTab() {
  const { profile, isTaster } = useAuth();
  const { openPaywall } = usePaywallContext();
  const level   = (profile?.charlotte_level ?? 'Novice') as UserLevel;
  // Live Voice é tela de SISTEMA: idioma segue o device (não o nível).
  const isPt    = systemIsPt;
  const userId  = profile?.id ?? '';
  // Assinante = premium pagante (active) ou institucional. Define a copy do
  // popup de limite (trial -> assinar; assinante -> renova/compra avulsa).
  const isSubscriber = !!profile?.is_institutional || profile?.subscription_status === 'active';
  const accent  = getLevelAccent(level);

  const [streak,  setStreak]  = useState<number | null>(() => lastHeaderStats(userId)?.streak ?? null);
  const [totalXP, setTotalXP] = useState<number | null>(() => lastHeaderStats(userId)?.totalXP ?? null);
  const [todayXP, setTodayXP] = useState(0);
  const [rank,    setRank]    = useState<number | null>(null);

  const [poolUsed,        setPoolUsed]        = useState(0);
  const [poolTotal,       setPoolTotal]       = useState(POOL_TRIAL_SECONDS); // default; real vem de getLiveVoiceStatus
  const [poolRemaining,   setPoolRemaining]   = useState(POOL_TRIAL_SECONDS); // mensal restante + bônus
  const [poolBonus,       setPoolBonus]       = useState(0); // minutos avulsos e de convite (não zeram)
  const [poolUnlimited,   setPoolUnlimited]   = useState(false);
  const [poolKnown,       setPoolKnown]       = useState(false); // true após 1 leitura válida (evita mostrar pool trial falso)
  const [recentCalls,     setRecentCalls]     = useState<LastCall[]>([]);
  const [selectedCall,    setSelectedCall]    = useState<LastCall | null>(null);
  const transcriptFromList = React.useRef(false); // voltar da chamada reabre a lista
  const [showCallsDrawer, setShowCallsDrawer] = useState(false);
  // Quem atende a ligação: o membro da Família escolhido (Perfil > Família Queizy > "Falar na tela inicial").
  // "Ligar" na tela da Família troca só para esta visita (callOverride). Com quem tem imitações, o aluno
  // escolhe nos chips acima do botão se liga para o personagem ou para uma imitação (a ligação inteira com ela).
  const [callOverride, setCallOverride] = useState<string | null>(null);
  const [callImpression, setCallImpression] = useState<ImpressionId | null>(null);
  const hostId = characterInfo(callOverride ?? profile?.active_character).id;
  const hostBase = characterInfo(hostId);
  const hostImp = impressionInfo(hostBase, callImpression);
  const host = hostImp ? { ...hostBase, name: isPt ? hostImp.labelPt : hostImp.labelEn, avatar: hostImp.avatar ?? hostBase.avatar } : hostBase;
  const hostArticle = hostImp ? hostImp.articlePt : hostId === 'charlotte' ? 'a ' : hostId === 'igorfina' ? 'o ' : '';
  const autoCallRef = React.useRef(false); // "Ligar" da Família: liga assim que os minutos forem conferidos
  const [showFamilyCall, setShowFamilyCall] = useState(false);
  // Fim de uma ligação com a Família ("Ver conversa e resumo"): abre o histórico e relê a lista
  // depois de alguns segundos (o resumo é gerado no servidor logo após a ligação).
  const params = useLocalSearchParams<{ history?: string; call?: string; impression?: string }>();
  useEffect(() => {
    if (!params.call) return;
    const c = characterInfo(params.call);
    if (c.id !== 'charlotte') {
      setCallOverride(c.id);
      setCallImpression(impressionInfo(c, params.impression) ? (params.impression as ImpressionId) : null);
      autoCallRef.current = true;
    }
    try { router.setParams({ call: undefined, impression: undefined } as never); } catch {}
  }, [params.call, params.impression]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (params.history !== '1') return;
    setShowCallsDrawer(true);
    const t = setTimeout(() => { loadData(); }, 4000);
    try { router.setParams({ history: undefined } as never); } catch {}
    return () => clearTimeout(t);
  }, [params.history]); // eslint-disable-line react-hooks/exhaustive-deps
  const [showLiveVoice,   setShowLiveVoice]   = useState(false);
  const [showLimitSheet,  setShowLimitSheet]  = useState(false);
  const [limitExhausted,  setLimitExhausted]  = useState(true); // false = aberto pelo cartão, antes de acabar
  const justHitLimitRef = React.useRef(false); // pool esgotou na chamada atual?
  // Degustação: resumo da ligação grátis (tempo e falas) com a oferta para continuar conversando.
  const callSummaryRef = React.useRef<{ secs: number; userTurns: number } | null>(null);
  const [tasteSummary, setTasteSummary] = React.useState<{ secs: number; userTurns: number; exhausted: boolean } | null>(null);
  const onCallSummary = React.useCallback((s: { secs: number; userTurns: number }) => { callSummaryRef.current = s; }, []);
  // Ao fechar a ligação: na degustação, com conversa de verdade, o resumo vem no lugar da oferta de minutos.
  const showTasteSummaryAfterCall = React.useCallback((hitLimit: boolean) => {
    const s = callSummaryRef.current;
    callSummaryRef.current = null;
    if (!isTaster || !s || s.secs < 20) return false;
    track('taste_call_summary_shown', { secs: s.secs, user_turns: s.userTurns, exhausted: hitLimit });
    setTimeout(() => setTasteSummary({ ...s, exhausted: hitLimit }), 400);
    return true;
  }, [isTaster]);
  const [showTranscript,  setShowTranscript]  = useState(false);
  const [showHelp,        setShowHelp]        = useState(false);
  const [loading,         setLoading]         = useState(true);
  const [refreshing,      setRefreshing]      = useState(false);

  const trialDaysLeft = useMemo(() => {
    if (!profile || profile.is_institutional) return null;
    if (profile.subscription_status !== 'trial') return null;
    if (!profile.trial_ends_at) return null;
    const diff = new Date(profile.trial_ends_at).getTime() - Date.now();
    const days = Math.ceil(diff / (1000 * 60 * 60 * 24));
    return days > 0 ? days : 0;
  }, [profile]);


  const loadData = useCallback(async () => {
    if (!userId) return;
    try {
      const todayISO = localMidnightUTC().toISOString();

      const [prog, lv, recent, achToday, recentCallsRes] = await Promise.all([
        supabase.from('charlotte_progress')
          .select('streak_days,total_xp,last_practice_date')
          .eq('user_id', userId)
          .maybeSingle(),
        getLiveVoiceStatus(level, userId).catch(() => null),
        supabase.from('charlotte_practices')
          .select('xp_earned')
          .eq('user_id', userId)
          .gte('created_at', todayISO),
        supabase.from('user_achievements')
          .select('xp_bonus')
          .eq('user_id', userId)
          .gte('earned_at', todayISO),
        supabase.from('charlotte_live_calls')
          .select('id,started_at,duration_seconds,summary,transcript,character,impression')
          .eq('user_id', userId)
          .order('started_at', { ascending: false })
          .limit(10),
      ]);

      const userTotalXP = prog.data?.total_xp ?? 0;
      const todayXPVal  = (recent.data ?? []).reduce((s: number, p: { xp_earned?: number | null }) => s + (p.xp_earned ?? 0), 0)
        + (achToday.data ?? []).reduce((s: number, x: { xp_bonus?: number | null }) => s + (x.xp_bonus ?? 0), 0);

      const myRank = await fetchMyRank(userId, level, userTotalXP);

      const todayStr     = localTodayStr();
      const yesterdayStr = (() => {
        const d = new Date(); d.setDate(d.getDate() - 1);
        return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      })();
      const lastPracticeDate = prog.data?.last_practice_date ?? null;
      const streakAlive = lastPracticeDate === todayStr || lastPracticeDate === yesterdayStr;
      const streakDays  = streakAlive ? (prog.data?.streak_days ?? 0) : 0;

      if (prog.error) {
        // Sem internet: mantém o último valor conhecido em vez de 0 (modo offline).
        const last = await loadHeaderStats(userId);
        if (last) { setStreak(last.streak); setTotalXP(last.totalXP); }
      } else {
        setStreak(streakDays);
        setTotalXP(userTotalXP);
        saveHeaderStats(userId, { streak: streakDays, totalXP: userTotalXP });
      }
      fetchStreakStatus().then(s => { if (s) { setStreak(s.streak); saveHeaderStats(userId, { streak: s.streak }); } }); // conta a proteção da semana
      setTodayXP(todayXPVal);
      setRank(myRank.rank);

      if (lv) {
        setPoolUsed(lv.secondsUsed);
        setPoolTotal(lv.poolTotal);
        setPoolRemaining(lv.secondsRemaining);
        setPoolBonus(lv.bonusSeconds ?? 0);
        setPoolUnlimited(!!lv.isUnlimited);
        setPoolKnown(true);
      }
      // Se lv === null a leitura falhou: NÃO sobrescreve com default trial —
      // mantém poolKnown como está (mostra "carregando" em vez de 5 min falso).
      setRecentCalls(recentCallsRes?.data ?? []);
    } catch { /* silencioso */ } finally {
      setLoading(false);
    }
  }, [userId, level]);

  useFocusEffect(useCallback(() => { loadData(); }, [loadData]));

  // Auto-fecha drawer/transcript/help ao sair da tab (não persiste ao voltar)
  useFocusEffect(useCallback(() => {
    return () => {
      setShowCallsDrawer(false);
      setShowTranscript(false);
      setShowHelp(false);
    };
  }, []));


  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, [loadData]);

  const handleDeleteCall = useCallback(async (callId: string) => {
    // Otimista: remove da UI imediatamente, depois apaga no DB.
    setRecentCalls(prev => prev.filter(c => c.id !== callId));
    try {
      // .select() apos delete retorna as rows que foram apagadas.
      // Sem ele, supabase.delete() retorna sucesso mesmo se RLS bloqueou
      // silenciosamente (0 rows match) — bug que fazia historico voltar
      // no reload. Se nada apagado, faz re-fetch pra reconciliar UI.
      const { data, error } = await supabase
        .from('charlotte_live_calls')
        .delete()
        .eq('id', callId)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) {
        console.warn('[livevoice] delete returned 0 rows — likely RLS block or stale id:', callId);
        loadData();
      }
    } catch (err) {
      console.warn('[livevoice] failed to delete call:', err);
      loadData();
    }
  }, [loadData]);

  const startCall = useCallback(async () => {
    // Sem internet a ligação não funciona: avisa em vez de não fazer nada (modo offline leve).
    if (!(await requireOnline())) return;
    // Só inicia quando o pool é conhecido e há tempo — nunca com status incerto
    // (senão daria pra burlar o limite quando a leitura falha).
    if (!poolKnown) return;
    if (!poolUnlimited && poolRemaining <= 0) return;
    soundEngine.setMuted(true);
    // voiceSFX tem fila propria (setTimeouts disparados em achievements,
    // intro do app, etc) — se algum SFX cair durante a call, ele chama
    // setAudioModeAsync({allowsRecording: false, mixWithOthers}) e iOS
    // rejeita com "tried to set AmbientSound... skipping" durante recording.
    // Mutar aqui zera essa fila.
    voiceSFX.setMuted(true);
    if (hostId !== 'charlotte') setShowFamilyCall(true); else setShowLiveVoice(true);
  }, [poolKnown, poolUnlimited, poolRemaining, hostId]);

  // "Ligar" na Família: liga sozinho quando os minutos forem conferidos (sem minutos, fica na tela com o aviso).
  useEffect(() => {
    if (!autoCallRef.current || !poolKnown) return;
    autoCallRef.current = false;
    if (poolUnlimited || poolRemaining > 0) startCall();
  }, [poolKnown, poolUnlimited, poolRemaining, startCall]);

  // Só considera "limite atingido" quando o pool é CONHECIDO — enquanto a
  // leitura não confirma, mostramos "carregando", nunca um limite/pool falso.
  const isLimitReached = poolKnown && !poolUnlimited && poolRemaining <= 0;
  // Minutos extras (comprados ou de convite): não vencem e só são gastos depois do mês.
  const extraMin = Math.floor(poolBonus / 60);
  const usingExtras = !isLimitReached && extraMin > 0 && poolUsed >= poolTotal;

  // CTA primário — 3 estados: carregando (pool ainda incerto) · limite atingido
  // (assinante -> comprar minutos; trial -> assinar) · normal (conversar).
  const ctaLabel = !poolKnown
    ? (isPt ? 'Carregando…' : 'Loading…')
    : isLimitReached
      ? (isSubscriber ? (isPt ? 'Comprar minutos' : 'Buy minutes')
         : isTaster   ? (isPt ? 'Começar 7 dias grátis' : 'Start 7-day free trial')
                      : (isPt ? 'Assinar Premium' : 'Subscribe to Premium'))
      : (isPt ? `Conversar com ${hostArticle}${host.name}` : `Talk with ${host.name}`);
  const onCtaPress = !poolKnown
    ? () => loadData()
    : isLimitReached
      // Trial só tem uma ação (assinar) -> vai direto ao paywall, sem o bottom
      // sheet redundante. Assinante abre o sheet (escolha real de +10/+30 min).
      ? (isSubscriber ? () => { setLimitExhausted(true); setShowLimitSheet(true); } : () => openPaywall())
      : startCall;

  const statsParams = { sessionXP: String(todayXP), totalXP: String(totalXP ?? 0), userId, userLevel: level, userName: profile?.name ?? 'Student' };

  // Charlotte responsiva — calculada do espaço REAL disponível na tela.
  // Antes (multiplicador fixo 0.55 do screenH) overflowava em telas menores
  // tipo iPhone 13 — Charlotte ficava grande demais e empurrava CTA pra
  // grudar na tab bar.
  const screenW = Dimensions.get('window').width;
  const screenH = Dimensions.get('window').height;
  const isAndroid = Platform.OS === 'android';

  // Altura da tab bar (React Navigation) — usada pra offsetar conteúdo do fundo.
  const tabBarHeight = useBottomTabBarHeight();
  const insets = useSafeAreaInsets();

  const drawerW = Math.round(screenW * 0.82);

  // Avatar Y EXATO da tela de chamada (LiveVoiceModal):
  //   modal usa paddingTop:insets.top + paddingVertical:24 + TopBlock(~50)
  //   + space-between gap antes do CENTER(360 alto, avatar centralizado).
  //   Inner usable = screenH - insets.top - insets.bottom - 48 (padV*2)
  //   TopBlock~50, BottomBlock~90, CENTER=360 → gap = (inner - 500)/2.
  //   Avatar center Y = insets.top + 24 + 50 + gap + 180.
  // Posicionando o avatar do tab com `top` absoluto = essa Y - 74 (metade
  // do bloco de arcos 148) garante alinhamento pixel-perfect na transição.
  // Fim do cartão de minutos em coordenadas da tela (mesma base dos elementos
  // absolutos): y do conteúdo abaixo do HeaderPills + fim do cabeçalho dentro dele.
  const [contentY, setContentY] = useState<number | null>(null);
  const [headerEnd, setHeaderEnd] = useState<number | null>(null);
  const headerBottom = contentY != null && headerEnd != null ? contentY + headerEnd : null;
  const [ctaY, setCtaY] = useState<number | null>(null);
  const [cardY, setCardY] = useState<number | null>(null);
  const showPoolCard = poolKnown && !poolUnlimited && poolTotal > 0;
  // Primeiro elemento abaixo da Charlotte: o cartão de minutos (se aparece) ou o botão.
  const bottomY = showPoolCard ? cardY : ctaY;
  const ctaTop = contentY != null && bottomY != null ? contentY + bottomY : null;
  const [bubbleH, setBubbleH] = useState(70);
  const innerH = screenH - insets.top - insets.bottom - 48;
  // Ajuste fino +12px sobre o calculo nominal pra bater com a posicao
  // visual real do avatar no modal (iPhone 15 Pro).
  // Topo da chamada com nome em destaque e selo de estado (~90): o centro desce ~20 em relação ao antigo (50).
  const modalAvatarCenterY = insets.top + 24 + 70 + Math.max(0, (innerH - 490) / 2) + 180 + 9;
  // Balão + Charlotte formam um bloco: o balão fica sempre colado acima do
  // avatar (rabinho apontando para ela). O avatar começa na Y da tela de
  // chamada; se o cartão de minutos descer até o balão (telas mais baixas,
  // fonte maior), o bloco inteiro desce o necessário, sem passar do botão.
  const BUBBLE_GAP = 22;          // do fim do balão ao topo da caixa do avatar
  const AVATAR_BLOCK = 74 + 56 + 26; // caixa do avatar até o fim da onda
  const nominalAvatarTop = modalAvatarCenterY - 74;
  const minAvatarTop = headerBottom == null ? -Infinity : headerBottom + 10 + bubbleH + BUBBLE_GAP;
  const maxAvatarTop = ctaTop == null ? Infinity : ctaTop - 8 - AVATAR_BLOCK;
  // Desce para caber o balão; se aí encostar no cartão de minutos (tela baixa, fonte ou zoom
  // grandes), sobe o necessário até o cabeçalho, e o balão sai (showBubble abaixo). Antes ficava
  // na posição padrão e a Charlotte cobria o cartão.
  const floorAvatarTop = headerBottom == null ? -Infinity : headerBottom + 6;
  let avatarTopOffset = Math.max(nominalAvatarTop, minAvatarTop);
  if (avatarTopOffset > maxAvatarTop) avatarTopOffset = Math.max(maxAvatarTop, floorAvatarTop);
  const bubbleTop = avatarTopOffset - BUBBLE_GAP - bubbleH;
  // Último recurso (tela muito baixa): sem espaço para o balão, só a Charlotte.
  const showBubble = headerBottom == null || bubbleTop >= headerBottom + 6;

  return (
    <View style={{ flex: 1, backgroundColor: C.stage }}>

      <HeaderPills
        streak={streak}
        totalXP={totalXP}
        rank={rank}
        statsParams={statsParams}
        trialDaysLeft={trialDaysLeft}
        onPaywallOpen={openPaywall}
        isPt={isPt}
      />

      {/* Avatar com arcos fixos posicionado em Y absoluta = avatar Y da tela
          de chamada. Garante continuidade visual: ao tocar "Conversar com
          Charlotte", a Charlotte fica no mesmo lugar, só ganha animação. */}
      {!loading && (
        <View pointerEvents="none" style={{
          position: 'absolute',
          left: 0, right: 0,
          top: avatarTopOffset,
          alignItems: 'center',
          zIndex: 5,
        }}>
          <View style={{ width: 148, height: 148, alignItems: 'center', justifyContent: 'center' }}>
            {/* Border num View pai: expo-image pode adicionar borderWidth
                por fora da box, ficando maior que o RN Image do modal.
                Wrapper de 120 com border 3 garante visual 114px de imagem
                + 3px frame em cada lado = 120 total, igual ao modal. */}
            <View style={{
              width: 120, height: 120, borderRadius: 60,
              backgroundColor: '#16131F',
              overflow: 'hidden',
            }}>
              <Image
                source={host.avatar}
                style={{ width: '100%', height: '100%' }}
                contentFit="cover"
              />
            </View>
          </View>
        </View>
      )}

      {/* Onda da marca abaixo do avatar, na mesma posição da tela de chamada:
          ondulação leve e neutra ("pronta para falar"). Na chamada ela só
          ganha cor e passa a seguir a voz. */}
      {!loading && (
        <View pointerEvents="none" style={{
          position: 'absolute', left: 0, right: 0,
          top: avatarTopOffset + 74 + 56,
          alignItems: 'center', zIndex: 5,
        }}>
          <LiveVoiceWave mode={isLimitReached ? 'idle' : 'connecting'} />
        </View>
      )}

      {/* Balão da Charlotte acima do avatar — mesmo estilo da Home (balão
          branco com o rabinho do logo apontando para ela). */}
      {!loading && !isLimitReached && showBubble && (
        <View pointerEvents="none" style={{
          position: 'absolute', left: 0, right: 0,
          top: bubbleTop,
          alignItems: 'center', zIndex: 6,
        }}>
          <View style={{ maxWidth: '78%' }} onLayout={e => setBubbleH(Math.round(e.nativeEvent.layout.height))}>
            <View style={{
              backgroundColor: C.panel, borderRadius: 18,
              paddingHorizontal: 16, paddingVertical: 12,
              shadowColor: 'rgba(22,19,31,0.10)', shadowOpacity: 1, shadowRadius: 12,
              shadowOffset: { width: 0, height: 4 }, elevation: 2,
            }}>
              <AppText display style={{ fontSize: 18, fontWeight: '800', color: C.textWhite, lineHeight: 23, textAlign: 'center' }}>
                {hostId === 'charlotte'
                  ? (isPt ? 'Bora conversar? Pode errar à vontade.' : "Let's talk! Mistakes are welcome here.")
                  : (isPt ? 'Bora rir e falar inglês?' : "Let's laugh and speak English!")}
              </AppText>
            </View>
            <Svg width={20} height={14} viewBox="0 0 20 14" style={{ position: 'absolute', left: '42%', bottom: -13 }}>
              <SvgPath d="M19 0 L0 14 L7 0 Z" fill={C.panel} />
            </Svg>
          </View>
        </View>
      )}

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size="large" color={C.textWhite} />
        </View>
      ) : (
        <View style={{ flex: 1, backgroundColor: C.stage, position: 'relative' }}
          onLayout={e => setContentY(e.nativeEvent.layout.y)}>

          <View style={{ flex: 1 }}>

            {/* ── Header da tela: título + status row ── */}
            <View
              onLayout={e => setHeaderEnd(e.nativeEvent.layout.y + e.nativeEvent.layout.height - 12)}
              style={{ paddingHorizontal: 24, paddingTop: 18, paddingBottom: 12 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <AppText display style={{ flex: 1, fontSize: 26, fontWeight: '900', color: C.textWhite, letterSpacing: -0.3 }}>
                  Live Voice
                </AppText>
                {/* Histórico + ajuda — discretos, ao lado do título */}
                <View style={{ flexDirection: 'row', gap: 4 }}>
                  <TouchableOpacity
                    onPress={() => setShowCallsDrawer(true)}
                    accessibilityLabel={isPt ? 'Ver chamadas anteriores' : 'View previous calls'}
                    hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                    style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <ClockCounterClockwise size={21} color={C.navyMid} weight="regular" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setShowHelp(true)}
                    accessibilityLabel={isPt ? 'Ajuda' : 'Help'}
                    hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                    style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Question size={21} color={C.navyMid} weight="regular" />
                  </TouchableOpacity>
                </View>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 6 }}>
                <View style={{
                  width: 8, height: 8, borderRadius: 4,
                  backgroundColor: !poolKnown ? C.textDim : isLimitReached ? C.red : C.greenDark,
                }} />
                <AppText style={{ fontSize: 13, color: C.textMuted, fontWeight: '500' }}>
                  {poolStatusLabel(isPt, isLimitReached, poolUnlimited, poolRemaining, poolKnown, isTaster, host.name)}
                </AppText>
              </View>

            </View>

            {/* Banner fixo de upsell — só pra NÃO-assinante que esgotou o mês.
                Fica visível até o pool renovar (dia 1º). Toque -> paywall. */}
            {isLimitReached && !isSubscriber && (
              <TouchableOpacity
                onPress={() => openPaywall()}
                activeOpacity={0.85}
                style={{
                  marginHorizontal: 24, marginBottom: 4,
                  backgroundColor: '#FFFFFF', borderRadius: 14, padding: 14,
                  flexDirection: 'row', alignItems: 'center', gap: 12,
                  borderWidth: 1, borderColor: 'rgba(22,19,31,0.10)',
                  shadowColor: 'rgba(22,19,31,0.12)', shadowOpacity: 1, shadowRadius: 8,
                  shadowOffset: { width: 0, height: 3 }, elevation: 3,
                }}
              >
                <View style={{
                  width: 38, height: 38, borderRadius: 11,
                  backgroundColor: 'rgba(8,128,74,0.12)',
                  alignItems: 'center', justifyContent: 'center',
                }}>
                  <Phone size={18} color={C.greenDark} weight="fill" />
                </View>
                <View style={{ flex: 1 }}>
                  <AppText style={{ fontSize: 14, fontWeight: '700', color: C.textWhite }}>
                    {isTaster
                      ? (isPt ? 'Sua degustação acabou' : 'Your free taste is over')
                      : (isPt ? 'Seu tempo acabou este mês' : 'You’re out of time this month')}
                  </AppText>
                  <AppText style={{ fontSize: 12, color: C.textDim, marginTop: 2 }}>
                    {isTaster
                      ? (isPt ? 'Comece seus 7 dias grátis: 20 min por mês' : 'Start your 7-day free trial: 20 min a month')
                      : (isPt ? 'Assine o Premium para conversar sem parar' : 'Subscribe to Premium to keep talking')}
                  </AppText>
                </View>
                <View style={{ backgroundColor: C.greenDark, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}>
                  <AppText style={{ fontSize: 13, fontWeight: '800', color: '#FFFFFF' }}>
                    {isTaster ? (isPt ? 'Testar' : 'Try it') : (isPt ? 'Assinar' : 'Subscribe')}
                  </AppText>
                </View>
              </TouchableOpacity>
            )}

            {/* Spacer ocupa toda a area entre titulo e CTA — avatar fica em
                absolute apontado pra Y exata da tela de chamada (continuidade
                visual na transicao). */}
            <View style={{ flex: 1 }} />

            {/* Consumo do mês (veio do Perfil): usados do total, renovação e bônus.
                Fica logo acima do botão, longe do balão da Charlotte. */}
            {showPoolCard && (
              <TouchableOpacity
                onLayout={e => setCardY(e.nativeEvent.layout.y)}
                onPress={isTaster ? () => openPaywall() : () => { setLimitExhausted(isLimitReached); setShowLimitSheet(true); }}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={isPt ? 'Ver pacotes de minutos' : 'See minute packs'}
                style={{ marginHorizontal: 24, marginBottom: 12, backgroundColor: '#FFFFFF', borderRadius: 16, padding: 14, borderWidth: 1, borderColor: 'rgba(22,19,31,0.08)' }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
                  <AppText style={{ flex: 1, fontSize: 13, fontWeight: '700', color: C.textWhite }}>
                    {usingExtras
                      ? (isPt ? 'Usando seus minutos extras' : 'Using your extra minutes')
                      : isTaster
                      ? (isPt ? 'Degustação grátis' : 'Free taste')
                      : (isPt ? 'Seu tempo este mês' : 'Your time this month')}
                  </AppText>
                  <AppText style={{ fontSize: 12, fontWeight: '700', color: usingExtras ? C.greenDark : C.textMuted }}>
                    {usingExtras
                      ? (isPt ? `${extraMin} min restantes` : `${extraMin} min left`)
                      : `${Math.min(Math.ceil(poolUsed / 60), Math.floor(poolTotal / 60))} / ${Math.floor(poolTotal / 60)} min`}
                  </AppText>
                </View>
                <QueizyWave progress={Math.min(1, poolUsed / poolTotal)} height={12} strokeWidth={3.5} doneColor="#2BD97C" />
                <AppText style={{ fontSize: 11.5, color: C.textDim, marginTop: 8 }}>
                  {isTaster
                    ? (isPt ? 'Uma vez só. No teste de 7 dias, são 20 min por mês.' : 'One time only. The 7-day trial gives you 20 min a month.')
                    : (isPt
                    ? `Renova em 1/${String(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).getMonth() + 1).padStart(2, '0')}`
                    : `Resets ${new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).toLocaleDateString('en', { month: 'short', day: 'numeric' })}`)}
                </AppText>
                {extraMin > 0 && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: 'rgba(22,19,31,0.08)' }}>
                    <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.greenDark }} />
                    <AppText style={{ flex: 1, fontSize: 12.5, fontWeight: '700', color: C.textWhite }}>
                      {isPt ? 'Minutos extras' : 'Extra minutes'}
                    </AppText>
                    <AppText style={{ fontSize: 12, fontWeight: '700', color: C.greenDark }}>
                      {isPt ? `+${extraMin} min · não vencem` : `+${extraMin} min · never expire`}
                    </AppText>
                  </View>
                )}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 8 }}>
                  <AppText style={{ fontSize: 12, fontWeight: '700', color: C.greenDark }}>
                    {isTaster ? (isPt ? 'Ver os planos' : 'See plans') : isSubscriber ? (isPt ? 'Comprar mais minutos' : 'Buy more minutes') : (isPt ? 'Quero mais minutos' : 'Get more minutes')}
                  </AppText>
                  <CaretRight size={12} color={C.greenDark} weight="bold" />
                </View>
              </TouchableOpacity>
            )}

            {/* Imitações de quem atende (ex.: Igorfina): ligar para ele ou para uma imitação, a ligação inteira com ela. */}
            {!!visibleImpressions(hostBase).length && !isLimitReached && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, marginBottom: 12 }}
                contentContainerStyle={{ gap: 8, paddingHorizontal: 24, flexGrow: 1, justifyContent: 'center' }}>
                {[{ id: null as ImpressionId | null, label: hostBase.name }, ...visibleImpressions(hostBase).map(i => ({ id: i.id as ImpressionId | null, label: isPt ? i.labelPt : i.labelEn }))].map(opt => {
                  const on = (callImpression ?? null) === opt.id;
                  return (
                    <TouchableOpacity key={opt.id ?? 'self'} onPress={() => setCallImpression(opt.id)} activeOpacity={0.8}
                      accessibilityRole="button" accessibilityState={{ selected: on }}
                      style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: on ? C.textWhite : C.panel,
                        borderWidth: 1, borderColor: on ? C.textWhite : 'rgba(22,19,31,0.10)' }}>
                      <AppText style={{ fontSize: 13, fontWeight: '700', color: on ? C.greenAccent : C.textWhite }}>{opt.label}</AppText>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}

            {/* ── CTA primário: conversar / comprar / assinar / carregando ── */}
            <TouchableOpacity
              onPress={onCtaPress}
              onLayout={e => setCtaY(e.nativeEvent.layout.y)}
              disabled={!poolKnown}
              activeOpacity={0.85}
              style={{
                marginHorizontal: 24,
                marginBottom: 24,
                backgroundColor: !poolKnown ? C.navyGhost : C.greenAccent,
                borderRadius: 16, paddingVertical: 18,
                flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
                shadowColor: !poolKnown ? 'transparent' : 'rgba(22,19,31,0.25)',
                shadowOffset: { width: 0, height: 6 },
                shadowOpacity: 0.35, shadowRadius: 14,
                elevation: 8,
                opacity: !poolKnown ? 0.6 : 1,
              }}
            >
              {!poolKnown ? (
                <ActivityIndicator size="small" color={C.textDim} />
              ) : isLimitReached ? (
                isSubscriber
                  ? <Plus size={20} color={C.textWhite} weight="bold" />
                  : <Crown size={20} color={C.textWhite} weight="fill" />
              ) : (
                <Phone size={20} color={C.textWhite} weight="fill" />
              )}
              <AppText style={{ fontSize: 15, fontWeight: '800', color: !poolKnown ? C.textDim : C.textWhite, letterSpacing: 0.3 }}>
                {ctaLabel}
              </AppText>
            </TouchableOpacity>

          </View>

          {/* Spacer Android pra dar respiro acima da tab bar */}
          {Platform.OS === 'android' && <View style={{ height: 16 }} />}

          {/* Drawer in-screen (absolute dentro do content area, não cobre header/tab) */}
          <CallsDrawer
            calls={recentCalls}
            isOpen={showCallsDrawer}
            isPt={isPt}
            drawerWidth={drawerW}
            onClose={() => setShowCallsDrawer(false)}
            onSelectCall={(call) => {
              setShowCallsDrawer(false);
              setSelectedCall(call);
              transcriptFromList.current = true;
              setTimeout(() => setShowTranscript(true), 240);
            }}
            onDeleteCall={handleDeleteCall}
          />

        </View>
      )}

      {showFamilyCall && (
        <FamilyCallModal
          character={hostId}
          impression={hostImp?.id ?? null}
          onLimitReached={() => { justHitLimitRef.current = true; }}
          onCallSummary={onCallSummary}
          onClose={() => {
            setShowFamilyCall(false);
            // "Ligar" da Família valia só para essa ligação: volta para quem atende normalmente.
            if (callOverride) { setCallOverride(null); setCallImpression(null); }
            soundEngine.setMuted(false);
            voiceSFX.setMuted(false);
            loadData();
            setTimeout(() => { loadData(); }, 2000);
            // Minutos acabaram nesta ligação: mesma oferta da ligação com a Charlotte (assinar ou comprar minutos).
            const hit = justHitLimitRef.current;
            justHitLimitRef.current = false;
            if (showTasteSummaryAfterCall(hit)) return;
            if (hit) setTimeout(() => { setLimitExhausted(true); setShowLimitSheet(true); }, 400);
          }}
        />
      )}

      {showLiveVoice && (
        <LiveVoiceModal
          isOpen={showLiveVoice}
          userLevel={level}
          userName={(profile?.name ?? 'Student').trim().split(/\s+/)[0]}
          onLimitReached={() => { justHitLimitRef.current = true; }}
          onCallSummary={onCallSummary}
          onClose={() => {
            setShowLiveVoice(false);
            soundEngine.setMuted(false);
            voiceSFX.setMuted(false);
            loadData();
            // O consumo da chamada é gravado em paralelo ao fechar: relê depois para o cartão
            // "Seu tempo" (e a degustação) não ficar com o valor de antes da ligação.
            setTimeout(() => { loadData(); }, 2000);
            // Se o tempo acabou nesta chamada, mostra o popup de upsell logo
            // depois que o modal fecha (delay pro fade do modal terminar).
            const hit = justHitLimitRef.current;
            justHitLimitRef.current = false;
            if (showTasteSummaryAfterCall(hit)) return;
            if (hit) setTimeout(() => { setLimitExhausted(true); setShowLimitSheet(true); }, 400);
          }}
        />
      )}

      <TasteCallSummarySheet
        visible={!!tasteSummary}
        isPt={isPt}
        hostName={host.name}
        secs={tasteSummary?.secs ?? 0}
        userTurns={tasteSummary?.userTurns ?? 0}
        exhausted={!!tasteSummary?.exhausted}
        onContinue={() => { track('taste_call_summary_continue', {}); setTasteSummary(null); setTimeout(() => openPaywall(), 300); }}
        onClose={() => setTasteSummary(null)}
      />

      <LiveVoiceLimitSheet
        visible={showLimitSheet}
        isPt={isPt}
        isSubscriber={isSubscriber}
        poolMin={Math.floor(poolTotal / 60)}
        exhausted={limitExhausted}
        remainingMin={Math.floor(poolRemaining / 60)}
        onSubscribe={() => { setShowLimitSheet(false); openPaywall(); }}
        onPurchased={(mins) => {
          setShowLimitSheet(false);
          setTimeout(() => appAlert(
            isPt ? `+${mins} minutos adicionados` : `+${mins} minutes added`,
            isPt ? 'Eles não vencem no fim do mês. Bora conversar?' : 'They don’t expire at month’s end. Ready to talk?',
          ), 350);
          // O grant dos minutos chega via webhook do RevenueCat (async) —
          // atualiza o pool algumas vezes até o saldo bônus refletir.
          loadData();
          setTimeout(loadData, 2500);
          setTimeout(loadData, 6000);
        }}
        onClose={() => setShowLimitSheet(false)}
      />

      <TranscriptModal
        call={selectedCall}
        isOpen={showTranscript}
        isPt={isPt}
        onClose={() => {
          setShowTranscript(false);
          if (transcriptFromList.current) {
            transcriptFromList.current = false;
            setTimeout(() => setShowCallsDrawer(true), 240);
          }
        }}
      />

      {/* ── Help modal (bottom sheet) — fica acima do tab bar pra navbar continuar visível ── */}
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
              <AppText style={{ fontSize: 17, fontWeight: '800', color: C.textWhite, flex: 1 }}>
                {isPt ? 'Como usar o Live Voice' : 'How Live Voice works'}
              </AppText>
              <TouchableOpacity onPress={() => setShowHelp(false)}>
                <X size={20} color={C.textMuted} weight="bold" />
              </TouchableOpacity>
            </View>

            <View style={{ gap: 14 }}>
              <LVHelpRow
                title={isPt ? 'Conversa em tempo real' : 'Real-time conversation'}
                desc={isPt
                  ? 'Toque em "Conversar com a Charlotte" para falar com ela por voz. Ela ouve e responde como numa conversa natural.'
                  : 'Tap "Talk with Charlotte" to chat with her using your voice. She listens and replies naturally.'}
              />
              <LVHelpRow
                title={isPt ? 'Seus minutos' : 'Your minutes'}
                desc={isPt
                  ? `O cartão "Seu tempo este mês" mostra quanto você já usou e quando renova. Precisa de mais? Toque em "${isSubscriber ? 'Comprar mais minutos' : 'Quero mais minutos'}", logo abaixo dele; os minutos extras não vencem no fim do mês.`
                  : `The "Your time this month" card shows how much you have used and when it renews. Need more? Tap "${isSubscriber ? 'Buy more minutes' : 'Get more minutes'}", right below it; extra minutes don't expire at the end of the month.`}
              />
              {!isPt && (
                <LVHelpRow
                  title="Captions and translation"
                  desc="Captions appear in English as Charlotte speaks. Tap any caption to see the translation."
                />
              )}
              <LVHelpRow
                title={isPt ? 'Histórico de chamadas' : 'Call history'}
                desc={isPt
                  ? 'Cada chamada vira um resumo curto em "Conversas anteriores" (ícone de relógio, no topo). Toque numa chamada para ver a conversa completa.'
                  : 'Each call becomes a short summary in "Previous conversations" (clock icon, at the top). Tap a call to see the full conversation.'}
              />
            </View>
          </Pressable>
        </View>
      </Modal>

    </View>
  );
}

function LVHelpRow({ title, desc }: { title: string; desc: string }) {
  return (
    <View>
      <AppText style={{ fontSize: 14, fontWeight: '800', color: '#16131F', marginBottom: 2 }}>
        {title}
      </AppText>
      <AppText style={{ fontSize: 13, color: '#3A3546', lineHeight: 19 }}>
        {desc}
      </AppText>
    </View>
  );
}
