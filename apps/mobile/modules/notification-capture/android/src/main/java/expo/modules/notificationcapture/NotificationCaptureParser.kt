package expo.modules.notificationcapture

/**
 * On-device deterministic expense parser for Android Notification Capture (#210).
 *
 * Ports `apps/mobile/src/notifications/capture/sources.ts` and `parser.ts` (#208)
 * with exact parity. Never logs raw notification text.
 */
data class NotificationSourceConfig(
  val id: String,
  val packageName: String,
  val displayName: String,
  val defaultEnabled: Boolean = true,
)

data class RawAndroidNotification(
  val packageName: String,
  val title: String? = null,
  val text: String? = null,
  val bigText: String? = null,
  val postTime: Long,
)

data class ParsedExpenseNotification(
  val amount: Long,
  val category: String,
  val categoryLabel: String,
  val note: String,
  val normalizedText: String,
)

object NotificationCaptureParserConstants {
  const val MAX_NOTIFICATION_TEXT_LENGTH = 2000
  const val MAX_NOTE_LENGTH = 120
  const val MAX_DRAFT_AMOUNT_VND = 1_000_000_000_000L

  val V1_NOTIFICATION_SOURCES: List<NotificationSourceConfig> = listOf(
    NotificationSourceConfig(
      id = "momo",
      packageName = "com.mservice.momotransfer",
      displayName = "MoMo",
    ),
    NotificationSourceConfig(
      id = "vietcombank",
      packageName = "com.VCB",
      displayName = "Vietcombank",
    ),
    NotificationSourceConfig(
      id = "techcombank",
      packageName = "vn.com.techcombank.bb.app",
      displayName = "Techcombank Mobile",
    ),
    NotificationSourceConfig(
      id = "mbbank",
      packageName = "com.mbmobile",
      displayName = "MB Bank",
    ),
    NotificationSourceConfig(
      id = "bidv",
      packageName = "com.vnpay.bidv",
      displayName = "BIDV SmartBanking",
    ),
    NotificationSourceConfig(
      id = "vpbank",
      packageName = "com.vnpay.vpbankonline",
      displayName = "VPBank NEO",
    ),
    NotificationSourceConfig(
      id = "acb",
      packageName = "mobile.acb.com.vn",
      displayName = "ACB ONE",
    ),
  )

  private val SOURCE_BY_PACKAGE: Map<String, NotificationSourceConfig> =
    V1_NOTIFICATION_SOURCES.associateBy { it.packageName }

  val CATEGORY_LABELS: Map<String, String> = mapOf(
    "food" to "Ăn uống",
    "transport" to "Di chuyển",
    "shopping" to "Mua sắm",
    "bills" to "Hóa đơn",
    "education" to "Học tập",
    "entertainment" to "Giải trí",
    "other" to "Khác",
  )

  fun getNotificationSourceByPackage(packageName: String): NotificationSourceConfig? =
    SOURCE_BY_PACKAGE[packageName]
}

private val OTP_KEYWORDS = listOf(
  "otp",
  "smartotp",
  "smart otp",
  "mã xác thực",
  "ma xac thuc",
  "mã bảo mật",
  "ma bao mat",
  "verification code",
  "không chia sẻ mã",
  "khong chia se ma",
)

private val LOGIN_SECURITY_KEYWORDS = listOf(
  "đăng nhập",
  "dang nhap",
  "login",
  "thiết bị mới",
  "thiet bi moi",
  "mật khẩu",
  "mat khau",
  "password",
  "đổi mã pin",
  "doi ma pin",
  "khóa thẻ",
  "khoa the",
  "mở khóa thẻ",
  "mo khoa the",
)

