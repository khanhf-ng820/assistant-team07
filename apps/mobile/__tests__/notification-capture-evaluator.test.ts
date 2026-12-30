import {
  DEFAULT_DEDUP_WINDOW_MS,
  DEFAULT_ENABLED_PACKAGES,
  FINGERPRINT_RETENTION_MULTIPLIER,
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
        label: 'promotion suffix after merchant clause with negative sign',
        packageName: 'com.mservice.momotransfer',
        title: 'Thanh toán ngay',
        text: 'Thanh toán -50.000đ tại Highlands Coffee để nhận ưu đãi voucher giảm ngay',
      },
      {
        label: 'giảm ngay promotion after merchant without completed-payment phrase',
        packageName: 'com.mservice.momotransfer',
        title: 'MoMo',
        text: 'Thanh toán 100.000đ tại Highlands giảm ngay 50%',
      },
      {
        label: 'voucher code promotion after merchant without completed-payment phrase',
        packageName: 'com.mservice.momotransfer',
        title: 'MoMo',
        text: 'Thanh toán 100.000đ tại Highlands, nhập mã voucher MOMO50',
      },
      {
        label: 'cashback promotion after merchant without completed-payment phrase',
        packageName: 'com.mservice.momotransfer',
        title: 'MoMo',
        text: 'Thanh toán 100.000đ tại Highlands hoàn tiền lên đến 20%',
      },
      {
        label: 'giảm ngay promotion after merchant on signed debit',
        packageName: 'com.mservice.momotransfer',
        title: 'MoMo',
        text: 'Thanh toán -100.000đ tại Highlands giảm ngay 50%',
      },
      {
        label: 'voucher code promotion after merchant on signed debit',
        packageName: 'com.mservice.momotransfer',
        title: 'MoMo',
        text: 'Thanh toán -100.000đ tại Highlands, nhập mã voucher MOMO50',
      },
      {
        label: 'cashback promotion after merchant on completed debit',
        packageName: 'com.mservice.momotransfer',
        title: 'MoMo',
        text: 'Bạn vừa thanh toán 100.000đ tại Highlands hoàn tiền lên đến 20%',
      },
      {
        label: 'Vietnamese để-prefixed promotion suffix after merchant on signed debit',
        packageName: 'com.mservice.momotransfer',
        title: 'MoMo',
        text: 'Đã thanh toán -50.000đ tại Shop để nhận ưu đãi 20%',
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
        label: 'incoming transfer phrased with chuyển đến tài khoản without negative sign',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'Chuyển đến tài khoản 0123456789 số tiền 500.000đ',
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
      {
        label: 'prefixed USD currency before signed amount',
        packageName: 'com.VCB',
        title: 'Thanh toán thẻ quốc tế',
        text: 'Bạn đã thanh toán USD -50 tại App Store',
      },
      {
        label: 'prefixed EUR currency before signed amount',
        packageName: 'com.VCB',
        title: 'Thanh toán thẻ quốc tế',
        text: 'Bạn đã thanh toán EUR -25 tại Store',
      },
      {
        label: 'punctuation-separated prefixed USD currency before signed amount',
        packageName: 'com.VCB',
        title: 'Thanh toán thẻ quốc tế',
        text: 'Bạn đã thanh toán USD:-50 tại App Store',
      },
      {
        label: 'reference code without VND amount',
        packageName: 'com.mservice.momotransfer',
        title: 'Thanh toán đơn hàng',
        text: 'Thanh toán đơn hàng DH-12345 tại Ministop',
      },
      {
        label: 'letter prefix before unmarked amount without debit verb',
        packageName: 'com.mservice.momotransfer',
        title: 'Thông báo',
        text: 'x50.000đ tại Ministop',
      },
      {
        label: 'failed payment notification',
        packageName: 'com.mservice.momotransfer',
        title: 'Thanh toán',
        text: 'Giao dịch thanh toán 50.000đ thất bại do không đủ số dư',
      },
      {
        label: 'unsuccessful payment with negative sign',
        packageName: 'com.mservice.momotransfer',
        title: 'Thanh toán',
        text: 'thanh toán không thành công -50.000đ tại Ministop',
      },
      {
        label: 'bill payment due request',
        packageName: 'com.VCB',
        title: 'Nhắc thanh toán',
        text: 'Yêu cầu thanh toán hóa đơn điện 350.000đ đến hạn ngày 30/12',
      },
      {
        label: 'unaccented declined payment',
        packageName: 'com.mservice.momotransfer',
        title: 'Thong bao',
        text: 'Giao dich thanh toan 50.000 VND bi tu choi',
      },
      {
        label: 'unaccented bill payment request due',
        packageName: 'com.VCB',
        title: 'Nhac thanh toan',
        text: 'Yeu cau thanh toan hoa don 200.000 VND den han',
      },
      {
        label: 'incoming transfer with trailing dash-space number in memo',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'Chuyển đến tài khoản 0123 số tiền 500.000đ. ND: tien nha - 12',
      },
      {
        label: 'unaccented den han bill reminder with dash-space before amount',
        packageName: 'com.VCB',
        title: 'Nhac thanh toan',
        text: 'Hoa don dien den han - 200.000 VND',
      },
      {
        label: 'unaccented den han thanh toan bill reminder with signed amount',
        packageName: 'com.VCB',
        title: 'Nhac thanh toan',
        text: 'Hoa don dien -200.000 VND den han thanh toan',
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

    function expectCapturedAmount({
      packageName,
      title,
      text,
      expectedAmount,
    }: {
      packageName: string;
      title: string;
      text: string;
      expectedAmount: number;
    }): void {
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

      expect(result.draft.amount).toBe(expectedAmount);
    }

    it.each([
      {
        label: 'order code DH-12345 before VND amount',
        packageName: 'com.mservice.momotransfer',
        title: 'Thanh toán đơn hàng',
        text: 'Thanh toán đơn hàng DH-12345 số tiền 50.000đ tại Ministop',
        expectedAmount: 50000,
      },
      {
        label: 'reference code FT-123456 before negative VND amount',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'Ref FT-123456 GD: -50,000VND',
        expectedAmount: 50000,
      },
    ])('ignores reference code and captures $label', expectCapturedAmount);

    it.each([
      {
        label: 'gift memo after Nội dung:',
        text: 'Bạn vừa thanh toán -100.000đ tại Fahasa. Nội dung: mua quà tặng',
      },
      {
        label: 'gift merchant after tại',
        text: 'Bạn vừa thanh toán -100.000đ tại Cửa hàng Quà Tặng ABC',
      },
      {
        label: 'unsigned completed debit with gift merchant after tại',
        text: 'Bạn vừa thanh toán 100.000đ tại Cửa hàng Quà Tặng ABC',
      },
    ])('does not reject completed debit when promo keyword appears in $label', ({ text }) => {
      expectCapturedAmount({
        packageName: 'com.mservice.momotransfer',
        title: 'Thanh toán thành công',
        text,
        expectedAmount: 100000,
      });
    });

    it.each([
      {
        label: 'Hotpot Story with VND amount',
        packageName: 'com.mservice.momotransfer',
        title: 'Thanh toán thành công',
        text: 'Bạn đã thanh toán 200.000đ tại Hotpot Story',
        expectedAmount: 200000,
      },
      {
        label: 'Manwah Hotpot with negative VND amount',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'TK 0123 -350.000 VND tại Manwah Hotpot',
        expectedAmount: 350000,
      },
    ])('does not falsely match otp inside $label', expectCapturedAmount);

    it.each([
      {
        label: 'income phrase inside memo clause',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'TK 0123 -50.000 VND. ND: nhan tien com trua',
        expectedAmount: 50000,
      },
      {
        label: 'outgoing transfer with Chuyển đến tài khoản and negative amount',
        packageName: 'com.VCB',
        title: 'Chuyển tiền thành công',
        text: 'Bạn đã chuyển tiền -500.000đ. Chuyển đến tài khoản 0123456789 NGUYEN VAN A',
        expectedAmount: 500000,
      },
    ])('does not drop outgoing debit on $label', expectCapturedAmount);

    it.each([
      {
        label: 'unaccented closing balance before the debit',
        packageName: 'com.VCB',
        title: 'Bien dong so du',
        text: 'So du cuoi: 1,000,000 VND. Ghi no 50,000 VND',
        expectedAmount: 50000,
      },
      {
        label: 'closing balance with words before the figure',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'Số dư tài khoản cuối ngày: 1,000,000 VND. Ghi nợ 50,000 VND',
        expectedAmount: 50000,
      },
      {
        label: 'signed change after words following số dư',
        packageName: 'com.VCB',
        title: 'Vietcombank',
        text: 'Số dư TK VCB 0011004123456 -50,000 VND lúc 28-12-2026 09:15:00. Số dư 1,000,000 VND. Ref MBVCB.123',
        expectedAmount: 50000,
      },
      {
        label: 'account-numbered balance label before colon',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'Số dư TK 0123: 1,000,000 VND. Ghi nợ 50,000 VND',
        expectedAmount: 50000,
      },
      {
        label: 'negative signed account-numbered balance label before colon',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'Số dư TK 123456: -50.000đ. Ghi nợ 20.000đ',
        expectedAmount: 20000,
      },
      {
        label: 'số dư tài khoản without colon',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'Số dư tài khoản 1,000,000 VND. Ghi nợ 50,000 VND',
        expectedAmount: 50000,
      },
      {
        label: 'account-numbered balance label with a time before the colon',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'Số dư TK 0123 lúc 09:15: 900.000đ. Ghi nợ 50.000đ tại Ministop',
        expectedAmount: 50000,
      },
      {
        label: 'account-numbered balance label with colon-attached amount',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'Số dư TK 0123:900.000đ. Ghi nợ 50.000đ',
        expectedAmount: 50000,
      },
      {
        label: 'signed balance after số dư tài khoản:',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'Số dư tài khoản: +1,000,000 VND. Ghi nợ 50,000 VND',
        expectedAmount: 50000,
      },
    ])('does not read the balance as the expense for $label', expectCapturedAmount);

    it.each([
      {
        label: 'spaced minus after GD label with VND marker and no debit verb',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'GD: - 50,000 VND. ND: an trua',
        expectedAmount: 50000,
      },
      {
        label: 'currency-free signed debit followed by a VND fee',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'TK 0123 -500,000 luc 09:15. Phi 1,100 VND. ND: an trua',
        expectedAmount: 500000,
      },
      {
        label: 'currency-free signed debit followed by a VND fee and debit verb',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'TK 0123 -500,000 luc 09:15. Ghi no. Phi 1,100 VND. ND: an trua',
        expectedAmount: 500000,
      },
      {
        label: 'payment followed by address number after dash-space',
        packageName: 'com.mservice.momotransfer',
        title: 'Thanh toán thành công',
        text: 'Bạn đã thanh toán 50.000đ tại Circle K - 123 Nguyen Trai',
        expectedAmount: 50000,
      },
      {
        label: 'debit followed by memo trailing dash-space number',
        packageName: 'com.vnpay.bidv',
        title: 'Biến động số dư',
        text: 'Tài khoản bị trừ 1.250.000 VNĐ. ND: tien nha - 12',
        expectedAmount: 1250000,
      },
      {
        label: 'debit followed by negative fee amount',
        packageName: 'com.VCB',
        title: 'Biến động số dư',
        text: 'Ghi nợ 500,000 VND. Phí: -1,100 VND',
        expectedAmount: 500000,
      },
    ])('prefers the signed amount over a fee for $label', expectCapturedAmount);

    it('does not read an unaccented "den HAN" recipient as a bill-due reminder on a negative debit', () => {
      expectCapturedAmount({
        packageName: 'com.VCB',
        title: 'Bien dong so du',
        text: 'Da chuyen tien -500.000 VND den HAN THI MAI',
        expectedAmount: 500000,
      });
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
      ...['EVNHCMC', 'EVNHANOI', 'EVNSPC', 'EVNCPC', 'EVNNPC'].map((utility) => ({
        text: `Ban da thanh toan -200.000 VND cho ${utility}`,
        expectedCategory: 'bills',
        expectedLabel: 'Hóa đơn',
      })),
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
      {
        text: 'Bạn vừa thanh toán -100.000đ tại Business Center',
        expectedCategory: 'other',
        expectedLabel: 'Khác',
      },
      {
        text: 'Bạn vừa thanh toán -15.000đ tại Bus 19',
        expectedCategory: 'transport',
        expectedLabel: 'Di chuyển',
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

    it('suppresses delayed repost after an intervening notification crosses the match window', () => {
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

      const intervening = evaluateNotificationCapture(
        {
          packageName: 'com.VCB',
          title: 'Biến động số dư',
          text: 'TK 1012345678 -55,000 VND. ND: Circle K',
          postTime: BASE_POST_TIME + 121_000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: first.tray,
          nowMs: BASE_POST_TIME + 121_000,
        }
      );
      expect(intervening.status).toBe('captured');

      const delayedRepost = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME + 119_000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: intervening.tray,
          nowMs: BASE_POST_TIME + 121_000,
        }
      );

      expect(delayedRepost.status).toBe('ignored');
      if (delayedRepost.status === 'ignored') {
        expect(delayedRepost.reason).toBe('duplicate');
      }
      expect(delayedRepost.tray.items).toHaveLength(2);
    });

    it('retains dedup fingerprints up to 2x dedupWindowMs and evicts past that delivery-delay bound', () => {
      const retentionMs = DEFAULT_DEDUP_WINDOW_MS * FINGERPRINT_RETENTION_MULTIPLIER;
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

      const atBound = evaluateNotificationCapture(
        {
          packageName: 'com.VCB',
          title: 'Biến động số dư',
          text: 'TK 1012345678 -55,000 VND. ND: Circle K',
          postTime: BASE_POST_TIME + retentionMs,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: first.tray,
          nowMs: BASE_POST_TIME + retentionMs,
        }
      );
      const repostAtBound = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME + 119_000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: atBound.tray,
          nowMs: BASE_POST_TIME + retentionMs,
        }
      );
      expect(repostAtBound.status).toBe('ignored');
      if (repostAtBound.status === 'ignored') {
        expect(repostAtBound.reason).toBe('duplicate');
      }

      const pastBound = evaluateNotificationCapture(
        {
          packageName: 'com.VCB',
          title: 'Biến động số dư',
          text: 'TK 1012345678 -60,000 VND. ND: GS25',
          postTime: BASE_POST_TIME + retentionMs + 1,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: first.tray,
          nowMs: BASE_POST_TIME + retentionMs + 1,
        }
      );
      const repostPastBound = evaluateNotificationCapture(
        {
          packageName: 'com.mservice.momotransfer',
          title: 'Thanh toán thành công',
          text: 'Bạn vừa thanh toán -45.000đ tại Highlands Coffee',
          postTime: BASE_POST_TIME + 119_000,
        },
        {
          enabledPackages: DEFAULT_ENABLED_PACKAGES,
          tray: pastBound.tray,
          nowMs: BASE_POST_TIME + retentionMs + 1,
        }
      );
      expect(repostPastBound.status).toBe('captured');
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
      expect(afterRemove.recentFingerprints[0].fingerprint).toMatch(/^[0-9a-f]{16}$/);
      expect(afterRemove.recentFingerprints[0].fingerprint).not.toContain('Highlands');
      expect(afterRemove.recentFingerprints[0].fingerprint).not.toContain('com.mservice.momotransfer');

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
