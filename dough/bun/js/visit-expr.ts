import { fixedOf } from "dough";
import { Vec8, bytesOf, display, isAllAscii, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { append, unreachable } from "../rust/core.ts";
import { shortened, without } from "../rust/rows.ts";
import { ThrownFailure, attemptFailure, hasStack } from "./base/failure.ts";
import { innerIndex, isSameRef, keyOfRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { MsgData } from "./base/log.ts";
import { callMacro, defineFor } from "./by-hand.ts";
import { isStrictModeReservedWord } from "./base/text.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { findSymbol } from "./scan-symbols.ts";
import { Property, PropertyKind } from "./ast-g.ts";
import { JSXRuntime, Pragma } from "./options-types-jsx.ts";
import { ENUM_SET_PROPERTY_NONE, JSXElementFlag, Location } from "./ast.ts";
import {
  CallKind,
  CallUnwrap,
  EArray,
  ECall,
  EJSXElement,
  EObject,
  ESpread,
  eIdentifierSetCallCanBeUnwrappedIfUnused,
  eIdentifierSetCanBeRemovedIfUnused,
  eIdentifierSetMustKeepDueToWithStmt,
} from "./ast-e.ts";
import type { EIdentifier } from "./ast-e.ts";
import { EAwait, EString, ETemplate, EYield, TemplateContentsKind, TemplateTag } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { exprDataEDot, exprDataEIdentifier, exprDataEJsxElement, exprDataEObject, exprDataETemplate } from "./ast-expr-2.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { JSXImport, UsedAs, usedAsIsAssigned } from "./parser-parser.ts";
import { JSXTransformType, StrictModeFeature, usedAsLeadsToCall } from "./parser-parser-2.ts";
import { eArray, eBinary, eDot, eIf, eIndex, eUnary, visitCallee } from "./visit-expr-2.ts";
import { eCall, eImport, eNew, eObject } from "./visit-expr-3.ts";
import { eArrow, eClass, eFunction } from "./visit-expr-4.ts";
import { MetadataKind } from "./ast-ts.ts";
import { P, reportStackOverflow } from "./parser-p.ts";
import {
  isSourceRuntime,
  loadNameFromRef,
  newExprEArray,
  newExprECall,
  newExprENull,
  newExprEObject,
  newExprEString,
  newExprEUndefined,
} from "./parser-p-3.ts";
import { handleIdentifier, recordAssignment, recordUsage } from "./parser-p-4.ts";
import { isStrictMode, markStrictModeFeature } from "./parser-p-7.ts";
import { jsxClassicMemberExpression } from "./parser-p-8.ts";
import {
  ignoreUsage,
  isValidAssignmentTarget,
  jsxImport,
  jsxImportAutomatic,
  recordUsageOfRuntimeRequire,
  valueForRequire,
  valueForThis,
} from "./parser-p-9.ts";
import { callRuntime, isDotDefineMatch, valueForDefine } from "./parser-p-10.ts";
import { NoOptionalChain } from "./ast-nodes.ts";
import { NO_EXPRS, NO_PROPERTYS } from "./tables.ts";

const BYTES_META = bytesOf("meta");
const BYTES_CHILDREN = bytesOf("children");
const BYTES_FOR_SPACE_SECURITY_SPACE_REASONS_2c_SPACE_MACROS_SPACE_CANNOT_SPACE_BE_SPACE_RUN_SPACE_FROM_SPACE_NODE_MODULES_DOT = bytesOf(
  "For security reasons, macros cannot be run from node_modules.",
);
const BYTES_MACROS_SPACE_CANNOT_SPACE_BE_SPACE_RUN_SPACE_FROM_SPACE_A_SPACE_22_DATA_COLON_22_SPACE_URL_SPACE_MODULE_DOT = bytesOf(
  'Macros cannot be run from a "data:" URL module.',
);
const BYTES___RAWTEMPLATE = bytesOf("__rawTemplate");

export function visitExpr(p: P, e: Expr): Expr {
  "use inline";
  return visitExprAs(p, e, UsedAs.Value);
}

export function visitExprAs(p: P, e: Expr, usedAs: UsedAs): Expr {
  if (!hasStack() || p.reportedStackOverflow) {
    // The caller assumes `e` was visited, so replace it. Don't mutate it on a revisit
    // because it can be part of a shared `define` value.
    if (!p.isRevisitForSubstitution) e = e.withData({ kind: ExprTag.EMissing });
    reportStackOverflow(p, e.loc);
    return e;
  }
  if (usedAsIsAssigned(usedAs) && !isValidAssignmentTarget(p, e)) p.log.errorAt(p.source, e.loc, "Invalid assignment target");
  switch (e.data.kind) {
    case ExprTag.ENewTarget:
      e = eNewTarget(p, e);
      return e;
    case ExprTag.EString:
      e = eString(p, e);
      return e;
    case ExprTag.ENumber:
      e = eNumber(p, e);
      return e;
    case ExprTag.EThis:
      e = eThis(p, e);
      return e;
    case ExprTag.EImportMeta:
      e = eImportMeta(p, e, usedAs);
      return e;
    case ExprTag.ESpread:
      e = eSpread(p, e);
      return e;
    case ExprTag.EIdentifier:
      e = eIdentifier(p, e, usedAs);
      return e;
    case ExprTag.EJsxElement:
      e = eJsxElement(p, e);
      return e;
    case ExprTag.ETemplate:
      e = eTemplate(p, e);
      return e;
    case ExprTag.EBinary:
      e = eBinary(p, e);
      return e;
    case ExprTag.EIndex:
      e = eIndex(p, e, usedAs);
      return e;
    case ExprTag.EUnary:
      e = eUnary(p, e);
      return e;
    case ExprTag.EDot:
      e = eDot(p, e, usedAs);
      return e;
    case ExprTag.EIf:
      e = eIf(p, e, usedAs);
      return e;
    case ExprTag.EAwait:
      e = eAwait(p, e);
      return e;
    case ExprTag.EYield:
      e = eYield(p, e);
      return e;
    case ExprTag.EArray:
      e = eArray(p, e, usedAs);
      return e;
    case ExprTag.EObject:
      e = eObject(p, e, usedAs);
      return e;
    case ExprTag.EImport:
      e = eImport(p, e);
      return e;
    case ExprTag.ECall:
      e = eCall(p, e, usedAs);
      return e;
    case ExprTag.ENew:
      e = eNew(p, e);
      return e;
    case ExprTag.EArrow:
      e = eArrow(p, e);
      return e;
    case ExprTag.EFunction:
      e = eFunction(p, e);
      return e;
    case ExprTag.EClass:
      e = eClass(p, e);
      return e;
    default:
      return e;
  }
}

function eNewTarget(unused: P, e: Expr): Expr {
  return e;
}

export function eString(unused: P, e: Expr): Expr {
  return e;
}

export function eNumber(unused: P, e: Expr): Expr {
  return e;
}

function eThis(p: P, e: Expr): Expr {
  p.thisExprCount = (p.thisExprCount + 1) >>> 0;
  const exp = valueForThis(p, e.loc);
  if (exp !== null) {
    e = exp;
    return e;
  }
  return e;
}

function eSpread(p: P, e: Expr): Expr {
  const data = e.data;
  if (data.kind === ExprTag.ESpread) {
    let exp: ESpread = data.value;
    exp.value = visitExpr(p, exp.value);
    return e;
  }
  return e;
}

function eAwait(p: P, e: Expr): Expr {
  const data = e.data;
  if (data.kind === ExprTag.EAwait) {
    let e2: EAwait = data.value;
    p.awaitTarget = e2.value.data;
    e2.value = visitExpr(p, e2.value);
    return e;
  }
  return e;
}

function eYield(p: P, e: Expr): Expr {
  const data = e.data;
  if (data.kind === ExprTag.EYield) {
    let e2: EYield = data.value;
    let val: Expr | null = e2.value;
    if (val !== null) {
      val = visitExpr(p, val);
      e2.value = val;
      return e;
    }
    return e;
  }
  return e;
}

function eImportMeta(p: P, e: Expr, usedAs: UsedAs): Expr {
  const expr = e;
  // `p.define: &'a Define` is `Copy`; hoist the reference so the
  // `dots.get` borrow is tied to `'a`, not `&*p`, and `&mut self`
  // helpers below can be called while iterating without laundering.
  const defines = p.define;
  const meta = defines.dots.get(BYTES_META);
  if (meta !== null) {
    for (const define of meta) {
      if (!isDotDefineMatch(p, expr, define.parts)) continue;
      // Substitute user-specified defines
      e = valueForDefine(p, expr.loc, usedAs, define.data);
      return e;
    }
    return e;
  }
  return e;
}

export function eIdentifier(p: P, e: Expr, usedAs: UsedAs): Expr {
  // The substitution revisit re-enters with an already-resolved `Ref`.
  // `find_symbol` below only looks in `scope.members`, so a symbol that
  // lives only in `scope.generated` (e.g. a React Compiler outlined
  // function) would be re-bound to a fresh `Unbound` and the renamer
  // would lose the link to its declaration.
  if (p.isRevisitForSubstitution) return e;
  const expr = e;
  let e2: EIdentifier = exprDataEIdentifier(expr.data)!;
  const name = loadNameFromRef(p, e2);
  if (isStrictMode(p) && isStrictModeReservedWord(name))
    markStrictModeFeature(p, StrictModeFeature.ReservedWord, rangeOfIdentifier503(p.source, expr.loc), name);
  const result = findSymbol(p, expr.loc, name);
  // Order matters: assigning a fresh `Ref` clears the packed user-bit
  // flags (intentional — the parse-time ref carries no flags), so set
  // `ref_` first, then derive the visit-time flags into the user bits.
  e2 = result.ref;
  e2 = eIdentifierSetMustKeepDueToWithStmt(e2, result.isInsideWithScope);
  // Handle assigning to a constant
  if (usedAsIsAssigned(usedAs)) {
    // A write to the name of a class with lowered class decorators goes to
    // the class's own immutable binding, not to `inner_class_ref`.
    let innerRef: [SymbolRef, SymbolRef] | null = null;
    for (const x of p.decoratedClassNames) {
      const inner = x[0];
      if (isSameRef(inner, result.ref)) {
        innerRef = x;
        break;
      }
    }
    if (innerRef !== null) {
      const [innerRef2, nameRef] = innerRef;
      ignoreUsage(p, innerRef2);
      recordUsage(p, nameRef);
      e2 = nameRef;
    }
    if (p.symbols[innerIndex(result.ref)].kind === SymbolKind.Constant) {
      const r = rangeOfIdentifier503(p.source, expr.loc);
      const v = new Vec8();
      const it3 = v.addUtf8(`The symbol "${display(name)}" was declared a constant here:`);
      const notes = fixedOf<MsgData>([
        new MsgData(display(v.finish()), Location.initOrNull(p.source, rangeOfIdentifier503(p.source, result.declareLoc!))),
      ]);
      const isError = p.constValues.has(keyOfRef(result.ref)) || p.options.bundle;
      if (isError) {
        p.log.errorWithNotes(p.source, r, `Cannot assign to "${display(name)}" because it is a constant`, notes);
      } else {
        p.log.errorWithNotes(p.source, r, `This assignment will throw because "${display(name)}" is a constant`, notes);
      }
    } else if (isSameRef(p.exportsRef, e2)) {
      // Assigning to `exports` in a CommonJS module must be tracked to undo the
      // `module.exports` -> `exports` optimization.
      p.commonjsModuleExportsAssignedDeoptimized = true;
    }
    recordAssignment(p, result.ref);
  }
  let originalName: Bytes | null = null;
  // Substitute user-specified defines for unbound symbols
  if (p.symbols[innerIndex(e2)].kind === SymbolKind.Unbound && !result.isInsideWithScope && usedAs !== UsedAs.DeleteTarget) {
    // `p.define: &'a Define` is `Copy`; hoist so the returned
    // `&DefineData` is tied to `'a`, not `&*p`, and `&mut self`
    // helpers (`value_for_define`) below need no lifetime laundering.
    const defines = p.define;
    const def = defineFor(defines, name);
    if (def !== null) {
      if (!def.valueless()) {
        const newvalue = valueForDefine(p, expr.loc, usedAs, def);
        // Don't substitute an identifier for a non-identifier if this is an
        // assignment target, since it'll cause a syntax error
        if (newvalue.data.kind === ExprTag.EIdentifier || !usedAsIsAssigned(usedAs)) {
          ignoreUsage(p, e2);
          e = newvalue;
          return e;
        }
        originalName = def.getOriginalName();
      }
      // Copy the side effect flags over in case this expression is unused
      if (def.canBeRemovedIfUnused()) e2 = eIdentifierSetCanBeRemovedIfUnused(e2, true);
      if (def.callCanBeUnwrappedIfUnused() === CallUnwrap.IfUnused && !p.options.ignoreDceAnnotations)
        e2 = eIdentifierSetCallCanBeUnwrappedIfUnused(e2, true);
      // If the user passed --drop=console, drop all property accesses to console.
      if (def.methodCallMustBeReplacedWithUndefined() && usedAsLeadsToCall(usedAs)) p.methodCallMustBeReplacedWithUndefined = true;
    }
    // Substitute uncalled "require" for the require target
    if (isSameRef(p.requireRef, e2) && !isSourceRuntime(p)) {
      // mark a reference to __require only if this is not about to be used for a call target
      if (usedAs !== UsedAs.CallTarget && p.options.features.allowRuntime) recordUsageOfRuntimeRequire(p);
      e = valueForRequire(p, expr.loc);
      return e;
    }
  }
  return handleIdentifier(p, expr.loc, e2, originalName, usedAs, true);
}

function eJsxElement(p: P, e: Expr): Expr {
  "use noinline";
  const expr = e;
  let e2: EJSXElement = exprDataEJsxElement(expr.data)!;
  // JSX is not a type parameter — dispatch on the runtime
  // `P::jsx_transform` field.
  if (p.jsxTransform === JSXTransformType.React) {
    let tag: Expr;
    tagger: {
      const tag2 = e2.tag;
      if (tag2 !== null) {
        let tag3: Expr = tag2;
        tag3 = visitExpr(p, tag3);
        tag = tag3;
        break tagger;
      }
      if (p.options.jsx.runtime === JSXRuntime.Classic) {
        tag = jsxClassicMemberExpression(p, expr.loc, (jsx: Pragma): Fixed<Bytes> => jsx.fragment);
        break tagger;
      }
      tag = jsxImport(p, JSXImport.Fragment, expr.loc);
      break tagger;
    }
    for (let i = 0; i < e2.properties.length; i++) {
      const property = e2.properties[i];
      if (property.kind !== PropertyKind.Spread) property.key = visitExpr(p, property.key!);
      let v: Expr | null = property.value;
      if (v !== null) {
        v = visitExpr(p, v);
        property.value = v;
      }
      let v2: Expr | null = property.initializer;
      if (v2 !== null) {
        v2 = visitExpr(p, v2);
        property.initializer = v2;
      }
    }
    const runtime: JSXRuntime = p.options.jsx.runtime === JSXRuntime.Automatic ? JSXRuntime.Automatic : JSXRuntime.Classic;
    const isKeyAfterSpread = (e2.flags & (1 << JSXElementFlag.IsKeyAfterSpread)) !== 0;
    const childrenCount = e2.children.length;
    if (runtime === JSXRuntime.Classic || isKeyAfterSpread) {
      // Arguments to createElement()
      let args: Expr[] = [];
      args.push(tag);
      const numProps = e2.properties.length;
      if (numProps > 0) {
        // PropertyList = Vec<Property> is already arena-backed and the
        // JSX node is consumed; reuse in place.
        const old = e2.properties;
        e2.properties = NO_PROPERTYS;
        args.push(newExprEObject(p, new EObject(old, -1, false, false, false, -1), expr.loc));
      } else {
        args.push(newExprENull(p, expr.loc));
      }
      for (let i = 0; i < childrenCount; i++) {
        const child = e2.children[i];
        let arg: Expr = child;
        arg = visitExpr(p, arg);
        const data = arg.data;
        if (data.kind !== ExprTag.EMissing) args.push(arg);
      }
      let target: Expr;
      if (runtime === JSXRuntime.Classic) {
        target = jsxClassicMemberExpression(p, expr.loc, (jsx: Pragma): Fixed<Bytes> => jsx.factory);
      } else {
        // jsxStringsToMemberExpression(factory) must run
        // unconditionally before the runtime check; it has the side-effect of
        // findSymbol(loc, factory[0]) which records usage of the factory ident.
        // The full helper is Pragma-shape-blocked, so replicate the side-effect
        // for the Automatic + key-after-spread path and discard the result.
        const first = p.options.jsx.factory.length > 0 ? p.options.jsx.factory[0] : null;
        if (first !== null) {
          const name = first;
          findSymbol(p, expr.loc, name);
        }
        target = jsxImport(p, JSXImport.CreateElement, expr.loc);
      }
      // Call createElement()
      e = newExprECall(
        p,
        new ECall(
          target,
          fixedOf(args),
          NoOptionalChain.None,
          CallKind.AsPrinted,
          e2.closeTagLoc,
          !p.options.ignoreDceAnnotations && !p.options.jsx.sideEffects ? CallUnwrap.IfUnused : CallUnwrap.Never,
          true,
        ),
        expr.loc,
      );
      return e;
    }
    if (runtime === JSXRuntime.Automatic) {
      // --- These must be done in all cases --
      let maybeKeyValue: Expr | null;
      if (e2.keyPropIndex > -1) {
        const idx = e2.keyPropIndex >>> 0;
        const removed = e2.properties[idx];
        e2.properties = without(e2.properties, idx);
        maybeKeyValue = removed.value;
      } else {
        maybeKeyValue = null;
      }
      let lastChild: u32 = 0;
      for (let i = 0; i < childrenCount; i++) {
        let visited: Expr = e2.children[i];
        visited = visitExpr(p, visited);
        e2.children[lastChild] = visited;
        // if tree-shaking removes the element, we must also remove it here.
        const data = e2.children[lastChild].data;
        lastChild += data.kind !== ExprTag.EMissing ? 1 : 0;
      }
      e2.children = shortened(e2.children, lastChild);
      const childrenKey = newExprEString(p, EString.fromStatic(BYTES_CHILDREN), expr.loc);
      // Optimization: if the only non-child prop is a spread object
      // we can just pass the object as the first argument
      // this goes as deep as there are spreads
      // <div {{...{...{...{...foo}}}}} />
      // ->
      // <div {{...foo}} />
      // jsx("div", {...foo})
      let spreadObject: EObject | null = null;
      for (;;) {
        const properties: Fixed<Property> = spreadObject !== null ? spreadObject.properties : e2.properties;
        if (1 !== properties.length || properties[0].kind !== PropertyKind.Spread) break;
        const only = properties[0].value;
        const inner = only === null ? null : exprDataEObject(only.data);
        if (inner === null) break;
        spreadObject = inner;
      }
      let props: Property[];
      if (spreadObject !== null) {
        const object: EObject = spreadObject;
        let props2: Property[] = [];
        append(props2, object.properties);
        props = props2;
      } else {
        const old = e2.properties;
        e2.properties = NO_PROPERTYS;
        props = old.slice();
      }
      // Typescript defines static jsx as children.len > 1 or single spread
      // https://github.com/microsoft/TypeScript/blob/d4fbc9b57d9aa7d02faac9b1e9bb7b37c687f6e9/src/compiler/transformers/jsx.ts#L340
      let isStaticJsx = e2.children.length > 1;
      if (!isStaticJsx) {
        let holds = false;
        if (e2.children.length === 1) {
          const data = e2.children[0].data;
          if (data.kind === ExprTag.ESpread) holds = true;
        }
        isStaticJsx = holds;
      }
      if (isStaticJsx) {
        // Capture before `mem::take` zeroes `e_.children.len` (struct-literal
        // fields evaluate in written order; spec reads original len).
        const childrenSingleLine = e2.children.length < 2;
        const old = e2.children;
        e2.children = NO_EXPRS;
        props.push(
          new Property(
            null,
            PropertyKind.Normal,
            ENUM_SET_PROPERTY_NONE,
            null,
            NO_EXPRS,
            childrenKey,
            newExprEArray(p, new EArray(old, -1, childrenSingleLine, false, false, -1), e2.closeTagLoc),
            { kind: MetadataKind.MNone },
          ),
        );
      } else if (e2.children.length === 1) {
        props.push(
          new Property(null, PropertyKind.Normal, ENUM_SET_PROPERTY_NONE, null, NO_EXPRS, childrenKey, e2.children[0], {
            kind: MetadataKind.MNone,
          }),
        );
      }
      // Either:
      // jsxDEV(type, arguments, key, isStaticChildren, source, self)
      // jsx(type, arguments, key)
      const argsLen = p.options.jsx.development ? 6 : 2 + (maybeKeyValue !== null ? 1 : 0);
      let args: Expr[] = [];
      args.push(tag);
      args.push(newExprEObject(p, new EObject(fixedOf(props), -1, false, false, false, -1), expr.loc));
      if (maybeKeyValue !== null) {
        args.push(maybeKeyValue);
      } else if (p.options.jsx.development) {
        // if (maybeKey !== undefined)
        args.push(new Expr(expr.loc, { kind: ExprTag.EUndefined }));
      }
      if (p.options.jsx.development) {
        // is the return type of the first child an array?
        // It's dynamic
        // Else, it's static
        args.push(new Expr(expr.loc, { kind: ExprTag.EBoolean, value: isStaticJsx }));
        args.push(newExprEUndefined(p, expr.loc));
        args.push(new Expr(expr.loc, { kind: ExprTag.EThis }));
      }
      const jsxTarget = jsxImportAutomatic(p, expr.loc, isStaticJsx);
      e = newExprECall(
        p,
        new ECall(
          jsxTarget,
          fixedOf(args),
          NoOptionalChain.None,
          CallKind.AsPrinted,
          e2.closeTagLoc,
          !p.options.ignoreDceAnnotations && !p.options.jsx.sideEffects ? CallUnwrap.IfUnused : CallUnwrap.Never,
          true,
        ),
        expr.loc,
      );
      return e;
    }
    unreachable();
  }
  unreachable();
}

function eTemplate(p: P, e: Expr): Expr {
  const expr = e;
  let e2: ETemplate = exprDataETemplate(expr.data)!;
  let tag: TemplateTag | null = e2.tag;
  if (tag !== null) {
    tag = tag.withExpr(visitCallee(p, tag.expr, UsedAs.TemplateTag));
    e2.tag = tag;
  }
  // Visit the interpolation values before the macro dispatch below: its
  // early-return paths (dead code, macros disabled, node_modules, macro
  // failure) replace the whole expression without visiting the parts,
  // which would leave the scopes recorded during the parse pass for any
  // arrows/functions inside them unconsumed and trip "Scope mismatch
  // while visiting" on the next scope push. Mirrors e_call, which visits
  // its arguments before macro handling.
  // `Template.parts` is arena-owned.
  const items = e2.partsMut();
  for (let i = 0; i < items.length; i++) {
    const part = items[i];
    part.value = visitExpr(p, part.value);
  }
  const tag2 = e2.tag;
  if (tag2 !== null) {
    const tag3 = tag2.expr;
    const data = tag3.data;
    const ref =
      data.kind === ExprTag.EImportIdentifier
        ? data.value
        : data.kind === ExprTag.EDot
          ? data.value.target.data.kind === ExprTag.EIdentifier
            ? data.value.target.data.value
            : null
          : null;
    if (ref !== null && !p.options.features.isMacroRuntime) {
      const macroRefData = p.macro.refs.get(keyOfRef(ref));
      if (macroRefData !== null && !p.reportedStackOverflow) {
        ignoreUsage(p, ref);
        if (p.isControlFlowDead) {
          e = newExprEUndefined(p, tag3.loc);
          return e;
        }
        // this ordering incase someone wants to use a macro in a node_module conditionally
        if (p.options.features.noMacros) {
          p.log.errorAt(p.source, tag3.loc, "Macros are disabled");
          e = newExprEUndefined(p, tag3.loc);
          return e;
        }
        const reason = macroDeniedReason(p);
        if (reason !== null) {
          p.log.errorAt(p.source, expr.loc, display(reason));
          e = newExprEUndefined(p, expr.loc);
          return e;
        }
        p.macroCallCount++;
        const name = macroRefData.name !== null ? macroRefData.name : exprDataEDot(tag3.data)!.name;
        // We must visit it to convert inline_identifiers and record usage
        const it2 = attemptFailure(() => callMacro(p, macroRefData.importRecordId, expr, name));
        if (it2 instanceof ThrownFailure) return e;
        const data2 = it2.data;
        if (data2.kind !== ExprTag.ETemplate) {
          e = it2;
          e = visitExpr(p, e);
          return e;
        }
      }
    }
  }
  const call = callTagWithRawStrings(p, expr);
  if (call !== null) {
    e = call;
    return e;
  }
  // When mangling, inline string values into the template literal. Note that
  // it may no longer be a template literal after this point (it may turn into
  // a plain string literal instead).
  if (p.shouldFoldTypescriptConstantExpressions || p.options.features.inlining) {
    e = e2.fold(expr.loc);
    return e;
  }
  return e;
}

export function macroDeniedReason(p: P): Bytes | null {
  const path = p.source.path;
  if (path.isDependency())
    return BYTES_FOR_SPACE_SECURITY_SPACE_REASONS_2c_SPACE_MACROS_SPACE_CANNOT_SPACE_BE_SPACE_RUN_SPACE_FROM_SPACE_NODE_MODULES_DOT;
  if (startsWithText(path.text, "data:"))
    return BYTES_MACROS_SPACE_CANNOT_SPACE_BE_SPACE_RUN_SPACE_FROM_SPACE_A_SPACE_22_DATA_COLON_22_SPACE_URL_SPACE_MODULE_DOT;
  return null;
}

/** `` tag`é${x}` `` to `` tag(__rawTemplate(["é", ""])`\u00E9${0}`, x) ``. Escaped text would reach the tag in `strings.raw`. */
function callTagWithRawStrings(p: P, expr: Expr): Expr | null {
  "use noinline";
  if (!p.options.features.asciiOnly || !p.options.features.allowRuntime) return null;
  const found = exprDataETemplate(expr.data);
  if (found === null) return null;
  let template: ETemplate = found;
  const tag = template.tag;
  if (tag === null) return null;
  const head = template.head;
  if (head.kind !== TemplateContentsKind.Raw) return null;
  const head2 = head.value;
  const head3 = head2;
  let isAscii: boolean = isAllAscii(head3);
  const items = template.getParts();
  for (const part of items) {
    const tail = part.tail;
    if (tail.kind !== TemplateContentsKind.Raw) return null;
    const tail2 = tail.value;
    isAscii = isAscii && isAllAscii(tail2);
  }
  if (isAscii) return null;
  const count = template.getParts().length + 1;
  const raw: Expr[] = [];
  const args: Expr[] = [];
  raw.push(newExprEString(p, EString.init(head3), expr.loc));
  args.push(expr);
  const items2 = template.partsMut();
  for (let i = 0; i < items2.length; i++) {
    const part = items2[i];
    const tail = part.tail;
    if (tail.kind === TemplateContentsKind.Raw) {
      const tail2 = tail.value;
      raw.push(new Expr(part.tailLoc, { kind: ExprTag.EString, value: EString.init(tail2) }));
    }
    args.push(part.value);
    part.value = new Expr(part.value.loc, { kind: ExprTag.ENumber, value: 0 });
  }
  const raw2 = newExprEArray(p, new EArray(fixedOf(raw), -1, false, false, false, -1), expr.loc);
  template.tag = TemplateTag.create(callRuntime(p, expr.loc, BYTES___RAWTEMPLATE, fixedOf([raw2])));
  return newExprECall(p, new ECall(tag.expr, fixedOf(args), NoOptionalChain.None, tag.kind, -1, CallUnwrap.Never, false), expr.loc);
}