private val PROMO_KEYWORDS = listOf(
  "khuyến mãi",
  "khuyen mai",
  "ưu đãi",
  "uu dai",
  "hoàn tiền lên đến",
  "hoan tien len den",
  "voucher",
  "mã giảm giá",
  "ma giam gia",
  "giảm ngay",
  "giam ngay",
  "quà tặng",
  "qua tang",
  "tặng ngay",
  "tang ngay",
  "trúng thưởng",
  "trung thuong",
  "cashback",
  "săn deal",
  "san deal",
  "flash sale",
  "tích điểm",
  "tich diem",
  "giới thiệu bạn",
  "gioi thieu ban",
)

private val FAILED_OR_REQUEST_KEYWORDS = listOf(
  "thất bại",
  "that bai",
  "không thành công",
  "khong thanh cong",
  "bị từ chối",
  "bi tu choi",
  "yêu cầu thanh toán",
  "yeu cau thanh toan",
  "đến hạn",
  "den han thanh toan",
  "den han ngay",
)

/** Unaccented "den han" also reads as "to Han", so it only signals a reminder on unsigned amounts. */
private val UNSIGNED_ONLY_REQUEST_KEYWORDS = listOf("den han")

private val INCOME_VERBS = listOf(
  "nhận được",
  "nhan duoc",
  "nhận tiền",
  "nhan tien",
  "được cộng",
  "duoc cong",
  "cộng tiền",
  "cong tien",
  "tiền vào",
  "tien vao",
  "ghi có",
  "ghi co",
  "hoàn tiền thành công",
  "hoan tien thanh cong",
  "hoàn tiền vào ví",
  "hoan tien vao vi",
  "nạp tiền vào ví",
  "nap tien vao vi",
)

private val DIRECTIONAL_INCOME_PHRASES = listOf(
  "chuyển đến tài khoản",
  "chuyen den tai khoan",
)

private val COMPLETED_DEBIT_PHRASES = listOf(
  "đã thanh toán",
  "da thanh toan",
  "vừa thanh toán",
  "vua thanh toan",
  "ghi nợ",
  "ghi no",
  "bị trừ",
  "bi tru",
)

private val DEBIT_VERBS = COMPLETED_DEBIT_PHRASES + listOf(
  "thanh toán",
  "thanh toan",
  "trừ",
  "tru",
  "chuyển tiền",
  "chuyen tien",
  "chuyển khoản",
  "chuyen khoan",
  "rút tiền",
  "rut tien",
  "mua hàng",
  "mua hang",
  "chi tiêu",
  "chi tieu",
  "trả tiền",
  "tra tien",
)

private data class CategoryRule(
  val category: String,
  val keywords: List<String>,
)

