"use on demand";
"use among threads";
import { anyFrom, lastPositionFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch } from "dough";
import { awaitedNoAlias, checkAwaitedType, typeOfParam } from "../../ahead.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { KNOWN_Promise, KNOWN_this, atomIsNone, empty } from "../atom.ts";
import { FnOwnerKind, MemberOwnerKind, SYM_FLAGS_MERGED, type SymbolId, symbolIdIsNone } from "../bind/index.ts";
import { checkTypeNode } from "./check-source-file.ts";
import { prepareFn } from "./context.ts";
import {
  allTypeParamsOfSymbol,
  constraintOfTypeParam,
  declaredType,
  defaultOfTypeParam,
  hasCircularDefault,
  typeFromNode,
  typeParamDecl,
  typeParamsOfSymbol,
} from "./decl.ts";
import { spanOfSignatureDeclaration } from "./errors-call.ts";
import { startOfType } from "./errors-type-nodes.ts";
import { NO_LENGTH } from "./explain.ts";
import { checkTypeAssignableTo, checkTypeAssignableToEx } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import {
  type CurrentNode,
  CurrentNodeKind,
  checkerBound,
  checkerHir,
  data,
  getGlobalType,
  isErrorType,
  isGlobalRef,
  reportGlobalError,
} from "./index.ts";
import { instantiate, mapperFrom } from "./instantiate.ts";
import { setVarianceTypeParameter, typeToString } from "./print.ts";
import { createMarkerType, typeParamModifiers } from "./relate.ts";
import { typeWithThisArgument } from "./shape.ts";
import { ArgKind, type Reported, addDiagnostic, error, errorAt, newDiagnosticChain } from "./sink.ts";
import { checkerSpans, endOfTypeNodeFrom, endOfTypeParam, skipTrivia, skipTriviaBack } from "./spans.ts";
import {
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_IN,
  FLAGS_OUT,
  FLAGS_REST,
  type FnId,
  FnKind,
  PatKindTag,
  type Span,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  fnIdSome,
  hasBody,
  namesBoundBy,
  paramIdFrom,
  typeNodeIdIsNone,
  typeNodeIdSome,
  typeParamIdFrom,
} from "../hir.ts";
import { typeNodeIdToNode, typeParamIdToNode } from "../node.ts";
import type { FileId } from "../program.ts";
import { TYPE_ID_MARKER_SUB_FOR_CHECK, TYPE_ID_MARKER_SUPER_FOR_CHECK, TYPE_ID_VOID, TypeDataKind, type TypeId } from "../types.ts";
import { listDeref } from "../util.ts";

/**
 * `checkTypeParameter`, from `getResolvedTypeParameterDefault` to the comparison of the default with the
 * constraint: 2716, 2344. `param` is the type parameter that `tp` declares.
 */
export function checkTypeParameterDefault(self: Checker, file: FileId, tp: TypeParamId, param: TypeId): void {
  const hir = checkerHir(self, file);
  // `tpNode.DefaultType`. `null` if only another declaration of the class or interface has it.
  const defaultType = typeNodeIdSome(hir.typeParams[tp].default_);
  let errorNode: [FileId, u32, u32] | null;
  if (defaultType !== null) {
    const start = startOfType(hir, defaultType);
    const end = endOfTypeNodeFrom(self, file, defaultType, start);
    errorNode = [file, start, end];
  } else {
    errorNode = null;
  }
  const default_ = defaultOfTypeParam(self, param);
  if (default_ === null) {
    if (hasCircularDefault(self, param)) {
      if (errorNode !== null) {
        errorAt(self, errorNode, 2716, [{ kind: ArgKind.Type, value: param }]);
      } else {
        // An error without a node isn't in any file.
        const name = pinned(typeToString(self, param));
        reportGlobalError(self, 2716, vecOf([name]));
      }
    }
    return;
  }
  const constraint = constraintOfTypeParam(self, param);
  if (constraint === null) return;
  const mapper = mapperFrom(self, [param], [default_]);
  const constraint2 = instantiate(self, constraint, mapper);
  const constraint3 = typeWithThisArgument(self, constraint2, default_);
  checkTypeAssignableTo(self, default_, constraint3, errorNode, 2344);
}

