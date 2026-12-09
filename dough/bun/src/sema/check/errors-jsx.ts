"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiBlank, isAsciiLower, isText } from "../../../rust/bytes.ts";
import { type Ref, USIZE_MAX, holdsFor, isSomeAnd, unreachable } from "../../../rust/core.ts";
import { allFrom, anyFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, mappedList, pinned, vecCopied, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { ch, letters, subarray } from "dough";
import {
  ELABORATE_JSX_COMPONENTS_TABLE,
  IterationUse,
  checkerUnion,
  filter,
  isArrayLike,
  isValidSpreadType,
  iterableTypes,
  precheckTypeNodes,
  symbolOfIdentifier,
  typeOfExpr,
  typeOfLiteralProp,
  typeOfSymbol,
} from "../../ahead.ts";
import { containsChar, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { u32Cmp } from "../../common/answers.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  type Atoms,
  Element,
  ElementClass,
  IntrinsicElements,
  KNOWN_Iterable,
  OfU32,
  React,
  type SemaAtom,
  atomIsNone,
  atomIsSome,
  children as atomChildren,
  empty,
} from "../atom.ts";
import { ParentKind, SYM_FLAGS_ALIAS, SYM_FLAGS_ENUM, SYM_FLAGS_VALUE, type ScopeId } from "../bind/index.ts";
import { moduleOptions, reportsNullChecks } from "./aot/compiled-file.ts";
import { earlyGrammarErrorAt } from "./aot/early-errors/sink.ts";
import {
  type CallLike,
  CallLikeKind,
  ExpectsReturn,
  ResolvedCall,
  checkWithInferenceContext,
  effectiveCallArguments,
  isContextSensitive,
  popResolvedMeanwhile,
  pushResolvedMeanwhile,
  resolveCall,
  resolvedSignature,
} from "./call.ts";
import { followCheck } from "./check-order.ts";
import { isNeverChecked } from "./check-source-file.ts";
import { findContextualNode, popContextualType, pushContextualType } from "./context.ts";
import { paramTypeAt, sigParams, sigReturn, typesFromNodes } from "./decl.ts";
import { onFailedToResolveSymbol, startOf } from "./errors.ts";
import { firstDeclarationOfLiteralMember } from "./errors-access.ts";
import { SpecifierSite, aliasesErrorAboutTypeOnly, resolveExternalModuleAt } from "./errors-aliases.ts";
import {
  bestMatchingType,
  checkExpressionForMutableLocationWithContextualType,
  elaborateElement,
  elaborateError,
  isExactOptionalPropertyMismatch,
} from "./errors-assign.ts";
import { endOfTypeArgumentList, isUntypedFunctionCall, reportCallResolution } from "./errors-call.ts";
import { onSuccessfullyResolvedSymbol } from "./errors-enums-names.ts";
import { isValidTypeOnlyAliasUseSite } from "./errors-names-and-exports.ts";
import { startOfType } from "./errors-type-nodes.ts";
import { checkTypeAssignableTo, checkTypeAssignableToEx, checkTypeRelatedToEx } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import {
  CHECK_MODE_SKIP_CONTEXT_SENSITIVE,
  type CheckMode,
  InferenceContextInfo,
  QueryKind,
  atoms as check_Atoms,
  checkerBound,
  checkerHir,
  data,
  endRecheck,
  equalsQuery,
  exprsByKind,
  globalRef,
  globalTypeOfArity,
  isAny,
  isArray,
  isErrorType,
  isInFlight,
  isUnion,
  numberLiteral,
  parts as check_Parts,
  removeMissingType,
  stringLiteral,
  suspendRecheck,
  tuple,
} from "./index.ts";
import { type Inference, infer, inferenceMapper } from "./infer.ts";
import {
  JsxNameKind,
  JsxReferenceKind,
  anySignature,
  isTupleLike,
  jsxAttributesType,
  jsxChildTypes,
  jsxChildrenPropertyName,
  jsxEffectiveFirstArgument,
  jsxElementTypeConstraint,
  jsxFragmentType,
  jsxIntrinsicAttributes,
  jsxIntrinsicSignature,
  jsxIntrinsicTagName,
  jsxOpeningLike,
  jsxReferenceKind,
  jsxType,
  typeOfIntrinsicTagSymbol,
  uninstantiatedJsxSignaturesOfType,
} from "./jsx.ts";
import { indexedAccess, indexedAccessIfAny } from "./mapped.ts";
import { Relation, hasEffectiveRestParameter, isAssignable, minArgumentCount, parameterCount, related } from "./relate.ts";
import { spanOfProp, spanOfSymbol } from "./related.ts";
import {
  apparentType as shapeApparentType,
  getPropertyOfType,
  memberName,
  propRef,
  propertyNameOfType,
  reduced,
  regularTypeOfObjectLiteral,
  signatures,
  tryMergeUnionOfObjectTypeAndEmptyObject,
} from "./shape.ts";
import {
  type Arg,
  ArgKind,
  type Reported,
  addDiagnostic,
  error,
  errorAt,
  grammarErrorAt,
  newDiagnostic,
  newDiagnosticChain,
} from "./sink.ts";
import { endInsideParentheses, endOfExpr, endOfJsxAttrName, endOfProp } from "./spans.ts";
import {
  BinOp,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  ExprTag,
  type JsxId,
  OfPropKey,
  type PropId,
  type PropKey,
  PropKind,
  type Span,
  SpecifierKind,
  SpecifierUse,
  arenaFewMapGet,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  isParenthesized,
  jsxExpressionAround,
  propIdFrom,
  typeNodeIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { type FileInInArena, type Node, exprIdToNode, propIdToNode } from "../node.ts";
import { type FileId, type Sym, jsxRuntimeOf, typeOnlyDeclarationIsExport } from "../program.ts";
import { JsxEmit, type Options, isJsxFileName } from "../resolve.ts";
import {
  ELEM_FLAGS_REQUIRED,
  type MapperId,
  PROP_FLAGS_OPTIONAL,
  type SigId,
  type SigParam,
  TYPE_ID_ANY,
  TYPE_ID_BLANK,
  TYPE_ID_ERROR,
  TYPE_ID_NEVER,
  TYPE_ID_NULL,
  TypeDataKind,
  type TypeId,
} from "../types.ts";
import { listDeref, sharedSortUnstableByKey } from "../util.ts";
import { parseIsolatedEntityName as semaVerifyParseIsolatedEntityName } from "../verify.ts";

export function checkJsx(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const list = hir.jsx;
  if ((list !== null ? list.all() : []).length === 0) return;
  const options = moduleOptions(self, file);
  const { jsx, noImplicitAny } = options;
  const atoms = check_Atoms(self);
  // `resolveImportsAndModuleAugmentations`: only `ScriptKindTSX` and `ScriptKindJSX` import it.
  const path = self.files.module(file).path.pretty;
  // The only atom it reads is one that the parser interned.
  const jsxRuntime = jsxRuntimeOf(options, hir, self.p.files.atoms);
  const runtime = jsxRuntime !== null && isJsxFileName(path) ? atoms.intern(jsxRuntime.bytes()) : null;
  // `getJsxNamespaceContainerForImplicitImport`: the JSX runtime module is imported implicitly, and must exist.
  const runtimeIsMissing = runtime !== null && self.files.moduleOfSpecifier(file, runtime) === null;
  const factory = jsxNamespace(options, check_Atoms(self), hir, false);
  const fragmentFactory = jsxNamespace(options, check_Atoms(self), hir, true);
  const namesFragmentFactory = !isText(atoms.bytes(fragmentFactory), "null");
  // `markJsxAliasReferenced`: an unresolved module is treated as if none were requested.
  const hasNoImports = runtime === null || runtimeIsMissing;
  const checksFactory = hasNoImports && jsx === JsxEmit.React;
  // `getJSXFragmentType`
  const checksFragmentType =
    hasNoImports && namesFragmentFactory && ((jsx as JsxEmit) === JsxEmit.React || options.jsxFragmentFactory.length !== 0);
  // Where tags are emitted unchanged, an enum doesn't qualify.
  const jsxEmit = jsx as JsxEmit;
  const meaning =
    jsxEmit === JsxEmit.Preserve || jsxEmit === JsxEmit.ReactNative ? (SYM_FLAGS_VALUE & ~SYM_FLAGS_ENUM) >>> 0 : SYM_FLAGS_VALUE;
  // `checkJsxFragment`: specifying a JSX factory requires specifying a fragment factory.
  const specifiesFactory = options.jsxFactory.length !== 0;
  const jsxEmit2 = jsx as JsxEmit;
  const lacksFragmentFactory =
    (jsxEmit2 === JsxEmit.React || jsxEmit2 === JsxEmit.ReactJsx || jsxEmit2 === JsxEmit.ReactJsxDev) &&
    (specifiesFactory || atomIsSome(hir.jsxPragmas.factory)) &&
    options.jsxFragmentFactory.length === 0 &&
    atomIsNone(hir.jsxPragmas.fragmentFactory);
  const elements = pinned(vecCopied(exprsByKind(self, file).of(ExprTag.Jsx)));
  elements.retain(given => {
    return bound.parentOfExpr(given).kind !== ParentKind.None;
  });
  sharedSortUnstableByKey<ExprId, u32>(elements.all(), given => hir.exprs[given].pos, u32Cmp);
  const firstJsxTagInFile = elements.length > 0 ? elements.room[0] : null;
  elements.retain(e => !bound.isUnchecked(e));
  // `getJsxNamespaceContainerForImplicitImport` of TypeScript 7.1. Whichever element triggers the error, it's
  // reported at `firstJSXTagInFile`, even if that tag is never checked.
  if (runtime !== null && firstJsxTagInFile !== null) {
    const kind = hir.exprs[firstJsxTagInFile].kind;
    if (kind.kind === ExprKindTag.Jsx) {
      const j = kind.value;
      if (elements.all().some(x => !isNeverChecked(self, hir.exprs[x].pos))) {
        // The error spans the whole element, or only the opening of a fragment.
        const list = hir.jsx;
        const hasClosingElement =
          exprIdIsSome((list !== null ? list.all() : [])[j].tag) && (hir.jsx !== null ? hir.jsx.all() : [])[j].closePos !== 0xffffffff;
        const end = hasClosingElement
          ? (hir.jsx !== null ? hir.jsx.all() : [])[j].end
          : (hir.jsx !== null ? hir.jsx.all() : [])[j].openingEnd;
        // `getJSXRuntimeImportSpecifier`. The loader added this specifier as a synthetic import. It has no import
        // clause and doesn't appear in the source text.
        const specifier = new SpecifierUse(
          /* spec */ runtime,
          /* pos */ 0xffffffff,
          SpecifierKind.Import,
          self.files.module(file).defaultMode,
        );
        const site = SpecifierSite.default();
        const location = hir.exprs[firstJsxTagInFile].pos;
        const since = self.reported.length;
        resolveExternalModuleAt(self, file, specifier, site, [file, location, end], 2875);
        for (let i = since; i < self.reported.length; i++) {
          const diagnostic = self.reported.room[i];
          diagnostic.byAnotherNode = true;
        }
      }
    }
  }
  // `getJSXFragmentType` reports once per file, on the fragment that's checked first. Fragments that the walk
  // doesn't reach come last, in source order.
  let firstFragment: ExprId | null = null as u32 | null;
  if (checksFragmentType) {
    const all = elements.all();
    const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
    for (const item of all) {
      const kind = hir.exprs[item].kind;
      if (kind.kind !== ExprKindTag.Jsx) continue;
      const j = kind.value;
      const list = hir.jsx;
      if (!exprIdIsNone((list !== null ? list.all() : [])[j].tag)) continue;
      vec.push(item);
    }
    let fragments = vec.all();
    const left = fragments;
    if (left.length > 0) fragments = subarray(left, 1);
    const inSourceOrder = left.length > 0 ? left[0] : null;
    const left2 = fragments;
    if (left2.length > 0) fragments = subarray(left2, 1);
    const isOnlyOne = left2.length === 0;
    if (!isOnlyOne) {
      followCheck(self, file, false, (given, given2, e, given3) => {
        const kind = hir.exprs[e].kind;
        let holds: boolean = false;
        if (kind.kind === ExprKindTag.Jsx) {
          const j = kind.value;
          const list = hir.jsx;
          if (exprIdIsNone((list !== null ? list.all() : [])[j].tag)) holds = true;
        }
        const isSought = holds && !bound.isUnchecked(e);
        firstFragment = isSought ? e : null;
        return isSought;
      });
    }
    firstFragment = firstFragment ?? inSourceOrder;
  }
  for (const e of elements.all()) {
    const kind = hir.exprs[e].kind as ExprKind;
    if (kind.kind !== ExprKindTag.Jsx) continue;
    const j = kind.value;
    const list = hir.jsx;
    const element = (list !== null ? list.all() : [])[j];
    const start = hir.exprs[e].pos;
    // End of the opening tag, which is all of a self-closing element.
    const end = element.openingEnd;
    if (exprIdIsSome(element.tag)) checkGrammarJsxElement(self, file, j);
    if ((jsx as JsxEmit) === JsxEmit.None) errorAt(self, [file, start, end], 17004, []);
    resolvedSignature(self, file, e);
    reportCallResolution(self, file, e);
    // `resolveName`, starting at `jsxFactoryLocation`: the tag name, or the opening fragment.
    const scope = arenaFewMapGet(bound.exprScope, e, u32Cmp) ?? 0;
    const sym = checksFactory ? self.files.resolveName(file, scope, factory, meaning) : undefined;
    const jsxFactorySym = sym !== undefined ? sym : null;
    const factoryIsMissing = checksFactory && jsxFactorySym === null;
    if (exprIdIsNone(element.tag)) {
      const providesFragmentType = checksFragmentType && firstFragment === e;
      const fragmentFactoryIsMissing =
        (checksFactory || providesFragmentType) &&
        namesFragmentFactory &&
        self.files.resolveName(file, scope, fragmentFactory, meaning) === null;
      if (checksFactory && fragmentFactoryIsMissing) {
        const nameNotFoundMessage = 2874 as u32;
        const location = jsxOpeningLike(self, file, e);
        onFailedToResolveSymbol(self, file, location, scope, fragmentFactory, meaning, nameNotFoundMessage);
      }
      if (factoryIsMissing) {
        const nameNotFoundMessage = 2874 as u32;
        const location = jsxOpeningLike(self, file, e);
        onFailedToResolveSymbol(self, file, location, scope, factory, meaning, nameNotFoundMessage);
      }
      if (providesFragmentType && fragmentFactoryIsMissing) {
        const nameNotFoundMessage = 2879 as u32;
        const location = jsxOpeningLike(self, file, e);
        onFailedToResolveSymbol(self, file, location, scope, fragmentFactory, meaning, nameNotFoundMessage);
      }
      if (providesFragmentType) {
        const result = self.files.resolveName(file, scope, fragmentFactory, meaning);
        if (result !== null) {
          const node = jsxOpeningLike(self, file, e);
          onSuccessfullyResolvedSymbol(self, file, node, scope, result, meaning);
        }
      }
      if (lacksFragmentFactory) errorAt(self, [file, start, endInsideParentheses(self, file, e)], specifiesFactory ? 17016 : 17017, []);
      const range = element.children.range();
      const ids = hir.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const child = exprIdFrom(ids[i]);
        checkJsxExpression(self, file, child);
      }
      continue;
    }
    if (factoryIsMissing) {
      const location = hir.node<ExprId>(element.tag, exprIdToNode);
      onFailedToResolveSymbol(self, file, location, scope, factory, meaning, 2874);
    }
    if (jsxFactorySym !== null) checkTypeOnlyJsxFactory(self, file, j, jsxFactorySym);
    const from = element.attrs.start;
    const end2 = (element.attrs.start + element.attrs.len) >>> 0;
    for (let i = from; i < end2; i++) {
      const p = propIdFrom(i);
      if (hir.props[p].kind !== PropKind.Spread) checkGrammarJsxExpression(self, file, hir.props[p].value);
    }
    const range = element.children.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    for (let i = rangeFrom; i < to; i++) {
      const child = exprIdFrom(ids[i]);
      checkJsxExpression(self, file, child);
    }
    checkExplicitChildrenAttribute(self, file, e, j);
    if (!areJsxAttributesNeverChecked(self, file, e)) checkSpreadOverrides(self, file, element.attrs);
    checkJsxComponent(self, file, e);
    // `checkJsxElementDeferred`: `getIntrinsicTagSymbol` of the opening element, then of the closing one, each
    // by its own name. A closing name that isn't intrinsic is an expression, checked like any other.
    const openingName = jsxIntrinsicTagName(self, file, element.tag);
    const closingName = exprIdIsSome(element.closeTag) ? jsxIntrinsicTagName(self, file, element.closeTag) : null;
    const all: Lasting<[u32 | null, u32, boolean][]> = [
      [openingName, start, false],
      [closingName, element.closePos, true],
    ];
    for (const [name, start, isClosing] of all) {
      if (name === null) continue;
      const at = isClosing ? element.end : end;
      const elements = jsxType(self, file, hir.node<ExprId>(e, exprIdToNode), IntrinsicElements);
      if (elements === null && noImplicitAny) {
        errorAt(self, [file, start, at], 7026, [{ kind: ArgKind.Bytes, value: letters("IntrinsicElements") }]);
      } else if (elements !== null && typeOfIntrinsicTagSymbol(self, elements, name) === null) {
        errorAt(self, [file, start, at], 2339, [
          { kind: ArgKind.Atom, value: name },
          { kind: ArgKind.Bytes, value: letters("JSX.IntrinsicElements") },
        ]);
      }
    }
  }
}

/**
 * `onSuccessfullyResolvedSymbol` for `result`, the first name of the factory, which `markJsxAliasReferenced`
 * resolved at the tag name of `j`: 1361, 1362. An opening fragment isn't an expression node, so it's a valid use
 * site.
 */
function checkTypeOnlyJsxFactory(self: Checker, file: FileId, j: JsxId, result: Sym): void {
  const hir = checkerHir(self, file);
  const files = self.files;
  const flags = files.flags(result);
  if ((flags & SYM_FLAGS_ALIAS) === 0 || (flags & SYM_FLAGS_VALUE) !== 0) return;
  const list = hir.jsx;
  const tag = (list !== null ? list.all() : [])[j].tag;
  if (isValidTypeOnlyAliasUseSite(hir, hir.node<ExprId>(tag, exprIdToNode))) return;
  const typeOnly = files.typeOnlyAliasDeclarationEx(result);
  if (typeOnly === null) return;
  const name = files.symbol(result).name;
  const isExport = typeOnlyDeclarationIsExport(typeOnly);
  aliasesErrorAboutTypeOnly(
    self,
    [file, hir.exprs[tag].pos, hir.exprs[tag].end],
    isExport ? 1362 : 1361,
    [{ kind: ArgKind.Atom, value: name }],
    [typeOnly, isExport],
    name,
  );
}

/**
 * `createJsxAttributesTypeFromAttributesProperty`: 2710 for `explicitlySpecifyChildrenAttribute`. `c.error`
 * reports it, so it isn't one of a candidate's errors, and every path of `resolveJsxOpeningLikeElement` checks the
 * attributes of an opening element.
 */
function checkExplicitChildrenAttribute(self: Checker, file: FileId, e: ExprId, j: JsxId): void {
  const hir = checkerHir(self, file);
  const list = hir.jsx;
  const jsx = (list !== null ? list.all() : [])[j];
  const childrenPropertyName = jsxChildrenPropertyName(self, file, hir.node<ExprId>(e, exprIdToNode));
  if (childrenPropertyName.kind !== JsxNameKind.Name) return;
  const name = childrenPropertyName.value;
  const fromStart = jsx.attrs.start;
  const end = (jsx.attrs.start + jsx.attrs.len) >>> 0;
  const jsxFrom = jsx.attrs.start;
  const end2 = (jsx.attrs.start + jsx.attrs.len) >>> 0;
  if (!(fromStart < end && jsxFrom < end2)) return;
  const first = propIdFrom(fromStart);
  const last = propIdFrom(end2 - 1 - 0);
  // `GetSemanticJsxChildren`
  const range = jsx.children.range();
  const all = hir.ids;
  const [rangeFrom, to] = range;
  if (
    allFrom(rangeFrom, to, i => {
      const child = exprIdFrom(all[i]);
      return hir.exprs[child].kind.kind === ExprKindTag.Missing;
    })
  ) {
    return;
  }
  let explicitlySpecifyChildrenAttribute: boolean = false;
  const from2 = jsx.attrs.start;
  const end3 = (jsx.attrs.start + jsx.attrs.len) >>> 0;
  for (let i = from2; i < end3; i++) {
    const p = propIdFrom(i);
    if (hir.props[p].kind !== PropKind.Spread) {
      const more = memberName(self, file, hir.props[p].key) === name;
      explicitlySpecifyChildrenAttribute ||= more;
      continue;
    }
    // `hasSpreadAnyType`
    const ty = typeOfExpr(self, file, hir.props[p].value);
    const ty2 = reduced(self, ty);
    if (isAny(self, ty2)) return;
  }
  if (explicitlySpecifyChildrenAttribute) {
    const attributes = hir.props[first].start;
    const attributes2 = hir.props[last].end;
    errorAt(self, [file, attributes, attributes2], 2710, [{ kind: ArgKind.Atom, value: name }]);
  }
}

/**
 * True if nothing checks the attributes of the element `e`. `chooseOverload` checks them for a candidate that
 * takes the type arguments. If there's none, `getCandidateForOverloadFailure` defers the node, and
 * `checkDeferredNode` continues to `resolveUntypedCall` for an opening element, but not for a self-closing one.
 * `reportCallResolutionErrors` reports at the type arguments only if `candidatesForArgumentError` is empty.
 */
export function areJsxAttributesNeverChecked(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Jsx) return false;
  const j = kind.value;
  const list = hir.jsx;
  const typeArgs = (list !== null ? list.all() : [])[j].typeArgs;
  const range = typeArgs.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return false;
  const first = typeNodeIdFrom(ids[rangeFrom]);
  const jsx = hir.jsx;
  if ((jsx !== null ? jsx.all() : [])[j].closePos !== 0xffffffff) return false;
  resolvedSignature(self, file, e);
  const fromStartOfType = startOfType(hir, first);
  const toEndOfTypeArgumentList = endOfTypeArgumentList(self, file, typeArgs);
  const reported = self.p.callDiagnostics.get(self.task, [file, e]);
  return reported !== null && reported.all().some(x => x.start >= fromStartOfType && x.start < toEndOfTypeArgumentList);
}

