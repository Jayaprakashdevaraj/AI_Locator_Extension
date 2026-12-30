/**
 * Output escaping for generated Java and Gherkin. Every value that came from a page, a user or a
 * model passes through one of these functions before it reaches a generated file.
 */

/**
 * A Java string literal (with quotes).
 * Java translates \uXXXX escapes BEFORE lexing, so emitting "\u000a" for a newline would end the
 * literal and allow code injection. Control characters therefore use octal escapes, and only
 * non-ASCII printable characters use \uXXXX. Backslashes are doubled first, which also makes any
 * literal "\u" in the input harmless (an even number of backslashes precedes the u).
 */
export function javaString(value: string): string {
  let out = '"';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20 || code === 0x7f) out += `\\${code.toString(8).padStart(3, '0')}`;
    else if (code > 0x7e) {
      // Supplementary characters become a surrogate pair of \u escapes.
      for (const unit of ch.split('')) {
        out += `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`;
      }
    } else out += ch;
  }
  return `${out}"`;
}

/**
 * Text for a // line comment: printable ASCII only, no backslashes (a "\u000a" sequence in a
 * comment would otherwise become a real line break and end the comment), single line.
 */
export function javaComment(value: string, max = 160): string {
  const clean = value
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\\/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 3)}...` : clean;
}

// eslint-disable-next-line no-control-regex -- matching control characters is the purpose
const CONTROL_OR_LINE_BREAK = /[\u0000-\u001f\u007f\u2028\u2029]/g;

/** Text after a Gherkin keyword or in a name: single line, no control characters. */
export function gherkinText(value: string): string {
  return value.replace(CONTROL_OR_LINE_BREAK, ' ').replace(/\s+/g, ' ').trim();
}

/** A Gherkin table cell: "\" and "|" escaped, newlines as \n. */
export function gherkinCell(value: string): string {
  return gherkinText(value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, '\\n'));
}

/** Free-text line in a feature description; must not start like a keyword, tag or comment. */
export function gherkinDescriptionLine(value: string): string {
  const text = gherkinText(value);
  if (/^(?:#|@|\||"""|```)/.test(text)) return `- ${text}`;
  if (
    /^(?:Feature|Rule|Background|Scenario|Scenario Outline|Scenario Template|Example|Examples|Scenarios|Given|When|Then|And|But)\b/i.test(
      text,
    )
  ) {
    return `- ${text}`;
  }
  return text;
}

function words(value: string): string[] {
  return value
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

export function lowerCamel(value: string, maxWords = 4): string {
  const ws = words(value).slice(0, maxWords);
  const joined = ws
    .map((w, i) =>
      i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(),
    )
    .join('');
  return /^[a-z]/.test(joined) ? joined : '';
}

export function kebab(value: string): string {
  return words(value)
    .slice(0, 8)
    .map((w) => w.toLowerCase())
    .join('-');
}
