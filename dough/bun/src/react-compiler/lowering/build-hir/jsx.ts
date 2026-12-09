"use on demand";
"use among threads";
import { type Bytes, cut } from "../../../../rust/bytes.ts";
import { formatted } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Records } from "../../../../rust/records.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import type { Call, Dot, EArray, EObject, EString, Spread } from "../../../ast/e.ts";
import { DataKind, type Expr, dataTag, tagFmt } from "../../../ast/expr.ts";
import { type Property as AstGProperty, PropertyKind } from "../../../ast/g.ts";
import { type AstRef, LOC_EMPTY, type Loc, Property as AstProperty } from "../../../ast/index.ts";
import { storeRefAsPtr, storeRefGet, storeStrEq_267 } from "../../../ast/nodes.ts";
import { astAllocVec, astAllocVec2, astAllocVecWithCapacity_U8 } from "../../../bun-alloc/index.ts";
import { toUtf8Alloc } from "../../../bun-core/index.ts";
import { containsChar, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { len, slice16 } from "../../../model/ast/e.ts";
import { CompilerError, CompilerErrorDetail, ErrorCategory, type SourceLocation, ThrownCompilerError } from "../../diagnostics/index.ts";
import { jsStringFromWtf8Bytes } from "../../diagnostics/js-string.ts";
import {
  BuiltinTag,
  Effect,
  type InstructionValue,
  InstructionValueKind,
  type JsxAttribute,
  JsxAttributeKind,
  type JsxTag,
  JsxTagKind,
  ObjectProperty,
  type ObjectPropertyOrSpread,
  ObjectPropertyOrSpreadKind,
  ObjectPropertyType,
  Place,
  PrimitiveValueKind,
  PropertyLiteralKind,
  VariableBindingKind,
} from "../../hir/index.ts";
import { lowerExpression } from "./expr.ts";
import { arenaStr, lowerExpressionToTemporary, lowerIdentifier, lowerObjectPropertyKey, lowerValueToTemporary } from "./helpers.ts";
import { type HirBuilder, convertLoc } from "../hir-builder.ts";
import { nestedTooDeeply } from "../index.ts";
import { JsxImportKind } from "../../program.ts";

function estringToStoreStr(s: Pinned<EString>): Bytes {
  if (s.isUtf16) return arenaStr(toUtf8Alloc(slice16(s)).bytes());
  if (s.next !== null) {
    // `<a {...{ ["b" + "c"]: d }} />`: the parser inlines the spread, and joins the key into a rope.
    const buf = pinned(astAllocVecWithCapacity_U8(len(s)));
    let cur: Pinned<EString> | null = s;
    for (;;) {
      if (cur === null) break;
      buf.add(cur.slice8());
      const x: Pinned<EString> | null = cur.next;
      cur = x !== null ? storeRefGet<Pinned<EString>>(x) : null;
    }
    return buf.bytes();
  }
  return s.slice8();
}

function lowerJsxElementName(builder: Pinned<HirBuilder>, tag: Expr): JsxTag {
  const loc = convertLoc(tag.loc);
  const data = tag.data;
  switch (data.kind) {
    case DataKind.EIdentifier: {
      // The parser already lowered host tags (`a..=z` first byte) to `EString`.
      const temp = pinned(lowerTagIdentifier(builder, data.value, loc, loc));
      return { kind: JsxTagKind.Place, value: temp };
    }
    case DataKind.EImportIdentifier: {
      const temp = pinned(lowerTagIdentifier(builder, data.value, loc, loc));
      return { kind: JsxTagKind.Place, value: temp };
    }
    case DataKind.EString: {
      const name = estringToStoreStr(storeRefAsPtr<Pinned<EString>>(data.value)!);
      const idx = indexOfCharUsize(name, ch(":"));
      if (idx !== null) {
        const namespace = cut(name, 0, idx);
        const local = cut(name, idx + 1);
        if (containsChar(local, ch(":"))) {
          builder.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Syntax,
              /* reason */ "Expected JSXNamespacedName to have no colons in the namespace or name",
              /* description */ `Got \`${asUtf8(namespace)}\` : \`${asUtf8(local)}\``,
              loc,
              /* suggestions */ null,
            ),
          );
        }
        const place = pinned(
          lowerValueToTemporary(builder, {
            kind: InstructionValueKind.Primitive,
            value: { kind: PrimitiveValueKind.String, value: jsStringFromWtf8Bytes(name) },
            loc,
          }),
        );
        return { kind: JsxTagKind.Place, value: place };
      }
      // Builtin HTML tag
      return { kind: JsxTagKind.Builtin, value: new BuiltinTag(name, loc) };
    }
    case DataKind.EDot: {
      const dot = data.value;
      const place = pinned(lowerJsxMemberExpression(builder, storeRefAsPtr<Pinned<Dot>>(dot)!, tag.loc));
      return { kind: JsxTagKind.Place, value: place };
    }
    default: {
      // Anything else (e.g. the auto-imported Fragment / jsx runtime tag that
      // doesn't fit the above shapes) is lowered as an ordinary expression.
      const place = pinned(lowerValueToTemporary(builder, lowerExpression(builder, tag)));
      return { kind: JsxTagKind.Place, value: place };
    }
  }
}

