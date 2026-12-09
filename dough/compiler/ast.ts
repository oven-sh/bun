"use dough";

// One node class for JavaScript and TypeScript. The comment on a kind says which fields it uses.
export const enum K {
  // expressions
  Num, // num
  BigInt, // str (decimal or prefixed digits)
  Str, // str
  Template, // list: Quasi, expr, Quasi, ...
  Quasi, // str (cooked), raw, F.Invalid when it has no cooked value
  Tagged, // a tag, b Template, targs
  Regex, // str pattern, raw flags
  Ident, // str
  PrivateName, // str with the `#`, only left of `in`
  This,
  Super,
  Null,
  True,
  False,
  Array, // list
  Omitted,
  Data, // str: a long Array or Object of literals, as JSON
  Object, // list: Prop | Spread
  Prop, // a key (Ident | Str | Num | BigInt | expr if F.Computed), b value, F.Getter F.Setter F.Method F.Shorthand
  Func, // str name, list params, a body (Block, or expr if F.ExprBody; null if it was skipped), b return type, targs type parameters
  Class, // str name, a superclass, list Member, targs type parameters, list2 implements, b TRef holding super type args, c Seq of decorators
  Member, // a key, b value (Func or initializer), c type, list decorators, op T.Private or T.Extends (protected)
  StaticBlock, // b Func
  Unary, // op, a
  Update, // op, a, F.Prefix
  Binary, // op, a, b
  Logical, // op, a, b
  Assign, // op, a, b
  Cond, // a, b, c
  Call, // a, list, targs, F.Optional
  New, // a, list, targs
  Dot, // a, str, F.Optional, F.Private
  Index, // a, b, F.Optional
  OptChain, // a
  Seq, // list
  Spread, // a
  Yield, // a, F.Star
  Await, // a
  As, // a, b type (null for `as const`)
  NonNull, // a
  NewTarget,
  ImportMeta,
  ImportCall, // a, b, str phase
  // patterns
  ArrayPat, // list
  ObjectPat, // list: Prop | Rest
  AssignPat, // a target, b default
  Rest, // a
  Param, // a pattern, b default, c type, list decorators, F.Optional F.Rest and modifiers, op as for Member
  // statements
  Program, // list
  Var, // op (T.Var T.Let T.Const T.Using), list Decl, F.Async for `await using`
  Decl, // a pattern, b init, c type
  FuncDecl, // a Func
  ClassDecl, // a Class
  Return, // a
  If, // a, b, c
  For, // a init, b test, c update, d body
  ForIn, // a left, b right, d body
  ForOf, // a left, b right, d body, F.Async
  While, // a, d body
  DoWhile, // a, d body
  Break, // str
  Continue, // str
  Throw, // a
  Try, // a block, b param, c handler, d finalizer
  Switch, // a, list Case
  Case, // a test or null, list
  Labeled, // str, a
  Block, // list
  Expr, // a
  Empty,
  Debugger,
  With, // a, d body
  Import, // str source, list ImportSpec, a attributes, raw phase
  ImportSpec, // str imported ("default", a name, or "*" with F.Star), raw local
  ExportNamed, // list ExportSpec, str source if F.From
  ExportSpec, // str local, raw exported
  ExportAll, // str source, raw name or ""
  ExportDefault, // a expr | FuncDecl | ClassDecl
  ExportDecl, // a declaration
  TypeAlias, // str, targs, a
  Interface, // str, targs, list TMember, list2 extends
  Enum, // str, list EnumMember
  EnumMember, // str, a
  Namespace, // str, a Func whose parameter is the object
  // types
  TRef, // str (dotted), targs
  TUnion, // list
  TInter, // list
  TArray, // a
  TTuple, // list
  TFunc, // list Param, a return, targs, F.Ctor
  TObject, // list TMember
  TMember, // a key, c type (TFunc if F.Method), F.Optional F.Readonly F.IndexSig F.CallSig
  TLit, // a literal
  TTypeof, // str
  TKeyof, // a
  TReadonly, // a
  TIndexed, // a, b
  TPred, // str parameter, a type or null, F.Asserts
  TCond, // a, b, c, d
  TMapped, // str key, a constraint, b type
  TInfer, // str
  TThis,
  TParam, // str, a constraint, b default
  TOptional, // a
  TRest, // a
  TOpaque,
  Forgotten, // in place of the body of a Func
}

export const enum F {
  Computed = 1 << 0,
  Getter = 1 << 1,
  Setter = 1 << 2,
  Method = 1 << 3,
  Shorthand = 1 << 4,
  Static = 1 << 5,
  Async = 1 << 6,
  Star = 1 << 7,
  Arrow = 1 << 8,
  ExprBody = 1 << 9,
  Prefix = 1 << 10,
  Optional = 1 << 11,
  Private = 1 << 12,
  Paren = 1 << 13,
  Rest = 1 << 14,
  Readonly = 1 << 15,
  Abstract = 1 << 16,
  /** The result of a call */
  Ignored = 1 << 16,
  ParamProp = 1 << 17,
  Returned = 1 << 17,
  Strict = 1 << 18,
  Ctor = 1 << 19,
  Invalid = 1 << 20,
  From = 1 << 21,
  /** Of a function */
  HasSuper = 1 << 21,
  TypeOnly = 1 << 22,
  Declare = 1 << 23,
  Asserts = 1 << 24,
  IndexSig = 1 << 25,
  CallSig = 1 << 26,
  SimpleParams = 1 << 27,
  Derived = 1 << 28,
  TrailingComma = 1 << 29,
  Accessor = 1 << 30,
  /** Of a class that was written in a function */
  Moved = 1 << 30,
}

