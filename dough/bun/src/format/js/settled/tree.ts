"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { Vec } from "../../../../rust/vec.ts";
import { int, subarray } from "dough";
import { T } from "./lexer.ts";

export const NONE: u32 = 0;

export function kCmp(self: K, other: K): int {
  return orderOf(self, other);
}

/** The comments name the fields of `Node` that a kind uses: `a`, `b`, `c`, `d` and `[list]`. */
export const enum K {
  None,
  Ident,
  PrivateName,
  This,
  Super,
  Null,
  Bool,
  Num,
  BigInt,
  Str,
  Regex,
  /** `import.meta`, `new.target` */
  Meta,
  /** `[text, expression, text, ..]` */
  Template,
  /** tag, type arguments, template */
  Tagged,
  Array,
  Object,
  /** name, type parameters, return type, body, and the `Params` in `list` */
  Fn,
  Arrow,
  /** name, type parameters, `Extends`, `ClassBody`, `[implements]` */
  Class,
  Unary,
  Update,
  Binary,
  Logical,
  Seq,
  Assign,
  Cond,
  /** callee, type arguments, `Args` */
  Call,
  New,
  /** `c` is the `Args` */
  ImportCall,
  Dot,
  Index,
  NonNull,
  As,
  Satisfies,
  Await,
  Yield,
  Spread,
  Hole,
  /** `JsxOpening`, closing name, `[children]` */
  Jsx,
  /** With its delimiters. */
  Quasi,
  Args,
  Params,
  /** pattern, type, default, `Decorators` */
  Param,
  /** key, value. `op` is `Colon`, `Ident` for a shorthand, or `OpenParen`, `Get` or `Set` if the value is an `Fn`. */
  Prop,
  ObjectPattern,
  ArrayPattern,
  /** key, value. `op` is `Colon`, or `Ident` for a shorthand, which only has a value. */
  PatternProp,
  AssignPattern,
  Rest,
  /** expression, type arguments */
  Extends,
  ClassBody,
  /** key, type, value, `Decorators` */
  Field,
  /** key, `Fn`, and `d` is the `Decorators`. `op` is `OpenParen`, `Get`, `Set` or `Constructor`. */
  Method,
  StaticBlock,
  /** `[expressions]`, each of which is right after its `@` */
  Decorators,
  /** name, type arguments, `[attributes]` */
  JsxOpening,
  JsxName,
  JsxAttr,
  JsxSpreadAttr,
  JsxContainer,
  JsxText,
  JsxStr,
  Directive,
  ExprStmt,
  Var,
  /** pattern, type, value */
  Declarator,
  If,
  For,
  ForIn,
  ForOf,
  While,
  DoWhile,
  Return,
  Throw,
  Break,
  Continue,
  Debugger,
  /** label, statement */
  Labeled,
  /** `Decorators`, and a class or the export of a class */
  Decorated,
  Empty,
  Block,
  /** The block of a function */
  Body,
  Switch,
  Case,
  /** block, `Catch`, block */
  Try,
  /** `Param`, block */
  Catch,
  /** default, namespace, `Specifiers`, source, `[value of the type attribute]` */
  Import,
  /** `c` is the `Specifiers`, `d` the source */
  ExportNamed,
  /** name, and `d` is the source */
  ExportAll,
  ExportDefault,
  /** `export` before a declaration */
  Export,
  Specifiers,
  /** name, alias */
  Specifier,
  /** name, type parameters, type */
  TypeAlias,
  /** name, type parameters, `TypeBody`, `[extends]` */
  Interface,
  Enum,
  EnumMember,
  /** `namespace`, `module` and `declare global`: name, `ModuleBlock` */
  Module,
  ModuleBlock,
  TypeKeyword,
  /** name, type arguments */
  TypeRef,
  QualifiedName,
  TypeArgs,
  TypeParams,
  /** name, constraint, default */
  TypeParam,
  TypeLiteral,
  /** The body of an interface */
  TypeBody,
  /** key, type */
  PropertySignature,
  /** key, `Fn`. `op` is `OpenParen`, `Get` or `Set`. */
  MethodSignature,
  /** `b` is the `Fn`. `op` is `New` for a construct signature. */
  CallSignature,
  /** `Param`, type */
  IndexSignature,
  /** name, constraint, `as` type, type */
  Mapped,
  Tuple,
  /** name, type */
  NamedElement,
  OptionalType,
  RestType,
  ArrayType,
  IndexedAccess,
  Union,
  Intersection,
  /** Like `Fn`. `op` is `New` for a constructor type. */
  FnType,
  Conditional,
  /** `TypeParam` */
  Infer,
  TypeOperator,
  /** name, type arguments */
  TypeQuery,
  /** `Args`, name, type arguments */
  ImportType,
  /** A string, number or boolean in `a` */
  LiteralType,
  TemplateType,
  /** name, type */
  Predicate,
}

