"use on demand";
"use among threads";
import { type Bytes, endsWithText, isAsciiDigit, startsWithText } from "../../rust/bytes.ts";
import { holdsFor } from "../../rust/core.ts";
import { Scrap } from "../../rust/scraps.ts";
import { pinned } from "../../rust/vec.ts";
import { EnumMember, ExportSpec, ImportSpec, type KeyKind, KeyKindTag, Member, Prop } from "./ast/decl.ts";
import { Expr } from "./ast/expr.ts";
import { slice } from "./ast/index.ts";
import type { Ident } from "./ast/name.ts";
import { nodeFile } from "./ast/node.ts";
import { PatProp, PatTag } from "./ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag } from "./ast/stmt.ts";
import { type ImportAttributes, TypeNode, TypeTag } from "./ast/ty.ts";
import { type Node, NodeKind } from "./ast/walk.ts";
import type { File } from "./runner.ts";
import { Span } from "./span.ts";
import { skipTrivia } from "./tokens/index.ts";
import { ExprTag, FLAGS_COMPUTED_NAME, FLAGS_LITERAL_NAME, FLAGS_STRING_NAME, NameKind } from "../sema/hir.ts";

let keptRawLiteral: PerThread<Pinned<Scrap<RawLiteral>> | null> = null;
const scrapOfRawLiteral = (): Pinned<Scrap<RawLiteral>> => (keptRawLiteral ??= pinned(new Scrap<RawLiteral>()));

/**
 * A quoted string or a number. ESLint calls `Literal` listeners with these.
 *
 * Only some of them are expressions in our tree. The others are part of the node that owns them.
 */
export class Literal implements Value {
  constructor(
    readonly span: Span,
    readonly owner: Node,
  ) {}

  spannedSpan(): Span {
    return this.span;
  }

  /** ESTree's `raw`. */
  text(): Bytes {
    "use inline";
    return slice(nodeFile(this.owner), this.span);
  }

  /** `1n` */
  isBigint(): boolean {
    "use inline";
    return endsWithText(this.text(), "n");
  }
}

/** A `Literal` without the reference to the file. */
export class RawLiteral implements Value {
  constructor(
    readonly span: Span,
    readonly owner: u32,
    readonly sort: Sort,
  ) {}

  static of(literal: Literal): RawLiteral | null {
    const literalOwner = literal.owner;
    let sort: Sort;
    let owner: u32;
    switch (literalOwner.kind) {
      case NodeKind.Expr: {
        const it = literalOwner.value;
        sort = Sort.Expr;
        owner = it.id;
        break;
      }
      case NodeKind.Stmt: {
        const it = literalOwner.value;
        sort = Sort.Stmt;
        owner = it.id;
        break;
      }
      case NodeKind.Type: {
        const it = literalOwner.value;
        sort = Sort.Type;
        owner = it.id;
        break;
      }
      case NodeKind.Prop: {
        const it = literalOwner.value;
        sort = Sort.Prop;
        owner = it.id;
        break;
      }
      case NodeKind.Member: {
        const it = literalOwner.value;
        sort = Sort.Member;
        owner = it.id;
        break;
      }
      case NodeKind.EnumMember: {
        const it = literalOwner.value;
        sort = Sort.EnumMember;
        owner = it.id;
        break;
      }
      case NodeKind.PatProp: {
        const it = literalOwner.value;
        sort = Sort.PatProp;
        owner = it.id;
        break;
      }
      case NodeKind.ImportSpec: {
        const it = literalOwner.value;
        sort = Sort.ImportSpec;
        owner = it.id;
        break;
      }
      case NodeKind.ExportSpec: {
        const it = literalOwner.value;
        sort = Sort.ExportSpec;
        owner = it.id;
        break;
      }
      default:
        return null;
    }
    return new RawLiteral(literal.span, owner, sort);
  }

