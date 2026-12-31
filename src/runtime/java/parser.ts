import { Token, tokenize, JavaSyntaxError } from './lexer';
import {
  Annotation,
  BlockStmt,
  ClassDecl,
  Expr,
  FieldDecl,
  ImportDecl,
  MethodDecl,
  Param,
  Program,
  Stmt,
  TypeNode,
} from './ast';

const MODIFIERS = new Set([
  'public', 'private', 'protected', 'static', 'final', 'abstract', 'synchronized', 'native', 'strictfp', 'transient', 'volatile', 'default',
]);
const PRIMITIVES = new Set(['void', 'boolean', 'byte', 'short', 'int', 'long', 'float', 'double', 'char']);

const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '>>>=']);

export class Parser {
  toks: Token[];
  pos = 0;
  constructor(src: string) {
    this.toks = tokenize(src);
  }
  peek(k = 0): Token {
    return this.toks[Math.min(this.pos + k, this.toks.length - 1)];
  }
  next(): Token {
    return this.toks[this.pos++];
  }
  at(value: string, k = 0): boolean {
    const t = this.peek(k);
    return (t.type === 'op' || t.type === 'id') && t.value === value;
  }
  accept(value: string): Token | null {
    if (this.at(value)) return this.next();
    return null;
  }
  expect(value: string): Token {
    if (!this.at(value)) {
      const t = this.peek();
      throw new JavaSyntaxError(`Expected '${value}' but found '${t.value}'`, t.line, t.col);
    }
    return this.next();
  }
  expectId(): Token {
    const t = this.peek();
    if (t.type !== 'id') throw new JavaSyntaxError(`Expected identifier but found '${t.value}'`, t.line, t.col);
    return this.next();
  }
  err(msg: string): never {
    const t = this.peek();
    throw new JavaSyntaxError(msg, t.line, t.col);
  }

  // ---------------- top level ----------------
  parseProgram(): Program {
    const prog: Program = { packageName: '', imports: [], types: [] };
    if (this.accept('package')) {
      const names: string[] = [];
      names.push(this.expectId().value);
      while (this.accept('.')) names.push(this.expectId().value);
      this.expect(';');
      prog.packageName = names.join('.');
    }
    while (this.at('import')) {
      this.next();
      const isStatic = !!this.accept('static');
      const parts: string[] = [];
      let isWildcard = false;
      parts.push(this.expectId().value);
      while (this.accept('.')) {
        if (this.accept('*')) {
          isWildcard = true;
          break;
        }
        parts.push(this.expectId().value);
      }
      this.expect(';');
      prog.imports.push({ name: parts.join('.'), isStatic, isWildcard } as ImportDecl);
    }
    while (this.peek().type !== 'eof') {
      if (this.accept(';')) continue;
      const annotations = this.parseAnnotations();
      const mods = this.parseModifiers();
      const t = this.peek();
      if (this.at('class') || this.at('interface') || this.at('enum')) {
        prog.types.push(this.parseClass(annotations, mods));
      } else if (t.type === 'id' && this.at('class', 1)) {
        prog.types.push(this.parseClass(annotations, mods));
      } else {
        this.err(`Expected class declaration but found '${t.value}'`);
      }
    }
    return prog;
  }

  parseModifiers(): string[] {
    const mods: string[] = [];
    while (this.peek().type === 'id' && MODIFIERS.has(this.peek().value)) mods.push(this.next().value);
    return mods;
  }

  parseAnnotations(): Annotation[] {
    const list: Annotation[] = [];
    while (this.at('@')) {
      this.next();
      let name = this.expectId().value;
      while (this.at('.') && this.peek(1).type === 'id') {
        this.next();
        name = this.next().value;
      }
      if (name === 'interface') this.err('Annotation named interface is invalid');
      const args: Record<string, any> = {};
      if (this.accept('(')) {
        if (!this.at(')')) {
          // could be key = value pairs or a single value
          if (this.peek().type === 'id' && this.at('=', 1)) {
            do {
              const key = this.expectId().value;
              this.expect('=');
              args[key] = this.parseAnnotationValue();
            } while (this.accept(',') && !this.at(')'));
          } else {
            args.value = this.parseAnnotationValue();
          }
        }
        this.expect(')');
      }
      list.push({ name: name.includes('.') ? name.split('.').pop()! : name, args });
    }
    return list;
  }

