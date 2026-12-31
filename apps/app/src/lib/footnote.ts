import { createElement, Fragment, type ReactNode } from 'react';

/**
 * Footnotes shown over the page. The note is read from the book's own file and rebuilt as plain text with a few safe
 * tags (KEEP), so nothing from the book's markup (scripts, styles, pictures, links) reaches the app's page.
 */
const words = (el: Element | null | undefined, name: 'type' | 'role') =>
  ((name === 'type' ? el?.getAttributeNS('http://www.idpf.org/2007/ops', 'type') : el?.getAttribute('role')) ?? '').split(/\s+/);
const has = (el: Element | null | undefined, types: string[]) => words(el, 'type').some((t) => types.includes(t)) || words(el, 'role').some((r) => types.includes(r.replace(/^doc-/, '')));

const raised = (el: Element | null | undefined): boolean => {
  if (!el) return false;
  if (el.localName === 'sup') return true;
  const v = el.ownerDocument.defaultView?.getComputedStyle(el).verticalAlign ?? '';
  return v === 'super' || v === 'text-top' || (parseFloat(v) > 0 && v !== '0px');
};

/** Is this link a note number? Marked as one by the book, or a raised number or symbol. */
export function isNoteLink(a: Element): boolean {
  if (has(a, ['noteref', 'biblioref', 'glossref'])) return true;
  if (has(a, ['backlink'])) return false;
  const text = a.textContent?.trim() ?? '';
  return text.length > 0 && text.length <= 6 && (raised(a) || raised(a.parentElement) || (a.children.length === 1 && raised(a.children[0])));
}

const INLINE = 'a,span,sup,sub,em,strong,i,b,small,big';
const LONGEST = 6000;

/** The element that holds the whole note, from the place its link points to. null when it is not a note after all (a heading, a chapter). */
export function noteAt(target: Element | Range | null): Element | null {
  let el = target && 'startContainer' in target ? ((target.startContainer as Element).closest ? (target.startContainer as Element) : target.startContainer.parentElement) : target;
  if (!el) return null;
  const start = el;
  while (el.matches(INLINE) && el.parentElement) el = el.parentElement;
  if (el.localName === 'body') {
    const next = start.nextElementSibling;
    if (!next || next.matches(INLINE)) return null;
    el = next;
  }
  el = el.closest('li,aside,dd') ?? el;
  if (/^(h[1-6]|body|html|section|article|main)$/.test(el.localName) && !has(el, ['footnote', 'endnote', 'rearnote', 'note'])) return null;
  const length = el.textContent?.trim().length ?? 0;
  return length > 0 && length <= LONGEST ? el : null;
}

/** The book hides this note from its pages, so there is nowhere to go to. */
export const onlyPopup = (el: Element) => el.localName === 'aside' && has(el, ['footnote']);

const KEEP = new Set(['p', 'em', 'i', 'strong', 'b', 'sup', 'sub', 'br', 'blockquote', 'ul', 'ol', 'li', 'q', 'cite']);
const DROP = new Set(['script', 'style', 'img', 'svg', 'video', 'audio', 'iframe', 'object', 'math']);

export function noteContent(node: Node): ReactNode {
  return [...node.childNodes].map((n, key) => {
    if (n.nodeType === Node.TEXT_NODE) return n.textContent;
    if (n.nodeType !== Node.ELEMENT_NODE) return null;
    const el = n as Element;
    const name = el.localName;
    if (DROP.has(name) || has(el, ['backlink']) || (name === 'a' && /^[\s↩↑⏎^\uFE0E\uFE0F]*$/.test(el.textContent ?? ''))) return null;
    if (name === 'br') return createElement('br', { key });
    return createElement(KEEP.has(name) ? name : name === 'div' ? 'p' : Fragment, { key }, noteContent(el));
  });
}
