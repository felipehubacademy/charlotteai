// widgets/android/StreakWidget.tsx — widget da sequência no Android (react-native-android-widget).
// Desenho escolhido pelo Felipe em 01/12/2026: opção B (fundo Volt quando a lição do dia foi feita,
// tinta quando falta) com as bolinhas da semana da opção A. Mesmo desenho do widget do iPhone
// (targets/streak-widget). O layout se adapta ao tamanho real: quadrado (2x2) ou largo (4x2).
// Só lê o retrato gravado pelo app (lib/streakWidget.ts).
import React from 'react';
import { FlexWidget, SvgWidget, TextWidget } from 'react-native-android-widget';
import type { WidgetInfo } from 'react-native-android-widget';
import { dayView, nextLine, readAndroidSnapshot, weekLetters, widgetTexts, type WidgetDay } from '@/lib/streakWidget';

type Hex = `#${string}`;
const INK: Hex = '#16131F';
const VOLT: Hex = '#DCFF4A';
const PAPER: Hex = '#FAF7F0';

// Mesma chama da tela da sequência (components/streak/StreakCelebration.tsx), arte própria em vetor.
function flameSvg(lit: boolean): string {
  const [o1, o2, i1, i2] = lit ? ['#FFB547', '#FF5A36', '#FFF3A6', '#FFC23D'] : ['#6E6A78', '#4A4654', '#8C8896', '#6E6A78'];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120"><defs>
<linearGradient id="o" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${o1}"/><stop offset="1" stop-color="${o2}"/></linearGradient>
<linearGradient id="i" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${i1}"/><stop offset="1" stop-color="${i2}"/></linearGradient></defs>
<path d="M50 4 C58 26 84 42 84 74 C84 99 67 116 50 116 C33 116 16 99 16 74 C16 55 28 45 35 30 C39 44 45 50 50 53 C48 36 43 22 50 4 Z" fill="url(#o)"/>
<path d="M50 58 C57 71 68 78 68 93 C68 105 60 113 50 113 C40 113 32 105 32 93 C32 83 40 77 43 68 C45 74 48 77 50 79 C50 72 47 66 50 58 Z" fill="url(#i)"/></svg>`;
}

function checkSvg(color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path d="M2.5 6.2 L5 8.6 L9.6 3.6" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/** Cor de cada bolinha. No fundo Volt os tons são mais escuros para manter o contraste (mesmo significado). */
function dotStyle(day: WidgetDay, onVolt: boolean): { bg: Hex | null; border: Hex | null; dashed: boolean; check: Hex | null } {
  if (onVolt) {
    switch (day) {
      case 'done': return { bg: '#D9530B', border: null, dashed: false, check: PAPER };
      case 'frozen': return { bg: '#2F7FD8', border: null, dashed: false, check: null };
      case 'today': return { bg: null, border: INK, dashed: true, check: null };
      default: return { bg: null, border: '#16131F40', dashed: false, check: null };
    }
  }
  switch (day) {
    case 'done': return { bg: '#FF8A3D', border: null, dashed: false, check: INK };
    case 'frozen': return { bg: '#8FD3FF', border: null, dashed: false, check: null };
    case 'today': return { bg: null, border: VOLT, dashed: true, check: null };
    default: return { bg: null, border: '#FAF7F040', dashed: false, check: null };
  }
}

function Dot({ day, onVolt, size }: { day: WidgetDay; onVolt: boolean; size: number }) {
  const s = dotStyle(day, onVolt);
  return (
    <FlexWidget
      style={{
        width: size, height: size, borderRadius: size / 2,
        backgroundColor: s.bg ?? '#00000000',
        borderWidth: s.border ? 2 : 0, borderColor: s.border ?? '#00000000', borderStyle: s.dashed ? 'dashed' : 'solid',
        alignItems: 'center', justifyContent: 'center',
      }}
    >
      {s.check ? <SvgWidget svg={checkSvg(s.check)} style={{ width: Math.round(size * 0.62), height: Math.round(size * 0.62) }} /> : null}
    </FlexWidget>
  );
}

export function StreakWidgetView({ width = 170, height = 170 }: { width?: number; height?: number }) {
  const view = dayView(readAndroidSnapshot());
  const t = widgetTexts(view);
  const done = view.doneToday;
  const onVolt = done; // opção B: Volt quando a lição do dia foi feita
  const bg = onVolt ? VOLT : INK;
  const fg = onVolt ? INK : PAPER;
  const muted: Hex = onVolt ? '#16131FA0' : '#B8B4C2';
  const wide = width >= 250;
  const short = height < 150;
  const letters = weekLetters(view.lang);
  const next = wide ? nextLine(view) : null;
  const hasNumber = t.number !== '';

  const numSize = Math.round(Math.min(wide ? 64 : 54, height * (short ? 0.34 : 0.36)));
  const flameH = Math.round(numSize * (hasNumber ? 0.82 : 1.1));
  const flameW = Math.round(flameH * 0.83);
  const pad = short ? 10 : 14;
  const sideW = wide ? width - pad * 2 - Math.round(width * 0.36) - 12 : width - pad * 2;
  const dot = Math.max(10, Math.min(wide ? 22 : 16, Math.floor((sideW - 6 * 5) / 7)));

  const pill = (
    <FlexWidget
      style={{
        width: 'match_parent', borderRadius: 14, paddingVertical: short ? 5 : 7, paddingHorizontal: 8,
        backgroundColor: done ? INK : '#DCFF4A1F', flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
      }}
    >
      {done ? <SvgWidget svg={checkSvg(VOLT)} style={{ width: 12, height: 12, marginRight: 5 }} /> : null}
      <TextWidget text={t.status} maxLines={1} style={{ fontSize: short ? 12 : 13, fontWeight: '700', color: done ? VOLT : VOLT }} />
    </FlexWidget>
  );

  const dots = (
    <FlexWidget style={{ width: 'match_parent', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
      {view.week.map((d, i) => <Dot key={`d${i}`} day={d} onVolt={onVolt} size={dot} />)}
    </FlexWidget>
  );

  const hero = (
    <FlexWidget style={{ flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
      <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
        <SvgWidget svg={flameSvg(done)} style={{ width: flameW, height: flameH }} />
        {hasNumber ? (
          <TextWidget text={t.number} style={{ fontSize: numSize, fontWeight: '800', color: fg, marginLeft: 6 }} />
        ) : null}
      </FlexWidget>
      {!short || wide ? (
        <TextWidget text={hasNumber ? t.unit : (view.lang === 'pt' ? 'sem sequência ainda' : 'no streak yet')} maxLines={1} style={{ fontSize: 12, fontWeight: '600', color: muted }} />
      ) : null}
    </FlexWidget>
  );

  if (wide) {
    return (
      <FlexWidget
        clickAction="OPEN_APP"
        style={{ height: 'match_parent', width: 'match_parent', backgroundColor: bg, borderRadius: 26, padding: pad, flexDirection: 'row', alignItems: 'center' }}
      >
        <FlexWidget style={{ width: Math.round(width * 0.36), height: 'match_parent', alignItems: 'center', justifyContent: 'center' }}>
          {hero}
        </FlexWidget>
        <FlexWidget style={{ flex: 1, height: 'match_parent', flexDirection: 'column', justifyContent: 'center', marginLeft: 12 }}>
          <FlexWidget style={{ width: 'match_parent', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
            {letters.map((l, i) => (
              <FlexWidget key={`l${i}`} style={{ width: dot, alignItems: 'center' }}>
                <TextWidget text={l} style={{ fontSize: 10, fontWeight: '700', color: muted }} />
              </FlexWidget>
            ))}
          </FlexWidget>
          {dots}
          <FlexWidget style={{ width: 'match_parent', marginTop: short ? 6 : 10 }}>{pill}</FlexWidget>
          {next && !short ? (
            <TextWidget text={next} maxLines={1} truncate="END" style={{ fontSize: 12, color: muted, marginTop: 6 }} />
          ) : null}
        </FlexWidget>
      </FlexWidget>
    );
  }

  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{ height: 'match_parent', width: 'match_parent', backgroundColor: bg, borderRadius: 26, padding: pad, flexDirection: 'column', justifyContent: 'space-between' }}
    >
      <FlexWidget style={{ width: 'match_parent', flex: 1, alignItems: 'center', justifyContent: 'center' }}>{hero}</FlexWidget>
      {dots}
      <FlexWidget style={{ width: 'match_parent', marginTop: short ? 6 : 10 }}>{pill}</FlexWidget>
    </FlexWidget>
  );
}

export function renderStreakWidget(info?: Pick<WidgetInfo, 'width' | 'height'>) {
  return <StreakWidgetView width={info?.width} height={info?.height} />;
}
