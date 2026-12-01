// widgets/android/taskHandler.tsx — o Android pede para desenhar o widget (adicionado, a cada 30 min,
// redimensionado). Toque no widget abre o app (clickAction OPEN_APP), sem passar por aqui.
import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import { renderStreakWidget } from './StreakWidget';

export async function streakWidgetTaskHandler(props: WidgetTaskHandlerProps): Promise<void> {
  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED':
      props.renderWidget(renderStreakWidget(props.widgetInfo)); // tamanho real: quadrado ou largo
      break;
    default:
      break;
  }
}
