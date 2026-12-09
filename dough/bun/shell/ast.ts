"use on demand";
import type { Bytes } from "../rust/bytes.ts";
import { append } from "../rust/core.ts";

export const enum ParseError {
  Unsupported,
  Expected,
  Unexpected,
  Unknown,
  Lex,
  NestingTooDeep,
}

export function nameOfExprTag(x: ExprTag): string {
  switch (x) {
    case ExprTag.Assign:
      return "assign";
    case ExprTag.Binary:
      return "binary";
    case ExprTag.Pipeline:
      return "pipeline";
    case ExprTag.Cmd:
      return "cmd";
    case ExprTag.Subshell:
      return "subshell";
    case ExprTag.If:
      return "if";
    case ExprTag.CondExpr:
      return "condexpr";
    case ExprTag.Async:
      return "async";
  }
}

export class Script implements Value {
  constructor(readonly stmts: Gc<Stmt[]>) {}
}

export class Stmt implements Value {
  constructor(readonly exprs: Gc<Expr[]>) {}
}

export type Expr =
  | { readonly kind: ExprTag.Assign; readonly value: Gc<Assign[]> }
  | { readonly kind: ExprTag.Binary; readonly value: Binary }
  | { readonly kind: ExprTag.Pipeline; readonly value: Pipeline }
  | { readonly kind: ExprTag.Cmd; readonly value: Cmd }
  | { readonly kind: ExprTag.Subshell; readonly value: Subshell }
  | { readonly kind: ExprTag.If; readonly value: If }
  | { readonly kind: ExprTag.CondExpr; readonly value: CondExpr }
  | { readonly kind: ExprTag.Async; readonly value: Gc<Expr[]> };

export const enum ExprTag {
  Assign,
  Binary,
  Pipeline,
  Cmd,
  Subshell,
  If,
  CondExpr,
  Async,
}

export function exprAsPipelineItem(expr: Expr): PipelineItem | null {
  switch (expr.kind) {
    case ExprTag.Assign: {
      const a = expr.value;
      return { kind: PipelineItemKind.Assigns, value: a };
    }
    case ExprTag.Cmd: {
      const c = expr.value;
      return { kind: PipelineItemKind.Cmd, value: c };
    }
    case ExprTag.Subshell: {
      const s = expr.value;
      return { kind: PipelineItemKind.Subshell, value: s };
    }
    case ExprTag.If: {
      const i = expr.value;
      return { kind: PipelineItemKind.If, value: i };
    }
    case ExprTag.CondExpr: {
      const c = expr.value;
      return { kind: PipelineItemKind.CondExpr, value: c };
    }
    default:
      return null;
  }
}

/** https://www.gnu.org/software/bash/manual/bash.html#Bash-Conditional-Expressions */
export class CondExpr {
  constructor(
    readonly op: CondExprOp,
    readonly args: CondExprArgs,
  ) {}

  toExpr(): Expr {
    const condexpr = this;
    return { kind: ExprTag.CondExpr, value: condexpr };
  }
}

export const enum CondExprArgsKind {
  Unary,
  Binary,
}
export type CondExprArgs =
  { readonly kind: CondExprArgsKind.Unary; readonly value: Atom[] } | { readonly kind: CondExprArgsKind.Binary; readonly value: Atom[] };

export function condExprArgsSlice(condExprArgs: CondExprArgs): View<Atom[]> {
  return condExprArgs.value;
}

