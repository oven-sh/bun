import { ch } from "dough";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { keyOfRef, userBit, withUserBit } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { utf8Of } from "./base/text.ts";
import { OpCode } from "./ast-op.ts";
import { Arg, Fn, FnBody, Property } from "./ast-g.ts";
import { SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { Expr, ExprTag, Query } from "./ast-expr.ts";
import { NoOptionalChain, OptionalChain } from "./ast-nodes.ts";
import { NO_EXPRS, NO_PROPERTYS, lookUpJsxSpecialPropMap } from "./tables.ts";

/**
 * This represents an internal property name that can be mangled. The symbol
 * referenced by this expression should be a "SymbolMangledProp" symbol.
 */
export class ENameOfSymbol {
  constructor(
    readonly ref: SymbolRef,
    /**
     * If true, a preceding comment contains "@__KEY__"
     *
     * Currently not used
     */
    readonly hasPropertyKeyComment: boolean,
  ) {}
}

export class EArray {
  constructor(
    public items: Fixed<Expr>,
    readonly commaAfterSpread: Loc,
    readonly isSingleLine: boolean,
    public isParenthesized: boolean,
    readonly wasOriginallyMacro: boolean,
    readonly closeBracketLoc: Loc,
  ) {}

  static initial(): EArray {
    return new EArray(NO_EXPRS, -1, false, false, false, -1);
  }

  inlineSpreadOfArrayLiterals(estimatedCount: usize): Expr[] {
    // This over-allocates a little but it's fine
    // `Expr.data` is an enum (validity invariant), so an
    // expand-to-capacity + index-walk pattern would form `&mut [Expr]`
    // over invalid bit patterns. Push into reserved capacity instead —
    // same allocation profile (one upfront `with_capacity`), no uninit.
    let out: Expr[] = [];
    const itemsLen = this.items.length;
    for (let idx = 0; idx < itemsLen; idx++) {
      const item = this.items[idx];
      const data = item.data;
      if (data.kind === ExprTag.ESpread) {
        const val = data.value;
        const data2 = val.value.data;
        if (data2.kind === ExprTag.EArray) {
          const inner = data2.value;
          for (const innerItem of inner.items) {
            const data3 = innerItem.data;
            if (data3.kind === ExprTag.EMissing) {
              out.push(new Expr(innerItem.loc, { kind: ExprTag.EUndefined }));
            } else {
              out.push(innerItem);
            }
          }
          continue;
        }
      }
      out.push(item);
    }
    return out;
  }
}

export class EUnary {
  constructor(
    readonly op: OpCode,
    public value: Expr,
    readonly flags: u8,
  ) {}
}

export class EBinary {
  constructor(
    public left: Expr,
    public right: Expr,
    public op: OpCode,
  ) {}
}

export type EBoolean = boolean;

export type EImportMetaMain = boolean;

export type ENewTarget = SourceRange;

export class ENew {
  constructor(
    public target: Expr,
    public args: Fixed<Expr>,
    /**
     * True if there is a comment containing "@__PURE__" or "#__PURE__" preceding
     * this call expression. See the comment inside ECall for more details.
     */
    public canBeUnwrappedIfUnused: CallUnwrap,
    readonly closeParensLoc: Loc,
    /** `return new Error()` is not a tail call. `return Error()` is one, and it drops the frame of the function. */
    public isInTailPosition: boolean,
  ) {}
}

export const enum ESpecialKind {
  /** emits `exports` or `module.exports` depending on `commonjs_named_exports_deoptimized` */
  ModuleExports,
  /** `import.meta.hot` */
  HotEnabled,
  /** Acts as .e_undefined, but allows property accesses to the rest of the HMR API. */
  HotDisabled,
  /** `import.meta.hot.data` when HMR is enabled. Not reachable when it is disabled. */
  HotData,
  /** `import.meta.hot.accept` when HMR is enabled. Truthy. */
  HotAccept,
  /**
   * Converted from `hot_accept` by the parser's import.meta.hot.accept
   * handling when passed strings. Printed as `hmr.acceptSpecifiers`
   */
  HotAcceptVisited,
  /**
   * Prints the resolved specifier string for an import record
   * (an `ImportRecord` index).
   */
  ResolvedSpecifierString,
}
export type ESpecial =
  | { readonly kind: ESpecialKind.ModuleExports }
  | { readonly kind: ESpecialKind.HotEnabled }
  | { readonly kind: ESpecialKind.HotDisabled }
  | { readonly kind: ESpecialKind.HotData }
  | { readonly kind: ESpecialKind.HotAccept }
  | { readonly kind: ESpecialKind.HotAcceptVisited }
  | { readonly kind: ESpecialKind.ResolvedSpecifierString; readonly value: u32 };

export class ECall {
  constructor(
    public target: Expr,
    public args: Fixed<Expr>,
    readonly optionalChain: OptionalChain | NoOptionalChain,
    public kind: CallKind,
    readonly closeParenLoc: Loc,
    /**
     * True if there is a comment containing "@__PURE__" or "#__PURE__" preceding
     * this call expression. This is an annotation used for tree shaking, and
     * means that the call can be removed if it's unused. It does not mean the
     * call is pure (e.g. it may still return something different if called twice).
     *
     * Note that the arguments are not considered to be part of the call. If the
     * call itself is removed due to this annotation, the arguments must remain
     * if they have side effects.
     */
    public canBeUnwrappedIfUnused: CallUnwrap,
    /** Used when printing to generate the source prop on the fly */
    readonly wasJsxElement: boolean,
  ) {}
}

/** How the target of a call, or the tag of a template, was written. */
export const enum CallKind {
  /** "a.b()", or generated code: the callee means what it looks like. */
  AsPrinted,
  /** "a()", "(0, a.b)()" */
  Plain,
  /** "eval()" */
  DirectEval,
}

export function callKindOf(callee: Expr): CallKind {
  "use inline";
  if (callee.hasValueForThisInCall()) return CallKind.AsPrinted;
  return CallKind.Plain;
}

export const enum CallUnwrap {
  Never,
  IfUnused,
  IfUnusedAndToStringSafe,
}

export class EDot {
  constructor(
    public target: Expr,
    readonly name: Bytes,
    readonly nameLoc: Loc,
    readonly optionalChain: OptionalChain | NoOptionalChain,
    /**
     * If true, this property access is known to be free of side-effects. That
     * means it can be removed if the resulting value isn't used.
     */
    public canBeRemovedIfUnused: boolean,
    /**
     * If true, this property access is a function that, when called, can be
     * unwrapped if the resulting value is unused. Unwrapping means discarding
     * the call target but keeping any arguments with side effects.
     */
    public callCanBeUnwrappedIfUnused: CallUnwrap,
    /**
     * `target` is an `EImportIdentifier` and this read was counted in
     * `Part::import_symbol_property_uses` instead of as a use of the import,
     * so the linker may bind it straight to the export it names
     * (`LinkerGraph::import_member_bindings`).
     */
    public isImportPropertyUse: boolean,
  ) {}
}

export class EIndex {
  constructor(
    public index: Expr,
    public target: Expr,
    readonly optionalChain: OptionalChain | NoOptionalChain,
    /** See `Dot::is_import_property_use`. */
    public isImportPropertyUse: boolean,
  ) {}
}

export class EArrow {
  constructor(
    public args: Fixed<Arg>,
    public body: FnBody,
    public isAsync: boolean,
    public hasRestArg: boolean,
    /** Use shorthand if true and "Body" is a single return statement */
    public preferExpr: boolean,
    /** See `flags::Function::HasReactHooksSuppression`. */
    readonly hasReactHooksSuppression: boolean,
  ) {}
}

export class EFunction {
  constructor(public func: Fn) {}
}

/**
 * 8-byte identifier expression payload. The three side-effect flags are packed
 * into `Ref`'s user-bit lane (bits 28..31, masked out of `Ref` identity) so
 * this — the most common `expr::Data` variant — fits in a single word, which
 * is what pulls `expr::Data` down to 16 bytes / `Expr` to 24 (vs. 16B with
 * padding for discrete bools).
 *
 * `ref_` remains a public field so the ~100 existing `id.ref_` /
 * `Identifier { ref_, ..Default::default() }` sites stay untouched; flag
 * access goes through the accessor methods below.
 *
 * **Hazard:** assigning a fresh `Ref` to `ref_` *clears the flags*. This is
 * fine for `visit_expr`'s `e_identifier` (sets `ref_` first then re-derives
 * the flags), but any `id.ref_ = new_ref` site that expects the
 * flags to survive must instead write
 * `id.ref_ = new_ref.with_user_bits_from(id.ref_)` — see `handle_identifier`.
 */
export type EIdentifier = SymbolRef;

export function eIdentifierInit(ref: SymbolRef): EIdentifier {
  "use inline";
  return ref;
}

/**
 * If we're inside a "with" statement, this identifier may be a property
 * access. In that case it would be incorrect to remove this identifier since
 * the property access may be a getter or setter with side effects.
 */
export function eIdentifierMustKeepDueToWithStmt(eIdentifier: EIdentifier): boolean {
  "use inline";
  return userBit(eIdentifier, 0);
}

export function eIdentifierSetMustKeepDueToWithStmt(eIdentifier: EIdentifier, v: boolean): EIdentifier {
  "use inline";
  return withUserBit(eIdentifier, 0, v);
}

/**
 * If true, this identifier is known to not have a side effect (i.e. to not
 * throw an exception) when referenced. If false, this identifier may or may
 * not have side effects when referenced. This is used to allow the removal
 * of known globals such as "Object" if they aren't used.
 */
export function eIdentifierCanBeRemovedIfUnused(eIdentifier: EIdentifier): boolean {
  "use inline";
  return userBit(eIdentifier, 1);
}

export function eIdentifierSetCanBeRemovedIfUnused(eIdentifier: EIdentifier, v: boolean): EIdentifier {
  "use inline";
  return withUserBit(eIdentifier, 1, v);
}

/**
 * If true, this identifier represents a function that, when called, can be
 * unwrapped if the resulting value is unused. Unwrapping means discarding
 * the call target but keeping any arguments with side effects.
 */
export function eIdentifierCallCanBeUnwrappedIfUnused(eIdentifier: EIdentifier): boolean {
  "use inline";
  return userBit(eIdentifier, 2);
}

export function eIdentifierSetCallCanBeUnwrappedIfUnused(eIdentifier: EIdentifier, v: boolean): EIdentifier {
  "use inline";
  return withUserBit(eIdentifier, 2, v);
}

export function eIdentifierWithMustKeepDueToWithStmt(eIdentifier: EIdentifier, v: boolean): EIdentifier {
  "use inline";
  return withUserBit(eIdentifier, 0, v);
}

export function eIdentifierWithCanBeRemovedIfUnused(eIdentifier: EIdentifier, v: boolean): EIdentifier {
  "use inline";
  return withUserBit(eIdentifier, 1, v);
}

export function eIdentifierWithCallCanBeUnwrappedIfUnused(eIdentifier: EIdentifier, v: boolean): EIdentifier {
  "use inline";
  return withUserBit(eIdentifier, 2, v);
}

/**
 * This is similar to an `Identifier` but it represents a reference to an ES6
 * import item.
 *
 * Depending on how the code is linked, the file containing this EImportIdentifier
 * may or may not be in the same module group as the file it was imported from.
 *
 * If it's the same module group than we can just merge the import item symbol
 * with the corresponding symbol that was imported, effectively renaming them
 * to be the same thing and statically binding them together.
 *
 * But if it's a different module group, then the import must be dynamically
 * evaluated using a property access off the corresponding namespace symbol,
 * which represents the result of a require() call.
 *
 * It's stored as a separate type so it's not easy to confuse with a plain
 * identifier. For example, it'd be bad if code trying to convert "{x: x}" into
 * "{x}" shorthand syntax wasn't aware that the "x" in this case is actually
 * "{x: importedNamespace.x}". This separate type forces code to opt-in to
 * doing this instead of opt-out.
 * 8-byte import-identifier payload — `was_originally_identifier` rides in
 * `Ref` user bit 0 (see `Identifier` doc for the packing rationale).
 */
export type EImportIdentifier = SymbolRef;

export function eImportIdentifierCreate(ref: SymbolRef, wasOriginallyIdentifier: boolean): EImportIdentifier {
  "use inline";
  return withUserBit(keyOfRef(ref), 0, wasOriginallyIdentifier);
}

/**
 * If true, this was originally an identifier expression such as "foo". If
 * false, this could potentially have been a member access expression such
 * as "ns.foo" off of an imported namespace object.
 */
export function eImportIdentifierWasOriginallyIdentifier(eImportIdentifier: EImportIdentifier): boolean {
  "use inline";
  return userBit(eImportIdentifier, 0);
}

/**
 * This is a dot expression on exports, such as `exports.<ref>`. It is given
 * it's own AST node to allow CommonJS unwrapping, in which this can just be
 * the identifier in the Ref
 * 8-byte CJS-export-identifier payload — `base` rides in `Ref` user bit 0
 * (`Exports` = 0, `ModuleDotExports` = 1; see `Identifier` doc for packing
 * rationale).
 */
export type ECommonJSExportIdentifier = SymbolRef;

export function eCommonJSExportIdentifierCreate(ref: SymbolRef, base: CommonJSExportIdentifierBase): ECommonJSExportIdentifier {
  "use inline";
  return withUserBit(keyOfRef(ref), 0, base === CommonJSExportIdentifierBase.ModuleDotExports);
}

export function eCommonJSExportIdentifierBase(eCommonJSExportIdentifier: ECommonJSExportIdentifier): CommonJSExportIdentifierBase {
  "use inline";
  if (userBit(eCommonJSExportIdentifier, 0)) return CommonJSExportIdentifierBase.ModuleDotExports;
  return CommonJSExportIdentifierBase.Exports;
}

/**
 * The original variant of the dot expression must be known so that in the case that we
 * - fail to convert this to ESM
 * - ALSO see an assignment to `module.exports` (commonjs_module_exports_assigned_deoptimized)
 * It must be known if `exports` or `module.exports` was written in source
 * code, as the distinction will alter behavior. The fixup happens in the printer when
 * printing this node.
 */
export const enum CommonJSExportIdentifierBase {
  Exports,
  ModuleDotExports,
}

/**
 * This is similar to EIdentifier but it represents class-private fields and
 * methods. It can be used where computed properties can be used, such as
 * EIndex and Property.
 */
export type EPrivateIdentifier = SymbolRef;

/**
 * In development mode, the new JSX transform has a few special props
 * - `React.jsxDEV(type, arguments, key, isStaticChildren, source, self)`
 * - `arguments`:
 *      `{ ...props, children: children, }`
 * - `source`: https://github.com/babel/babel/blob/ef87648f3f05ccc393f89dea7d4c7c57abf398ce/packages/babel-plugin-transform-react-jsx-source/src/index.js#L24-L48
 *   ```text
 *   {
 *      fileName: string | null,
 *      columnNumber: number | null,
 *      lineNumber: number | null,
 *   }
 *   ```
 * - `children`:
 *     - static the function is React.jsxsDEV, "jsxs" instead of "jsx"
 *     - one child? the function is React.jsxDEV,
 *     - no children? the function is React.jsxDEV and children is an empty array.
 * `isStaticChildren`: https://github.com/facebook/react/blob/4ca62cac45c288878d2532e5056981d177f9fdac/packages/react/src/jsx/ReactJSXElementValidator.js#L369-L384
 *     This flag means children is an array of JSX Elements literals.
 *     The documentation on this is sparse, but it appears that
 *     React just calls Object.freeze on the children array.
 *     Object.freeze, historically, is quite a bit slower[0] than just not doing that.
 *     Given that...I am choosing to always pass "false" to this.
 *     This also skips extra state that we'd need to track.
 *     If React Fast Refresh ends up using this later, then we can revisit this decision.
 *  [0]: https://github.com/automerge/automerge/issues/177
 */
export class EJSXElement {
  constructor(
    /**
     * JSX tag name
     * `<div>` => E.String.init("div")
     * `<MyComponent>` => E.Identifier{.ref = symbolPointingToMyComponent }
     * null represents a fragment
     */
    readonly tag: Expr | null,
    /** JSX props */
    public properties: Fixed<Property>,
    /** JSX element children `<div>{this_is_a_child_element}</div>` */
    public children: Fixed<Expr>,
    /** needed to make sure parse and visit happen in the same order */
    readonly keyPropIndex: i32,
    readonly flags: u8,
    readonly closeTagLoc: Loc,
  ) {}
}

export const enum JSXSpecialProp {
  /** old react transform used this as a prop */
  UnderscoreSelf,
  UnderscoreSource,
  Key,
  Ref,
  Any,
}

export function jSXSpecialPropFromBytes(s: Uint8Array): JSXSpecialProp | null {
  "use inline";
  return lookUpJsxSpecialPropMap(s);
}

/**
 * `packed(4)` lowers the alignment to 4 so `expr::Data` (and therefore `Expr`)
 * drop to align 4 and pack into 16 bytes; the `f64` stays a single scalar so
 * `.value()` is one `movsd`/`ldr`. The field is private because comparisons on
 * a packed `f64` field would require `&self.value` (an unaligned reference);
 * callers go through `value()` / `new()` which copy by value.
 */
export type ENumber = number;

/**
 * String concatenation with numbers is required by the TypeScript compiler for
 * "constant expression" handling in enums. We can match the behavior of a JS VM
 * by calling out to the APIs in WebKit which are responsible for this operation.
 *
 * This can return `None` in wasm builds to avoid linking JSC
 */
export function eNumberToString(eNumber: ENumber): Bytes | null {
  return utf8Of(String(eNumber));
}

export class EBigInt {
  constructor(readonly value: Bytes) {}

  /**
   * `value` may carry a `0x`/`0o`/`0b` prefix. A leading zero is otherwise
   * a syntax error, so any literal that starts with `0` and has more than
   * one character is a radix literal.
   */
  static hasRadix(v: Uint8Array): boolean {
    "use inline";
    return v.length >= 2 && v[0] === ch("0");
  }

  /**
   * `Some(equal)` when the comparison is decidable from the source text, or
   * `None` when either side has a radix prefix and the values differ.
   */
  static checkEquality(a: Uint8Array, b: Uint8Array): boolean | null {
    if (isSame(a, b)) return true;
    if (!EBigInt.hasRadix(a) && !EBigInt.hasRadix(b)) return false;
    return null;
  }
}

export class EObject {
  constructor(
    public properties: Fixed<Property>,
    readonly commaAfterSpread: Loc,
    readonly isSingleLine: boolean,
    public isParenthesized: boolean,
    readonly wasOriginallyMacro: boolean,
    readonly closeBraceLoc: Loc,
  ) {}

  static initial(): EObject {
    return new EObject(NO_PROPERTYS, -1, false, false, false, -1);
  }

  get(key: Uint8Array): Expr | null {
    const it = this.asProperty(key);
    return it !== null ? it.expr : null;
  }

  asProperty(name: Uint8Array): Query | null {
    for (let i = 0; i < this.properties.length; i++) {
      const prop = this.properties[i];
      const value = prop.value;
      if (value === null) continue;
      const key = prop.key;
      if (key === null) continue;
      const data = key.data;
      if (data.kind !== ExprTag.EString) continue;
      const keyStr = data.value;
      if (keyStr.eqlBytes(name)) return new Query(value, key.loc, i >>> 0);
    }
    return null;
  }
}

export class ESpread {
  constructor(public value: Expr) {}
}

/**
 * Discriminants are shared with the C++ switch in
 * `Bun__Temporal__fromDateTimeLiteral`.
 */
export const enum TomlDateTimeKind {
  /** `1979-05-27T00:32:00-07:00` → `Temporal.Instant` */
  OffsetDateTime = 1,
  /** `1979-05-27T07:32:00` → `Temporal.PlainDateTime` */
  LocalDateTime = 2,
  /** `1979-05-27` → `Temporal.PlainDate` */
  LocalDate = 3,
  /** `07:32:00` → `Temporal.PlainTime` */
  LocalTime = 4,
}

export const enum NoTomlDateTimeKind {
  None = 0,
}