/** `checkGrammarJsxElement`. The call to `checkGrammarTypeArguments` isn't ported here. */
function checkGrammarJsxElement(self: Checker, file: FileId, j: JsxId): boolean {
  const hir = checkerHir(self, file);
  const list = hir.jsx;
  const jsx = (list !== null ? list.all() : [])[j];
  // `checkGrammarJsxName`: a namespaced name `a:b` is lowered to a string. `IsIntrinsicJsxName` tests the
  // namespace.
  const jsx2 = moduleOptions(self, file).jsx;
  if (jsx2 === JsxEmit.React || jsx2 === JsxEmit.ReactJsx || jsx2 === JsxEmit.ReactJsxDev) {
    const kind = hir.exprs[jsx.tag].kind;
    if (kind.kind === ExprKindTag.String) {
      const name = kind.value;
      const name2 = check_Atoms(self).bytes(name);
      const colon = indexOfCharUsize(name2, ch(":"));
      if (colon !== null && !(isAsciiLower(name2[0]) || containsChar(cut(name2, 0, colon), ch("-")))) {
        const tag = hir.exprs[jsx.tag];
        grammarErrorAt(self, [file, tag.pos, tag.end], 2639, []);
      }
    }
  }
  const seen = pinned(HashSet.default2<PropKey, typeof OfPropKey>(OfPropKey));
  const from = jsx.attrs.start;
  const end = (jsx.attrs.start + jsx.attrs.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = propIdFrom(i);
    const attr = hir.props[p];
    if (attr.kind === PropKind.Spread) continue;
    if (!seen.insert(attr.key)) return grammarErrorAt(self, [file, attr.pos, endOfJsxAttrName(self, file, p)], 17001, []);
    // The parser places the `Missing` of `name={}` at the `{`.
    if (exprIdIsSome(attr.value) && hir.exprs[attr.value].kind.kind === ExprKindTag.Missing) {
      return earlyGrammarErrorAt(self, [file, hir.exprs[attr.value].pos, attr.end], 17000, []);
    }
  }
  return false;
}

