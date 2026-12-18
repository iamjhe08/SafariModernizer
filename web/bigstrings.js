// First double-quoted string literal in a piece of JavaScript source that is
// at least `min` characters long (decoded) and contains `needle`. Used to pull
// a script that a page carries as a long text string out of its data.
export function bigString(text, min, needle) {
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 39) {                       // single-quoted: skip
      i++;
      while (i < n) { const d = text.charCodeAt(i); if (d === 92) i += 2; else if (d === 39) break; else i++; }
      i++;
    } else if (c === 34) {                // double-quoted: decode
      let j = i + 1, start = j;
      const parts = [];
      while (j < n) {
        const d = text.charCodeAt(j);
        if (d === 34) break;
        if (d === 92) {
          parts.push(text.slice(start, j));
          const e = text[j + 1];
          j += 2;
          if (e === 'u') { parts.push(String.fromCharCode(parseInt(text.substr(j, 4), 16))); j += 4; }
          else if (e === 'x') { parts.push(String.fromCharCode(parseInt(text.substr(j, 2), 16))); j += 2; }
          else if (e === 'n') parts.push('\n');
          else if (e === 't') parts.push('\t');
          else if (e === 'r') parts.push('\r');
          else if (e === 'b') parts.push('\b');
          else if (e === 'f') parts.push('\f');
          else if (e === 'v') parts.push('\v');
          else if (e === '0') parts.push('\0');
          else if (e === '\n') { /* line continuation */ }
          else parts.push(e);
          start = j;
        } else j++;
      }
      parts.push(text.slice(start, j));
      const s = parts.join('');
      if (s.length >= min && (!needle || s.indexOf(needle) >= 0)) return s;
      i = j + 1;
    } else i++;
  }
  return null;
}
