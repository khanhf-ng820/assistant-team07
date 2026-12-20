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

const UNICODE_WORD_CHAR = /[\p{L}\p{N}]/u;
const ASCII_DIGIT = /[0-9]/;
const WHITESPACE = /\s/;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && UNICODE_WORD_CHAR.test(ch);
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ASCII_DIGIT.test(ch);
}

function isWhitespace(ch: string | undefined): boolean {
  return ch !== undefined && WHITESPACE.test(ch);
}

function countRun(text: string, start: number, char: string): number {
  let end = start;
  while (end < text.length && text[end] === char) {
    end += 1;
  }
  return end - start;
}

function nextPosition(positions: readonly number[], ptr: number, minIdx: number): number {
  while (ptr < positions.length && positions[ptr] < minIdx) {
    ptr += 1;
  }
  return ptr;
}

/**
 * Parses inline Markdown tokens for a single line in strictly O(n) time.
 */
export function parseInlineMarkdown(text: string): MarkdownInlineToken[] {
  if (text.length === 0) {
    return [];
  }

  // Pre-scan candidate closer and opener indices once so malformed/unclosed delimiters never backtrack quadratically.
  const backtickClosers: number[] = [];
  const boldOpeners: number[] = [];
  const boldClosers: number[] = [];
  const starItalicOpeners: number[] = [];
  const starItalicClosers: number[] = [];
  const underscoreItalicOpeners: number[] = [];
  const underscoreItalicClosers: number[] = [];

  for (let idx = 0; idx < text.length; idx += 1) {
    const ch = text[idx];
    if (ch === '`') {
      const len = countRun(text, idx, '`');
      if (len === 1) {
        backtickClosers.push(idx);
      }
      idx += len - 1;
    } else if (ch === '*') {
      const len = countRun(text, idx, '*');
      if (len === 2) {
        if (idx + 2 < text.length && !isWhitespace(text[idx + 2])) {
          boldOpeners.push(idx);
        }
        if (idx > 0 && !isWhitespace(text[idx - 1])) {
          boldClosers.push(idx);
        }
      } else if (len === 1) {
        const betweenDigits = isDigit(text[idx - 1]) && isDigit(text[idx + 1]);
        if (idx + 1 < text.length && !isWhitespace(text[idx + 1]) && !betweenDigits) {
          starItalicOpeners.push(idx);
        }
        if (idx > 0 && !isWhitespace(text[idx - 1]) && !betweenDigits) {
          starItalicClosers.push(idx);
        }
      }
      idx += len - 1;
    } else if (ch === '_') {
      const len = countRun(text, idx, '_');
      if (len === 1) {
        if (idx + 1 < text.length && !isWordChar(text[idx - 1]) && !isWhitespace(text[idx + 1])) {
          underscoreItalicOpeners.push(idx);
        }
        if (idx > 0 && !isWhitespace(text[idx - 1]) && !isWordChar(text[idx + 1])) {
          underscoreItalicClosers.push(idx);
        }
      }
      idx += len - 1;
    }
  }

  const tokens: MarkdownInlineToken[] = [];
  const plainChunks: string[] = [];
  let backtickPtr = 0;
  let boldOpenPtr = 0;
  let boldPtr = 0;
  let starOpenPtr = 0;
  let starPtr = 0;
  let underOpenPtr = 0;
  let underPtr = 0;

  const flushPlain = () => {
    if (plainChunks.length > 0) {
      tokens.push({ type: 'text', text: plainChunks.join('') });
      plainChunks.length = 0;
    }
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    if (ch === '`') {
      const len = countRun(text, i, '`');
      if (len === 1) {
        backtickPtr = nextPosition(backtickClosers, backtickPtr, i + 2);
        const closeIdx = backtickPtr < backtickClosers.length ? backtickClosers[backtickPtr] : -1;
        if (closeIdx > i + 1) {
          flushPlain();
          tokens.push({ type: 'code', text: text.slice(i + 1, closeIdx) });
          i = closeIdx + 1;
          continue;
        }
      }
      plainChunks.push(text.slice(i, i + len));
      i += len;
      continue;
    }

    if (ch === '*') {
      const len = countRun(text, i, '*');
      if (len === 2 && !isWhitespace(text[i + 2])) {
        boldPtr = nextPosition(boldClosers, boldPtr, i + 3);
        const closeIdx = boldPtr < boldClosers.length ? boldClosers[boldPtr] : -1;
        boldOpenPtr = nextPosition(boldOpeners, boldOpenPtr, i + 2);
        const nextOpenIdx = boldOpenPtr < boldOpeners.length ? boldOpeners[boldOpenPtr] : -1;
        if (closeIdx > i + 2 && (nextOpenIdx === -1 || nextOpenIdx >= closeIdx)) {
          flushPlain();
          tokens.push({ type: 'bold', text: text.slice(i + 2, closeIdx) });
          i = closeIdx + 2;
          continue;
        }
      } else if (
        len === 1 &&
        !isWhitespace(text[i + 1]) &&
        !(isDigit(text[i - 1]) && isDigit(text[i + 1]))
      ) {
        starPtr = nextPosition(starItalicClosers, starPtr, i + 2);
        const closeIdx = starPtr < starItalicClosers.length ? starItalicClosers[starPtr] : -1;
        starOpenPtr = nextPosition(starItalicOpeners, starOpenPtr, i + 1);
        const nextOpenIdx =
          starOpenPtr < starItalicOpeners.length ? starItalicOpeners[starOpenPtr] : -1;
        if (closeIdx > i + 1 && (nextOpenIdx === -1 || nextOpenIdx >= closeIdx)) {
          flushPlain();
          tokens.push({ type: 'italic', text: text.slice(i + 1, closeIdx) });
          i = closeIdx + 1;
          continue;
        }
      }
      plainChunks.push(text.slice(i, i + len));
      i += len;
      continue;
    }

    if (ch === '_') {
      const len = countRun(text, i, '_');
      if (len === 1 && !isWordChar(text[i - 1]) && !isWhitespace(text[i + 1])) {
        underPtr = nextPosition(underscoreItalicClosers, underPtr, i + 2);
        const closeIdx =
          underPtr < underscoreItalicClosers.length ? underscoreItalicClosers[underPtr] : -1;
        underOpenPtr = nextPosition(underscoreItalicOpeners, underOpenPtr, i + 1);
        const nextOpenIdx =
          underOpenPtr < underscoreItalicOpeners.length ? underscoreItalicOpeners[underOpenPtr] : -1;
        if (closeIdx > i + 1 && (nextOpenIdx === -1 || nextOpenIdx >= closeIdx)) {
          flushPlain();
          tokens.push({ type: 'italic', text: text.slice(i + 1, closeIdx) });
          i = closeIdx + 1;
          continue;
        }
      }
      plainChunks.push(text.slice(i, i + len));
      i += len;
      continue;
    }

    plainChunks.push(ch);
    i += 1;
  }

  flushPlain();
  return tokens;
}