/** `checkGrammarJsxExpression` for an expression in braces. */
function checkGrammarJsxExpression(self: Checker, file: FileId, exprId: ExprId): boolean {
  const hir = checkerHir(self, file);
  const isCommaSequence =
    exprIdIsSome(exprId) &&
    !isParenthesized(hir, exprId) &&
    holdsFor(hir.exprs[exprId].kind, kind => kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma);
  return isCommaSequence && grammarErrorAt(self, [file, startOf(self, file, exprId), endOfExpr(self, file, exprId)], 18007, []);
}

/**
 * `checkJsxExpression` for a child. A tuple type isn't an array type. `t != c.anyType`: the error type is reported
 * too.
 */
function checkJsxExpression(self: Checker, file: FileId, child: ExprId): void {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[child].kind;
  if (kind.kind !== ExprKindTag.Spread) {
    checkGrammarJsxExpression(self, file, child);
    return;
  }
  const spread = kind.value;
  checkGrammarJsxExpression(self, file, spread);
  const ty = typeOfExpr(self, file, spread);
  if (ty !== TYPE_ID_ANY && !isArray(self, ty)) {
    const expressionAround = jsxExpressionAround(hir, child);
    if (expressionAround !== null) {
      const [brace, end] = expressionAround;
      errorAt(self, [file, brace, end], 2609, []);
    }
  }
}

