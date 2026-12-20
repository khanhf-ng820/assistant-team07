import { parseChatMarkdown, parseInlineMarkdown } from '../src/ai-chat/chatMarkdown';

describe('parseChatMarkdown', () => {
  describe('paragraphs and plain text', () => {
    it('returns an empty array for empty or whitespace-only input', () => {
      expect(parseChatMarkdown('')).toEqual([]);
      expect(parseChatMarkdown('   \n\t  \r\n  ')).toEqual([]);
    });

    it('parses single-line plain text as a paragraph', () => {
      expect(parseChatMarkdown('Safe-to-Spend hiện là 4.500.000 ₫.')).toEqual([
        {
          type: 'paragraph',
          lines: [[{ type: 'text', text: 'Safe-to-Spend hiện là 4.500.000 ₫.' }]],
        },
      ]);
    });

    it('preserves soft line breaks inside a paragraph', () => {
      expect(parseChatMarkdown('Dòng 1\nDòng 2')).toEqual([
        {
          type: 'paragraph',
          lines: [
            [{ type: 'text', text: 'Dòng 1' }],
            [{ type: 'text', text: 'Dòng 2' }],
          ],
        },
      ]);
    });

    it('splits blank-line-separated paragraphs and normalizes CRLF', () => {
      expect(parseChatMarkdown('Đoạn 1\r\n\r\nĐoạn 2\n   \nĐoạn 3')).toEqual([
        {
          type: 'paragraph',
          lines: [[{ type: 'text', text: 'Đoạn 1' }]],
        },
        {
          type: 'paragraph',
          lines: [[{ type: 'text', text: 'Đoạn 2' }]],
        },
        {
          type: 'paragraph',
          lines: [[{ type: 'text', text: 'Đoạn 3' }]],
        },
      ]);
    });
  });

  describe('inline formatting', () => {
    it('parses **bold**, *italic*, _italic_, and `inline code`', () => {
      expect(
        parseInlineMarkdown('Đây là **đậm**, *nghiêng*, _nhấn mạnh_, và `150.000đ`.')
      ).toEqual([
        { type: 'text', text: 'Đây là ' },
        { type: 'bold', text: 'đậm' },
        { type: 'text', text: ', ' },
        { type: 'italic', text: 'nghiêng' },
        { type: 'text', text: ', ' },
        { type: 'italic', text: 'nhấn mạnh' },
        { type: 'text', text: ', và ' },
        { type: 'code', text: '150.000đ' },
        { type: 'text', text: '.' },
      ]);
    });

    it('supports Vietnamese diacritics and VND amounts in bold', () => {
      expect(parseInlineMarkdown('**Ăn uống:** 150.000 ₫')).toEqual([
        { type: 'bold', text: 'Ăn uống:' },
        { type: 'text', text: ' 150.000 ₫' },
      ]);
    });

    it('allows punctuation around _italic_', () => {
      expect(parseInlineMarkdown('(_ghi chú_)')).toEqual([
        { type: 'text', text: '(' },
        { type: 'italic', text: 'ghi chú' },
        { type: 'text', text: ')' },
      ]);
    });

    it('preserves literal Markdown markers inside inline code', () => {
      expect(parseInlineMarkdown('Dùng `**not bold**` và `*literal*`.')).toEqual([
        { type: 'text', text: 'Dùng ' },
        { type: 'code', text: '**not bold**' },
        { type: 'text', text: ' và ' },
        { type: 'code', text: '*literal*' },
        { type: 'text', text: '.' },
      ]);
    });
  });

  describe('inline edge cases and linear-time safety', () => {
    it('falls back to plain text for unclosed delimiters without dropping characters', () => {
      expect(parseInlineMarkdown('**unfinished')).toEqual([
        { type: 'text', text: '**unfinished' },
      ]);
      expect(parseInlineMarkdown('*unfinished')).toEqual([
        { type: 'text', text: '*unfinished' },
      ]);
      expect(parseInlineMarkdown('_unfinished')).toEqual([
        { type: 'text', text: '_unfinished' },
      ]);
      expect(parseInlineMarkdown('`unfinished')).toEqual([
        { type: 'text', text: '`unfinished' },
      ]);
      expect(parseInlineMarkdown('**unfinished *italic*')).toEqual([
        { type: 'text', text: '**unfinished ' },
        { type: 'italic', text: 'italic' },
      ]);
    });

    it('falls back on unclosed openers before closed spans of the same delimiter', () => {
      expect(parseInlineMarkdown('**unclosed **bold**')).toEqual([
        { type: 'text', text: '**unclosed ' },
        { type: 'bold', text: 'bold' },
      ]);
      expect(parseInlineMarkdown('**unclosed **bold**.')).toEqual([
        { type: 'text', text: '**unclosed ' },
        { type: 'bold', text: 'bold' },
        { type: 'text', text: '.' },
      ]);
      expect(parseInlineMarkdown('**a **b **bold**')).toEqual([
        { type: 'text', text: '**a **b ' },
        { type: 'bold', text: 'bold' },
      ]);
      expect(parseInlineMarkdown('*unclosed *italic*')).toEqual([
        { type: 'text', text: '*unclosed ' },
        { type: 'italic', text: 'italic' },
      ]);
      expect(parseInlineMarkdown('_unclosed _italic_')).toEqual([
        { type: 'text', text: '_unclosed ' },
        { type: 'italic', text: 'italic' },
      ]);
    });

    it('keeps valid intraword and adjacent formatted spans intact', () => {
      expect(parseInlineMarkdown('foo**bar**baz')).toEqual([
        { type: 'text', text: 'foo' },
        { type: 'bold', text: 'bar' },
        { type: 'text', text: 'baz' },
      ]);
      expect(parseInlineMarkdown('**a** **b**')).toEqual([
        { type: 'bold', text: 'a' },
        { type: 'text', text: ' ' },
        { type: 'bold', text: 'b' },
      ]);
      expect(parseInlineMarkdown('foo*bar*baz')).toEqual([
        { type: 'text', text: 'foo' },
        { type: 'italic', text: 'bar' },
        { type: 'text', text: 'baz' },
      ]);
    });

    it('does not treat arithmetic or currency multiplication as italic', () => {
      expect(parseInlineMarkdown('2 * 50.000đ')).toEqual([
        { type: 'text', text: '2 * 50.000đ' },
      ]);
      expect(parseInlineMarkdown('2 * 50.000đ + 3 * 20.000đ')).toEqual([
        { type: 'text', text: '2 * 50.000đ + 3 * 20.000đ' },
      ]);
      expect(parseInlineMarkdown('2*50*3')).toEqual([
        { type: 'text', text: '2*50*3' },
      ]);
    });

    it('does not treat underscores inside words or numbers as italic', () => {
      expect(parseInlineMarkdown('50_000')).toEqual([
        { type: 'text', text: '50_000' },
      ]);
      expect(parseInlineMarkdown('50_000 + 100_000')).toEqual([
        { type: 'text', text: '50_000 + 100_000' },
      ]);
      expect(parseInlineMarkdown('snake_case_id')).toEqual([
        { type: 'text', text: 'snake_case_id' },
      ]);
      expect(parseInlineMarkdown('_50_000_')).toEqual([
        { type: 'italic', text: '50_000' },
      ]);
    });

    it('keeps empty or repeated delimiters verbatim', () => {
      expect(parseInlineMarkdown('****')).toEqual([
        { type: 'text', text: '****' },
      ]);
      expect(parseInlineMarkdown('** **')).toEqual([
        { type: 'text', text: '** **' },
      ]);
      expect(parseInlineMarkdown('``')).toEqual([
        { type: 'text', text: '``' },
      ]);
      expect(parseInlineMarkdown('```')).toEqual([
        { type: 'text', text: '```' },
      ]);
    });

    it('handles pathological unclosed delimiter input in linear time', () => {
      const unclosedInputs = [
        '**' + 'a '.repeat(2000),
        '*' + 'a '.repeat(2000),
        '`' + 'a '.repeat(2000),
        '**a '.repeat(2000),
        '*a '.repeat(2000),
        '`a '.repeat(2000),
      ];
      const start = Date.now();
      for (let idx = 0; idx < unclosedInputs.length; idx += 1) {
        const input = unclosedInputs[idx];
        const tokens = parseInlineMarkdown(input);
        if (idx < 3) {
          expect(tokens.map((t) => t.text).join('')).toBe(input);
        } else {
          expect(tokens.length).toBeGreaterThan(0);
        }
      }
      expect(Date.now() - start).toBeLessThan(200);
    });
  });

  describe('headings, lists, and out-of-scope degradation', () => {
    it('parses #, ##, and ### headings with inline formatting and leaves #hashtag or #### as paragraphs', () => {
      const md = [
        '# **Tổng quan** tuần này',
        '## Chi tiêu chính',
        '### Ghi chú *quan trọng*',
        '#hashtag giữ nguyên',
        '#### Bốn dấu thăng giữ nguyên',
      ].join('\n');

      expect(parseChatMarkdown(md)).toEqual([
        {
          type: 'heading',
          level: 1,
          tokens: [
            { type: 'bold', text: 'Tổng quan' },
            { type: 'text', text: ' tuần này' },
          ],
        },
        {
          type: 'heading',
          level: 2,
          tokens: [{ type: 'text', text: 'Chi tiêu chính' }],
        },
        {
          type: 'heading',
          level: 3,
          tokens: [
            { type: 'text', text: 'Ghi chú ' },
            { type: 'italic', text: 'quan trọng' },
          ],
        },
        {
          type: 'paragraph',
          lines: [
            [{ type: 'text', text: '#hashtag giữ nguyên' }],
            [{ type: 'text', text: '#### Bốn dấu thăng giữ nguyên' }],
          ],
        },
      ]);
    });

    it('parses bullet lists (-, *, •) including indentation and nested inline formatting', () => {
      const md = [
        '- **Ăn uống:** 150.000 ₫',
        '  * Di chuyển: `35.000đ`',
        '• Khác: *linh tinh*',
      ].join('\n');

      expect(parseChatMarkdown(md)).toEqual([
        {
          type: 'bullet_list',
          items: [
            [
              { type: 'bold', text: 'Ăn uống:' },
              { type: 'text', text: ' 150.000 ₫' },
            ],
            [
              { type: 'text', text: 'Di chuyển: ' },
              { type: 'code', text: '35.000đ' },
            ],
            [
              { type: 'text', text: 'Khác: ' },
              { type: 'italic', text: 'linh tinh' },
            ],
          ],
        },
      ]);
    });

    it('does not drop bare bullet markers and keeps leading *italic* as a paragraph', () => {
      expect(parseChatMarkdown('-   ')).toEqual([
        { type: 'paragraph', lines: [[{ type: 'text', text: '-   ' }]] },
      ]);
      expect(parseChatMarkdown('*Lưu ý quan trọng*')).toEqual([
        { type: 'paragraph', lines: [[{ type: 'italic', text: 'Lưu ý quan trọng' }]] },
      ]);
    });

    it('parses numbered lists preserving exact marker and inline formatting', () => {
      const md = [
        '1. **Giảm trà sữa** còn 2 ly/tuần',
        '2. Dùng `xe buýt` thay Grab',
        '10. Theo dõi mỗi tối',
      ].join('\n');

      expect(parseChatMarkdown(md)).toEqual([
        {
          type: 'numbered_list',
          items: [
            {
              marker: '1.',
              tokens: [
                { type: 'bold', text: 'Giảm trà sữa' },
                { type: 'text', text: ' còn 2 ly/tuần' },
              ],
            },
            {
              marker: '2.',
              tokens: [
                { type: 'text', text: 'Dùng ' },
                { type: 'code', text: 'xe buýt' },
                { type: 'text', text: ' thay Grab' },
              ],
            },
            {
              marker: '10.',
              tokens: [{ type: 'text', text: 'Theo dõi mỗi tối' }],
            },
          ],
        },
      ]);
    });

    it('parses a mixed document combining heading, paragraph, bullet list, and numbered list', () => {
      const md = [
        '## Tóm tắt chi tiêu',
        'Bạn đã chi **200.000đ**.',
        '',
        '- **Ăn uống:** 150.000đ',
        '- Đi lại: 50.000đ',
        '',
        '1. Giữ nhịp chi tiêu',
        '2. Tiết kiệm `20.000đ`/ngày',
      ].join('\n');

      expect(parseChatMarkdown(md)).toEqual([
        { type: 'heading', level: 2, tokens: [{ type: 'text', text: 'Tóm tắt chi tiêu' }] },
        {
          type: 'paragraph',
          lines: [
            [
              { type: 'text', text: 'Bạn đã chi ' },
              { type: 'bold', text: '200.000đ' },
              { type: 'text', text: '.' },
            ],
          ],
        },
        {
          type: 'bullet_list',
          items: [
            [
              { type: 'bold', text: 'Ăn uống:' },
              { type: 'text', text: ' 150.000đ' },
            ],
            [{ type: 'text', text: 'Đi lại: 50.000đ' }],
          ],
        },
        {
          type: 'numbered_list',
          items: [
            { marker: '1.', tokens: [{ type: 'text', text: 'Giữ nhịp chi tiêu' }] },
            {
              marker: '2.',
              tokens: [
                { type: 'text', text: 'Tiết kiệm ' },
                { type: 'code', text: '20.000đ' },
                { type: 'text', text: '/ngày' },
              ],
            },
          ],
        },
      ]);
    });

    it('degrades tables, raw HTML, and URLs safely as readable text', () => {
      const md = [
        '| Danh mục | Số tiền |',
        '<b>150k</b>',
        'Xem thêm https://example.com',
      ].join('\n');

      expect(parseChatMarkdown(md)).toEqual([
        {
          type: 'paragraph',
          lines: [
            [{ type: 'text', text: '| Danh mục | Số tiền |' }],
            [{ type: 'text', text: '<b>150k</b>' }],
            [{ type: 'text', text: 'Xem thêm https://example.com' }],
          ],
        },
      ]);
    });
  });
});
