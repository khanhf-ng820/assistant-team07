export type MarkdownInlineToken =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'bold'; readonly text: string }
  | { readonly type: 'italic'; readonly text: string }
  | { readonly type: 'code'; readonly text: string };

export interface MarkdownNumberedListItem {
  readonly marker: string;
  readonly tokens: readonly MarkdownInlineToken[];
}

export type MarkdownBlock =
  | { readonly type: 'paragraph'; readonly lines: readonly (readonly MarkdownInlineToken[])[] }
  | { readonly type: 'heading'; readonly level: 1 | 2 | 3; readonly tokens: readonly MarkdownInlineToken[] }
  | { readonly type: 'bullet_list'; readonly items: readonly (readonly MarkdownInlineToken[])[] }
  | { readonly type: 'numbered_list'; readonly items: readonly MarkdownNumberedListItem[] };

const MAX_MARKDOWN_LENGTH = 16_384;
const MAX_LIST_MARKER_DIGITS = 9;
const UNICODE_WORD_CHAR = /[\p{L}\p{N}]/u;
const ASCII_DIGIT = /[0-9]/;
const WHITESPACE = /\s/;
const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/;
const HTML_TAG_START = /<(\/?)([a-z][a-z0-9-]*)(?=[\s/>])|<![a-z]|<\?/iy;
const TRAILING_PUNCTUATION = /[\p{Pe}\p{Pf}.,!?;:']/u;
const EMPHASIS_DELIMITERS = ['**', '*', '_'] as const;

type EmphasisDelimiter = (typeof EMPHASIS_DELIMITERS)[number];

interface InlineSpan {
  readonly type: 'bold' | 'italic' | 'code';
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly end: number;
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && UNICODE_WORD_CHAR.test(ch);
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ASCII_DIGIT.test(ch);
}

function isWhitespace(ch: string | undefined): boolean {
  return ch !== undefined && WHITESPACE.test(ch);
}

function plainText(text: string): MarkdownInlineToken[] {
  return [{ type: 'text', text }];
}

function endOfRun(text: string, start: number, char: string): number {
  let end = start;
  while (end < text.length && text[end] === char) {
    end += 1;
  }
  return end;
}

function findCodeSpans(text: string): Map<number, InlineSpan> {
  const spans = new Map<number, InlineSpan>();
  let opener: number | undefined;
  for (let index = text.indexOf('`'); index !== -1;) {
    const end = endOfRun(text, index, '`');
    if (end === index + 1) {
      if (opener === undefined) {
        opener = index;
      } else {
        spans.set(opener, { type: 'code', contentStart: opener + 1, contentEnd: index, end });
        opener = undefined;
      }
    }
    index = text.indexOf('`', end);
  }
  return spans;
}

interface HtmlTag {
  readonly start: number;
  readonly end: number;
  readonly name?: string;
  readonly closing?: boolean;
}

function findHtmlTags(text: string, codeSpans: ReadonlyMap<number, InlineSpan>): HtmlTag[] {
  const tags: HtmlTag[] = [];
  for (let index = 0; index < text.length;) {
    const span = codeSpans.get(index);
    if (span) {
      index = span.end;
      continue;
    }
    if (text[index] !== '<') {
      index += 1;
      continue;
    }
    if (text.startsWith('<!--', index)) {
      const close = text.indexOf('-->', index + 4);
      const end = close === -1 ? text.length : close + 3;
      tags.push({ start: index, end });
      index = end;
      continue;
    }

    HTML_TAG_START.lastIndex = index;
    const match = HTML_TAG_START.exec(text);
    if (!match) {
      index += 1;
      continue;
    }

    let end = HTML_TAG_START.lastIndex;
    let quote: string | undefined;
    for (; end < text.length; end += 1) {
      const char = text[end];
      if (quote) {
        if (quote === char) {
          quote = undefined;
        }
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === '<' || char === '>') {
        break;
      }
    }
    if (text[end] === '>') {
      tags.push({
        start: index,
        end: end + 1,
        name: text[end - 1] === '/' ? undefined : match[2]?.toLowerCase(),
        closing: match[1] === '/',
      });
      end += 1;
    }
    index = end;
  }
  return tags;
}

function emphasisDelimiter(char: string, length: number): EmphasisDelimiter | undefined {
  if (char === '*' && length === 2) {
    return '**';
  }
  return length === 1 && (char === '*' || char === '_') ? char : undefined;
}

function urlClosingDelimiter(
  text: string,
  urlStart: number,
  urlEnd: number,
  hasBoldOpener: boolean,
): { delimiter: EmphasisDelimiter; index: number } | undefined {
  // Trailing prose punctuation can follow an emphasis closer without changing the URL.
  let end = urlEnd;
  while (end > urlStart && TRAILING_PUNCTUATION.test(text[end - 1])) {
    end -= 1;
  }
  const char = text[end - 1];
  if (char !== '*' && char !== '_') {
    return undefined;
  }
  const delimiter = char === '*' && hasBoldOpener && text[end - 2] === '*' ? '**' : char;
  const index = end - delimiter.length;

  // A matching opener at the start of a URL component makes the suffix URL data.
  let previous = index - 1;
  while (previous > urlStart && text[previous] !== char) {
    previous -= 1;
  }
  const markerStart = previous - delimiter.length + 1;
  if (previous < index - 1 && markerStart > urlStart
    && text.slice(markerStart, previous + 1) === delimiter
    && '/=?&#'.includes(text[markerStart - 1])) {
    return undefined;
  }
  return { delimiter, index };
}

function findEmphasisSpans(text: string, spans: Map<number, InlineSpan>): void {
  const openers: Partial<Record<EmphasisDelimiter, number>> = {};
  const urlClosers: Partial<Record<EmphasisDelimiter, number>> = {};
  const httpUrl = /https?:\/\/[^\s<>"`]+/iy;

  const closeEmphasis = (delimiter: EmphasisDelimiter, close: number): boolean => {
    const open = openers[delimiter];
    if (open === undefined) {
      return false;
    }
    spans.set(open, {
      type: delimiter === '**' ? 'bold' : 'italic',
      contentStart: open + delimiter.length,
      contentEnd: close,
      end: close + delimiter.length,
    });
    delete openers[delimiter];
    delete urlClosers[delimiter];
    return true;
  };

  const closeAtUrl = (delimiter: EmphasisDelimiter) => {
    const close = urlClosers[delimiter];
    if (close !== undefined) {
      closeEmphasis(delimiter, close);
    }
  };

  for (let index = 0; index < text.length;) {
    const code = spans.get(index);
    if (code) {
      index = code.end;
      continue;
    }

    const char = text[index];
    if ((char === 'h' || char === 'H') && !isWordChar(text[index - 1])) {
      httpUrl.lastIndex = index;
      if (httpUrl.test(text)) {
        const end = httpUrl.lastIndex;
        const closer = urlClosingDelimiter(text, index, end, openers['**'] !== undefined);
        if (closer && openers[closer.delimiter] !== undefined) {
          // Prefer an ordinary closer in the following prose over an ambiguous URL suffix.
          urlClosers[closer.delimiter] = closer.index;
        }
        index = end;
        continue;
      }
    }

    if (char !== '*' && char !== '_') {
      index += 1;
      continue;
    }

    const end = endOfRun(text, index, char);
    const delimiter = emphasisDelimiter(char, end - index);
    if (delimiter !== undefined) {
      const before = text[index - 1];
      const after = text[end];
      const multiplication = delimiter === '*' && isDigit(before) && isDigit(after);
      const canClose = index > 0 && !isWhitespace(before) && !multiplication
        && (delimiter !== '_' || !isWordChar(after));
      const canOpen = end < text.length && !isWhitespace(after) && !multiplication
        && (delimiter !== '_' || !isWordChar(before));
      if ((!canClose || !closeEmphasis(delimiter, index)) && canOpen) {
        closeAtUrl(delimiter);
        openers[delimiter] = index;
      }
    }
    index = end;
  }
  EMPHASIS_DELIMITERS.forEach(closeAtUrl);
}

/**
 * Parses inline Markdown in forward passes and leaves oversized input verbatim.
 */
export function parseInlineMarkdown(text: string): MarkdownInlineToken[] {
  if (text.length === 0) {
    return [];
  }
  if (text.length > MAX_MARKDOWN_LENGTH) {
    return plainText(text);
  }

  const spans = findCodeSpans(text);
  if (text.includes('<') && findHtmlTags(text, spans).length > 0) {
    return plainText(text);
  }
  findEmphasisSpans(text, spans);

  const tokens: MarkdownInlineToken[] = [];
  const append = (type: MarkdownInlineToken['type'], start: number, end: number) => {
    if (start < end) {
      tokens.push({ type, text: text.slice(start, end) });
    }
  };

  let emphasis: InlineSpan | undefined;
  let start = 0;
  for (let index = 0; index < text.length;) {
    if (emphasis?.contentEnd === index) {
      append(emphasis.type, start, index);
      index = emphasis.end;
      start = index;
      emphasis = undefined;
      continue;
    }

    const span = spans.get(index);
    if (span?.type === 'code') {
      append(emphasis?.type ?? 'text', start, index);
      append('code', span.contentStart, span.contentEnd);
      index = span.end;
      start = index;
    } else if (span && !emphasis) {
      append('text', start, index);
      emphasis = span;
      index = span.contentStart;
      start = index;
    } else {
      index += 1;
    }
  }
  append('text', start, text.length);
  return tokens;
}

function countTablePipes(line: string): number {
  if (!line.includes('|')) {
    return 0;
  }
  const codeSpans = findCodeSpans(line);
  let count = 0;
  for (let index = 0; index < line.length;) {
    const code = codeSpans.get(index);
    if (code) {
      index = code.end;
    } else if (line[index] === '\\') {
      index += 2;
    } else {
      if (line[index] === '|') {
        count += 1;
      }
      index += 1;
    }
  }
  return count;
}

function isTableDivider(line: string): boolean {
  const row = line.trim();
  const start = row.startsWith('|') ? 1 : 0;
  const end = row.endsWith('|') ? -1 : row.length;
  const cells = row.slice(start, end).split('|');
  return row.includes('|') && cells.every((cell) => /^:?-+:?$/.test(cell.trim()));
}

function findRawHtml(lines: readonly string[]) {
  const rawLines = new Set<number>();
  const openingLines = new Map<string, (number | undefined)[]>();
  const blockEnds = new Map<number, number>();

  // Pair standalone opening tags with their closers without rescanning block contents.
  lines.forEach((line, index) => {
    if (!line.includes('<')) {
      return;
    }
    const tags = findHtmlTags(line, findCodeSpans(line));
    if (tags.length === 0) {
      return;
    }
    rawLines.add(index);
    const first = line.length - line.trimStart().length;
    const last = line.trimEnd().length;

    for (const tag of tags) {
      if (tag.name === undefined) {
        continue;
      }
      const openers = openingLines.get(tag.name);
      if (tag.closing) {
        const start = openers?.pop();
        if (start !== undefined) {
          blockEnds.set(start, index);
        }
        continue;
      }
      const start = tag.start === first && tag.end === last ? index : undefined;
      if (openers) {
        openers.push(start);
      } else {
        openingLines.set(tag.name, [start]);
      }
    }
  });
  return { rawLines, blockEnds };
}

type LinePrefix =
  | { type: 'heading'; level: 1 | 2 | 3; content: string }
  | { type: 'bullet_list'; content: string }
  | { type: 'numbered_list'; marker: string; content: string };

function readLinePrefix(line: string, trimmed: string): LinePrefix | undefined {
  if (line[0] === '#') {
    const level = endOfRun(line, 0, '#');
    if ((level === 1 || level === 2 || level === 3) && isWhitespace(trimmed[level])) {
      return { type: 'heading', level, content: trimmed.slice(level + 1).trimStart() };
    }
  }

  if ('-*•'.includes(trimmed[0]) && isWhitespace(trimmed[1])) {
    return { type: 'bullet_list', content: trimmed.slice(2).trimStart() };
  }

  let digits = 0;
  while (isDigit(trimmed[digits])) {
    digits += 1;
  }
  if (digits > 0 && digits <= MAX_LIST_MARKER_DIGITS
    && trimmed[digits] === '.' && isWhitespace(trimmed[digits + 1])) {
    return {
      type: 'numbered_list',
      marker: trimmed.slice(0, digits + 1),
      content: trimmed.slice(digits + 2).trimStart(),
    };
  }
  return undefined;
}

type BlockGroup =
  | { type: 'paragraph'; lines: MarkdownInlineToken[][] }
  | { type: 'bullet_list'; items: MarkdownInlineToken[][] }
  | { type: 'numbered_list'; items: MarkdownNumberedListItem[] };

/**
 * Parses assistant Markdown with a forward line scan and bounded formatting work.
 */
export function parseChatMarkdown(text: string): MarkdownBlock[] {
  if (text.length > MAX_MARKDOWN_LENGTH) {
    return [{ type: 'paragraph', lines: [plainText(text)] }];
  }

  const lines = text.split(LINE_BREAK);
  const html = findRawHtml(lines);
  const blocks: MarkdownBlock[] = [];
  let group: BlockGroup | undefined;
  let inTable = false;
  let htmlEnd = -1;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    htmlEnd = Math.max(htmlEnd, html.blockEnds.get(index) ?? -1);
    const inHtmlBlock = index <= htmlEnd;
    if (!inHtmlBlock && trimmed.length === 0) {
      group = undefined;
      inTable = false;
      continue;
    }

    const pipes = inHtmlBlock ? 0 : countTablePipes(line);
    inTable = pipes > 0 && (inTable || isTableDivider(lines[index + 1] ?? ''));
    const literal = inHtmlBlock || html.rawLines.has(index) || inTable
      || (pipes > 1 && trimmed.startsWith('|'));
    const prefix = literal ? undefined : readLinePrefix(line, trimmed);

    switch (prefix?.type) {
      case 'heading':
        blocks.push({ type: 'heading', level: prefix.level, tokens: parseInlineMarkdown(prefix.content) });
        group = undefined;
        break;
      case 'bullet_list':
        if (group?.type !== 'bullet_list') {
          group = { type: 'bullet_list', items: [] };
          blocks.push(group);
        }
        group.items.push(parseInlineMarkdown(prefix.content));
        break;
      case 'numbered_list':
        if (group?.type !== 'numbered_list') {
          group = { type: 'numbered_list', items: [] };
          blocks.push(group);
        }
        group.items.push({ marker: prefix.marker, tokens: parseInlineMarkdown(prefix.content) });
        break;
      default:
        if (group?.type !== 'paragraph') {
          group = { type: 'paragraph', lines: [] };
          blocks.push(group);
        }
        group.lines.push(literal ? plainText(line) : parseInlineMarkdown(line));
    }
  }
  return blocks;
}
