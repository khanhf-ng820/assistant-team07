import { fireEvent, render, screen } from '@testing-library/react-native';
import { BackButton } from '../src/components/BackButton';
import { ThemeProvider } from '../src/context/ThemeContext';
import { colors as lightColors, darkColors } from '../src/theme';

const mockIcon = jest.fn((_props: { name: string; color: string }) => null);
jest.mock('../src/components/AppIcon', () => ({
  AppIcon: (props: { name: string; color: string }) => mockIcon(props),
}));

describe('BackButton', () => {
  beforeEach(() => mockIcon.mockClear());

  it.each([['light', lightColors.text], ['dark', darkColors.text]] as const)('is readable in %s mode', async (mode, color) => {
    await render(<ThemeProvider initialMode={mode}><BackButton testID="back" /></ThemeProvider>);
    expect(mockIcon).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'chevronLeft', color }));
  });

  it('goes back and names itself for screen readers', async () => {
    const onPress = jest.fn();
    await render(<ThemeProvider initialMode="light"><BackButton onPress={onPress} testID="back" /></ThemeProvider>);
    await fireEvent.press(screen.getByLabelText('Quay lại'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