/** `resolveJsxOpeningLikeElement` */
export function resolveJsxOpeningLikeElement(self: Checker, file: FileId, e: ExprId, j: JsxId): ResolvedCall {
  const hir = checkerHir(self, file);
  const list = hir.jsx;
  const jsx = (list !== null ? list.all() : [])[j];
  const isJsxOpenFragment = exprIdIsNone(jsx.tag);
  const errorNode: [FileId, u32, u32] = isJsxOpenFragment
    ? [file, hir.exprs[e].pos, jsx.openingEnd]
    : [file, hir.exprs[jsx.tag].pos, hir.exprs[jsx.tag].end];
  let exprTypes: TypeId;
  if (isJsxOpenFragment) {
    exprTypes = jsxFragmentType(self, file, e);
  } else {
    const name = jsxIntrinsicTagName(self, file, jsx.tag);
    if (name !== null) {
      const node = jsxOpeningLike(self, file, e);
      const attributes = jsxIntrinsicAttributes(self, file, node, name) ?? TYPE_ID_ERROR;
      const fakeSignature = jsxIntrinsicSignature(self, file, node, attributes);
      const paramType = jsxEffectiveFirstArgument(self, file, e, fakeSignature);
      // Same as `CallState.checksArgumentsOnce`.
      const isCheckedOnce =
        self.resolutionStart === self.stack.length &&
        self.stack.length > 0 &&
        equalsQuery(self.stack.room[self.stack.length - 1], { kind: QueryKind.Call, first: file, second: e });
      const source = checkJsxAttributesWithContextualType(self, file, e, paramType, null, 0, isCheckedOnce);
      const resolved = new ResolvedCall(fakeSignature, sigReturn(self, fakeSignature));
      // As in `resolveCall`: expressions checked only to produce an error use the signature.
      pushResolvedMeanwhile(self, file, e, resolved, true);
      checkJsxAttributesRelatedTo(self, file, e, source, attributes, Relation.Assignable, errorNode);
      popResolvedMeanwhile(self);
      const range = jsx.typeArgs.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      if (rangeFrom < to) {
        const first = typeNodeIdFrom(ids[rangeFrom]);
        const end = endOfTypeArgumentList(self, file, jsx.typeArgs);
        const args: Arg = { kind: ArgKind.Number, value: 0 };
        const args2: Arg = { kind: ArgKind.Number, value: jsx.typeArgs.len };
        errorAt(self, [file, startOfType(hir, first), end], 2558, [args, args2]);
      }
      return resolved;
    }
    exprTypes = typeOfExpr(self, file, jsx.tag);
  }
  const apparentType = shapeApparentType(self, exprTypes);
  if (isErrorType(self, apparentType)) {
    const ret = TYPE_ID_ERROR;
    // `resolveUntypedCall`, `resolveErrorCall`: the attributes are checked regardless of how the tag resolves.
    if (!isJsxOpenFragment) jsxAttributesType(self, file, e);
    return new ResolvedCall(null, ret);
  }
  const signatures = uninstantiatedJsxSignaturesOfType(self, file, exprTypes, e);
  if (signatures === null) {
    const ret = TYPE_ID_BLANK;
    if (!isJsxOpenFragment) jsxAttributesType(self, file, e);
    return new ResolvedCall(null, ret);
  }
  if (isUntypedFunctionCall(self, exprTypes, apparentType, signatures.length, 0)) {
    const ret = TYPE_ID_ANY as u32;
    if (!isJsxOpenFragment) jsxAttributesType(self, file, e);
    return new ResolvedCall(null, ret);
  }
  if (signatures.length === 0) {
    const text: Arg = { kind: ArgKind.Bytes, value: errorsJsxTextOf(hir, errorNode[1], errorNode[2]) };
    errorAt(self, errorNode, 2604, [text]);
    const ret = TYPE_ID_ERROR as u32;
    if (!isJsxOpenFragment) jsxAttributesType(self, file, e);
    return new ResolvedCall(null, ret);
  }
  precheckTypeNodes(self, file, jsx.typeArgs);
  const typeArgs = pinned(typesFromNodes(self, file, jsx.typeArgs));
  const node: CallLike = { kind: CallLikeKind.Jsx, value: j };
  const args = pinned(effectiveCallArguments(self, file, e, node));
  return resolveCall(self, file, e, node, signatures.all(), typeArgs.all(), args.all(), null, ExpectsReturn.Yes, null);
}

/** `getContextualJsxElementAttributesType` */
export function contextualJsxElementAttributesType(self: Checker, file: FileId, e: ExprId): TypeId | null {
  // `getContextualTypeForJsxExpression`: a child of a fragment has no contextual type.
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Jsx) return null;
  const j = kind.value;
  const list = hir.jsx;
  if (exprIdIsNone((list !== null ? list.all() : [])[j].tag)) return null;
  const info = findContextualNode(self, file, e, true);
  if (info !== null) return info.t;
  // `getContextualTypeForArgumentAtIndex`: `resolvingSignature` isn't resolved again. That state belongs to this
  // checker, so it's read from its own query stack. Like `anySignature` and `unknownSignature`, it has no
  // parameters.
  if (
    !self.resolvedMeanwhile.all().some(x => x.file === file && x.call === e) &&
    isInFlight(self, { kind: QueryKind.Call, first: file, second: e })
  ) {
    const signature = anySignature(self);
    return jsxEffectiveFirstArgument(self, file, e, signature);
  }
  // Cache: queried once per attribute and per child.
  const cached = self.p.jsxAttributesTypes.get(self.task, [file, j]);
  if (cached !== null) return cached;
  const resolved = resolvedSignature(self, file, e).sig;
  const signature = resolved ?? anySignature(self);
  const ty = jsxEffectiveFirstArgument(self, file, e, signature);
  // Cacheable only if computed from the cached signature.
  const get2U32 = self.p.calls.lookUp(self.task, [file, e]);
  if (get2U32 !== undefined && get2U32 === resolved) self.p.jsxAttributesTypes.insert(self.task, [file, j], ty);
  return ty;
}

