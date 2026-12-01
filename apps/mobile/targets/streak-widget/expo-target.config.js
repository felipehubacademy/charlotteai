// Widget da sequência no iPhone (2.0.4). Lê o retrato gravado pelo app (lib/streakWidget.ts) no App Group.
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'widget',
  name: 'StreakWidget',
  displayName: 'Queizy',
  bundleIdentifier: '.streakwidget',
  deploymentTarget: '16.0',
  icon: '../../assets/icon.png',
  colors: {
    $accent: '#DCFF4A',
    $widgetBackground: '#16131F',
  },
  frameworks: ['SwiftUI', 'WidgetKit'],
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
});
