"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor, unreachable } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { isIdentifierStart, isTypeScriptIdentifierPart } from "../../../bun-core/string/index.ts";
import { type Func, type Key, type KeyKind, KeyKindTag, Member, Param, Prop } from "../../ast/decl.ts";
import { Expr, type ExprKind, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { TypeKindTag, type TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { File } from "../../runner.ts";
import { skipTrivia, skipTriviaBack } from "../../tokens/index.ts";
import { getStaticStringValue } from "../ast-utils.ts";
import { estreeSpan } from "../estree-compat.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { MemberKind } from "../../../sema/hir.ts";

const IS_DEFINITION_FILE_TABLE: Lasting<Bytes[]> = [letters(".d.ts"), letters(".d.cts"), letters(".d.mts")];

export function nodeWithKeyFrom<T extends FromFrom>(self: T): NodeWithKey {
  "use inline";
  if (self instanceof Member) return nodeWithKeyFromDeclMember(self);
  if (self instanceof Prop) return nodeWithKeyFromDeclProp(self);
  if (self instanceof Expr) return nodeWithKeyFromExprExpr(self);
  unreachable();
}

export type FromFrom = Member | Prop | Expr;

/** typescript-eslint's `isDefinitionFile`: `*.d.ts`, `*.d.cts`, `*.d.mts`, `*.d.*.ts`, in any case. */
export function isDefinitionFile(fileName: Bytes): boolean {
  if (IS_DEFINITION_FILE_TABLE.some(x => fileName.length >= x.length && eqIgnoreAsciiCase(cut(fileName, fileName.length - x.length), x)))
    return true;
  // `/\.d\..*\.ts$/`
  if (!(fileName.length >= 3 && eqIgnoreAsciiCase(cut(fileName, fileName.length - 3), letters(".ts")))) return false;
  const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, Math.max(fileName.length - 5, 0)]);
  const from = lent.value[0];
  const end = lent.value[1];
  return anyFrom(from, end, i => eqIgnoreAsciiCase(cut(fileName, i, i + 3), letters(".d.")));
}

/** typescript-eslint's `MemberNameType`. */
export const enum MemberNameType {
  Private = 1,
  Quoted,
  Normal,
  Expression,
}

/** The result of `getNameFromMember`. */
export class MemberName implements Value {
  constructor(
    /** A `Private` name includes its `#`, and a `Quoted` one is in double quotes. */
    readonly name: Cow<Bytes, Pinned<Buf>>,
    /** Upstream's `type`. */
    readonly kind: MemberNameType,
  ) {}

  equals(memberName: MemberName): boolean {
    return isSame(cowDeref_U8s(this.name), cowDeref_U8s(memberName.name)) && this.kind === memberName.kind;
  }
}

/**
 * typescript-eslint's `NodeWithKey`: a node whose name
 * `getStaticMemberAccessValue` and
 * `getNameFromMember` can read.
 */
export const enum NodeWithKeyKind {
  /** A member of a class, an interface or a type literal. */
  Member,
  /** A property of an object literal. */
  Prop,
  /** `a.b`, `a[b]` */
  MemberExpression,
}
export type NodeWithKey =
  | { readonly kind: NodeWithKeyKind.Member; readonly value: Member }
  | { readonly kind: NodeWithKeyKind.Prop; readonly value: Prop }
  | { readonly kind: NodeWithKeyKind.MemberExpression; readonly value: Expr };

function nodeWithKeyFromDeclMember(member: Member): NodeWithKey {
  return { kind: NodeWithKeyKind.Member, value: member };
}

function nodeWithKeyFromDeclProp(prop: Prop): NodeWithKey {
  return { kind: NodeWithKeyKind.Prop, value: prop };
}

function nodeWithKeyFromExprExpr(e: Expr): NodeWithKey {
  return { kind: NodeWithKeyKind.MemberExpression, value: e };
}

/**
 * ESTree's `key` or `property`. `null` if there isn't one: a spread, a signature without a
 * name, an expression that isn't a member access.
 */
