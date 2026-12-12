"""Shopee Vietnam pre-LLM filter, in-memory PII redaction, and structured EmailParser (#147)."""

from __future__ import annotations

import asyncio
import datetime as dt
import html
import json
import re
from email.utils import getaddresses, parseaddr, parsedate_to_datetime
from html.parser import HTMLParser
from typing import Any, Literal, Protocol

from pydantic import BaseModel, Field

ItemCategory = Literal[
    "study",
    "snacks_drinks",
    "fashion",
    "tech_accessories",
    "personal_care",
    "dorm_living",
    "other",
]

ITEM_TAXONOMY: tuple[ItemCategory, ...] = (
    "study",
    "snacks_drinks",
    "fashion",
    "tech_accessories",
    "personal_care",
    "dorm_living",
    "other",
)

PaymentMethod = Literal[
    "shopeepay",
    "cod",
    "card",
    "bank_transfer",
    "spaylater",
    "unknown",
]

PAYMENT_METHODS: tuple[PaymentMethod, ...] = (
    "shopeepay",
    "cod",
    "card",
    "bank_transfer",
    "spaylater",
    "unknown",
)

MATH_TOLERANCE_VND = 2_000
LOCAL_TZ = dt.timezone(dt.timedelta(hours=7))
MAX_HTML_BODY_CHARS = 512_000

_IGNORED_HTML_TAGS = frozenset({"script", "style", "head"})
_BLOCK_BREAK_TAGS = frozenset(
    {"p", "div", "tr", "li", "br", "h1", "h2", "h3", "h4", "h5", "h6", "table", "section", "header", "footer"}
)
_FWD_SUBJECT_RE = re.compile(r"^\s*(?:fwd?|chuyển tiếp)\s*:", re.IGNORECASE)
_SHOPEE_ORDER_MARKER_RE = re.compile(
    r"(?:mã\s*đơn\s*hàng|xác\s*nhận\s*đơn(?:\s*hàng)?|chi\s*tiết\s*đơn\s*hàng"
    r"|thông\s*tin\s*đơn\s*hàng|tổng\s*(?:thanh\s*toán|tiền\s*thanh\s*toán)"
    r"|order\s*(?:id|sn|confirmation)|(?:đơn(?:\s*hàng)?|order)\s*#[A-Z0-9]{8,24}\b)",
    re.IGNORECASE,
)

# PII patterns
_RECIPIENT_LABEL_RE = re.compile(
    r"(?im)^(\s*(?:tên\s*người\s*nhận|người\s*nhận|khách\s*hàng|recipient(?:\s*name)?)\s*[:：]\s*)([^\n\r]+)"
)
_GREETING_NAME_RE = re.compile(
    r"(?im)^(\s*(?:xin\s+chào|chào|kính\s+gửi|gửi|hi|hello)\s+)([^\n\r,!:]+)"
)
_FORWARDED_HEADER_RE = re.compile(
    r"(?im)^(\s*(?:from|to|cc|bcc|reply-to|người\s*gửi|đến|tới)\s*[:：]\s*)([^\n\r]*)"
)
_ALLOWED_SHOPEE_DISPLAY_NAMES = frozenset(
    {"shopee", "shopee vietnam", "shopee vn", "shopee việt nam"}
)
_ANGLE_EMAIL_RE = re.compile(r"<[^<>\s@]+@[^<>\s@]+>")
_NON_ADDRESS_HEADER_RE = re.compile(
    r"(?i)^\s*(?:[a-z][a-z0-9-]{1,24}|ngày|chủ\s*đề|tiêu\s*đề)\s*[:：]"
)
_PHONE_LABEL_RE = re.compile(
    r"(?im)^(\s*(?:số\s*điện\s*thoại|điện\s*thoại|sđt|phone|tel)\s*[:：]\s*)([^\n\r]+)"
)
_VN_PHONE_RE = re.compile(
    r"(?<!\d)(?:\+?84|0)[\s.\-]?(?:3|5|7|8|9)(?:[\s.\-]?\d){8}(?!\d)"
)
_ADDRESS_LABEL_RE = re.compile(
    r"(?im)^(\s*(?:địa\s*chỉ\s*(?:nhận\s*hàng|giao\s*hàng)?|giao\s*đến|delivery\s*address|shipping\s*address)\s*[:：]\s*)([^\n\r]*)"
)
_ADDRESS_BOUNDARY_RE = re.compile(
    r"(?i)^\s*(?:"
    r"(?:mã\s*đơn\s*hàng|order\s*(?:id|sn|confirmation|details)"
    r"|chi\s*tiết\s*đơn\s*hàng|thông\s*tin\s*(?:đơn\s*hàng|sản\s*phẩm)|sản\s*phẩm|items"
    r"|tổng\s*(?:thanh\s*toán|tiền\s*thanh\s*toán|cộng)|total\s*paid"
    r"|phí\s*vận\s*chuyển|phí\s*ship|shipping\s*fee"
    r"|giảm\s*giá|voucher|ưu\s*đãi|discount"
    r"|phương\s*thức\s*thanh\s*toán|payment\s*method"
    r"|tên\s*người\s*nhận|người\s*nhận|khách\s*hàng|recipient"
    r"|số\s*điện\s*thoại|điện\s*thoại|sđt|phone|tel|shopee)(?=\s*[:：]|\b)"
    r"|(?:xin\s+chào|chào|kính\s+gửi|gửi|hi|hello)(?=\s|[,!:：]|$)"
    r")"
)
_PERSONAL_EMAIL_RE = re.compile(
    r"\b[A-Za-z0-9._%+-]+@(?!(?:[A-Za-z0-9-]+\.)*shopee\.vn\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"
)