const HEADING_RE = /^(#{1,3})\s+(.+)$/;
const BULLET_LIST_RE = /^\s*[-*•]\s+(.+)$/;
const NUMBERED_LIST_RE = /^\s*(\d+\.)\s+(.+)$/;

function matchHeading(line: string): { level: 1 | 2 | 3; content: string } | null {
  const match = HEADING_RE.exec(line);
  if (!match) {
    return null;
  }
  const content = match[2].trim();
  if (content.length === 0) {
    return null;
  }
  const level = match[1].length as 1 | 2 | 3;
  return { level, content };
}

function matchBulletItem(line: string): string | null {
  const match = BULLET_LIST_RE.exec(line);
  if (!match) {
    return null;
  }
  const content = match[1].trim();
  return content.length > 0 ? content : null;
}

function matchNumberedItem(line: string): { marker: string; content: string } | null {
  const match = NUMBERED_LIST_RE.exec(line);
  if (!match) {
    return null;
  }
  const content = match[2].trim();
  return content.length > 0 ? { marker: match[1], content } : null;
}

/**
 * Parses assistant Markdown text into typed block and inline nodes.
 */
export function parseChatMarkdown(text: string): MarkdownBlock[] {
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let lineIdx = 0;

  while (lineIdx < lines.length) {
    const line = lines[lineIdx];
    if (line.trim().length === 0) {
      lineIdx += 1;
      continue;
    }

    const heading = matchHeading(line);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading.level,
        tokens: parseInlineMarkdown(heading.content),
      });
      lineIdx += 1;
      continue;
    }

    const firstBullet = matchBulletItem(line);
    if (firstBullet !== null) {
      const items: MarkdownInlineToken[][] = [parseInlineMarkdown(firstBullet)];
      lineIdx += 1;
      while (lineIdx < lines.length) {
        const nextBullet = matchBulletItem(lines[lineIdx]);
        if (nextBullet === null) {
          break;
        }
        items.push(parseInlineMarkdown(nextBullet));
        lineIdx += 1;
      }
      blocks.push({ type: 'bullet_list', items });
      continue;
    }

    const firstNumbered = matchNumberedItem(line);
    if (firstNumbered) {
      const items: MarkdownNumberedListItem[] = [
        { marker: firstNumbered.marker, tokens: parseInlineMarkdown(firstNumbered.content) },
      ];
      lineIdx += 1;
      while (lineIdx < lines.length) {
        const nextNumbered = matchNumberedItem(lines[lineIdx]);
        if (!nextNumbered) {
          break;
        }
        items.push({
          marker: nextNumbered.marker,
          tokens: parseInlineMarkdown(nextNumbered.content),
        });
        lineIdx += 1;
      }
      blocks.push({ type: 'numbered_list', items });
      continue;
    }

    const paragraphLines: MarkdownInlineToken[][] = [parseInlineMarkdown(line)];
    lineIdx += 1;
    while (lineIdx < lines.length) {
      const nextLine = lines[lineIdx];
      if (
        nextLine.trim().length === 0 ||
        matchHeading(nextLine) !== null ||
        matchBulletItem(nextLine) !== null ||
        matchNumberedItem(nextLine) !== null
      ) {
        break;
      }
      paragraphLines.push(parseInlineMarkdown(nextLine));
      lineIdx += 1;
    }
    blocks.push({ type: 'paragraph', lines: paragraphLines });
  }

  return blocks;
}