  parseAnnotationValue(): any {
    const t = this.peek();
    if (t.type === 'str') return this.next().value;
    if (t.type === 'num') return this.next().num;
    if (t.type === 'char') return this.next().value;
    if (this.at('true')) return (this.next(), true);
    if (this.at('false')) return (this.next(), false);
    if (this.at('{')) {
      this.next();
      const arr: any[] = [];
      if (!this.at('}')) {
        do {
          if (this.at('}')) break;
          arr.push(this.parseAnnotationValue());
        } while (this.accept(','));
      }
      this.expect('}');
      return arr;
    }
    if (t.type === 'id') {
      // qualified enum/constant: take the last identifier
      let name = this.next().value;
      while (this.accept('.')) name = this.expectId().value;
      return name;
    }
    this.err(`Unsupported annotation value '${t.value}'`);
  }

  // ---------------- types ----------------
  parseType(): TypeNode {
    const nameParts: string[] = [];
    nameParts.push(this.expectId().value);
    while (this.at('.') && this.peek(1).type === 'id') {
      this.next();
      nameParts.push(this.next().value);
    }
    const args: TypeNode[] = [];
    if (this.at('<')) {
      this.next();
      if (!this.at('>')) {
        do {
          args.push(this.parseType());
        } while (this.accept(','));
      }
      // consume closing '>' or '>>' split tokens
      this.expectGreater();
    }
    let dims = 0;
    while (this.at('[') && this.at(']', 1)) {
      this.next();
      this.next();
      dims++;
    }
    return { name: nameParts.join('.'), dims, args };
  }

  expectGreater(): void {
    if (this.at('>')) {
      this.next();
      return;
    }
    if (this.at('>>')) {
      // split
      const t = this.next();
      this.toks.splice(this.pos, 0, { type: 'op', value: '>', line: t.line, col: t.col + 1 });
      return;
    }
    if (this.at('>>>')) {
      const t = this.next();
      this.toks.splice(this.pos, 0, { type: 'op', value: '>', line: t.line, col: t.col + 1 }, { type: 'op', value: '>', line: t.line, col: t.col + 2 });
      return;
    }
    this.err("Expected '>'");
  }

