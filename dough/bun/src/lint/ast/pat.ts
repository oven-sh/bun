"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import {
  AstNodeTag as Tag,
  DeclKey as Key,
  ExprExpr as Expr,
  List,
  NodeKind,
  Packed,
  Param,
  SemanticSymbol,
  endOfIdentifier,
  fileOf,
  hasSyntheticNodes,
  isComputed,
  isInJsdoc,
  locationLocate,
  name as astName,
  nodeParentOfOtherNode,
  rowForType,
  slice,
  variables,
} from "../../ahead.ts";
import type { Iter } from "./index.ts";
import type { Name } from "./name.ts";
import { VarDecl } from "./stmt.ts";
import type { Node } from "./walk.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import type { TsNode } from "../types/node.ts";
import type { Type } from "../types/ty.ts";
import { PatParentKind } from "../../sema/bind/index.ts";
import { Location, type Row, RowKind } from "../../sema/check/services/vocabulary.ts";
import {
  PAT_ID_NONE,
  type Pat as HirPat,
  type PatElem as HirPatElem,
  type PatElemId,
  type PatId,
  type PatKind as HirPatKind,
  PatKindTag as HirPatKindTag,
  type PatProp as HirPatProp,
  type PatPropId,
  PropKeyKind,
} from "../../sema/hir.ts";

export const enum PatKindTag {
  /** A hole in an array pattern. */
  Missing,
  Ident,
  Object,
  Array,
}
export type PatKind =
  | { readonly kind: PatKindTag.Missing }
  | { readonly kind: PatKindTag.Ident; readonly value: Name }
  | { readonly kind: PatKindTag.Object; readonly value: List<PatProp> }
  | { readonly kind: PatKindTag.Array; readonly value: List<PatElem> };

/** The kind of a pattern without its payload. */
export const enum PatTag {
  Missing,
  Ident,
  Object,
  Array,
}

export const PAT_TAG_COUNT: usize = 4;

export const PAT_TAG_ALL: [PatTag, PatTag, PatTag, PatTag] = [PatTag.Missing, PatTag.Ident, PatTag.Object, PatTag.Array];

export function patTagOf(kind: HirPatKind): PatTag {
  "use inline";
  switch (kind.kind) {
    case HirPatKindTag.Missing:
      return PatTag.Missing;
    case HirPatKindTag.Ident:
      return PatTag.Ident;
    case HirPatKindTag.Object:
      return PatTag.Object;
    case HirPatKindTag.Array:
      return PatTag.Array;
  }
}

/** A binding pattern. */
export class Pat implements Value {
  constructor(
    readonly file: File,
    readonly id: PatId,
  ) {}

  kind(): PatKind {
    const raw = this.tryRaw();
    const patKind = raw !== null ? raw.kind : null;
    if (patKind === null || (patKind !== null && patKind.kind === HirPatKindTag.Missing)) return { kind: PatKindTag.Missing };
    if (patKind !== null && patKind.kind === HirPatKindTag.Ident) {
      const name = patKind.value;
      return { kind: PatKindTag.Ident, value: astName(this.file, name) };
    }
    if (patKind !== null && patKind.kind === HirPatKindTag.Object) {
      const props = patKind.value;
      return { kind: PatKindTag.Object, value: List.run<PatProp, PatPropId>(this.file, props) };
    }
    if (!(patKind !== null && patKind.kind === HirPatKindTag.Array)) unreachable();
    const elems = patKind.value;
    return { kind: PatKindTag.Array, value: List.run<PatElem, PatElemId>(this.file, elems) };
  }

  tag(): PatTag {
    "use inline";
    const raw = this.tryRaw();
    return raw !== null ? patTagOf(raw.kind) : PatTag.Missing;
  }

  /**
   * Excludes a type annotation or default value, which belong to the node that contains the
   * pattern.
   */
  span(): Span {
    const raw = this.tryRaw();
    if (raw !== null && raw.kind.kind === HirPatKindTag.Ident) {
      const { pos, end } = raw;
      return Span.new(pos, endOfIdentifier(this.file, pos, end));
    }
    if (raw !== null) return Span.new(raw.pos, raw.end);
    return Span.default();
  }

  spannedSpan(): Span {
    return this.span();
  }

  packedNode(): Packed | null {
    return new Packed(Tag.Pat, this.id);
  }

  asIdent(): Name | null {
    "use inline";
    const kind = this.kind();
    if (kind.kind === PatKindTag.Ident) return kind.value;
    return null;
  }

