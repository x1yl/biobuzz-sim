// AST node definitions for the Java subset.
export interface TypeNode {
  name: string; // e.g. 'double', 'DcMotor', 'java.util.ArrayList'
  dims: number;
  args: TypeNode[];
}

export interface Annotation {
  name: string;
  args: Record<string, any>;
}

export interface Param {
  type: TypeNode;
  name: string;
}

export interface FieldDecl {
  name: string;
  type: TypeNode;
  modifiers: string[];
  annotations: Annotation[];
  init?: Expr;
  line: number;
}

export interface MethodDecl {
  name: string;
  returnType: TypeNode;
  params: Param[];
  body?: BlockStmt;
  modifiers: string[];
  annotations: Annotation[];
  isConstructor: boolean;
  line: number;
}

export interface ClassDecl {
  name: string;
  modifiers: string[];
  annotations: Annotation[];
  superClass?: string;
  implements: string[];
  fields: FieldDecl[];
  methods: MethodDecl[];
  line: number;
}

export interface ImportDecl {
  name: string;
  isStatic: boolean;
  isWildcard: boolean;
}

export interface Program {
  packageName: string;
  imports: ImportDecl[];
  types: ClassDecl[];
}

export interface BlockStmt {
  kind: 'Block';
  stmts: Stmt[];
}

export type Stmt =
  | BlockStmt
  | { kind: 'LocalVar'; type: TypeNode; decls: { name: string; init?: Expr }[]; line: number }
  | { kind: 'ExprStmt'; expr: Expr; line: number }
  | { kind: 'If'; cond: Expr; then: Stmt; else?: Stmt; line: number }
  | { kind: 'While'; cond: Expr; body: Stmt; line: number }
  | { kind: 'DoWhile'; cond: Expr; body: Stmt; line: number }
  | { kind: 'For'; init?: Stmt; cond?: Expr; update?: Expr[]; body: Stmt; line: number }
  | { kind: 'ForEach'; type: TypeNode; name: string; iter: Expr; body: Stmt; line: number }
  | { kind: 'Return'; expr?: Expr; line: number }
  | { kind: 'Break'; line: number }
  | { kind: 'Continue'; line: number }
  | { kind: 'Switch'; expr: Expr; cases: { match: Expr | null; stmts: Stmt[] }[]; line: number }
  | { kind: 'Throw'; expr: Expr; line: number }
  | { kind: 'Try'; block: BlockStmt; catches: { types: TypeNode[]; name: string; block: BlockStmt }[]; finallyBlock?: BlockStmt; line: number }
  | { kind: 'Empty'; line: number };

export type Expr =
  | { kind: 'Literal'; value: any; litType: 'int' | 'double' | 'string' | 'char' | 'boolean' | 'null'; line: number }
  | { kind: 'Ident'; name: string; line: number }
  | { kind: 'This'; line: number }
  | { kind: 'Super'; line: number }
  | { kind: 'FieldAccess'; obj: Expr; name: string; line: number }
  | { kind: 'ArrayAccess'; arr: Expr; index: Expr; line: number }
  | { kind: 'Call'; receiver?: Expr; name: string; args: Expr[]; line: number }
  | { kind: 'NewObject'; type: TypeNode; args: Expr[]; line: number }
  | { kind: 'NewArray'; type: TypeNode; dims: Expr[]; init?: Expr[] | null; line: number }
  | { kind: 'ArrayInit'; items: Expr[]; line: number }
  | { kind: 'Unary'; op: string; expr: Expr; prefix: boolean; line: number }
  | { kind: 'Binary'; op: string; left: Expr; right: Expr; line: number }
  | { kind: 'Assign'; op: string; target: Expr; value: Expr; line: number }
  | { kind: 'Ternary'; cond: Expr; a: Expr; b: Expr; line: number }
  | { kind: 'Cast'; type: TypeNode; expr: Expr; line: number }
  | { kind: 'InstanceOf'; expr: Expr; type: TypeNode; line: number }
  | { kind: 'ClassLiteral'; type: TypeNode; line: number };
