// Meta de hoje no início da trilha: em atividades, com um segmento por atividade. Fica no cartão do nível.
import React from 'react';
import { View } from 'react-native';
import { Check } from 'phosphor-react-native';
import { AppText } from '@/components/ui/Text';
import type { DayProgress } from '@/lib/dayProgress';

const NAVY = '#16131F';
const VOLT = '#DCFF4A';
const MUTED = '#5E5868';

export function DayGoalRow({ p, isPt }: { p: DayProgress; isPt: boolean }) {
  const done = Math.min(p.activities, p.goal);
  const hit = p.activities >= p.goal;
  const word = (n: number) => (isPt ? (n === 1 ? 'atividade' : 'atividades') : (n === 1 ? 'activity' : 'activities'));
  return (
    <View style={{ paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: 1, borderTopColor: 'rgba(22,19,31,0.08)', flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ flex: 1 }}>
        <AppText style={{ fontSize: 13, fontWeight: '800', color: NAVY }}>
          {hit ? (isPt ? 'Meta de hoje cumprida' : "Today's goal done")
               : (isPt ? `Meta de hoje: ${p.goal} ${word(p.goal)}` : `Today's goal: ${p.goal} ${word(p.goal)}`)}
        </AppText>
        <AppText style={{ fontSize: 12, color: MUTED, marginTop: 2 }}>
          {hit ? (isPt ? 'Se quiser, dá para seguir. Amanhã tem mais.' : 'You can keep going. More tomorrow.')
               : (isPt ? `${done} de ${p.goal} feitas` : `${done} of ${p.goal} done`)}
        </AppText>
      </View>
      <View style={{ flexDirection: 'row', gap: 5 }}>
        {Array.from({ length: p.goal }, (_, i) => (
          <View key={i} style={{ width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center',
            backgroundColor: i < done ? VOLT : 'transparent', borderWidth: i < done ? 0 : 1.5, borderColor: 'rgba(22,19,31,0.18)' }}>
            {i < done && <Check size={12} color={NAVY} weight="bold" />}
          </View>
        ))}
      </View>
    </View>
  );
}
