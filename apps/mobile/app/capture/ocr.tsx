import { CameraView, useCameraPermissions } from 'expo-camera';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync, UIImagePickerPreferredAssetRepresentationMode } from 'expo-image-picker';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Image, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ReceiptOcrDraft } from '../../src/api/contracts';
import { isApiError } from '../../src/api/errors';
import { useAuth } from '../../src/auth/AuthContext';
import { Button } from '../../src/components/Button';
import { AppIcon } from '../../src/components/AppIcon';
import { PiggyMascot } from '../../src/components/PiggyIllustration';
import { PressableScale } from '../../src/components/PressableScale';
import { Header } from '../../src/components/Header';
import { AiConfirmationModal } from '../../src/components/ai-confirmation/AiConfirmationModal';
import { useLedger } from '../../src/context/LedgerContext';
import { formatVnd } from '../../src/format';
import { radius, spacing, typography } from '../../src/theme';
import { useComponentColors, useThemeMode, useThemedStyles } from '../../src/context/ThemeContext';
import { fromReceiptOcrDraft, type AiExpenseDraft } from '../../src/types/aiDraft';
import { CATEGORIES, formatVietnameseDate } from '../../src/types/transaction';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_BASE64_CHARS = 4 * Math.ceil(MAX_IMAGE_BYTES / 3);
const MAX_RESIZED_EDGE = 2400;

function removeTemporaryImage(uri: string | null) {
  if (!uri || !uri.startsWith(`${Paths.cache.uri.replace(/\/$/, '')}/`)) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // A cache file may already have been released by the operating system.
  }
}

function DraftResult({
  documentType,
  draft,
}: {
  documentType: ReceiptOcrDraft['document_type'];
  draft: AiExpenseDraft;
}) {
  const styles = useThemedStyles(makeStyles);
  const documentLabels = { receipt: 'Hóa đơn', bank_transfer: 'Chuyển khoản' };
  const date = formatVietnameseDate(draft.date);
  const fields = [
    ['Loại ảnh', documentType ? documentLabels[documentType] : null],
    ['Người bán', draft.merchant],
    ['Nội dung', draft.note || null],
    ['Danh mục', draft.categoryId ? CATEGORIES[draft.categoryId].name : null],
    ['Thời gian', draft.time ? `${date} ${draft.time}` : date],
  ];

  return (
    <View style={styles.result}>
      <Text accessibilityRole="header" style={styles.resultHeading}>Bản nháp từ ảnh</Text>
      <Text style={styles.detail}>Kiểm tra kết quả đọc ảnh trước khi ghi giao dịch.</Text>
      <Text style={styles.amount}>{draft.amount === null ? 'Chưa rõ số tiền' : formatVnd(draft.amount)}</Text>
      {draft.amount !== null && draft.uncertainFields?.includes('Số tiền') ? (
        <Text style={styles.detail}>Cần kiểm tra lại số tiền trên ảnh.</Text>
      ) : null}
      {fields.map(([label, value]) => (
        <View key={label} style={styles.field}>
          <Text style={styles.fieldLabel}>{label}</Text>
          <Text style={styles.fieldValue}>{value ?? 'Chưa rõ'}</Text>
        </View>
      ))}
    </View>
  );
}