  literal(file: File): Literal {
    const sort = this.sort;
    let owner: Node;
    switch (sort) {
      case Sort.Expr:
        owner = { kind: NodeKind.Expr, value: Expr.fromRaw(file, this.owner) };
        break;
      case Sort.Stmt:
        owner = { kind: NodeKind.Stmt, value: Stmt.fromRaw(file, this.owner) };
        break;
      case Sort.Type:
        owner = { kind: NodeKind.Type, value: TypeNode.fromRaw(file, this.owner) };
        break;
      case Sort.Prop:
        owner = { kind: NodeKind.Prop, value: Prop.fromRaw(file, this.owner) };
        break;
      case Sort.Member:
        owner = { kind: NodeKind.Member, value: Member.fromRaw(file, this.owner) };
        break;
      case Sort.EnumMember:
        owner = { kind: NodeKind.EnumMember, value: EnumMember.fromRaw(file, this.owner) };
        break;
      case Sort.PatProp:
        owner = { kind: NodeKind.PatProp, value: PatProp.fromRaw(file, this.owner) };
        break;
      case Sort.ImportSpec:
        owner = { kind: NodeKind.ImportSpec, value: ImportSpec.fromRaw(file, this.owner) };
        break;
      default:
        owner = { kind: NodeKind.ExportSpec, value: ExportSpec.fromRaw(file, this.owner) };
        break;
    }
    return new Literal(this.span, owner);
  }
}

/** The HIR vector that a literal's owner is in. */
const enum Sort {
  Expr,
  Stmt,
  Type,
  Prop,
  Member,
  EnumMember,
  PatProp,
  ImportSpec,
  ExportSpec,
}

function isQuoteAt(self: File, pos: u32): boolean {
  "use inline";
  if (pos < self.hir.text.length && (self.hir.text[pos] === 34 || self.hir.text[pos] === 39)) return true;
  return false;
}

function isDigitAt(self: File, pos: u32): boolean {
  "use inline";
  return pos < self.hir.text.length && isAsciiDigit(self.hir.text[pos]);
}

/** True if a key of kind `keyKind` at `pos` can be a `KeyKind.String` or a `KeyKind.ComputedString`. */
function canBeStringKey(self: File, keyKind: NameKind, pos: u32): boolean {
  "use inline";
  switch (keyKind) {
    case NameKind.StringLiteral:
    case NameKind.ComputedString:
      return true;
    case NameKind.Identifier:
      return isQuoteAt(self, pos);
    default:
      return false;
  }
}

/**
 * The same for `KeyKind.Number` and `KeyKind.ComputedNumber`. The HIR has no kind for a `bigint` key, so this
 * also checks for a digit.
 */
function canBeNumberKey(self: File, keyKind: NameKind, pos: u32): boolean {
  "use inline";
  return keyKind === NameKind.NumericLiteral || keyKind === NameKind.ComputedNumber || isDigitAt(self, pos);
}

/** Computed once and shared by all rules. */
function stringLiterals(self: File): Lasting<RawLiteral[]> {
  "use noinline";
  if (self.lazy.byKind.stringLiterals === null) {
    const all = pinned(scrapOfRawLiteral().roomy(0, self.exprsOf(ExprTag.String).length * 2 + 64));
    findStringLiterals(self, literal => {
      const rawLiteral = RawLiteral.of(literal);
      if (rawLiteral !== null) all.push(rawLiteral);
    });
    self.lazy.byKind.stringLiterals = all;
  }
  return self.lazy.byKind.stringLiterals.all();
}

export function everyStringLiteral(self: File, visit: (a: Literal) => void): void {
  "use inline";
  for (const raw of stringLiterals(self)) visit(raw.literal(self));
}

/** The same for numbers. */
function numberLiterals(self: File): Lasting<RawLiteral[]> {
  "use noinline";
  if (self.lazy.byKind.numberLiterals === null) {
    const all = pinned(scrapOfRawLiteral().roomy(0, self.exprsOf(ExprTag.Number).length * 2 + 64));
    findNumberLiterals(self, literal => {
      const rawLiteral = RawLiteral.of(literal);
      if (rawLiteral !== null) all.push(rawLiteral);
    });
    self.lazy.byKind.numberLiterals = all;
  }
  return self.lazy.byKind.numberLiterals.all();
}

export function everyNumberLiteral(self: File, visit: (a: Literal) => void): void {
  "use inline";
  for (const raw of numberLiterals(self)) visit(raw.literal(self));
}