function lowerJsxMemberExpression(builder: Pinned<HirBuilder>, expr: Pinned<Dot>, exprLoc: Loc): Place {
  if (!builder.env.hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  // Use the full member expression's loc for instruction locs (matching TS: exprPath.node.loc)
  const exprLoc2 = convertLoc(exprLoc);
  const data = expr.target.data;
  let object: Pinned<Place>;
  switch (data.kind) {
    case DataKind.EIdentifier: {
      const id = data.value;
      const idLoc = convertLoc(expr.target.loc);
      // Use identifier's own loc for the place, but member expression's loc for the instruction
      object = lowerTagIdentifier(builder, id, idLoc, exprLoc2);
      break;
    }
    case DataKind.EImportIdentifier: {
      const id = data.value;
      const idLoc = convertLoc(expr.target.loc);
      object = lowerTagIdentifier(builder, id, idLoc, exprLoc2);
      break;
    }
    case DataKind.EDot: {
      const inner = data.value;
      object = lowerJsxMemberExpression(builder, storeRefAsPtr<Pinned<Dot>>(inner)!, expr.target.loc);
      break;
    }
    default:
      builder.recordError(
        new CompilerErrorDetail(
          ErrorCategory.Todo,
          /* reason */ `(BuildHIR::lowerJsxMemberExpression) Handle ${formatted(f => tagFmt(dataTag(expr.target.data), f))} object`,
          /* description */ null,
          exprLoc2,
          /* suggestions */ null,
        ),
      );
      object = lowerValueToTemporary(builder, {
        kind: InstructionValueKind.Primitive,
        value: { kind: PrimitiveValueKind.Undefined },
        loc: exprLoc2,
      });
  }
  if (expr.isImportPropertyUse) builder.env.noteImportPropertyTarget(object);
  const value: InstructionValue = {
    kind: InstructionValueKind.PropertyLoad,
    object,
    property: { kind: PropertyLiteralKind.String, value: expr.name },
    loc: exprLoc2,
  };
  return lowerValueToTemporary(builder, value);
}

/**
 * For non-locals `lowerIdentifier` already emits `LoadGlobal` and returns its temp;
 * re-wrapping that in `LoadLocal` would lose the `NonLocalBinding` type.
 */
function lowerTagIdentifier(
  builder: Pinned<HirBuilder>,
  ref_: AstRef,
  idLoc: SourceLocation | null,
  instrLoc: SourceLocation | null,
): Place {
  const identifier = builder.resolveIdentifier(ref_, idLoc);
  if (identifier.kind === VariableBindingKind.Identifier) {
    const place = pinned(new Place(identifier.identifier, Effect.Unknown, /* reactive */ false, idLoc));
    const loadValue: InstructionValue = builder.isContextIdentifier(ref_)
      ? { kind: InstructionValueKind.LoadContext, place, loc: instrLoc }
      : { kind: InstructionValueKind.LoadLocal, place, loc: instrLoc };
    return lowerValueToTemporary(builder, loadValue);
  }
  return lowerIdentifier(builder, ref_, idLoc);
}

/**
 * Decode an `E::Call{was_jsx_element: true}` produced by Bun's JSX visit pass
 * back into a HIR `JsxExpression`.
 *
 * Shapes emitted by `visit_expr.rs::e_jsx_element`:
 *   Automatic runtime:
 *     jsx(tag, props)                                    — 2 args
 *     jsx(tag, props, key)                               — 3 args
 *     jsxDEV(tag, props, key|undefined, isStatic, undefined, this) — 6 args
 *     where `props` is always an `E.Object` and `children` (if any) is one of
 *     its properties (single expr or `E.Array`).
 *   Classic runtime, and the automatic runtime when `key` follows a spread:
 *     createElement(tag, propsOrNull, ...children)
 *     where `key` stays in `props` and the callee is `options.jsx.factory`
 *     or the auto-imported `createElement`.
 */
export function lowerJsxCall(builder: Pinned<HirBuilder>, call: Pinned<Call>, exprLoc: Loc): InstructionValue {
  const loc = convertLoc(exprLoc);
  const args = call.args.all();
  if (args.length === 0) {
    builder.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Invariant,
        /* reason */ "(BuildHIR::lowerJsxCall) JSX call with no arguments",
        /* description */ null,
        loc,
        /* suggestions */ null,
      ),
    );
    return { kind: InstructionValueKind.Primitive, value: { kind: PrimitiveValueKind.Undefined }, loc };
  }
  const tagExpr = args[0];
  const openingLoc = convertLoc(tagExpr.loc);
  const closingLoc = convertLoc(call.closeParenLoc);
  // `<>...</>` arrives here as `jsx(Fragment, {children})` with the
  // auto-imported jsx-runtime `Fragment` symbol as the tag. Upstream sees a
  // `JSXFragment` AST node (no tag at all), so it never records the Fragment
  // identifier as a scope dependency. Detect that symbol and emit
  // `JsxFragment` to match — otherwise every fragment costs an extra memo
  // slot for the never-changing `$[n] !== Fragment` guard.
  const isFragment = jsxImportKind(builder, tagExpr) === JsxImportKind.Fragment;
  const tag = isFragment ? null : lowerJsxElementName(builder, tagExpr);
  // Only the callee tells the two shapes apart: `createElement(tag, {..}, child)`
  // has the arity and the E::Object args[1] of `jsx(tag, {..}, key)`.
  const callee = jsxImportKind(builder, call.target);
  const propsArg: Expr | null = 1 < args.length ? args[1] : null;
  const data = propsArg !== null ? propsArg.data : null;
  const automaticProps =
    callee !== null &&
    (callee === JsxImportKind.Jsx || callee === JsxImportKind.Jsxs || callee === JsxImportKind.JsxDEV) &&
    data !== null &&
    data.kind === DataKind.EObject
      ? data.value
      : null;
  const props = pinned(astAllocVec<JsxAttribute>());
  const children = pinned(astAllocVec2<Pinned<Place>>());
  if (automaticProps !== null) {
    // visit_expr.rs only wraps `children` in a synthetic E::Array when
    // `isStaticJsx` is true; for a single non-spread child the child
    // expression (which may itself be a user-authored array) is passed
    // through verbatim. Recover that bit so lower_jsx_children knows
    // whether an EArray is the transform's container or a real child.
    let isStaticChildren: boolean;
    if (args.length === 6) {
      const data = args[3].data;
      if (data.kind === DataKind.EBoolean && data.value) isStaticChildren = true;
      else isStaticChildren = false;
    } else {
      isStaticChildren = callee === JsxImportKind.Jsxs;
    }
    // `key` was hoisted out of the props object into args[2] by the visit
    // pass. Lower it BEFORE children so instruction order matches JSX
    // source order (attributes precede children) — upstream build_hir.rs
    // lowers opening_element.attributes before children.
    if (2 < args.length) {
      const keyArg = args[2];
      if (keyArg.data.kind !== DataKind.EUndefined) {
        const place = pinned(lowerExpressionToTemporary(builder, keyArg));
        props.push({ kind: JsxAttributeKind.Attribute, name: letters("key"), place });
      }
    }
    const lastIndex = Math.max(storeRefAsPtr<EObject>(automaticProps)!.properties.length - 1, 0);
    const all = storeRefAsPtr<EObject>(automaticProps)!.properties.all();
    for (let index = 0; index < all.length; index++) {
      const prop = all[index];
      if (prop.kind === PropertyKind.Spread) {
        const value = prop.value;
        if (value === null) throw new ThrownCompilerError(todoErr("(BuildHIR::lowerJsxCall) spread without value", loc));
        const argument = pinned(lowerExpressionToTemporary(builder, value));
        props.push({ kind: JsxAttributeKind.SpreadAttribute, argument });
        continue;
      }
      if (recordAccessorProp(builder, prop)) continue;
      const keyExpr = prop.key;
      if (keyExpr === null) continue;
      const data = keyExpr.data;
      if (data.kind !== DataKind.EString) {
        const lowerProp = lowerPropAsSpread(builder, prop, keyExpr);
        if (lowerProp !== null) props.push(lowerProp);
        continue;
      }
      const keyStr = data.value;
      const name = estringToStoreStr(storeRefAsPtr<Pinned<EString>>(keyStr)!);
      const valueExpr = prop.value;
      if (valueExpr === null) continue;
      // The visit pass appends the JSX children as the last property.
      // Any earlier `children` key is an attribute (or came from an
      // inlined `{...{children}}` spread) that a later key overrides at
      // runtime, so it stays an attribute and keeps its position.
      if (storeStrEq_267(name, letters("children")) && index === lastIndex) {
        lowerJsxChildren(builder, valueExpr, isStaticChildren, children);
        continue;
      }
      const place = pinned(lowerExpressionToTemporary(builder, valueExpr));
      props.push({ kind: JsxAttributeKind.Attribute, name, place });
    }
  } else {
    // args[3..6] (isStatic, source, self) are dev-only metadata; ignore.
    // createElement(tag, propsOrNull, ...children)
    //
    // The callee is not an operand of `JsxExpression`: codegen resolves
    // `options.jsx.factory` again. A factory that is a local of this
    // function would look unused to the compiler and be dropped.
    const ref_ = memberExpressionRoot(call.target);
    if (ref_ !== null) {
      const identifier = builder.resolveIdentifier(ref_, loc);
      if (identifier.kind === VariableBindingKind.Identifier)
        builder.recordError(
          new CompilerErrorDetail(
            ErrorCategory.Todo,
            /* reason */ "(BuildHIR::lowerJsxCall) Handle a JSX factory that is a local binding",
            /* description */ null,
            convertLoc(call.target.loc),
            /* suggestions */ null,
          ),
        );
    }
    // E::Null → no props.
    if (propsArg !== null) {
      const data = propsArg.data;
      if (data.kind === DataKind.EObject) {
        const obj = data.value;
        for (const prop of storeRefAsPtr<EObject>(obj)!.properties.all()) {
          if (prop.kind === PropertyKind.Spread) {
            const value = prop.value;
            if (value === null) throw new ThrownCompilerError(todoErr("(BuildHIR::lowerJsxCall) spread without value", loc));
            const argument = pinned(lowerExpressionToTemporary(builder, value));
            props.push({ kind: JsxAttributeKind.SpreadAttribute, argument });
            continue;
          }
          if (recordAccessorProp(builder, prop)) continue;
          const keyExpr = prop.key;
          if (keyExpr === null) continue;
          const data = keyExpr.data;
          if (data.kind !== DataKind.EString) {
            const lowerProp = lowerPropAsSpread(builder, prop, keyExpr);
            if (lowerProp !== null) props.push(lowerProp);
            continue;
          }
          const keyStr = data.value;
          const name = estringToStoreStr(storeRefAsPtr<Pinned<EString>>(keyStr)!);
          const valueExpr = prop.value;
          if (valueExpr === null) continue;
          const place = pinned(lowerExpressionToTemporary(builder, valueExpr));
          props.push({ kind: JsxAttributeKind.Attribute, name, place });
        }
      }
    }
    for (let i = 2; i < args.length; i++) {
      const child = args[i];
      const place = pinned(lowerExpressionToTemporary(builder, child));
      children.push(place);
    }
  }
  if (tag === null) return { kind: InstructionValueKind.JsxFragment, children, loc };
  return {
    kind: InstructionValueKind.JsxExpression,
    tag,
    props,
    children: children.length === 0 ? null : children,
    loc,
    openingLoc,
    closingLoc,
  };
}

