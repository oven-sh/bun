"use on demand";
"use among threads";
import { fourBytes } from "../../../rust/buf.ts";
import { type Bytes, cut, startsWithText } from "../../../rust/bytes.ts";
import { holdsFor, unreachable } from "../../../rust/core.ts";
import { ch } from "dough";
import {
  Alias,
  AstNodeTag as Tag,
  Class,
  Enum,
  Export,
  ExportSpec,
  ExprExpr as Expr,
  Func,
  Import,
  ImportEquals,
  Interface,
  List,
  Modifier,
  Module,
  NodeKind,
  Packed,
  body,
  fileOf,
  hasSyntheticNodes,
  ident,
  identIfSome,
  isInJsdoc,
  locationLocate,
  name as astName,
  nameIfSome,
  nodeFromBinderParent,
  nodeParent,
  reach,
  slice,
} from "../../ahead.ts";
import { indexOfAny } from "../../bun-core/string/immutable.ts";
import type { Ident, Name } from "./name.ts";
import { Pat } from "./pat.ts";
import { ImportAttributes, TypeNode } from "./ty.ts";
import type { Node } from "./walk.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { skipTrivia, tokenLen } from "../tokens/index.ts";
import type { TsNode } from "../types/node.ts";
import { atomIsSome } from "../../sema/atom.ts";
import { type Parent, ParentKind } from "../../sema/bind/index.ts";
import { Location, type Row, RowKind } from "../../sema/check/services/vocabulary.ts";
import {
  type Case as SemaHirCase,
  type CaseId,
  FLAGS_DEFAULT,
  FLAGS_DEFINITE,
  FLAGS_EXPORT,
  type Flags,
  FnKind,
  type ModifierId,
  type Stmt as SemaHirStmt,
  type StmtId,
  type StmtKind as HirStmtKind,
  StmtKindTag as HirStmtKindTag,
  type VarDecl as HirVarDecl,
  type VarDeclId,
  type VarKind,
  exprIdIsNone,
  stmtIdIsSome,
} from "../../sema/hir.ts";

const OF_TABLE: Inline<Lasting<StmtTag[]>, 33> = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 17, 2,
];

export function getTestOfStmtKind(stmtKind: StmtKind): Expr {
  switch (stmtKind.kind) {
    case StmtKindTag.If:
    case StmtKindTag.While:
    case StmtKindTag.DoWhile:
      return stmtKind.test;
    default:
      unreachable();
  }
}

export function getTestOfStmtKind_2(stmtKind: StmtKind): Expr | null {
  switch (stmtKind.kind) {
    case StmtKindTag.For:
      return stmtKind.test;
    default:
      unreachable();
  }
}

export function getValueOfStmtKind(stmtKind: StmtKind): Name | null {
  switch (stmtKind.kind) {
    case StmtKindTag.Break:
    case StmtKindTag.Continue:
      return stmtKind.value;
    default:
      unreachable();
  }
}

export function getValueOfStmtKind_2(stmtKind: StmtKind): Expr {
  switch (stmtKind.kind) {
    case StmtKindTag.Expr:
    case StmtKindTag.Throw:
    case StmtKindTag.ExportDefault:
    case StmtKindTag.ExportAssign:
      return stmtKind.value;
    default:
      unreachable();
  }
}

export function getValueOfStmtKind_3(stmtKind: StmtKind): Alias {
  switch (stmtKind.kind) {
    case StmtKindTag.TypeAlias:
      return stmtKind.value;
    default:
      unreachable();
  }
}

export function getValueOfStmtKind_4(stmtKind: StmtKind): Expr | null {
  switch (stmtKind.kind) {
    case StmtKindTag.Return:
      return stmtKind.value;
    default:
      unreachable();
  }
}

