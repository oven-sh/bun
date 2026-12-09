"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { bytesNear, cut, isText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../../rust/core.ts";
import { allFrom, positionFrom } from "../../../rust/lists.ts";
import { defined } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch } from "dough";
import { containingGenerator } from "../../ahead.ts";
import { u32AndU32AndU32CmpOrd2 } from "../../common/answers.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { KNOWN_default, atomIsNone, atomIsSome, tslib } from "../atom.ts";
import {
  AssignmentKind,
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  MemberOwnerKind,
  type Parent,
  ParentKind,
  SYM_FLAGS_VALUE,
  getValueOfDecl,
} from "../bind/index.ts";
import { followCheck } from "./check-order.ts";
import { isRenamedBindingElement, returnsBeforeTypeOfSymbol } from "./check-source-file.ts";
import { enclosingFn } from "./context.ts";
import { sigOfDeclaration, sigParams } from "./decl.ts";
import { decoratorPosition } from "./decorators.ts";
import { parentOfNode, startInsideParentheses, startOf } from "./errors.ts";
import { SpecifierSite, resolveExternalModuleAt } from "./errors-aliases.ts";
import { errorStartInsideParentheses } from "./errors-misc.ts";
import { grammarErrorOfImportClause } from "./errors-modules.ts";
import { hasParseDiagnostics } from "./errors-type-nodes.ts";
import type { Checker } from "./flow.ts";
import { getPropertyNameForPropertyNameNode } from "./grammarchecks.ts";
import { atoms, checkerBound, checkerHir, exprsByKind } from "./index.ts";
import { parameterCount } from "./relate.ts";
import { isNextStatement } from "./shape.ts";
import { Reported, addDiagnostic, numberText, sinkHeld } from "./sink.ts";
import {
  endInsideParentheses,
  endOfExportSpec,
  endOfExpr,
  endOfImportSpec,
  endOfNameAt,
  endOfStmt,
  endOfTokenBefore,
  endOfVarDeclList,
  errorEndInsideParentheses,
  errorRangeOfFn,
  errorRangeOfMember,
  errorRangeOfPatProp,
  startAfterModifiers,
} from "./spans.ts";
import {
  BinOp,
  type ClassId,
  type DecoratorOwner,
  DecoratorOwnerKind,
  type ExprId,
  ExprKindTag,
  ExprTag,
  type ExprsByKind,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_MISSING_BODY,
  FLAGS_REST,
  FLAGS_STATIC,
  FN_ID_NONE,
  FileKind,
  FnBodyKind,
  type FnId,
  FnKind,
  type ImportId,
  type MemberId,
  MemberKind,
  type ParamId,
  PatKindTag,
  type PatPropId,
  PropKeyKind,
  PropKind,
  ResolutionMode,
  SpecifierKind,
  SpecifierUse,
  type StmtId,
  StmtKindTag,
  type TypeNodeId,
  UnOp,
  VarKind,
  equalsDecoratorOwner,
  exportSpecIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInIsInWith,
  fileInNamePos,
  fnIdIsNone,
  fnIdIsSome,
  importSpecIdFrom,
  isDynamicName,
  isParenthesized,
  isPrivateNameAt,
  memberIdFrom,
  paramIdFrom,
  propIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  varDeclIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  type FileInInArena,
  type Node,
  NodeDataKind,
  classIdToNode,
  exprIdToNode,
  memberIdToNode,
  paramIdToNode,
  patPropIdToNode,
  typeNodeIdToNode,
} from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import { ModuleKind, ScriptTarget, moduleKindIsNode, scriptTargetCmp } from "../resolve.ts";
import type { SigParam } from "../types.ts";
import { listDeref, sharedSortByKey } from "../util.ts";

const REST: u32 = 1 << 0;
const DECORATE: u32 = 1 << 1;
const METADATA: u32 = 1 << 2;
const PARAM: u32 = 1 << 3;
const AWAITER: u32 = 1 << 4;
const AWAIT: u32 = 1 << 5;
const ASYNC_GENERATOR: u32 = 1 << 6;
const ASYNC_DELEGATOR: u32 = 1 << 7;
const ASYNC_VALUES: u32 = 1 << 8;
const EXPORT_STAR: u32 = 1 << 9;
const IMPORT_STAR: u32 = 1 << 10;
const IMPORT_DEFAULT: u32 = 1 << 11;
const CLASS_PRIVATE_FIELD_GET: u32 = 1 << 13;
const CLASS_PRIVATE_FIELD_SET: u32 = 1 << 14;
const CLASS_PRIVATE_FIELD_IN: u32 = 1 << 15;
const SET_FUNCTION_NAME: u32 = 1 << 16;
const PROP_KEY: u32 = 1 << 17;
const ADD_DISPOSABLE_RESOURCE_AND_DISPOSE_RESOURCES: u32 = 1 << 18;

/** `externalHelpersModuleNameText` */
const TSLIB: string = "tslib";

/** `getHelperNames` */
function helperNames(helper: u32, legacyDecorators: boolean): Lasting<string[]> {
  switch (helper) {
    case REST:
      return ["__rest"];
    case DECORATE:
      if (legacyDecorators) return ["__decorate"];
      return ["__esDecorate", "__runInitializers"];
    case METADATA:
      return ["__metadata"];
    case PARAM:
      return ["__param"];
    case AWAITER:
      return ["__awaiter"];
    case AWAIT:
      return ["__await"];
    case ASYNC_GENERATOR:
      return ["__asyncGenerator"];
    case ASYNC_DELEGATOR:
      return ["__asyncDelegator"];
    case ASYNC_VALUES:
      return ["__asyncValues"];
    case EXPORT_STAR:
      return ["__exportStar"];
    case IMPORT_STAR:
      return ["__importStar"];
    case IMPORT_DEFAULT:
      return ["__importDefault"];
    case CLASS_PRIVATE_FIELD_GET:
      return ["__classPrivateFieldGet"];
    case CLASS_PRIVATE_FIELD_SET:
      return ["__classPrivateFieldSet"];
    case CLASS_PRIVATE_FIELD_IN:
      return ["__classPrivateFieldIn"];
    case SET_FUNCTION_NAME:
      return ["__setFunctionName"];
    case PROP_KEY:
      return ["__propKey"];
    case ADD_DISPOSABLE_RESOURCE_AND_DISPOSE_RESOURCES:
      return ["__addDisposableResource", "__disposeResources"];
    default:
      return [];
  }
}

/** A call of `checkExternalEmitHelpers`. */
class Request implements Value {
  constructor(
    /**
     * The number of deferrals on the way to it, and its position in the file. For an expression that's checked early,
     * these are the values of the node that was being checked, followed by the expression's rank among such
     * expressions, starting at 1.
     */
    readonly order: [u32, u32, u32],
    /** `GetErrorRangeForNode` of the location. */
    readonly start: u32,
    readonly end: u32,
    readonly helpers: u32,
  ) {}
}

/**
 * Returns `Request.order` for the request that checking `expression` makes. `regular` is the number of deferrals on
 * the way to it and its position. `checked` is the result of `emitHelpersCheckedOutOfOrder`.
 */
function orderOfExpression(expression: ExprId, regular: [u32, u32], checked: Lasting<[ExprId, [u32, u32]][]>): [u32, u32, u32] {
  const [regular2, regular3] = regular;
  const rank = positionFrom(0, checked.length, i => checked[i][0] === expression);
  if (rank !== null) {
    const [deferred, start] = checked[rank][1];
    const y = ((rank >>> 0) + 1) >>> 0;
    return (orderOf(deferred, regular2) || orderOf(start, regular3) || orderOf(y, 0)) < 0 ? [deferred, start, y] : [regular2, regular3, 0];
  }
  return [regular2, regular3, 0];
}

