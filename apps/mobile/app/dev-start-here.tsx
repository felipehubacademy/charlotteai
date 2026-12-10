// app/dev-start-here.tsx — PRÉVIA SÓ DE DESENVOLVIMENTO do cartão "Comece aqui" (não vai para produção:
// fora do __DEV__ volta para o início). Mostra o cartão real com o 1º tópico em cada etapa, sem login.
// Remover antes do merge.
import React, { useState } from 'react';
import { View, ScrollView, TouchableOpacity } from 'react-native';
import { Redirect } from 'expo-router';
import { HeaderPills } from '@/components/ui/HeaderPills';
import { StartHereCard } from '@/components/trail/StartHereCard';
import type { FirstTopic } from '@/components/trail/TrailContent';
import { AppText } from '@/components/ui/Text';

const ACTS: { type: FirstTopic['steps'][number]['type']; label: string }[] = [
  { type: 'grammar', label: 'Gramática' },
  { type: 'speaking', label: 'Listening & Speaking' },
  { type: 'roleplay', label: 'Role-play' },
  { type: 'chat', label: 'Guided Chat' },
];

export default function DevStartHere() {
  const [done, setDone] = useState(0);
  const [nonce, setNonce] = useState(0);
  if (!__DEV__) return <Redirect href="/" />;
  const topic: FirstTopic = {
    title: 'Oi! Tudo bem?',
    steps: ACTS.map((a, i) => ({ key: a.type, type: a.type, label: a.label, state: i < done ? 'done' : i === done ? 'next' : 'locked' })),
    done: done >= 4,
    start: () => setDone(d => Math.min(4, d + 1)),
  };
  return (
    <View style={{ flex: 1, backgroundColor: '#FAF7F0' }}>
      <HeaderPills streak={done ? 1 : 0} totalXP={done * 20} rank={null} statsParams={{}} isPt />
      <ScrollView contentContainerStyle={{ paddingTop: 24, paddingBottom: 40 }}>
        <StartHereCard key={`${done}_${nonce}`} topic={topic} onDismiss={() => setNonce(n => n + 1)} />
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8 }}>
          {[0, 1, 2, 3].map(n => (
            <TouchableOpacity key={n} onPress={() => setDone(n)} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, backgroundColor: done === n ? '#16131F' : '#EFEBE4' }}>
              <AppText style={{ fontSize: 12, fontWeight: '700', color: done === n ? '#DCFF4A' : '#4D4858' }}>{n} feitas</AppText>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