export const enum StmtKindTag {
  Empty,
  Debugger,
  Expr,
  /** `var`, `let`, `const`, `using`, `await using`. Also the declaration in a `for` head. */
  Var,
  Fn,
  Class,
  Interface,
  TypeAlias,
  Enum,
  /** `namespace N {}`, `declare module "m" {}`, `declare global {}` */
  Module,
  Return,
  If,
  /** `init` is a `Var`, or an `Expr` that's a [wrapper](Stmt::is_wrapper). */
  For,
  /**
   * `left` is a `Var` with one declaration, or an `Expr` that's a [wrapper](Stmt::is_wrapper). A destructuring
   * target is an `Array` or an `Object`, as in an assignment.
   */
  ForIn,
  ForOf,
  While,
  DoWhile,
  Block,
  With,
  Switch,
  /** `block`, `handler` and `finalizer` are `Block`s. */
  Try,
  Throw,
  Break,
  Continue,
  Labeled,
  Import,
  /** `import a = require("m")`, `import a = b.c` */
  ImportEquals,
  /** `export { a as b }`, with or without `from`. */
  ExportNamed,
  /** `export * from "m"`, `export * as alias from "m"` */
  ExportStar,
  /**
   * `export default e`. A function or class declaration after `export default` is a `Fn` or a `Class` with
   * `Flags::EXPORT | Flags::DEFAULT`.
   */
  ExportDefault,
  /** `export = e` */
  ExportAssign,
  /** `export as namespace N` */
  ExportAsNamespace,
}
export type StmtKind =
  | { readonly kind: StmtKindTag.Empty }
  | { readonly kind: StmtKindTag.Debugger }
  | { readonly kind: StmtKindTag.Expr; readonly value: Expr }
  | { readonly kind: StmtKindTag.Var; readonly value: List<VarDecl> }
  | { readonly kind: StmtKindTag.Fn; readonly value: Func }
  | { readonly kind: StmtKindTag.Class; readonly value: Class }
  | { readonly kind: StmtKindTag.Interface; readonly value: Interface }
  | { readonly kind: StmtKindTag.TypeAlias; readonly value: Alias }
  | { readonly kind: StmtKindTag.Enum; readonly value: Enum }
  | { readonly kind: StmtKindTag.Module; readonly value: Module }
  | { readonly kind: StmtKindTag.Return; readonly value: Expr | null }
  | { readonly kind: StmtKindTag.If; readonly test: Expr; readonly yes: Stmt; readonly no: Stmt | null }
  | {
      readonly kind: StmtKindTag.For;
      readonly init: Stmt | null;
      readonly test: Expr | null;
      readonly update: Expr | null;
      readonly body: Stmt;
    }
  | { readonly kind: StmtKindTag.ForIn; readonly left: Stmt; readonly expr: Expr; readonly body: Stmt }
  | { readonly kind: StmtKindTag.ForOf; readonly left: Stmt; readonly expr: Expr; readonly body: Stmt; readonly isAwait: boolean }
  | { readonly kind: StmtKindTag.While; readonly test: Expr; readonly body: Stmt }
  | { readonly kind: StmtKindTag.DoWhile; readonly body: Stmt; readonly test: Expr }
  | { readonly kind: StmtKindTag.Block; readonly value: List<Stmt> }
  | { readonly kind: StmtKindTag.With; readonly object: Expr; readonly body: Stmt }
  | { readonly kind: StmtKindTag.Switch; readonly expr: Expr; readonly cases: List<Case> }
  | {
      readonly kind: StmtKindTag.Try;
      readonly block: Stmt;
      readonly param: VarDecl | null;
      readonly handler: Stmt | null;
      readonly finalizer: Stmt | null;
    }
  | { readonly kind: StmtKindTag.Throw; readonly value: Expr }
  | { readonly kind: StmtKindTag.Break; readonly value: Name | null }
  | { readonly kind: StmtKindTag.Continue; readonly value: Name | null }
  | { readonly kind: StmtKindTag.Labeled; readonly label: Name; readonly body: Stmt }
  | { readonly kind: StmtKindTag.Import; readonly value: Import }
  | { readonly kind: StmtKindTag.ImportEquals; readonly value: ImportEquals }
  | { readonly kind: StmtKindTag.ExportNamed; readonly value: Export }
  | { readonly kind: StmtKindTag.ExportStar; readonly spec: Name | null; readonly alias: Ident | null; readonly typeOnly: boolean }
  | { readonly kind: StmtKindTag.ExportDefault; readonly value: Expr }
  | { readonly kind: StmtKindTag.ExportAssign; readonly value: Expr }
  | { readonly kind: StmtKindTag.ExportAsNamespace; readonly value: Name };

/**
 * The kind of a statement without its payload. Rules listen for tags.
 *
 * A `with` statement has the tag `Block`, a directive the tag `Expr`.
 */
export const enum StmtTag {
  Empty,
  Debugger,
  Expr,
  Var,
  Fn,
  Class,
  Interface,
  TypeAlias,
  Enum,
  Module,
  Return,
  If,
  For,
  ForIn,
  ForOf,
  While,
  DoWhile,
  Block,
  Switch,
  Try,
  Throw,
  Break,
  Continue,
  Labeled,
  Import,
  ImportEquals,
  ExportNamed,
  ExportStar,
  ExportDefault,
  ExportAssign,
  ExportAsNamespace,
}

export const STMT_TAG_COUNT: usize = 31;

export const STMT_TAG_ALL: Lasting<StmtTag[]> = [
  StmtTag.Empty,
  StmtTag.Debugger,
  StmtTag.Expr,
  StmtTag.Var,
  StmtTag.Fn,
  StmtTag.Class,
  StmtTag.Interface,
  StmtTag.TypeAlias,
  StmtTag.Enum,
  StmtTag.Module,
  StmtTag.Return,
  StmtTag.If,
  StmtTag.For,
  StmtTag.ForIn,
  StmtTag.ForOf,
  StmtTag.While,
  StmtTag.DoWhile,
  StmtTag.Block,
  StmtTag.Switch,
  StmtTag.Try,
  StmtTag.Throw,
  StmtTag.Break,
  StmtTag.Continue,
  StmtTag.Labeled,
  StmtTag.Import,
  StmtTag.ImportEquals,
  StmtTag.ExportNamed,
  StmtTag.ExportStar,
  StmtTag.ExportDefault,
  StmtTag.ExportAssign,
  StmtTag.ExportAsNamespace,
];

export function stmtTagOf(kind: HirStmtKind): StmtTag {
  return OF_TABLE[kind.kind];
}

/** True if the file has a `with` statement, which is a `StmtKind.With` with the tag `Block`. */
export function hasWithStatements(self: File): boolean {
  return self.hir.withBodies.length !== 0;
}

/** The `for` statement that the statement `id` is a wrapper in, if any. */
export function wrappedIn(self: File, id: StmtId): StmtId | null {
  if (id >= self.hir.stmts.length) return null;
  if (self.hir.stmts[id].kind.kind !== HirStmtKindTag.Expr) return null;
  const parentOfStmt = self.bound.parentOfStmt(id);
  if (parentOfStmt.kind !== ParentKind.Stmt) return null;
  const parent = parentOfStmt.value;
  if (parent >= self.hir.stmts.length) return null;
  const kind = self.hir.stmts[parent].kind;
  let isWrapper: boolean;
  if (kind.kind === HirStmtKindTag.For || kind.kind === HirStmtKindTag.ForIn || kind.kind === HirStmtKindTag.ForOf) {
    const head =
      kind.kind === HirStmtKindTag.For
        ? kind.init
        : kind.kind === HirStmtKindTag.ForIn
          ? kind.left
          : kind.kind === HirStmtKindTag.ForOf
            ? kind.left
            : unreachable();
    isWrapper = head === id;
  } else {
    isWrapper = false;
  }
  return isWrapper ? parent : null;
}

/** A statement. */
export class Stmt implements Value {
  constructor(
    readonly file: File,
    readonly id: StmtId,
  ) {}

  index(): u32 {
    return this.id;
  }

  spannedSpan(): Span {
    return this.span();
  }