/** `AllAccessorDeclarations`, without `GetAccessor`, which nothing here reads. */
class AllAccessorDeclarations implements Value {
  constructor(
    readonly firstAccessor: MemberId,
    readonly secondAccessor: MemberId | null,
    readonly setAccessor: MemberId | null,
  ) {}
}

export function checkExternalEmitHelpers(self: Checker, file: FileId): void {
  // FOR SPEED: skips the walk if the file's `tslib` has every helper.
  if (!self.files.options.importHelpers || !emitHelpersIsEffectiveExternalModule(self, file) || emitHelpersHasEveryHelper(self, file))
    return;
  const checked = pinned(emitHelpersCheckedOutOfOrder(self, file));
  const requests = pinned(emitHelpersRequests(self, file, checked.all()));
  sharedSortByKey(requests.all(), request => request.order, u32AndU32AndU32CmpOrd2);
  emitHelpersCheckRequests(self, file, requests);
}

/** `IsEffectiveExternalModule`. All of a declaration file is ambient. */
function emitHelpersIsEffectiveExternalModule(self: Checker, file: FileId): boolean {
  const files = self.files;
  const module = files.module(file);
  const options = files.options;
  const isCommonjsModule =
    module.facts.hasCommonjsIndicator && (options.module === ModuleKind.CommonJs || moduleKindIsNode(options.module));
  return module.facts.kind !== FileKind.Declaration && (module.facts.hasModuleSyntax || isCommonjsModule);
}

/**
 * FOR SPEED: true if `checkExternalEmitHelpers` can't report anything in `file`, whichever helper is requested,
 * because its `tslib` has every helper.
 */
function emitHelpersHasEveryHelper(self: Checker, file: FileId): boolean {
  const files = self.files;
  const mode = files.module(file).defaultMode;
  const helpersModule = files.moduleOfSpecifierAs(file, tslib, mode);
  if (helpersModule !== null) {
    const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([0, 32]);
    const from = ref.value[0];
    const end = ref.value[1];
    return allFrom(from, end, i => pinned(emitHelpersErrorsOf(self, helpersModule, (1 << i) >>> 0)).length === 0);
  }
  return false;
}

/**
 * `checkExternalEmitHelpers` for each of `requests` of `file`, in that order. Assumes nothing has been requested
 * before.
 */
function emitHelpersCheckRequests(self: Checker, file: FileId, requests: Pinned<Vec<Request>>): void {
  const hir = checkerHir(self, file);
  // `externalHelpersModule`, `requestedExternalEmitHelpers`
  let resolved: Sym | null | undefined = undefined;
  let requested: u32 = 0;
  for (const request of requests.all()) {
    // `checkWithStatement` doesn't check the body.
    if (fileInIsInWith(hir, request.start)) continue;
    if (resolved === undefined) resolved = emitHelpersResolveHelpersModule(self, file, request);
    const helpersModule = defined(resolved);
    if (helpersModule === null) return;
    const unchecked = (request.helpers & ~requested) >>> 0;
    requested = (requested | request.helpers) >>> 0;
    for (let i = 0; i < 32; i++) {
      const helper = (1 << i) >>> 0;
      if ((unchecked & helper) === 0) continue;
      const emitHelpersErrors = emitHelpersErrorsOf(self, helpersModule, helper).all();
      for (const [code, args] of emitHelpersErrors) {
        addDiagnostic(self, Reported.new([file, request.start, request.end], code, sinkHeld(args)));
      }
    }
  }
}

/**
 * The codes and arguments `checkExternalEmitHelpers` reports the first time `helper` is requested from
 * `helpersModule`.
 */
function emitHelpersErrorsOf(self: Checker, helpersModule: Sym, helper: u32): Vec<[u32, Pinned<Vec<Pinned<Buf>>>]> {
  const files = self.files;
  const errors = pinned(new Vec<[u32, Pinned<Vec<Pinned<Buf>>>]>());
  for (const name of helperNames(helper, files.options.experimentalDecorators)) {
    const lookup = files.atoms.lookup(bytesNear(name));
    const sym = lookup !== null ? files.moduleExport(helpersModule, lookup) : null;
    const symbol = sym !== null && files.means(sym, SYM_FLAGS_VALUE) ? sym : null;
    let arity: usize | null;
    if (symbol === null) arity = null;
    else if (symbol !== null && helper === CLASS_PRIVATE_FIELD_GET) arity = 3;
    else if (symbol !== null && helper === CLASS_PRIVATE_FIELD_SET) arity = 4;
    else continue;
    const args = pinned(vecOf<Pinned<Buf>>([Buf.ofText(TSLIB), Buf.ofText(name)]));
    if (symbol !== null && arity !== null) {
      if (emitHelpersHasSignatureWithArityGreaterThan(self, symbol, arity)) continue;
      args.push(numberText(arity + 1));
    }
    errors.push([arity !== null ? 2807 : 2343, args]);
  }
  return errors.moved();
}

/** `resolveHelpersModule` */
function emitHelpersResolveHelpersModule(self: Checker, file: FileId, request: Request): Sym | null {
  const mode = self.files.module(file).defaultMode;
  // `GetImportHelpersImportSpecifier`: the specifier of the synthetic import the loader added, which has no
  // import clause and isn't in the text.
  const location = new SpecifierUse(/* spec */ tslib, /* pos */ 0xffffffff, SpecifierKind.Import, mode);
  const { start: errorNode, end: errorNode2 } = request;
  const site = SpecifierSite.default();
  if (!resolveExternalModuleAt(self, file, location, site, [file, errorNode, errorNode2], 2354)) return null;
  return self.files.moduleOfSpecifierAs(file, tslib, mode);
}

/** `hasSignatureWithArityGreaterThan` for the symbol that `symbol` aliases (`resolveSymbol`). */
function emitHelpersHasSignatureWithArityGreaterThan(self: Checker, symbol: Sym, arity: usize): boolean {
  const files = self.files;
  const target = files.isNonLocalAlias(symbol) ? files.resolveAlias(symbol) : symbol;
  if (target === null) return false;
  // `getSignaturesOfSymbol`
  const decls = files.declsOf(target);
  const all = listDeref<[FileId, Decl]>(decls);
  for (let i = 0; i < all.length; i++) {
    const [file, decl] = all[i];
    if (decl.kind !== DeclKind.Fn) continue;
    const f = decl.value;
    if (i > 0) {
      const x = listDeref<[FileId, Decl]>(decls)[i - 1];
      if (x[1].kind === DeclKind.Fn) {
        const of = x[0];
        const previous = getValueOfDecl(x[1]);
        if (of === file) {
          if (checkerHir(self, file).fns[f].body.kind !== FnBodyKind.None && isNextStatement(self, file, previous, f)) continue;
        }
      }
    }
    const sig = sigOfDeclaration(self, file, f);
    const params = sigParams(self, sig);
    if (parameterCount(self, listDeref<SigParam>(params)) > arity) return true;
  }
  return false;
}

/** `checked`, here and below, is the result of `emitHelpersCheckedOutOfOrder`. */
function emitHelpersRequests(self: Checker, file: FileId, checked: Lasting<[ExprId, [u32, u32]][]>): Vec<Request> {
  // `GetEmitScriptTarget`
  const target2 = self.files.options.target;
  const target = target2 === ScriptTarget.None ? ScriptTarget.ES2025 : target2;
  const index = exprsByKind(self, file);
  const requests = pinned(new Vec<Request>());
  emitHelpersOfAsyncFunctions(self, file, target, index, checked, requests);
  emitHelpersOfStatements(self, file, target, requests);
  emitHelpersOfRestElements(self, file, target, index, checked, requests);
  emitHelpersOfDecorators(self, file, target, requests);
  emitHelpersOfClassExpressions(self, file, target, checked, requests);
  emitHelpersOfPrivateNames(self, file, target, index, checked, requests);
  return requests.moved();
}

