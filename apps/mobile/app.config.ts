import { ExpoConfig, ConfigContext } from 'expo/config';
import { withAndroidManifest } from '@expo/config-plugins';

// EAS cloud builds: google-services.json is gitignored.
// GOOGLE_SERVICES_JSON is a file-type EAS secret — EAS writes the file
// to a temp path and sets the env var to that path automatically.

// Login com Google (ids públicos, não são segredo). O cliente iOS vira também o esquema de URL
// que o SDK do Google usa para voltar ao app. Vazio = botão do Google não aparece.
const GOOGLE_WEB_CLIENT_ID: string = '664193430418-7puhnj4179ur5dr8rbs6qgju15vqshtv.apps.googleusercontent.com';
const GOOGLE_IOS_CLIENT_ID: string = '664193430418-i176jrci0jbjoks83o5chac1b9fs85t3.apps.googleusercontent.com';
const googleIosUrlScheme = GOOGLE_IOS_CLIENT_ID
  ? `com.googleusercontent.apps.${GOOGLE_IOS_CLIENT_ID.replace('.apps.googleusercontent.com', '')}`
  : null;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Queizy',
  slug: 'charlotte-rn',
  version: '2.0.4',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  splash: {
    image: './assets/splash-bg.png',
    resizeMode: 'cover',
    backgroundColor: '#FAF7F0',
  },
  // queizy:// é o esquema da marca (convites); charlotte:// segue valendo para links antigos (auth, e-mails).
  scheme: ['queizy', 'charlotte'],
  assetBundlePatterns: ['**/*'],
  ios: {
    supportsTablet: false,
    bundleIdentifier: 'com.hubacademy.charlotte',
    // Widget da sequência (targets/streak-widget): o app grava a sequência no App Group e o widget lê.
    appleTeamId: 'S3BGJ3648D',
    entitlements: {
      'com.apple.security.application-groups': ['group.com.hubacademy.charlotte'],
    },
    // "Continuar com a Apple" (entitlement com.apple.developer.applesignin).
    usesAppleSignIn: true,
    // associatedDomains removido temporariamente: Xcode 26 exige perfil atualizado.
    // Reativar após regenerar provisioning profile via: eas credentials --platform ios
    infoPlist: {
      NSMicrophoneUsageDescription:
        'Queizy uses your microphone to practice English conversation with AI.',
      NSCameraUsageDescription:
        'Queizy uses your camera so you can set a profile photo.',
      NSPhotoLibraryUsageDescription:
        'Queizy uses your photo library so you can set a profile photo.',
      NSSpeechRecognitionUsageDescription:
        'Queizy recognizes your speech to show, word by word, what you said in Listening & Speaking exercises.',
      ITSAppUsesNonExemptEncryption: false,
      // Story do Instagram direto (react-native-share, Social.InstagramStories).
      LSApplicationQueriesSchemes: ['instagram-stories', 'instagram'],
      // Idiomas suportados: sem português declarado, o iOS informa inglês ao app
      // (Intl vira "en-BR") e toda a interface ignora o aparelho em português.
      CFBundleDevelopmentRegion: 'en',
      CFBundleLocalizations: ['en', 'pt-BR', 'pt'],
      // Status bar: dark icons (time, wifi, battery) on light backgrounds
      UIViewControllerBasedStatusBarAppearance: false,
      UIStatusBarStyle: 'UIStatusBarStyleDarkContent',
      // SEM UIBackgroundModes. 'voip' removido (build 114) e 'audio' removido
      // (build 119) — ambos rejeitados pela Apple na Guideline 2.5.4: o app nao
      // tem audio persistente NEM VoIP em background. Live Voice/TTS/Pronuncia
      // sao features de FOREGROUND (sem CallKit/PushKit); ao ir pra background
      // a conversa encerra. A prioridade de gravacao no iOS 26 vem do
      // mode=.voiceChat + .playAndRecord no CharlotteAudioSession (sessao de
      // audio, independente de UIBackgroundModes). Push (FCM) nao precisa disso.
    },
  },
  android: {
    package: 'com.hubacademy.charlotte',
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? './google-services.json',
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#DCFF4A',
    },
    permissions: [
      'RECORD_AUDIO',
      'CAMERA',
      'RECEIVE_BOOT_COMPLETED',
      'VIBRATE',
    ],
  },
  web: {
    bundler: 'metro',
    output: 'static',
    favicon: './assets/icon.png',
  },
  updates: {
    url: 'https://u.expo.dev/da14586b-2944-4150-b8ad-5ff7e32af6e2',
    enabled: true,
    // Na abertura, espera até 5 s (durante a tela de abertura) para aplicar a atualização nova antes de
    // abrir. Com 0, quem acabou de baixar da loja passava a 1ª sessão no código que veio no binário, sem
    // as correções mais recentes (casos reais em 2026-10-20: microfone do L&S e assinatura do site).
    // Sem internet ou sem atualização nova, abre na hora com o que já tem.
    fallbackToCacheTimeout: 5000,
    checkAutomatically: 'ON_LOAD',
  },
  // Bumped 2026-05-13 (livevoice-reset): novo binario tem CharlotteAudioSession
  // nativo e NAO tem mais react-native-incall-manager. Builds antigos em prod
  // ('1.0.0') nao podem receber este bundle (crash em NativeModules.
  // CharlotteAudioSession undefined) e este binario nao pode receber OTAs do
  // main '1.0.0' (crash em NativeModules.InCallManager undefined). Quando
  // este reset for mergeado pra main, main passa a publicar OTA pra '2.0.0'
  // e usuarios em '1.0.0' so atualizam baixando a nova versao da App Store.
  // 2.1.0: binário Queizy (módulos nativos novos). O app antigo (2.0.0) não
  // recebe os OTAs do Queizy e continua Charlotte até atualizar pela loja.
  // 2.2.0: binário 2.0.3 (expo-store-review e react-native-share). REGRA: versão nova da loja
  // (2.0.4 em diante) fica NESTE runtime e só troca de lugar com a anterior; módulo nativo novo
  // entra protegido em lib/nativeOptional. O CI publica a mesma OTA também para o 2.1.0 (2.0.2)
  // passando OTA_RUNTIME_VERSION, até a 2.0.2 sair de uso.
  // A 2.0.4 (login da Apple e do Google) também fica aqui: os módulos entram protegidos.
  runtimeVersion: process.env.OTA_RUNTIME_VERSION || '2.2.0',
  // Textos das permissões do iOS em português (InfoPlist.strings); o inglês fica no infoPlist.
  locales: {
    'pt-BR': './locales/pt-BR.json',
    pt: './locales/pt.json',
  },
  plugins: [
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((config: ExpoConfig) => withAndroidManifest(config, (c) => {
      const manifest = c.modResults.manifest;
      if (!manifest['uses-feature']) manifest['uses-feature'] = [];
      const hasEntry = manifest['uses-feature'].some(
        (f: { $?: { 'android:name'?: string } }) => f.$?.['android:name'] === 'android.hardware.telephony'
      );
      if (!hasEntry) {
        manifest['uses-feature'].push({ $: { 'android:name': 'android.hardware.telephony', 'android:required': 'false' } });
      }
      // O app não toca áudio em segundo plano nem usa controles na tela de bloqueio.
      // O expo-audio declara FOREGROUND_SERVICE_MEDIA_PLAYBACK e o AudioControlsService
      // por padrão; a Play exige declaração para isso. Removemos os dois do manifesto.
      manifest.$ = { ...(manifest.$ ?? {}), 'xmlns:tools': 'http://schemas.android.com/tools' };
      if (!manifest['uses-permission']) manifest['uses-permission'] = [];
      const perms = manifest['uses-permission'] as { $: Record<string, string> }[];
      const FGS = 'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK';
      const fgs = perms.find(p => p.$?.['android:name'] === FGS);
      if (fgs) fgs.$['tools:node'] = 'remove';
      else perms.push({ $: { 'android:name': FGS, 'tools:node': 'remove' } });
      // Android 11+: para abrir o Instagram (Story direto) o app precisa declarar o pacote.
      const queries = (manifest as { queries?: { package?: { $: Record<string, string> }[] }[] }).queries ?? [];
      if (!queries.some(q => q.package?.some(pk => pk.$?.['android:name'] === 'com.instagram.android'))) {
        queries.push({ package: [{ $: { 'android:name': 'com.instagram.android' } }] });
      }
      (manifest as { queries?: unknown }).queries = queries;
      const app = c.modResults.manifest.application?.[0];
      if (app) {
        if (!app.service) app.service = [];
        // Também o serviço de gravação em segundo plano (o app só grava com a tela aberta).
        for (const SVC of ['expo.modules.audio.service.AudioControlsService', 'expo.modules.audio.service.AudioRecordingService']) {
          if (!app.service.some((sv: { $?: Record<string, string> }) => sv.$?.['android:name'] === SVC)) {
            app.service.push({ $: { 'android:name': SVC, 'tools:node': 'remove' } } as never);
          }
        }
      }
      return c;
    })) as unknown as string,
    'expo-router',
    'expo-secure-store',
    'expo-updates',
    'expo-video',
    'expo-web-browser',
    'expo-apple-authentication',
    ...(googleIosUrlScheme ? [['@react-native-google-signin/google-signin', { iosUrlScheme: googleIosUrlScheme }] as [string, unknown]] : []),
    // Fix Xcode 16 build error ('memory' file not found) pro react-native-webrtc.
    // Idempotente (marker guard), afeta so o target react-native-webrtc.
    './plugins/withWebRTCXcode16Fix',
    // Linka ReplayKit no app target: o withWebRTCXcode16Fix desliga os modulos
    // do react-native-webrtc, o que mata o autolink da ReplayKit e quebra o
    // link (Undefined _OBJC_CLASS_$_RPSystemBroadcastPickerView). Precisa vir
    // DEPOIS do withWebRTCXcode16Fix.
    './plugins/withReplayKitFramework',
    './plugins/with-incallmanager-ringback',
    [
      'expo-build-properties',
      {
        // Android: resize empurra a tela inteira pra cima quando o teclado
        // abre — substitui o workaround manual via KeyboardAvoidingView.
        android: { softwareKeyboardLayoutMode: 'resize' },
        // iOS compilado do código-fonte: o React Native pré-compilado ignora os patches de
        // patches/ (correção do Sentry CHARLOTTE-MOBILE-C em RCTAppSetupUtils.mm). Build mais lento.
        ios: { buildReactNativeFromSource: true },
      },
    ],
    // Widget da sequência no iPhone (targets/streak-widget, SwiftUI/WidgetKit).
    '@bacons/apple-targets',
    // Widget da sequência no Android (widgets/android, desenhado em JS).
    [
      'react-native-android-widget',
      {
        widgets: [
          {
            name: 'StreakWidget',
            label: 'Queizy',
            description: 'Sua sequência e a lição do dia',
            minWidth: '110dp',
            minHeight: '110dp',
            targetCellWidth: 2,
            targetCellHeight: 2,
            // Imagem no seletor de widgets do Android (o mesmo desenho do widget, em português).
            previewImage: './assets/widget/streak-preview.png',
            resizeMode: 'horizontal|vertical',
            // Recalcula a cada 30 min (o mínimo do Android) para virar o dia sem abrir o app.
            updatePeriodMillis: 1800000,
          },
        ],
      },
    ],
    [
      '@sentry/react-native/expo',
      {
        organization: process.env.SENTRY_ORG,
        project: process.env.SENTRY_PROJECT,
        // SENTRY_AUTH_TOKEN é lido automaticamente em build time pra
        // upload de sourcemaps. Fica em env CI/local, nunca no repo.
      },
    ],
    [
      'expo-splash-screen',
      {
        image: './assets/splash-bg.png',
        imageWidth: 480,
        resizeMode: 'cover',
        backgroundColor: '#FAF7F0',
      },
    ],
    [
      'expo-notifications',
      {
        icon: './assets/notification-icon.png',
        color: '#DCFF4A',
      },
    ],
    [
      'expo-speech-recognition',
      {
        microphonePermission: 'Queizy uses your microphone to practice English conversation with AI.',
        speechRecognitionPermission: 'Queizy recognizes your speech to show, word by word, what you said in Listening & Speaking exercises.',
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    googleWebClientId: GOOGLE_WEB_CLIENT_ID || undefined,
    googleIosClientId: GOOGLE_IOS_CLIENT_ID || undefined,
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    apiBaseUrl: process.env.EXPO_PUBLIC_API_BASE_URL,
    // Sentry DSN exposto em runtime pra Sentry.init em _layout.tsx.
    // Build time: SENTRY_AUTH_TOKEN + SENTRY_ORG + SENTRY_PROJECT cuidam do
    // upload de sourcemaps via plugin (não precisam estar em extra).
    sentryDsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
    // Story do Instagram: a Meta exige o App ID do Facebook (developers.facebook.com).
    // Definir EXPO_PUBLIC_FACEBOOK_APP_ID no EAS antes do build; sem ele o botão não aparece.
    facebookAppId: process.env.EXPO_PUBLIC_FACEBOOK_APP_ID,
    eas: {
      projectId: 'da14586b-2944-4150-b8ad-5ff7e32af6e2',
    },
  },
});