/**
 * The JSX runtime symbol `expr` refers to, if it is one the parser's visit
 * pass auto-imported. A user-written `import { Fragment } from "react"` is a
 * real import, not one of these, and stays a regular component tag: upstream
 * only special-cases the `JSXFragment` syntax form.
 */
function jsxImportKind(builder: Pinned<HirBuilder>, expr: Expr): JsxImportKind | null {
  const data = expr.data;
  let ref_: AstRef;
  if (data.kind === DataKind.EIdentifier) ref_ = data.value;
  else if (data.kind === DataKind.EImportIdentifier) ref_ = data.value;
  else return null;
  return builder.getHost().jsxImportKind(ref_);
}

/**
 * The identifier `a` of an `a.b.c` callee. An import is not a local, so an
 * `EImportIdentifier` root is of no interest.
 */
function memberExpressionRoot(expr: Expr): AstRef | null {
  for (;;) {
    const data = expr.data;
    if (data.kind !== DataKind.EDot) break;
    const dot = data.value;
    expr = storeRefAsPtr<Pinned<Dot>>(dot)!.target;
  }
  const data = expr.data;
  if (data.kind === DataKind.EIdentifier) return data.value;
  return null;
}

/**
 * The visit pass packs children into the props object as either a single
 * expression or an `E.Array` (when there were ≥2 children or a spread child).
 */