/**
 * `checkTypeParameterDeferred` for the type parameters `params` of a declaration of the class, interface or type
 * alias `symbol`: 2637, 2636.
 */
export function checkTypeParametersDeferred(
  self: Checker,
  file: FileId,
  symbol: SymbolId,
  params: Span<TypeParamId>,
  isAlias: boolean,
): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // If the only declaration has no annotations, there are none.
  if (symbolIdIsNone(symbol)) return;
  const from = params.start;
  const end = (params.start + params.len) >>> 0;
  if (
    !anyFrom(from, end, i => (hir.typeParams[typeParamIdFrom(i)].flags & (FLAGS_IN | FLAGS_OUT)) !== 0) &&
    bound.symbol(symbol).decls.length === 1 &&
    (bound.symbol(symbol).flags & SYM_FLAGS_MERGED) === 0
  )
    return;
  const sym = self.files.sym(file, symbol);
  const declared = declaredType(self, sym);
  // A reference to a class or an interface lists the outer type parameters first.
  const all = isAlias ? typeParamsOfSymbol(self, sym) : allTypeParamsOfSymbol(self, sym);
  const fromStart = params.start;
  const end2 = (params.start + params.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const tp = typeParamIdFrom(i);
    const decl = hir.typeParams[tp];
    // The declarations share their type parameters, by name. An outer one may have the same name.
    const all2 = listDeref<TypeId>(all);
    const index = lastPositionFrom(0, all2.length, i2 => {
      const p = all2[i2];
      const paramDecl = typeParamDecl(self, p);
      return paramDecl !== null && paramDecl[1].name === decl.name;
    });
    if (index === null) continue;
    const own = listDeref<TypeId>(all)[index];
    const modifiers = (typeParamModifiers(self, sym, own) & (FLAGS_IN | FLAGS_OUT)) >>> 0;
    if (modifiers === 0) continue;
    const start = decl.start;
    // `ObjectFlagsAnonymous | ObjectFlagsMapped`
    if (isAlias) {
      const declaredData = data(self, declared);
      if (!(
        declaredData.it.kind === TypeDataKind.Anon ||
        declaredData.it.kind === TypeDataKind.Fns ||
        declaredData.it.kind === TypeDataKind.Synth
      )) {
        // A missing name has an empty span at the end of the previous token.
        const isNameless =
          (decl.name === empty || atomIsNone(decl.name)) && typeNodeIdIsNone(decl.constraint) && typeNodeIdIsNone(decl.default_);
        const end = !isNameless ? endOfTypeParam(self, file, tp) : start === decl.pos ? NO_LENGTH : decl.pos;
        errorAt(self, [file, start, end], 2637, []);
        continue;
      }
    }
    if (modifiers === (FLAGS_IN | FLAGS_OUT)) continue;
    // The check has its own markers, so a variance measurement never reuses a relation cached here.
    const sub = createMarkerType(self, sym, listDeref(all), index, TYPE_ID_MARKER_SUB_FOR_CHECK);
    const sup = createMarkerType(self, sym, listDeref(all), index, TYPE_ID_MARKER_SUPER_FOR_CHECK);
    let source: u32;
    let target: u32;
    if (modifiers === FLAGS_OUT) {
      source = sub;
      target = sup;
    } else {
      source = sup;
      target = sub;
    }
    // `reportUnreliableWorker` ignores these markers. `reportUnreliable` fires on every marker, so its flags
    // are dropped.
    const reliability = self.reliability;
    // `c.varianceTypeParameter`: the markers are printed with its name while this diagnostic is formatted.
    setVarianceTypeParameter(self, own);
    const at = endOfTypeParam(self, file, tp);
    // `checkDeferredNode`: `c.currentNode = node`, `c.instantiationCount = 0`
    const node: CurrentNode = {
      kind: CurrentNodeKind.Node,
      first: file,
      second: hir.node<TypeParamId>(tp, typeParamIdToNode),
    };
    const saved = self.currentSourceElement;
    self.currentSourceElement = node;
    const instantiationCount = self.instantiationCount;
    self.instantiationCount = 0;
    checkTypeAssignableTo(self, source, target, [file, start, at], 2636);
    self.instantiationCount = instantiationCount;
    self.currentSourceElement = saved;
    setVarianceTypeParameter(self, null);
    self.reliability = reliability;
  }
}

