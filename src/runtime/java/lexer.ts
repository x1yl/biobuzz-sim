// Java-subset lexer for OpMode source files.
export type TokType = 'id' | 'num' | 'str' | 'char' | 'op' | 'eof';

export interface Token {
  type: TokType;
  value: string;
  num?: number;
  isInt?: boolean;
  line: number;
  col: number;
}

const OPS = [
  '>>>=', '<<=',
  '>>>', '>>=', '<<=', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '->', '::',
  '+', '-', '*', '/', '%', '=', '<', '>', '!', '~', '&', '|', '^', '?', ':', '.', ',', ';', '(', ')', '[', ']', '{', '}', '@',
];

export class JavaSyntaxError extends Error {
  line: number;
  col: number;
  constructor(msg: string, line: number, col: number) {
    super(`Line ${line}:${col}: ${msg}`);
    this.line = line;
    this.col = col;
  }
}

export function tokenize(src: string): Token[] {
  const toks: Token[] = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const n = src.length;
  const adv = (k = 1) => {
    for (let j = 0; j < k; j++) {
      if (src[i] === '\n') {
        line++;
        col = 1;
      } else col++;
      i++;
    }
  };
  while (i < n) {
    const c = src[i];
    // whitespace
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\f') {
      adv();
      continue;
    }
    // comments
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') adv();
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      adv(2);
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) adv();
      if (i < n) adv(2);
      continue;
    }
    const sl = line;
    const sc = col;
    // identifiers / keywords
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(src[j])) j++;
      toks.push({ type: 'id', value: src.slice(i, j), line: sl, col: sc });
      adv(j - i);
      continue;
    }
    // numbers
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let j = i;
      let isInt = true;
      if (src[j] === '0' && (src[j + 1] === 'x' || src[j + 1] === 'X')) {
        j += 2;
        while (j < n && /[0-9a-fA-F_]/.test(src[j])) j++;
      } else {
        while (j < n && /[0-9_]/.test(src[j])) j++;
        if (src[j] === '.') {
          isInt = false;
          j++;
          while (j < n && /[0-9_]/.test(src[j])) j++;
        }
        if (src[j] === 'e' || src[j] === 'E') {
          isInt = false;
          j++;
          if (src[j] === '+' || src[j] === '-') j++;
          while (j < n && /[0-9]/.test(src[j])) j++;
        }
      }
      let raw = src.slice(i, j);
      if (/[fFdDlL]/.test(src[j] || '')) {
        if (/[fFdD]/.test(src[j])) isInt = false;
        if (/[lL]/.test(src[j])) isInt = true;
        j++;
      }
      const clean = raw.replace(/_/g, '');
      const num = /^0x/i.test(clean) ? parseInt(clean, 16) : parseFloat(clean);
      toks.push({ type: 'num', value: raw, num, isInt, line: sl, col: sc });
      adv(j - i);
      continue;
    }
    // strings
    if (c === '"') {
      let j = i + 1;
      let s = '';
      while (j < n && src[j] !== '"') {
        if (src[j] === '\\') {
          j++;
          const e = src[j];
          if (e === 'n') s += '\n';
          else if (e === 't') s += '\t';
          else if (e === 'r') s += '\r';
          else if (e === 'b') s += '\b';
          else if (e === 'f') s += '\f';
          else if (e === '0') s += '\0';
          else if (e === 'u') {
            s += String.fromCharCode(parseInt(src.slice(j + 1, j + 5), 16));
            j += 4;
          } else if (e === '\n') {
            // line continuation
          } else s += e;
          j++;
        } else {
          s += src[j];
          j++;
        }
      }
      if (j >= n) throw new JavaSyntaxError('Unterminated string literal', sl, sc);
      toks.push({ type: 'str', value: s, line: sl, col: sc });
      adv(j + 1 - i);
      continue;
    }
    // chars
    if (c === "'") {
      let j = i + 1;
      let s = '';
      if (src[j] === '\\') {
        j++;
        const e = src[j];
        if (e === 'n') s = '\n';
        else if (e === 't') s = '\t';
        else if (e === 'r') s = '\r';
        else if (e === "'") s = "'";
        else if (e === '\\') s = '\\';
        else if (e === '"') s = '"';
        else if (e === '0') s = '\0';
        else s = e;
        j++;
      } else {
        s = src[j];
        j++;
      }
      if (src[j] !== "'") throw new JavaSyntaxError('Unterminated char literal', sl, sc);
      toks.push({ type: 'char', value: s, num: s.charCodeAt(0), line: sl, col: sc });
      adv(j + 1 - i);
      continue;
    }
    // operators
    let matched = '';
    for (const op of OPS) {
      if (src.startsWith(op, i)) {
        matched = op;
        break;
      }
    }
    if (matched) {
      toks.push({ type: 'op', value: matched, line: sl, col: sc });
      adv(matched.length);
      continue;
    }
    throw new JavaSyntaxError(`Unexpected character '${c}'`, sl, sc);
  }
  toks.push({ type: 'eof', value: '<eof>', line, col });
  return toks;
}