/**
 * The number of times `checkNodeDeferred` defers a direct child of `at`. It defers the body of a function
 * expression, an arrow function or an object literal method, all of an object literal accessor, the members of a
 * class expression, the operand of `void`, and the contents of a JSX element. Returns `null` if `at` is ambient
 * (`NodeFlagsAmbient`).
 */
function emitHelpersSpan(self: Checker, file: FileId, at: Parent): u32 | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let deferred: u32 = 0;
  for (;;) {
    let parent: Parent;
    matched: {
      let p: ParamId;
      let m: MemberId;
      let class_: ClassId;
      arm3: {
        arm2: {
          arm: {
            switch (at.kind) {
              case ParentKind.File:
                return deferred;
              case ParentKind.Module: {
                const m = at.value;
                const list = hir.modules;
                return ((list !== null ? list.all() : [])[m].flags & FLAGS_AMBIENT) >>> 0 !== FLAGS_AMBIENT ? deferred : null;
              }
              case ParentKind.VarInit: {
                const d = at.value;
                if ((hir.varDecls[d].flags & FLAGS_AMBIENT) !== 0) return null;
                break;
              }
              case ParentKind.MethodKey: {
                const p = at.value;
                // `checkObjectLiteral` checks every computed name immediately.
                parent = { kind: ParentKind.Expr, value: bound.propOwner[p] };
                break matched;
              }
              case ParentKind.FnBody: {
                const f = at.value;
                const ref = new Ref<u32>(deferred);
                const result = emitHelpersOutOfFn(self, file, f, false, ref);
                deferred = ref.value;
                if (result === null) return null;
                parent = result;
                break matched;
              }
              case ParentKind.ParamDefault:
                p = at.value;
                break arm;
              case ParentKind.ParamDecorator:
                p = at.value;
                break arm;
              case ParentKind.MemberInit:
                m = at.value;
                break arm2;
              case ParentKind.MemberKey:
                m = at.value;
                break arm2;
              case ParentKind.MemberDecorator:
                m = at.value;
                break arm2;
              case ParentKind.EnumInit: {
                const m = at.value;
                const list = bound.enumMemberOwner;
                const id = (list !== null ? list.all() : [])[m];
                const enums = hir.enums;
                if (((enums !== null ? enums.all() : [])[id].flags & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT) return null;
                break;
              }
              case ParentKind.ClassExtends:
                class_ = at.value;
                break arm3;
              case ParentKind.ClassDecorator:
                class_ = at.value;
                break arm3;
              case ParentKind.None:
                return null;
              case ParentKind.Expr: {
                if (exprIdIsNone(at.value)) return null;
                const e = at.value;
                const kind = hir.exprs[e].kind;
                let x: u32;
                if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void) {
                  x = 1;
                } else {
                  done2: {
                    if (kind.kind === ExprKindTag.Jsx) {
                      const element = kind.value;
                      const list = hir.jsx;
                      if (exprIdIsSome((list !== null ? list.all() : [])[element].tag)) {
                        x = 1;
                        break done2;
                      }
                    }
                    x = 0;
                  }
                }
                deferred = (deferred + x) >>> 0;
                parent = bound.parentOfExpr(e);
                break matched;
              }
              case ParentKind.Stmt:
                if (stmtIdIsNone(at.value)) return null;
                break;
            }
            parent = parentOfNode(self, file, at);
            break matched;
          }
          const ref = new Ref<u32>(deferred);
          const result = emitHelpersOutOfFn(self, file, bound.paramFn[p], true, ref);
          deferred = ref.value;
          if (result === null) return null;
          parent = result;
          break matched;
        }
        if ((hir.members[m].flags & FLAGS_AMBIENT) !== 0) return null;
        const item = bound.memberOwner[m];
        if (item.kind !== MemberOwnerKind.Class) {
          if (item.kind === MemberOwnerKind.TypeLiteral) {
            const t = item.value;
            const ref = new Ref<u32>(deferred);
            const result = emitHelpersOutOfType(self, file, t, ref);
            deferred = ref.value;
            if (result === null) return null;
            at = result;
            continue;
          }
          at = parentOfNode(self, file, { kind: ParentKind.MemberInit, value: m });
          continue;
        }
        const class2 = item.value;
        if (bound.classOwner[class2].kind === ClassOwnerKind.Expr) deferred = (deferred + 1) >>> 0;
        parent = { kind: ParentKind.ClassExtends, value: class2 };
        break matched;
      }
      if ((hir.classes[class_].flags & FLAGS_AMBIENT) !== 0) return null;
      parent = parentOfNode(self, file, { kind: ParentKind.ClassExtends, value: class_ });
    }
    at = parent;
  }
}

/** One step of `emitHelpersSpan`: out of the function `f`, from its parameters (`isHead`) or from its body. */
function emitHelpersOutOfFn(self: Checker, file: FileId, f: FnId, isHead: boolean, deferred: Ref<u32>): Parent | null {
  if (fnIdIsNone(f)) return null;
  const func = checkerHir(self, file).fns[f];
  if ((func.flags & FLAGS_AMBIENT) !== 0) return null;
  const owner = checkerBound(self, file).fns[f].owner;
  switch (owner.kind) {
    case FnOwnerKind.Expr: {
      const e = owner.value;
      if (!isHead || func.kind === FnKind.Getter || func.kind === FnKind.Setter) deferred.value = (deferred.value + 1) >>> 0;
      return { kind: ParentKind.Expr, value: e };
    }
    case FnOwnerKind.Stmt:
      return { kind: ParentKind.Stmt, value: owner.value };
    case FnOwnerKind.Member:
      return { kind: ParentKind.MemberInit, value: owner.value };
    case FnOwnerKind.Type:
      return emitHelpersOutOfType(self, file, owner.value, deferred);
    case FnOwnerKind.None:
      return null;
  }
}

/** One step of `emitHelpersSpan`: out of the type node `t`. */
function emitHelpersOutOfType(self: Checker, file: FileId, t: TypeNodeId, deferred: Ref<u32>): Parent | null {
  const hir = checkerHir(self, file);
  const [sourceElement, inside] = emitHelpersSourceElement(hir, hir.node<TypeNodeId>(t, typeNodeIdToNode));
  if (inside.kind !== ParentKind.FnBody) return inside;
  const f = inside.value;
  // `checkSignatureDeclaration` checks the type parameters and the return type.
  const below = hir.findAncestor(hir.node<TypeNodeId>(t, typeNodeIdToNode), n => hir.parent(n) === sourceElement);
  const data = hir.data(below);
  const isHead = data.kind === NodeDataKind.Type || data.kind === NodeDataKind.TypeParam;
  return emitHelpersOutOfFn(self, file, f, isHead, deferred);
}

