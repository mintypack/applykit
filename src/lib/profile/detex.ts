// Turns LaTeX resume source into plain markdown-like text without a model

const ESCAPED: Record<string, string> = { '%': '%', '&': '&', _: '_', $: '$', '#': '#', '{': '{', '}': '}' };
const PASS_THROUGH = new Set(['textbf', 'emph', 'textit', 'underline', 'textsc', 'texttt', 'small', 'large']);

// Returns the group text and the index after its closing brace, or null when no group starts at i
function readGroup(text: string, i: number): [string, number] | null {
  if (text[i] !== '{') return null;
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    const ch = text[j];
    if (ch === '\\') j++;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return [text.slice(i + 1, j), j + 1];
  }
  return [text.slice(i + 1), text.length];
}

function skipSpace(text: string, i: number): number {
  let j = i;
  while (j < text.length && /\s/.test(text[j] ?? '')) j++;
  return j;
}

// Skips an optional [..] argument that follows at i
function skipOptional(text: string, i: number): number {
  if (text[i] !== '[') return i;
  const close = text.indexOf(']', i);
  return close === -1 ? i : close + 1;
}

// Reads consecutive brace groups, allowing whitespace between them
function readGroups(text: string, start: number): { groups: string[]; end: number } {
  const groups: string[] = [];
  let i = skipOptional(text, start);
  for (;;) {
    const group = readGroup(text, skipSpace(text, i));
    if (!group) break;
    groups.push(group[0]);
    i = group[1];
  }
  return { groups, end: i };
}

function convert(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    if (ch === '$') {
      i++;
    } else if (ch === '~') {
      out += ' ';
      i++;
    } else if (ch === '{' || ch === '}') {
      i++;
    } else if (ch !== '\\') {
      out += ch;
      i++;
    } else {
      const named = /^[a-zA-Z]+/.exec(text.slice(i + 1))?.[0];
      if (!named) {
        const next = text[i + 1] ?? '';
        if (next === '\\') out += '\n';
        else if (next in ESCAPED) out += ESCAPED[next];
        else if (next === ' ' || next === ',') out += ' ';
        i += 2;
      } else {
        const after = i + 1 + named.length;
        const single = readGroup(text, skipSpace(text, after));
        if (named === 'section' || named === 'subsection') {
          out += `\n\n## ${convert(single?.[0] ?? '')}\n`;
          i = single?.[1] ?? after;
        } else if (named === 'item') {
          out += '\n- ';
          i = after;
        } else if (named === 'resumeItem') {
          out += `\n- ${convert(single?.[0] ?? '')}\n`;
          i = single?.[1] ?? after;
        } else if (PASS_THROUGH.has(named)) {
          out += convert(single?.[0] ?? '');
          i = single?.[1] ?? after;
        } else if (named === 'href') {
          const { groups, end } = readGroups(text, after);
          const label = convert(groups[1] ?? '');
          out += label === '' ? (groups[0] ?? '') : `${label} (${groups[0] ?? ''})`;
          i = end;
        } else if (named === 'begin' || named === 'end') {
          i = skipOptional(text, single?.[1] ?? after);
        } else if (named === 'hfill') {
          out += ' ';
          i = after;
        } else {
          const { groups, end } = readGroups(text, after);
          const parts = groups.map(convert).filter((part) => part.trim() !== '');
          out += groups.length > 1 ? `\n${parts.join(' | ')}\n` : parts.join('');
          i = groups.length > 0 ? end : after;
        }
      }
    }
  }
  return out;
}

export function detex(tex: string): string {
  const uncommented = tex.replace(/(^|[^\\])%.*$/gm, '$1');
  const begin = uncommented.indexOf('\\begin{document}');
  const body = begin === -1 ? uncommented : uncommented.slice(begin + '\\begin{document}'.length);
  const end = body.indexOf('\\end{document}');
  const lines = convert(end === -1 ? body : body.slice(0, end))
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim());
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