  /** The pattern that contains `inner` as a property value or an element. */
  static enclosingPattern(file: File, inner: PatId): Node {
    "use inline";
    const patParent = inner < file.bound.patParent.length ? file.bound.patParent[inner] : null;
    if (patParent !== null && (patParent.kind === PatParentKind.Prop || patParent.kind === PatParentKind.Elem)) {
      const owner = patParent.first;
      return { kind: NodeKind.Pat, value: Pat.new(file, owner) };
    }
    return { kind: NodeKind.File, value: file };
  }

  /** A `VarDecl`, a `Param`, a `PatProp` or a `PatElem`. */
  parent(): Node {
    const { file, id: at } = this;
    const patParent = at < file.bound.patParent.length ? file.bound.patParent[at] : null;
    if (patParent !== null && patParent.kind === PatParentKind.Var) {
      return { kind: NodeKind.VarDecl, value: VarDecl.new(file, patParent.value) };
    }
    if (patParent !== null && patParent.kind === PatParentKind.Param) {
      return { kind: NodeKind.Param, value: Param.new(file, patParent.value) };
    }
    if (patParent !== null && patParent.kind === PatParentKind.Prop) {
      const prop = patParent.second;
      return { kind: NodeKind.PatProp, value: PatProp.new(file, prop) };
    }
    if (patParent !== null && patParent.kind === PatParentKind.Elem) {
      const elem = patParent.second;
      return { kind: NodeKind.PatElem, value: PatElem.new(file, elem) };
    }
    return nodeParentOfOtherNode({ kind: NodeKind.Pat, value: this });
  }

  /** Calls `visit` with every identifier that the pattern binds, in source order. */
  forEachBinding(visit: (a: Pat) => void): void {
    if (this.tag() === PatTag.Ident) {
      visit(this);
      return;
    }
    const pending = pinned(new Vec<Pat>(96));
    pending.push(this);
    // An explicit stack, popped from the end. A pattern can be too deep for recursion.
    while (pending.length > 0) {
      const pat = pending.pop();
      const kind = pat.kind();
      switch (kind.kind) {
        case PatKindTag.Missing:
          break;
        case PatKindTag.Ident:
          visit(pat);
          break;
        case PatKindTag.Object: {
          const props = kind.value;
          const iterator: Pinned<Iter<PatProp>> = props.iter();
          for (let next: PatProp | null = iterator.nextBack(PatProp); next !== null; next = iterator.nextBack(PatProp)) {
            pending.push(next.value());
          }
          break;
        }
        case PatKindTag.Array: {
          const elems = kind.value;
          const iterator: Pinned<Iter<PatElem>> = elems.iter();
          for (let next: PatElem | null = iterator.nextBack(PatElem); next !== null; next = iterator.nextBack(PatElem)) {
            const pat = next.pat();
            if (pat === null) continue;
            pending.push(pat);
          }
          break;
        }
      }
    }
  }

