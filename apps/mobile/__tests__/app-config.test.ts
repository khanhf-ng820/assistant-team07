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
      './plugins/withNotificationCapture',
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

it('configures Android softwareKeyboardLayoutMode to resize (#189)', () => {
  const { exp } = getConfig(process.cwd(), { isPublicConfig: true });

  expect(exp.android?.softwareKeyboardLayoutMode).toBe('resize');
});

it('disables Android Auto Backup so local financial drafts and preferences stay on-device (#210)', () => {
  const { exp } = getConfig(process.cwd(), { isPublicConfig: true });

  expect(exp.android?.allowBackup).toBe(false);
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

function expectSquareRgbPng(relativePath: string): void {
  const iconPath = path.resolve(process.cwd(), relativePath);
  expect(fs.existsSync(iconPath)).toBe(true);

  const png = fs.readFileSync(iconPath);
  const signature = png.subarray(0, 8);
  const chunkType = png.toString('ascii', 12, 16);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const bitDepth = png.readUInt8(24);
  const colorType = png.readUInt8(25); // 2 = RGB (no alpha channel)

  expect(signature).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect(chunkType).toBe('IHDR');
  expect(width).toBe(1024);
  expect(height).toBe(1024);
  expect(bitDepth).toBe(8);
  expect(colorType).toBe(2);
}

it('configures 1024x1024 8-bit RGB PNG app icon and safe-area Android adaptiveIcon (#174)', () => {
  const { exp } = getConfig(process.cwd(), { isPublicConfig: true });

  expect(exp.icon).toBe('./assets/icon.png');
  expect(exp.android?.adaptiveIcon).toEqual(
    expect.objectContaining({
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#FFFFFF',
    })
  );

  expectSquareRgbPng(exp.icon!);
  expectSquareRgbPng(exp.android!.adaptiveIcon!.foregroundImage!);
});

interface PackageJsonShape {
  dependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}

function findExpoGoScriptViolations(pkg: PackageJsonShape): string[] {
  if (!pkg.dependencies?.['expo-dev-client']) {
    return [];
  }
  const scripts = pkg.scripts ?? {};
  const violations: string[] = [];
  for (const name of ['start', 'android', 'ios']) {
    if (!scripts[name]?.includes('--go')) {
      violations.push(`scripts.${name} must include --go when expo-dev-client is installed`);
    }
  }
  if (!scripts['start:dev-client']?.includes('--dev-client')) {
    violations.push('scripts.start:dev-client must include --dev-client when expo-dev-client is installed');
  }
  return violations;
}

it('keeps Expo Go (--go) as default when expo-dev-client is installed', () => {
  const pkgPath = path.resolve(process.cwd(), 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as PackageJsonShape;

  expect(findExpoGoScriptViolations(pkg)).toEqual([]);

  // Negative control: installing expo-dev-client without --go / start:dev-client must fail.
  expect(
    findExpoGoScriptViolations({
      dependencies: { 'expo-dev-client': '~58.0.23' },
      scripts: {
        start: 'expo start',
        android: 'expo start --android',
        ios: 'expo start --ios',
      },
    })
  ).toHaveLength(4);
  expect(
    findExpoGoScriptViolations({
      dependencies: { 'expo-dev-client': '~58.0.23' },
      scripts: {
        start: 'expo start --go',
        'start:dev-client': 'expo start --dev-client',
        android: 'expo start --android --go',
        ios: 'expo start --ios --go',
      },
    })
  ).toEqual([]);
});