export default function ReceiptCaptureScreen() {
  const colors = useComponentColors();
  const { palette } = useThemeMode();
  const styles = useThemedStyles(makeStyles);
  const scannerBackground = palette.scannerBackground;
  const router = useRouter();
  const { apiClient } = useAuth();
  const { openManualEntry } = useLedger();
  const [permission, requestPermission] = useCameraPermissions();
  const [cameraOpen, setCameraOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [draft, setDraft] = useState<{
    documentType: ReceiptOcrDraft['document_type'];
    review: AiExpenseDraft;
    isReviewOpen: boolean;
  } | null>(null);
  const [busy, setBusy] = useState<'photo' | 'ocr' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const camera = useRef<CameraView>(null);
  const activeTask = useRef<AbortController | null>(null);
  const photoRef = useRef<string | null>(null);
  const sweep = useRef(new Animated.Value(0)).current;

  function setSelectedImage(uri: string | null) {
    if (photoRef.current !== uri) removeTemporaryImage(photoRef.current);
    photoRef.current = uri;
    setPhoto(uri);
  }

  useFocusEffect(useCallback(() => {
    return () => {
      activeTask.current?.abort();
      activeTask.current = null;
      removeTemporaryImage(photoRef.current);
      photoRef.current = null;
      setPhoto(null);
      setDraft(null);
      setMessage(null);
      setBusy(null);
      setCameraOpen(false);
      setReady(false);
    };
  }, []));

  const showCamera = cameraOpen && !photo && !draft && !!permission?.granted;
  useEffect(() => {
    if (!showCamera) return;
    sweep.setValue(0);
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(sweep, { toValue: 1, duration: 1800, useNativeDriver: true }),
      Animated.timing(sweep, { toValue: 0, duration: 1800, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [showCamera, sweep]);

  async function perform(action: 'photo' | 'ocr', work: (signal: AbortSignal) => Promise<void>) {
    if (activeTask.current) return;
    const controller = new AbortController();
    activeTask.current = controller;
    setBusy(action);
    setMessage(null);
    try {
      await work(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setMessage(isApiError(error) ? error.userMessage : 'Không thể mở ảnh này. Hãy thử ảnh khác.');
      }
    } finally {
      if (activeTask.current === controller) {
        activeTask.current = null;
        setBusy(null);
      }
    }
  }

  function openCamera() {
    void perform('photo', async (signal) => {
      const access = permission?.granted ? permission : await requestPermission();
      if (signal.aborted) return;
      if (!access.granted) {
        setMessage('Bạn có thể cấp quyền camera hoặc chọn ảnh từ thư viện.');
        return;
      }
      setReady(false);
      setCameraOpen(true);
    });
  }

  function selectPhoto(acquire: () => Promise<string | null>) {
    void perform('photo', async (signal) => {
      const uri = await acquire();
      if (!uri) return;
      if (signal.aborted) {
        removeTemporaryImage(uri);
        return;
      }
      setCameraOpen(false);
      setReady(false);
      setSelectedImage(uri);
    });
  }

  function readPhoto() {
    if (!photo) return;
    void perform('ocr', async (signal) => {
      let file = new File(photo);
      if (!file.exists || !file.size) {
        setMessage('Không thể mở ảnh này. Hãy thử ảnh khác.');
        return;
      }
      let resizedUri: string | null = null;
      let encoded: string;
      try {
        if (file.size > MAX_IMAGE_BYTES) {
          const { width, height } = await Image.getSize(photo);
          if (signal.aborted) return;
          const context = ImageManipulator.manipulate(photo);
          if (Math.max(width, height) > MAX_RESIZED_EDGE) {
            context.resize(width >= height
              ? { width: MAX_RESIZED_EDGE, height: null }
              : { width: null, height: MAX_RESIZED_EDGE });
          }
          const resized = await context.renderAsync();
          if (signal.aborted) return;
          const result = await resized.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
          resizedUri = result.uri;
          file = new File(resizedUri);
        }
        if (signal.aborted) return;
        if (!file.exists || !file.size || file.size > MAX_IMAGE_BYTES) {
          setMessage('Không thể chuẩn bị ảnh dưới 5 MB. Hãy thử ảnh khác.');
          return;
        }
        encoded = await file.base64();
      } finally {
        removeTemporaryImage(resizedUri);
      }
      if (signal.aborted) return;
      if (encoded.length > MAX_BASE64_CHARS) {
        setMessage('Ảnh phải có dung lượng tối đa 5 MB.');
        return;
      }
      const result = await apiClient.extractReceipt(encoded, { signal });
      if (signal.aborted) return;
      setSelectedImage(null);
      setDraft({
        documentType: result.document_type,
        review: fromReceiptOcrDraft(result),
        isReviewOpen: true,
      });
    });
  }

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: scannerBackground }]}>
      <Header
        title="Quét hóa đơn"
        onBack={() => router.canGoBack() ? router.back() : router.replace('/')}
        style={{ backgroundColor: scannerBackground }}
      />
      <ScrollView contentContainerStyle={styles.content}>
        {draft ? (
          <>
            <DraftResult documentType={draft.documentType} draft={draft.review} />
            <Button title="Kiểm tra và xác nhận" onPress={() => {
              setDraft((current) => current && { ...current, isReviewOpen: true });
            }} />
            <Button title="Quét ảnh khác" variant="outline" onPress={() => setDraft(null)} />
          </>
        ) : (
          <>
            {!photo ? (
              <View style={styles.scanHint}>
                <PiggyMascot size={44} />
                <View style={styles.scanHintText}>
                  <Text style={styles.hintTitle}>Đặt hóa đơn vào trong khung quét</Text>
                  <Text style={styles.detail}>Chụp hóa đơn hoặc chọn ảnh chuyển khoản.</Text>
                </View>
              </View>
            ) : null}
            <View style={styles.viewfinder}>
              {photo ? (
                <Image accessibilityLabel="Ảnh đã chọn" source={{ uri: photo }} resizeMode="contain" style={styles.image} />
              ) : (
                <>
                  {showCamera ? (
                    <CameraView
                      ref={camera}
                      facing="back"
                      onCameraReady={() => setReady(true)}
                      onMountError={() => {
                        setCameraOpen(false);
                        setReady(false);
                        setMessage('Camera chưa sẵn sàng. Bạn có thể chọn ảnh từ thư viện.');
                      }}
                      style={StyleSheet.absoluteFill}
                    />
                  ) : null}
                  <View style={styles.guide} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    {showCamera ? (
                      <Animated.View style={[styles.scanLine, {
                        transform: [{ translateY: sweep.interpolate({ inputRange: [0, 1], outputRange: [10, 240] }) }],
                      }]} />
                    ) : <View style={styles.staticScanLine} />}
                  </View>
                </>
              )}
            </View>
            {message ? <Text accessibilityRole="alert" style={styles.message}>{message}</Text> : null}
            {photo ? (
              <>
                <Text style={styles.detail}>Ảnh sẽ được gửi đến Google Gemini để đọc thông tin.</Text>
                <Button title={busy === 'ocr' ? 'Đang đọc ảnh…' : 'Đọc ảnh bằng AI'} onPress={readPhoto} disabled={!!busy} loading={busy === 'ocr'} />
                {message ? (
                  <Button title="Nhập thủ công" variant="outline" onPress={() => openManualEntry()} />
                ) : null}
                <Button title="Bỏ ảnh" variant="outline" disabled={!!busy} onPress={() => {
                  setSelectedImage(null);
                  setMessage(null);
                }} />
              </>
            ) : (
              <>
                <View style={styles.cameraActions}>
                  <PressableScale accessibilityRole="button" accessibilityLabel="Chọn ảnh từ thư viện" disabled={!!busy} onPress={() => {
                    selectPhoto(async () => {
                      const picked = await launchImageLibraryAsync({
                        mediaTypes: ['images'],
                        quality: 0.9,
                        preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Compatible,
                      });
                      return picked.canceled ? null : picked.assets[0]?.uri ?? null;
                    });
                  }} style={styles.galleryAction}>
                    <View style={styles.galleryIcon}><AppIcon name="image" color={colors.text} size={23} /></View>
                    <Text style={styles.actionLabel}>Thư viện</Text>
                  </PressableScale>
                  <PressableScale accessibilityRole="button" accessibilityLabel={showCamera ? 'Chụp ảnh' : 'Mở camera'} disabled={!!busy || (showCamera && !ready)} onPress={() => {
                    if (!showCamera) { void openCamera(); return; }
                    selectPhoto(async () => (await camera.current?.takePictureAsync({ quality: 0.85 }))?.uri ?? null);
                  }} style={styles.shutterAction}>
                    <View style={styles.shutterOuter}><View style={styles.shutterInner}>{!showCamera ? <AppIcon name="camera" color={palette.scannerShutterIcon} size={24} /> : null}</View></View>
                    <Text style={styles.actionLabel}>{showCamera ? 'Chụp ảnh' : 'Mở camera'}</Text>
                  </PressableScale>
                  <View style={styles.galleryAction} />
                </View>
                {permission && !permission.granted && !permission.canAskAgain ? (
                  <Button title="Mở cài đặt quyền" variant="outline" onPress={() => void Linking.openSettings()} />
                ) : null}
              </>
            )}
          </>
        )}
      </ScrollView>
      {draft ? (
        <AiConfirmationModal
          draft={draft.review}
          visible={draft.isReviewOpen}
          onClose={() => setDraft((current) => current && { ...current, isReviewOpen: false })}
          onDraftChange={(review) => setDraft((current) => current && { ...current, review })}
          onNavigateToStats={() => router.replace('/stats')}
        />
      ) : null}
    </SafeAreaView>
  );
}