/** `isContextSensitive` for `JsxAttributes`. A fragment has none. */
export function isJsxAttributesContextSensitive(checker: Checker, file: FileId, j: JsxId): boolean {
  const hir = checkerHir(checker, file);
  // There's no case for a `JsxSpreadAttribute`.
  const list = hir.jsx;
  const self = (list !== null ? list.all() : [])[j].attrs;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  // `JsxExpression`, which includes `{...x}`.
  const jsx = hir.jsx;
  const pair = (jsx !== null ? jsx.all() : [])[j].children.range();
  const all = hir.ids;
  const [pairFrom, to] = pair;
  const list2 = hir.jsx;
  if (!exprIdIsSome((list2 !== null ? list2.all() : [])[j].tag)) return false;
  let found: boolean = false;
  outer: {
    for (let i = from; i < end; i++) {
      const item = propIdFrom(i);
      if (hir.props[item].kind === PropKind.Spread) continue;
      const exprId = hir.props[item].value;
      if (!exprIdIsSome(exprId)) continue;
      if (isContextSensitive(checker, file, exprId)) {
        found = true;
        break outer;
      }
    }
    for (let i = pairFrom; i < to; i++) {
      const child = exprIdFrom(all[i]);
      const kind = hir.exprs[child].kind;
      const exprId = kind.kind === ExprKindTag.Spread ? kind.value : child;
      if (isContextSensitive(checker, file, exprId)) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

/** `inferJsxTypeArguments` */
export function inferJsxTypeArguments(
  self: Checker,
  file: FileId,
  e: ExprId,
  signature: SigId,
  checkMode: CheckMode,
  context: Pinned<Inference>,
): MapperId {
  const paramType = jsxEffectiveFirstArgument(self, file, e, signature);
  const checkAttrType = checkJsxAttributesWithContextualType(self, file, e, paramType, context, checkMode, false);
  infer(self, context, checkAttrType, paramType, 0);
  return inferenceMapper(self, context);
}

/**
 * `checkExpressionWithContextualType(node.Attributes(), ..)`. `getContextNode`: it's pushed for the element, "so
 * it encompasses the attributes and the children". `isCheckedOnce` is FOR SPEED, see
 * `CallState.checksArgumentsOnce` and `cachedArgTypeForParam`.
 */
function checkJsxAttributesWithContextualType(
  checker: Checker,
  file: FileId,
  e: ExprId,
  contextualType: TypeId,
  inferenceContext: Pinned<Inference> | null,
  checkMode: CheckMode,
  isCheckedOnce: boolean,
): TypeId {
  pushContextualType(checker, file, e, contextualType, false);
  let ty: TypeId;
  if (isCheckedOnce) {
    checker.inferenceContexts.push(new InferenceContextInfo(file, e, null));
    const outer = suspendRecheck(checker);
    // `checkJsxAttribute`: each is checked immediately, while its contextual type is pushed. Here they're
    // evaluated lazily when they're read, which is after the pop.
    const hir = checkerHir(checker, file);
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Jsx) {
      const j = kind.value;
      const list = hir.jsx;
      const self = (list !== null ? list.all() : [])[j].attrs;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      for (let i = from; i < end; i++) {
        const p = propIdFrom(i);
        if (hir.props[p].kind !== PropKind.Spread) typeOfLiteralProp(checker, file, p);
      }
    }
    const ty2 = jsxAttributesType(checker, file, e);
    endRecheck(checker, outer);
    if (checker.inferenceContexts.length > 0) checker.inferenceContexts.pop();
    ty = ty2;
  } else {
    ty = checkWithInferenceContext(checker, file, e, contextualType, inferenceContext, checkMode, (c, given) =>
      jsxAttributesType(c, file, e),
    );
  }
  popContextualType(checker);
  return ty;
}

/** `checkApplicableSignatureForJsxCallLikeElement` */
export function checkApplicableSignatureForJsxCallLikeElement(
  self: Checker,
  file: FileId,
  e: ExprId,
  signature: SigId,
  relation: Relation,
  checkMode: CheckMode,
  isCheckedOnce: boolean,
  report: Ref<usize> | null,
): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Jsx) return true;
  const j = kind.value;
  const list = hir.jsx;
  const tag = (list !== null ? list.all() : [])[j].tag;
  const paramType = jsxEffectiveFirstArgument(self, file, e, signature);
  const attributesType = exprIdIsNone(tag)
    ? jsxAttributesType(self, file, e)
    : checkJsxAttributesWithContextualType(self, file, e, paramType, null, checkMode, isCheckedOnce);
  const checkAttributesType =
    (checkMode & CHECK_MODE_SKIP_CONTEXT_SENSITIVE) === CHECK_MODE_SKIP_CONTEXT_SENSITIVE
      ? regularTypeOfObjectLiteral(self, attributesType)
      : attributesType;
  if (report !== null) report.value = self.reported.length;
  const errorNode: [FileId, u32, u32] = exprIdIsNone(tag)
    ? [file, hir.exprs[e].pos, (hir.jsx !== null ? hir.jsx.all() : [])[j].openingEnd]
    : [file, hir.exprs[tag].pos, hir.exprs[tag].end];
  if (exprIdIsSome(tag) && jsxIntrinsicTagName(self, file, tag) === null) {
    const tagExpectsTooManyArguments = jsxTagExpectsTooManyArguments(self, file, e);
    if (tagExpectsTooManyArguments !== null) {
      const [least, factory, most] = tagExpectsTooManyArguments;
      if (report === null) return false;
      // `entityNameToString`
      const name = pinned(Buf.of(errorsJsxTextOf(hir, errorNode[1], errorNode[2])));
      name.retain(c => !isAsciiBlank(c));
      const least2: Arg = { kind: ArgKind.Number, value: least };
      const most2: Arg = { kind: ArgKind.Number, value: most };
      const args: Arg = { kind: ArgKind.Bytes, value: name.bytes() };
      const args2: Arg = { kind: ArgKind.Bytes, value: factory.bytes() };
      const diagnostic = pinned(newDiagnostic(self, errorNode, 6229, [args, least2, args2, most2]));
      // `getSymbolAtLocation(tagName).ValueDeclaration`
      const kind = fileInCheckedKind(hir, tag);
      let declared: [FileId, u32, u32] | null;
      if (kind.kind === ExprKindTag.Ident) {
        const name = kind.value;
        const sym = symbolOfIdentifier(self, file, tag, name);
        const sym2 = sym !== null && (self.files.flags(sym) & SYM_FLAGS_VALUE) !== 0 ? sym : null;
        declared = sym2 !== null ? spanOfSymbol(self, sym2) : null;
      } else if (kind.kind === ExprKindTag.Dot) {
        const { obj, name } = kind;
        const object = typeOfExpr(self, file, obj);
        const object2 = shapeApparentType(self, object);
        const prop = propRef(self, object2, name);
        declared = prop !== null ? spanOfProp(self, prop[0]) : null;
      } else {
        declared = null;
      }
      if (declared !== null) {
        const declared2 = declared as [u32, u32, u32];
        diagnostic.addRelatedInfo(newDiagnostic(self, declared2, 2728, [args]));
      }
      addDiagnostic(self, diagnostic);
      return false;
    }
  }
  const errorNode2: [FileId, u32, u32] | null = report !== null ? errorNode : null;
  return checkJsxAttributesRelatedTo(self, file, e, checkAttributesType, paramType, relation, errorNode2);
}

/**
 * `checkTypeRelatedToAndOptionallyElaborate(source, target, relation, errorNode, node.Attributes(), ..)` for the
 * element `e`. When undecided they're treated as related, except in the subtype pass.
 */
function checkJsxAttributesRelatedTo(
  self: Checker,
  file: FileId,
  e: ExprId,
  source: TypeId,
  target: TypeId,
  relation: Relation,
  errorNode: [FileId, u32, u32] | null,
): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Jsx) return true;
  const j = kind.value;
  if (related(self, source, target, relation)) return true;
  // `elaborateError`: a fragment has no attributes to elaborate into.
  const holds =
    errorNode !== null &&
    (exprIdIsNone((hir.jsx !== null ? hir.jsx.all() : [])[j].tag) ||
      isOrHasGenericConditional(self, target) ||
      !elaborateJsxComponents(self, file, e, source, target));
  if (holds) return checkTypeRelatedToEx(self, source, target, relation, errorNode, null, null);
  return false;
}

/** `isOrHasGenericConditional` */
export function isOrHasGenericConditional(self: Checker, t: TypeId): boolean {
  const data2 = data(self, t);
  if (data2.it.kind === TypeDataKind.Cond) return true;
  if (data2.it.kind === TypeDataKind.Intersection) {
    const types = data2.it.value;
    return types.some(x => isOrHasGenericConditional(self, x));
  }
  return false;
}

/**
 * `checkTagNameDoesNotExpectTooManyArguments`: checks whether every call signature of the tag of `e` requires more
 * arguments than the JSX factory passes to a function it receives. If so, returns the smallest required count, the
 * factory, and the largest count it passes.
 */
