// StreakWidgetHint — momento do widget no fluxo (2.0.4, regra feature_discovery_in_flow): depois que a
// tela da sequência do dia fecha, uma vez só, convida a pôr o widget da sequência na tela inicial.
// Android: o botão abre o pedido do próprio celular (requestPinWidget); se o celular não suportar,
// mostra o passo a passo. iPhone: o sistema não deixa o app adicionar sozinho, então mostra o passo a passo.
import React, { useState } from 'react';
import { View, Modal, TouchableOpacity, Platform } from 'react-native';
import { Check, X } from 'phosphor-react-native';
import { AppText } from '@/components/ui/Text';
import { Flame } from '@/components/streak/StreakCelebration';
import { systemIsPt } from '@/lib/systemLang';
import { requestPinStreakWidget } from '@/lib/streakWidget';
import { track } from '@/lib/analytics';

const INK = '#16131F';
const VOLT = '#DCFF4A';
const PAPER = '#FAF7F0';

function steps(isPt: boolean): string {
  if (Platform.OS === 'ios') {
    return isPt
      ? 'Toque e segure um espaço vazio da tela inicial, toque em Editar (ou no +), depois em Adicionar widget, e procure Queizy.'
      : 'Touch and hold an empty spot on your Home Screen, tap Edit (or +), then Add Widget, and search for Queizy.';
  }
  return isPt
    ? 'Toque e segure um espaço vazio da tela inicial, toque em Widgets e procure Queizy.'
    : 'Touch and hold an empty spot on your home screen, tap Widgets and look for Queizy.';
}

export function StreakWidgetHint({ streak, onClose }: { streak: number; onClose: () => void }) {
  const isPt = systemIsPt;
  const [showSteps, setShowSteps] = useState(Platform.OS === 'ios');

  const add = async () => {
    track('streak_widget_hint_add', { platform: Platform.OS });
    const ok = await requestPinStreakWidget();
    if (ok) onClose();
    else setShowSteps(true);
  };

  const dismiss = () => {
    track('streak_widget_hint_dismiss', { platform: Platform.OS });
    onClose();
  };

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={dismiss}>
      <View style={{ flex: 1, backgroundColor: 'rgba(22,19,31,0.6)', justifyContent: 'center', padding: 24 }}>
        <View style={{ backgroundColor: PAPER, borderRadius: 28, padding: 24, alignItems: 'center' }}>
          <TouchableOpacity onPress={dismiss} hitSlop={12} style={{ position: 'absolute', top: 14, right: 14 }} accessibilityLabel={isPt ? 'Fechar' : 'Close'}>
            <X size={20} color="rgba(22,19,31,0.5)" weight="bold" />
          </TouchableOpacity>

          {/* Miniatura do widget, igual ao da tela inicial */}
          <View style={{ width: 148, height: 148, borderRadius: 30, backgroundColor: INK, padding: 14, justifyContent: 'space-between', marginTop: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Flame size={34} />
              <View style={{ marginLeft: 8 }}>
                <AppText display style={{ fontSize: 32, fontWeight: '800', color: PAPER, lineHeight: 36 }}>{streak}</AppText>
                <AppText style={{ fontSize: 12, color: '#B8B4C2' }}>{isPt ? (streak === 1 ? 'dia' : 'dias') : (streak === 1 ? 'day' : 'days')}</AppText>
              </View>
            </View>
            <View style={{ backgroundColor: VOLT, borderRadius: 14, paddingVertical: 7, flexDirection: 'row', justifyContent: 'center', alignItems: 'center' }}>
              <Check size={11} color={INK} weight="bold" />
              <AppText style={{ fontSize: 12, fontWeight: '700', color: INK, marginLeft: 4 }}>{isPt ? 'Lição de hoje feita' : "Today's lesson done"}</AppText>
            </View>
          </View>

          <AppText display style={{ fontSize: 22, fontWeight: '800', color: INK, textAlign: 'center', marginTop: 20 }}>
            {isPt ? 'Sua sequência na tela inicial' : 'Your streak on your home screen'}
          </AppText>
          <AppText style={{ fontSize: 15, color: 'rgba(22,19,31,0.72)', textAlign: 'center', marginTop: 8, lineHeight: 21 }}>
            {isPt
              ? 'Com o widget da Queizy, você vê todo dia se a lição já foi feita, sem abrir o app.'
              : 'With the Queizy widget, you can see every day whether you did your lesson, without opening the app.'}
          </AppText>

          {showSteps && (
            <View style={{ backgroundColor: 'rgba(22,19,31,0.06)', borderRadius: 16, padding: 14, marginTop: 16, alignSelf: 'stretch' }}>
              <AppText style={{ fontSize: 14, color: INK, lineHeight: 20 }}>{steps(isPt)}</AppText>
            </View>
          )}

          {Platform.OS === 'android' && !showSteps ? (
            <TouchableOpacity onPress={add} style={{ backgroundColor: INK, borderRadius: 999, paddingVertical: 15, alignSelf: 'stretch', marginTop: 20 }}>
              <AppText style={{ fontSize: 16, fontWeight: '800', color: VOLT, textAlign: 'center' }}>{isPt ? 'Adicionar widget' : 'Add widget'}</AppText>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={dismiss} style={{ backgroundColor: INK, borderRadius: 999, paddingVertical: 15, alignSelf: 'stretch', marginTop: 20 }}>
              <AppText style={{ fontSize: 16, fontWeight: '800', color: VOLT, textAlign: 'center' }}>{isPt ? 'Entendi' : 'Got it'}</AppText>
            </TouchableOpacity>
          )}
          {Platform.OS === 'android' && !showSteps && (
            <TouchableOpacity onPress={dismiss} style={{ paddingVertical: 12, marginTop: 4 }}>
              <AppText style={{ fontSize: 15, fontWeight: '700', color: 'rgba(22,19,31,0.6)' }}>{isPt ? 'Agora não' : 'Not now'}</AppText>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Modal>
  );
}