  packedNode(): Packed | null {
    return new Packed(Tag.Stmt, this.id);
  }

  row(): Row {
    "use inline";
    const row = (it: Stmt): Row => ({ kind: RowKind.Stmt, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: Stmt): File => it.file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  /** See `Expr.kind`. */
  kind(): StmtKind {
    "use noinline";
    const at = this.id;
    if (at < this.file.plainStmts.length) {
      const raw = this.file.plainStmts[at];
      return this.kindOf(raw, true);
    }
    return this.kindSlow();
  }

  kindSlow(): StmtKind {
    "use noinline";
    const raw = this.tryRaw();
    if (raw !== null) return this.kindOf(raw, false);
    return { kind: StmtKindTag.Empty };
  }

  /** See `Expr.kindOf`. */
  kindOf<PLAIN extends Exact<boolean>>(raw: SemaHirStmt, plain: PLAIN): StmtKind {
    "use inline";
    const file = this.file;
    const kind = raw.kind;
    switch (kind.kind) {
      case HirStmtKindTag.Empty:
        return { kind: StmtKindTag.Empty };
      case HirStmtKindTag.Debugger:
        return { kind: StmtKindTag.Debugger };
      case HirStmtKindTag.Expr: {
        const expr = kind.value;
        return { kind: StmtKindTag.Expr, value: plain ? new Expr(file, expr) : Expr.new(file, expr) };
      }
      case HirStmtKindTag.Directive: {
        const expr = kind.expr;
        return { kind: StmtKindTag.Expr, value: plain ? new Expr(file, expr) : Expr.new(file, expr) };
      }
      case HirStmtKindTag.Var: {
        const decls = kind.value;
        return { kind: StmtKindTag.Var, value: List.run<VarDecl, VarDeclId>(file, decls) };
      }
      case HirStmtKindTag.Fn:
        return { kind: StmtKindTag.Fn, value: Func.new(file, kind.value) };
      case HirStmtKindTag.Class:
        return { kind: StmtKindTag.Class, value: Class.new(file, kind.value) };
      case HirStmtKindTag.Interface:
        return { kind: StmtKindTag.Interface, value: Interface.new(file, kind.value) };
      case HirStmtKindTag.TypeAlias:
        return { kind: StmtKindTag.TypeAlias, value: Alias.new(file, kind.value) };
      case HirStmtKindTag.Enum:
        return { kind: StmtKindTag.Enum, value: Enum.new(file, kind.value) };
      case HirStmtKindTag.Module:
        return { kind: StmtKindTag.Module, value: Module.new(file, kind.value) };
      case HirStmtKindTag.Return: {
        const id = kind.value;
        const expr = id < file.hir.exprs.length ? (plain ? new Expr(file, id) : Expr.new(file, id)) : null;
        return { kind: StmtKindTag.Return, value: expr };
      }
      case HirStmtKindTag.If: {
        const { test, yes, no } = kind;
        return {
          kind: StmtKindTag.If,
          test: plain ? new Expr(file, test) : Expr.new(file, test),
          yes: Stmt.new(file, yes),
          no: Stmt.some(file, no),
        };
      }
      case HirStmtKindTag.For:
      case HirStmtKindTag.Try:
        return this.kindOfFourParts(raw);
      case HirStmtKindTag.ForIn: {
        const { left, expr, body } = kind;
        return {
          kind: StmtKindTag.ForIn,
          left: Stmt.new(file, left),
          expr: plain ? new Expr(file, expr) : Expr.new(file, expr),
          body: Stmt.new(file, body),
        };
      }
      case HirStmtKindTag.ForOf: {
        const { left, expr, body, isAwait } = kind;
        return {
          kind: StmtKindTag.ForOf,
          left: Stmt.new(file, left),
          expr: plain ? new Expr(file, expr) : Expr.new(file, expr),
          body: Stmt.new(file, body),
          isAwait,
        };
      }
      case HirStmtKindTag.While: {
        const { test, body } = kind;
        return { kind: StmtKindTag.While, test: plain ? new Expr(file, test) : Expr.new(file, test), body: Stmt.new(file, body) };
      }
      case HirStmtKindTag.DoWhile: {
        const { body, test } = kind;
        return { kind: StmtKindTag.DoWhile, body: Stmt.new(file, body), test: plain ? new Expr(file, test) : Expr.new(file, test) };
      }
      case HirStmtKindTag.Block:
        return { kind: StmtKindTag.Block, value: List.ids<Stmt, StmtId>(file, kind.value) };
      case HirStmtKindTag.With: {
        const { object, body } = kind;
        return { kind: StmtKindTag.With, object: plain ? new Expr(file, object) : Expr.new(file, object), body: Stmt.new(file, body) };
      }
      case HirStmtKindTag.Switch: {
        const { expr, cases } = kind;
        return {
          kind: StmtKindTag.Switch,
          expr: plain ? new Expr(file, expr) : Expr.new(file, expr),
          cases: List.run<Case, CaseId>(file, cases),
        };
      }
      case HirStmtKindTag.Throw: {
        const id = kind.value;
        return { kind: StmtKindTag.Throw, value: plain ? new Expr(file, id) : Expr.new(file, id) };
      }
      case HirStmtKindTag.Break: {
        const label = kind.value;
        return { kind: StmtKindTag.Break, value: nameIfSome(file, label) };
      }
      case HirStmtKindTag.Continue: {
        const label = kind.value;
        return { kind: StmtKindTag.Continue, value: nameIfSome(file, label) };
      }
      case HirStmtKindTag.Labeled: {
        const { label, body } = kind;
        return { kind: StmtKindTag.Labeled, label: astName(file, label), body: Stmt.new(file, body) };
      }
      case HirStmtKindTag.Import:
        return { kind: StmtKindTag.Import, value: Import.new(file, kind.value) };
      case HirStmtKindTag.ImportEquals:
        return { kind: StmtKindTag.ImportEquals, value: ImportEquals.new(file, kind.value) };
      case HirStmtKindTag.ExportNamed:
        return { kind: StmtKindTag.ExportNamed, value: Export.new(file, kind.value) };
      case HirStmtKindTag.ExportStar: {
        const { spec, alias, typeOnly, aliasPos } = kind;
        return { kind: StmtKindTag.ExportStar, spec: nameIfSome(file, spec), alias: identIfSome(file, alias, aliasPos), typeOnly };
      }
      case HirStmtKindTag.ExportDefault: {
        const id = kind.value;
        return { kind: StmtKindTag.ExportDefault, value: plain ? new Expr(file, id) : Expr.new(file, id) };
      }
      case HirStmtKindTag.ExportAssign: {
        const id = kind.value;
        return { kind: StmtKindTag.ExportAssign, value: plain ? new Expr(file, id) : Expr.new(file, id) };
      }
      case HirStmtKindTag.ExportAsNamespace: {
        const name = kind.value;
        return { kind: StmtKindTag.ExportAsNamespace, value: astName(file, name) };
      }
    }
  }

  /**
   * True if execution can reach the statement. It's what ESLint's rules get from
   * `isAnySegmentReachable(currentSegments)` when they enter it. For a function declaration,
   * that's in the enclosing code path.
   *
   * The first call scans all the file's statements, at a few instructions each. It doesn't run
   * the analysis.
   */
  isReachable(): boolean {
    return reach(this.file).isReachable(this);
  }

  /**
   * True if execution can definitely reach the end of the statement, and so whatever follows it.
   * False means unknown, not unreachable.
   *
   * See `Stmt.isReachable` for the cost.
   */
  isKnownToComplete(): boolean {
    return reach(this.file).isKnownToComplete(this);
  }

  /**
   * True if a loop can start another iteration, meaning the end of its body or a `continue`
   * targeting it is reachable. ESLint's `no-unreachable-loop` gets this from
   * `onCodePathSegmentLoop`.
   *
   * See `Stmt.isReachable` for the cost.
   */
  isRepeatingLoop(): boolean {
    return reach(this.file).isRepeating(this);
  }

  /** Split out of `kindOf`, which doesn't have to save any registers without these two. */
  kindOfFourParts(raw: SemaHirStmt): StmtKind {
    "use noinline";
    const file = this.file;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.For) {
      const { init, test, update, body } = kind;
      return {
        kind: StmtKindTag.For,
        init: Stmt.some(file, init),
        test: Expr.some(file, test),
        update: Expr.some(file, update),
        body: Stmt.new(file, body),
      };
    }
    if (kind.kind === HirStmtKindTag.Try) {
      const { block, param, handler, finalizer } = kind;
      return {
        kind: StmtKindTag.Try,
        block: Stmt.new(file, block),
        param: VarDecl.some(file, param),
        handler: Stmt.some(file, handler),
        finalizer: Stmt.some(file, finalizer),
      };
    }
    return { kind: StmtKindTag.Empty };
  }

  tag(): StmtTag {
    "use inline";
    const raw = this.tryRaw();
    return raw !== null ? stmtTagOf(raw.kind) : StmtTag.Empty;
  }

  /**
   * From its first token, which can be a decorator or a modifier such as `export`, to the end
   * of its last, which can be a `;`.
   */
  span(): Span {
    // The HIR starts the block after `finally` at the keyword.
    const raw = this.tryRaw();
    if (raw !== null && raw.kind.kind === HirStmtKindTag.Block) {
      const at = raw.start;
      if (at < this.file.hir.text.length && this.file.hir.text[at] === ch("f"))
        return Span.new(skipTrivia(this.file.hir.text, raw.loc.pos), raw.loc.end);
    }
    if (raw !== null) return Span.new(raw.start, raw.loc.end);
    return Span.default();
  }

  /** `export`, `default`, `declare`, `async`, `abstract`, `const`, and decorators, in source order. */
  modifiers(): List<Modifier> {
    "use inline";
    if (this.tryRaw() !== null) return List.run<Modifier, ModifierId>(this.file, this.file.hir.stmtModifiers(this.id));
    return List.empty(this.file);
  }

  /** The modifiers as flags. */
  flags(): Flags {
    let flags: Flags = 0;
    for (const modifier of this.modifiers().each(Modifier)) flags = (flags | modifier.flag()) >>> 0;
    return flags;
  }

  /** True if it has the `export` modifier. */
  isExported(): boolean {
    "use inline";
    return (this.flags() & FLAGS_EXPORT) !== 0;
  }

  /**
   * The declaration without `export` or `export default`. That's the range of ESLint's declaration node, which it
   * wraps in an `ExportNamedDeclaration` or `ExportDefaultDeclaration`.
   */
  spanWithoutExport(): Span {
    const whole = this.span();
    let start: u32 = whole.start;
    for (const modifier of this.modifiers().each(Modifier)) {
      if ((modifier.flag() & (FLAGS_EXPORT | FLAGS_DEFAULT)) !== 0) start = skipTrivia(this.file.hir.text, modifier.span().end);
    }
    return Span.new(start, whole.end);
  }

  /**
   * The range of ESLint's `ExportNamedDeclaration` or `ExportDefaultDeclaration` around a declaration, which starts
   * at the `export`. It differs from `Stmt.span` when decorators come first: `@d export class C {}`.
   */
  exportSpan(): Span | null {
    const export_ = this.modifiers().find(Modifier, modifier => modifier.flag() === FLAGS_EXPORT);
    if (export_ === null) return null;
    return Span.new(export_.span().start, this.span().end);
  }

  /** `export default` before a function, a class or an interface. */
  isDefaultExport(): boolean {
    "use inline";
    const other = FLAGS_EXPORT | FLAGS_DEFAULT;
    return (this.flags() & other) >>> 0 === other;
  }

  /** The `;` that ends it, if it has one. */
  semicolon(): Span | null {
    const end = this.span().end;
    const tag = this.tag();
    let isTerminated: boolean;
    switch (tag) {
      case StmtTag.Empty:
      case StmtTag.Debugger:
      case StmtTag.Expr:
      case StmtTag.Var:
      case StmtTag.Return:
      case StmtTag.DoWhile:
      case StmtTag.Throw:
      case StmtTag.Break:
      case StmtTag.Continue:
      case StmtTag.TypeAlias:
      case StmtTag.Import:
      case StmtTag.ImportEquals:
      case StmtTag.ExportNamed:
      case StmtTag.ExportStar:
      case StmtTag.ExportDefault:
      case StmtTag.ExportAssign:
      case StmtTag.ExportAsNamespace:
        // An overload or an ambient function, `declare module "m";`
        isTerminated = true;
        break;
      case StmtTag.Fn:
      case StmtTag.Module:
        isTerminated = true;
        break;
      default:
        isTerminated = false;
    }
    return isTerminated && holdsFor((end - 1) >>> 0, at => at < this.file.hir.text.length && this.file.hir.text[at] === ch(";"))
      ? Span.new((end - 1) >>> 0, end)
      : null;
  }

  /**
   * For a `Try` with a `catch`: from the `catch` to the end of its block, which is the range of ESLint's
   * `CatchClause`.
   */
  catchClauseSpan(): Span | null {
    const kind = this.kind();
    if (kind.kind !== StmtKindTag.Try) return null;
    const block = kind.block;
    const handler = kind.handler;
    const trivia = skipTrivia(this.file.hir.text, block.span().end);
    if (handler === null) return null;
    return Span.new(trivia, handler.span().end);
  }

  /**
   * The module specifier with its quotes: in an `Import`, after the `from` of an `ExportNamed` or `ExportStar`, or
   * in the `require(..)` of an `ImportEquals`.
   */
  moduleSpecifierSpan(): Span | null {
    const text = this.file.hir.text;
    // The position after `token` and any trivia, if `token` is at `at`.
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    let start: u32;
    switch (kind.kind) {
      case HirStmtKindTag.Import: {
        const import_ = kind.value;
        if (import_ >= this.file.hir.imports.length) return null;
        const import2 = this.file.hir.imports[import_];
        const at = import2.clauseStart;
        if (
          (at <= text.length && startsWithText(cut(text, at), '"')) ||
          (import2.clauseStart <= text.length && startsWithText(cut(text, import2.clauseStart), "'"))
        ) {
          start = import2.clauseStart;
        } else {
          const at = skipTrivia(text, import2.clauseEnd);
          const x = at <= text.length && startsWithText(cut(text, at), "from") ? skipTrivia(text, (at + (4 >>> 0)) >>> 0) : null;
          if (x === null) return null;
          start = x;
        }
        break;
      }
      case HirStmtKindTag.ExportStar: {
        const { alias, starPos, aliasPos } = kind;
        const before = atomIsSome(alias) ? ident(this.file, alias, aliasPos).span().end : (starPos + 1) >>> 0;
        const at = skipTrivia(text, before);
        const x = at <= text.length && startsWithText(cut(text, at), "from") ? skipTrivia(text, (at + (4 >>> 0)) >>> 0) : null;
        if (x === null) return null;
        start = x;
        break;
      }
      case HirStmtKindTag.ExportNamed: {
        const export_ = kind.value;
        const export2 = Export.new(this.file, export_);
        const last = export2.items().last(ExportSpec);
        let close: u32;
        if (last !== null) {
          const after = skipTrivia(text, last.span().end);
          const x = after <= text.length && startsWithText(cut(text, after), ",") ? skipTrivia(text, (after + (1 >>> 0)) >>> 0) : null;
          close = x ?? after;
        } else {
          // Flow's `declare export {}`
          const start = this.span().start;
          const x =
            start <= text.length && startsWithText(cut(text, start), "declare") ? skipTrivia(text, (start + (7 >>> 0)) >>> 0) : null;
          const at = x ?? start;
          const after = at <= text.length && startsWithText(cut(text, at), "export") ? skipTrivia(text, (at + (6 >>> 0)) >>> 0) : null;
          if (after === null) return null;
          const x2: u32 | null =
            after <= text.length && startsWithText(cut(text, after), "type") ? skipTrivia(text, (after + (4 >>> 0)) >>> 0) : null;
          const at2 = x2 ?? after;
          const x3: u32 | null =
            at2 <= text.length && startsWithText(cut(text, at2), "{") ? skipTrivia(text, (at2 + (1 >>> 0)) >>> 0) : null;
          if (x3 === null) return null;
          close = x3;
        }
        const at: u32 | null =
          close <= text.length && startsWithText(cut(text, close), "}") ? skipTrivia(text, (close + (1 >>> 0)) >>> 0) : null;
        if (at === null) return null;
        const x: u32 | null = at <= text.length && startsWithText(cut(text, at), "from") ? skipTrivia(text, (at + (4 >>> 0)) >>> 0) : null;
        if (x === null) return null;
        start = x;
        break;
      }
      case HirStmtKindTag.ImportEquals: {
        const import_ = kind.value;
        const name = ImportEquals.new(this.file, import_).getName();
        const equals = skipTrivia(text, name.span().end);
        const at: u32 | null =
          equals <= text.length && startsWithText(cut(text, equals), "=") ? skipTrivia(text, (equals + (1 >>> 0)) >>> 0) : null;
        if (at === null) return null;
        const at2: u32 | null =
          at <= text.length && startsWithText(cut(text, at), "require") ? skipTrivia(text, (at + (7 >>> 0)) >>> 0) : null;
        if (at2 === null) return null;
        const x: u32 | null = at2 <= text.length && startsWithText(cut(text, at2), "(") ? skipTrivia(text, (at2 + (1 >>> 0)) >>> 0) : null;
        if (x === null) return null;
        start = x;
        break;
      }
      default:
        return null;
    }
    if (start > text.length) return null;
    const rest = cut(text, start);
    if (rest.length === 0) return null;
    cut(rest, 1);
    const it = rest[0];
    const bytes: [u8, Bytes] | null = it === 34 || it === 39 ? [rest[0], cut(rest, 1)] : null;
    if (bytes === null) return null;
    const [quote, inside] = bytes;
    // Nearly every specifier is a path without escapes, on one line.
    const at = indexOfAny(inside, fourBytes(quote, ch("\\"), 10, 13));
    const len = at !== null && inside[at] === quote ? at + 2 : tokenLen(rest);
    return Span.new(start, (start + (len >>> 0)) >>> 0);
  }

  /** `with { type: "json" }` of an `Import`, an `ExportNamed` or an `ExportStar`. */
  importAttributes(): ImportAttributes | null {
    if (this.file.hir.importAttributes.length === 0) return null;
    const tag = this.tag();
    if (!(tag === StmtTag.Import || tag === StmtTag.ExportNamed || tag === StmtTag.ExportStar)) return null;
    return ImportAttributes.within(this.file, this.span());
  }

  parent(): Node {
    const file = this.file;
    const parent = file.bound.parentOfStmt(this.id);
    if (parent.kind === ParentKind.FnBody) return { kind: NodeKind.Func, value: Func.new(file, parent.value) };
    if (parent.kind === ParentKind.Stmt) {
      const parent2 = parent.value;
      const stmt = parent2 < file.hir.stmts.length ? file.hir.stmts[parent2] : null;
      if (stmt !== null && stmt.kind.kind === HirStmtKindTag.Block) return { kind: NodeKind.Stmt, value: Stmt.new(file, parent2) };
    }
    return this.parentInGeneral(parent);
  }

  /** The offset of the `*` of an `ExportStar`. */
  exportStarOffset(): u32 | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.ExportStar) return kind.starPos;
    return null;
  }

  /** The `N` of the `ExportAsNamespace` `export as namespace N`, with its position. */
  namespaceExportName(): Ident | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind !== HirStmtKindTag.ExportAsNamespace) return null;
    const name = kind.value;
    const text = this.file.hir.text;
    let at: u32 = this.span().start;
    for (const keyword of ["export", "as", "namespace"] as const) at = skipTrivia(text, (at + (keyword.length >>> 0)) >>> 0);
    return ident(this.file, name, at);
  }

  parentInGeneral(parent: Parent): Node {
    const file = this.file;
    if (parent.kind === ParentKind.File) return { kind: NodeKind.File, value: file };
    if (parent.kind === ParentKind.Stmt) {
      const parent2 = parent.value;
      if (!(
        parent2 >= file.hir.stmts.length ||
        (parent2 < file.hir.stmts.length &&
          (file.hir.stmts[parent2].kind.kind === HirStmtKindTag.Expr || file.hir.stmts[parent2].kind.kind === HirStmtKindTag.Switch))
      )) {
        return { kind: NodeKind.Stmt, value: Stmt.new(file, parent2) };
      }
    }
    return this.parentInRareCases(parent);
  }

  /** True if it wraps the expression in a `for` head. */
  isWrapper(): boolean {
    return wrappedIn(this.file, this.id) !== null;
  }

  parentInRareCases(parent: Parent): Node {
    "use noinline";
    const node = nodeFromBinderParent(this.file, parent);
    if (node.kind === NodeKind.Stmt) {
      const parent = node.value;
      if (parent.tag() === StmtTag.Switch) {
        // The binder records the `switch` as the parent of a statement in a clause.
        const parentSwitch = parent.asSwitch();
        if (parentSwitch !== null) {
          const cases = parentSwitch[1];
          const around = cases.around(this.span().start, Case);
          return around !== null ? { kind: NodeKind.Case, value: around } : { kind: NodeKind.Stmt, value: parent };
        }
        return { kind: NodeKind.Stmt, value: parent };
      }
    }
    return node;
  }

  /** The `for` statement it's a wrapper in. */
  wrappedIn(): Stmt | null {
    "use inline";
    const wrapped = wrappedIn(this.file, this.id);
    return wrapped !== null ? Stmt.new(this.file, wrapped) : null;
  }

  /** The label of a `Labeled`, a `Break` or a `Continue`, with its position. */
  label(): Ident | null {
    const file = this.file;
    const start = this.span().start;
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    switch (kind.kind) {
      case HirStmtKindTag.Labeled:
        return ident(file, kind.label, start);
      case HirStmtKindTag.Break: {
        const label = kind.value;
        if (atomIsSome(label)) return ident(file, label, skipTrivia(file.hir.text, (start + ("break".length >>> 0)) >>> 0));
        break;
      }
      case HirStmtKindTag.Continue: {
        const label = kind.value;
        if (atomIsSome(label)) return ident(file, label, skipTrivia(file.hir.text, (start + ("continue".length >>> 0)) >>> 0));
        break;
      }
    }
    return null;
  }

  /** The statements, if it's a block. */
  asBlock(): List<Stmt> | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.Block) {
      const list = kind.value;
      return List.ids<Stmt, StmtId>(this.file, list);
    }
    return null;
  }

  isWith(): boolean {
    "use inline";
    return hasWithStatements(this.file) && this.kind().kind === StmtKindTag.With;
  }

  /** The expression of an `Expr`. */
  asExpr(): Expr | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.Expr || kind.kind === HirStmtKindTag.Directive) {
      const e = kind.kind === HirStmtKindTag.Expr ? kind.value : kind.kind === HirStmtKindTag.Directive ? kind.expr : unreachable();
      return Expr.new(this.file, e);
    }
    return null;
  }

  /** The declarations of a `Var`. */
  asVar(): List<VarDecl> | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.Var) {
      const decls = kind.value;
      return List.run<VarDecl, VarDeclId>(this.file, decls);
    }
    return null;
  }

  asFn(): Func | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.Fn) {
      const func = kind.value;
      return Func.new(this.file, func);
    }
    return null;
  }

  asClass(): Class | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.Class) {
      const class_ = kind.value;
      return Class.new(this.file, class_);
    }
    return null;
  }

  asInterface(): Interface | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.Interface) {
      const interface_ = kind.value;
      return Interface.new(this.file, interface_);
    }
    return null;
  }

  asModule(): Module | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.Module) {
      const module = kind.value;
      return Module.new(this.file, module);
    }
    return null;
  }

  asImport(): Import | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.Import) {
      const import_ = kind.value;
      return Import.new(this.file, import_);
    }
    return null;
  }

  asExportNamed(): Export | null {
    "use inline";
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.ExportNamed) {
      const export_ = kind.value;
      return Export.new(this.file, export_);
    }
    return null;
  }

  /** The value of a `Return`. `Some(None)` for a bare `return`. */
  asReturn(): Expr | null | undefined {
    const raw = this.tryRaw();
    if (raw === null) return undefined;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.Return) {
      const value = kind.value;
      return Expr.some(this.file, value);
    }
    return undefined;
  }

  /** The `test`, `yes` and `no` of an `If`. */
  asIf(): [Expr, Stmt, Stmt | null] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.If) {
      const { test, yes, no } = kind;
      return [Expr.new(this.file, test), Stmt.new(this.file, yes), Stmt.some(this.file, no)];
    }
    return null;
  }

  /** The `expr` and `cases` of a `Switch`. */
  asSwitch(): [Expr, List<Case>] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.Switch) {
      const { expr, cases } = kind;
      return [Expr.new(this.file, expr), List.run<Case, CaseId>(this.file, cases)];
    }
    return null;
  }

  /** The `label` and `body` of a `Labeled`. */
  asLabeled(): [Name, Stmt] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.Labeled) {
      const { label, body } = kind;
      return [astName(this.file, label), Stmt.new(this.file, body)];
    }
    return null;
  }

  /** The `left`, `expr`, `body` and `isAwait` of a `ForOf`. */
  asForOf(): [Stmt, Expr, Stmt, boolean] | null {
    const raw = this.tryRaw();
    if (raw === null) return null;
    const kind = raw.kind;
    if (kind.kind === HirStmtKindTag.ForOf) {
      const { left, expr, body, isAwait } = kind;
      return [Stmt.new(this.file, left), Expr.new(this.file, expr), Stmt.new(this.file, body), isAwait];
    }
    return null;
  }

  /** The `init`, `test`, `update` and `body` of a `For`. */
  asFor(): [Stmt | null, Expr | null, Expr | null, Stmt] | null {
    if (this.tag() === StmtTag.For) {
      const kind = this.kind();
      if (kind.kind === StmtKindTag.For) {
        const init = kind.init;
        const test = kind.test;
        const update = kind.update;
        return [init, test, update, kind.body];
      }
      return null;
    }
    return null;
  }

  /** The `block`, `param`, `handler` and `finalizer` of a `Try`. */
  asTry(): [Stmt, VarDecl | null, Stmt | null, Stmt | null] | null {
    if (this.tag() === StmtTag.Try) {
      const kind = this.kind();
      if (kind.kind === StmtKindTag.Try) {
        const block = kind.block;
        const param = kind.param;
        const handler = kind.handler;
        const finalizer = kind.finalizer;
        return [block, param, handler, finalizer];
      }
      return null;
    }
    return null;
  }

  /** The `object` and `body` of a `With`. */
  asWith(): [Expr, Stmt] | null {
    "use inline";
    if (hasWithStatements(this.file)) {
      const kind = this.kind();
      if (kind.kind === StmtKindTag.With) return [kind.object, kind.body];
      return null;
    }
    return null;
  }

  /** `for`, `for`-`in`, `for`-`of`, `while`, `do`-`while` */
  isLoop(): boolean {
    "use inline";
    switch (this.tag()) {
      case StmtTag.For:
      case StmtTag.ForIn:
      case StmtTag.ForOf:
      case StmtTag.While:
      case StmtTag.DoWhile:
        return true;
      default:
        return false;
    }
  }

  /**
   * `"use strict"` and the like. Returns the text between the quotes if this is an expression statement made of an
   * unparenthesized string literal, among the first statements of a function, a namespace or the file.
   */
  directive(): Bytes | null {
    const expr = this.asExpr();
    if (expr === null) return null;
    if (expr.asString() === null || expr.isParenthesized()) return null;
    const parent = this.parent();
    let siblings: List<Stmt>;
    switch (parent.kind) {
      case NodeKind.File: {
        const file = parent.value;
        siblings = body(file);
        break;
      }
      case NodeKind.Func: {
        const func = parent.value;
        if (func.kind() !== FnKind.StaticBlock) {
          const bodyStatements = func.bodyStatements();
          if (bodyStatements === null) return null;
          siblings = bodyStatements;
          break;
        }
        return null;
      }
      case NodeKind.Stmt: {
        const parent2 = parent.value;
        const module = parent2.asModule();
        if (module === null) return null;
        siblings = module.innermost().body();
        break;
      }
      default:
        return null;
    }
    // Caches where the statement list starts and where its leading strings end. If there are many leading strings,
    // the next call is likely for the same list.
    const stmt = siblings.first(Stmt);
    if (stmt === null) return null;
    const start = stmt.span().start;
    const directives = this.file.lazy.directives;
    let end: u32;
    done: {
      if (directives !== null) {
        const [known, directivesEnd] = directives;
        if (known === start) {
          end = directivesEnd;
          break done;
        }
      }
      let sum: Stmt | null = null;
      for (const it of siblings.each(Stmt)) {
        const expr = it.asExpr();
        if (!(expr !== null && expr.asString() !== null && !expr.isParenthesized())) break;
        sum = it;
      }
      const end2 = sum !== null ? sum.span().end : start;
      this.file.lazy.directives = [start, end2];
      end = end2;
    }
    return this.span().start < end ? slice(this.file, expr.span().shrink(1, 1)) : null;
  }

  static new(file: File, id: StmtId): Stmt {
    return new Stmt(file, id);
  }

  /** The node's source text. */
  text(): Bytes {
    "use inline";
    return slice(this.file, this.span());
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: Stmt): boolean {
    return this.id === other.id;
  }

  static fromRaw(file: File, id: u32): Stmt {
    return Stmt.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.stmts.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: StmtId): Stmt | null {
    "use inline";
    return id < file.hir.stmts.length ? Stmt.new(file, id) : null;
  }

  tryRaw(): SemaHirStmt | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.stmts.length ? this.file.hir.stmts[at] : null;
  }
}