function jsxTagExpectsTooManyArguments(self: Checker, file: FileId, e: ExprId): [usize, Pinned<Buf>, usize] | null {
  const hir = checkerHir(self, file);
  const files = self.files;
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Jsx) return null;
  const j = kind.value;
  // An implicitly imported factory is assumed to be compatible.
  const jsxRuntime = files.jsxRuntime(file);
  if (jsxRuntime !== null && files.moduleOfSpecifier(file, jsxRuntime) !== null) return null;
  const list = hir.jsx;
  const tagType = typeOfExpr(self, file, (list !== null ? list.all() : [])[j].tag);
  const ways = signatures(self, tagType, false);
  if (listDeref<SigId>(ways).length === 0) return null;
  const names = pinned(jsxFactoryEntity(moduleOptions(self, file), check_Atoms(self), hir, true));
  const scope = arenaFewMapGet<ExprId, ScopeId>(checkerBound(self, file).exprScope, e, u32Cmp) ?? 0;
  const entity = files.resolveEntity(file, scope, names.all(), SYM_FLAGS_VALUE);
  const factory = entity !== null ? files.resolveAliasIfNeeded(entity) : null;
  if (factory === null) return null;
  const factoryType = typeOfSymbol(self, factory);
  // The largest argument count with which any function accepted as the first argument is called. `null` if no
  // function is accepted there.
  let most: usize | null = null;
  for (const sig of listDeref<SigId>(signatures(self, factoryType, false))) {
    const params = sigParams(self, sig);
    const first = paramTypeAt(self, listDeref<SigParam>(params), 0) ?? TYPE_ID_ANY;
    for (const callbackSig of listDeref<SigId>(signatures(self, first, false))) {
      const params = sigParams(self, callbackSig);
      if (hasEffectiveRestParameter(self, listDeref<SigParam>(params))) return null;
      most = Math.max(most ?? 0, parameterCount(self, listDeref<SigParam>(params)));
    }
  }
  if (most === null) return null;
  let least: usize = USIZE_MAX;
  for (const sig of listDeref<SigId>(ways)) {
    const params = sigParams(self, sig);
    least = Math.min(least, minArgumentCount(self, listDeref<SigParam>(params)));
  }
  if (least <= most) return null;
  const factory2 = mappedList<u32, Bytes>(names.all(), item => check_Atoms(self).bytes(item));
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of factory2.all()) {
    if (!isFirst) buf.push(ch("."));
    isFirst = false;
    buf.add(item);
  }
  return [least, buf, most];
}

/** `elaborateJsxComponents` */
function elaborateJsxComponents(checker: Checker, file: FileId, e: ExprId, source: TypeId, target: TypeId): boolean {
  const hir = checkerHir(checker, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Jsx) return false;
  const j = kind.value;
  let reported: boolean = false;
  const list = hir.jsx;
  const self = (list !== null ? list.all() : [])[j].attrs;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = propIdFrom(i);
    const prop = hir.props[p];
    if (prop.kind === PropKind.Spread) continue;
    const name = memberName(checker, file, prop.key);
    if (name === null) continue;
    if (containsChar(check_Atoms(checker).bytes(name), ch("-"))) continue;
    const at = prop.pos;
    const at2 = endOfJsxAttrName(checker, file, p);
    const diags = pinned(new Records<Reported>());
    const output = diags as Pinned<Records<Reported>> | null;
    const nameType = stringLiteral(checker, name, false);
    const more = elaborateElement(checker, source, target, [file, at, at2], prop.value, false, nameType, null, output);
    reported ||= more;
    // `elaborateDidYouMeanToCallOrConstruct` runs on the braces around the value before it runs on the value.
    // So its diagnostic, the only one at the start of the value, is reported at the start of the braces.
    const exprId = exprIdSome(prop.value);
    const value = exprId !== null ? startOf(checker, file, exprId) : null;
    const some2 = exprIdSome(prop.value);
    const braces = some2 !== null ? jsxExpressionAround(hir, some2) : null;
    for (const diag of diags.all()) {
      if (braces !== null) {
        const [brace, end] = braces;
        if (value === diag.start) {
          diag.start = brace;
          diag.end = end;
          for (const item of diag.relatedInformation.all()) {
            if ((item.code === 6212 || item.code === 6213) && value === item.start) {
              item.start = brace;
              item.end = end;
            }
          }
        }
      }
      addDiagnostic(checker, diag);
    }
  }
  // `IsJsxOpeningElement(node.Parent)`
  const jsx = hir.jsx;
  if ((jsx !== null ? jsx.all() : [])[j].closePos === 0xffffffff) return reported;
  const childrenPropertyName = jsxChildrenPropertyName(checker, file, hir.node<ExprId>(e, exprIdToNode));
  let childrenPropName: SemaAtom;
  switch (childrenPropertyName.kind) {
    case JsxNameKind.Name:
      childrenPropName = childrenPropertyName.value;
      break;
    case JsxNameKind.Missing:
      childrenPropName = atomChildren;
      break;
    case JsxNameKind.Empty:
      childrenPropName = empty;
      break;
  }
  const nameType = stringLiteral(checker, childrenPropName, false);
  const childrenTargetType = indexedAccess(checker, target, nameType);
  // `GetSemanticJsxChildren`
  const list2 = hir.jsx;
  const pair = (list2 !== null ? list2.all() : [])[j].children.range();
  const all = hir.ids;
  const [pairFrom, to] = pair;
  let left = subarray(all, pairFrom, to);
  let found: u32 | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const child = left2[0];
    if (hir.exprs[child].kind.kind === ExprKindTag.Missing) continue;
    found = child;
    break;
  }
  const child = found;
  if (child === null) return reported;
  let found2: u32 | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const child = left2[0];
    if (hir.exprs[child].kind.kind === ExprKindTag.Missing) continue;
    found2 = child;
    break;
  }
  const moreThanOneRealChildren = found2 !== null;
  // `getGlobalIterableType() != emptyGenericType`. If there's no such `Iterable`, a list is an array-like or
  // tuple-like type.
  const hasIterable = globalTypeOfArity(checker, KNOWN_Iterable, 3) !== null;
  const anyIterable = globalRef(checker, KNOWN_Iterable, ELABORATE_JSX_COMPONENTS_TABLE);
  const arrayLikeTargetParts = filter(checker, childrenTargetType, (c, t) =>
    hasIterable ? isAssignable(c, t, anyIterable) : isArrayLike(c, t) || isTupleLike(c, t),
  );
  const nonArrayLikeTargetParts = filter(
    checker,
    childrenTargetType,
    (c, t) => !(hasIterable ? isAssignable(c, t, anyIterable) : isArrayLike(c, t) || isTupleLike(c, t)),
  );
  let arityMismatch: u32;
  if (moreThanOneRealChildren) {
    if (arrayLikeTargetParts !== TYPE_ID_NEVER) {
      const childTypes = jsxChildTypes(checker, file, e).all();
      const childTypes2 = pinned(new Vec<u32>());
      childTypes2.reserve(childTypes.length);
      for (const childType of childTypes) childTypes2.push(childType[1]);
      const flags = pinned(vecOf(filled<Wide>(childTypes2.length, ELEM_FLAGS_REQUIRED)));
      const realSource = tuple(checker, childTypes2.all(), flags.all(), false);
      const children = pinned(generateJsxChildren(checker, file, j));
      const elaborated = elaborateIterableOrArrayLikeTargetElementwise(checker, file, e, children.all(), realSource, arrayLikeTargetParts, [
        childrenPropName,
        childrenTargetType,
      ]);
      return elaborated || reported;
    }
    arityMismatch = 2746;
  } else {
    if (nonArrayLikeTargetParts !== TYPE_ID_NEVER) {
      const element = getElaborationElementForJsxChild(hir, child, nameType);
      const at = element.errorNode;
      const [prop, atProp] = at;
      const next = element.innerExpression;
      const diags = pinned(new Records<Reported>());
      const output = element.isText ? diags : null;
      const elaborated = elaborateElement(checker, source, target, [file, prop, atProp], next, false, nameType, null, output);
      // `diagnosticFactory`: the diagnostic about text replaces the one about the two types.
      for (const diag of diags.all()) {
        const diagnostic = pinned(invalidTextualChildDiagnostic(checker, file, e, at, [childrenPropName, childrenTargetType]));
        diagnostic.relatedInformation.become(diag.relatedInformation.moved());
        addDiagnostic(checker, diagnostic);
      }
      return elaborated || reported;
    }
    arityMismatch = 2745;
  }
  const childrenSourceType = indexedAccess(checker, source, nameType);
  if (isAssignable(checker, childrenSourceType, childrenTargetType)) return reported;
  const list3 = hir.jsx;
  const id = (list3 !== null ? list3.all() : [])[j].tag;
  const tag = hir.exprs[id];
  const args: Arg = { kind: ArgKind.Atom, value: childrenPropName };
  const args2: Arg = { kind: ArgKind.Type, value: childrenTargetType };
  const diagnostic = pinned(newDiagnostic(checker, [file, tag.pos, tag.end], arityMismatch, [args, args2]));
  // `c.error` reports it on its own, and `reportDiagnostic` among the candidate's errors.
  if (checker.callResolutionErrors === null) checker.callResolutionErrors = new Records<Reported>();
  checker.callResolutionErrors!.push(diagnostic.clone());
  addDiagnostic(checker, diagnostic);
  return true;
}