/** `checkSignatureDeclaration`, `checkYieldExpression` */
function emitHelpersOfAsyncFunctions(
  self: Checker,
  file: FileId,
  target: ScriptTarget,
  index: Pinned<ExprsByKind>,
  checked: Lasting<[ExprId, [u32, u32]][]>,
  requests: Pinned<Vec<Request>>,
): void {
  if (scriptTargetCmp(target, ScriptTarget.ES2018) >= 0) return;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const all = hir.fns;
  for (let i = 0; i < all.length; i++) {
    const func = all[i];
    // `GetFunctionFlags`
    const holds =
      (func.flags & FLAGS_ASYNC) === 0 ||
      holdsFor(func.kind, kind => !(kind === FnKind.Decl || kind === FnKind.Expr || kind === FnKind.Method || kind === FnKind.Arrow));
    if (holds || (func.body.kind === FnBodyKind.None && (func.flags & FLAGS_MISSING_BODY) === 0)) continue;
    let helpers: u32;
    if ((func.flags & FLAGS_GENERATOR) !== 0 && func.kind !== FnKind.Arrow) helpers = AWAIT | ASYNC_GENERATOR;
    else if (scriptTargetCmp(target, ScriptTarget.ES2017) < 0) helpers = AWAITER;
    else continue;
    const f = i >>> 0;
    let deferred: u32 = 0;
    const ref = new Ref<u32>(deferred);
    const at = emitHelpersOutOfFn(self, file, f, true, ref);
    deferred = ref.value;
    const outerDeferrals = at !== null ? emitHelpersSpan(self, file, at) : null;
    if (outerDeferrals === null) continue;
    const [start, end]: [u32, u32] = errorRangeOfFn(self, file, f);
    requests.push(new Request(/* order */ [(outerDeferrals + deferred) >>> 0, start, 0], start, end, helpers));
  }
  for (const e of index.of(ExprTag.Yield)) {
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Yield && kind.star) {
      const generator = containingGenerator(self, file, e);
      if (generator !== null && (hir.fns[generator].flags & FLAGS_ASYNC) !== 0) {
        const deferred = emitHelpersSpan(self, file, bound.parentOfExpr(e));
        if (deferred !== null) {
          const start = errorStartInsideParentheses(self, file, e);
          requests.push(
            new Request(
              orderOfExpression(e, [deferred, start], checked),
              start,
              errorEndInsideParentheses(self, file, e),
              /* helpers */ AWAIT | ASYNC_DELEGATOR | ASYNC_VALUES,
            ),
          );
        }
      }
    }
  }
}

/**
 * `checkImportDeclaration`, `checkImportBinding`, `checkExportDeclaration`, `checkExportSpecifier`,
 * `checkForOfStatement`, `checkVariableDeclarationList`
 */
function emitHelpersOfStatements(checker: Checker, file: FileId, target: ScriptTarget, requests: Pinned<Vec<Request>>): void {
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  const files = checker.files;
  // `GetEmitModuleFormatOfFile(file) == ModuleKindCommonJS`
  const impliedFormat = files.module(file).impliedFormat;
  let isCommonjs: boolean;
  switch (impliedFormat) {
    case ResolutionMode.Require:
      isCommonjs = true;
      break;
    case ResolutionMode.Import:
      isCommonjs = false;
      break;
    default:
      isCommonjs = files.options.module === ModuleKind.CommonJs;
      break;
  }
  const all = hir.stmts;
  for (let i = 0; i < all.length; i++) {
    const stmt = all[i];
    const s = i >>> 0;
    const statementParent = bound.parentOfStmt(i >>> 0);
    // `checkGrammarModuleElementContext`, `checkExternalImportOrExportDeclaration`: elsewhere a module can only
    // be referenced in an ambient context.
    const isModuleElement = isCommonjs && statementParent.kind === ParentKind.File;
    const kind = stmt.kind;
    switch (kind.kind) {
      case StmtKindTag.Import: {
        const import_ = kind.value;
        if (isModuleElement) {
          const import_2 = hir.imports[import_];
          if (!emitHelpersImportClauseIsChecked(checker, file, s, import_)) continue;
          const whole = stmt.start;
          const whole2 = endOfStmt(checker, file, s);
          if (atomIsSome(import_2.namespace)) {
            const deferred = 0 as u32;
            const helpers = IMPORT_STAR;
            requests.push(new Request(/* order */ [deferred, stmt.start, 0], /* start */ whole, /* end */ whole2, helpers));
            continue;
          }
          const mode = files.modeOfImport(file, import_2.mode);
          if (files.moduleOfSpecifierAs(file, import_2.spec, mode) !== null) {
            const from = import_2.named.start;
            const end = (import_2.named.start + import_2.named.len) >>> 0;
            for (let i2 = from; i2 < end; i2++) {
              const spec = importSpecIdFrom(i2);
              const named = hir.importSpecs[spec];
              if (named.imported === KNOWN_default) {
                const name = Math.min(named.pos, named.importedPos);
                const start = emitHelpersStartOfSpecifier(checker, file, name, named.typeOnly);
                const deferred = 0 as u32;
                const end = endOfImportSpec(checker, file, spec);
                const helpers = IMPORT_DEFAULT;
                requests.push(new Request(/* order */ [deferred, stmt.start, 0], start, end, helpers));
              }
            }
          }
          if (atomIsSome(import_2.default_)) {
            const deferred = 0 as u32;
            const helpers = IMPORT_DEFAULT;
            requests.push(new Request(/* order */ [deferred, stmt.start, 0], /* start */ whole, /* end */ whole2, helpers));
          }
          continue;
        }
        break;
      }
      case StmtKindTag.ExportNamed: {
        const x = kind.value;
        if (isModuleElement && atomIsSome(hir.exports[x].spec)) {
          if (!emitHelpersHasOnlyStringAttributes(checker, file, s)) continue;
          const self = hir.exports[x].items;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          for (let i2 = from; i2 < end; i2++) {
            const spec = exportSpecIdFrom(i2);
            const named = hir.exportSpecs[spec];
            if (named.local === KNOWN_default) {
              const name = Math.min(named.pos, named.localPos);
              const start = emitHelpersStartOfSpecifier(checker, file, name, named.typeOnly);
              const deferred = 0 as u32;
              const end = endOfExportSpec(checker, file, spec);
              const helpers = IMPORT_DEFAULT;
              requests.push(new Request(/* order */ [deferred, stmt.start, 0], start, end, helpers));
            }
          }
          continue;
        }
        break;
      }
      case StmtKindTag.ExportStar: {
        const { spec, alias } = kind;
        if (isModuleElement && atomIsSome(spec)) {
          if (emitHelpersHasOnlyStringAttributes(checker, file, s)) {
            const whole = stmt.start;
            const whole2 = endOfStmt(checker, file, s);
            const deferred = 0 as u32;
            const helpers = atomIsSome(alias) ? IMPORT_STAR : EXPORT_STAR;
            requests.push(new Request(/* order */ [deferred, stmt.start, 0], /* start */ whole, /* end */ whole2, helpers));
          }
          continue;
        }
        break;
      }
      case StmtKindTag.ForOf:
        if (kind.isAwait && scriptTargetCmp(target, ScriptTarget.ES2018) < 0) {
          // `getContainingFunctionOrClassStaticBlock`, `GetFunctionFlags`
          const fnId = enclosingFn(checker, file, statementParent);
          if (fnId !== null && (hir.fns[fnId].flags & FLAGS_ASYNC) !== 0) {
            const deferred = emitHelpersSpan(checker, file, statementParent);
            if (deferred !== null) {
              const start = stmt.start;
              const end = endOfStmt(checker, file, s);
              const helpers = ASYNC_VALUES;
              requests.push(new Request(/* order */ [deferred, stmt.start, 0], start, end, helpers));
            }
          }
          continue;
        }
        break;
      case StmtKindTag.Var: {
        const decls = kind.value;
        if (scriptTargetCmp(target, ScriptTarget.ESNext) < 0) {
          const end = (decls.start + decls.len) >>> 0;
          const fromStart = decls.start;
          const end2 = (decls.start + decls.len) >>> 0;
          if (fromStart >= end2) continue;
          const first = varDeclIdFrom(fromStart);
          const kind = hir.varDecls[first].kind;
          if (!(kind === VarKind.Using || kind === VarKind.AwaitUsing)) continue;
          const deferred = emitHelpersSpan(checker, file, { kind: ParentKind.VarInit, value: first });
          if (deferred === null) continue;
          const start = startAfterModifiers(checker, file, s);
          const end3 = endOfVarDeclList(checker, file, decls);
          const helpers = ADD_DISPOSABLE_RESOURCE_AND_DISPOSE_RESOURCES;
          requests.push(new Request(/* order */ [deferred, stmt.start, 0], start, end3, helpers));
          continue;
        }
        break;
      }
    }
  }
}