private val CATEGORY_RULES: List<CategoryRule> = listOf(
  CategoryRule(
    category = "food",
    keywords = listOf(
      "grabfood",
      "shopeefood",
      "befood",
      "baemin",
      "highlands",
      "phuc long",
      "phúc long",
      "starbucks",
      "katinat",
      "the coffee house",
      "coffee",
      "cà phê",
      "ca phe",
      "trà sữa",
      "tra sua",
      "cơm",
      "com tam",
      "bánh mì",
      "banh mi",
      "phở",
      "bún",
      "quán ăn",
      "quan an",
      "nhà hàng",
      "nha hang",
      "kfc",
      "lotteria",
      "jollibee",
      "circle k",
      "ministop",
      "gs25",
      "familymart",
      "7-eleven",
      "canteen",
    ),
  ),
  CategoryRule(
    category = "transport",
    keywords = listOf(
      "grabbike",
      "grabcar",
      "grab",
      "xanh sm",
      "xanhsm",
      "be bike",
      "be car",
      "gojek",
      "uber",
      "taxi",
      "vinasun",
      "mai linh",
      "petrolimex",
      "xăng",
      "xang dau",
      "vé xe",
      "ve xe",
      "metro",
      "bus",
      "xe buýt",
      "gửi xe",
      "gui xe",
    ),
  ),
  CategoryRule(
    category = "shopping",
    keywords = listOf(
      "shopeepay",
      "shopee",
      "lazada",
      "tiki",
      "tiktok shop",
      "uniqlo",
      "zara",
      "hasaki",
      "guardian",
      "coopmart",
      "winmart",
      "bach hoa xanh",
      "bách hóa xanh",
      "aeon",
      "lottemart",
      "mua sắm",
      "mua sam",
    ),
  ),
  CategoryRule(
    category = "bills",
    keywords = listOf(
      "evn",
      "evnhcmc",
      "evnhanoi",
      "evnspc",
      "evncpc",
      "evnnpc",
      "tiền điện",
      "tien dien",
      "tiền nước",
      "tien nuoc",
      "internet",
      "fpt telecom",
      "vnpt",
      "viettel",
      "mobifone",
      "vinaphone",
      "phòng trọ",
      "phong tro",
      "tiền nhà",
      "tien nha",
      "hóa đơn",
      "hoa don",
      "điện thoại",
      "dien thoai",
    ),
  ),
  CategoryRule(
    category = "education",
    keywords = listOf(
      "fahasa",
      "nhà sách",
      "nha sach",
      "học phí",
      "hoc phi",
      "giáo trình",
      "giao trinh",
      "coursera",
      "udemy",
      "ielts",
      "toeic",
      "khóa học",
      "khoa hoc",
      "trường đại học",
      "dai hoc",
      "in ấn",
      "photocopy",
    ),
  ),
  CategoryRule(
    category = "entertainment",
    keywords = listOf(
      "cgv",
      "lotte cinema",
      "galaxy cinema",
      "bhd star",
      "netflix",
      "spotify",
      "youtube",
      "steam",
      "karaoke",
      "rạp phim",
      "rap phim",
      "game",
      "concert",
      "vé xem phim",
    ),
  ),
)

private val POSITIVE_AMOUNT_PATTERN = Regex(
  """(?:^|[\s:(\[])\+\s*(?:\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:vn[dđ]|đ|₫)(?=$|[\s.,;:!?()\[\]])|(?:^|[\s:(\[])\+\s*\d{1,3}(?:[.,]\d{3})+(?=$|[\s.,;:!?()\[\]])""",
  RegexOption.IGNORE_CASE,
)

private val BALANCE_CLAUSE_PATTERN = Regex(
  """(?:số dư(?: hiện tại| ví| khả dụng| cuối| tài khoản)?|so du(?: hien tai| vi| kha dung| cuoi| tai khoan)?|sd)\s*[:-]?\s*[+-]?\s*\d[\d.,]*\s*(?:vn[dđ]|đ|₫|d)?|(?<!biến động |bien dong )(?:số dư|so du)(?:\s+(?:\d{1,2}:\d{2}(?::\d{2})?|[\p{L}\p{N}]+(?!:\d{2}(?::\d{2})?:))){1,4}\s*:\s*[+-]?\s*\d[\d.,]*\s*(?:vn[dđ]|đ|₫|d)?""",
  RegexOption.IGNORE_CASE,
)

private val MEMO_CLAUSE_PATTERN = Regex(
  """(?:nội dung|noi dung|nd)\s*:\s*[^.;\n]*""",
  RegexOption.IGNORE_CASE,
)

private val MERCHANT_CLAUSE_PATTERN = Regex(
  """(?:^|[\s.,;:(])(?:tại|tai)\s+[^.,;\n]*?(?=$|[.,;\n]|\s+(?:để|de|nhận|nhan|với|voi|giảm\s+ngay|giam\s+ngay|hoàn\s+tiền|hoan\s+tien|nhập\s+mã|nhap\s+ma|voucher|mã\s+giảm\s+giá|ma\s+giam\s+gia|khuyến\s+mãi|khuyen\s+mai|ưu\s+đãi|uu\s+dai|tặng\s+ngay|tang\s+ngay|cashback|săn\s+deal|san\s+deal|flash\s+sale|trúng\s+thưởng|trung\s+thuong|tích\s+điểm|tich\s+diem|giới\s+thiệu\s+bạn|gioi\s+thieu\s+ban)(?![\p{L}\p{N}]))""",
  RegexOption.IGNORE_CASE,
)

