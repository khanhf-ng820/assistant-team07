/** @jest-environment node */

import fs from 'node:fs';
import path from 'node:path';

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
      './plugins/withRideHailQueries',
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

it('declares iOS LSApplicationQueriesSchemes and Android <queries> for ride-hail launchers (#134)', () => {
  const { exp } = getConfig(process.cwd(), { isPublicConfig: true });

  expect(exp.ios?.infoPlist?.LSApplicationQueriesSchemes).toEqual(
    expect.arrayContaining(['grab', 'be', 'begroup', 'xanhsm'])
  );

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { addRideHailQueriesToManifest } = require('../plugins/withRideHailQueries');
  const manifest: {
    manifest: {
      queries?: Array<{
        package: Array<{ $: { 'android:name': string } }>;
        intent: Array<{ data: Array<{ $: { 'android:scheme': string } }> }>;
      }>;
    };
  } = { manifest: {} };
  addRideHailQueriesToManifest(manifest);
  addRideHailQueriesToManifest(manifest);

  const queries = manifest.manifest.queries![0];
  expect(queries.package.map((entry: { $: { 'android:name': string } }) => entry.$['android:name'])).toEqual([
    'com.grabtaxi.passenger',
    'xyz.be.customer',
    'com.gsm.customer',
  ]);
  expect(
    queries.intent.map(
      (entry: { data: Array<{ $: { 'android:scheme': string } }> }) => entry.data[0].$['android:scheme']
    )
  ).toEqual(['grab', 'be', 'begroup', 'xanhsm']);
});

it('configures a 1024x1024 8-bit RGB PNG app icon and matching Android adaptiveIcon (#174)', () => {
  const { exp } = getConfig(process.cwd(), { isPublicConfig: true });

  expect(exp.icon).toBe('./assets/icon.png');
  expect(exp.android?.adaptiveIcon).toEqual(
    expect.objectContaining({
      foregroundImage: './assets/icon.png',
      backgroundColor: '#FFFFFF',
    })
  );

  const iconPath = path.resolve(process.cwd(), exp.icon!);
  expect(fs.existsSync(iconPath)).toBe(true);

  const png = fs.readFileSync(iconPath);
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect(png.toString('ascii', 12, 16)).toBe('IHDR');
  expect(png.readUInt32BE(16)).toBe(1024);
  expect(png.readUInt32BE(20)).toBe(1024);
  expect(png.readUInt8(24)).toBe(8);
  expect(png.readUInt8(25)).toBe(2);
});