/**
 * True if `checkImportDeclaration` reaches the bindings in the clause of `import`, the top-level statement `s`:
 * `checkExternalImportOrExportDeclaration` and `checkGrammarImportClause` don't report an error for it.
 */
function emitHelpersImportClauseIsChecked(self: Checker, file: FileId, s: StmtId, import_: ImportId): boolean {
  const hir = checkerHir(self, file);
  if (atomIsNone(hir.imports[import_].spec) || !emitHelpersHasOnlyStringAttributes(self, file, s)) return false;
  // `grammarErrorOnNode` doesn't report anything in a file with parse errors, so no check bails out.
  return hasParseDiagnostics(hir) || grammarErrorOfImportClause(self, file, import_) === null;
}

/**
 * `checkExternalImportOrExportDeclaration`: true if every import attribute of the statement `s` is a string
 * literal.
 */
function emitHelpersHasOnlyStringAttributes(self: Checker, file: FileId, s: StmtId): boolean {
  const hir = checkerHir(self, file);
  const list = hir.importAttributes;
  if ((list !== null ? list.all() : []).length === 0) return true;
  const from = hir.stmts[s].start;
  const to = endOfStmt(self, file, s);
  const importAttributes = hir.importAttributes;
  const all: Lasting<[u32, u32][]> = importAttributes !== null ? importAttributes.all() : [];
  let found: boolean = true;
  for (const item of all) {
    const x = item[0];
    if (!(x >= from && x < to)) continue;
    const attributes = item[1];
    const kind = hir.exprs[attributes].kind;
    if (kind.kind === ExprKindTag.Object) {
      const props = kind.value;
      const fromStart = props.start;
      const end = (props.start + props.len) >>> 0;
      let holds: boolean = true;
      for (let i = fromStart; i < end; i++) {
        const p = propIdFrom(i);
        const exprId = hir.props[p].value;
        if (!(exprIdIsSome(exprId) && hir.exprs[exprId].kind.kind === ExprKindTag.String)) {
          holds = false;
          break;
        }
      }
      if (!holds) {
        found = false;
        break;
      }
    }
  }
  return found;
}

/** Start of the import or export specifier whose first name is at `name`: its `type` modifier, if it has one. */
function emitHelpersStartOfSpecifier(self: Checker, file: FileId, name: u32, typeOnly: boolean): u32 {
  const end = endOfTokenBefore(self, file, name);
  let isAfterType: boolean = typeOnly && end >= 4;
  if (isAfterType) {
    const all = cowDeref_U8s(checkerHir(self, file).text);
    const from = end - 4;
    isAfterType = from <= end && end <= all.length && isText(cut(all, from, end), "type");
  }
  if (isAfterType) return (end - 4) >>> 0;
  return name;
}

/** `checkVariableLikeDeclaration`, `checkObjectLiteralDestructuringPropertyAssignment` */
function emitHelpersOfRestElements(
  self: Checker,
  file: FileId,
  target: ScriptTarget,
  index: Pinned<ExprsByKind>,
  checked: Lasting<[ExprId, [u32, u32]][]>,
  requests: Pinned<Vec<Request>>,
): void {
  if (scriptTargetCmp(target, ScriptTarget.ES2018) >= 0) return;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const all = hir.patProps;
  for (let i = 0; i < all.length; i++) {
    const element = all[i];
    const p = i >>> 0;
    // `renamedBindingElementsInTypes`: `checkVariableLikeDeclaration` returns before it gets there.
    if (
      element.isRest &&
      !(isRenamedBindingElement(self, file, p) && returnsBeforeTypeOfSymbol(self, file, element.value)) &&
      !hir.isAmbient(hir.node<PatPropId>(p, patPropIdToNode))
    ) {
      const deferred = emitHelpersSpan(self, file, parentOfNode(self, file, { kind: ParentKind.PatPropDefault, value: p }));
      if (deferred !== null) {
        const [start, end]: [u32, u32] = errorRangeOfPatProp(self, file, p);
        requests.push(new Request(/* order */ [deferred, start, 0], start, end, /* helpers */ REST));
      }
    }
  }
  for (const e of index.of(ExprTag.Object)) {
    // One that isn't last is rejected (2462).
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Object) continue;
    const props = kind.value;
    const end = (props.start + props.len) >>> 0;
    const fromStart = props.start;
    const end2 = (props.start + props.len) >>> 0;
    if (fromStart >= end2) continue;
    const last = hir.props[propIdFrom(end2 - 1 - 0)];
    if (last.kind !== PropKind.Spread || exprIdIsNone(last.value) || !emitHelpersIsDestructured(self, file, e)) continue;
    const deferred = emitHelpersSpan(self, file, bound.parentOfExpr(e));
    if (deferred === null) continue;
    const dotsEnd = endOfTokenBefore(self, file, startOf(self, file, last.value));
    const start = Math.max(dotsEnd - 3, 0);
    requests.push(
      new Request(orderOfExpression(e, [deferred, start], checked), start, endOfExpr(self, file, last.value), /* helpers */ REST),
    );
  }
}

/**
 * True if `checkDestructuringAssignment` destructures the object literal `e`. When parenthesized, it's an ordinary
 * expression (`checkReferenceAssignment`).
 */
function emitHelpersIsDestructured(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let node: ExprId = e;
  for (;;) {
    if (isParenthesized(checkerHir(self, file), node)) return false;
    const parentOfExpr = bound.parentOfExpr(node);
    switch (parentOfExpr.kind) {
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        if (exprIdIsSome(parent)) {
          const kind = hir.exprs[parent].kind;
          if (kind.kind === ExprKindTag.Assign && kind.op === 255) return kind.target === node;
          if (kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Spread) node = parent;
          else return false;
          continue;
        }
        break;
      }
      case ParentKind.Prop: {
        const p = parentOfExpr.value;
        const owner = bound.propOwner[p];
        if (exprIdIsNone(owner) || hir.exprs[owner].kind.kind !== ExprKindTag.Object) return false;
        const kind = hir.props[p].kind;
        if (!(kind === PropKind.Init || kind === PropKind.Spread)) return false;
        node = owner;
        continue;
      }
      case ParentKind.Stmt: {
        const s = parentOfExpr.value;
        if (stmtIdIsSome(s)) {
          // `for ({ ...rest } of list)`
          const parentOfStmt = bound.parentOfStmt(s);
          if (parentOfStmt.kind === ParentKind.Stmt) {
            const l = parentOfStmt.value;
            if (stmtIdIsSome(l)) {
              const kind = hir.stmts[l].kind;
              if (kind.kind === StmtKindTag.ForOf && kind.left === s) return true;
            }
          }
          return false;
        }
        break;
      }
    }
    return false;
  }
}

/** The span from the `@` of the decorator whose expression is `e` to its end. */
function emitHelpersRangeOfDecorator(self: Checker, file: FileId, e: ExprId): [u32, u32] {
  "use inline";
  const decoratorSpan = decoratorPosition(self, file, e);
  return [decoratorSpan.atSign, decoratorSpan.end];
}