export function nodeWithKeyKey(self: NodeWithKey): KeyKind | null {
  switch (self.kind) {
    case NodeWithKeyKind.Member: {
      const member = self.value;
      const memberKey = member.key();
      return memberKey !== null ? memberKey.kind : null;
    }
    case NodeWithKeyKind.Prop: {
      const prop = self.value;
      const propKey = prop.key();
      return propKey !== null ? propKey.kind : null;
    }
    case NodeWithKeyKind.MemberExpression: {
      const kind = self.value.kind();
      if (kind.kind === ExprKindTag.Dot) {
        const name = kind.name;
        return startsWithText(name.bytes(), "#")
          ? { kind: KeyKindTag.Private, value: name.name }
          : { kind: KeyKindTag.Ident, value: name.name };
      }
      if (kind.kind === ExprKindTag.Index) return { kind: KeyKindTag.Computed, value: kind.index };
      return null;
    }
  }
}

/** The text of a `Member`'s or `Prop`'s `key`, without the brackets. */
function nodeWithKeyKeyText(self: NodeWithKey): Bytes {
  let key: Key | null;
  let file: File;
  switch (self.kind) {
    case NodeWithKeyKind.Member: {
      const member = self.value;
      key = member.key();
      file = member.file;
      break;
    }
    case NodeWithKeyKind.Prop: {
      const prop = self.value;
      key = prop.key();
      file = prop.file;
      break;
    }
    case NodeWithKeyKind.MemberExpression:
      return NOTHING;
  }
  return key !== null ? slice(file, key.innerSpan(file)) : NOTHING;
}

export function nodeWithKeyIsConstructor(self: NodeWithKey): boolean {
  "use inline";
  if (self.kind === NodeWithKeyKind.Member) {
    const member = self.value;
    if (member.kind() === MemberKind.Constructor) return true;
  }
  return false;
}

/** The name of a key that's a `Literal` whose value, as a string, is `name`. */
function literalMemberName(name: Cow<Bytes, Pinned<Buf>>): MemberName {
  if (requiresQuoting(cowDeref_U8s(name))) {
    const quoted = pinned(new Buf(cowDeref_U8s(name).length + 2));
    quoted.push(ch('"'));
    quoted.add(cowDeref_U8s(name));
    quoted.push(ch('"'));
    return new MemberName({ kind: CowKind.Owned, value: quoted }, MemberNameType.Quoted);
  }
  return new MemberName(name, MemberNameType.Normal);
}

/**
 * typescript-eslint's `getNameFromMember`, for a `Member` or a `Prop`.
 *
 * As upstream, brackets don't matter for a key that's an identifier or a literal: `[a]` is the
 * `Normal` name `a`. Any other computed key is an `Expression`, named by its text.
 */
export function getNameFromMember(member: Member): MemberName {
  const member2 = nodeWithKeyFromDeclMember(member);
  const keyKind = nodeWithKeyKey(member2);
  if (keyKind === null && nodeWithKeyIsConstructor(member2)) {
    return new MemberName({ kind: CowKind.Borrowed, value: letters("constructor") }, MemberNameType.Normal);
  }
  if (keyKind === null) return new MemberName({ kind: CowKind.Borrowed, value: NOTHING }, MemberNameType.Expression);
  if (keyKind !== null && keyKind.kind === KeyKindTag.Ident) {
    const name = keyKind.value;
    const name2 = name.bytes();
    // A template isn't a `Literal`.
    return new MemberName({ kind: CowKind.Borrowed, value: name2 }, MemberNameType.Normal);
  }
  if (keyKind !== null && keyKind.kind === KeyKindTag.Private) {
    const name = keyKind.value;
    return new MemberName({ kind: CowKind.Borrowed, value: name.bytes() }, MemberNameType.Private);
  }
  if (keyKind !== null && keyKind.kind === KeyKindTag.ComputedString && startsWithText(nodeWithKeyKeyText(member2), "`")) {
    return new MemberName({ kind: CowKind.Borrowed, value: nodeWithKeyKeyText(member2) }, MemberNameType.Expression);
  }
  if (
    keyKind !== null &&
    (keyKind.kind === KeyKindTag.String ||
      keyKind.kind === KeyKindTag.Number ||
      keyKind.kind === KeyKindTag.ComputedString ||
      keyKind.kind === KeyKindTag.ComputedNumber)
  ) {
    const name = keyKind.value;
    return literalMemberName({ kind: CowKind.Borrowed, value: name.bytes() });
  }
  if (!(keyKind !== null && keyKind.kind === KeyKindTag.Computed)) unreachable();
  const e = keyKind.value;
  const kind: ExprKind = e.kind();
  const value: Cow<Bytes, Pinned<Buf>> | null = getStaticStringValue(e);
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    const name2 = name.bytes();
    return new MemberName({ kind: CowKind.Borrowed, value: name2 }, MemberNameType.Normal);
  }
  if (kind.kind === ExprKindTag.Template || value === null) {
    return new MemberName({ kind: CowKind.Borrowed, value: e.text() }, MemberNameType.Expression);
  }
  if (value === null) unreachable();
  return literalMemberName(value);
}