# Deterministic parser patterns
_ORDER_ID_RE = re.compile(
    r"(?:mã\s*đơn\s*hàng|order\s*(?:id|sn))\s*[:#]?\s*([A-Z0-9]{8,24})",
    re.IGNORECASE,
)
_SUBJECT_ORDER_ID_RE = re.compile(r"#([A-Z0-9]{8,24})\b", re.IGNORECASE)
_VND_GROUPED_NUMBER_PATTERN = r"[0-9]{1,3}(?:[.,][0-9]{3})+"
_VND_CURRENCY_PATTERN = r"(?:đ|₫|vnd)"
_VND_AMOUNT_RE = rf"({_VND_GROUPED_NUMBER_PATTERN}|[0-9]{{4,}})\s*{_VND_CURRENCY_PATTERN}?"
_TOTAL_PAID_RE = re.compile(
    rf"(?:tổng\s*(?:thanh\s*toán|tiền\s*thanh\s*toán|cộng)|total\s*paid)\s*(?:[:：]\s*)?(?:\|\s*)?{_VND_AMOUNT_RE}",
    re.IGNORECASE,
)
_SHIPPING_FEE_RE = re.compile(
    rf"(?:phí\s*vận\s*chuyển|phí\s*ship|shipping\s*fee)\s*(?:[:：]\s*)?(?:\|\s*)?{_VND_AMOUNT_RE}",
    re.IGNORECASE,
)
_DISCOUNT_RE = re.compile(
    rf"(?:giảm\s*giá|voucher(?:\s*shopee)?|ưu\s*đãi|discount(?:\s*total)?)\s*(?:[:：]\s*)?(?:\|\s*)?-?\s*{_VND_AMOUNT_RE}",
    re.IGNORECASE,
)
_ITEM_LINE_RE = re.compile(
    rf"^\s*(?:[-*•]|\d+[.)])?\s*(.+?)\s*(?:x\s*(\d+))?\s*[-–—:]\s*{_VND_AMOUNT_RE}\s*$",
    re.IGNORECASE,
)
_TABLE_ITEM_ROW_RE = re.compile(
    rf"^\s*(.+?)\s*\|\s*(?:x\s*)?(\d+)\s*\|\s*{_VND_AMOUNT_RE}\s*$",
    re.IGNORECASE,
)


class EmailParserInput(BaseModel):
    """Sanitized, PII-redacted input passed to EmailParserProtocol (never raw HTML/PII)."""

    subject: str = ""
    redacted_text: str
    date: str | None = None


class ParsedOrderItem(BaseModel):
    name: str = Field(min_length=1)
    quantity: int = Field(default=1, gt=0)
    unit_price: int = Field(ge=0)
    line_total: int = Field(ge=0)
    item_category: ItemCategory = "other"


class ParsedShopeeEmail(BaseModel):
    external_order_id: str | None = None
    merchant: str = "Shopee"
    order_date: dt.date | None = None
    total_paid: int = Field(gt=0)
    shipping_fee: int = Field(default=0, ge=0)
    discount_total: int = Field(default=0, ge=0)
    payment_method: PaymentMethod = "unknown"
    items: list[ParsedOrderItem] = Field(default_factory=list)
    extraction_partial: bool = False


class EmailParserProtocol(Protocol):
    """Structured Shopee email parser seam; receives only PII-redacted text."""

    async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail: ...


