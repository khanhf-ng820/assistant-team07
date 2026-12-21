#!/usr/bin/env node
'use strict';

const { execFileSync } = require('node:child_process');

const INTERACTIVE_STYLE_RE = /(button|action|chip|retry)/i;
const MIN_TOUCH_TARGET_DP = 48;

function isIdentStart(ch) {
  return (
    (ch >= 'a' && ch <= 'z') ||
    (ch >= 'A' && ch <= 'Z') ||
    ch === '_' ||
    ch === '$'
  );
}

function isIdentPart(ch) {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9');
}

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

function findEnclosingNamedStyle(braceStack) {
  for (let idx = braceStack.length - 1; idx >= 0; idx -= 1) {
    if (braceStack[idx].name !== null) {
      return braceStack[idx].name;
    }
  }
  return null;
}

function skipStringLiteral(source, startIndex) {
  const quote = source[startIndex];
  const len = source.length;
  let i = startIndex + 1;
  let newlines = 0;

  while (i < len) {
    const ch = source[i];
    if (ch === '\\') {
      if (i + 1 < len && source[i + 1] === '\n') {
        newlines += 1;
      }
      i += 2;
      continue;
    }
    if (ch === '\n') {
      newlines += 1;
    }
    if (ch === quote) {
      return {
        nextIndex: i + 1,
        newlines,
        value: source.slice(startIndex + 1, i),
      };
    }
    i += 1;
  }

  return {
    nextIndex: len,
    newlines,
    value: source.slice(startIndex + 1),
  };
}

function parseAddedLinesByFile(unifiedDiff) {
  const addedByFile = new Map();
  let currentFile = null;
  const lines = unifiedDiff.split('\n');

  for (let i = 0; i < lines.length; i += 1) {
    const row = lines[i];
    if (row.startsWith('+++ ')) {
      const target = row.slice(4).trim();
      if (target === '/dev/null') {
        currentFile = null;
      } else {
        currentFile = target.startsWith('b/') ? target.slice(2) : target;
      }
      continue;
    }

    if (!currentFile || !row.startsWith('@@ ')) {
      continue;
    }

    const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (!match) {
      continue;
    }

    const startLine = Number(match[1]);
    const count = match[2] === undefined ? 1 : Number(match[2]);
    if (count === 0) {
      continue;
    }

    let lineSet = addedByFile.get(currentFile);
    if (!lineSet) {
      lineSet = new Set();
      addedByFile.set(currentFile, lineSet);
    }
    for (let offset = 0; offset < count; offset += 1) {
      lineSet.add(startLine + offset);
    }
  }

  return addedByFile;
}

function findSmallTouchTargetsInFile(filePath, source, addedLines) {
  const violations = [];
  if (!addedLines || addedLines.size === 0) {
    return violations;
  }

  const braceStack = [];
  const len = source.length;
  let i = 0;
  let line = 1;
  let lastKey = null;
  let pendingKey = null;

  while (i < len) {
    const ch = source[i];

    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }

    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') {
      i += 1;
      continue;
    }

    // Single-line comment
    if (ch === '/' && i + 1 < len && source[i + 1] === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === '/' && i + 1 < len && source[i + 1] === '*') {
      i += 2;
      while (i < len) {
        if (source[i] === '\n') {
          line += 1;
        } else if (source[i] === '*' && i + 1 < len && source[i + 1] === '/') {
          i += 2;
          break;
        }
        i += 1;
      }
      continue;
    }

    // String / template literals
    if (ch === "'" || ch === '"' || ch === '`') {
      const skipped = skipStringLiteral(source, i);
      line += skipped.newlines;
      if (pendingKey === 'minHeight') {
        pendingKey = null;
        lastKey = null;
      } else {
        lastKey = skipped.value;
      }
      i = skipped.nextIndex;
      continue;
    }

    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < len && isIdentPart(source[i])) {
        i += 1;
      }
      const ident = source.slice(start, i);
      if (pendingKey === 'minHeight') {
        pendingKey = null;
      }
      lastKey = ident;
      continue;
    }

    if (ch === ':') {
      pendingKey = lastKey;
      lastKey = null;
      i += 1;
      continue;
    }

    if (ch === '{') {
      braceStack.push({ name: pendingKey });
      pendingKey = null;
      lastKey = null;
      i += 1;
      continue;
    }

    if (ch === '}') {
      if (braceStack.length > 0) {
        braceStack.pop();
      }
      pendingKey = null;
      lastKey = null;
      i += 1;
      continue;
    }

    if (
      pendingKey === 'minHeight' &&
      (isDigit(ch) || (ch === '-' && i + 1 < len && isDigit(source[i + 1])))
    ) {
      const start = i;
      if (ch === '-') {
        i += 1;
      }
      while (i < len && isDigit(source[i])) {
        i += 1;
      }
      if (i < len && source[i] === '.' && i + 1 < len && isDigit(source[i + 1])) {
        i += 1;
        while (i < len && isDigit(source[i])) {
          i += 1;
        }
      }
      const value = Number(source.slice(start, i));
      const enclosing = findEnclosingNamedStyle(braceStack);
      if (
        enclosing &&
        INTERACTIVE_STYLE_RE.test(enclosing) &&
        value < MIN_TOUCH_TARGET_DP &&
        addedLines.has(line)
      ) {
        violations.push({
          filePath,
          line,
          styleName: enclosing,
          value,
        });
      }
      pendingKey = null;
      lastKey = null;
      continue;
    }

    if (ch === ',' || ch === ';') {
      pendingKey = null;
      lastKey = null;
    }
    i += 1;
  }

  return violations;
}

function checkStagedTouchTargets(repoRoot) {
  const diff = execFileSync(
    'git',
    [
      '-c',
      'core.quotepath=false',
      'diff',
      '--cached',
      '-U0',
      '--diff-filter=ACMR',
      '--',
      'apps/mobile/src/**',
      'apps/mobile/app/**',
    ],
    { cwd: repoRoot, encoding: 'utf8' }
  );

  const addedByFile = parseAddedLinesByFile(diff);
  const violations = [];

  for (const [filePath, addedLines] of addedByFile.entries()) {
    if (!/\.(ts|tsx|js|jsx)$/.test(filePath)) {
      continue;
    }
    const source = execFileSync('git', ['show', `:${filePath}`], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    violations.push(...findSmallTouchTargetsInFile(filePath, source, addedLines));
  }

  return violations;
}

function main() {
  const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
  }).trim();

  const violations = checkStagedTouchTargets(repoRoot);
  if (violations.length > 0) {
    console.error('ERROR: Interactive control minHeight below 48dp (apps/mobile/DESIGN_SYSTEM.md §1.3):');
    for (const v of violations) {
      console.error(`  ${v.filePath}:${v.line} (${v.styleName}: minHeight ${v.value})`);
    }
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  checkStagedTouchTargets,
  findSmallTouchTargetsInFile,
  parseAddedLinesByFile,
};