function lowerJsxChildren(builder: Pinned<HirBuilder>, value: Expr, isStaticChildren: boolean, out: Pinned<Records<Place>>): void {
  if (isStaticChildren) {
    const data = value.data;
    if (data.kind === DataKind.EArray) {
      const arr = data.value;
      for (const item of storeRefAsPtr<EArray>(arr)!.items.all()) {
        const data = item.data;
        if (data.kind !== DataKind.EMissing) {
          if (data.kind === DataKind.ESpread) {
            const spread = data.value;
            out.push(lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Spread>>(spread)!.value));
          } else {
            out.push(lowerExpressionToTemporary(builder, item));
          }
        }
      }
      return;
    }
  }
  out.push(lowerExpressionToTemporary(builder, value));
}

/**
 * The visit pass inlines `<a {...{ get g() {} }} />` into the props object, so
 * a getter or setter can reach here. A `JsxAttribute` holds a value, not an
 * accessor, so the function is left uncompiled, as `lowerObjectMethod` does
 * for an accessor in an object literal. Returns true when `prop` is one.
 */
function recordAccessorProp(builder: Pinned<HirBuilder>, prop: Pinned<AstGProperty>): boolean {
  const propKind = prop.kind;
  let kind: string;
  if (propKind === PropertyKind.Get) kind = "get";
  else if (propKind === PropertyKind.Set) kind = "set";
  else return false;
  const key = prop.key;
  builder.recordError(
    new CompilerErrorDetail(
      ErrorCategory.Todo,
      /* reason */ `(BuildHIR::lowerJsxCall) Handle ${kind} functions in JSX props`,
      /* description */ null,
      convertLoc(key !== null ? key.loc : LOC_EMPTY),
      /* suggestions */ null,
    ),
  );
  return true;
}

