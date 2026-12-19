import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg';

/** Small side-view piggy bank inspired by the CARENTA savings frame. */
export function PiggyIllustration({ width = 118, height = 82 }: { width?: number; height?: number }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 120 84" accessibilityElementsHidden importantForAccessibility="no">
      <Ellipse cx="60" cy="73" rx="43" ry="5" fill="#B5D8D2" opacity={0.45} />
      <Path d="M24 36c-5-8-15-4-13 2 1 4 7 5 11 1" fill="none" stroke="#26383D" strokeWidth={2.4} strokeLinecap="round" />
      <Path d="M26 43C24 25 38 16 61 16c11 0 20 3 28 10l10-9 1 15 10 7v18l-13 4-3 11H82l-2-10H48l-3 10H33l-2-12c-4-5-5-10-5-17Z" fill="#EC4B65" stroke="#26383D" strokeWidth={2.1} strokeLinejoin="round" />
      <Path d="M26 42c1-17 13-26 35-26 11 0 20 3 28 10l10-9 1 15c-16 15-48 19-74 10Z" fill="#F6F6EB" stroke="#26383D" strokeWidth={2} strokeLinejoin="round" />
      <Path d="M53 21h15" fill="none" stroke="#26383D" strokeWidth={3.2} strokeLinecap="round" />
      <Ellipse cx="94" cy="42" rx="2.6" ry="2.8" fill="#26383D" />
      <Ellipse cx="107" cy="47" rx="1.5" ry="2" fill="#26383D" />
      <Path d="M72 61h8M39 61l2 8" fill="none" stroke="#B72B48" strokeWidth={1.8} strokeLinecap="round" />
    </Svg>
  );
}

export function PiggyMascot({ size = 42 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" accessibilityElementsHidden importantForAccessibility="no">
      <Rect x="0" y="0" width="64" height="64" rx="13" fill="#FBE9D0" />
      <Path d="M16 26L13 10c0-3 13 2 18 11M48 26l4-16c0-3-13 2-18 11" fill="#E79462" stroke="#B86B44" strokeWidth={1.5} strokeLinejoin="round" />
      <Path d="M18 13l4 12M48 13l-4 12" stroke="#F6BA94" strokeWidth={3} strokeLinecap="round" />
      <Ellipse cx="32" cy="38" rx="22" ry="20" fill="#F3B784" />
      <Ellipse cx="32" cy="48" rx="13" ry="10" fill="#FDE0BF" />
      <Ellipse cx="32" cy="44" rx="8" ry="6" fill="#D98275" />
      <Circle cx="29" cy="44" r="1.3" fill="#754E42" /><Circle cx="35" cy="44" r="1.3" fill="#754E42" />
      <Circle cx="23" cy="34" r="4.2" fill="#47332B" /><Circle cx="41" cy="34" r="4.2" fill="#47332B" />
      <Circle cx="24" cy="32" r="1.5" fill="#FFF" /><Circle cx="42" cy="32" r="1.5" fill="#FFF" />
      <Ellipse cx="17" cy="41" rx="4.5" ry="2.3" fill="#E98A83" opacity={0.7} />
      <Ellipse cx="47" cy="41" rx="4.5" ry="2.3" fill="#E98A83" opacity={0.7} />
      <Path d="M28 51q4 4 8 0" fill="none" stroke="#A6634B" strokeWidth={1.6} strokeLinecap="round" />
    </Svg>
  );
}
