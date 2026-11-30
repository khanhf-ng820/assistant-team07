import { useEffect } from 'react';
import { useVoiceCapture } from '../../src/context/VoiceCaptureContext';

export default function VoiceCaptureRoute() {
  const { openVoiceCapture } = useVoiceCapture();

  useEffect(() => {
    openVoiceCapture();
  }, [openVoiceCapture]);

  return null;
}