private const val UNSUPPORTED_CURRENCY_TOKENS =
  """(?:usd|eur|gbp|jpy|krw|sgd|aud|cad|chf|cny|rmb|thb|hkd|twd|myr|idr|php|inr|[$€£¥₩฿])"""

private val UNSUPPORTED_CURRENCY_SUFFIX_PATTERN = Regex(
  """^\s*$UNSUPPORTED_CURRENCY_TOKENS(?=$|[\s.,;:!?()\[\]])""",
  RegexOption.IGNORE_CASE,
)

private val UNSUPPORTED_CURRENCY_PRECEDING_PATTERN = Regex(
  """(?:^|[\s:(\[,;])$UNSUPPORTED_CURRENCY_TOKENS[\s:(\[,;]*$""",
  RegexOption.IGNORE_CASE,
)

// Avoid unbounded lookbehind `(?<=\bgd\s*:)` which throws PatternSyntaxException in Java Pattern.
private val AMOUNT_PATTERN = Regex(
  """(?:^|[\s:(\[,;])([+\-−])?(\d{1,3}(?:[.,]\d{3})+|\d+)(?!\d|[.,]\d)\s*(?:vn[dđ]|đ|₫)(?=$|[\s.,;:!?()\[\]])|(?:^|[\s:(\[,;])([+\-−])(\d{1,3}(?:[.,]\d{3})+|\d+)(?!\d|[.,]\d)(?=$|[\s.,;:!?()\[\]])|\bgd\s*:\s+([-−])\s+(\d{1,3}(?:[.,]\d{3})+|\d+)(?!\d|[.,]\d)\s*(?:vn[dđ]|đ|₫)(?=$|[\s.,;:!?()\[\]])""",
  RegexOption.IGNORE_CASE,
)

private val NOTE_MARKER_PATTERN = Regex(
  """(?:nội dung|noi dung|nd)\s*:\s*([^.;\n]+)|(?:ref\s+[a-z0-9-]+\s+[-:]?\s*)([^.;\n]+)|(?:^|[\s.,;:(])(?:tại|tai|cho|đến|den)\s+([^.;\n]+)""",
  RegexOption.IGNORE_CASE,
)

private val TRAILING_NOISE_PATTERN = Regex(
  """\s*(?:số dư|so du|\bsd\b|vào lúc|vao luc|lúc|luc\s+\d|thời gian|thoi gian|\bngày\b|\bngay\b).*$""",
  RegexOption.IGNORE_CASE,
)

private val WHITESPACE_PATTERN = Regex("""\s+""")
private val DIGITS_ONLY_PATTERN = Regex("""^\d+$""")
private val NOTE_TRIM_PATTERN = Regex("""^[-:,\s]+|[-:.,\s]+$""")
private val SIGN_CHARS_PATTERN = Regex("""[+\-−]""")

private val KEYWORD_REGEX_CACHE: MutableMap<String, Regex> = mutableMapOf()
private val KEYWORD_CACHE_LOCK = Any()

private fun stripControlChars(value: String): String {
  val sb = StringBuilder(value.length)
  for (i in value.indices) {
    val ch = value[i]
    val code = ch.code
    if (code >= 0x20 && code != 0x7f) {
      sb.append(ch)
    } else {
      sb.append(' ')
    }
  }
  return sb.toString()
}

private fun cleanAlreadyBoundedText(value: String): String =
  stripControlChars(value).replace(WHITESPACE_PATTERN, " ").trim()

private fun cleanDisplayText(value: String): String {
  val bounded = if (value.length > NotificationCaptureParserConstants.MAX_NOTIFICATION_TEXT_LENGTH) {
    value.substring(0, NotificationCaptureParserConstants.MAX_NOTIFICATION_TEXT_LENGTH)
  } else {
    value
  }
  return cleanAlreadyBoundedText(bounded)
}

private fun normalizeBoundedText(value: String): String =
  cleanAlreadyBoundedText(value).lowercase()

