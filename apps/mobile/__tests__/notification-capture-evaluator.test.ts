import {
  DEFAULT_DEDUP_WINDOW_MS,
  DEFAULT_ENABLED_PACKAGES,
  NOTIFICATION_CAPTURE_SOURCES,
  TRAY_MAX_ITEMS,
  TRAY_RETENTION_MS,
  clearNotificationCaptureTray,
  createEmptyNotificationCaptureTray,
  evaluateNotificationCapture,
  getNotificationSourceByPackage,
  removeNotificationCaptureDraft,
} from '../src/notifications/capture';

// Pinned clock: 2026-12-27 09:15:00 Asia/Ho_Chi_Minh (02:15:00 UTC)
const BASE_POST_TIME = Date.UTC(2026, 11, 27, 2, 15, 0);

describe('Notification Capture evaluator (Seam 1)', () => {
  describe('allowlist registry and MoMo expense capture', () => {
    it('defines all 7 v1 sources with exact verified Android package IDs', () => {
      expect(NOTIFICATION_CAPTURE_SOURCES).toHaveLength(7);
      expect(NOTIFICATION_CAPTURE_SOURCES.map((source) => [source.id, source.packageName, source.displayName])).toEqual([
        ['momo', 'com.mservice.momotransfer', 'MoMo'],
        ['vietcombank', 'com.VCB', 'Vietcombank'],
        ['techcombank', 'vn.com.techcombank.bb.app', 'Techcombank Mobile'],
        ['mbbank', 'com.mbmobile', 'MB Bank'],
        ['bidv', 'com.vnpay.bidv', 'BIDV SmartBanking'],
        ['vpbank', 'com.vnpay.vpbankonline', 'VPBank NEO'],
        ['acb', 'mobile.acb.com.vn', 'ACB ONE'],
      ]);
      expect(DEFAULT_ENABLED_PACKAGES).toEqual([
        'com.mservice.momotransfer',
        'com.VCB',
        'vn.com.techcombank.bb.app',
        'com.mbmobile',
        'com.vnpay.bidv',
        'com.vnpay.vpbankonline',
        'mobile.acb.com.vn',
      ]);
      expect(getNotificationSourceByPackage('com.mservice.momotransfer')?.displayName).toBe('MoMo');
      expect(getNotificationSourceByPackage('vn.com.techcombank.mobile')).toBeUndefined();
    });

    it('captures a qualifying MoMo expense notification into a local Capture Draft', () => {
      const result = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee. Số dư ví: 1.250.000đ',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      expect(result.status).toBe('captured');
      if (result.status !== 'captured') return;

      expect(result.draft.sourceId).toBe('momo');
      expect(result.draft.sourceLabel).toBe('MoMo');
      expect(result.draft.packageName).toBe('com.mservice.momotransfer');
      expect(result.draft.kind).toBe('expense');
      expect(result.draft.amount).toBe(45000);
      expect(result.draft.note).toBe('Highlands Coffee');
      expect(result.draft.date).toBe('2026-12-27');
      expect(result.draft.time).toBe('09:15');
      expect(result.draft.postTime).toBe(BASE_POST_TIME);
      expect(result.draft.idempotency_key).toMatch(/^notif-momo-[0-9a-f]{16}$/);
      expect(result.draft.draftId).toBe(result.draft.idempotency_key);
      expect(result.tray.items).toHaveLength(1);
    });

    it('ignores non-allowlisted packages including legacy erroneous Techcombank package', () => {
      for (const packageName of ['com.whatsapp', 'vn.com.techcombank.mobile']) {
        const result = evaluateNotificationCapture(
          {
            packageName,
            title: 'Thanh toán',
            text: 'Bạn đã thanh toán -50.000đ tại Canteen',
            postTime: BASE_POST_TIME,
          },
          {
            enabledPackages: new Set([...DEFAULT_ENABLED_PACKAGES, packageName]),
            tray: createEmptyNotificationCaptureTray(),
            nowMs: BASE_POST_TIME,
          }
        );

        expect(result.status).toBe('ignored');
        if (result.status === 'ignored') {
          expect(result.reason).toBe('not_allowlisted');
        }
        expect(result.tray.items).toHaveLength(0);
      }
    });

    it('ignores allowlisted sources that the student has disabled', () => {
      const result = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: ['com.VCB'],
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      expect(result.status).toBe('ignored');
      if (result.status === 'ignored') {
        expect(result.reason).toBe('source_disabled');
      }
      expect(result.tray.items).toHaveLength(0);
    });
  });

  describe('remaining 6 v1 sources, bigText, and balance disambiguation', () => {
    it.each([
      {
        sourceId: 'vietcombank',
        packageName: 'com.VCB',
        sourceLabel: 'Vietcombank',
        title: 'Biến động số dư',
        text: 'TK 1012345678 -55,000 VND lúc 09:15. SD: 2,400,000 VND. ND: Circle K Thu Duc',
        expectedAmount: 55000,
        expectedNote: 'Circle K Thu Duc',
      },
      {
        sourceId: 'techcombank',
        packageName: 'vn.com.techcombank.bb.app',
        sourceLabel: 'Techcombank Mobile',
        title: 'Techcombank',
        text: 'Bạn đã chuyển tiền -120.000đ đến NHA SACH FAHASA. Số dư khả dụng: 980.000đ',
        expectedAmount: 120000,
        expectedNote: 'NHA SACH FAHASA',
      },
      {
        sourceId: 'mbbank',
        packageName: 'com.mbmobile',
        sourceLabel: 'MB Bank',
        title: 'Thông báo biến động',
        text: 'GD: -35,000VND. Số dư hiện tại: 5,100,000VND. ND: Com tam ba ghien',
        expectedAmount: 35000,
        expectedNote: 'Com tam ba ghien',
      },
      {
        sourceId: 'bidv',
        packageName: 'com.vnpay.bidv',
        sourceLabel: 'BIDV SmartBanking',
        title: 'Biến động số dư',
        text: 'Tài khoản bị trừ 1.250.000 VNĐ. SD 3.500.000 VNĐ. Nội dung: Thanh toan tien phong tro',
        expectedAmount: 1250000,
        expectedNote: 'Thanh toan tien phong tro',
      },
      {
        sourceId: 'vpbank',
        packageName: 'com.vnpay.vpbankonline',
        sourceLabel: 'VPBank NEO',
        title: 'VPBank NEO',
        text: 'Ghi nợ 89.000đ tại Ministop. Số dư: 1.000.000đ',
        expectedAmount: 89000,
        expectedNote: 'Ministop',
      },
      {
        sourceId: 'acb',
        packageName: 'mobile.acb.com.vn',
        sourceLabel: 'ACB ONE',
        title: 'ACB ONE',
        text: 'Tài khoản đã thanh toán 60.000đ tại Banh Mi Huynh Hoa. SD: 720.000đ',
        expectedAmount: 60000,
        expectedNote: 'Banh Mi Huynh Hoa',
      },
    ])(
      'parses $sourceLabel expense notification and ignores balance figures',
      ({ sourceId, packageName, sourceLabel, title, text, expectedAmount, expectedNote }) => {
        const result = evaluateNotificationCapture(
          {
            packageName,
            title,
            text,
            postTime: BASE_POST_TIME,
          },
          {
            enabledPackages: DEFAULT_ENABLED_PACKAGES,
            tray: createEmptyNotificationCaptureTray(),
            nowMs: BASE_POST_TIME,
          }
        );

        expect(result.status).toBe('captured');
        if (result.status !== 'captured') return;

        expect(result.draft.sourceId).toBe(sourceId);
        expect(result.draft.sourceLabel).toBe(sourceLabel);
        expect(result.draft.packageName).toBe(packageName);
        expect(result.draft.amount).toBe(expectedAmount);
        expect(result.draft.note).toBe(expectedNote);
        expect(result.draft.kind).toBe('expense');
      }
    );

    it('prefers bigText over truncated text when bigText is non-blank', () => {
      const result = evaluateNotificationCapture(
        {
          packageName: 'com.VCB',
          title: 'Biến động số dư',
          text: 'TK 1012345678 -...',
          bigText: 'TK 1012345678 -75.000 VND. SD: 1.900.000 VND. ND: Phuc Long Coffee',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      expect(result.status).toBe('captured');
      if (result.status !== 'captured') return;

      expect(result.draft.amount).toBe(75000);
      expect(result.draft.note).toBe('Phuc Long Coffee');
    });
  });

  describe('negative filters and input bounds', () => {
    it.each([
      {
        label: 'OTP verification code',
        packageName: 'com.VCB',
        title: 'Mã xác thực OTP',
        text: 'Mã OTP của bạn là 482910 cho giao dịch 50.000đ. Không chia sẻ mã cho bất kỳ ai.',
      },
      {
        label: 'SmartOTP alert',
        packageName: 'com.mbmobile',
        title: 'Digital OTP',
        text: 'Mã SmartOTP xác nhận chuyển tiền 100.000đ: 773311',
      },
      {
        label: 'promotion voucher banner',
        packageName: 'com.mservice.momotransfer',
        title: 'Ưu đãi cuối tuần!',
        text: 'Khuyến mãi thanh toán - giảm ngay 50.000đ với voucher MOMO50 tại Highlands Coffee',
      },
      {
        label: 'gift promotion banner mentioning payment',
        packageName: 'com.mservice.momotransfer',
        title: 'Quà tặng hấp dẫn',
        text: 'Quà tặng 50.000đ cho bạn mới khi thanh toán qua MoMo',
      },
      {
        label: 'promotion suffix after merchant clause without negative sign',
        packageName: 'com.mservice.momotransfer',
        title: 'Thanh toán ngay',
        text: 'Thanh toán 50.000đ tại Highlands Coffee để nhận ưu đãi voucher giảm ngay',
      },
      {
        label: 'login security alert',
        packageName: 'vn.com.techcombank.bb.app',
        title: 'Cảnh báo bảo mật',
        text: 'Phát hiện đăng nhập trên thiết bị mới lúc 09:15. Đổi mật khẩu ngay nếu không phải bạn.',
      },
      {
        label: 'money-in credit with plus sign',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'TK 1012345678 +500.000 VND lúc 09:15. SD: 3.000.000 VND. ND: Chuyen tien an trua',
      },
      {
        label: 'money-in credit with Vietnamese verb',
        packageName: 'com.mservice.momotransfer',
        title: 'Nhận tiền thành công',
        text: 'Bạn vừa nhận được 200.000đ từ NGUYEN VAN A. Số dư ví: 1.500.000đ',
      },
      {
        label: 'ghi co income',
        packageName: 'com.vnpay.bidv',
        title: 'Biến động số dư',
        text: 'Tài khoản ghi có 1.000.000 VNĐ. ND: Hoc bong HK1',
      },
      {
        label: 'zero amount',
        packageName: 'com.mservice.momotransfer',
        title: 'Thanh toán thành công',
        text: 'Bạn vừa thanh toán -0đ tại Test Merchant',
      },
      {
        label: 'fractional USD currency',
        packageName: 'com.VCB',
        title: 'Thanh toán thẻ quốc tế',
        text: 'Bạn đã thanh toán 12.50 USD tại App Store',
      },
      {
        label: 'bare account number without currency or negative sign',
        packageName: 'com.mbmobile',
        title: 'Thông báo tài khoản',
        text: 'Tài khoản thanh toán 0987654321 đã được cập nhật',
      },
      {
        label: 'signed fractional amount instead of backtracking to integer prefix',
        packageName: 'com.mservice.momotransfer',
        title: 'Thanh toán thành công',
        text: 'Bạn đã thanh toán -12.50đ tại Merchant',
      },
      {
        label: 'signed USD currency',
        packageName: 'com.VCB',
        title: 'Thanh toán thẻ quốc tế',
        text: 'Bạn đã thanh toán -50 USD tại App Store',
      },
      {
        label: 'signed EUR currency',
        packageName: 'com.VCB',
        title: 'Thanh toán thẻ quốc tế',
        text: 'Bạn đã thanh toán -20 EUR tại App Store',
      },
    ])('ignores $label', ({ packageName, title, text }) => {
      const result = evaluateNotificationCapture(
        {
          packageName,
          title,
          text,
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      expect(result.status).toBe('ignored');
      if (result.status === 'ignored') {
        expect(result.reason).toBe('not_expense');
      }
      expect(result.tray.items).toHaveLength(0);
    });

    it('truncates oversized notification payloads before parsing', () => {
      const filler = 'x'.repeat(2500);
      const result = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán',
          text: `${filler} -99.000đ tại Hidden Tail`,
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      expect(result.status).toBe('ignored');
      if (result.status === 'ignored') {
        expect(result.reason).toBe('not_expense');
      }
    });

    it('applies OTP filtering and amount extraction to the same bounded text when title fills the limit', () => {
      const result = evaluateNotificationCapture(
        {
          packageName: 'com.VCB',
          title: 'x'.repeat(2000),
          text: 'Mã OTP xác nhận thanh toán -50.000đ: 123456',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      expect(result.status).toBe('ignored');
      if (result.status === 'ignored') {
        expect(result.reason).toBe('not_expense');
      }
    });

    it('does not falsely ignore expenses containing +84 phone numbers or +1 notes', () => {
      const result = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Quan com combo +1. LH +84901234567',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      expect(result.status).toBe('captured');
      if (result.status !== 'captured') return;

      expect(result.draft.amount).toBe(45000);
    });

    it('captures genuine currency-free negative debit formats', () => {
      const result = evaluateNotificationCapture(
        {
          packageName: 'com.mbmobile',
          title: 'Biến động số dư',
          text: 'GD: -50.000',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      expect(result.status).toBe('captured');
      if (result.status !== 'captured') return;

      expect(result.draft.amount).toBe(50000);
    });

    it.each([
      {
        label: 'gift memo after Nội dung:',
        text: 'Bạn vừa thanh toán -100.000đ tại Fahasa. Nội dung: mua quà tặng',
      },
      {
        label: 'gift merchant after tại',
        text: 'Bạn vừa thanh toán -100.000đ tại Cửa hàng Quà Tặng ABC',
      },
    ])('does not reject completed debit when promo keyword appears in $label', ({ text }) => {
      const result = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text,
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      expect(result.status).toBe('captured');
      if (result.status !== 'captured') return;

      expect(result.draft.amount).toBe(100000);
    });
  });

  describe('category heuristic and Khác fallback', () => {
    it.each([
      {
        text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
        expectedCategory: 'food',
        expectedLabel: 'Ăn uống',
      },
      {
        text: 'Bạn vừa thanh toán -62.000đ tại GrabFood',
        expectedCategory: 'food',
        expectedLabel: 'Ăn uống',
      },
      {
        text: 'Bạn vừa thanh toán -58.000đ tại ShopeeFood',
        expectedCategory: 'food',
        expectedLabel: 'Ăn uống',
      },
      {
        text: 'Bạn vừa thanh toán -25.000đ tại GrabBike',
        expectedCategory: 'transport',
        expectedLabel: 'Di chuyển',
      },
      {
        text: 'Bạn vừa thanh toán -199.000đ tại ShopeePay',
        expectedCategory: 'shopping',
        expectedLabel: 'Mua sắm',
      },
      {
        text: 'Bạn vừa thanh toán -120.000đ tại EVN Tien dien',
        expectedCategory: 'bills',
        expectedLabel: 'Hóa đơn',
      },
      {
        text: 'Bạn vừa thanh toán -145.000đ tại Nha sach Fahasa',
        expectedCategory: 'education',
        expectedLabel: 'Học tập',
      },
      {
        text: 'Bạn vừa thanh toán -95.000đ tại CGV Cinemas',
        expectedCategory: 'entertainment',
        expectedLabel: 'Giải trí',
      },
      {
        text: 'Bạn vừa thanh toán -70.000đ tại Nguyen Van Minh',
        expectedCategory: 'other',
        expectedLabel: 'Khác',
      },
    ])(
      'maps "$text" to $expectedCategory ($expectedLabel)',
      ({ text, expectedCategory, expectedLabel }) => {
        const result = evaluateNotificationCapture(
          {
            packageName: 'com.mservice.momotransfer',
            title: 'Thanh toán thành công',
            text,
            postTime: BASE_POST_TIME,
          },
          {
            enabledPackages: DEFAULT_ENABLED_PACKAGES,
            tray: createEmptyNotificationCaptureTray(),
            nowMs: BASE_POST_TIME,
          }
        );

        expect(result.status).toBe('captured');
        if (result.status !== 'captured') return;

        expect(result.draft.category).toBe(expectedCategory);
        expect(result.draft.categoryLabel).toBe(expectedLabel);
      }
    );
  });

  describe('deduplication and deterministic idempotency keys', () => {
    it('suppresses reposted notifications matching (packageName, amount, normalizedText) within dedup window', () => {
      const first = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      expect(first.status).toBe('captured');
      const duplicate = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: '  thanh toán   thành công ',
          text: 'BẠN VỪA THANH TOÁN -45.000đ tại   Highlands Coffee',
          postTime: BASE_POST_TIME + DEFAULT_DEDUP_WINDOW_MS,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: first.tray,
          nowMs: BASE_POST_TIME + DEFAULT_DEDUP_WINDOW_MS,
        }
      );

      expect(duplicate.status).toBe('ignored');
      if (duplicate.status === 'ignored') {
        expect(duplicate.reason).toBe('duplicate');
      }
      expect(duplicate.tray.items).toHaveLength(1);
    });

    it('suppresses reposted notifications when only the balance clause changes', () => {
      const first = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee. Số dư ví: 1.500.000đ',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );
      expect(first.status).toBe('captured');

      const repost = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee. Số dư ví: 1.455.000đ',
          postTime: BASE_POST_TIME + 30_000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: first.tray,
          nowMs: BASE_POST_TIME + 30_000,
        }
      );

      expect(repost.status).toBe('ignored');
      if (repost.status === 'ignored') {
        expect(repost.reason).toBe('duplicate');
      }
      expect(repost.tray.items).toHaveLength(1);
    });

    it('suppresses delayed duplicate deliveries when postTimes are within the dedup window', () => {
      const first = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );
      expect(first.status).toBe('captured');

      const delayedRepost = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME + 119_000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: first.tray,
          nowMs: BASE_POST_TIME + 121_000,
        }
      );

      expect(delayedRepost.status).toBe('ignored');
      if (delayedRepost.status === 'ignored') {
        expect(delayedRepost.reason).toBe('duplicate');
      }
      expect(delayedRepost.tray.items).toHaveLength(1);
    });

    it('preserves fresh dedup fingerprints when an older out-of-order notification arrives', () => {
      const first = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );
      expect(first.status).toBe('captured');

      const olderOutOfOrder = evaluateNotificationCapture(
        {
          packageName: 'com.whatsapp',
          title: 'Old message',
          text: 'hello',
          postTime: BASE_POST_TIME - DEFAULT_DEDUP_WINDOW_MS - 60_000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: first.tray,
          nowMs: BASE_POST_TIME + 10_000,
        }
      );
      expect(olderOutOfOrder.status).toBe('ignored');

      const repost = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME + 20_000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: olderOutOfOrder.tray,
          nowMs: BASE_POST_TIME + 20_000,
        }
      );
      expect(repost.status).toBe('ignored');
      if (repost.status === 'ignored') {
        expect(repost.reason).toBe('duplicate');
      }
      expect(repost.tray.items).toHaveLength(1);
    });

    it('accepts identical notification after the dedup window has elapsed', () => {
      const first = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      const later = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME + DEFAULT_DEDUP_WINDOW_MS + 1,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: first.tray,
          nowMs: BASE_POST_TIME + DEFAULT_DEDUP_WINDOW_MS + 1,
        }
      );

      expect(later.status).toBe('captured');
      expect(later.tray.items).toHaveLength(2);
    });

    it('does not suppress notifications that differ in amount or packageName', () => {
      const first = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      const differentAmount = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -55.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME + 1000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: first.tray,
          nowMs: BASE_POST_TIME + 1000,
        }
      );
      expect(differentAmount.status).toBe('captured');

      const differentPackage = evaluateNotificationCapture(
        {
          packageName: 'com.VCB',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME + 2000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: differentAmount.tray,
          nowMs: BASE_POST_TIME + 2000,
        }
      );
      expect(differentPackage.status).toBe('captured');
      expect(differentPackage.tray.items).toHaveLength(3);
    });

    it('produces the exact same deterministic idempotency_key for identical retries', () => {
      const payload = {
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'TK 1012345678 -55,000 VND. ND: Circle K',
        postTime: BASE_POST_TIME,
      };
      const first = evaluateNotificationCapture(payload, {
        enabledPackages: DEFAULT_ENABLED_PACKAGES,
        tray: createEmptyNotificationCaptureTray(),
        nowMs: BASE_POST_TIME,
      });
      const replay = evaluateNotificationCapture(payload, {
        enabledPackages: DEFAULT_ENABLED_PACKAGES,
        tray: createEmptyNotificationCaptureTray(),
        nowMs: BASE_POST_TIME,
      });

      expect(first.status).toBe('captured');
      expect(replay.status).toBe('captured');
      if (first.status !== 'captured' || replay.status !== 'captured') return;

      expect(replay.draft.idempotency_key).toBe(first.draft.idempotency_key);
      expect(replay.draft.draftId).toBe(first.draft.draftId);
    });
  });

  describe('24-hour tray eviction and sign-out clearing', () => {
    it('retains drafts at exactly 24 hours and evicts them at 24 hours + 1ms', () => {
      const captured = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      expect(captured.status).toBe('captured');

      const atBoundary = evaluateNotificationCapture(
        {
          packageName: 'com.VCB',
          title: 'Biến động số dư',
          text: 'TK 1012345678 -55,000 VND. ND: Circle K',
          postTime: BASE_POST_TIME + TRAY_RETENTION_MS,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: captured.tray,
          nowMs: BASE_POST_TIME + TRAY_RETENTION_MS,
        }
      );
      expect(atBoundary.tray.items).toHaveLength(2);

      const pastBoundary = evaluateNotificationCapture(
        {
          packageName: 'com.mbmobile',
          title: 'Biến động số dư',
          text: 'GD: -30,000VND. ND: Com tam',
          postTime: BASE_POST_TIME + TRAY_RETENTION_MS + 1,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: atBoundary.tray,
          nowMs: BASE_POST_TIME + TRAY_RETENTION_MS + 1,
        }
      );
      expect(pastBoundary.tray.items).toHaveLength(2);
      expect(pastBoundary.tray.items.map((item) => item.sourceId)).toEqual(['mbbank', 'vietcombank']);
    });

    it('evicts the oldest draft when more than 20 items are captured', () => {
      let tray = createEmptyNotificationCaptureTray();
      const total = TRAY_MAX_ITEMS + 1;

      for (let i = 0; i < total; i += 1) {
        const result = evaluateNotificationCapture(
          {
            packageName: 'com.mservice.momotransfer',
            title: 'Thanh toán thành công',
            text: `Bạn vừa thanh toán -${(i + 1) * 1000}đ tại Merchant ${i + 1}`,
            postTime: BASE_POST_TIME + i * 1000,
          },
          {
            enabledPackages: DEFAULT_ENABLED_PACKAGES,
            tray,
            nowMs: BASE_POST_TIME + i * 1000,
          }
        );
        expect(result.status).toBe('captured');
        tray = result.tray;
      }

      expect(tray.items).toHaveLength(TRAY_MAX_ITEMS);
      // Newest-first: Merchant 21 (21,000đ) is first, Merchant 2 (2,000đ) is last, Merchant 1 is evicted.
      expect(tray.items[0].amount).toBe(21000);
      expect(tray.items[TRAY_MAX_ITEMS - 1].amount).toBe(2000);
    });

    it('removes a single draft while preserving dedup fingerprint within the window', () => {
      const first = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );

      expect(first.status).toBe('captured');
      if (first.status !== 'captured') return;

      const afterRemove = removeNotificationCaptureDraft(first.tray, first.draft.draftId);
      expect(afterRemove.items).toHaveLength(0);
      expect(afterRemove.recentFingerprints).toHaveLength(1);

      const repost = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME + 5000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: afterRemove,
          nowMs: BASE_POST_TIME + 5000,
        }
      );

      expect(repost.status).toBe('ignored');
      if (repost.status === 'ignored') {
        expect(repost.reason).toBe('duplicate');
      }
      expect(repost.tray.items).toHaveLength(0);
    });

    it('empties both drafts and dedup fingerprints on sign-out clear', () => {
      const populated = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );
      expect(populated.status).toBe('captured');
      expect(populated.tray.items).toHaveLength(1);
      expect(populated.tray.recentFingerprints).toHaveLength(1);

      const cleared = clearNotificationCaptureTray();
      expect(cleared.items).toEqual([]);
      expect(cleared.recentFingerprints).toEqual([]);

      // After clearing on sign-out, an immediate identical notification is evaluated against an empty tray.
      const captured = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME + 1000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: cleared,
          nowMs: BASE_POST_TIME + 1000,
        }
      );

      expect(captured.status).toBe('captured');
      expect(captured.tray.items).toHaveLength(1);
    });

    it('keeps newer drafts when an older notification arrives out of order with nowMs omitted', () => {
      const newer = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME + 10_000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
        }
      );
      expect(newer.status).toBe('captured');

      const older = evaluateNotificationCapture(
        {
          packageName: 'com.VCB',
          title: 'Biến động số dư',
          text: 'TK 1012345678 -55,000 VND. ND: Circle K',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: newer.tray,
        }
      );
      expect(older.status).toBe('captured');
      expect(older.tray.items).toHaveLength(2);
      expect(older.tray.items.map((item) => item.postTime)).toEqual([
        BASE_POST_TIME + 10_000,
        BASE_POST_TIME,
      ]);
    });

    it('evicts drafts whose capture time is ahead of an explicit backward clock rollback', () => {
      const captured = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: createEmptyNotificationCaptureTray(),
          nowMs: BASE_POST_TIME,
        }
      );
      expect(captured.status).toBe('captured');

      const afterRollback = evaluateNotificationCapture(
        {
          packageName: 'com.VCB',
          title: 'Biến động số dư',
          text: 'TK 1012345678 -55,000 VND. ND: Circle K',
          postTime: BASE_POST_TIME - 60_000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: captured.tray,
          nowMs: BASE_POST_TIME - 60_000,
        }
      );
      expect(afterRollback.status).toBe('captured');
      expect(afterRollback.tray.items.map((item) => item.sourceId)).toEqual(['vietcombank']);
    });
  });
});