/** `checkDecorators`, `markDecoratorAliasReferenced` */
function emitHelpersOfDecorators(self: Checker, file: FileId, target: ScriptTarget, requests: Pinned<Vec<Request>>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const options = self.files.options;
  const decorated = pinned(new Vec<DecoratorOwner>());
  const list = hir.decorators;
  const all: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
  for (const [owner, e] of all) {
    // `firstDecorator`
    if (decorated.all().some(other => equalsDecoratorOwner(other, owner))) continue;
    decorated.push(owner);
    // `NodeCanBeDecorated`
    const list = bound.rejectedDecorators;
    if ((list !== null ? list.all() : []).includes(e)) continue;
    const deferred = emitHelpersSpan(self, file, bound.parentOfExpr(e));
    if (deferred === null) continue;
    let helpers: u32 = 0;
    if (options.experimentalDecorators) {
      helpers = (helpers | DECORATE) >>> 0;
      if (owner.kind === DecoratorOwnerKind.Param) helpers = (helpers | PARAM) >>> 0;
    } else if (scriptTargetCmp(target, ScriptTarget.ESNext) < 0) {
      helpers = (helpers | DECORATE) >>> 0;
      switch (owner.kind) {
        case DecoratorOwnerKind.Class: {
          const class_ = owner.value;
          const item = bound.classOwner[class_];
          if (
            item.kind === ClassOwnerKind.Stmt &&
            (atomIsNone(hir.classes[class_].name) || emitHelpersFirstTransformableStaticElement(self, file, class_, target) !== null)
          )
            helpers = (helpers | SET_FUNCTION_NAME) >>> 0;
          break;
        }
        case DecoratorOwnerKind.Member: {
          const m = owner.value;
          const member = hir.members[m];
          if (member.key.kind === PropKeyKind.Private && (member.kind !== MemberKind.Property || (member.flags & FLAGS_ACCESSOR) !== 0))
            helpers = (helpers | SET_FUNCTION_NAME) >>> 0;
          const all = cowDeref_U8s(hir.text);
          const at = member.namePos;
          if (at < all.length && all[at] === ch("[")) helpers = (helpers | PROP_KEY) >>> 0;
          break;
        }
        case DecoratorOwnerKind.Param:
          break;
      }
    }
    // `markLinkedReferences` is a no-op under `verbatimModuleSyntax`.
    if (options.emitDecoratorMetadata && !options.verbatimModuleSyntax) helpers = (helpers | METADATA) >>> 0;
    if (helpers === 0) continue;
    const [start, end]: [u32, u32] = emitHelpersRangeOfDecorator(self, file, e);
    // `checkDecorators(node)` comes before anything else that checking `node` requests, and modifiers can
    // precede the first decorator.
    let node: Node;
    switch (owner.kind) {
      case DecoratorOwnerKind.Class: {
        const class_ = owner.value;
        node = hir.node<ClassId>(class_, classIdToNode);
        break;
      }
      case DecoratorOwnerKind.Member: {
        const m = owner.value;
        node = hir.node<MemberId>(m, memberIdToNode);
        break;
      }
      case DecoratorOwnerKind.Param: {
        const p = owner.value;
        node = hir.node<ParamId>(p, paramIdToNode);
        break;
      }
    }
    requests.push(new Request(/* order */ [deferred, Math.min(start, hir.start(node)), 0], start, end, helpers));
  }
}

/** `GetAllAccessorDeclarations` for the accessor `accessor` of `class`. */
function getAllAccessorDeclarations(checker: Checker, file: FileId, class_: ClassId, accessor: MemberId): AllAccessorDeclarations {
  const hir = checkerHir(checker, file);
  const node = hir.members[accessor];
  const isSetter = node.kind === MemberKind.Setter;
  const otherKind = isSetter ? MemberKind.Getter : MemberKind.Setter;
  const key = node.key;
  const hasDynamicName = key.kind === PropKeyKind.Computed && isDynamicName(hir, key.value);
  // "dynamic names can only be match up via checker symbol lookup"
  let otherAccessor: MemberId | null;
  if (hasDynamicName) {
    otherAccessor = null;
  } else {
    const accessorName = getPropertyNameForPropertyNameNode(checker, file, node.key, node.namePos);
    const accessorStatic = (node.flags & FLAGS_STATIC) !== 0;
    const self = hir.classes[class_].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    let found: u32 | null = null;
    for (let i = from; i < end; i++) {
      const item = memberIdFrom(i);
      const member = hir.members[item];
      if (
        member.kind === otherKind &&
        ((member.flags & FLAGS_STATIC) !== 0) === accessorStatic &&
        getPropertyNameForPropertyNameNode(checker, file, member.key, member.namePos) === accessorName
      ) {
        found = item;
        break;
      }
    }
    otherAccessor = found;
  }
  // `GetAllAccessorDeclarationsForDeclaration`
  let firstAccessor: u32;
  let secondAccessor: u32 | null;
  if (otherAccessor !== null && hir.members[otherAccessor].start < node.start) {
    firstAccessor = otherAccessor;
    secondAccessor = accessor;
  } else {
    firstAccessor = accessor;
    secondAccessor = otherAccessor;
  }
  return new AllAccessorDeclarations(firstAccessor, secondAccessor, isSetter ? accessor : otherAccessor);
}

/**
 * `ClassElementOrClassElementParameterIsDecorated` for the member `node` of the class `parent`, with
 * `useLegacyDecorators` taken from the options. `rejectedDecorators` has the results of `NodeCanBeDecorated` for
 * that setting.
 */
function classElementOrClassElementParameterIsDecorated(checker: Checker, file: FileId, node: MemberId, parent: ClassId): boolean {
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  const kind = hir.members[node].kind;
  let parameters: FnId;
  if (kind === MemberKind.Getter || kind === MemberKind.Setter) {
    const decls = getAllAccessorDeclarations(checker, file, parent, node);
    const accessors = decls.firstAccessor;
    const declsAccessors = decls.secondAccessor;
    let firstAccessorWithDecorators: u32 | null = null as u32 | null;
    for (const item of [accessors, declsAccessors] as const) {
      if (item === null) continue;
      const list = hir.decorators;
      const decoratorOwners: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
      if (decoratorOwners.some(x => equalsDecoratorOwner(x[0], { kind: DecoratorOwnerKind.Member, value: item }))) {
        firstAccessorWithDecorators = item;
        break;
      }
    }
    if (firstAccessorWithDecorators !== node) return false;
    const setAccessor = decls.setAccessor;
    parameters = setAccessor !== null ? hir.members[setAccessor].func : FN_ID_NONE;
  } else if (kind === MemberKind.Method) {
    parameters = hir.members[node].func;
  } else {
    parameters = FN_ID_NONE;
  }
  const of: DecoratorOwner = { kind: DecoratorOwnerKind.Member, value: node };
  const list = hir.decorators;
  const all: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
  if (
    all.some(
      item =>
        equalsDecoratorOwner(item[0], of) && !(bound.rejectedDecorators !== null ? bound.rejectedDecorators.all() : []).includes(item[1]),
    )
  )
    return true;
  if (!fnIdIsSome(parameters)) return false;
  const self = hir.fns[parameters].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  let holds: boolean = false;
  for (let i = from; i < end; i++) {
    const of2: DecoratorOwner = { kind: DecoratorOwnerKind.Param, value: paramIdFrom(i) };
    const list = hir.decorators;
    const decoratorOwners: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
    if (
      decoratorOwners.some(
        item =>
          equalsDecoratorOwner(item[0], of2) &&
          !(bound.rejectedDecorators !== null ? bound.rejectedDecorators.all() : []).includes(item[1]),
      )
    ) {
      holds = true;
      break;
    }
  }
  return holds;
}

