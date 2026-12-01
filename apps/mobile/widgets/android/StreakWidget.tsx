// widgets/android/StreakWidget.tsx — desenho do widget da sequência no Android (react-native-android-widget).
// Só lê o retrato gravado pelo app (lib/streakWidget.ts); a mesma regra e os mesmos textos do widget do iPhone.
import React from 'react';
import { FlexWidget, SvgWidget, TextWidget } from 'react-native-android-widget';
import { dayView, readAndroidSnapshot, widgetTexts } from '@/lib/streakWidget';

const TINTA = '#16131F';
const VOLT = '#DCFF4A';
const PAPEL = '#FAF7F0';

// Mesma chama da tela da sequência (components/streak/StreakCelebration.tsx).
const FLAME = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120"><defs>
<linearGradient id="fo" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFB547"/><stop offset="1" stop-color="#FF5A36"/></linearGradient>
<linearGradient id="fi" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF3A6"/><stop offset="1" stop-color="#FFC23D"/></linearGradient></defs>
<path d="M50 4 C58 26 84 42 84 74 C84 99 67 116 50 116 C33 116 16 99 16 74 C16 55 28 45 35 30 C39 44 45 50 50 53 C48 36 43 22 50 4 Z" fill="url(#fo)"/>
<path d="M50 58 C57 71 68 78 68 93 C68 105 60 113 50 113 C40 113 32 105 32 93 C32 83 40 77 43 68 C45 74 48 77 50 79 C50 72 47 66 50 58 Z" fill="url(#fi)"/></svg>`;

const FLAME_OFF = FLAME.replace('#FFB547', '#6E6A78').replace('#FF5A36', '#4A4654').replace('#FFF3A6', '#8C8896').replace('#FFC23D', '#6E6A78');

export function StreakWidgetView() {
  const view = dayView(readAndroidSnapshot());
  const t = widgetTexts(view);
  const lit = view.doneToday;
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{
        height: 'match_parent', width: 'match_parent', backgroundColor: TINTA, borderRadius: 24,
        padding: 16, flexDirection: 'column', justifyContent: 'space-between',
      }}
    >
      <FlexWidget style={{ flexDirection: 'row', alignItems: 'center' }}>
        <SvgWidget svg={lit ? FLAME : FLAME_OFF} style={{ width: 58, height: 70 }} />
        {t.number !== '' && (
          <FlexWidget style={{ flexDirection: 'column', marginLeft: 12 }}>
            <TextWidget text={t.number} style={{ fontSize: 62, fontWeight: '800', color: PAPEL }} />
            <TextWidget text={t.unit} style={{ fontSize: 17, color: '#B8B4C2' }} />
          </FlexWidget>
        )}
      </FlexWidget>
      <FlexWidget
        style={{
          width: 'match_parent', borderRadius: 16, paddingVertical: 10, paddingHorizontal: 8,
          backgroundColor: lit ? VOLT : '#2A2633', alignItems: 'center',
        }}
      >
        <TextWidget
          text={(lit ? '✓ ' : '') + t.status}
          maxLines={2}
          style={{ fontSize: 15, fontWeight: '700', color: lit ? TINTA : VOLT, textAlign: 'center' }}
        />
      </FlexWidget>
    </FlexWidget>
  );
}

export function renderStreakWidget() {
  return <StreakWidgetView />;
}