export function nameOfCondExprOp(x: CondExprOp): string {
  switch (x) {
    case CondExprOp.DashA:
      return "-a";
    case CondExprOp.DashB:
      return "-b";
    case CondExprOp.DashC:
      return "-c";
    case CondExprOp.DashD:
      return "-d";
    case CondExprOp.DashE:
      return "-e";
    case CondExprOp.DashF:
      return "-f";
    case CondExprOp.DashG:
      return "-g";
    case CondExprOp.DashH:
      return "-h";
    case CondExprOp.DashK:
      return "-k";
    case CondExprOp.DashP:
      return "-p";
    case CondExprOp.DashR:
      return "-r";
    case CondExprOp.DashS:
      return "-s";
    case CondExprOp.DashT:
      return "-t";
    case CondExprOp.DashU:
      return "-u";
    case CondExprOp.DashW:
      return "-w";
    case CondExprOp.DashX:
      return "-x";
    case CondExprOp.DashCapG:
      return "-G";
    case CondExprOp.DashCapL:
      return "-L";
    case CondExprOp.DashCapN:
      return "-N";
    case CondExprOp.DashCapO:
      return "-O";
    case CondExprOp.DashCapS:
      return "-S";
    case CondExprOp.DashEf:
      return "-ef";
    case CondExprOp.DashNt:
      return "-nt";
    case CondExprOp.DashOt:
      return "-ot";
    case CondExprOp.DashO:
      return "-o";
    case CondExprOp.DashV:
      return "-v";
    case CondExprOp.DashCapR:
      return "-R";
    case CondExprOp.DashZ:
      return "-z";
    case CondExprOp.DashN:
      return "-n";
    case CondExprOp.EqEq:
      return "==";
    case CondExprOp.NotEq:
      return "!=";
    case CondExprOp.Lt:
      return "<";
    case CondExprOp.Gt:
      return ">";
    case CondExprOp.DashEq:
      return "-eq";
    case CondExprOp.DashNe:
      return "-ne";
    case CondExprOp.DashLt:
      return "-lt";
    case CondExprOp.DashLe:
      return "-le";
    case CondExprOp.DashGt:
      return "-gt";
    case CondExprOp.DashGe:
      return "-ge";
  }
}

export const enum CondExprOp {
  /** -a file: True if file exists. */
  DashA,
  /** -b file: True if file exists and is a block special file. */
  DashB,
  /** -c file: True if file exists and is a character special file. */
  DashC,
  /** -d file: True if file exists and is a directory. */
  DashD,
  /** -e file: True if file exists. */
  DashE,
  /** -f file: True if file exists and is a regular file. */
  DashF,
  /** -g file: True if file exists and its set-group-id bit is set. */
  DashG,
  /** -h file: True if file exists and is a symbolic link. */
  DashH,
  /** -k file: True if file exists and its "sticky" bit is set. */
  DashK,
  /** -p file: True if file exists and is a named pipe (FIFO). */
  DashP,
  /** -r file: True if file exists and is readable. */
  DashR,
  /** -s file: True if file exists and has a size greater than zero. */
  DashS,
  /** -t fd: True if file descriptor fd is open and refers to a terminal. */
  DashT,
  /** -u file: True if file exists and its set-user-id bit is set. */
  DashU,
  /** -w file: True if file exists and is writable. */
  DashW,
  /** -x file: True if file exists and is executable. */
  DashX,
  /** -G file: True if file exists and is owned by the effective group id. */
  DashCapG,
  /** -L file: True if file exists and is a symbolic link. */
  DashCapL,
  /** -N file: True if file exists and has been modified since it was last read. */
  DashCapN,
  /** -O file: True if file exists and is owned by the effective user id. */
  DashCapO,
  /** -S file: True if file exists and is a socket. */
  DashCapS,
  /** file1 -ef file2 */
  DashEf,
  /** file1 -nt file2 */
  DashNt,
  /** file1 -ot file2 */
  DashOt,
  /** -o optname */
  DashO,
  /** -v varname */
  DashV,
  /** -R varname */
  DashCapR,
  /** -z string */
  DashZ,
  /** -n string */
  DashN,
  /** string1 == string2 */
  EqEq,
  /** string1 != string2 */
  NotEq,
  /** string1 < string2 */
  Lt,
  /** string1 > string2 */
  Gt,
  DashEq,
  DashNe,
  DashLt,
  DashLe,
  DashGt,
  DashGe,
}

const COND_EXPR_OP_SUPPORTED: CondExprOp[] = [
  CondExprOp.DashF,
  CondExprOp.DashZ,
  CondExprOp.DashN,
  CondExprOp.DashD,
  CondExprOp.DashC,
  CondExprOp.EqEq,
  CondExprOp.NotEq,
];

export function condExprOpIsSupported(op: CondExprOp): boolean {
  for (const supportedOp of COND_EXPR_OP_SUPPORTED) if (supportedOp === op) return true;
  return false;
}