/** `GetErrorRangeForNode` of `getFirstTransformableStaticClassElement`. */
function emitHelpersFirstTransformableStaticElement(
  checker: Checker,
  file: FileId,
  class_: ClassId,
  target: ScriptTarget,
): [u32, u32] | null {
  // `willTransformPrivateElementsOrClassStaticBlocks`. Otherwise decorators aren't transformed either.
  if (scriptTargetCmp(target, ScriptTarget.ESNext) >= 0) return null;
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  const options = checker.files.options;
  // `NodeIsDecorated`
  // `willTransformStaticElementsOfDecoratedClass`
  let classDecorator: ExprId | null;
  if (options.experimentalDecorators) {
    classDecorator = null;
  } else {
    const owner: DecoratorOwner = { kind: DecoratorOwnerKind.Class, value: class_ };
    const list = hir.decorators;
    const all: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
    const found: [DecoratorOwner, u32] | null =
      all.find(
        item =>
          equalsDecoratorOwner(item[0], owner) &&
          !(bound.rejectedDecorators !== null ? bound.rejectedDecorators.all() : []).includes(item[1]),
      ) ?? null;
    classDecorator = found !== null ? found[1] : null;
  }
  const self = hir.classes[class_].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const m = memberIdFrom(i);
    const member = hir.members[m];
    if (classDecorator !== null) {
      if (classElementOrClassElementParameterIsDecorated(checker, file, m, class_))
        return emitHelpersRangeOfDecorator(checker, file, classDecorator);
    }
    // `IsPrivateIdentifierClassElementDeclaration`, `IsInitializedProperty`
    const isTransformed =
      member.kind === MemberKind.StaticBlock ||
      holdsFor(
        (member.flags & FLAGS_STATIC) !== 0 &&
          (member.key.kind === PropKeyKind.Private ||
            (!options.emitStandardClassFields && (member.kind as MemberKind) === MemberKind.Property && exprIdIsSome(member.init))),
        it => it,
      );
    if (isTransformed) return errorRangeOfMember(checker, file, m);
  }
  return null;
}

/**
 * Returns the expressions of `file` whose check calls `checkExternalEmitHelpers` and that checking `file` reaches
 * before their regular position because something requests a type, in the order it reaches them, each with its
 * `emitHelpersOrderOfEarlyCheck`. `emitHelpersRequests` tests the conditions and makes the requests.
 */
function emitHelpersCheckedOutOfOrder(self: Checker, file: FileId): Vec<[ExprId, [u32, u32]]> {
  const hir = checkerHir(self, file);
  const early = pinned(new Vec<[u32, [u32, u32]]>());
  followCheck(self, file, true, (c, of, e, current) => {
    if (of !== file) return false;
    const kind = fileInCheckedKind(hir, e);
    let isRequesting: boolean;
    switch (kind.kind) {
      case ExprKindTag.Dot:
        isRequesting = isPrivateNameAt(hir, fileInNamePos(hir, e));
        break;
      case ExprKindTag.PrivateIdentifier:
      case ExprKindTag.Yield:
      case ExprKindTag.Object:
      case ExprKindTag.Class:
        isRequesting = true;
        break;
      default:
        isRequesting = false;
    }
    if (isRequesting) {
      const order = emitHelpersOrderOfEarlyCheck(c, file, e, current);
      if (order !== null) {
        if (!early.all().some(x => x[0] === e)) early.push([e, order]);
      }
    }
    return false;
  });
  return early.moved();
}

/**
 * Returns `Request.order` for `e` when something requests its type while `c.currentNode`, as set by
 * `checkSourceElement` or `checkDeferredNode`, is `node`. Returns `null` if `node` is the innermost source element
 * around `e`, because `e` is then checked in its regular order.
 */
function emitHelpersOrderOfEarlyCheck(self: Checker, file: FileId, e: ExprId, node: Node): [u32, u32] | null {
  const hir = checkerHir(self, file);
  if (emitHelpersSourceElement(hir, hir.parent(hir.node<ExprId>(e, exprIdToNode)))[0] === node) return null;
  const inside = emitHelpersSourceElement(hir, node)[1];
  // Nothing is deferred in an ambient context.
  const deferred = emitHelpersSpan(self, file, inside) ?? 0;
  return [deferred, hir.start(node)];
}

/**
 * The innermost node, `node` or an ancestor, that `checkSourceElement` or `checkDeferredNode` is called with and
 * that can contain an expression, plus the `Parent` of its direct children.
 */
function emitHelpersSourceElement(hir: Pinned<FileInInArena>, node: Node): [Node, Parent] {
  const isSourceElement = (n: Node): boolean => {
    const data = hir.data(n);
    switch (data.kind) {
      case NodeDataKind.Stmt:
      case NodeDataKind.VarDecl:
      case NodeDataKind.Param:
      case NodeDataKind.PatProp:
      case NodeDataKind.PatElem:
      case NodeDataKind.Member:
        return true;
      case NodeDataKind.Prop: {
        const p = data.value;
        const kind = hir.props[p].kind;
        if (kind === PropKind.Method || kind === PropKind.Getter || kind === PropKind.Setter) return true;
        return false;
      }
      case NodeDataKind.Expr: {
        const x = data.value;
        const kind = hir.exprs[x].kind;
        if (
          kind.kind === ExprKindTag.Fn ||
          kind.kind === ExprKindTag.Class ||
          kind.kind === ExprKindTag.Jsx ||
          (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void)
        )
          return true;
        return false;
      }
      default:
        return false;
    }
  };
  const sourceElement = hir.findAncestor(node, isSourceElement);
  const data = hir.data(sourceElement);
  let inside: Parent;
  switch (data.kind) {
    case NodeDataKind.Stmt:
      inside = { kind: ParentKind.Stmt, value: data.value };
      break;
    case NodeDataKind.VarDecl:
      inside = { kind: ParentKind.VarInit, value: data.value };
      break;
    case NodeDataKind.Param:
      inside = { kind: ParentKind.ParamDefault, value: data.value };
      break;
    case NodeDataKind.PatProp:
      inside = { kind: ParentKind.PatPropDefault, value: data.value };
      break;
    case NodeDataKind.PatElem:
      inside = { kind: ParentKind.PatElemDefault, value: data.value };
      break;
    case NodeDataKind.Member:
      inside = { kind: ParentKind.MemberInit, value: data.value };
      break;
    case NodeDataKind.Prop:
      inside = { kind: ParentKind.FnBody, value: hir.functionOf(sourceElement) };
      break;
    case NodeDataKind.Expr: {
      const x = data.value;
      const kind = hir.exprs[x].kind;
      if (kind.kind === ExprKindTag.Fn) {
        inside = { kind: ParentKind.FnBody, value: kind.value };
      } else if (kind.kind === ExprKindTag.Class) {
        const class_ = kind.value;
        const self2 = hir.classes[class_].members;
        const fromStart = self2.start;
        const end = (self2.start + self2.len) >>> 0;
        if (fromStart < end) {
          const m = memberIdFrom(fromStart);
          inside = { kind: ParentKind.MemberInit, value: m };
        } else {
          inside = { kind: ParentKind.ClassExtends, value: class_ };
        }
      } else {
        inside = { kind: ParentKind.Expr, value: x };
      }
      break;
    }
    default:
      inside = { kind: ParentKind.File };
  }
  return [sourceElement, inside];
}