/** `case test: body`, `default: body` */
export class Case implements Value {
  constructor(
    readonly file: File,
    readonly id: CaseId,
  ) {}

  spannedSpan(): Span {
    return this.span();
  }

  packedNode(): Packed | null {
    return new Packed(Tag.Case, this.id);
  }

  row(): Row {
    "use inline";
    const row = (it: Case): Row => ({ kind: RowKind.Case, value: it.id });
    return row(this);
  }

  /**
   * True if it's a node in the tree, as opposed to an element of a HIR vector that isn't reachable from the
   * file or that's synthesized from a JSDoc comment.
   */
  isInTree(): boolean {
    const { id: i, file } = this;
    return i < file.bound.caseStmt.length && stmtIdIsSome(file.bound.caseStmt[i]) && !this.isSynthetic();
  }

  /**
   * True if execution can reach the end of the case and fall through to the next one. It's what
   * ESLint's rules get from `isAnySegmentReachable(currentSegments)` when they leave it.
   *
   * See `Stmt.isReachable` for the cost.
   */
  isEndReachable(): boolean {
    return reach(this.file).isCaseEndReachable(this);
  }

  static new(file: File, id: CaseId): Case {
    return new Case(file, id);
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: Case): boolean {
    return this.id === other.id;
  }

  static fromRaw(file: File, id: u32): Case {
    return Case.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.cases.length;
  }