  parseClass(annotations: Annotation[], mods: string[]): ClassDecl {
    const line = this.peek().line;
    if (this.at('enum') || this.at('interface')) this.err(`'${this.peek().value}' is not supported by the simulator`);
    this.expect('class');
    const name = this.expectId().value;
    if (this.at('<')) {
      // skip class type params
      this.next();
      let depth = 1;
      while (depth > 0 && this.peek().type !== 'eof') {
        if (this.at('<')) depth++;
        if (this.at('>')) depth--;
        if (this.at('>>')) depth -= 2;
        this.next();
      }
    }
    let superClass: string | undefined;
    const impl: string[] = [];
    if (this.accept('extends')) {
      superClass = this.parseType().name;
    }
    if (this.accept('implements')) {
      do {
        impl.push(this.parseType().name);
      } while (this.accept(','));
    }
    const cls: ClassDecl = { name, modifiers: mods, annotations, superClass, implements: impl, fields: [], methods: [], line };
    this.expect('{');
    while (!this.at('}') && this.peek().type !== 'eof') {
      if (this.accept(';')) continue;
      const anns = this.parseAnnotations();
      const mmods = this.parseModifiers();
      if (this.at('{')) {
        // instance initializer block: treat as anonymous init method
        const body = this.parseBlock();
        cls.methods.push({ name: '__initBlock', returnType: { name: 'void', dims: 0, args: [] }, params: [], body, modifiers: mmods, annotations: anns, isConstructor: false, line });
        continue;
      }
      if (this.at('class') || this.at('enum') || this.at('interface')) this.err('Nested types are not supported');
      if (this.at('<')) this.err('Generic methods are not supported');
      // constructor?
      if (this.peek().type === 'id' && this.peek().value === name && this.at('(', 1)) {
        this.next();
        const params = this.parseParams();
        this.parseThrows();
        const body = this.parseBlock();
        cls.methods.push({ name, returnType: { name: 'void', dims: 0, args: [] }, params, body, modifiers: mmods, annotations: anns, isConstructor: true, line });
        continue;
      }
      const type = this.parseType();
      const memberName = this.expectId().value;
      if (this.at('(')) {
        const params = this.parseParams();
        this.parseThrows();
        let body: BlockStmt | undefined;
        if (this.at('{')) body = this.parseBlock();
        else this.expect(';');
        cls.methods.push({ name: memberName, returnType: type, params, body, modifiers: mmods, annotations: anns, isConstructor: false, line });
      } else {
        // field(s)
        let init: Expr | undefined;
        if (this.accept('=')) init = this.parseVarInit();
        cls.fields.push({ name: memberName, type, modifiers: mmods, annotations: anns, init, line });
        while (this.accept(',')) {
          const n2 = this.expectId().value;
          let init2: Expr | undefined;
          while (this.at('[') && this.at(']', 1)) {
            this.next();
            this.next();
            type.dims++;
          }
          if (this.accept('=')) init2 = this.parseVarInit();
          cls.fields.push({ name: n2, type, modifiers: mmods, annotations: anns, init: init2, line });
        }
        this.expect(';');
      }
    }
    this.expect('}');
    return cls;
  }

  parseVarInit(): Expr {
    if (this.at('{')) return this.parseArrayInit();
    return this.parseExpr();
  }

  parseParams(): Param[] {
    this.expect('(');
    const params: Param[] = [];
    if (!this.at(')')) {
      do {
        // ignore final & annotations on params
        while (this.at('final') || this.at('@')) {
          if (this.at('final')) this.next();
          else this.parseAnnotations();
        }
        const type = this.parseType();
        const nameTok = this.expectId();
        while (this.at('[') && this.at(']', 1)) {
          this.next();
          this.next();
          type.dims++;
        }
        params.push({ type, name: nameTok.value });
      } while (this.accept(','));
    }
    this.expect(')');
    return params;
  }

  parseThrows(): void {
    if (this.accept('throws')) {
      this.parseType();
      while (this.accept(',')) this.parseType();
    }
  }

  // ---------------- statements ----------------
  parseBlock(): BlockStmt {
    this.expect('{');
    const stmts: Stmt[] = [];
    while (!this.at('}') && this.peek().type !== 'eof') {
      stmts.push(this.parseStmt());
    }
    this.expect('}');
    return { kind: 'Block', stmts };
  }

  looksLikeLocalVar(): boolean {
    let p = this.pos;
    const t = this.toks[p];
    if (t.type !== 'id') return false;
    if (!PRIMITIVES.has(t.value)) {
      // identifier / dotted type / generic type
      if (MODIFIERS.has(t.value)) return false;
      p++;
      while (this.toks[p]?.value === '.' && this.toks[p + 1]?.type === 'id') p += 2;
      if (this.toks[p]?.value === '<') {
        let depth = 1;
        p++;
        while (depth > 0 && this.toks[p] && this.toks[p].type !== 'eof') {
          if (this.toks[p].value === '<') depth++;
          else if (this.toks[p].value === '>') depth--;
          else if (this.toks[p].value === '>>') depth -= 2;
          else if (this.toks[p].value === '>>>') depth -= 3;
          else if (this.toks[p].value === ';' || this.toks[p].value === '{' || this.toks[p].value === '}') return false;
          p++;
        }
      }
      const next = this.toks[p];
      if (!next || next.type !== 'id' || MODIFIERS.has(next.value)) return false;
      // after name must come [] , = ; or :
      p++;
    } else {
      p++;
    }
    // primitive path: p points to name
    if (t.value !== 'void' && PRIMITIVES.has(t.value) && this.toks[p]?.type !== 'id' && this.toks[p]?.value !== '[') return false;
    // allow array brackets after var name (C style): int a[] = ...
    let q = p;
    if (PRIMITIVES.has(t.value)) {
      if (this.toks[q]?.type !== 'id') return false;
      q++;
    }
    while (this.toks[q]?.value === '[' && this.toks[q + 1]?.value === ']') q += 2;
    const after = this.toks[q];
    return !!after && ['=', ';', ',', ':'].includes(after.value);
  }