def normalize_item_category(raw: str | None) -> ItemCategory:
    cleaned = (raw or "").strip().lower()
    if cleaned in ITEM_TAXONOMY:
        return cleaned  # type: ignore[return-value]
    return "other"


def normalize_payment_method(raw: str | None) -> PaymentMethod:
    cleaned = (raw or "").strip().lower()
    if cleaned in PAYMENT_METHODS:
        return cleaned  # type: ignore[return-value]
    if "cod" in cleaned or "khi nhận hàng" in cleaned or "tiền mặt" in cleaned:
        return "cod"
    if "shopeepay" in cleaned:
        return "shopeepay"
    if "spaylater" in cleaned:
        return "spaylater"
    if "thẻ" in cleaned or "card" in cleaned or "visa" in cleaned or "master" in cleaned:
        return "card"
    if "chuyển khoản" in cleaned or "bank" in cleaned or "napas" in cleaned:
        return "bank_transfer"
    return "unknown"


def normalize_email_address(raw: str) -> str:
    """Extract and lowercase the bare email address from an RFC 5322 address header."""
    _, addr = parseaddr((raw or "").strip())
    return addr.strip().lower()


def _is_shopee_domain(email_addr: str) -> bool:
    if "@" not in email_addr:
        return False
    domain = email_addr.rsplit("@", 1)[1].lower()
    return domain == "shopee.vn" or domain.endswith(".shopee.vn")