export const PARENS: u32 = 1;

/** There's a line break between its first and its last token. */
export const MULTILINE: u32 = 1 << 1;

/** There's a comment between its first and its last token. */
export const COMMENT: u32 = 1 << 2;

/** A statement with something that isn't handled here, not counting the statement lists inside it. */
export const UNSURE: u32 = 1 << 3;

/** Part of the left side of a destructuring assignment. */
export const TARGET: u32 = 1 << 4;

/** `?.`, or the `?` after a name */
export const OPTIONAL: u32 = 1 << 5;

/** A member or a call at or after a `?.` */
export const CHAIN: u32 = 1 << 6;

export const COMPUTED: u32 = 1 << 7;
export const ASYNC: u32 = 1 << 8;
export const STAR: u32 = 1 << 9;
export const ESCAPE: u32 = 1 << 10;
export const PREFIX: u32 = 1 << 11;
export const TYPE_ONLY: u32 = 1 << 12;
export const DEFINITE: u32 = 1 << 13;
export const DECLARE: u32 = 1 << 14;
export const PUBLIC: u32 = 1 << 15;
export const PROTECTED: u32 = 1 << 16;
export const PRIVATE: u32 = 1 << 17;
export const STATIC: u32 = 1 << 18;
export const ABSTRACT: u32 = 1 << 19;
export const OVERRIDE: u32 = 1 << 20;
export const READONLY: u32 = 1 << 21;
export const CONST: u32 = 1 << 22;
export const REST: u32 = 1 << 23;

/** A function or class that's a statement, or follows `export default` */
export const DECLARATION: u32 = 1 << 24;

export const TRAILING_COMMA: u32 = 1 << 25;
export const SELF_CLOSING: u32 = 1 << 26;
export const ASSERTS: u32 = 1 << 27;
export const TYPEOF: u32 = 1 << 28;
export const IN: u32 = 1 << 29;
export const OUT: u32 = 1 << 30;

/** Without this, `MULTILINE` and `COMMENT`, it's certain to be printed as it is if it fits on the line. */
export const ODD: u32 = (1 << 31) >>> 0;

export const ACCESSIBILITY: u32 = PUBLIC | PROTECTED | PRIVATE;

export class Node implements Value {
  constructor(
    readonly kind: K,
    readonly op: T,
    readonly len: u16,
    readonly flags: u32,
    /** Without parentheses. */
    readonly start: u32,
    readonly end: u32,
    readonly a: u32,
    readonly b: u32,
    readonly c: u32,
    readonly d: u32,
    readonly list: u32,
    readonly parent: u32,
  ) {}

  withKind(value: K): Node {
    "use inline";
    return new Node(
      /* kind */ value,
      this.op,
      this.len,
      this.flags,
      this.start,
      this.end,
      this.a,
      this.b,
      this.c,
      this.d,
      this.list,
      this.parent,
    );
  }

  withFlags(value: u32): Node {
    "use inline";
    return new Node(
      this.kind,
      this.op,
      this.len,
      /* flags */ value,
      this.start,
      this.end,
      this.a,
      this.b,
      this.c,
      this.d,
      this.list,
      this.parent,
    );
  }

  withParent(value: u32): Node {
    "use inline";
    return new Node(
      this.kind,
      this.op,
      this.len,
      this.flags,
      this.start,
      this.end,
      this.a,
      this.b,
      this.c,
      this.d,
      this.list,
      /* parent */ value,
    );
  }

