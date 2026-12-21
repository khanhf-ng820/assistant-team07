/* global jest */
require('react-native-reanimated').setUpTests();

jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('react-native-svg', () => {
  const svg = require('react-native-reanimated/mock');
  return { ...svg, __esModule: true, default: svg.Svg };
});