  raw(): SemaHirCase {
    return this.file.hir.cases[this.id];
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  /** `null` for `default`. */
  test(): Expr | null {
    return Expr.some(this.file, this.raw().test);
  }

  isDefault(): boolean {
    return exprIdIsNone(this.raw().test);
  }

  body(): List<Stmt> {
    "use inline";
    return List.ids<Stmt, StmtId>(this.file, this.raw().body);
  }

  static some(file: File, id: CaseId): Case | null {
    "use inline";
    return id < file.hir.cases.length ? Case.new(file, id) : null;
  }

  span(): Span {
    "use inline";
    return Span.new(this.raw().pos, this.raw().end);
  }

  /** The `Switch` statement. */
  parent(): Node {
    "use inline";
    return nodeParent({ kind: NodeKind.Case, value: this });
  }
}

/** `pat: ty = init` in a `var`, `let`, `const` or `using` statement. Also the `e` of `catch (e)`. */
export class VarDecl implements Value {
  constructor(
    readonly file: File,
    readonly id: VarDeclId,
  ) {}

  index(): u32 {
    return this.id;
  }

  spannedSpan(): Span {
    return this.span();
  }

  packedNode(): Packed | null {
    "use inline";
    return new Packed(Tag.VarDecl, this.id);
  }

  row(): Row {
    "use inline";
    const row = (it: VarDecl): Row => ({ kind: RowKind.VarDecl, value: it.id });
    return row(this);
  }