/** Single-arg ops: name starts with '-' and len == 2. */
export const COND_EXPR_OP_SINGLE_ARG_OPS: [string, CondExprOp][] = [
  ["-a", CondExprOp.DashA],
  ["-b", CondExprOp.DashB],
  ["-c", CondExprOp.DashC],
  ["-d", CondExprOp.DashD],
  ["-e", CondExprOp.DashE],
  ["-f", CondExprOp.DashF],
  ["-g", CondExprOp.DashG],
  ["-h", CondExprOp.DashH],
  ["-k", CondExprOp.DashK],
  ["-p", CondExprOp.DashP],
  ["-r", CondExprOp.DashR],
  ["-s", CondExprOp.DashS],
  ["-t", CondExprOp.DashT],
  ["-u", CondExprOp.DashU],
  ["-w", CondExprOp.DashW],
  ["-x", CondExprOp.DashX],
  ["-G", CondExprOp.DashCapG],
  ["-L", CondExprOp.DashCapL],
  ["-N", CondExprOp.DashCapN],
  ["-O", CondExprOp.DashCapO],
  ["-S", CondExprOp.DashCapS],
  ["-o", CondExprOp.DashO],
  ["-v", CondExprOp.DashV],
  ["-R", CondExprOp.DashCapR],
  ["-z", CondExprOp.DashZ],
  ["-n", CondExprOp.DashN],
];

/** Binary ops: NOT (name starts with '-' and len == 2). */
export const COND_EXPR_OP_BINARY_OPS: [string, CondExprOp][] = [
  ["-ef", CondExprOp.DashEf],
  ["-nt", CondExprOp.DashNt],
  ["-ot", CondExprOp.DashOt],
  ["==", CondExprOp.EqEq],
  ["!=", CondExprOp.NotEq],
  ["<", CondExprOp.Lt],
  [">", CondExprOp.Gt],
  ["-eq", CondExprOp.DashEq],
  ["-ne", CondExprOp.DashNe],
  ["-lt", CondExprOp.DashLt],
  ["-le", CondExprOp.DashLe],
  ["-gt", CondExprOp.DashGt],
  ["-ge", CondExprOp.DashGe],
];

export class Subshell {
  constructor(
    readonly script: Script,
    readonly redirect: Redirect | null,
    readonly redirectFlags: u8,
  ) {}
}

/** TODO: If we know cond/then/elif/else is just a single command we don't need to store the stmt */
export class If {
  constructor(
    readonly cond: Stmt[],
    readonly then: Stmt[],
    /**
     * From the spec:
     *
     * else_part        : Elif compound_list Then else_part
     *                  | Else compound_list
     *
     * If len is:
     * - 0                                   => no else
     * - 1                                   => just else
     * - 2n (n is # of elif/then branches)   => n elif/then branches
     * - 2n + 1                              => n elif/then branches and an else branch
     */
    readonly elseParts: Stmt[][],
  ) {}

  toExpr(): Expr {
    const i = this;
    return { kind: ExprTag.If, value: i };
  }
}

export class Binary {
  constructor(
    readonly op: BinaryOp,
    readonly left: Expr,
    readonly right: Expr,
  ) {}
}

export const enum BinaryOp {
  And,
  Or,
}

export class Pipeline {
  constructor(readonly items: Gc<PipelineItem[]>) {}
}

export const enum PipelineItemKind {
  Cmd,
  Assigns,
  Subshell,
  If,
  CondExpr,
}
export type PipelineItem =
  | { readonly kind: PipelineItemKind.Cmd; readonly value: Cmd }
  | { readonly kind: PipelineItemKind.Assigns; readonly value: Gc<Assign[]> }
  | { readonly kind: PipelineItemKind.Subshell; readonly value: Subshell }
  | { readonly kind: PipelineItemKind.If; readonly value: If }
  | { readonly kind: PipelineItemKind.CondExpr; readonly value: CondExpr };

export const enum CmdOrAssignsKind {
  Cmd,
  Assigns,
}
export type CmdOrAssigns =
  { readonly kind: CmdOrAssignsKind.Cmd; readonly value: Cmd } | { readonly kind: CmdOrAssignsKind.Assigns; readonly value: Gc<Assign[]> };

export function cmdOrAssignsToExpr(cmdOrAssigns: CmdOrAssigns): Expr {
  if (cmdOrAssigns.kind === CmdOrAssignsKind.Cmd) {
    const cmd = cmdOrAssigns.value;
    const cmdPtr = cmd;
    return { kind: ExprTag.Cmd, value: cmdPtr };
  }
  const assigns = cmdOrAssigns.value;
  return { kind: ExprTag.Assign, value: assigns };
}

