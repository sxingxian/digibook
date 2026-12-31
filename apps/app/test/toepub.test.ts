// @vitest-environment jsdom
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildEpub, decodeText, isHeading, readText } from '../src/lib/toepub';

const open = (html: string, more = {}) => {
  const files = unzipSync(buildEpub({ html, ...more }, 'Fallback')!);
  return { names: Object.keys(files), of: (n: string) => strFromU8(files[`book/${n}`]!) };
};

describe('plain text', () => {
  it('joins lines broken to fit, keeps verse, finds chapters', () => {
    const { html, title, authors } = readText('Title: The Whale\r\nAuthor: H. M.\r\n\r\nCHAPTER I.\r\nLoomings\r\n\r\nCall me Ishmael. Some years ago, never mind how long precisely,\r\nhaving little or no money.\r\n\r\nRoses are red\r\nViolets are blue\r\n\r\nChapter 2: The <Bag>\r\n\r\nI stuffed a shirt.');
    expect([title, authors]).toEqual(['The Whale', 'H. M.']);
    expect(html).toContain('<h2>CHAPTER I. Loomings</h2>');
    expect(html).toContain('precisely, having little');
    expect(html).toContain('Roses are red<br>Violets are blue');
    expect(html).toContain('<h2>Chapter 2: The &lt;Bag&gt;</h2>');
  });
  it('takes each line as a paragraph in Chinese, with its chapters', () => {
    expect(readText('第一章 起点\n　　他来了。\n　　她走了。').html).toBe('<h2>第一章 起点</h2>\n<p>他来了。</p>\n<p>她走了。</p>');
  });
  it.each([['Chapter 4', true], ['PART ONE: Home', true], ['Epilogue', true], ['Глава 3', true], ['Book I read last year', false], ['Part of the reason', false], ['Introduction to the reader of this text', false]])('heading? %s', (line, yes) => expect(isHeading(line)).toBe(yes));
  it('reads old encodings and refuses what is not text', () => {
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe('café');
    expect(decodeText(new Uint8Array([0xc4, 0xe3, 0xba, 0xc3]))).toBe('你好');
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0]))).toBe('\uFEFFA'.slice(1));
    expect(decodeText(new Uint8Array([1, 0, 0, 2]))).toBeNull();
  });
});

describe('the EPUB', () => {
  it('keeps text, structure and own pictures only', () => {
    const { names, of } = open('<h1>One</h1><div><p onclick="x()" style="color:red">Hi <b>there</b><script>alert(1)</script></p></div><iframe src="https://x"></iframe><a href="javascript:alert(1)">bad</a> <a href="https://ok.example/">ok</a><img src="https://track.example/p.gif"><img src="data:image/png;base64,iVBORw0KGgo="><img src="data:image/svg+xml;base64,PHN2Zz4=">loose\u0001 words<h1>Two</h1><p>End</p>');
    const one = of('c1.xhtml');
    expect(one).toMatch(/<p[^>]*>Hi <b>there<\/b><\/p>/);
    expect(one).not.toMatch(/script|onclick|style=|iframe|track\.example|svg|\u0001/);
    expect(one).toContain('<a>bad</a>');
    expect(one).toContain('href="https://ok.example/"');
    expect(one).toContain('loose words');
    expect(names).toContain('book/p1.png');
    expect(names.filter((n) => /book\/p\d/.test(n))).toHaveLength(1);
    expect(names[0]).toBe('mimetype');
  });
  it('starts chapters at headings and points links at the right file', () => {
    const { of } = open('<h1>Whole</h1><h2>A</h2><p><a href="#note">1</a><a href="#gone">x</a></p><h2>B</h2><p id="note">Note</p>', { title: 'T & T', authors: 'Q', language: 'fr' });
    expect(of('c1.xhtml')).toContain('Whole');
    expect(of('c1.xhtml')).toContain('href="c2.xhtml#i-note"');
    expect(of('c1.xhtml')).not.toContain('gone');
    expect(of('nav.xhtml')).toContain('<li><a href="c1.xhtml">A</a></li><li><a href="c2.xhtml">B</a></li>');
    expect(of('book.opf')).toContain('<dc:title>T &amp; T</dc:title><dc:creator>Q</dc:creator><dc:language>fr</dc:language>');
  });
  it('cuts a long text without headings, and refuses an empty one', () => {
    const { names, of } = open(`<p>${'word '.repeat(20_000)}</p>`.repeat(4));
    expect(names.filter((n) => /c\d+\.xhtml/.test(n)).length).toBeGreaterThan(1);
    expect(of('nav.xhtml')).toContain('Part 2');
    expect(buildEpub({ html: '<script>1</script>' }, 'x')).toBeNull();
  });
  it('makes well-formed pages', () => {
    const { of } = open('<p>a<br>b &nbsp;&amp; <ruby>漢<rt>kan</rt></ruby><table><tr><td>1</table>');
    expect(new DOMParser().parseFromString(of('c1.xhtml'), 'application/xml').querySelector('parsererror')).toBeNull();
  });
});