/**
 * `getInvalidTextualChildDiagnostic` for the text from `start` to `end` in the element `e`. `expected` is the name
 * of the children attribute and the type the tag accepts for it.
 */
function invalidTextualChildDiagnostic(self: Checker, file: FileId, e: ExprId, given: [u32, u32], expected: [SemaAtom, TypeId]): Reported {
  const [start, end] = given;
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Jsx) unreachable();
  const j = kind.value;
  const list = hir.jsx;
  const id = (list !== null ? list.all() : [])[j].tag;
  const pos = hir.exprs[id].pos;
  const jsx = hir.jsx;
  const id2 = (jsx !== null ? jsx.all() : [])[j].tag;
  const tag = errorsJsxTextOf(hir, pos, hir.exprs[id2].end);
  const args: Arg = { kind: ArgKind.Bytes, value: tag };
  const args2: Arg = { kind: ArgKind.Atom, value: expected[0] };
  const args3: Arg = { kind: ArgKind.Type, value: expected[1] };
  return newDiagnostic(self, [file, start, end], 2747, [args, args2, args3]);
}

/** `generateJsxChildren`. Whitespace-only text, which raises `memberOffset`, isn't stored among the children. */
function generateJsxChildren(self: Checker, file: FileId, j: JsxId): Vec<JsxElaborationElement> {
  const hir = checkerHir(self, file);
  const list = hir.jsx;
  const pair = (list !== null ? list.all() : [])[j].children.range();
  const all = hir.ids;
  const [from, to] = pair;
  const count = to - from;
  const vec = pinned(new Vec<JsxElaborationElement>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) {
    const child = exprIdFrom(all[from + i]);
    const nameType = numberLiteral(self, i, false);
    vec.push(getElaborationElementForJsxChild(hir, child, nameType));
  }
  return vec.moved();
}

/**
 * `elaborateIterableOrArrayLikeTargetElementwise` for the children of `e`. `expected` is the name of the children
 * attribute and the whole type the tag accepts for it.
 */
function elaborateIterableOrArrayLikeTargetElementwise(
  self: Checker,
  file: FileId,
  e: ExprId,
  iterator: Lasting<JsxElaborationElement[]>,
  source: TypeId,
  target: TypeId,
  expected: [SemaAtom, TypeId],
): boolean {
  // `isArrayOrTupleLikeType`
  const arrays = filter(self, target, (c, t) => isArrayLike(c, t) || isTupleLike(c, t));
  const iterables = filter(self, target, (c, t) => !(isArrayLike(c, t) || isTupleLike(c, t)));
  // `getIterationTypeOfIterable`
  const iterationType =
    iterables === TYPE_ID_NEVER || isAny(self, iterables) ? null : iterableTypes(self, iterables, IterationUse.ForOf, null).y;
  let reportedError: boolean = false;
  for (const element of iterator) {
    const { innerExpression: next, nameType } = element;
    const prop = element.errorNode[0];
    const elementProp = element.errorNode[1];
    let targetIndexedPropType: TypeId | null;
    if (arrays === TYPE_ID_NEVER) {
      targetIndexedPropType = null;
    } else {
      const t = getBestMatchIndexedAccessTypeOrUndefined(self, source, arrays, nameType);
      const typeId = t !== null ? (data(self, t).it.kind !== TypeDataKind.IndexedAccess ? t : null) : null;
      targetIndexedPropType = typeId;
    }
    let targetPropType: TypeId;
    if (iterationType !== null && targetIndexedPropType !== null) {
      targetPropType = checkerUnion(self, [iterationType, targetIndexedPropType]);
    } else if ((iterationType !== null && targetIndexedPropType === null) || (iterationType === null && targetIndexedPropType !== null)) {
      const a =
        iterationType !== null && targetIndexedPropType === null
          ? iterationType
          : iterationType === null && targetIndexedPropType !== null
            ? targetIndexedPropType
            : unreachable();
      targetPropType = a;
    } else {
      continue;
    }
    const sourcePropType = indexedAccessIfAny(self, source, nameType);
    if (sourcePropType === null) continue;
    if (isAssignable(self, sourcePropType, targetPropType)) continue;
    reportedError = true;
    if (exprIdIsSome(next) && elaborateError(self, file, next, false, sourcePropType, targetPropType, null, null)) continue;
    const specificSource = exprIdIsSome(next)
      ? checkExpressionForMutableLocationWithContextualType(self, file, next, sourcePropType)
      : sourcePropType;
    if (element.isText) {
      const diagnostic = pinned(invalidTextualChildDiagnostic(self, file, e, element.errorNode, expected));
      addDiagnostic(self, diagnostic);
    } else if (isExactOptionalPropertyMismatch(self, specificSource, targetPropType)) {
      const args: Arg = { kind: ArgKind.Type, value: specificSource };
      const args2: Arg = { kind: ArgKind.Type, value: targetPropType };
      errorAt(self, [file, prop, elementProp], 2412, [args, args2]);
    } else {
      const propName = propertyNameOfType(self, nameType);
      const prop2 = propName !== null ? getPropertyOfType(self, arrays, propName) : null;
      const targetIsOptional = prop2 !== null && (prop2[0].flags & PROP_FLAGS_OPTIONAL) !== 0;
      const prop3 = propName !== null ? getPropertyOfType(self, source, propName) : null;
      const sourceIsOptional = prop3 !== null && (prop3[0].flags & PROP_FLAGS_OPTIONAL) !== 0;
      const targetPropType2 = removeMissingType(self, targetPropType, targetIsOptional);
      const sourcePropType2 = removeMissingType(self, sourcePropType, targetIsOptional && sourceIsOptional);
      const at: [FileId, u32, u32] | null = [file, prop, elementProp];
      if (checkTypeAssignableTo(self, specificSource, targetPropType2, at, null) && specificSource !== sourcePropType2)
        checkTypeAssignableTo(self, sourcePropType2, targetPropType2, at, null);
    }
  }
  return reportedError;
}

/** `getBestMatchIndexedAccessTypeOrUndefined` */
export function getBestMatchIndexedAccessTypeOrUndefined(self: Checker, source: TypeId, target: TypeId, nameType: TypeId): TypeId | null {
  const idx = indexedAccessIfAny(self, target, nameType);
  if (idx !== null) return idx;
  if (!isUnion(self, target)) return null;
  const best = bestMatchingType(self, source, target, (c, s, t) => isAssignable(c, s, t));
  if (best === null) return null;
  return indexedAccessIfAny(self, best, nameType);
}

/** `checkSpreadPropOverrides`: 2783 for a property that a later spread overwrites. */
export function checkSpreadOverrides(self: Checker, file: FileId, props: Span<PropId>): void {
  const hir = checkerHir(self, file);
  if (!reportsNullChecks(self, file)) return;
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  if (!anyFrom(from, end, i => hir.props[propIdFrom(i)].kind === PropKind.Spread)) return;
  // `allPropertiesTable`, which excludes accessors: `prop.Name` and `prop.ValueDeclaration`, which is that of the
  // symbol that all declarations of the name share.
  const explicitProps = pinned(new Vec<[u32, u32] | null>());
  const places = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
  const fromStart = props.start;
  const end2 = (props.start + props.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const p = propIdFrom(i);
    const prop = hir.props[p];
    if (prop.kind !== PropKind.Spread) {
      const kind = prop.kind as PropKind;
      if (kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Method) {
        const name = memberName(self, file, prop.key);
        if (name !== null) {
          const valueDeclaration = firstDeclarationOfLiteralMember(self, file, p);
          const earlier = places.insert(name, explicitProps.length);
          if (earlier !== null) explicitProps.room[earlier] = null as [u32, u32] | null;
          explicitProps.push([name, valueDeclaration]);
        }
      }
      continue;
    }
    if (explicitProps.length === 0) continue;
    const ty = typeOfExpr(self, file, prop.value);
    const ty2 = reduced(self, ty);
    if (isAny(self, ty2) || !isValidSpreadType(self, ty2)) continue;
    // `tryMergeUnionOfObjectTypeAndEmptyObject`
    const merged = tryMergeUnionOfObjectTypeAndEmptyObject(self, ty2);
    const parts = check_Parts(self, merged);
    for (const explicitProp of explicitProps.all()) {
      if (explicitProp === null) continue;
      const [name, overwritten] = explicitProp;
      // Neither optional nor partial: every constituent is guaranteed to have it.
      let always = parts.length !== 0;
      for (const part of parts) {
        const apparent = shapeApparentType(self, part);
        for (const alternative of check_Parts(self, apparent)) {
          always = always && isSomeAnd(propRef(self, alternative, name), propRef2 => (propRef2[0].flags & PROP_FLAGS_OPTIONAL) === 0);
        }
      }
      if (always) {
        // The spread starts at its `...`, or at the `{` for an attribute.
        const spread = prop.start;
        const spread2 = endOfProp(self, file, p);
        const spread3 = pinned(newDiagnostic(self, [file, spread, spread2], 2785, []));
        error<PropId>(self, file, overwritten, 2783, [{ kind: ArgKind.Atom, value: name }], propIdToNode).addRelatedInfo(spread3);
      }
    }
  }
}