  /**
   * True if it's a node in the tree, as opposed to an element of a HIR vector that isn't reachable from the
   * file or that's synthesized from a JSDoc comment.
   */
  isInTree(): boolean {
    const { id: i, file } = this;
    return i < file.bound.varStmt.length && stmtIdIsSome(file.bound.varStmt[i]) && !this.isSynthetic();
  }

  raw(): HirVarDecl {
    return this.file.hir.varDecls[this.id];
  }

  pat(): Pat {
    return Pat.new(this.file, this.raw().pat);
  }

  ty(): TypeNode | null {
    return TypeNode.inSource(this.file, this.raw().ty);
  }

  static new(file: File, id: VarDeclId): VarDecl {
    return new VarDecl(file, id);
  }

  init(): Expr | null {
    return Expr.some(this.file, this.raw().init);
  }

  varKind(): VarKind {
    return this.raw().kind;
  }

  /** `Flags.DEFINITE` for `x!: T`, plus the statement's flags. */
  flags(): Flags {
    return this.raw().flags;
  }

  /** The node's source text. */
  text(): Bytes {
    return slice(this.file, this.span());
  }

  /** From the pattern to the end of the initializer. */
  span(): Span {
    "use inline";
    return Span.new(this.pat().span().start, this.raw().loc.end);
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  /** `x!: T` */
  isDefinite(): boolean {
    "use inline";
    return (this.flags() & FLAGS_DEFINITE) !== 0;
  }

  eq(other: VarDecl): boolean {
    return this.id === other.id;
  }

  /**
   * The pattern and its type annotation. That's the range of ESLint's `id`, because typescript-eslint includes the
   * annotation in the `Identifier` or pattern.
   */
  bindingSpan(): Span {
    const pat = this.pat().span();
    const ty = this.ty();
    if (ty !== null) return Span.new(pat.start, ty.outerSpan().end);
    return pat;
  }

  /** The `Var` statement, or the `Try` statement of a `catch` parameter. */
  parent(): Node {
    "use inline";
    const at = this.id;
    if (at < this.file.bound.varStmt.length) {
      const statement = this.file.bound.varStmt[at];
      if (stmtIdIsSome(statement)) return { kind: NodeKind.Stmt, value: Stmt.new(this.file, statement) };
    }
    return { kind: NodeKind.File, value: this.file };
  }

  static fromRaw(file: File, id: u32): VarDecl {
    return VarDecl.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.varDecls.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: VarDeclId): VarDecl | null {
    "use inline";
    return id < file.hir.varDecls.length ? VarDecl.new(file, id) : null;
  }
}
