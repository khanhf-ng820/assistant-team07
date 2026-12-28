export type NotificationSourceId =
  | 'momo'
  | 'vietcombank'
  | 'techcombank'
  | 'mbbank'
  | 'bidv'
  | 'vpbank'
  | 'acb';

export interface NotificationSourceConfig {
  readonly id: NotificationSourceId;
  readonly packageName: string;
  readonly displayName: string;
  readonly defaultEnabled: boolean;
}

/**
 * Verified v1 retail Android package IDs for MoMo and 6 Vietnamese banks.
 * See docs/research/android-notification-expense-capture.md.
 */
export const NOTIFICATION_CAPTURE_SOURCES: readonly NotificationSourceConfig[] = [
  {
    id: 'momo',
    packageName: 'com.mservice.momotransfer',
    displayName: 'MoMo',
    defaultEnabled: true,
  },
  {
    id: 'vietcombank',
    packageName: 'com.VCB',
    displayName: 'Vietcombank',
    defaultEnabled: true,
  },
  {
    id: 'techcombank',
    packageName: 'vn.com.techcombank.bb.app',
    displayName: 'Techcombank Mobile',
    defaultEnabled: true,
  },
  {
    id: 'mbbank',
    packageName: 'com.mbmobile',
    displayName: 'MB Bank',
    defaultEnabled: true,
  },
  {
    id: 'bidv',
    packageName: 'com.vnpay.bidv',
    displayName: 'BIDV SmartBanking',
    defaultEnabled: true,
  },
  {
    id: 'vpbank',
    packageName: 'com.vnpay.vpbankonline',
    displayName: 'VPBank NEO',
    defaultEnabled: true,
  },
  {
    id: 'acb',
    packageName: 'mobile.acb.com.vn',
    displayName: 'ACB ONE',
    defaultEnabled: true,
  },
];

export const NOTIFICATION_CAPTURE_SOURCE_BY_PACKAGE: ReadonlyMap<string, NotificationSourceConfig> =
  new Map(NOTIFICATION_CAPTURE_SOURCES.map((source) => [source.packageName, source]));

export const DEFAULT_ENABLED_PACKAGES: readonly string[] = NOTIFICATION_CAPTURE_SOURCES.filter(
  (source) => source.defaultEnabled
).map((source) => source.packageName);

export function getNotificationSourceByPackage(
  packageName: string
): NotificationSourceConfig | undefined {
  return NOTIFICATION_CAPTURE_SOURCE_BY_PACKAGE.get(packageName);
}