/** The end of `checkJsxOpeningLikeElementOrOpeningFragment`, `checkJsxReturnAssignableToAppropriateBound`: 2786. */
function checkJsxComponent(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Jsx) return;
  const j = kind.value;
  const list = hir.jsx;
  const tag = (list !== null ? list.all() : [])[j].tag;
  const at = hir.exprs[tag].pos;
  const at2 = hir.exprs[tag].end;
  const intrinsic = jsxIntrinsicTagName(self, file, tag);
  const diags = pinned(new Records<Reported>());
  const node = jsxOpeningLike(self, file, e);
  // `JSX.ElementType`, if it exists, is the only constraint.
  const allowed = jsxElementTypeConstraint(self, file, node);
  if (allowed !== null) {
    const actual = intrinsic !== null ? stringLiteral(self, intrinsic, false) : typeOfExpr(self, file, tag);
    const output: Pinned<Records<Reported>> | null = diags;
    checkTypeAssignableToEx(self, actual, allowed, [file, at, at2], 18053, output);
  } else if (intrinsic === null) {
    const elemInstanceType = resolvedSignature(self, file, e).ret;
    const refKind = jsxReferenceKind(self, file, tag);
    checkJsxReturnAssignableToAppropriateBound(self, refKind, elemInstanceType, node, [file, at, at2], diags);
  }
  const first: Pinned<Reported> | null = diags.length > 0 ? diags.pop() : null;
  if (first !== null) {
    const tag: Arg = { kind: ArgKind.Bytes, value: errorsJsxTextOf(hir, at, at2) };
    const diagnostic = pinned(newDiagnosticChain(self, first, [file, at, at2], 2786, [tag]));
    addDiagnostic(self, diagnostic);
  }
}

/** `checkJsxReturnAssignableToAppropriateBound`, up to the handling of `diags`. */
function checkJsxReturnAssignableToAppropriateBound(
  self: Checker,
  refKind: JsxReferenceKind,
  elemInstanceType: TypeId,
  openingLikeElement: Node,
  tagName: [FileId, u32, u32],
  diags: Pinned<Records<Reported>>,
): void {
  // `getJsxStatelessElementTypeAt`, `getJsxElementClassTypeAt`
  const file = tagName[0];
  const element = jsxType(self, file, openingLikeElement, Element);
  const sfcReturnConstraint = element !== null ? checkerUnion(self, [element, TYPE_ID_NULL]) : null;
  const classConstraint = jsxType(self, file, openingLikeElement, ElementClass);
  let constraint: u32 | null;
  let head: u32;
  if (refKind === JsxReferenceKind.Function) {
    constraint = sfcReturnConstraint;
    head = 2787;
  } else if (refKind === JsxReferenceKind.Component) {
    constraint = classConstraint;
    head = 2788;
  } else if (refKind === JsxReferenceKind.Mixed && sfcReturnConstraint !== null && classConstraint !== null) {
    constraint = checkerUnion(self, [sfcReturnConstraint, classConstraint]);
    head = 2789;
  } else {
    return;
  }
  if (constraint !== null) {
    const at: [FileId, u32, u32] | null = tagName;
    const head2: u32 | null = head;
    checkTypeAssignableToEx(self, elemInstanceType, constraint, at, head2, diags);
  }
}

/** `getJsxNamespace` */
export function jsxNamespace(options: Pinned<Options>, atoms: Atoms, hir: Pinned<FileInInArena>, isOpeningFragment: boolean): SemaAtom {
  if (isOpeningFragment) {
    // `getJsxFragmentFactoryEntity`: a `@jsxFrag` pragma overrides `jsxFragmentFactory` even if the pragma doesn't
    // parse.
    const pragma = hir.jsxPragmas.fragmentFactory;
    const text = atomIsSome(pragma) ? atoms.bytes(pragma) : options.jsxFragmentFactory.bytes();
    const entity = parseIsolatedEntityName(atoms, text);
    if (entity !== null) return entity.room[0];
  }
  return pinned(jsxFactoryEntity(options, atoms, hir, !isOpeningFragment)).room[0];
}

/**
 * `getJsxFactoryEntity`, returned as its identifiers from left to right. If `isLocal`, `localJsxFactory` is
 * considered, which is the `@jsx` pragma if it parses.
 */
function jsxFactoryEntity(options: Pinned<Options>, atoms: Atoms, hir: Pinned<FileInInArena>, isLocal: boolean): Vec<SemaAtom> {
  const pragma = hir.jsxPragmas.factory;
  if (isLocal && atomIsSome(pragma)) {
    const entity = parseIsolatedEntityName(atoms, atoms.bytes(pragma));
    if (entity !== null) return entity.moved();
  }
  // `_jsxFactoryEntity`: `reactNamespace` is read only if `jsxFactory` isn't set, and is used verbatim.
  const isolatedEntityName = parseIsolatedEntityName(atoms, options.jsxFactory.bytes());
  let atoms2: Pinned<Vec<SemaAtom>>;
  if (isolatedEntityName !== null) {
    atoms2 = isolatedEntityName;
  } else {
    const namespace =
      options.jsxFactory.length === 0 && options.reactNamespace.length !== 0 ? atoms.intern(options.reactNamespace.bytes()) : React;
    atoms2 = vecOf([namespace, atoms.intern(letters("createElement"))]);
  }
  return atoms2.moved();
}

/** `parseIsolatedEntityName`, returned as the name's identifiers. Empty text isn't a name. */
function parseIsolatedEntityName(atoms: Atoms, text: Bytes): Pinned<Vec<SemaAtom>> | null {
  const entity = semaVerifyParseIsolatedEntityName(text);
  if (entity === null) return null;
  const all = entity.all();
  const vec = pinned(new Vec<u32>());
  vec.reserve(all.length);
  for (const item of all) vec.push(atoms.intern(cowDeref_U8s(item)));
  return vec;
}

function errorsJsxTextOf(hir: Pinned<FileInInArena>, start: u32, end: u32): Bytes {
  "use inline";
  return cut(cowDeref_U8s(hir.text), start, end);
}

/** True if the `child` of an element is `JsxText`. */
function isJsxText(hir: Pinned<FileInInArena>, child: ExprId): boolean {
  "use inline";
  if (hir.exprs[child].kind.kind === ExprKindTag.JsxText) return true;
  return false;
}

/** The span of the `child` of an element, including its braces if it has any. */
function rangeOfJsxChild(hir: Pinned<FileInInArena>, child: ExprId): [u32, u32] {
  "use inline";
  return jsxExpressionAround(hir, child) ?? [hir.exprs[child].pos, hir.exprs[child].end];
}

/** `JsxElaborationElement` */
class JsxElaborationElement implements Value {
  constructor(
    /** The span of `errorNode`. */
    readonly errorNode: [u32, u32],
    /** `NONE` if there's none. */
    readonly innerExpression: ExprId,
    readonly nameType: TypeId,
    /** `createDiagnostic != nil` */
    readonly isText: boolean,
  ) {}
}

/** `getElaborationElementForJsxChild` */
function getElaborationElementForJsxChild(hir: Pinned<FileInInArena>, child: ExprId, nameType: TypeId): JsxElaborationElement {
  const isText = isJsxText(hir, child);
  const kind = hir.exprs[child].kind;
  let innerExpression: ExprId;
  switch (kind.kind) {
    case ExprKindTag.Missing:
      // `{}`
      innerExpression = EXPR_ID_NONE;
      break;
    case ExprKindTag.JsxText:
      innerExpression = EXPR_ID_NONE;
      break;
    case ExprKindTag.Spread:
      // `{...x}`
      innerExpression = kind.value;
      break;
    default:
      innerExpression = child;
  }
  return new JsxElaborationElement(/* errorNode */ rangeOfJsxChild(hir, child), innerExpression, nameType, isText);
}
