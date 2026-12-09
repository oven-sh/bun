import { fixedOf, int } from "dough";
import { NOTHING, Vec8, bytesOf, isSame, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { SymbolRef } from "./base/ref.ts";
import { NO_UNITS, isIdentifier, isIdentifierUtf16, isSame16, isSameAsUtf8, isSameWidened, orderOf, toUtf16, toUtf8 } from "./base/text.ts";
import type { Units } from "./base/text.ts";
import type { Loc } from "./ast.ts";
import { CallKind, EBigInt, NoTomlDateTimeKind, TomlDateTimeKind, callKindOf, eNumberToString } from "./ast-e.ts";
import { Expr, ExprTag, exprDataEString } from "./ast-expr.ts";
import { exprDataAsEString } from "./ast-expr-2.ts";
import { Loader, loaderFromString } from "./ast-loader.ts";
import { templateContentsCooked } from "./bun-core.ts";
import { NO_TEMPLATE_PARTS } from "./tables.ts";

const BYTES_NULL = bytesOf("null");
const BYTES_TRUE = bytesOf("true");
const BYTES_FALSE = bytesOf("false");
const BYTES_UNDEFINED = bytesOf("undefined");
const BYTES_WITH = bytesOf("with");
const BYTES_ASSERT = bytesOf("assert");
const BYTES_TYPE = bytesOf("type");
const BYTES_EMBED = bytesOf("embed");

/** Unqualified Temporal class name (`Instant`, `PlainDateTime`, …). */
export function tomlDateTimeKindTemporalClass(tomlDateTimeKind: TomlDateTimeKind): Bytes {
  let it: string;
  switch (tomlDateTimeKind) {
    case TomlDateTimeKind.OffsetDateTime:
      it = "Instant";
      break;
    case TomlDateTimeKind.LocalDateTime:
      it = "PlainDateTime";
      break;
    case TomlDateTimeKind.LocalDate:
      it = "PlainDate";
      break;
    case TomlDateTimeKind.LocalTime:
      it = "PlainTime";
      break;
  }
  return bytesOf(it);
}

/** JavaScript string literal type */
export class EString {
  constructor(
    public data: Bytes,
    public next: EString | null,
    public end: EString | null,
    public ropeLen: u32,
    public preferTemplate: boolean,
    public isUtf16: boolean,
    /**
     * Set only by the TOML parser on a date/time literal (`data` is its
     * ASCII source text). The TOML AST never enters the JS visit passes;
     * the sinks that materialize or print it check this tag and produce a
     * Temporal value instead of a string.
     */
    public tomlDatetime: TomlDateTimeKind | NoTomlDateTimeKind,
  ) {}

  static wide(units: Units): EString {
    const bytes: Bytes = new Uint8Array(units.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (units[i >> 1] >> ((i & 1) * 8)) & 255;
    return new EString16(bytes, units);
  }

  units(): Units {
    return NO_UNITS;
  }

  copy(): EString {
    return new EString(this.data, this.next, this.end, this.ropeLen, this.preferTemplate, this.isUtf16, this.tomlDatetime);
  }

  static initial(): EString {
    return new EString(NOTHING, null, null, 0, false, false, NoTomlDateTimeKind.None);
  }

  isUtf8(): boolean {
    "use inline";
    return !this.isUtf16;
  }

  slice8(): Bytes {
    "use inline";
    return this.data;
  }

  /** Const constructor for `'static` literals (Prefill globals). */
  static fromStatic(data: Bytes): EString {
    return new EString(data, null, null, 0, false, false, NoTomlDateTimeKind.None);
  }

  /**
   * `data` is arena-owned (source text or `Expr.Data.Store` / bump arena)
   * and bulk-freed; `StoreStr` records it under the `StoreRef` contract.
   */
  static init(data: Bytes): EString {
    return new EString(data, null, null, 0, false, false, NoTomlDateTimeKind.None);
  }

  /**
   * E.String containing non-ascii characters may not fully work.
   * https://github.com/oven-sh/bun/issues/11963
   * More investigation is needed.
   */
  static initReEncodeUtf8(utf8: Bytes): EString {
    if (utf8.findIndex(c => c > 127) < 0) return EString.init(utf8);
    const utf16 = toUtf16(utf8);
    const arenaSlice = utf16;
    return EString.wide(arenaSlice);
  }

  /**
   * Ensure `data` is UTF-8 (transcode from UTF-16 rope if needed).
   * `lexer.rs::to_utf8_e_string` only ever calls this on a freshly-decoded
   * non-rope string; the heavy rope-walk path is in the gated impl below.
   */
  toUtf8(): void {
    if (!this.isUtf16) return;
    const v = toUtf8(this.units());
    this.data = kept(v.view());
    this.isUtf16 = false;
  }

  len(): usize {
    "use inline";
    if (this.ropeLen > 0) return this.ropeLen;
    return this.data.length;
  }

  isBlank(): boolean {
    "use inline";
    return this.len() === 0;
  }

  isPresent(): boolean {
    "use inline";
    return this.len() > 0;
  }

  /**
   * Flatten any rope and return UTF-8 bytes.
   * Resolves the rope into the bump arena, then transcodes if UTF-16.
   */
  slice(): Bytes {
    this.resolveRopeIfNeeded();
    return this.string();
  }

  eqlBytes(other: Uint8Array): boolean {
    if (this.isUtf8()) return isSame(this.data, other);
    return isSameAsUtf8(this.units(), other);
  }

  eqlComptime(value: Bytes): boolean {
    if (!this.isUtf8()) return isSameWidened(this.units(), value);
    if (this.next === null) return isSame(this.data, value);
    return this.eql8Rope(value);
  }

  eql8Rope(value: Uint8Array): boolean {
    if (this.ropeLen !== value.length) return false;
    let i: usize = 0;
    let next: EString | null = this;
    while (next !== null) {
      const cur: EString = next;
      if (!isSame(cur.data, value.subarray(i, i + cur.data.length))) return false;
      i += cur.data.length;
      next = cur.next !== null ? cur.next : null;
    }
    return true;
  }

  /** Flatten in place. Parser only; shared-AST readers use [`Self::flattened`]. */
  resolveRopeIfNeeded(): void {
    if (this.next === null || !this.isUtf8()) return;
    this.data = this.flattenRope();
    this.next = null;
  }

  /** `self` if not a rope, else a copy flattened into `bump`. Never writes to `self`. */
  flattened(): Flattened {
    if (this.next === null || !this.isUtf8()) return { kind: FlattenedKind.Borrowed, value: this };
    const copy = this.copy();
    copy.data = this.flattenRope();
    copy.next = null;
    return { kind: FlattenedKind.Owned, value: copy };
  }

  /** The rope's bytes, concatenated into a fresh `bump` slice. */
  flattenRope(): Bytes {
    const bytes = new Vec8(this.ropeLen);
    bytes.add(this.data);
    let str: EString | null = this.next;
    while (str !== null) {
      const part: EString = str;
      bytes.add(part.data);
      str = part.next;
    }
    return bytes.finish();
  }

  /**
   * Return UTF-8 bytes, transcoding if UTF-16.
   * The transcode allocates via the global arena then copies into `bump`.
   */
  string(): Bytes {
    if (this.isUtf8()) return this.data;
    const v = toUtf8(this.units());
    return kept(v.view());
  }

  isIdentifier(): boolean {
    if (!this.isUtf8()) return isIdentifierUtf16(this.units());
    return isIdentifier(this.slice());
  }

  /**
   * Compares two strings lexicographically for JavaScript semantics.
   * Both strings must share the same encoding (UTF-8 vs UTF-16).
   */
  order(other: EString): int {
    "use inline";
    if (this.isUtf8()) return orderOf(this.data, other.data);
    return orderOf(this.units(), other.units());
  }

  eqlString(other: EString): boolean {
    if (this.isUtf8()) {
      if (other.isUtf8()) return isSame(this.data, other.data);
      return isSameAsUtf8(other.units(), this.data);
    }
    if (other.isUtf8()) return isSameAsUtf8(this.units(), other.data);
    return isSame16(this.units(), other.units());
  }

  /**
   * Link `other` onto this string's rope tail. Mutates both ropes: neither may have another owner.
   *
   * `other` MUST be Store/arena-allocated (callers pass
   * `Expr::init(EString, ...).data.e_string_mut()` or a freshly
   * `Store::append`ed node); its address is captured as a `StoreRef`.
   */
  push(other: EString): void {
    if (other.ropeLen === 0) other.ropeLen = other.data.length >>> 0;
    if (this.ropeLen === 0) this.ropeLen = this.data.length >>> 0;
    this.ropeLen += other.ropeLen;
    // Caller contract — `other` lives in the AST Store/arena and outlives
    // the next reset, so capturing its address as a `StoreRef` is sound.
    const otherRef = other;
    if (this.next === null) {
      this.next = otherRef;
      this.end = otherRef;
      return;
    }
    let end: EString = this.end!;
    while (end.next !== null) end = end.end!;
    // `end` points into the live Store; rope nodes are mutated in
    // place via `StoreRef::DerefMut` (single-threaded visitor).
    end.next = otherRef;
    this.end = otherRef;
  }

  become(other: Own<EString>): void {
    this.data = other.data;
    this.next = other.next;
    this.end = other.end;
    this.ropeLen = other.ropeLen;
    this.preferTemplate = other.preferTemplate;
    this.isUtf16 = other.isUtf16;
    this.tomlDatetime = other.tomlDatetime;
  }
}

class EString16 extends EString {
  constructor(
    data: Bytes,
    private readonly wide: Units,
  ) {
    super(data, null, null, 0, false, true, NoTomlDateTimeKind.None);
  }

  units(): Units {
    return this.wide;
  }

  copy(): EString {
    const made = new EString16(this.data, this.wide);
    made.become(this);
    return made;
  }
}

/** [`EString::flattened`] result: the node itself, or an owned copy when a rope was flattened. */
export const enum FlattenedKind {
  Borrowed,
  Owned,
}
export type Flattened =
  { readonly kind: FlattenedKind.Borrowed; readonly value: EString } | { readonly kind: FlattenedKind.Owned; readonly value: EString };

export function flattenedDeref(flattened: Flattened): EString {
  "use inline";
  return flattened.kind === FlattenedKind.Borrowed ? flattened.value : flattened.value;
}

export class TemplatePart {
  constructor(
    public value: Expr,
    readonly tailLoc: Loc,
    public tail: TemplateContents,
  ) {}
}

export class TemplateTag implements Value {
  constructor(
    readonly expr: Expr,
    readonly kind: CallKind,
  ) {}

  static create(expr: Expr): TemplateTag {
    "use inline";
    return new TemplateTag(expr, callKindOf(expr));
  }

  withExpr(expr: Expr): TemplateTag {
    return new TemplateTag(expr, this.kind);
  }
}

export class ETemplate {
  constructor(
    public tag: TemplateTag | null,
    /**
     * Arena-owned mutable slice. Stored as a
     * `StoreSlice` so writers (`substitute_single_use_symbol_in_expr`, the
     * visit pass, `foldStringAddition`) retain mutable provenance. Use
     * `parts()` / `parts_mut()` for ergonomic access; never null.
     */
    public parts: Fixed<TemplatePart>,
    public head: TemplateContents,
  ) {}

  /**
   * Empty `StoreSlice<TemplatePart>` for parts-less templates (e.g. tagged
   * no-substitution literals).
   */
  static emptyParts(): Fixed<TemplatePart> {
    "use inline";
    return NO_TEMPLATE_PARTS;
  }

  getParts(): Fixed<TemplatePart> {
    "use inline";
    return this.parts;
  }

  partsMut(): Fixed<TemplatePart> {
    "use inline";
    return this.parts;
  }

  /** "`a${'b'}c`" => "`abc`" */
  fold(loc: Loc): Expr {
    let holds2 = this.tag !== null;
    if (!holds2) {
      let holds = false;
      const head = this.head;
      if (head.kind === TemplateContentsKind.Cooked && !templateContentsCooked(this.head).isUtf8()) holds = true;
      holds2 = holds;
    }
    if (holds2) {
      // we only fold utf-8/ascii for now
      // `self` is Store/arena-allocated, so capturing its address as a
      // `StoreRef` is sound.
      return new Expr(loc, { kind: ExprTag.ETemplate, value: this });
    }
    if (this.getParts().length === 0) {
      const it = templateContentsCooked(this.head);
      const old = it;
      return new Expr(loc, { kind: ExprTag.EString, value: old });
    }
    const parts: TemplatePart[] = [];
    const it = templateContentsCooked(this.head);
    const old = it;
    let head2: Expr = new Expr(loc, { kind: ExprTag.EString, value: old });
    const items = this.getParts();
    for (const partSrc of items) {
      // Field-wise copy (TemplatePart is not `Copy` only
      // because `EString` does not derive it; all fields are structurally `Copy`).
      const part = new TemplatePart(partSrc.value, partSrc.tailLoc, templateContentsShallowClone(partSrc.tail));
      part.value = part.value.unwrapInlined();
      const data = part.value.data;
      switch (data.kind) {
        case ExprTag.ENumber: {
          const n = data.value;
          const s = eNumberToString(n);
          if (s !== null) part.value = new Expr(part.value.loc, { kind: ExprTag.EString, value: EString.init(s) });
          break;
        }
        case ExprTag.ENull:
          part.value = new Expr(part.value.loc, { kind: ExprTag.EString, value: EString.init(BYTES_NULL) });
          break;
        case ExprTag.EBoolean: {
          const b = data.value;
          part.value = new Expr(part.value.loc, { kind: ExprTag.EString, value: EString.init(b ? BYTES_TRUE : BYTES_FALSE) });
          break;
        }
        case ExprTag.EUndefined:
          part.value = new Expr(part.value.loc, { kind: ExprTag.EString, value: EString.init(BYTES_UNDEFINED) });
          break;
        case ExprTag.EBigInt: {
          const value = data.value;
          if (!EBigInt.hasRadix(value.value))
            part.value = new Expr(part.value.loc, { kind: ExprTag.EString, value: EString.init(value.value) });
          break;
        }
      }
      const data2 = part.value.data;
      if (data2.kind === ExprTag.EString && templateContentsCooked(part.tail).isUtf8() && exprDataEString(part.value.data)!.isUtf8()) {
        if (parts.length === 0) {
          if (exprDataEString(part.value.data)!.len() > 0)
            exprDataEString(head2.data)!.push(
              exprDataEString(new Expr(-1, { kind: ExprTag.EString, value: exprDataEString(part.value.data)!.copy() }).data)!,
            );
          if (templateContentsCooked(part.tail).len() > 0) {
            const it5 = templateContentsCooked(part.tail);
            const old2 = it5;
            exprDataEString(head2.data)!.push(exprDataEString(new Expr(part.tailLoc, { kind: ExprTag.EString, value: old2 }).data)!);
          }
          continue;
        }
        const prevPart = parts[parts.length - 1];
        if (templateContentsCooked(prevPart.tail).isUtf8()) {
          if (exprDataEString(part.value.data)!.len() > 0)
            templateContentsCooked(prevPart.tail).push(
              exprDataEString(new Expr(-1, { kind: ExprTag.EString, value: exprDataEString(part.value.data)!.copy() }).data)!,
            );
          if (templateContentsCooked(part.tail).len() > 0) {
            const it4 = templateContentsCooked(part.tail);
            const old2 = it4;
            templateContentsCooked(prevPart.tail).push(
              exprDataEString(new Expr(part.tailLoc, { kind: ExprTag.EString, value: old2 }).data)!,
            );
          }
        } else {
          parts.push(part);
        }
      } else {
        parts.push(part);
      }
    }
    if (parts.length === 0) {
      // parts.deinit() — drop is implicit
      exprDataEString(head2.data)!.resolveRopeIfNeeded();
      return head2;
    }
    // Arena-owned mutable slice; `into_bump_slice_mut()` preserves write
    // provenance for downstream mutators.
    return new Expr(loc, {
      kind: ExprTag.ETemplate,
      value: new ETemplate(null, fixedOf(parts), { kind: TemplateContentsKind.Cooked, value: exprDataEString(head2.data)!.copy() }),
    });
  }
}

export const enum TemplateContentsKind {
  Cooked,
  Raw,
}
export type TemplateContents =
  | { readonly kind: TemplateContentsKind.Cooked; readonly value: EString }
  | { readonly kind: TemplateContentsKind.Raw; readonly value: Bytes };

export function templateContentsIsUtf8(templateContents: TemplateContents): boolean {
  if (templateContents.kind === TemplateContentsKind.Cooked && templateContents.value.isUtf8()) return true;
  return false;
}

/**
 * Field-wise copy. `EString` is structurally
 * `Copy` but does not derive it; use `shallow_clone` for the cooked arm.
 */
export function templateContentsShallowClone(templateContents: TemplateContents): TemplateContents {
  "use inline";
  if (templateContents.kind === TemplateContentsKind.Cooked) {
    const c = templateContents.value;
    return { kind: TemplateContentsKind.Cooked, value: c.copy() };
  }
  const r = templateContents.value;
  return { kind: TemplateContentsKind.Raw, value: r };
}

export class ERegExp {
  constructor(
    readonly value: Bytes,
    /**
     * This exists for JavaScript bindings
     * The RegExp constructor expects flags as a second argument.
     * We want to avoid re-lexing the flags, so we store them here.
     * This is the index of the first character in a flag, not the "/"
     * /foo/gim
     *      ^
     */
    readonly flagsOffset: u16 | null,
  ) {}
}

export class EAwait {
  constructor(public value: Expr) {}
}

export class EYield {
  constructor(
    public value: Expr | null,
    readonly isStar: boolean,
  ) {}
}

export class EIf {
  constructor(
    public test: Expr,
    public yes: Expr,
    public no: Expr,
  ) {}
}

export class ERequireString implements Value {
  constructor(
    readonly importRecordIndex: u32,
    /** Set when `unwrap_commonjs_to_esm` turned this `require()` into an import. */
    readonly unwrappedId: u32,
  ) {}
}

export type ERequireResolveString = u32;

export class EInlinedEnum {
  constructor(
    readonly value: Expr,
    readonly comment: Bytes,
  ) {}
}

export class EImport {
  constructor(
    public expr: Expr,
    public options: Expr,
    readonly importRecordIndex: u32,
    /**
     * When bundling a string-literal `import("...")`, this is the synthetic
     * namespace symbol minted by `transpose_import`. Property accesses /
     * destructuring of the awaited result are recorded under this ref so the
     * linker can tree-shake unused exports of the importee. `Ref::NONE` when
     * not bundling or the specifier is non-constant.
     */
    readonly namespaceRef: SymbolRef,
  ) {}

  isImportRecordNull(): boolean {
    return this.importRecordIndex === 0xffffffff;
  }

  importRecordLoader(): Loader | null {
    const data = this.options.data;
    if (data.kind !== ExprTag.EObject) return null;
    const obj = data.value;
    const it = obj.get(BYTES_WITH);
    const with_ = it !== null ? it : obj.get(BYTES_ASSERT);
    if (with_ === null) return null;
    const data2 = with_.data;
    if (data2.kind !== ExprTag.EObject) return null;
    const withObj = data2.value;
    const found2 = withObj.get(BYTES_TYPE);
    if (found2 === null) return null;
    const str = exprDataAsEString(found2.data);
    if (str === null) return null;
    if (!str.isUtf16) {
      const loader = loaderFromString(str.data);
      if (loader !== null) {
        if (loader === Loader.Sqlite) {
          const embed = withObj.get(BYTES_EMBED);
          if (embed === null) return loader;
          const embedStr = exprDataAsEString(embed.data);
          if (embedStr === null) return loader;
          if (embedStr.eqlComptime(BYTES_TRUE)) return Loader.SqliteEmbedded;
        }
        return loader;
      }
    }
    return null;
  }
}
