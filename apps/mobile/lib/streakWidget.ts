// lib/streakWidget.ts — widget da sequência na tela inicial do celular (2.0.4).
// O app grava um retrato da sequência (vindo do RPC streak_status, ver lib/streak.ts) e os widgets
// só leem esse retrato; eles nunca falam com o servidor.
//   iPhone: App Group 'group.com.hubacademy.charlotte' (UserDefaults), lido pelo SwiftUI em
//           targets/streak-widget. Escrito pelo ExtensionStorage do @bacons/apple-targets.
//   Android: SecureStore, lido pelo widget em JS (widgets/android) quando o Android pede atualização.
// A virada do dia é calculada no próprio widget (dayView abaixo, e a mesma regra no Swift), para o
// "lição de hoje" voltar a "pendente" à meia-noite sem abrir o app.
// Os módulos nativos só existem a partir do binário 2.0.4: num binário antigo com a mesma OTA tudo
// aqui vira nada (sem erro).
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { StreakStatus } from '@/lib/streak';
import { systemIsPt } from '@/lib/systemLang';

export const WIDGET_APP_GROUP = 'group.com.hubacademy.charlotte';
export const WIDGET_SNAPSHOT_KEY = 'streak_widget_snapshot';
export const ANDROID_WIDGET_NAME = 'StreakWidget';

/** Estado de cada dia da semana nas bolinhas (segunda a domingo). */
export type WidgetDay = 'done' | 'frozen' | 'today' | 'missed' | 'future';

export interface StreakWidgetSnapshot {
  /** Dia (AAAA-MM-DD, fuso do aluno) em que o retrato foi tirado. */
  day: string;
  streak: number;
  practicedToday: boolean;
  lang: 'pt' | 'en';
  /** Semana do retrato, segunda a domingo (streak_status.week). Ausente em retratos antigos. */
  week?: WidgetDay[];
  /** Próximo tópico da trilha (formato largo). */
  next?: string | null;
}

/** O que o widget mostra num dado momento, a partir do último retrato. */
export interface StreakWidgetView {
  /** null = sem número confiável (sem retrato, ou muitos dias sem abrir o app). */
  streak: number | null;
  doneToday: boolean;
  lang: 'pt' | 'en';
  /** Sempre 7 dias, segunda a domingo, já ajustados para hoje. */
  week: WidgetDay[];
  next: string | null;
}

/** 0 = segunda ... 6 = domingo, para uma data AAAA-MM-DD. */
function weekdayIndex(day: string): number {
  const d = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)));
  return (d.getUTCDay() + 6) % 7;
}

/** Semana ajustada para `today`: dias passados do retrato ficam, o dia do retrato fecha e hoje vira "hoje". */
function weekFor(snap: StreakWidgetSnapshot | null, today: string): WidgetDay[] {
  const ti = weekdayIndex(today);
  const fresh = Array.from({ length: 7 }, (_, i): WidgetDay => (i === ti ? 'today' : i < ti ? 'missed' : 'future'));
  if (!snap?.week || snap.week.length !== 7) {
    return fresh.map(d => (d === 'missed' ? 'future' : d)); // sem dados da semana: só marca hoje
  }
  const diff = daysBetween(snap.day, today);
  if (diff <= 0) {
    return snap.week.map((d, i) => (i === ti && snap.practicedToday ? 'done' : d));
  }
  const si = weekdayIndex(snap.day);
  if (diff > 6 || ti <= si) return fresh.map(d => (d === 'missed' ? 'future' : d)); // semana nova
  return snap.week.map((d, i): WidgetDay => {
    if (i < si) return d;
    if (i === si) return snap.practicedToday ? 'done' : 'missed';
    if (i < ti) return 'missed';
    if (i === ti) return 'today';
    return 'future';
  });
}

/* eslint-disable @typescript-eslint/no-var-requires */
type ExtensionStorageClass = typeof import('@bacons/apple-targets').ExtensionStorage;
function loadIosStorage(): ExtensionStorageClass | null {
  if (Platform.OS !== 'ios') return null;
  try { return require('@bacons/apple-targets').ExtensionStorage as ExtensionStorageClass; } catch { return null; }
}
type AndroidWidgetLib = typeof import('react-native-android-widget');
function loadAndroidLib(): AndroidWidgetLib | null {
  if (Platform.OS !== 'android') return null;
  try { return require('react-native-android-widget') as AndroidWidgetLib; } catch { return null; }
}
/* eslint-enable @typescript-eslint/no-var-requires */

