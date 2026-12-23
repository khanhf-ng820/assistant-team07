/* global jest */
require('react-native-reanimated').setUpTests();

jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('react-native-svg', () => {
  const svg = require('react-native-reanimated/mock');
  return { ...svg, __esModule: true, default: svg.Svg };
});

// Tests open on a completed setup; session.test.tsx covers the setup page and real storage.
jest.mock('./src/storage/jsonStore', () => ({
  deviceJsonStore: require('./__tests__/helpers/signedInStore').createSignedInStore(),
}));
jest.mock('expo-sensors', () => ({
  Accelerometer: {
    isAvailableAsync: jest.fn(async () => false),
    setUpdateInterval: jest.fn(),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}));

// The native module has no test implementation; suites that need a tapped notification mock their own.
jest.mock('expo-notifications/build/useLastNotificationResponse', () => ({
  __esModule: true,
  default: jest.fn(() => null),
  useLastNotificationResponse: jest.fn(() => null),
}));