/** True if `f` is a member of a class or an object literal, as opposed to an interface or a type literal. */
function isMemberThatMayHaveBody(self: Checker, file: FileId, f: FnId): boolean {
  const bound = checkerBound(self, file);
  const owner = bound.fns[f].owner;
  if (owner.kind === FnOwnerKind.Member) {
    const m = owner.value;
    if (bound.memberOwner[m].kind === MemberOwnerKind.Class) return true;
    return false;
  }
  if (owner.kind === FnOwnerKind.Expr) return true;
  return false;
}

/** `checkTypePredicate`: 1228, 1229, 2677, 1230, 1225. */
export function checkTypePredicate(self: Checker, file: FileId, node: TypeNodeId): void {
  const hir = checkerHir(self, file);
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Predicate) return;
  const { param, ty, asserts } = kind;
  const text = cowDeref_U8s(hir.text);
  // `getTypePredicateParent`. A `ParenthesizedType`, which has no node, isn't such a parent.
  const f = fnIdSome(hir.functionOf(hir.parent(hir.node<TypeNodeId>(node, typeNodeIdToNode))));
  let parent: FnId | null;
  if (f !== null) {
    let holds = hir.fns[f].ret === node;
    if (holds) {
      const spans = checkerSpans(self, file);
      const pos = spans.typePos(node);
      let at = pos;
      const next = (): usize | null => {
        for (;;) {
          const end = skipTriviaBack(spans.text, at);
          if (end === 0 || end <= 0) return null;
          at = end - 1;
          const c = spans.text[at];
          if (c === ch("(")) return at;
          if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
        }
      };
      const fileSpans = checkerSpans(self, file);
      const fileSpansPos = fileSpans.typePos(node);
      let at2: usize = fileSpansPos;
      const next2 = (): usize | null => {
        for (;;) {
          const end = skipTriviaBack(fileSpans.text, at2);
          if (end === 0 || end <= 0) return null;
          at2 = end - 1;
          const c = fileSpans.text[at2];
          if (c === ch("(")) return at2;
          if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
        }
      };
      let index: usize | null = null;
      for (let item = next2(); item !== null; item = next2()) {
        index = item;
        break;
      }
      holds = index === null;
    }
    let holds2 = holds;
    if (holds2) {
      switch (hir.fns[f].kind) {
        case FnKind.Arrow:
        case FnKind.CallSignature:
        case FnKind.Decl:
        case FnKind.Expr:
        case FnKind.FunctionType:
        case FnKind.Method:
          holds2 = true;
          break;
        default:
          holds2 = false;
      }
    }
    parent = holds2 ? f : null;
  } else {
    parent = null;
  }
  if (parent === null) {
    error<TypeNodeId>(self, file, node, 1228, [], typeNodeIdToNode);
    return;
  }
  // `getTypePredicateOfSignature` resolves the type before `checkSourceElement` visits its parts.
  typeFromNode(self, file, ty);
  checkTypeNode(self, file, ty);
  if (param === KNOWN_this) return;
  // The parameter name is the first word of the node, or the one after `asserts`.
  const start = hir.types[node].pos;
  const namePos = asserts ? skipTrivia(text, start + 7) >>> 0 : start;
  const params = hir.fns[parent].params;
  const from = params.start;
  const end = (params.start + params.len) >>> 0;
  let index: usize | null = null;
  let count = 0;
  for (let i = from; i < end; i++) {
    const p = paramIdFrom(i);
    const kind = hir.pats[hir.params[p].pat].kind;
    if (kind.kind === PatKindTag.Ident && kind.value === param) {
      index = count;
      break;
    }
    count++;
  }
  if (index === null) {
    // `checkIfTypePredicateVariableIsDeclaredInBindingPattern`
    const names = pinned(new Vec<[u32, u32]>());
    const fromStart = params.start;
    const end = (params.start + params.len) >>> 0;
    for (let i = fromStart; i < end; i++) {
      const p = paramIdFrom(i);
      namesBoundBy(hir, hir.params[p].pat, names);
    }
    const isInPattern = names.all().some(x => x[0] === param);
    errorAt(self, [file, namePos, 0], isInPattern ? 1230 : 1225, [{ kind: ArgKind.Atom, value: param }]);
    return;
  }
  const p = params.at(index);
  if ((hir.params[p].flags & FLAGS_REST) !== 0 && index === params.len - 1) {
    errorAt(self, [file, namePos, 0], 1229, []);
    return;
  }
  if (typeNodeIdIsNone(ty)) return;
  if (typeNodeIdIsNone(hir.params[p].ty)) prepareFn(self, file, parent);
  const narrowed = typeFromNode(self, file, ty);
  const declared = typeOfParam(self, file, p);
  const start2 = startOfType(hir, ty);
  const at = endOfTypeNodeFrom(self, file, ty, start2);
  const diags = pinned(new Records<Reported>());
  if (!checkTypeAssignableToEx(self, narrowed, declared, [file, start2, at], null, diags)) {
    const diagnostic = pinned(newDiagnosticChain(self, diags.length > 0 ? diags.pop() : null, [file, start2, at], 2677, []));
    addDiagnostic(self, diagnostic);
  }
}

