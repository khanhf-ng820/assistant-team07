import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'CARENTA',
  slug: 'carenta-placeholder',
  version: '0.1.0',
  scheme: 'carenta',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  platforms: ['android', 'ios'],
  icon: './assets/icon.png',
  android: {
    package: 'com.carenta.app',
    allowBackup: false,
    softwareKeyboardLayoutMode: 'resize',
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#FFFFFF',
    },
  },
  ios: {
    infoPlist: {
      LSApplicationQueriesSchemes: ['grab', 'be', 'begroup', 'xanhsm'],
    },
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    ['expo-camera', {
      cameraPermission: 'CARENTA cần dùng camera để chụp hóa đơn.',
      recordAudioAndroid: false,
      barcodeScannerEnabled: false,
    }],
    ['expo-image-picker', {
      photosPermission: 'CARENTA cần chọn ảnh hóa đơn hoặc ảnh chuyển khoản bạn cho phép.',
      microphonePermission: false,
    }],
    './plugins/withCaptureShortcuts',
    './plugins/withRideHailQueries',
    './plugins/withNotificationCapture',
    'expo-notifications',
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'CARENTA cần vị trí hiện tại để tự điền điểm xuất phát tìm đường tiết kiệm.',
      },
    ],
    [
      'expo-audio',
      {
        microphonePermission: 'CARENTA cần quyền truy cập micro để ghi âm khoản chi tiêu.',
        recordAudioAndroid: true,
        enableBackgroundRecording: false,
      },
    ],
  ],
};

export default config;