function findStringLiterals(self: File, visit: (a: Literal) => void): void {
  const hir = self.hir;
  // Visits a name that may be either an identifier or a string.
  const name = (span: Span, owner: Node): void => {
    if (isQuoteAt(self, span.start)) {
      visit(new Literal(span, owner));
      return;
    }
  };
  self.everyStmtOf([StmtTag.Import, StmtTag.ExportNamed, StmtTag.ExportStar, StmtTag.ImportEquals, StmtTag.Module], stmt => {
    const owner: Node = { kind: NodeKind.Stmt, value: stmt };
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.ExportStar && kind.alias !== null) {
      name(kind.alias.span(), owner);
    } else if (kind.kind === StmtKindTag.Module) {
      const module = kind.value;
      name(module.nameSpan(), owner);
    }
    const specifier = stmt.moduleSpecifierSpan();
    if (specifier !== null) name(specifier, owner);
    const attributes = stmt.importAttributes();
    const all: Lasting<ImportAttributes[]> = attributes !== null ? [attributes] : [];
    for (const part of all) {
      for (const entry of part.entries().each(Prop)) {
        // Only for assertions: true for the keys that `key` and `name` together would visit.
        const key = entry.key();
        if (key !== null) {
          const kind = key.kind;
          if (kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.ComputedString) name(key.innerSpan(self), owner);
        }
      }
    }
  });
  self.everyTypeOf([TypeTag.Import], ty => {
    const source = ty.importSourceSpan();
    if (source !== null) name(source, { kind: NodeKind.Type, value: ty });
    const attributes = ty.importAttributes();
    const owner: Node = { kind: NodeKind.Type, value: ty };
    const all: Lasting<ImportAttributes[]> = attributes !== null ? [attributes] : [];
    for (const part of all) {
      for (const entry of part.entries().each(Prop)) {
        const key = entry.key();
        if (key !== null) {
          const kind = key.kind as KeyKind;
          if (kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.ComputedString) name(key.innerSpan(self), owner);
        }
      }
    }
  });
  self.everyProp(it => {
    const at = it.id;
    const canBeString = at < hir.props.length && holdsFor(hir.props[at], raw => canBeStringKey(self, raw.nameKind, raw.pos));
    if (canBeString) {
      const key = it.key();
      const owner: Node = { kind: NodeKind.Prop, value: it };
      if (key !== null) {
        const kind = key.kind as KeyKind;
        if (kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.ComputedString) name(key.innerSpan(self), owner);
      }
      return;
    }
  });
  self.everyMember(it => {
    const at = it.id;
    const canBeString =
      at < hir.members.length && holdsFor(hir.members[at], raw => (raw.flags & FLAGS_STRING_NAME) !== 0 || isQuoteAt(self, raw.namePos));
    if (!canBeString) return;
    const constructor_ = it.constructorKeyword();
    if (constructor_ !== null) {
      name(constructor_.span(), { kind: NodeKind.Member, value: it });
      return;
    }
    const key = it.key();
    const owner: Node = { kind: NodeKind.Member, value: it };
    if (key !== null) {
      const kind = key.kind as KeyKind;
      if (kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.ComputedString) name(key.innerSpan(self), owner);
    }
  });
  self.everyEnumMember(it => {
    const at = it.id;
    const canBeString = at < hir.enumMembers.length && holdsFor(hir.enumMembers[at], raw => canBeStringKey(self, raw.nameKind, raw.pos));
    if (canBeString) {
      const key = it.key();
      const owner: Node = { kind: NodeKind.EnumMember, value: it };
      if (key !== null) {
        const kind = key.kind as KeyKind;
        if (kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.ComputedString) name(key.innerSpan(self), owner);
      }
      return;
    }
  });
  if (self.patsOf(PatTag.Object).length !== 0) {
    self.everyPatProp(it => {
      const at = it.id;
      const canBeString = at < hir.patProps.length && holdsFor(hir.patProps[at], raw => canBeStringKey(self, raw.nameKind, raw.keyPos));
      if (canBeString) {
        const key = it.key();
        const owner: Node = { kind: NodeKind.PatProp, value: it };
        if (key !== null) {
          const kind = key.kind as KeyKind;
          if (kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.ComputedString) name(key.innerSpan(self), owner);
        }
        return;
      }
    });
  }
  self.everyImportSpec(it => {
    if (it.imported().isString()) {
      name(it.imported().span(), { kind: NodeKind.ImportSpec, value: it });
      return;
    }
  });
  self.everyExportSpec(it => {
    // ESLint has two nodes even if the name is written once: `export { "a" } from "b"`.
    const all: Lasting<Ident[]> = [it.local(), it.exported()];
    for (const specifierName of all) if (specifierName.isString()) name(specifierName.span(), { kind: NodeKind.ExportSpec, value: it });
  });
  self.everyTypeOf([TypeTag.StringLit], ty => {
    name(ty.span(), { kind: NodeKind.Type, value: ty });
  });
  self.everyExprOf([ExprTag.String], e => {
    if (!e.isJsxText() && !e.isJsxTagName()) {
      name(e.span(), { kind: NodeKind.Expr, value: e });
      return;
    }
  });
}