/** Bounds untrusted input to linear time, collapses whitespace, trims, and lowercases. */
fun normalizeNotificationText(value: String): String =
  cleanDisplayText(value).lowercase()

private fun containsKeyword(text: String, keyword: String): Boolean {
  val regex = synchronized(KEYWORD_CACHE_LOCK) {
    KEYWORD_REGEX_CACHE.getOrPut(keyword) {
      Regex("""(?<![\p{L}\p{N}])${Regex.escape(keyword)}(?![\p{L}\p{N}])""")
    }
  }
  return regex.containsMatchIn(text)
}

private fun containsAnyKeyword(text: String, keywords: List<String>): Boolean =
  keywords.any { containsKeyword(text, it) }

private fun selectNotificationBody(payload: RawAndroidNotification): String {
  val bigText = payload.bigText?.trim().orEmpty()
  if (bigText.isNotEmpty()) return bigText
  return payload.text?.trim().orEmpty()
}

private fun parseIntegerVnd(rawDigits: String): Long? {
  val digitsOnly = rawDigits.replace(".", "").replace(",", "")
  if (!DIGITS_ONLY_PATTERN.matches(digitsOnly)) return null
  val amount = digitsOnly.toLongOrNull() ?: return null
  if (amount <= 0L || amount > NotificationCaptureParserConstants.MAX_DRAFT_AMOUNT_VND) {
    return null
  }
  return amount
}

private data class ExtractedAmount(
  val amount: Long,
  val hasNegativeSign: Boolean,
)

private fun extractAmount(strippedText: String): ExtractedAmount? {
  for (match in AMOUNT_PATTERN.findAll(strippedText)) {
    val full = match.value
    val group1 = match.groups[1]?.value
    val group2 = match.groups[2]?.value
    val group3 = match.groups[3]?.value
    val group4 = match.groups[4]?.value
    val group5 = match.groups[5]?.value
    val group6 = match.groups[6]?.value

    val sign = group1 ?: group3 ?: group5 ?: ""
    val rawNumber = group2 ?: group4 ?: group6 ?: ""
    val hasCurrency = group2 != null || group6 != null
    val hasNegativeSign = sign == "-" || sign == "−"
    if (!hasCurrency && !hasNegativeSign) continue

    if (!hasCurrency) {
      val signOffset = SIGN_CHARS_PATTERN.find(full)?.range?.first ?: 0
      val preceding = strippedText.substring(0, match.range.first + signOffset)
      val trailing = strippedText.substring(match.range.last + 1)
      if (
        UNSUPPORTED_CURRENCY_PRECEDING_PATTERN.containsMatchIn(preceding) ||
        UNSUPPORTED_CURRENCY_SUFFIX_PATTERN.containsMatchIn(trailing)
      ) {
        continue
      }
    }

    val amount = parseIntegerVnd(rawNumber)
    if (amount != null) {
      return ExtractedAmount(amount = amount, hasNegativeSign = hasNegativeSign)
    }
  }
  return null
}

private fun extractNote(rawBody: String, rawTitle: String, source: NotificationSourceConfig): String {
  val withoutBalance = rawBody.replace(BALANCE_CLAUSE_PATTERN, " ")
  val markerMatch = NOTE_MARKER_PATTERN.find(withoutBalance)
  val candidate = markerMatch?.groups?.get(1)?.value
    ?: markerMatch?.groups?.get(2)?.value
    ?: markerMatch?.groups?.get(3)?.value
    ?: ""

  val cleanedCandidate = cleanDisplayText(candidate.replace(TRAILING_NOISE_PATTERN, ""))
    .replace(NOTE_TRIM_PATTERN, "")
    .take(NotificationCaptureParserConstants.MAX_NOTE_LENGTH)
    .trim()
  if (cleanedCandidate.isNotEmpty()) return cleanedCandidate

  val fallbackSource = withoutBalance.ifEmpty { rawTitle }
  val fallback = cleanDisplayText(fallbackSource.replace(TRAILING_NOISE_PATTERN, ""))
    .take(NotificationCaptureParserConstants.MAX_NOTE_LENGTH)
    .trim()
  return fallback.ifEmpty { source.displayName }
}

