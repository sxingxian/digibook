/** The same for a parsed page: Kindle books come that way. */
export function cleanPage(doc: Document): Document {
  for (const el of [...doc.querySelectorAll('script, iframe, object, embed, base, meta[http-equiv]')]) el.remove();
  for (const el of doc.querySelectorAll('*')) {
    for (const { name, value } of [...el.attributes]) {
      if (/^on/i.test(name) || (/(^|:)(href|src|action|formaction)$/i.test(name) && /^[\s\u0000-\u001f]*(javascript|vbscript):/i.test(value))) el.removeAttribute(name);
    }
  }
  return doc;
}

/** Removes scripts, inline event handlers and javascript: links from book pages. The page CSP blocks them anyway. */
export function stripScripts(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/((?:xlink:)?href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1=$2#$2');
}
