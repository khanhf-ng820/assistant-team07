/** @jest-environment node */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const {
  findSmallTouchTargetsInFile,
  parseAddedLinesByFile,
  // eslint-disable-next-line @typescript-eslint/no-require-imports
} = require('../../../scripts/check_touch_targets.cjs');

const CHECKER_PATH = path.resolve(__dirname, '../../../scripts/check_touch_targets.cjs');

describe('check_touch_targets', () => {
  it('flags inline interactive minHeight below 48 and allows 48', () => {
    const source = [
      'const styles = StyleSheet.create({',
      '  primaryAction: { minHeight: 44 },',
      '  validAction: { minHeight: 48 },',
      '});',
    ].join('\n');

    const addedLines = new Set([2, 3]);
    expect(findSmallTouchTargetsInFile('apps/mobile/src/Demo.tsx', source, addedLines)).toEqual([
      {
        filePath: 'apps/mobile/src/Demo.tsx',
        line: 2,
        styleName: 'primaryAction',
        value: 44,
      },
    ]);
  });

  it('flags zero, negative, and decimal minHeight below 48', () => {
    const source = [
      'const styles = StyleSheet.create({',
      '  retryButton: { minHeight: 0 },',
      '  chipItem: { minHeight: 47.5 },',
      '  resetAction: { minHeight: -4 },',
      '});',
    ].join('\n');

    expect(
      findSmallTouchTargetsInFile('apps/mobile/src/Demo.tsx', source, new Set([2, 3, 4]))
    ).toEqual([
      { filePath: 'apps/mobile/src/Demo.tsx', line: 2, styleName: 'retryButton', value: 0 },
      { filePath: 'apps/mobile/src/Demo.tsx', line: 3, styleName: 'chipItem', value: 47.5 },
      { filePath: 'apps/mobile/src/Demo.tsx', line: 4, styleName: 'resetAction', value: -4 },
    ]);
  });

  it('flags multiline interactive styles and allows non-interactive styles', () => {
    const source = [
      'const styles = StyleSheet.create({',
      '  secondaryAction: {',
      '    flex: 1,',
      '    minHeight: 40,',
      '  },',
      '  statePill: {',
      '    minHeight: 28,',
      '  },',
      '});',
    ].join('\n');

    expect(
      findSmallTouchTargetsInFile(
        'apps/mobile/src/Demo.tsx',
        source,
        new Set([2, 3, 4, 5, 6, 7, 8])
      )
    ).toEqual([
      { filePath: 'apps/mobile/src/Demo.tsx', line: 4, styleName: 'secondaryAction', value: 40 },
    ]);
  });

  it('flags height-only edits in existing multiline interactive styles and ignores untouched lines', () => {
    const source = [
      'const styles = StyleSheet.create({',
      '  untouchedButton: {',
      '    minHeight: 36,',
      '  },',
      '  secondaryAction: {',
      '    minHeight: 40,',
      '  },',
      '});',
    ].join('\n');

    expect(
      findSmallTouchTargetsInFile('apps/mobile/src/Demo.tsx', source, new Set([6]))
    ).toEqual([
      { filePath: 'apps/mobile/src/Demo.tsx', line: 6, styleName: 'secondaryAction', value: 40 },
    ]);
  });

  it('ignores comments and string literals and handles quoted style keys', () => {
    const source = [
      'const styles = StyleSheet.create({',
      '  // retryButton: { minHeight: 40 },',
      '  /* chipAction: { minHeight: 20 }, */',
      "  helpText: 'primaryButton: { minHeight: 10 }',",
      "  'quotedButton': {",
      '    minHeight: 42,',
      '  },',
      '});',
    ].join('\n');

    expect(
      findSmallTouchTargetsInFile(
        'apps/mobile/src/Demo.tsx',
        source,
        new Set([2, 3, 4, 5, 6, 7])
      )
    ).toEqual([
      { filePath: 'apps/mobile/src/Demo.tsx', line: 6, styleName: 'quotedButton', value: 42 },
    ]);
  });

  it('allows valid hex literal 0x30 and skips computed expression 24 * 2', () => {
    const source = [
      'const styles = StyleSheet.create({',
      '  retryButton: { minHeight: 24 * 2 },',
      '  hexButton: { minHeight: 0x30 },',
      '});',
    ].join('\n');

    expect(
      findSmallTouchTargetsInFile('apps/mobile/src/Demo.tsx', source, new Set([2, 3]))
    ).toEqual([]);
  });

  it('handles full JS/TS numeric literal representations accurately', () => {
    const source = [
      'const styles = StyleSheet.create({',
      '  binValidButton: { minHeight: 0b110000 },',
      '  octValidButton: { minHeight: 0o60 },',
      '  sciValidButton: { minHeight: 4.8e1 },',
      '  sepValidButton: { minHeight: 4_8 },',
      '  plusValidButton: { minHeight: +48 },',
      '  parenValidButton: { minHeight: (48) },',
      '  hexInvalidButton: { minHeight: 0x2f },',
      '  sepInvalidButton: { minHeight: 4_7.5 },',
      '  negHexInvalidButton: { minHeight: -0x10 },',
      '  leadingDotButton: { minHeight: .5 },',
      '  parenInvalidButton: { minHeight: (44) },',
      '  asConstInvalidButton: { minHeight: 44 as const },',
      '});',
    ].join('\n');

    expect(
      findSmallTouchTargetsInFile(
        'apps/mobile/src/Demo.tsx',
        source,
        new Set([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])
      )
    ).toEqual([
      { filePath: 'apps/mobile/src/Demo.tsx', line: 8, styleName: 'hexInvalidButton', value: 47 },
      { filePath: 'apps/mobile/src/Demo.tsx', line: 9, styleName: 'sepInvalidButton', value: 47.5 },
      { filePath: 'apps/mobile/src/Demo.tsx', line: 10, styleName: 'negHexInvalidButton', value: -16 },
      { filePath: 'apps/mobile/src/Demo.tsx', line: 11, styleName: 'leadingDotButton', value: 0.5 },
      { filePath: 'apps/mobile/src/Demo.tsx', line: 12, styleName: 'parenInvalidButton', value: 44 },
      { filePath: 'apps/mobile/src/Demo.tsx', line: 13, styleName: 'asConstInvalidButton', value: 44 },
    ]);
  });

  it('skips unsupported computed expressions and non-value contexts', () => {
    const source = [
      'interface RetryButton { minHeight: 40 }',
      'const styles = StyleSheet.create({',
      '  addButton: { minHeight: 24 + 24 },',
      '  ternaryAction: { minHeight: isCompact ? 40 : 48 },',
      '  identChip: { minHeight: MIN_HEIGHT },',
      '  memberRetry: { minHeight: tokens.minHeight },',
      '  callButton: { minHeight: getHeight() },',
      '  parenExprButton: { minHeight: (24 * 2) },',
      '  buttonGroup: { statePill: { minHeight: 28 } },',
      '});',
    ].join('\n');

    expect(
      findSmallTouchTargetsInFile(
        'apps/mobile/src/Demo.tsx',
        source,
        new Set([1, 2, 3, 4, 5, 6, 7, 8, 9])
      )
    ).toEqual([]);
  });

  it('parses added line numbers from unified diff and ignores pure deletions', () => {
    const diff = [
      'diff --git a/apps/mobile/src/A.tsx b/apps/mobile/src/A.tsx',
      '--- a/apps/mobile/src/A.tsx',
      '+++ b/apps/mobile/src/A.tsx',
      '@@ -10,0 +11 @@',
      '+  minHeight: 40,',
      '@@ -20,2 +21,3 @@',
      '+  a: 1,',
      '+  b: 2,',
      '+  c: 3,',
      '@@ -30,1 +32,0 @@',
      '-  removed: true,',
      'diff --git a/apps/mobile/src/Deleted.tsx b/apps/mobile/src/Deleted.tsx',
      '--- a/apps/mobile/src/Deleted.tsx',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      '-foo',
    ].join('\n');

    const added = parseAddedLinesByFile(diff);
    expect([...added.keys()]).toEqual(['apps/mobile/src/A.tsx']);
    expect([...added.get('apps/mobile/src/A.tsx')]).toEqual([11, 21, 22, 23]);
  });

  describe('CLI staged-diff integration', () => {
    function withTempRepo(fn: (repoDir: string) => void): void {
      const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carenta-touch-target-'));
      try {
        execFileSync('git', ['init'], { cwd: repoDir });
        execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
        execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir });
        execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: repoDir });
        fn(repoDir);
      } finally {
        fs.rmSync(repoDir, { recursive: true, force: true });
      }
    }

    function writeAndStage(repoDir: string, relPath: string, content: string): void {
      const absPath = path.join(repoDir, relPath);
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, content, 'utf8');
      execFileSync('git', ['add', relPath], { cwd: repoDir });
    }

    function runChecker(repoDir: string) {
      return spawnSync(process.execPath, [CHECKER_PATH], {
        cwd: repoDir,
        encoding: 'utf8',
      });
    }

    it('rejects staged multiline secondaryAction with minHeight 40', () => {
      withTempRepo((repoDir) => {
        writeAndStage(
          repoDir,
          'apps/mobile/src/Sample.tsx',
          'const styles = {\n  secondaryAction: {\n    minHeight: 40,\n  },\n};\n'
        );
        const result = runChecker(repoDir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('apps/mobile/src/Sample.tsx:3 (secondaryAction: minHeight 40)');
      });
    });

    it('rejects staged inline retryButton with minHeight 0', () => {
      withTempRepo((repoDir) => {
        writeAndStage(
          repoDir,
          'apps/mobile/src/Sample.tsx',
          'const styles = {\n  retryButton: { minHeight: 0 },\n};\n'
        );
        const result = runChecker(repoDir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('apps/mobile/src/Sample.tsx:2 (retryButton: minHeight 0)');
      });
    });

    it('rejects height-only edit inside an existing committed multiline interactive style', () => {
      withTempRepo((repoDir) => {
        writeAndStage(
          repoDir,
          'apps/mobile/src/Sample.tsx',
          'const styles = {\n  secondaryAction: {\n    minHeight: 48,\n  },\n};\n'
        );
        execFileSync('git', ['commit', '--no-verify', '-m', 'init'], { cwd: repoDir });

        writeAndStage(
          repoDir,
          'apps/mobile/src/Sample.tsx',
          'const styles = {\n  secondaryAction: {\n    minHeight: 40,\n  },\n};\n'
        );
        const result = runChecker(repoDir);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('apps/mobile/src/Sample.tsx:3 (secondaryAction: minHeight 40)');
      });
    });

    it('allows staged minHeight 48 and ignores unstaged edits in the working tree', () => {
      withTempRepo((repoDir) => {
        writeAndStage(
          repoDir,
          'apps/mobile/src/Sample.tsx',
          'const styles = {\n  secondaryAction: {\n    minHeight: 48,\n  },\n};\n'
        );
        fs.writeFileSync(
          path.join(repoDir, 'apps/mobile/src/Sample.tsx'),
          'const styles = {\n  secondaryAction: {\n    minHeight: 40,\n  },\n};\n',
          'utf8'
        );
        const result = runChecker(repoDir);
        expect(result.status).toBe(0);
        expect(result.stderr).toBe('');
      });
    });

    it('allows staged retryButton with computed expression 24 * 2', () => {
      withTempRepo((repoDir) => {
        writeAndStage(
          repoDir,
          'apps/mobile/src/Sample.tsx',
          'const styles = {\n  retryButton: { minHeight: 24 * 2 },\n};\n'
        );
        const result = runChecker(repoDir);
        expect(result.status).toBe(0);
        expect(result.stderr).toBe('');
      });
    });

    it('allows staged retryButton with hex literal 0x30', () => {
      withTempRepo((repoDir) => {
        writeAndStage(
          repoDir,
          'apps/mobile/src/Sample.tsx',
          'const styles = {\n  retryButton: { minHeight: 0x30 },\n};\n'
        );
        const result = runChecker(repoDir);
        expect(result.status).toBe(0);
        expect(result.stderr).toBe('');
      });
    });
  });
});