/** Data local do aparelho em AAAA-MM-DD. */
export function localDay(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function daysBetween(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  return Math.round((b - a) / 86400000);
}

/**
 * Regra da virada do dia (igual em targets/streak-widget/StreakWidget.swift):
 * - mesmo dia do retrato: mostra como está;
 * - dia seguinte: a sequência ainda vale (o servidor protege 1 falta por semana), lição pendente;
 * - 2 dias ou mais: o número pode ter mudado; o widget só chama para praticar.
 */
export function dayView(snap: StreakWidgetSnapshot | null, today: string = localDay()): StreakWidgetView {
  const week = weekFor(snap, today);
  if (!snap) return { streak: null, doneToday: false, lang: systemIsPt ? 'pt' : 'en', week, next: null };
  const next = snap.next ?? null;
  const diff = daysBetween(snap.day, today);
  if (diff <= 0) return { streak: snap.streak, doneToday: snap.practicedToday, lang: snap.lang, week, next };
  if (diff === 1) return { streak: snap.streak, doneToday: false, lang: snap.lang, week, next };
  return { streak: null, doneToday: false, lang: snap.lang, week, next };
}

/** Letras dos dias (segunda a domingo) no idioma do widget. */
export function weekLetters(lang: 'pt' | 'en'): string[] {
  return lang === 'pt' ? ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'] : ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
}

/** Textos do widget (o Swift tem os mesmos). */
export function widgetTexts(v: StreakWidgetView): { number: string; unit: string; status: string } {
  const pt = v.lang === 'pt';
  const n = v.streak ?? 0;
  const unit = pt ? (n === 1 ? 'dia seguido' : 'dias seguidos') : (n === 1 ? 'day in a row' : 'days in a row');
  if (v.doneToday) return { number: String(n), unit, status: pt ? 'Lição de hoje feita' : "Today's lesson done" };
  if (v.streak && v.streak > 0) return { number: String(n), unit, status: pt ? 'Pratique hoje' : 'Practice today' };
  return { number: v.streak === null ? '' : '0', unit: v.streak === null ? '' : unit, status: pt ? 'Comece sua sequência' : 'Start your streak' };
}

/** Linha do próximo tópico (formato largo). */
export function nextLine(v: StreakWidgetView): string | null {
  if (!v.next) return null;
  return (v.lang === 'pt' ? 'Próximo: ' : 'Next: ') + v.next;
}

export function readAndroidSnapshot(): StreakWidgetSnapshot | null {
  try {
    const raw = SecureStore.getItem(WIDGET_SNAPSHOT_KEY);
    return raw ? (JSON.parse(raw) as StreakWidgetSnapshot) : null;
  } catch { return null; }
}

// null = nada gravado nesta abertura do app (a primeira gravação, inclusive a limpeza, sempre passa).
let lastWritten: string | null = null;

/** Grava o retrato e pede para os widgets se redesenharem. null = saiu da conta (limpa o widget). */
export async function syncStreakWidget(status: StreakStatus | null, next: string | null = null): Promise<void> {
  const snap: StreakWidgetSnapshot | null = status
    ? {
      day: status.today, streak: status.streak, practicedToday: status.practiced_today, lang: systemIsPt ? 'pt' : 'en',
      week: status.week?.length === 7
        ? status.week.map(d => (d.state === 'before_start' ? 'future' : d.state) as WidgetDay)
        : undefined,
      next,
    }
    : null;
  const json = snap ? JSON.stringify(snap) : '';
  if (json === lastWritten) return;
  lastWritten = json;
  try {
    const Ios = loadIosStorage();
    if (Ios) {
      const storage = new Ios(WIDGET_APP_GROUP);
      if (snap) storage.set(WIDGET_SNAPSHOT_KEY, json); else storage.remove(WIDGET_SNAPSHOT_KEY);
      Ios.reloadWidget();
      return;
    }
    const lib = loadAndroidLib();
    if (lib) {
      if (snap) await SecureStore.setItemAsync(WIDGET_SNAPSHOT_KEY, json);
      else await SecureStore.deleteItemAsync(WIDGET_SNAPSHOT_KEY);
      // Import tardio: o desenho do widget só é carregado quando há widget para atualizar.
      const { renderStreakWidget } = require('@/widgets/android/StreakWidget') as typeof import('@/widgets/android/StreakWidget');
      await lib.requestWidgetUpdate({ widgetName: ANDROID_WIDGET_NAME, renderWidget: (info) => renderStreakWidget(info) });
    }
  } catch { /* binário sem o widget: nada a fazer */ }
}

/** O binário tem o widget (2.0.4 em diante). Usado para decidir se a dica do widget aparece. */
export function widgetAvailable(): boolean {
  if (Platform.OS === 'ios') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return !!(globalThis as any).expo?.modules?.ExtensionStorage;
    } catch { return false; }
  }
  if (Platform.OS === 'android') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { NativeModules, TurboModuleRegistry } = require('react-native');
      return !!(TurboModuleRegistry?.get?.('AndroidWidget') ?? NativeModules.AndroidWidget);
    } catch { return false; }
  }
  return false;
}

/** Android: abre o pedido do próprio celular para pôr o widget na tela inicial. false = não suportado. */
export async function requestPinStreakWidget(): Promise<boolean> {
  const lib = loadAndroidLib();
  if (!lib) return false;
  try { return await lib.requestPinWidget({ widgetName: ANDROID_WIDGET_NAME }); } catch { return false; }
}