export const enum T {
  EOF,
  Name,
  Private,
  Num,
  BigInt,
  Str,
  Template,
  Regex,
  LBrace,
  RBrace,
  LParen,
  RParen,
  LBracket,
  RBracket,
  Semi,
  Comma,
  Dot,
  Ellipsis,
  Question,
  QuestionDot,
  Colon,
  Arrow,
  At,
  JsxText,
  // binary operators
  Plus,
  Minus,
  Star,
  Slash,
  Percent,
  StarStar,
  Shl,
  Shr,
  UShr,
  Amp,
  Bar,
  Caret,
  Lt,
  Gt,
  Le,
  Ge,
  EqEq,
  NotEq,
  EqEqEq,
  NotEqEq,
  AndAnd,
  OrOr,
  Nullish,
  // unary
  Bang,
  Tilde,
  Inc,
  Dec,
  // assignment, in the order of the operators above
  Assign,
  PlusEq,
  MinusEq,
  StarEq,
  SlashEq,
  PercentEq,
  StarStarEq,
  ShlEq,
  ShrEq,
  UShrEq,
  AmpEq,
  BarEq,
  CaretEq,
  AndAndEq,
  OrOrEq,
  NullishEq,
  // reserved words
  Break,
  Case,
  Catch,
  Class,
  Const,
  Continue,
  Debugger,
  Default,
  Delete,
  Do,
  Else,
  Enum,
  Export,
  Extends,
  False,
  Finally,
  For,
  Function,
  If,
  Import,
  In,
  Instanceof,
  New,
  Null,
  Return,
  Super,
  Switch,
  This,
  Throw,
  True,
  Try,
  Typeof,
  Var,
  Void,
  While,
  With,
  // never produced by the lexer
  Let,
  Using,
}

/** Written as text, it would be taken for a private name, a symbol, an accessor or a static member. */
/** `__proto__: null` */
export function isBare(p: Node): boolean {
  return p.kind === K.Prop && !p.has(F.Computed | F.Getter | F.Setter | F.Method | F.Shorthand) && p.a!.str === "__proto__";
}

/** The compiler and the library take what has such a member for a class of the library. */
export function isOfLibrary(name: string): boolean {
  return name.startsWith("$") && " all items number primitive show face offsetOf kind isShort cloned sent next cur iter close goesOn give forJson ".includes(" " + name.slice(1) + " ");
}

export function isReserved(name: string): boolean {
  return ["#", "@@", "get ", "set ", "static ", "own "].some(start => name.startsWith(start)) || name.includes("\0");
}

/** As a key that is written as text */
export function isTaken(text: string): boolean {
  return text === "()" || isReserved(text);
}

export function isOfSymbol(name: string): boolean {
  return name.startsWith("@@") && name !== "@@order" && name !== "@@more";
}

/** What few nodes have */
class Rare {
  d: Node | null = null;
  raw = "";
  readonly list2: Node[] = [];
  readonly targs: Node[] = [];
}

const USUAL = new Rare();

/** What `raw` of a function or a class without a name begins with, if what follows is what it is called */
export const SURELY = "=", PERHAPS = "?";
/** Goes before these if the function is written under a key in brackets. The console does not show such a name. */
export const BY_KEY = "\x02";
/** On the call that makes a class */
export const IS_NAMELESS = F.Abstract;

export class Node {
  a: Node | null = null;
  b: Node | null = null;
  c: Node | null = null;
  readonly list: Node[] = [];
  private rare: Rare = USUAL;
  str = "";
  num: number = 0;
  op: T = T.EOF;
  flags: i32 = 0;
  end: i32 = 0;
  /** Free for the pass that walks the tree. */
  id: i32 = -1;
  /** For a name, its number in `Names`. For a function, where its summary is. */
  aux: i32 = -1;

  constructor(
    public kind: K,
    public pos: i32,
  ) {}

  get d(): Node | null {
    return this.rare.d;
  }

  set d(d: Node | null) {
    if (d !== this.rare.d) this.more().d = d;
  }

  get raw(): string {
    return this.rare.raw;
  }

  set raw(raw: string) {
    if (raw !== this.rare.raw) this.more().raw = raw;
  }

  get list2(): View<Node[]> {
    return this.rare.list2;
  }

  get targs(): View<Node[]> {
    return this.rare.targs;
  }

  /** To write to */
  more(): Rare {
    if (this.rare === USUAL) this.rare = new Rare();
    return this.rare;
  }

  reuse(kind: K, pos: i32): void {
    this.a = this.b = this.c = null;
    this.list.length = 0;
    this.rare = USUAL;
    this.str = "";
    this.op = T.EOF;
    this.flags = 0;
    this.aux = -1;
    this.kind = kind;
    this.pos = pos;
  }

  forget(): void {
    this.reuse(K.Forgotten, this.pos);
    this.list.splice(0).length = 0;
  }

  has(f: F): boolean {
    return (this.flags & f) !== 0;
  }
}

/** It outlives the tree around it, whose pages it would keep. */
export class FuncNode extends Node {}

export class SyntaxErr {
  constructor(
    readonly message: string,
    readonly pos: i32,
    /** All of the text had been read by then. */
    readonly isAtEnd: boolean = false,
    /** Of the token that was next */
    readonly start: i32 = 0,
    readonly end: i32 = 0,
  ) {}
}