  parseStmt(): Stmt {
    const t = this.peek();
    const line = t.line;
    if (this.at('{')) return this.parseBlock();
    if (this.accept(';')) return { kind: 'Empty', line };
    if (this.at('if')) {
      this.next();
      this.expect('(');
      const cond = this.parseExpr();
      this.expect(')');
      const then = this.parseStmt();
      let els: Stmt | undefined;
      if (this.accept('else')) els = this.parseStmt();
      return { kind: 'If', cond, then, else: els, line };
    }
    if (this.at('while')) {
      this.next();
      this.expect('(');
      const cond = this.parseExpr();
      this.expect(')');
      const body = this.parseStmt();
      return { kind: 'While', cond, body, line };
    }
    if (this.at('do')) {
      this.next();
      const body = this.parseStmt();
      this.expect('while');
      this.expect('(');
      const cond = this.parseExpr();
      this.expect(')');
      this.expect(';');
      return { kind: 'DoWhile', cond, body, line };
    }
    if (this.at('for')) {
      this.next();
      this.expect('(');
      // enhanced for?
      const save = this.pos;
      try {
        const type = this.parseType();
        if (this.peek().type === 'id' && this.at(':', 1)) {
          const name = this.next().value;
          this.next(); // :
          const iter = this.parseExpr();
          this.expect(')');
          const body = this.parseStmt();
          return { kind: 'ForEach', type, name, iter, body, line };
        }
      } catch (e) {
        // fall through to classic for
      }
      this.pos = save;
      let init: Stmt | undefined;
      if (!this.at(';')) {
        if (this.looksLikeLocalVar()) {
          init = this.parseLocalVarDecl(true);
        } else {
          const exprs: Expr[] = [this.parseExpr()];
          while (this.accept(',')) exprs.push(this.parseExpr());
          init = { kind: 'ExprStmt', expr: exprs.length === 1 ? exprs[0] : { kind: 'ArrayInit', items: exprs, line }, line };
        }
      } else this.next();
      let cond: Expr | undefined;
      if (!this.at(';')) cond = this.parseExpr();
      this.expect(';');
      const update: Expr[] = [];
      if (!this.at(')')) {
        update.push(this.parseExpr());
        while (this.accept(',')) update.push(this.parseExpr());
      }
      this.expect(')');
      const body = this.parseStmt();
      return { kind: 'For', init, cond, update, body, line };
    }
    if (this.at('return')) {
      this.next();
      let expr: Expr | undefined;
      if (!this.at(';')) expr = this.parseExpr();
      this.expect(';');
      return { kind: 'Return', expr, line };
    }
    if (this.at('break')) {
      this.next();
      // optional label
      if (this.peek().type === 'id' && !this.at(';')) this.next();
      this.expect(';');
      return { kind: 'Break', line };
    }
    if (this.at('continue')) {
      this.next();
      if (this.peek().type === 'id' && !this.at(';')) this.next();
      this.expect(';');
      return { kind: 'Continue', line };
    }
    if (this.at('switch')) {
      this.next();
      this.expect('(');
      const expr = this.parseExpr();
      this.expect(')');
      this.expect('{');
      const cases: { match: Expr | null; stmts: Stmt[] }[] = [];
      while (!this.at('}') && this.peek().type !== 'eof') {
        let match: Expr | null = null;
        if (this.accept('case')) {
          match = this.parseExpr();
          this.expect(':');
        } else if (this.accept('default')) {
          this.expect(':');
        } else this.err("Expected 'case' or 'default'");
        const stmts: Stmt[] = [];
        while (!this.at('case') && !this.at('default') && !this.at('}') && this.peek().type !== 'eof') {
          stmts.push(this.parseStmt());
        }
        cases.push({ match, stmts });
      }
      this.expect('}');
      return { kind: 'Switch', expr, cases, line };
    }
    if (this.at('throw')) {
      this.next();
      const expr = this.parseExpr();
      this.expect(';');
      return { kind: 'Throw', expr, line };
    }
    if (this.at('try')) {
      this.next();
      const block = this.parseBlock();
      const catches: { types: TypeNode[]; name: string; block: BlockStmt }[] = [];
      while (this.accept('catch')) {
        this.expect('(');
        while (this.at('final')) this.next();
        const types: TypeNode[] = [this.parseType()];
        while (this.accept('|')) types.push(this.parseType());
        const name = this.expectId().value;
        this.expect(')');
        const cblock = this.parseBlock();
        catches.push({ types, name, block: cblock });
      }
      let finallyBlock: BlockStmt | undefined;
      if (this.accept('finally')) finallyBlock = this.parseBlock();
      return { kind: 'Try', block, catches, finallyBlock, line };
    }
    if (this.at('synchronized')) {
      this.next();
      if (this.at('(')) {
        this.next();
        this.parseExpr();
        this.expect(')');
        return this.parseStmt();
      }
      return this.parseBlock();
    }
    if (this.at('assert')) this.err('assert is not supported');
    // local var declaration
    if (this.looksLikeLocalVar()) {
      const s = this.parseLocalVarDecl(false);
      return s;
    }
    const expr = this.parseExpr();
    this.expect(';');
    return { kind: 'ExprStmt', expr, line };
  }

