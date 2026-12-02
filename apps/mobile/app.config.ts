import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'CARENTA',
  slug: 'carenta-placeholder',
  version: '0.1.0',
  scheme: 'carenta',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  platforms: ['android', 'ios'],
  icon: './assets/icon.png',
  android: { package: 'com.carenta.app' },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-notifications',
    './plugins/withCaptureShortcuts',
    [
      'expo-audio',
      {
        microphonePermission:
          'CARENTA cần quyền truy cập micro để ghi âm khoản chi bằng giọng nói.',
        recordAudioAndroid: true,
        enableBackgroundRecording: false,
      },
    ],
  ],
};

export default config;
