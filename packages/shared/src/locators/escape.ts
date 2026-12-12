/**
 * Escaping for values embedded in CSS selectors and XPath expressions.
 * Implemented here because `CSS.escape` does not exist in jsdom / Node.
 */

/** CSS identifier escape, per CSSOM "serialize an identifier". */
export function cssIdent(value: string): string {
  let result = '';
  const first = value.codePointAt(0);
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    const char = value.charAt(i);
    if (code === 0) {
      result += '\uFFFD';
    } else if (
      (code >= 0x01 && code <= 0x1f) ||
      code === 0x7f ||
      (i === 0 && code >= 0x30 && code <= 0x39) ||
      (i === 1 && code >= 0x30 && code <= 0x39 && first === 0x2d)
    ) {
      result += `\\${code.toString(16)} `;
    } else if (i === 0 && code === 0x2d && value.length === 1) {
      result += `\\${char}`;
    } else if (
      code >= 0x80 ||
      code === 0x2d ||
      code === 0x5f ||
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a)
    ) {
      result += char;
    } else {
      result += `\\${char}`;
    }
  }
  return result;
}

/** Single-quoted CSS string (attribute selector value). */
export function cssString(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\a ')
    .replace(/\r/g, '\\d ')
    .replace(/\f/g, '\\c ');
  return `'${escaped}'`;
}

/** XPath 1.0 string literal. Uses concat() when the value contains both quote kinds. */
export function xpathLiteral(value: string): string {
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"')) return `"${value}"`;
  const parts = value.split("'").map((part) => `'${part}'`);
  return `concat(${parts.join(`, "'", `)})`;
}

/** CSS / XPath name test for a tag. Non-HTML elements (SVG, MathML) need local-name(). */
export function safeTagName(el: Element): string | undefined {
  const name = el.localName;
  return /^[a-z][a-z0-9-]{0,63}$/.test(name) ? name : undefined;
}

const XHTML_NS = 'http://www.w3.org/1999/xhtml';

export function xpathNameTest(el: Element): string {
  const tag = safeTagName(el);
  if (!tag) return '*';
  if (el.namespaceURI !== null && el.namespaceURI !== XHTML_NS) {
    return `*[local-name()='${tag}']`;
  }
  return tag;
}
