/** @jest-environment node */

import { getConfig } from 'expo/config';

it('enables iOS development, Android export, and required capture and notification plugins', () => {
  const { exp } = getConfig(process.cwd(), { isPublicConfig: true });

  expect(exp.platforms).toEqual(expect.arrayContaining(['android', 'ios']));

  const pluginNames = (exp.plugins ?? []).map((entry) =>
    Array.isArray(entry) ? entry[0] : entry
  );
  expect(pluginNames).toEqual(
    expect.arrayContaining([
      'expo-router',
      'expo-secure-store',
      './plugins/withCaptureShortcuts',
      'expo-camera',
      'expo-image-picker',
      'expo-audio',
      'expo-notifications',
      'expo-location',
    ])
  );
});

it('registers the expo-audio plugin with microphone permission and background recording disabled', () => {
  const { exp } = getConfig(process.cwd(), { isPublicConfig: true });

  expect(exp.plugins).toEqual(
    expect.arrayContaining([
      [
        'expo-audio',
        expect.objectContaining({
          microphonePermission: expect.any(String),
          recordAudioAndroid: true,
          enableBackgroundRecording: false,
        }),
      ],
    ])
  );
});

it('registers the carenta:// deep-link scheme used by capture shortcuts', () => {
  const { exp } = getConfig(process.cwd(), { isPublicConfig: true });

  expect(exp.scheme).toBe('carenta');
});