/** From `checkSignatureDeclaration`: 2505. */
export function checkGeneratorReturnType(self: Checker, file: FileId, f: FnId): void {
  const hir = checkerHir(self, file);
  const func = hir.fns[f];
  if ((func.flags & FLAGS_GENERATOR) === 0 || typeNodeIdIsNone(func.ret)) return;
  const kind = func.kind;
  const isDeclaration =
    kind === FnKind.Decl || kind === FnKind.Expr || (func.kind === FnKind.Method && isMemberThatMayHaveBody(self, file, f));
  if (isDeclaration && hasBody(func) && typeFromNode(self, file, func.ret) === TYPE_ID_VOID) {
    const start = startOfType(hir, func.ret);
    const end = endOfTypeNodeFrom(self, file, func.ret, start);
    errorAt(self, [file, start, end], 2505, []);
  }
}

/** `checkAsyncFunctionReturnType`: 1064, or 1058 1062. */
export function checkAsyncFunctionReturnType(self: Checker, file: FileId, f: FnId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const func = hir.fns[f];
  const holds =
    typeNodeIdIsNone(func.ret) ||
    (func.flags & FLAGS_ASYNC) === 0 ||
    (func.flags & FLAGS_GENERATOR) !== 0 ||
    bound.fns[f].owner.kind === FnOwnerKind.None;
  const holds2 =
    holds ||
    !(
      func.kind === FnKind.Decl ||
      func.kind === FnKind.Expr ||
      func.kind === FnKind.Arrow ||
      ((func.kind as FnKind) === FnKind.Method && isMemberThatMayHaveBody(self, file, f))
    );
  if (holds2) return;
  const ret = typeFromNode(self, file, func.ret);
  if (isErrorType(self, ret)) return;
  // `getGlobalPromiseTypeChecked`
  if (getGlobalType(self, KNOWN_Promise, 1) !== null && isGlobalRef(self, ret, KNOWN_Promise, 1) === null) {
    const start = startOfType(hir, func.ret);
    const end = endOfTypeNodeFrom(self, file, func.ret, start);
    const awaited = awaitedNoAlias(self, ret) ?? TYPE_ID_VOID;
    errorAt(self, [file, start, end], 1064, [{ kind: ArgKind.Type, value: awaited }]);
    return;
  }
  checkAwaitedType(self, ret, false, spanOfSignatureDeclaration(self, file, f), 1058);
}