  parseLocalVarDecl(needSemi: boolean): Stmt {
    const line = this.peek().line;
    const type = this.parseType();
    const decls: { name: string; init?: Expr }[] = [];
    do {
      const name = this.expectId().value;
      const extraDims = type.dims;
      while (this.at('[') && this.at(']', 1)) {
        this.next();
        this.next();
        type.dims++;
      }
      void extraDims;
      let init: Expr | undefined;
      if (this.accept('=')) init = this.parseVarInit();
      decls.push({ name, init });
    } while (this.accept(','));
    if (needSemi) this.expect(';');
    else this.expect(';');
    return { kind: 'LocalVar', type, decls, line };
  }

  parseArrayInit(): Expr {
    const line = this.peek().line;
    this.expect('{');
    const items: Expr[] = [];
    while (!this.at('}') && this.peek().type !== 'eof') {
      if (this.at('{')) items.push(this.parseArrayInit());
      else items.push(this.parseExpr());
      if (!this.accept(',')) break;
    }
    this.expect('}');
    return { kind: 'ArrayInit', items, line };
  }

  // ---------------- expressions ----------------
  parseExpr(): Expr {
    return this.parseAssignment();
  }

  parseAssignment(): Expr {
    const left = this.parseTernary();
    const t = this.peek();
    if (t.type === 'op' && ASSIGN_OPS.has(t.value)) {
      this.next();
      const value = this.parseAssignment();
      return { kind: 'Assign', op: t.value, target: left, value, line: t.line };
    }
    return left;
  }

  parseTernary(): Expr {
    const cond = this.parseBinary(0);
    if (this.at('?')) {
      const line = this.next().line;
      const a = this.parseAssignment();
      this.expect(':');
      const b = this.parseAssignment();
      return { kind: 'Ternary', cond, a, b, line };
    }
    return cond;
  }