  row(): Row {
    "use inline";
    const row = (it: Pat): Row => ({ kind: RowKind.Pat, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: Pat): File => it.file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  locateForType(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(rowForType(this)), file);
  }

  /** `services.getTypeAtLocation(node)` */
  typeAtLocation(): Type {
    return this.locateForType(fileOf(this)).getTypeAtLocation();
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  /** `services.getTypeAtLocation(node)`: the variable's type, or the type of the value the pattern destructures. */
  ty(): Type {
    return this.typeAtLocation();
  }

  static new(file: File, id: PatId): Pat {
    return new Pat(file, id);
  }

  /** The node's source text. */
  text(): Bytes {
    "use inline";
    return slice(this.file, this.span());
  }

  eq(other: Pat): boolean {
    return this.id === other.id;
  }

  static fromRaw(file: File, id: u32): Pat {
    return Pat.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.pats.length;
  }

  static some(file: File, id: PatId): Pat | null {
    "use inline";
    return id < file.hir.pats.length ? Pat.new(file, id) : null;
  }

  tryRaw(): HirPat | null {
    "use inline";
    const at = this.id;
    return at < this.file.hir.pats.length ? this.file.hir.pats[at] : null;
  }

  /** The symbol that an identifier pattern declares. */
  symbol(): SemanticSymbol | null {
    "use inline";
    const index = variables(this.file).variableOfPat(this.id);
    if (index === null) return null;
    return SemanticSymbol.at(this.file, index);
  }
}

/** `pat = default`, `...pat`, or a hole, in an array pattern. */
export class PatElem implements Value {
  constructor(
    readonly file: File,
    readonly id: PatElemId,
  ) {}

  spannedSpan(): Span {
    return this.span();
  }

  row(): Row {
    "use inline";
    const row = (it: PatElem): Row => ({ kind: RowKind.PatElem, value: it.id });
    return row(this);
  }

  raw(): HirPatElem {
    return this.file.hir.patElems[this.id];
  }

  /** `null` for a hole. */
  pat(): Pat | null {
    const some = Pat.some(this.file, this.raw().pat);
    return some !== null && some.tag() !== PatTag.Missing ? some : null;
  }

  default(): Expr | null {
    return Expr.some(this.file, this.raw().default_);
  }

  isRest(): boolean {
    return this.raw().isRest;
  }

  span(): Span {
    "use inline";
    return Span.new(this.raw().start, this.raw().end);
  }

  /** The array pattern. */
  parent(): Node {
    const at = this.id;
    return Pat.enclosingPattern(this.file, at < this.file.hir.patElems.length ? this.file.hir.patElems[at].pat : PAT_ID_NONE);
  }

  static new(file: File, id: PatElemId): PatElem {
    return new PatElem(file, id);
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: PatElem): boolean {
    return this.id === other.id;
  }

  static fromRaw(file: File, id: u32): PatElem {
    return PatElem.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.patElems.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: PatElemId): PatElem | null {
    "use inline";
    return id < file.hir.patElems.length ? PatElem.new(file, id) : null;
  }
}

/** `key: value = default`, `value = default`, `...value` in an object pattern. */
export class PatProp implements Value {
  constructor(
    readonly file: File,
    readonly id: PatPropId,
  ) {}

  spannedSpan(): Span {
    return this.span();
  }

  packedNode(): Packed | null {
    "use inline";
    return new Packed(Tag.PatProp, this.id);
  }

  row(): Row {
    "use inline";
    const row = (it: PatProp): Row => ({ kind: RowKind.PatProp, value: it.id });
    return row(this);
  }

  fileOf(): File {
    "use inline";
    const file = (it: PatProp): File => it.file;
    return file(this);
  }

  locate(file: File): TsNode {
    "use inline";
    return locationLocate(Location.from(this.row()), file);
  }

  raw(): HirPatProp {
    return this.file.hir.patProps[this.id];
  }

  /** `null` for `...rest`. For the shorthand `{ a }` it's the `a`. */
  key(): Key | null {
    "use inline";
    const raw = this.raw();
    if (raw.isRest) return null;
    return Key.new(this.file, raw.key, raw.nameKind, raw.keyPos);
  }

  /** Same as `Key.isComputed` on its key. */
  hasComputedKey(): boolean {
    "use inline";
    const raw = this.raw();
    return !raw.isRest && isComputed(raw.key, raw.nameKind);
  }

  /** The `e` of a `KeyKind.Computed` key. */
  computedKey(): Expr | null {
    "use inline";
    const raw = this.raw();
    if (raw.key.kind === PropKeyKind.Computed && !raw.isRest) {
      const e = raw.key.value;
      return Expr.new(this.file, e);
    }
    return null;
  }

  /** `{ a }`, `{ a = 1 }`: the name is both the key and the binding. */
  isShorthand(): boolean {
    const raw = this.raw();
    return !raw.isRest && raw.keyPos === this.value().span().start;
  }

  /** `services.esTreeNodeToTSNodeMap.get(node)` */
  tsNode(): TsNode {
    return this.locate(fileOf(this));
  }

  value(): Pat {
    return Pat.new(this.file, this.raw().value);
  }

  default(): Expr | null {
    return Expr.some(this.file, this.raw().default_);
  }

  isRest(): boolean {
    return this.raw().isRest;
  }

  span(): Span {
    "use inline";
    // The HIR's end is too early for a name written with an escape.
    return Span.new(this.raw().pos, Math.max(this.raw().end, this.value().span().end));
  }

  /** The object pattern. */
  parent(): Node {
    return Pat.enclosingPattern(this.file, this.value().id);
  }

  static new(file: File, id: PatPropId): PatProp {
    return new PatProp(file, id);
  }

  /** The node's source text. */
  text(): Bytes {
    return slice(this.file, this.span());
  }

  startsInJsdoc(): boolean {
    "use noinline";
    return isInJsdoc(this.file, this.span().start);
  }

  eq(other: PatProp): boolean {
    return this.id === other.id;
  }

  static fromRaw(file: File, id: u32): PatProp {
    return PatProp.new(file, id);
  }

  static countIn(file: File): u32 {
    return file.hir.patProps.length;
  }

  isSynthetic(): boolean {
    "use inline";
    return hasSyntheticNodes(this.file) && this.startsInJsdoc();
  }

  static some(file: File, id: PatPropId): PatProp | null {
    "use inline";
    return id < file.hir.patProps.length ? PatProp.new(file, id) : null;
  }
}
