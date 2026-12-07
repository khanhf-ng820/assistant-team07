import type { TransportPoint } from '../api/contracts';

export interface TransportPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly point: TransportPoint;
}

export const TRANSPORT_PRESETS: readonly TransportPreset[] = [
  {
    id: 'khtn-cs1',
    label: 'ĐH KHTN CS1',
    subtitle: '227 Nguyễn Văn Cừ, Q.5',
    point: { lat: 10.7629, lng: 106.6822, label: 'ĐH KHTN CS1' },
  },
  {
    id: 'cv-23-9',
    label: 'Công viên 23/9',
    subtitle: 'Phạm Ngũ Lão, Q.1',
    point: { lat: 10.7689, lng: 106.6928, label: 'Công viên 23/9' },
  },
  {
    id: 'ben-thanh',
    label: 'Chợ Bến Thành',
    subtitle: 'Lê Lợi, Q.1',
    point: { lat: 10.7725, lng: 106.6980, label: 'Chợ Bến Thành' },
  },
  {
    id: 'metro-ben-thanh',
    label: 'Ga Metro Bến Thành',
    subtitle: 'Quách Thị Trang, Q.1',
    point: { lat: 10.7714, lng: 106.6985, label: 'Ga Metro Bến Thành' },
  },
  {
    id: 'ktx-khu-a',
    label: 'KTX Khu A ĐHQG',
    subtitle: 'Linh Trung, Thủ Đức',
    point: { lat: 10.8781, lng: 106.8063, label: 'KTX Khu A ĐHQG' },
  },
  {
    id: 'nvhsv',
    label: 'Làng ĐH Thủ Đức',
    subtitle: 'Nhà văn hóa Sinh viên',
    point: { lat: 10.8753, lng: 106.8007, label: 'Làng ĐH Thủ Đức' },
  },
];

export function parseCoordinateInput(
  latText: string,
  lngText: string,
  label?: string | null
): TransportPoint | null {
  const trimmedLat = latText.trim();
  const trimmedLng = lngText.trim();
  if (!trimmedLat || !trimmedLng) {
    return null;
  }
  const lat = Number(trimmedLat);
  const lng = Number(trimmedLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  const cleanLabel = label?.trim() || null;
  return { lat, lng, label: cleanLabel };
}
