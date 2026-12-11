// Fim da etapa "Primeiros passos" (PN01 a PN05): a Charlotte comemora uma vez, diz o que o aluno já
// consegue fazer e oferece os dois caminhos: começar o Novice ou fazer o reforço (PN06 a PN10).
// A Charlotte fica parada (primeiro quadro da comemoração), sem animação em loop.

import React from 'react';
import { Modal, View, TouchableOpacity } from 'react-native';
import { Image } from 'expo-image';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { AppText } from '@/components/ui/Text';
import { MarkerText } from '@/components/ui/MarkerText';

const NAVY = '#16131F';
const VOLT = '#DCFF4A';
const MUTED = '#8A8494';

interface Props {
  visible:     boolean;
  isPt:        boolean;
  onNovice:    () => void;
  onReinforce: (() => void) | null;
  onClose:     () => void;
}

export function StageDoneModal({ visible, isPt, onNovice, onReinforce, onClose }: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: 'rgba(22,19,31,0.55)', justifyContent: 'center', padding: 24 }}>
        <Animated.View entering={ZoomIn.duration(320)}
          style={{ backgroundColor: '#FFFFFF', borderRadius: 28, paddingHorizontal: 22, paddingTop: 22, paddingBottom: 20, alignItems: 'center' }}>
          <Image
            source={require('@/assets/charlotte-cheer-full.webp')}
            autoplay={false}
            style={{ height: 190, aspectRatio: 420 / 868 }}
            contentFit="contain"
          />
          <Animated.View entering={FadeIn.delay(200)} style={{ alignItems: 'center', marginTop: 10 }}>
            <AppText style={{ fontSize: 12, fontWeight: '800', color: '#D12A64', letterSpacing: 1.2, textTransform: 'uppercase' }}>
              {isPt ? 'Etapa concluída' : 'Stage complete'}
            </AppText>
            <MarkerText display style={{ fontSize: 26, fontWeight: "800", color: NAVY }}>
              {isPt ? 'Primeiros passos' : 'First steps'}
            </MarkerText>
            <AppText style={{ fontSize: 15, lineHeight: 22, color: NAVY, textAlign: 'center', marginTop: 12 }}>
              {isPt
                ? 'Agora você consegue cumprimentar, agradecer, dizer seu nome e pedir ajuda quando não entende. O Novice está aberto.'
                : 'Now you can greet, say thank you, say your name and ask for help when you don’t understand. Novice is open.'}
            </AppText>
          </Animated.View>
          <TouchableOpacity onPress={onNovice} activeOpacity={0.85}
            style={{ alignSelf: 'stretch', marginTop: 20, paddingVertical: 15, borderRadius: 16, backgroundColor: VOLT, borderWidth: 2, borderColor: NAVY, alignItems: 'center' }}>
            <AppText style={{ fontSize: 16, fontWeight: '800', color: NAVY }}>
              {isPt ? 'Começar o Novice' : 'Start Novice'}
            </AppText>
          </TouchableOpacity>
          {onReinforce && (
            <TouchableOpacity onPress={onReinforce} activeOpacity={0.7} style={{ marginTop: 14, paddingVertical: 4 }}>
              <AppText style={{ fontSize: 14, fontWeight: '700', color: NAVY }}>
                {isPt ? 'Antes, fazer o reforço (PN06 a PN10)' : 'First, do the extra practice (PN06 to PN10)'}
              </AppText>
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={onClose} activeOpacity={0.7} style={{ marginTop: 8, paddingVertical: 4 }}>
            <AppText style={{ fontSize: 13, color: MUTED }}>{isPt ? 'Agora não' : 'Not now'}</AppText>
          </TouchableOpacity>
        </Animated.View>
      </View>
    </Modal>
  );
}