/**
 * A "buffer" from a JS object can be piped from and to, and also have
 * output from commands redirected into it. Only BunFile, ArrayBufferView
 * are supported.
 */
export class JSBuf implements Value {
  constructor(readonly idx: u32) {}

  static create(idx: u32): JSBuf {
    return new JSBuf(idx);
  }
}

export class Assign implements Value {
  constructor(
    readonly label: Bytes,
    readonly value: Atom,
  ) {}
}

export class Cmd {
  constructor(
    readonly assigns: Gc<Assign[]>,
    readonly nameAndArgs: Gc<Atom[]>,
    readonly redirect: u8,
    readonly redirectFile: Redirect | null,
  ) {}
}

export const enum RedirectKind {
  Atom,
  JsBuf,
}
export type Redirect =
  { readonly kind: RedirectKind.Atom; readonly value: Atom } | { readonly kind: RedirectKind.JsBuf; readonly value: JSBuf };

export const enum AtomKind {
  Simple,
  Compound,
}
export type Atom =
  { readonly kind: AtomKind.Simple; readonly value: SimpleAtom } | { readonly kind: AtomKind.Compound; readonly value: CompoundAtom };

export function atomMerge(atom: Atom, right: Atom): Atom {
  const atoms: SimpleAtom[] = [];
  let hasBraces = false;
  let hasGlob = false;
  for (const each of [atom, right]) {
    if (each.kind === AtomKind.Simple) {
      atoms.push(each.value);
      hasBraces ||= each.value.kind === SimpleAtomKind.BraceBegin || each.value.kind === SimpleAtomKind.BraceEnd;
      hasGlob ||= each.value.kind === SimpleAtomKind.Asterisk || each.value.kind === SimpleAtomKind.DoubleAsterisk;
    } else {
      append(atoms, each.value.atoms);
      hasBraces ||= each.value.braceExpansionHint;
      hasGlob ||= each.value.globHint;
    }
  }
  return { kind: AtomKind.Compound, value: new CompoundAtom(atoms, hasBraces, hasGlob) };
}

export function atomNewSimple(atom: SimpleAtom): Atom {
  return { kind: AtomKind.Simple, value: atom };
}

export const enum SimpleAtomKind {
  Var,
  VarArgv,
  Text,
  /**
   * An empty string from a quoted context (e.g. "", '', or ${''}). Preserved as an
   * explicit empty argument during expansion, unlike unquoted empty text which is dropped.
   */
  QuotedEmpty,
  Asterisk,
  DoubleAsterisk,
  BraceBegin,
  BraceEnd,
  Comma,
  Tilde,
  CmdSubst,
}
export type SimpleAtom =
  | { readonly kind: SimpleAtomKind.Var; readonly value: Bytes }
  | { readonly kind: SimpleAtomKind.VarArgv; readonly value: u8 }
  | { readonly kind: SimpleAtomKind.Text; readonly value: Bytes }
  | { readonly kind: SimpleAtomKind.QuotedEmpty }
  | { readonly kind: SimpleAtomKind.Asterisk }
  | { readonly kind: SimpleAtomKind.DoubleAsterisk }
  | { readonly kind: SimpleAtomKind.BraceBegin }
  | { readonly kind: SimpleAtomKind.BraceEnd }
  | { readonly kind: SimpleAtomKind.Comma }
  | { readonly kind: SimpleAtomKind.Tilde }
  | { readonly kind: SimpleAtomKind.CmdSubst; readonly value: CmdSubst };

export class CmdSubst implements Value {
  constructor(
    readonly script: Script,
    readonly quoted: boolean,
  ) {}
}

export class CompoundAtom implements Value {
  constructor(
    readonly atoms: Gc<SimpleAtom[]>,
    readonly braceExpansionHint: boolean,
    readonly globHint: boolean,
  ) {}
}

export class ThrownParseError {
  constructor(readonly error: ParseError) {}
}

export function attemptParseError<T>(run: () => T): T | ThrownParseError {
  try {
    return run();
  } catch (e) {
    if (e instanceof ThrownParseError) return e;
    throw e;
  }
}

export const enum Redirects {
  STDIN = 1,
  STDOUT = 2,
  STDERR = 4,
  APPEND = 8,
  DUPLICATE_OUT = 16,
}