/**
 * The visit pass inlines `<a {...{ [k]: v }} />` into the props object too. A `JsxAttribute` has a name, not a computed
 * key, so the property is wrapped in an object of its own and spread.
 */
function lowerPropAsSpread(builder: Pinned<HirBuilder>, prop: Pinned<AstGProperty>, keyExpr: Expr): JsxAttribute | null {
  const loc = convertLoc(keyExpr.loc);
  if ((prop.flags & (1 << AstProperty.IsMethod)) !== 0) {
    builder.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Todo,
        /* reason */ "(BuildHIR::lowerJsxCall) Handle methods with a computed key in JSX props",
        /* description */ null,
        loc,
        /* suggestions */ null,
      ),
    );
    return null;
  }
  const isComputed = (prop.flags & (1 << AstProperty.IsComputed)) !== 0;
  const key = lowerObjectPropertyKey(builder, keyExpr, isComputed);
  if (key === null) return null;
  const value = prop.value;
  if (value === null) return null;
  const place = pinned(lowerExpressionToTemporary(builder, value));
  const properties = pinned(astAllocVec<ObjectPropertyOrSpread>());
  properties.push({
    kind: ObjectPropertyOrSpreadKind.Property,
    value: new ObjectProperty(key, ObjectPropertyType.Property, place.moved()),
  });
  const argument = pinned(lowerValueToTemporary(builder, { kind: InstructionValueKind.ObjectExpression, properties, loc }));
  return { kind: JsxAttributeKind.SpreadAttribute, argument };
}

function todoErr(reason: string, loc: SourceLocation | null): CompilerError {
  const err = pinned(CompilerError.new());
  err.pushErrorDetail(new CompilerErrorDetail(ErrorCategory.Todo, reason, /* description */ null, loc, /* suggestions */ null));
  return err.moved();
}

// From src/react_compiler/lowering/build_hir/jsx.rs:
// Port of build_hir.rs lines 6242–6468 — see mod.rs.