const makeStyles = (colors: ReturnType<typeof useComponentColors>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.md },
  detail: { ...typography.body, color: colors.muted },
  scanHint: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  scanHintText: { flex: 1, gap: 2 },
  hintTitle: { ...typography.bodyBold, color: colors.text, fontSize: 13 },
  viewfinder: {
    height: 310, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.scannerViewfinder,
    alignItems: 'center', justifyContent: 'center',
  },
  image: { width: '100%', height: '100%' },
  guide: { width: '86%', height: 258, borderColor: colors.primary, borderWidth: 1, borderRadius: radius.md },
  scanLine: { height: 2, marginHorizontal: spacing.sm, backgroundColor: colors.primary },
  staticScanLine: { height: 1, backgroundColor: colors.primary, opacity: 0.65, position: 'absolute', top: '50%', left: 10, right: 10 },
  cameraActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16, paddingTop: 10 },
  galleryAction: { width: 78, alignItems: 'center', gap: 8, minHeight: 48 },
  galleryIcon: { width: 48, height: 48, borderRadius: 12, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  shutterAction: { alignItems: 'center', gap: 8, minWidth: 76 },
  shutterOuter: { width: 66, height: 66, borderRadius: 33, borderWidth: 2, borderColor: colors.scannerShutterBorder, padding: 4, alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: '100%', height: '100%', borderRadius: 30, backgroundColor: colors.scannerShutterFill, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { ...typography.captionBold, color: colors.text, textAlign: 'center' },
  message: { ...typography.body, color: colors.text, backgroundColor: colors.surface, padding: spacing.md },
  result: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md },
  resultHeading: { ...typography.heading, color: colors.text },
  amount: { ...typography.heading, color: colors.primary },
  field: { gap: spacing.xs },
  fieldLabel: { ...typography.bodyBold, color: colors.text },
  fieldValue: { ...typography.body, color: colors.muted },
});
