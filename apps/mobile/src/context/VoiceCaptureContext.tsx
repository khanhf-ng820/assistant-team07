import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { VoiceDraftLike } from '../api/contracts';

export type VoiceCaptureFlowState =
  | 'idle'
  | 'requesting_permission'
  | 'recording'
  | 'uploading'
  | 'processing'
  | 'revealing'
  | 'review'
  | 'error';

export interface VoiceCaptureContextValue {
  isVoiceCaptureOpen: boolean;
  flowState: VoiceCaptureFlowState;
  draft: VoiceDraftLike | null;
  errorMessage: string | null;
  openVoiceCapture: () => void;
  /** Records a request for the assistant: the words go to `onTranscript` instead of an entry draft. */
  openVoiceCommand: (onTranscript: (text: string) => void) => void;
  /** Set while the recorder listens for the assistant. */
  onTranscript: ((text: string) => void) | null;
  closeVoiceCapture: () => void;
  setFlowState: (state: VoiceCaptureFlowState) => void;
  setDraft: (draft: VoiceDraftLike | null) => void;
  setErrorMessage: (message: string | null) => void;
}

const VoiceCaptureContext = createContext<VoiceCaptureContextValue | undefined>(undefined);

export function VoiceCaptureProvider({ children }: { children: React.ReactNode }) {
  const [isVoiceCaptureOpen, setIsVoiceCaptureOpen] = useState<boolean>(false);
  const [flowState, setFlowState] = useState<VoiceCaptureFlowState>('idle');
  const [draft, setDraft] = useState<VoiceDraftLike | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [onTranscript, setOnTranscript] = useState<((text: string) => void) | null>(null);

  const open = useCallback((handler: ((text: string) => void) | null) => {
    setDraft(null);
    setErrorMessage(null);
    setOnTranscript(() => handler);
    setFlowState('requesting_permission');
    setIsVoiceCaptureOpen(true);
  }, []);
  // Takes no argument, because it is also used directly as a press handler.
  const openVoiceCapture = useCallback(() => open(null), [open]);

  const closeVoiceCapture = useCallback(() => {
    setIsVoiceCaptureOpen(false);
    setOnTranscript(null);
    setFlowState('idle');
    setDraft(null);
    setErrorMessage(null);
  }, []);

  const value = useMemo<VoiceCaptureContextValue>(
    () => ({
      isVoiceCaptureOpen,
      flowState,
      draft,
      errorMessage,
      openVoiceCapture,
      openVoiceCommand: open,
      onTranscript,
      closeVoiceCapture,
      setFlowState,
      setDraft,
      setErrorMessage,
    }),
    [closeVoiceCapture, draft, errorMessage, flowState, isVoiceCaptureOpen, onTranscript, open, openVoiceCapture]
  );

  return <VoiceCaptureContext.Provider value={value}>{children}</VoiceCaptureContext.Provider>;
}

export function useVoiceCapture(): VoiceCaptureContextValue {
  const context = useContext(VoiceCaptureContext);
  if (!context) {
    throw new Error('useVoiceCapture must be used within a VoiceCaptureProvider');
  }
  return context;
}

export function useOptionalVoiceCapture(): VoiceCaptureContextValue | undefined {
  return useContext(VoiceCaptureContext);
}
