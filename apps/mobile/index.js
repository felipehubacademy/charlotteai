// Entrada do app: a do expo-router, mais o widget da sequência no Android (2.0.4).
// O Android desenha o widget por uma tarefa em JS mesmo com o app fechado; ela precisa ser
// registrada aqui, antes de qualquer tela. Num binário sem o widget o require falha e nada muda.
import 'expo-router/entry';
import { Platform } from 'react-native';

if (Platform.OS === 'android') {
  try {
    const { registerWidgetTaskHandler } = require('react-native-android-widget');
    const { streakWidgetTaskHandler } = require('./widgets/android/taskHandler');
    registerWidgetTaskHandler(streakWidgetTaskHandler);
  } catch {
    // binário anterior à 2.0.4
  }
}