function findNumberLiterals(self: File, visit: (a: Literal) => void): void {
  // Only for assertions.
  const hir = self.hir;
  self.everyProp(it => {
    const at = it.id;
    if (at < hir.props.length) {
      const raw = hir.props[at];
      if (canBeNumberKey(self, raw.nameKind, raw.pos)) {
        const key = it.key();
        const owner: Node = { kind: NodeKind.Prop, value: it };
        if (key !== null) {
          const kind = key.kind;
          if (kind.kind === KeyKindTag.Number || kind.kind === KeyKindTag.ComputedNumber) visit(new Literal(key.innerSpan(self), owner));
        }
        return;
      }
    }
  });
  self.everyMember(it => {
    const at = it.id;
    if (at < hir.members.length) {
      const raw = hir.members[at];
      if ((raw.flags & (FLAGS_COMPUTED_NAME | FLAGS_LITERAL_NAME)) !== 0 || isDigitAt(self, raw.namePos)) {
        const key = it.key();
        const owner: Node = { kind: NodeKind.Member, value: it };
        if (key !== null) {
          const kind = key.kind as KeyKind;
          if (kind.kind === KeyKindTag.Number || kind.kind === KeyKindTag.ComputedNumber) visit(new Literal(key.innerSpan(self), owner));
        }
        return;
      }
    }
  });
  self.everyEnumMember(it => {
    const at = it.id;
    if (at < hir.enumMembers.length) {
      const raw = hir.enumMembers[at];
      if (canBeNumberKey(self, raw.nameKind, raw.pos)) {
        const key = it.key();
        const owner: Node = { kind: NodeKind.EnumMember, value: it };
        if (key !== null) {
          const kind = key.kind as KeyKind;
          if (kind.kind === KeyKindTag.Number || kind.kind === KeyKindTag.ComputedNumber) visit(new Literal(key.innerSpan(self), owner));
        }
        return;
      }
    }
  });
  if (self.patsOf(PatTag.Object).length !== 0) {
    self.everyPatProp(it => {
      const at = it.id;
      if (at < hir.patProps.length) {
        const raw = hir.patProps[at];
        if (canBeNumberKey(self, raw.nameKind, raw.keyPos)) {
          const key = it.key();
          const owner: Node = { kind: NodeKind.PatProp, value: it };
          if (key !== null) {
            const kind = key.kind as KeyKind;
            if (kind.kind === KeyKindTag.Number || kind.kind === KeyKindTag.ComputedNumber) visit(new Literal(key.innerSpan(self), owner));
          }
          return;
        }
      }
    });
  }
  self.everyTypeOf([TypeTag.NumberLit, TypeTag.BigIntLit], ty => {
    // In ESTree `-1` is a `UnaryExpression`.
    const span = startsWithText(ty.text(), "-")
      ? Span.new(skipTrivia(self.hir.text, (ty.span().start + 1) >>> 0), ty.span().end)
      : ty.span();
    visit(new Literal(span, { kind: NodeKind.Type, value: ty }));
  });
  self.everyExprOf([ExprTag.Number, ExprTag.BigInt], e => {
    visit(new Literal(e.span(), { kind: NodeKind.Expr, value: e }));
  });
}