  withList(value: u32): Node {
    "use inline";
    return new Node(
      this.kind,
      this.op,
      this.len,
      this.flags,
      this.start,
      this.end,
      this.a,
      this.b,
      this.c,
      this.d,
      /* list */ value,
      this.parent,
    );
  }

  withLen(value: u16): Node {
    "use inline";
    return new Node(
      this.kind,
      this.op,
      /* len */ value,
      this.flags,
      this.start,
      this.end,
      this.a,
      this.b,
      this.c,
      this.d,
      this.list,
      this.parent,
    );
  }

  withEnd(value: u32): Node {
    "use inline";
    return new Node(
      this.kind,
      this.op,
      this.len,
      this.flags,
      this.start,
      /* end */ value,
      this.a,
      this.b,
      this.c,
      this.d,
      this.list,
      this.parent,
    );
  }

  has(flags: u32): boolean {
    return (this.flags & flags) !== 0;
  }
}

const NODE_NONE: Node = new Node(
  /* kind */ K.None,
  /* op */ T.Unknown,
  /* len */ 0,
  /* flags */ 0,
  /* start */ 0,
  /* end */ 0,
  /* a */ NONE,
  /* b */ NONE,
  /* c */ NONE,
  /* d */ NONE,
  /* list */ 0,
  /* parent */ NONE,
);

export class Tree implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Vec<Node>>>,
    readonly lists: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): Tree {
    return new Tree(this.nodes.moved(), this.lists.moved());
  }

  become(this: Pinned<Tree>, other: Tree): void {
    this.nodes.become(other.nodes);
    this.lists.become(other.lists);
  }

  static default(): Tree {
    "use inline";
    return new Tree(new Vec<Node>(), new Vec<u32>());
  }

  clear(this: Pinned<Tree>): void {
    "use inline";
    this.nodes.length = 0;
    this.nodes.push(NODE_NONE);
    this.lists.length = 0;
  }

  node(this: Pinned<Tree>, id: u32): Node {
    "use inline";
    return id < this.nodes.length ? this.nodes.room[id] : NODE_NONE;
  }

  kind(this: Pinned<Tree>, id: u32): K {
    return this.node(id).kind;
  }

  list(this: Pinned<Tree>, id: u32): Lasting<u32[]> {
    "use inline";
    return this.listOf(this.node(id));
  }

  listOf(this: Pinned<Tree>, node: Node): Lasting<u32[]> {
    "use inline";
    const start = node.list;
    const to = start + node.len;
    return start <= to && to <= this.lists.length ? subarray(this.lists.room, start, to) : [];
  }

  isFunctionComposition(this: Pinned<Tree>, args: Lasting<u32[]>): boolean {
    if (args.length <= 1) return false;
    let hasSeenFunction: boolean = false;
    for (const argument of args) {
      let node = this.node(argument);
      switch (node.kind) {
        case K.Fn:
        case K.Arrow:
          if (hasSeenFunction) return true;
          hasSeenFunction = true;
          break;
        case K.Call:
        case K.NonNull: {
          while (node.kind === K.NonNull) node = this.node(node.a);
          let holds = node.kind === K.Call;
          if (holds) {
            holds = this.list(node.c).some(x => {
              const kind = this.kind(x);
              return kind === K.Fn || kind === K.Arrow;
            });
          }
          if (holds) return true;
          break;
        }
      }
    }
    return false;
  }

  shouldBreakArray(this: Pinned<Tree>, elements: Lasting<u32[]>): boolean {
    if (elements.length < 2) return false;
    const first = elements[0];
    const kind = this.kind(first);
    return (kind === K.Array || kind === K.Object) && elements.every(x => this.kind(x) === kind && this.node(x).len >= 2);
  }

  /** For the type parameters, parameters and return type of an arrow function. */
  canAvoidParentheses(this: Pinned<Tree>, given: [u32, u32, u32]): boolean {
    const [typeParams, params, ty] = given;
    if (!(typeParams === NONE && ty === NONE)) return false;
    const list = this.list(params);
    if (list.length === 1) {
      const only = list[0];
      const param = this.node(only);
      if ((param.flags & (REST | OPTIONAL)) === 0 && param.b === NONE && param.c === NONE && this.kind(param.a) === K.Ident) return true;
    }
    return false;
  }
}