/**
 * `requiresQuoting` of `@typescript-eslint/type-utils`: true if `name` isn't an identifier name.
 * Like upstream, which looks at UTF-16 code units, it requires quoting for a character outside the
 * BMP.
 */
export function requiresQuoting(name: Bytes): boolean {
  let left = wtf8Codepoints(name);
  let found: u32 | null = null;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(left);
    const result = wtf8CodepointsNext(ref);
    left = ref.value;
    if (result === null) break;
    found = result[1];
    break;
  }
  const c = found;
  if (!(c !== null && c <= 0xffff && isIdentifierStart(c))) return true;
  let holds: boolean = true;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(left);
    const result = wtf8CodepointsNext(ref);
    left = ref.value;
    if (result === null) break;
    const c = result[1];
    if (!(c <= 0xffff && isTypeScriptIdentifierPart(c | 0))) {
      holds = false;
      break;
    }
  }
  return !holds;
}

/** typescript-eslint's `formatWordList`: `a`, `a and b`, `a, b and c`. */
export function formatWordList(words: Lasting<Pinned<Buf>[]>): Buf {
  const out = pinned(new Buf());
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (i !== 0) {
      if (i + 1 === words.length) {
        out.addShort(0x20646e6120n, 5);
      } else {
        out.addShort(0x202cn, 2);
      }
    }
    out.add(word.bytes());
  }
  return out.moved();
}

/**
 * typescript-eslint's `typeNodeRequiresParentheses`: true if `node`, whose text is `text`, needs
 * parentheses as a constituent of a union or an intersection.
 */
export function typeNodeRequiresParentheses(node: TypeNode, text: Bytes): boolean {
  switch (node.kind().kind) {
    case TypeKindTag.Fn:
    case TypeKindTag.Cond:
      return true;
    case TypeKindTag.Union:
      return startsWithText(text, "|");
    case TypeKindTag.Intersection:
      return startsWithText(text, "&");
    default:
      return false;
  }
}

/**
 * typescript-eslint's `isParenlessArrowFunction`: `a => b`. As upstream, `(a,) => b` counts too,
 * because the test is that the only parameter isn't directly between a `(` and a `)`.
 */
export function isParenlessArrowFunction(func: Func): boolean {
  const params = func.params();
  const text = func.file.hir.text;
  const param = params.first(Param);
  if (!(param !== null && params.getLen(Param) === 1)) return false;
  const span = estreeSpan({ kind: NodeKind.Param, value: param });
  const triviaBack = skipTriviaBack(text, span.start);
  const before: u32 | null = triviaBack >= 1 ? triviaBack - 1 : null;
  const isParenthesized2 =
    (before !== null ? (before < text.length ? text[before] : null) : null) === ch("(") &&
    holdsFor(skipTrivia(text, span.end), at => at < text.length && text[at] === ch(")"));
  return !isParenthesized2;
}