class _PlainTextHTMLParser(HTMLParser):
    """Linear-time HTML-to-plain-lines converter that skips script/style/head blocks."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self._skip_stack: list[str] = []
        self._skip_counts: dict[str, int] = {}
        self._row_has_cell_stack: list[bool] = []
        self._chunks: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        lowered = tag.lower()
        if lowered in _IGNORED_HTML_TAGS:
            self._skip_stack.append(lowered)
            self._skip_counts[lowered] = self._skip_counts.get(lowered, 0) + 1
            return
        if not self._skip_stack:
            if lowered == "tr":
                self._row_has_cell_stack.append(False)
            elif lowered in ("td", "th") and self._row_has_cell_stack:
                if self._row_has_cell_stack[-1]:
                    self._chunks.append(" | ")
                self._row_has_cell_stack[-1] = True
            if lowered in _BLOCK_BREAK_TAGS:
                self._chunks.append("\n" if lowered == "br" else "\n\n")

    def handle_endtag(self, tag: str) -> None:
        lowered = tag.lower()
        if lowered in _IGNORED_HTML_TAGS:
            if self._skip_counts.get(lowered, 0) > 0:
                while self._skip_stack:
                    popped = self._skip_stack.pop()
                    self._skip_counts[popped] = max(0, self._skip_counts.get(popped, 0) - 1)
                    if popped == lowered:
                        break
            return
        if not self._skip_stack:
            if lowered == "tr" and self._row_has_cell_stack:
                self._row_has_cell_stack.pop()
            if lowered in _BLOCK_BREAK_TAGS:
                self._chunks.append("\n" if lowered == "br" else "\n\n")

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        lowered = tag.lower()
        if not self._skip_stack and lowered in _BLOCK_BREAK_TAGS:
            self._chunks.append("\n" if lowered == "br" else "\n\n")

    def handle_data(self, data: str) -> None:
        if not self._skip_stack:
            self._chunks.append(data)

    def handle_entityref(self, name: str) -> None:
        if not self._skip_stack:
            self._chunks.append(f"&{name};")

    def handle_charref(self, name: str) -> None:
        if not self._skip_stack:
            self._chunks.append(f"&#{name};")

    def get_text(self) -> str:
        return "".join(self._chunks)


def _html_to_plain_lines(raw_html: str) -> str:
    bounded = raw_html[:MAX_HTML_BODY_CHARS]
    parser = _PlainTextHTMLParser()
    parser.feed(bounded)
    parser.close()
    cleaned = html.unescape(parser.get_text())
    lines: list[str] = []
    for raw_line in cleaned.splitlines():
        normalized = re.sub(r"[ \t]+", " ", raw_line).strip()
        if normalized:
            lines.append(normalized)
        elif lines and lines[-1] != "":
            lines.append("")
    while lines and lines[-1] == "":
        lines.pop()
    return "\n".join(lines)


def _body_order_evidence(body: str) -> tuple[int, int, int]:
    total_match = _TOTAL_PAID_RE.search(body)
    has_total = 1 if (total_match and _parse_vnd_int(total_match.group(1)) > 0) else 0
    has_items = 1 if any(_parse_item_line(line)[0] is not None for line in body.splitlines()) else 0
    has_marker = 1 if _SHOPEE_ORDER_MARKER_RE.search(body) else 0
    return (has_total, has_items, has_marker)


def _select_preferred_body(
    *,
    html_body: str | None,
    text_body: str | None,
) -> str:
    """Prefer the richer alternative (total, items, order marker); fall back to html_body."""
    html_plain = _html_to_plain_lines(html_body) if html_body and html_body.strip() else ""
    text_plain = text_body.strip() if text_body and text_body.strip() else ""
    if html_plain and text_plain:
        if _body_order_evidence(text_plain) > _body_order_evidence(html_plain):
            return text_plain
        return html_plain
    return html_plain or text_plain


def is_shopee_vietnam_order_email(
    *,
    from_address: str,
    subject: str,
    html_body: str | None,
    text_body: str | None,
) -> bool:
    """Pre-LLM filter: allow Shopee Vietnam order emails (auto-forwarded or manual Fwd:)."""
    sender = normalize_email_address(from_address)
    html_plain = _html_to_plain_lines(html_body) if html_body and html_body.strip() else ""
    text_plain = text_body.strip() if text_body and text_body.strip() else ""
    combined = "\n".join(part for part in (subject, html_plain, text_plain) if part)

    has_order_marker = bool(_SHOPEE_ORDER_MARKER_RE.search(combined))
    if _is_shopee_domain(sender) and has_order_marker:
        return True

    if _FWD_SUBJECT_RE.match(subject or ""):
        mentions_shopee = "shopee" in combined.lower()
        if mentions_shopee and has_order_marker:
            return True

    return False


def _extract_names_and_redact(segment: str, captured_names: list[str]) -> str:
    def _redact_recipient(match: re.Match[str]) -> str:
        name = match.group(2).strip()
        if len(name) >= 2 and "[REDACTED" not in name:
            captured_names.append(name)
        return f"{match.group(1)}[REDACTED_NAME]"

    def _redact_greeting(match: re.Match[str]) -> str:
        name = match.group(2).strip()
        if len(name) >= 2 and "[REDACTED" not in name:
            captured_names.append(name)
        return f"{match.group(1)}[REDACTED_NAME]"

    def _format_redacted_addresses(field_values: list[str]) -> str | None:
        formatted: list[str] = []
        for display, addr in getaddresses(field_values):
            cleaned_display = display.strip().strip('"').strip("'")
            cleaned_addr = addr.strip()
            if "@" in cleaned_addr:
                normalized_display = " ".join(cleaned_display.lower().split())
                if _is_shopee_domain(cleaned_addr) and (
                    not normalized_display or normalized_display in _ALLOWED_SHOPEE_DISPLAY_NAMES
                ):
                    formatted.append(
                        f"{cleaned_display} <{cleaned_addr}>"
                        if cleaned_display
                        else f"<{cleaned_addr}>"
                    )
                elif len(cleaned_display) >= 2 and "[REDACTED" not in cleaned_display:
                    captured_names.append(cleaned_display)
                    formatted.append(f"[REDACTED_NAME] <{cleaned_addr}>")
                else:
                    formatted.append(f"<{cleaned_addr}>")
            else:
                bare = (cleaned_display or cleaned_addr).strip().strip('"').strip("'")
                if len(bare) >= 2 and "[REDACTED" not in bare:
                    captured_names.append(bare)
                    formatted.append("[REDACTED_NAME]")
                elif bare:
                    formatted.append(bare)
        if formatted:
            return ", ".join(formatted)
        return None

    def _has_recipient_syntax(candidate: str) -> bool:
        if (
            _FORWARDED_HEADER_RE.match(candidate)
            or _NON_ADDRESS_HEADER_RE.match(candidate)
            or _ITEM_LINE_RE.match(candidate)
            or _TABLE_ITEM_ROW_RE.match(candidate)
        ):
            return False
        has_angle_email = bool(_ANGLE_EMAIL_RE.search(candidate))
        if not has_angle_email and _ADDRESS_BOUNDARY_RE.match(candidate):
            return False
        return bool(
            has_angle_email
            or _PERSONAL_EMAIL_RE.search(candidate)
            or re.search(r"[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+", candidate)
        )

    def _redact_forwarded_headers(text: str) -> str:
        lines = text.splitlines()
        out: list[str] = []
        active_prefix: str | None = None
        field_values: list[str] = []
        next_nonblank_idx = -1
        next_nonblank_has_recipient = False

        def _flush_header() -> None:
            nonlocal active_prefix, field_values
            if active_prefix is None:
                return
            if not field_values:
                out.append(active_prefix.rstrip())
            else:
                formatted = _format_redacted_addresses(field_values)
                if formatted is not None:
                    out.append(f"{active_prefix}{formatted}")
                else:
                    out.append(f"{active_prefix}{' '.join(field_values)}")
            active_prefix = None
            field_values = []

        for idx, line in enumerate(lines):
            header_match = _FORWARDED_HEADER_RE.match(line)
            if header_match:
                _flush_header()
                active_prefix = header_match.group(1)
                initial_val = header_match.group(2).strip()
                field_values = [initial_val] if initial_val else []
                continue

            if active_prefix is not None:
                stripped = line.strip()
                has_angle_email = bool(_ANGLE_EMAIL_RE.search(line))
                is_boundary = (
                    not stripped
                    or _NON_ADDRESS_HEADER_RE.match(line)
                    or (not has_angle_email and _ADDRESS_BOUNDARY_RE.match(line))
                    or _ITEM_LINE_RE.match(line)
                )
                if not field_values:
                    if not stripped:
                        if next_nonblank_idx <= idx:
                            next_nonblank_idx = idx + 1
                            while next_nonblank_idx < len(lines) and not lines[next_nonblank_idx].strip():
                                next_nonblank_idx += 1
                            next_nonblank_has_recipient = (
                                next_nonblank_idx < len(lines)
                                and _has_recipient_syntax(lines[next_nonblank_idx])
                            )
                        if next_nonblank_has_recipient:
                            continue
                    elif not is_boundary:
                        field_values.append(stripped)
                        continue
                else:
                    prev_tail = field_values[-1].rstrip()
                    is_continuation = not is_boundary and (
                        prev_tail.endswith((",", ";"))
                        or line[:1] in (" ", "\t")
                        or has_angle_email
                    )
                    if is_continuation:
                        last_segment = prev_tail.rsplit(",", 1)[-1].rsplit(";", 1)[-1]
                        if "@" not in last_segment and not prev_tail.endswith((",", ";")):
                            field_values[-1] = f"{prev_tail} {stripped}"
                        else:
                            field_values.append(stripped)
                        continue
                _flush_header()

            out.append(line)

        _flush_header()
        return "\n".join(out)

    redacted = _RECIPIENT_LABEL_RE.sub(_redact_recipient, segment)
    redacted = _GREETING_NAME_RE.sub(_redact_greeting, redacted)
    return _redact_forwarded_headers(redacted)


_EXPLICIT_CURRENCY_SUFFIX_RE = re.compile(rf"{_VND_CURRENCY_PATTERN}\s*$", re.IGNORECASE)
_THOUSAND_SEPARATED_AMOUNT_RE = re.compile(rf"^{_VND_GROUPED_NUMBER_PATTERN}$")
_ADDRESS_CONTINUATION_HINT_RE = re.compile(
    r"(?i)(?:^|[\s,./-])(?:phường|quận|huyện|xã|thị\s*trấn|tỉnh|thành\s*phố"
    r"|đường|hẻm|ngõ|ngách|tầng|lầu|phòng|số\s*nhà|lô"
    r"|tòa(?:\s*nhà)?|chung\s*cư|khu\s*phố|ktx|ward|district|province|city|street"
    r"|postal\s*code|zip\s*code|tp\.?)(?=$|[\s,./:-])"
)


def _is_unambiguous_item_boundary(line: str) -> bool:
    table_match = _TABLE_ITEM_ROW_RE.match(line)
    if table_match:
        return int(table_match.group(2)) > 0 and _parse_vnd_int(table_match.group(3)) > 0
    match = _ITEM_LINE_RE.match(line)
    if not match:
        return False
    if _EXPLICIT_CURRENCY_SUFFIX_RE.search(line):
        return True
    has_quantity = match.group(2) is not None
    has_grouped_price = bool(_THOUSAND_SEPARATED_AMOUNT_RE.match(match.group(3)))
    if has_quantity and has_grouped_price:
        return True
    if _ADDRESS_CONTINUATION_HINT_RE.search(match.group(1)):
        return False
    return has_quantity or has_grouped_price


def _is_address_terminator(line: str) -> bool:
    return bool(_ADDRESS_BOUNDARY_RE.match(line) or _is_unambiguous_item_boundary(line))


def _redact_multiline_addresses(segment: str) -> str:
    lines = segment.splitlines()
    out: list[str] = []
    in_address_block = False
    awaiting_address_value = False
    after_address_blank = False
    for line in lines:
        label_match = _ADDRESS_LABEL_RE.match(line)
        if label_match:
            out.append(_ADDRESS_LABEL_RE.sub(r"\1[REDACTED_ADDRESS]", line))
            in_address_block = True
            awaiting_address_value = not bool(label_match.group(2).strip())
            after_address_blank = False
            continue
        if after_address_blank:
            if not line.strip():
                continue
            if _is_address_terminator(line):
                after_address_blank = False
                out.append("")
                out.append(line)
                continue
            in_address_block = True
            after_address_blank = False
            continue
        if in_address_block:
            if not line.strip():
                if awaiting_address_value:
                    continue
                in_address_block = False
                after_address_blank = True
                continue
            elif _is_address_terminator(line):
                in_address_block = False
                awaiting_address_value = False
                after_address_blank = False
                out.append(line)
            else:
                # Continuation line of a multiline delivery address (e.g. <br>-split street/ward).
                awaiting_address_value = False
                continue
        else:
            out.append(line)
    return "\n".join(out)


def _apply_pii_redactions(segment: str, captured_names: list[str]) -> str:
    redacted = segment
    for name in captured_names:
        redacted = re.sub(re.escape(name), "[REDACTED_NAME]", redacted, flags=re.IGNORECASE)
    redacted = _PHONE_LABEL_RE.sub(r"\1[REDACTED_PHONE]", redacted)
    redacted = _VN_PHONE_RE.sub("[REDACTED_PHONE]", redacted)
    redacted = _redact_multiline_addresses(redacted)
    redacted = _PERSONAL_EMAIL_RE.sub("[REDACTED_EMAIL]", redacted)
    return redacted


def _extract_allowlisted_subject(subject: str) -> str:
    """Allowlist only the Shopee order ID from subject; never pass free-form subject to Gemini."""
    cleaned = subject.strip()
    match = _SUBJECT_ORDER_ID_RE.search(cleaned) or _ORDER_ID_RE.search(cleaned)
    if match:
        return f"#{match.group(1).upper()}"
    return ""


def strip_html_and_redact_pii(
    *,
    subject: str,
    html_body: str | None,
    text_body: str | None,
    date: str | None = None,
) -> EmailParserInput:
    """Strip HTML boilerplate and redact recipient name, phone, address, and personal emails in memory."""
    selected_body = _select_preferred_body(html_body=html_body, text_body=text_body)

    captured_names: list[str] = []
    body_stage = _extract_names_and_redact(selected_body, captured_names)

    safe_subject = _extract_allowlisted_subject(subject)
    redacted_body = _apply_pii_redactions(body_stage, captured_names)

    return EmailParserInput(
        subject=safe_subject,
        redacted_text=redacted_body,
        date=date,
    )


def evaluate_math_cross_check(parsed: ParsedShopeeEmail) -> tuple[bool, str | None]:
    """Treat total_paid as authoritative; flag needs_review when items missing or delta > 2,000đ."""
    if not parsed.items:
        return True, "empty_items"
    if parsed.extraction_partial:
        return True, "partial_items"

    items_sum = sum(item.line_total for item in parsed.items)
    computed_total = items_sum + parsed.shipping_fee - parsed.discount_total
    if abs(computed_total - parsed.total_paid) > MATH_TOLERANCE_VND:
        return True, "math_mismatch"
    return False, None


def _parse_vnd_int(raw: str) -> int:
    digits = re.sub(r"[^\d]", "", raw)
    return int(digits) if digits else 0


def _classify_item_category(name: str) -> ItemCategory:
    lowered = name.lower()
    if any(k in lowered for k in ("sữa rửa mặt", "sữa tắm", "kem", "dầu gội", "bàn chải", "khẩu trang")):
        return "personal_care"
    if any(k in lowered for k in ("bút", "vở", "sách", "sổ tay", "sổ", "giấy", "tài liệu", "thước", "balo")):
        return "study"
    if any(k in lowered for k in ("cà phê", "trà", "bánh", "nước", "snack", "mì", "sữa")):
        return "snacks_drinks"
    if any(k in lowered for k in ("áo", "quần", "giày", "dép", "váy", "nón", "tất")):
        return "fashion"
    if any(k in lowered for k in ("cáp", "sạc", "tai nghe", "ốp lưng", "chuột", "usb", "pin")):
        return "tech_accessories"
    if any(k in lowered for k in ("chăn", "gối", "đèn", "móc", "kệ", "bàn", "ly", "nồi")):
        return "dorm_living"
    return "other"


def _parse_order_date(raw_date: str | None) -> dt.date:
    fallback = dt.datetime.now(LOCAL_TZ).date()
    cleaned = (raw_date or "").strip()
    if not cleaned:
        return fallback
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", cleaned):
        try:
            return dt.date.fromisoformat(cleaned)
        except ValueError:
            return fallback
    parsed_dt: dt.datetime | None = None
    try:
        parsed_dt = dt.datetime.fromisoformat(cleaned.replace("Z", "+00:00"))
    except ValueError:
        try:
            parsed_dt = parsedate_to_datetime(cleaned)
        except (TypeError, ValueError):
            parsed_dt = None
    if parsed_dt is not None:
        if parsed_dt.tzinfo is not None:
            return parsed_dt.astimezone(LOCAL_TZ).date()
        return parsed_dt.date()
    try:
        return dt.date.fromisoformat(cleaned[:10])
    except ValueError:
        return fallback


_SUMMARY_LABEL_RE = re.compile(
    r"(?:tổng(?:\s*(?:thanh\s*toán|tiền\s*hàng|tiền\s*thanh\s*toán|cộng))?"
    r"|phí\s*(?:vận\s*chuyển|ship)"
    r"|giảm\s*giá(?:\s*(?:voucher(?:\s*shopee)?|shopee))?"
    r"|voucher(?:\s*(?:shopee|shop|của\s*shop))?"
    r"|ưu\s*đãi"
    r"|mã\s*đơn(?:\s*hàng)?"
    r"|total\s*paid"
    r"|shipping\s*fee"
    r"|discount(?:\s*total)?)\s*[:：]?",
    re.IGNORECASE,
)


def _is_summary_label(text: str) -> bool:
    return bool(_SUMMARY_LABEL_RE.fullmatch(text.strip()))


def _parse_item_line(line: str) -> tuple[ParsedOrderItem | None, bool]:
    """Parse an HTML table item row or plain-text item line into (item, zero_qty_partial)."""
    table_match = _TABLE_ITEM_ROW_RE.match(line)
    if table_match:
        name = table_match.group(1).strip()
        if not name or _is_summary_label(name):
            return None, False
        qty = int(table_match.group(2))
        if qty <= 0:
            return None, True
        unit_price = _parse_vnd_int(table_match.group(3))
        if unit_price <= 0:
            return None, False
        return (
            ParsedOrderItem(
                name=name,
                quantity=qty,
                unit_price=unit_price,
                line_total=qty * unit_price,
                item_category=_classify_item_category(name),
            ),
            False,
        )

    if "|" in line:
        return None, False

    item_match = _ITEM_LINE_RE.match(line)
    if not item_match:
        return None, False
    name = item_match.group(1).strip()
    if not name or _is_summary_label(name):
        return None, False
    qty = int(item_match.group(2)) if item_match.group(2) else 1
    if qty <= 0:
        return None, True
    line_total = _parse_vnd_int(item_match.group(3))
    if line_total <= 0:
        return None, False
    unit_price = line_total // qty
    return (
        ParsedOrderItem(
            name=name,
            quantity=qty,
            unit_price=unit_price,
            line_total=line_total,
            item_category=_classify_item_category(name),
        ),
        False,
    )


class DeterministicShopeeEmailParser:
    """Deterministic parser for CI, Local Dev Mode, and fallback when Gemini is unconfigured."""

    async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
        text = parser_input.redacted_text

        order_id_match = _ORDER_ID_RE.search(text) or _SUBJECT_ORDER_ID_RE.search(
            parser_input.subject
        )
        external_order_id = order_id_match.group(1).upper() if order_id_match else None

        total_match = _TOTAL_PAID_RE.search(text)
        total_paid = _parse_vnd_int(total_match.group(1)) if total_match else 1
        if total_paid <= 0:
            total_paid = 1

        ship_match = _SHIPPING_FEE_RE.search(text)
        shipping_fee = _parse_vnd_int(ship_match.group(1)) if ship_match else 0

        discount_match = _DISCOUNT_RE.search(text)
        discount_total = _parse_vnd_int(discount_match.group(1)) if discount_match else 0

        lowered = text.lower()
        if "thanh toán khi nhận hàng" in lowered or re.search(r"\bcod\b", lowered):
            payment_method: PaymentMethod = "cod"
        elif "shopeepay" in lowered:
            payment_method = "shopeepay"
        elif "spaylater" in lowered:
            payment_method = "spaylater"
        elif "chuyển khoản" in lowered or "bank" in lowered:
            payment_method = "bank_transfer"
        elif "thẻ" in lowered or "visa" in lowered or "mastercard" in lowered:
            payment_method = "card"
        else:
            payment_method = "unknown"

        extraction_partial = False
        items: list[ParsedOrderItem] = []
        for line in text.splitlines():
            parsed_item, zero_qty_partial = _parse_item_line(line)
            if zero_qty_partial:
                extraction_partial = True
            if parsed_item is not None:
                items.append(parsed_item)

        order_date = _parse_order_date(parser_input.date)

        return ParsedShopeeEmail(
            external_order_id=external_order_id,
            merchant="Shopee",
            order_date=order_date,
            total_paid=total_paid,
            shipping_fee=shipping_fee,
            discount_total=discount_total,
            payment_method=payment_method,
            items=items,
            extraction_partial=extraction_partial,
        )


class GeminiEmailParser:
    """Gemini structured-output parser for redacted Shopee Vietnam order emails."""

    def __init__(
        self,
        *,
        client: Any,
        model: str,
        timeout_seconds: float = 15.0,
    ) -> None:
        self._client = client
        self._model = model
        self._timeout_seconds = timeout_seconds

    async def parse(self, parser_input: EmailParserInput) -> ParsedShopeeEmail:
        from google.genai import types

        prompt = (
            "Trích xuất thông tin đơn hàng Shopee Việt Nam từ nội dung email đã ẩn danh dưới đây.\n"
            f"Tiêu đề: {parser_input.subject}\n"
            f"Nội dung:\n{parser_input.redacted_text}"
        )
        config = types.GenerateContentConfig(
            system_instruction=(
                "Bạn là bộ trích xuất hóa đơn Shopee Việt Nam. Trả về JSON đúng schema. "
                "Mọi số tiền là số nguyên VND (ví dụ 185000). "
                "item_category chỉ được chọn trong: study, snacks_drinks, fashion, "
                "tech_accessories, personal_care, dorm_living, other."
            ),
            response_mime_type="application/json",
            response_schema=ParsedShopeeEmail,
            temperature=0.0,
        )
        response = await asyncio.wait_for(
            self._client.aio.models.generate_content(
                model=self._model,
                contents=prompt,
                config=config,
            ),
            timeout=self._timeout_seconds,
        )
        raw_text = getattr(response, "text", None) or ""
        data = json.loads(raw_text)
        raw_items = data.get("items") or []
        normalized_items = [
            ParsedOrderItem(
                name=str(item.get("name") or "Sản phẩm Shopee").strip() or "Sản phẩm Shopee",
                quantity=max(1, int(item.get("quantity") or 1)),
                unit_price=max(0, int(item.get("unit_price") or 0)),
                line_total=max(0, int(item.get("line_total") or 0)),
                item_category=normalize_item_category(item.get("item_category")),
            )
            for item in raw_items
            if isinstance(item, dict)
        ]
        return ParsedShopeeEmail(
            external_order_id=data.get("external_order_id"),
            merchant=str(data.get("merchant") or "Shopee"),
            order_date=data.get("order_date"),
            total_paid=max(1, int(data.get("total_paid") or 1)),
            shipping_fee=max(0, int(data.get("shipping_fee") or 0)),
            discount_total=max(0, int(data.get("discount_total") or 0)),
            payment_method=normalize_payment_method(data.get("payment_method")),
            items=normalized_items,
            extraction_partial=bool(data.get("extraction_partial", False)),
        )


def build_sample_shopee_email_payload(
    *,
    alias_email: str,
    unique_suffix: str,
) -> dict[str, str]:
    """Build a realistic Shopee Vietnam order confirmation fixture (with PII for redaction)."""
    order_sn = f"TEST{unique_suffix.upper()[:10]}"
    return {
        "to": alias_email,
        "from": "Shopee <order@shopee.vn>",
        "subject": f"Xác nhận đơn hàng #{order_sn}",
        "message_id": f"<sample-{unique_suffix}@test.carenta.app>",
        "html_body": (
            "<html><body>"
            "<p>Xin chào Sinh viên Mẫu,</p>"
            "<p>Tên người nhận: Sinh viên Mẫu</p>"
            "<p>Số điện thoại: 0901 234 567</p>"
            "<p>Địa chỉ nhận hàng: KTX Khu B ĐHQG, Thủ Đức, TP. Hồ Chí Minh</p>"
            f"<p>Mã đơn hàng: {order_sn}</p>"
            "<p>- Sổ tay ghi chép A5 x1 - 45.000đ</p>"
            "<p>- Cáp sạc nhanh USB-C 1m x1 - 85.000đ</p>"
            "<p>Phí vận chuyển: 15.000đ</p>"
            "<p>Giảm giá Voucher Shopee: 10.000đ</p>"
            "<p>Phương thức thanh toán: ShopeePay</p>"
            "<p>Tổng thanh toán: 135.000đ</p>"
            "</body></html>"
        ),
    }