/** Deterministic keyword-to-category heuristic with `Khác` fallback. */
fun classifyExpenseCategory(text: String): Pair<String, String> {
  val normalized = normalizeNotificationText(text)
  if (normalized.isNotEmpty()) {
    for (rule in CATEGORY_RULES) {
      if (containsAnyKeyword(normalized, rule.keywords)) {
        val label = NotificationCaptureParserConstants.CATEGORY_LABELS[rule.category] ?: "Khác"
        return rule.category to label
      }
    }
  }
  return "other" to "Khác"
}

/**
 * Parses a raw Android notification from an allowlisted source into an expense draft
 * proposal. Returns null for OTPs, login/security alerts, promos, failed/request alerts,
 * money-in notifications, or unrecognized text. Never logs raw text.
 */
fun parseExpenseNotification(
  payload: RawAndroidNotification,
  source: NotificationSourceConfig,
): ParsedExpenseNotification? {
  val rawTitle = cleanDisplayText(payload.title.orEmpty())
  val rawBody = cleanDisplayText(selectNotificationBody(payload))
  val combinedRaw = listOf(rawTitle, rawBody).filter { it.isNotEmpty() }.joinToString(" ")
  if (combinedRaw.isEmpty()) return null

  val normalizedText = normalizeBoundedText(combinedRaw)
  if (
    containsAnyKeyword(normalizedText, OTP_KEYWORDS) ||
    containsAnyKeyword(normalizedText, LOGIN_SECURITY_KEYWORDS)
  ) {
    return null
  }

  val strippedRaw = combinedRaw.replace(BALANCE_CLAUSE_PATTERN, " ")
  val strippedNormalized = normalizeBoundedText(strippedRaw)
  if (POSITIVE_AMOUNT_PATTERN.containsMatchIn(strippedRaw)) {
    return null
  }

  val extracted = extractAmount(strippedRaw) ?: return null

  val memoStrippedRaw = strippedRaw.replace(MEMO_CLAUSE_PATTERN, " ")
  val memoStrippedNormalized = normalizeBoundedText(memoStrippedRaw)
  if (
    containsAnyKeyword(memoStrippedNormalized, INCOME_VERBS) ||
    (!extracted.hasNegativeSign &&
      containsAnyKeyword(memoStrippedNormalized, DIRECTIONAL_INCOME_PHRASES))
  ) {
    return null
  }

  if (
    containsAnyKeyword(memoStrippedNormalized, FAILED_OR_REQUEST_KEYWORDS) ||
    (!extracted.hasNegativeSign &&
      containsAnyKeyword(memoStrippedNormalized, UNSIGNED_ONLY_REQUEST_KEYWORDS))
  ) {
    return null
  }

  val hasDebitVerb = containsAnyKeyword(strippedNormalized, DEBIT_VERBS)
  if (!extracted.hasNegativeSign && !hasDebitVerb) {
    return null
  }

  val promoSource = if (
    extracted.hasNegativeSign ||
    containsAnyKeyword(memoStrippedNormalized, COMPLETED_DEBIT_PHRASES)
  ) {
    memoStrippedRaw.replace(MERCHANT_CLAUSE_PATTERN, " ")
  } else {
    memoStrippedRaw
  }
  val promoCheckText = normalizeBoundedText(promoSource)
  if (containsAnyKeyword(promoCheckText, PROMO_KEYWORDS)) {
    return null
  }

  val note = extractNote(rawBody, rawTitle, source)
  val (category, categoryLabel) = classifyExpenseCategory("$combinedRaw $note")

  return ParsedExpenseNotification(
    amount = extracted.amount,
    category = category,
    categoryLabel = categoryLabel,
    note = note,
    normalizedText = strippedNormalized,
  )
}