  static PRECEDENCE: Record<string, number> = {
    '||': 1,
    '&&': 2,
    '|': 3,
    '^': 4,
    '&': 5,
    '==': 6,
    '!=': 6,
    instanceof: 7,
    '<': 8,
    '>': 8,
    '<=': 8,
    '>=': 8,
    '<<': 9,
    '>>': 9,
    '>>>': 9,
    '+': 10,
    '-': 10,
    '*': 11,
    '/': 11,
    '%': 11,
  };

  parseBinary(minPrec: number): Expr {
    let left = this.parseUnary();
    for (;;) {
      const t = this.peek();
      const op = t.type === 'id' && t.value === 'instanceof' ? 'instanceof' : t.type === 'op' ? t.value : null;
      if (!op || !(op in Parser.PRECEDENCE)) break;
      const prec = Parser.PRECEDENCE[op];
      if (prec < minPrec) break;
      this.next();
      if (op === 'instanceof') {
        const type = this.parseType();
        left = { kind: 'InstanceOf', expr: left, type, line: t.line };
        continue;
      }
      const right = this.parseBinary(prec + 1);
      left = { kind: 'Binary', op, left, right, line: t.line };
    }
    return left;
  }

  isUnaryStart(): boolean {
    const t = this.peek();
    if (['+', '-', '!', '~', '++', '--'].includes(t.value)) return true;
    if (t.type === 'num' || t.type === 'str' || t.type === 'char' || t.type === 'id') return true;
    if (t.value === '(') return true;
    return false;
  }

  tryParseCast(): TypeNode | null {
    if (!this.at('(')) return null;
    const save = this.pos;
    this.next();
    try {
      const t = this.peek();
      if (t.type !== 'id') {
        this.pos = save;
        return null;
      }
      const isPrim = PRIMITIVES.has(t.value) && t.value !== 'void';
      if (!isPrim && !/^[A-Z]/.test(t.value) && !t.value.includes('.')) {
        this.pos = save;
        return null;
      }
      let type: TypeNode;
      try {
        type = this.parseType();
      } catch {
        this.pos = save;
        return null;
      }
      if (!this.at(')')) {
        this.pos = save;
        return null;
      }
      this.next();
      const after = this.peek();
      const okAfter = isPrim
        ? after.type === 'id' || after.type === 'num' || after.type === 'str' || after.type === 'char' || ['(', 'new', 'this', '!', '~'].includes(after.value)
        : after.type === 'id' && !['instanceof'].includes(after.value) || after.value === '(' || after.type === 'str' || after.type === 'num' || after.value === 'new' || after.value === 'this' || after.value === '!' || after.value === '~';
      if (!okAfter) {
        this.pos = save;
        return null;
      }
      return type;
    } catch {
      this.pos = save;
      return null;
    }
  }

  parseUnary(): Expr {
    const t = this.peek();
    if (['+', '-', '!', '~', '++', '--'].includes(t.value)) {
      this.next();
      const expr = this.parseUnary();
      return { kind: 'Unary', op: t.value, expr, prefix: true, line: t.line };
    }
    if (t.value === '(') {
      const save = this.pos;
      const cast = this.tryParseCast();
      if (cast) {
        // distinguish cast from parenthesized: tryParseCast verified follow token
        const expr = this.parseUnary();
        return { kind: 'Cast', type: cast, expr, line: t.line };
      }
      this.pos = save;
    }
    return this.parsePostfix();
  }

