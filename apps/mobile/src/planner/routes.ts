/** Screens the assistant can open. The server's `ChatRoute` lists the same ones (checked by a test). */
export const ROUTE_LABELS = {
  '/transport': 'Tìm đường tiết kiệm',
  '/reports': 'Báo cáo',
  '/transactions': 'Lịch sử giao dịch',
  '/calendar-detail': 'Lịch chi tiêu',
  '/habits': 'Thói quen',
  '/plans': 'Chi tiêu tương lai',
  '/savings': 'Tiết kiệm',
  '/profile': 'Hồ sơ',
  '/auto-capture': 'Tự động ghi đơn Shopee',
  '/notifications': 'Thông báo',
  '/capture/ocr': 'Quét hóa đơn',
  '/capture/voice': 'Nhập bằng giọng nói',
  '/stats': 'Thống kê',
} as const;

export type AppRoute = keyof typeof ROUTE_LABELS;

export interface NavigateAction {
  readonly type: 'navigate';
  readonly route: AppRoute;
  readonly label: string;
  readonly destination?: string;
}

export function openScreen(route: AppRoute, destination?: string): NavigateAction {
  return { type: 'navigate', route, label: ROUTE_LABELS[route], ...(destination ? { destination } : {}) };
}
