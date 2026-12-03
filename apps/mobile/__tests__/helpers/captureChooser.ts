import { act, fireEvent, screen } from '@testing-library/react-native';

/**
 * Selects an option in CaptureChooser and simulates iOS Modal.onDismiss
 * before the native modal node unmounts from the test tree.
 */
export async function selectCaptureChooserOption(
  option: Parameters<typeof fireEvent.press>[0]
): Promise<void> {
  const captureModal = screen.getByTestId('capture-modal');
  await fireEvent.press(option);
  await act(async () => {
    captureModal.props.onDismiss?.();
  });
}