  parsePostfix(): Expr {
    let expr = this.parsePrimary();
    for (;;) {
      const t = this.peek();
      if (this.at('.')) {
        this.next();
        if (this.at('class')) {
          this.next();
          if (expr.kind === 'Ident') expr = { kind: 'ClassLiteral', type: { name: expr.name, dims: 0, args: [] }, line: t.line };
          else this.err("'.class' after expression is not supported");
          continue;
        }
        const name = this.at('<') || this.at('this') || this.at('super') ? (this.at('this') || this.at('super') ? this.next().value : this.expectGenericMember()) : this.expectId().value;
        if (this.at('(')) {
          const args = this.parseArgs();
          expr = { kind: 'Call', receiver: expr, name, args, line: t.line };
        } else {
          expr = { kind: 'FieldAccess', obj: expr, name, line: t.line };
        }
      } else if (this.at('[')) {
        this.next();
        const index = this.parseExpr();
        this.expect(']');
        expr = { kind: 'ArrayAccess', arr: expr, index, line: t.line };
      } else if (this.at('++') || this.at('--')) {
        const op = this.next().value;
        expr = { kind: 'Unary', op, expr, prefix: false, line: t.line };
      } else break;
    }
    return expr;
  }

  expectGenericMember(): string {
    if (this.at('this')) return this.next().value;
    if (this.at('super')) return this.next().value;
    if (this.at('<')) {
      // explicit generic method call like obj.<Double>method(...)
      this.next();
      let depth = 1;
      while (depth > 0 && this.peek().type !== 'eof') {
        if (this.at('<')) depth++;
        else if (this.at('>')) depth--;
        else if (this.at('>>')) depth -= 2;
        this.next();
      }
    }
    return this.expectId().value;
  }

  parseArgs(): Expr[] {
    this.expect('(');
    const args: Expr[] = [];
    if (!this.at(')')) {
      do {
        args.push(this.parseExpr());
      } while (this.accept(','));
    }
    this.expect(')');
    return args;
  }

  parsePrimary(): Expr {
    const t = this.peek();
    const line = t.line;
    if (t.type === 'num') {
      this.next();
      return { kind: 'Literal', value: t.num, litType: t.isInt ? 'int' : 'double', line };
    }
    if (t.type === 'str') {
      this.next();
      return { kind: 'Literal', value: t.value, litType: 'string', line };
    }
    if (t.type === 'char') {
      this.next();
      return { kind: 'Literal', value: t.num, litType: 'char', line };
    }
    if (this.at('true') || this.at('false')) {
      this.next();
      return { kind: 'Literal', value: t.value === 'true', litType: 'boolean', line };
    }
    if (this.at('null')) {
      this.next();
      return { kind: 'Literal', value: null, litType: 'null', line };
    }
    if (this.at('this')) {
      this.next();
      if (this.at('(')) {
        const args = this.parseArgs();
        return { kind: 'Call', receiver: undefined, name: '__thisCtor', args, line };
      }
      return { kind: 'This', line };
    }
    if (this.at('super')) {
      this.next();
      return { kind: 'Super', line };
    }
    if (this.at('(')) {
      this.next();
      const e = this.parseExpr();
      this.expect(')');
      return e;
    }
    if (this.at('new')) {
      this.next();
      const type = this.parseType();
      if (this.at('[')) {
        const dims: Expr[] = [];
        while (this.at('[')) {
          this.next();
          if (this.at(']')) {
            this.next();
            dims.push({ kind: 'Literal', value: null, litType: 'null', line });
          } else {
            dims.push(this.parseExpr());
            this.expect(']');
          }
        }
        let init: Expr[] | null = null;
        if (this.at('{')) {
          const ai = this.parseArrayInit();
          if (ai.kind === 'ArrayInit') init = ai.items;
        }
        return { kind: 'NewArray', type, dims, init, line };
      }
      const args = this.parseArgs();
      if (this.at('{')) this.err('Anonymous classes are not supported');
      return { kind: 'NewObject', type, args, line };
    }
    if (t.type === 'id') {
      this.next();
      if (this.at('(')) {
        const args = this.parseArgs();
        return { kind: 'Call', receiver: undefined, name: t.value, args, line };
      }
      return { kind: 'Ident', name: t.value, line };
    }
    this.err(`Unexpected token '${t.value}' in expression`);
  }
}

export function parseJava(src: string): Program {
  return new Parser(src).parseProgram();
}

export { JavaSyntaxError };