/** `checkClassExpressionExternalHelpers` */
function emitHelpersOfClassExpressions(
  self: Checker,
  file: FileId,
  target: ScriptTarget,
  checked: Lasting<[ExprId, [u32, u32]][]>,
  requests: Pinned<Vec<Request>>,
): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  for (let i = 0; i < hir.classes.length; i++) {
    const class_ = hir.classes[i];
    const item = bound.classOwner[i];
    if (item.kind !== ClassOwnerKind.Expr) continue;
    const e = item.value;
    if (atomIsSome(class_.name) || exprIdIsNone(e)) continue;
    // `walkUpOuterExpressions`
    let node: ExprId = e;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(node);
      if (parentOfExpr.kind !== ParentKind.Expr) break;
      const outer = parentOfExpr.value;
      if (!exprIdIsSome(outer)) break;
      const kind = hir.exprs[outer].kind;
      let holds: boolean;
      switch (kind.kind) {
        case ExprKindTag.As:
        case ExprKindTag.Satisfies:
        case ExprKindTag.AsConst:
        case ExprKindTag.NonNull:
        case ExprKindTag.Instantiation:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds) break;
      node = outer;
    }
    // `IsNamedEvaluationSource`, and whether the name source is a property with a computed name.
    const parentOfExpr = bound.parentOfExpr(node);
    let hasComputedName: boolean;
    matched: {
      switch (parentOfExpr.kind) {
        case ParentKind.Prop: {
          const p = parentOfExpr.value;
          const prop = hir.props[p];
          const owner = bound.propOwner[p];
          const all = cowDeref_U8s(hir.text);
          const at = prop.pos;
          const isComputed = at < all.length && all[at] === ch("[");
          // `IsProtoSetter`
          const isProto =
            !isComputed && holdsFor(prop.key, key => key.kind === PropKeyKind.Name && isText(atoms(self).bytes(key.value), "__proto__"));
          if (prop.kind !== PropKind.Init || isProto || exprIdIsNone(owner) || hir.exprs[owner].kind.kind !== ExprKindTag.Object) continue;
          hasComputedName = isComputed;
          break matched;
        }
        case ParentKind.MemberInit: {
          const m = parentOfExpr.value;
          const all = cowDeref_U8s(hir.text);
          const at = hir.members[m].namePos;
          hasComputedName = at < all.length && all[at] === ch("[");
          break matched;
        }
        case ParentKind.VarInit: {
          const d = parentOfExpr.value;
          const pat = hir.varDecls[d].pat;
          if (hir.pats[pat].kind.kind === PatKindTag.Ident) {
            hasComputedName = false;
            break matched;
          }
          break;
        }
        case ParentKind.ParamDefault: {
          const p = parentOfExpr.value;
          const pat = hir.params[p].pat;
          if (hir.pats[pat].kind.kind === PatKindTag.Ident && (hir.params[p].flags & FLAGS_REST) === 0) {
            hasComputedName = false;
            break matched;
          }
          break;
        }
        case ParentKind.PatPropDefault: {
          const p = parentOfExpr.value;
          const pat = hir.patProps[p].value;
          if (hir.pats[pat].kind.kind === PatKindTag.Ident && !hir.patProps[p].isRest) {
            hasComputedName = false;
            break matched;
          }
          break;
        }
        case ParentKind.PatElemDefault: {
          const p = parentOfExpr.value;
          const pat = hir.patElems[p].pat;
          if (hir.pats[pat].kind.kind === PatKindTag.Ident && !hir.patElems[p].isRest) {
            hasComputedName = false;
            break matched;
          }
          break;
        }
        case ParentKind.Expr: {
          const outer = parentOfExpr.value;
          if (exprIdIsSome(outer)) {
            const kind = hir.exprs[outer].kind;
            if (
              kind.kind === ExprKindTag.Assign &&
              (kind.op === 255 ||
                (kind.op !== 255 &&
                  ((kind.op as BinOp) === BinOp.And || (kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.Nullish))) &&
              kind.value === node &&
              hir.exprs[kind.target].kind.kind === ExprKindTag.Ident &&
              !isParenthesized(checkerHir(self, file), kind.target)
            ) {
              hasComputedName = false;
            } else {
              continue;
            }
            break matched;
          }
          break;
        }
        case ParentKind.Stmt: {
          const s = parentOfExpr.value;
          if (stmtIdIsSome(s)) {
            const kind = hir.stmts[s].kind;
            if (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) {
              hasComputedName = false;
              break matched;
            }
          }
          break;
        }
      }
      continue;
    }
    const deferred = emitHelpersSpan(self, file, bound.parentOfExpr(e));
    if (deferred === null) continue;
    const id = i >>> 0;
    // `willTransformESDecorators`, `ClassOrConstructorParameterIsDecorated`
    let decorator: [DecoratorOwner, ExprId] | null;
    if (files.options.experimentalDecorators || scriptTargetCmp(target, ScriptTarget.ESNext) >= 0) {
      decorator = null;
    } else {
      const list = hir.decorators;
      const all: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
      decorator = all.find(item => equalsDecoratorOwner(item[0], { kind: DecoratorOwnerKind.Class, value: id })) ?? null;
    }
    const location: [u32, u32] | null =
      decorator !== null
        ? emitHelpersRangeOfDecorator(self, file, decorator[1])
        : emitHelpersFirstTransformableStaticElement(self, file, id, target);
    if (location === null) continue;
    const [start, end] = location;
    const helpers = hasComputedName ? SET_FUNCTION_NAME | PROP_KEY : SET_FUNCTION_NAME;
    requests.push(new Request(orderOfExpression(e, [deferred, class_.namePos], checked), start, end, helpers));
  }
}

/** `checkPropertyAccessExpressionOrQualifiedName`, `checkInExpression` */
function emitHelpersOfPrivateNames(
  self: Checker,
  file: FileId,
  target: ScriptTarget,
  index: Pinned<ExprsByKind>,
  checked: Lasting<[ExprId, [u32, u32]][]>,
  requests: Pinned<Vec<Request>>,
): void {
  if (scriptTargetCmp(target, ScriptTarget.ESNext) >= 0 && self.files.options.useDefineForClassFields) return;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (const e of index.of(ExprTag.Dot)) {
    if (fileInCheckedKind(hir, e).kind !== ExprKindTag.Dot) continue;
    if (!isPrivateNameAt(hir, fileInNamePos(hir, e))) continue;
    const deferred = emitHelpersSpan(self, file, bound.parentOfExpr(e));
    if (deferred === null) continue;
    const start = startInsideParentheses(self, file, e);
    const order = orderOfExpression(e, [deferred, start], checked);
    const end = endInsideParentheses(self, file, e);
    const assignmentTargetKind = bound.getAssignmentTargetKind(hir, e);
    let helpers: u32;
    switch (assignmentTargetKind) {
      case AssignmentKind.None:
        helpers = CLASS_PRIVATE_FIELD_GET;
        break;
      case AssignmentKind.Definite:
        helpers = CLASS_PRIVATE_FIELD_SET;
        break;
      default:
        helpers = CLASS_PRIVATE_FIELD_SET | CLASS_PRIVATE_FIELD_GET;
        break;
    }
    requests.push(new Request(order, start, end, helpers));
  }
  for (const e of index.of(ExprTag.Binary)) {
    const kind = hir.exprs[e].kind;
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.In)) continue;
    const left = kind.left;
    const start = hir.exprs[left].pos;
    if (hir.exprs[left].kind.kind === ExprKindTag.PrivateIdentifier && !isParenthesized(checkerHir(self, file), left)) {
      const deferred = emitHelpersSpan(self, file, bound.parentOfExpr(e));
      if (deferred !== null)
        requests.push(
          new Request(
            orderOfExpression(left, [deferred, start], checked),
            start,
            endOfNameAt(self, file, start),
            /* helpers */ CLASS_PRIVATE_FIELD_IN,
          ),
        );
    }
  }
}
