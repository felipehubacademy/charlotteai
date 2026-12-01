// "Já sei isso" (Primeiros passos): mini-teste de 5 perguntas com áudio sobre o PN01 a PN05.
// Acertou 4 ou mais: o Novice abre na hora (start_from_zero = false) e o aluno volta para a tela inicial.
// Aparece no cartão dos Primeiros passos para quem começa do zero e ainda não terminou o PN05.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { ArrowLeft, SpeakerHigh, CheckCircle } from 'phosphor-react-native';
import * as Haptics from '@/lib/hapticsGated';
import { AppText } from '@/components/ui/Text';
import { QueizyWave } from '@/components/ui/QueizyWave';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { systemIsPt } from '@/lib/systemLang';
import { track } from '@/lib/analytics';
import { goBack } from '@/lib/goBack';
import { levelCheckAudio, JA_SEI_QUESTIONS, JA_SEI_PASS } from '@/lib/levelCheck';

const isPt = systemIsPt;
const INK = '#16131F';
const VOLT = '#DCFF4A';
const CREAM = '#FAF7F0';
const MUTED = '#5E5868';

export default function JaSeiScreen() {
  const insets = useSafeAreaInsets();
  const { profile, refreshProfile } = useAuth();
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState<null | { correct: number; passed: boolean }>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const score = useRef(0);
  // Gera os áudios uma vez só (não a cada renderização).
  const audios = useRef<Promise<string | null>[] | null>(null);
  if (!audios.current) audios.current = JA_SEI_QUESTIONS.map(q => levelCheckAudio(q.audio));
  const options = useRef(JA_SEI_QUESTIONS.map(q => [...q.options].sort(() => Math.random() - 0.5))).current;
  const player = useRef<AudioPlayer | null>(null);
  const q = JA_SEI_QUESTIONS[i];

  useEffect(() => { track('ja_sei_started', {}); }, []);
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
    await setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
    if (seq !== playSeq.current) return;
    try { player.current?.remove(); const p = createAudioPlayer({ uri }); player.current = p; p.play(); } catch {}
  }, [i]);
  useEffect(() => { if (!done) { setPicked(null); play(); } }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { try { player.current?.remove(); } catch {} }, []);

  const next = () => {
    if (!picked) return;
    if (picked === q.answer) score.current += 1;
    if (i + 1 < JA_SEI_QUESTIONS.length) { setI(i + 1); return; }
    const correct = score.current;
    const passed = correct >= JA_SEI_PASS;
    track('ja_sei_done', { correct, passed });
    setDone({ correct, passed });
  };

  const finish = async () => {
    if (!done) return;
    if (done.passed && profile?.id) {
      setSaving(true);
      setSaveFailed(false);
      let ok = false;
      try {
        const { error } = await supabase.from('charlotte_users').update({ start_from_zero: false }).eq('id', profile.id);
        ok = !error;
        if (ok) await refreshProfile();
      } catch { ok = false; }
      setSaving(false);
      // Falhou (sem internet, sessão expirada): fica na tela com a aprovação e deixa tentar de novo.
      if (!ok) { setSaveFailed(true); return; }
    }
    router.replace('/(app)/(tabs)' as any);
  };

  if (done) {
    return (
      <View style={{ flex: 1, backgroundColor: INK, paddingTop: insets.top, paddingBottom: insets.bottom, justifyContent: 'center', paddingHorizontal: 28, gap: 16 }}>
        <CheckCircle size={64} color={VOLT} weight="fill" style={{ alignSelf: 'center' }} />
        <AppText display style={{ fontSize: 28, lineHeight: 33, fontWeight: '800', color: '#FFFFFF', textAlign: 'center' }}>
          {done.passed
            ? (isPt ? 'Você já sabe o básico!' : 'You already know the basics!')
            : (isPt ? 'Quase lá!' : 'Almost there!')}
        </AppText>
        <AppText style={{ fontSize: 16, lineHeight: 23, color: 'rgba(255,255,255,0.8)', textAlign: 'center' }}>
          {done.passed
            ? (isPt ? `Você acertou ${done.correct} de ${JA_SEI_QUESTIONS.length}. O Novice já está aberto para você.`
                    : `You got ${done.correct} of ${JA_SEI_QUESTIONS.length} right. Novice is now open for you.`)
            : (isPt ? `Você acertou ${done.correct} de ${JA_SEI_QUESTIONS.length}. Seguir os Primeiros passos vai deixar o Novice mais fácil.`
                    : `You got ${done.correct} of ${JA_SEI_QUESTIONS.length} right. First Steps will make Novice easier.`)}
        </AppText>
        {saveFailed && (
          <AppText style={{ fontSize: 14, lineHeight: 20, color: '#FFB4A8', textAlign: 'center' }}>
            {isPt ? 'Não foi possível salvar agora. Confira a internet e tente de novo.' : "Couldn't save right now. Check your connection and try again."}
          </AppText>
        )}
        <TouchableOpacity onPress={finish} disabled={saving} activeOpacity={0.85}
          style={{ marginTop: 12, height: 58, borderRadius: 29, backgroundColor: VOLT, alignItems: 'center', justifyContent: 'center' }}>
          {saving ? <ActivityIndicator color={INK} /> : (
            <AppText display style={{ fontSize: 18, fontWeight: '800', color: INK }}>
              {done.passed ? (saveFailed ? (isPt ? 'Tentar de novo' : 'Try again') : (isPt ? 'Ir para o Novice' : 'Go to Novice')) : (isPt ? 'Voltar aos Primeiros passos' : 'Back to First Steps')}
            </AppText>
          )}
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: CREAM, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingTop: 8 }}>
        <TouchableOpacity onPress={() => goBack()} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} accessibilityLabel={isPt ? 'Voltar' : 'Back'}>
          <ArrowLeft size={22} color={INK} weight="bold" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <QueizyWave progress={(i + 1) / JA_SEI_QUESTIONS.length} height={14} strokeWidth={4} />
        </View>
      </View>
      <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 24, gap: 18 }}>
        <AppText style={{ fontSize: 13, fontWeight: '700', letterSpacing: 1.2, color: MUTED, textAlign: 'center' }}>
          {isPt ? `JÁ SEI ISSO · ${i + 1} DE ${JA_SEI_QUESTIONS.length}` : `I KNOW THIS · ${i + 1} OF ${JA_SEI_QUESTIONS.length}`}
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
        </View>
      </View>
      <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 24 }}>
        <TouchableOpacity onPress={next} disabled={!picked} activeOpacity={0.85}
          style={{ height: 58, borderRadius: 29, backgroundColor: picked ? INK : 'rgba(22,19,31,0.08)', alignItems: 'center', justifyContent: 'center' }}>
          <AppText display style={{ fontSize: 18, fontWeight: '800', color: picked ? VOLT : MUTED }}>{isPt ? 'Continuar' : 'Continue'}</AppText>
        </TouchableOpacity>
      </View>
    </View>
  );
}
