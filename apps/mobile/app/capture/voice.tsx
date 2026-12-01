import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useVoiceCapture } from '../../src/context/VoiceCaptureContext';

/**
 * Entry route for `carenta://capture/voice` (issue #53).
 *
 * Opens the root-mounted Voice Capture modal, then leaves this blank route as
 * soon as that modal is dismissed: back to the previous screen when the app was
 * already running, otherwise to the Statistics tab / home.
 */
export default function VoiceCaptureRoute() {
  const router = useRouter();
  const { openVoiceCapture, isVoiceCaptureOpen } = useVoiceCapture();
  const [hasOpened, setHasOpened] = useState(false);

  useEffect(() => {
    if (hasOpened) return;
    setHasOpened(true);
    openVoiceCapture();
  }, [hasOpened, openVoiceCapture]);

  useEffect(() => {
    if (!hasOpened || isVoiceCaptureOpen) return;
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, [hasOpened, isVoiceCaptureOpen, router]);

  return <View testID="capture-voice-redirect" />;
}
