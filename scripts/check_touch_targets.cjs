#!/usr/bin/env node
'use strict';

const { execFileSync } = require('node:child_process');
const path = require('node:path');

const INTERACTIVE_STYLE_RE = /(button|action|chip|retry)/i;
const MIN_TOUCH_TARGET_DP = 48;

let cachedTypeScript = null;

function loadTypeScript() {
  if (cachedTypeScript) {
    return cachedTypeScript;
  }
  const mobileTsPath = path.resolve(__dirname, '../apps/mobile/node_modules/typescript');
  try {
    cachedTypeScript = require(mobileTsPath);
  } catch {
    cachedTypeScript = require('typescript');
  }
  return cachedTypeScript;
}

function getScriptKind(ts, filePath) {
  if (filePath.endsWith('.tsx')) {
    return ts.ScriptKind.TSX;
  }
  if (filePath.endsWith('.ts')) {
    return ts.ScriptKind.TS;
  }
  if (filePath.endsWith('.jsx')) {
    return ts.ScriptKind.JSX;
  }
  if (filePath.endsWith('.js')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TSX;
}

function unwrapExpression(ts, expr) {
  let current = expr;
  while (current) {
    if (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(current))
    ) {
      current = current.expression;
      continue;
    }
    break;
  }
  return current;
}

function getStaticPropertyName(ts, nameNode) {
  if (
    ts.isIdentifier(nameNode) ||
    ts.isStringLiteral(nameNode) ||
    ts.isNoSubstitutionTemplateLiteral(nameNode)
  ) {
    return nameNode.text;
  }
  return null;
}

function extractNumericLiteralValue(ts, expr) {
  const node = unwrapExpression(ts, expr);
  if (ts.isNumericLiteral(node)) {
    const value = Number(node.text);
    return Number.isFinite(value) ? value : null;
  }
  if (
    ts.isPrefixUnaryExpression(node) &&
    (node.operator === ts.SyntaxKind.MinusToken || node.operator === ts.SyntaxKind.PlusToken)
  ) {
    const operand = unwrapExpression(ts, node.operand);
    if (ts.isNumericLiteral(operand)) {
      const raw = Number(operand.text);
      if (!Number.isFinite(raw)) {
        return null;
      }
      const value = node.operator === ts.SyntaxKind.MinusToken ? -raw : raw;
      return value === 0 ? 0 : value;
    }
  }
  return null;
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

  const ts = loadTypeScript();
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    false,
    getScriptKind(ts, filePath)
  );

  function visit(node, enclosingStyleName) {
    if (ts.isPropertyAssignment(node)) {
      const propName = getStaticPropertyName(ts, node.name);
      if (
        propName === 'minHeight' &&
        enclosingStyleName &&
        INTERACTIVE_STYLE_RE.test(enclosingStyleName)
      ) {
        const value = extractNumericLiteralValue(ts, node.initializer);
        if (value !== null && value < MIN_TOUCH_TARGET_DP) {
          const line =
            sourceFile.getLineAndCharacterOfPosition(node.initializer.getStart(sourceFile)).line +
            1;
          if (addedLines.has(line)) {
            violations.push({
              filePath,
              line,
              styleName: enclosingStyleName,
              value,
            });
          }
        }
        return;
      }

      const unwrapped = unwrapExpression(ts, node.initializer);
      if (ts.isObjectLiteralExpression(unwrapped)) {
        ts.forEachChild(unwrapped, (child) => visit(child, propName));
      } else {
        visit(node.initializer, null);
      }
      return;
    }

    if (ts.isObjectLiteralExpression(node)) {
      ts.forEachChild(node, (child) => visit(child, null));
      return;
    }

    ts.forEachChild(node, (child) => visit(child, enclosingStyleName));
  }

  visit(sourceFile, null);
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
