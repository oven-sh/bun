"use on demand";
"use among threads";
import { concat, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, endsWithText, isText, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { caught, holdsFor, unreachable } from "../../../rust/core.ts";
import { anyFrom, either } from "../../../rust/lists.ts";
import { Vec, mappedList, pinned, roomy, sortPart, vecCopied, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray, swap } from "dough";
import { contains, containsChar } from "../../bun-core/string/immutable.ts";
import { boxU8sCmp, u32AndU32AndBoolCmpOrd2, u32AndU32AndOptionU8sAndU8sCmpOrd2, u32Cmp } from "../../common/answers.ts";
import { RSplit, Split } from "../../model/core/slice/iter.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  type Interner,
  KNOWN_process,
  KNOWN_with,
  OfU32,
  type SemaAtom,
  Worker,
  __proto__,
  apply,
  bun_test,
  call,
  createMockFromModule,
  doMock,
  doUnmock,
  dontMock,
  getBuiltinModule,
  global,
  globalThis,
  importActual,
  importMock,
  jest,
  jest_globals,
  mock,
  module,
  node_process,
  node_worker_threads,
  require,
  requireActual,
  requireMock,
  resolve,
  self_,
  setup,
  toMatchInlineSnapshot,
  toThrowErrorMatchingInlineSnapshot,
  unmock,
  vi,
  vitest,
  worker_threads,
} from "../atom.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  FnOwnerKind,
  MemberOwnerKind,
  ParentKind,
  PatParentKind,
  type ScopeId,
  ScopeKindTag,
  type SymbolId,
  equalsParent,
  scopeIdSome,
} from "../bind/index.ts";
import { BindingInitializerKind, BindingTag, CommonJsVariable, equalsBinding } from "../bind/runtime.ts";
import { type Constant, ConstantKind, type Decisions, FoldedValueKind } from "../fold.ts";
import { Passes, findExportOfModule, findMembersBelowModule } from "../fold/string-affixes.ts";
import {
  BinOp,
  type CallId,
  type ClassId,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  type FnId,
  IdList,
  type ImportedFileChanger,
  MemberKind,
  OfClassId,
  OfExprId,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  VarKind,
  equalsPropKey,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInBranches,
  fileInIdAt,
  fileInImportAttributeValue,
  memberIdFrom,
  paramIdFrom,
  propIdFrom,
} from "../hir.ts";
import {
  EXPR_FLAGS_OPTIONAL_CHAIN_LINK,
  EXPR_FLAGS_RESOLVED_AT_RUNTIME,
  MemberKeyKind,
  fileInExprFlags,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../hir/expr-flags.ts";
import {
  Alternatives,
  type CallerRelativeRead,
  type ChangedPath,
  ExportedFileChanger,
  ImportSite,
  type ImportSiteKind,
  ImportSiteKindTag,
  type ImportSpecifier,
  ImportSpecifierKind,
  type NamedPath,
  OwnUrlArgument,
  ResolvedForm,
  type ResolvedFrom,
  ResolvedFromKind,
  type ScanInputs,
  WorkerName,
  importSiteKindCall,
  resolvedFormCmp,
} from "../import-sites.ts";
import {
  type Findings,
  Folder,
  type FollowerMode,
  type Found,
  OfFollowerMode,
  UnknownValues,
  WrittenNames,
  askedOfDataFilesTake,
  askedOfOwnExportsTake,
  findAlternatives,
  findElementsOfListThatNothingChanges,
  findNamesAsWritten,
  findPathAroundParameter,
  findTextsOfKey,
  findWorkerNames,
  namesOwnUrl,
  writesUrlPath,
} from "./alternatives.ts";
import { type ModuleRelativeReads, TextsOfFile, findFilePathOperands, findListIteratedByRead } from "./changed-files.ts";
import {
  OwnRequireKind,
  STEPS_LEFT_ALL,
  type StepsLeft,
  Text,
  UrlsHanded,
  findImportedExport,
  findOwnRequire,
  followSettledBindings,
  followToOwnRequire,
  holdsImportMetaRequire,
  isNothing,
  mayBeModified,
  mayRequireGetMembers,
  settledSymbol,
} from "./made-requires.ts";
import {
  type Candidate,
  addForwardingFunctions,
  collectCandidates,
  findDatabaseRead,
  findNamedPaths,
  findPathsCreated,
  isRelativePath,
} from "./named-paths.ts";
import { findNamesExportedFor, findParameterNamed } from "./parameters.ts";
import { type FileInInArena, NodeDataKind } from "../node.ts";
import { sharedSortUnstable, sharedSortUnstable2, sharedSortUnstableByKey } from "../util.ts";

const WORDS_THAT_MOCK_LOOKS_FOR_IN_FACTORY: [Bytes, Bytes, Bytes] = [
  letters("importOriginal"),
  letters("importActual"),
  letters("requireActual"),
];

const NAMES_WORD_THAT_MOCK_LOOKS_FOR_TABLE: Lasting<Bytes[]> = [
  WORDS_THAT_MOCK_LOOKS_FOR_IN_FACTORY[0],
  WORDS_THAT_MOCK_LOOKS_FOR_IN_FACTORY[1],
  WORDS_THAT_MOCK_LOOKS_FOR_IN_FACTORY[2],
];

export function namesWordThatMockLooksFor(text: Bytes): boolean {
  return NAMES_WORD_THAT_MOCK_LOOKS_FOR_TABLE.some(x => contains(text, x));
}

export function maySpellWordThatMockLooksFor(text: Bytes): boolean {
  return namesWordThatMockLooksFor(text) || containsChar(text, ch("\\")) || contains(text, letters("&#"));
}

/** What the text of a file has that its comments may spell a word of `WORDS_THAT_MOCK_LOOKS_FOR_IN_FACTORY` with. */
export class MockWordsInText implements Value {
  constructor(
    readonly namesWord: boolean,
    readonly hasCharacterReference: boolean,
  ) {}

  static of(text: Bytes): MockWordsInText {
    "use inline";
    return new MockWordsInText(namesWordThatMockLooksFor(text), contains(text, letters("&#")));
  }

  /** True if `part` of that text may spell such a word. */
  mayBeSpelledIn(part: Bytes): boolean {
    return (
      containsChar(part, ch("\\")) ||
      (this.namesWord && namesWordThatMockLooksFor(part)) ||
      (this.hasCharacterReference && contains(part, letters("&#")))
    );
  }
}

export function callSiteKind(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, call: ExprId): ImportSiteKind | null {
  const form = findCallForm(hir, call);
  if (form === null) return null;
  const callSite = findCallSite(Text.of(hir, bound, null), call, form, STEPS_LEFT_ALL);
  return callSite !== null ? callSite.kind : null;
}

export function callSiteArguments(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, call: ExprId): IdList<ExprId> | null {
  const form = findCallForm(hir, call);
  if (form === null) return null;
  const callSite = findCallSite(Text.of(hir, bound, null), call, form, STEPS_LEFT_ALL);
  return callSite !== null ? callSite.args : null;
}

export function findRequestOfExports(text: Text, call: ExprId, left: StepsLeft): ExprId | null {
  const form = findCallForm(text.hir, call);
  if (form === null) return null;
  const site = findCallSite(text, call, form, left);
  if (site === null) return null;
  if (form.kind !== CallFormKind.Call) return null;
  if (hasFixedCallee(text, form.callee, site.kind, left)) {
    const range = site.args.range();
    const ids = text.hir.ids;
    const [rangeFrom, to] = range;
    return rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
  }
  return null;
}

function hasFixedCallee(text: Text, callee: ExprId, kind: ImportSiteKind, left: StepsLeft): boolean {
  const { hir, bound } = text;
  const left2 = left.withoutChoices();
  const callee2 = fileInSkipTypeAssertions(hir, callee);
  switch (kind.kind) {
    case ImportSiteKindTag.Require: {
      const follow = followToOwnRequire(text, callee2, left2);
      if (follow !== null && follow.kind === OwnRequireKind.OfFile) return !mayBeModified(hir, bound, CommonJsVariable.Require);
      if (
        follow !== null &&
        (follow.kind === OwnRequireKind.Made ||
          follow.kind === OwnRequireKind.MadeForPath ||
          follow.kind === OwnRequireKind.OfOtherFile ||
          follow.kind === OwnRequireKind.MadeInOtherFile)
      )
        return true;
      if (follow !== null && follow.kind === OwnRequireKind.MadeForChoice) return false;
      const key = fileInMemberKey(hir, callee2);
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const name = getValueOfMemberKey(key[1]);
        if (name === require) return !mayBeModified(hir, bound, CommonJsVariable.Require);
      }
      if (key !== null) {
        const object = key[0];
        const object2 = fileInSkipTypeAssertions(hir, object);
        return (
          isFreeCommonJs(hir, bound, object2, CommonJsVariable.Require) &&
          !mayBeModified(hir, bound, CommonJsVariable.Require) &&
          !mayRequireGetMembers(hir, bound)
        );
      }
      return false;
    }
    case ImportSiteKindTag.ImportMetaRequire:
      return !bound.importMetaMayBeModified();
    case ImportSiteKindTag.GetBuiltinModule: {
      if (!left2.passesGetBuiltinModule) return false;
      const key = fileInMemberKey(hir, callee2);
      return key !== null && isProcess(hir, bound, fileInSkipTypeAssertions(hir, key[0]), [globalThis]);
    }
    default:
      return false;
  }
}

export function exprKind(hir: Pinned<FileInInArena>, e: ExprId): ExprKind | null {
  "use inline";
  return e < hir.exprs.length ? hir.exprs[e].kind : null;
}

const enum CallFormKind {
  ImportCall,
  Call,
}
type CallForm =
  | { readonly kind: CallFormKind.ImportCall; readonly args: IdList<ExprId> }
  | { readonly kind: CallFormKind.Call; readonly callee: ExprId; readonly args: IdList<ExprId> };

function findCallForm(hir: Pinned<FileInInArena>, e: ExprId): CallForm | null {
  const kind = exprKind(hir, e);
  if (kind === null) return null;
  if (kind.kind === ExprKindTag.ImportCall) return { kind: CallFormKind.ImportCall, args: kind.args };
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    return { kind: CallFormKind.Call, callee: hir.calls[call].callee, args: hir.calls[call].args };
  }
  return null;
}

export class RequireCall implements Value {
  constructor(readonly args: IdList<ExprId>) {}
}

export function findRequireCall(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions> | null,
  callee: ExprId,
  args: IdList<ExprId>,
): RequireCall | null {
  "use inline";
  const text = Text.of(hir, bound, decisions);
  return followToRequireCall(text, callee, args, STEPS_LEFT_ALL);
}

function followToRequireCall(text: Text, callee: ExprId, args: IdList<ExprId>, left: StepsLeft): RequireCall | null {
  const hir = text.hir;
  const callee2 = fileInSkipTypeAssertions(hir, callee);
  if (followToOwnRequire(text, callee2, left) !== null) return new RequireCall(args);
  const key = fileInMemberKey(hir, callee2);
  if (key === null) return null;
  if (key[1].kind !== MemberKeyKind.Name) return null;
  const object = key[0];
  const name = getValueOfMemberKey(key[1]);
  const require = fileInSkipTypeAssertions(hir, object);
  if (!((name === call && args.len > 1) || (name === apply && args.len === 2))) return null;
  if (followToOwnRequire(text, require, left.withoutChoices()) === null) return null;
  if (name === call && args.len > 1) return new RequireCall(IdList.new((args.start + 1) >>> 0, (args.len - 1) >>> 0));
  if (name === apply && (args.len as usize) === 2) {
    const kind = exprKind(hir, fileInSkipTypeAssertions(hir, fileInIdAt(hir, args, 1)));
    if (!(kind !== null && kind.kind === ExprKindTag.Array)) return null;
    const elements = kind.value;
    let isListOfValues = !elements.isEmpty();
    if (isListOfValues) {
      const range = elements.range();
      const all = hir.ids;
      const [from, to] = range;
      isListOfValues = !anyFrom(from, to, i => {
        const element = exprIdFrom(all[i]);
        const kind = exprKind(hir, element);
        return kind === null || (kind !== null && (kind.kind === ExprKindTag.Missing || kind.kind === ExprKindTag.Spread));
      });
    }
    return isListOfValues ? new RequireCall(elements) : null;
  }
  return null;
}

class CallSite implements Value {
  constructor(
    readonly kind: ImportSiteKind,
    readonly args: IdList<ExprId>,
    readonly moduleRequireObject: ExprId | null,
  ) {}
}

function findCallSite(text: Text, call: ExprId, form: CallForm, left: StepsLeft): CallSite | null {
  const { hir, bound } = text;
  if (form.kind === CallFormKind.ImportCall) return new CallSite({ kind: ImportSiteKindTag.ImportCall, value: call }, form.args, null);
  const { callee: callee2, args: args2 } = form;
  const args = args2;
  if (args.isEmpty()) return null;
  const callee3 = fileInSkipTypeAssertions(hir, callee2);
  const found = followToRequireCall(text, callee3, args, left);
  if (found !== null) {
    return new CallSite({ kind: ImportSiteKindTag.Require, value: call }, found.args, findModulePrintedAsRequire(hir, bound, callee3));
  }
  if (holdsImportMetaRequire(hir, bound, callee3)) {
    return new CallSite({ kind: ImportSiteKindTag.ImportMetaRequire, value: call }, args, null);
  }
  const key = fileInMemberKey(hir, callee3);
  if (key === null) return null;
  if (key[1].kind !== MemberKeyKind.Name) return null;
  const keyObject = key[0];
  const name = getValueOfMemberKey(key[1]);
  const object = fileInSkipTypeAssertions(hir, keyObject);
  const kind = exprKind(hir, object);
  const isImportMeta = kind !== null && kind.kind === ExprKindTag.ImportMeta;
  if (name === require) {
    if (isImportMeta) return new CallSite({ kind: ImportSiteKindTag.ImportMetaRequire, value: call }, args, null);
    const isModule = isFreeCommonJs(hir, bound, object, CommonJsVariable.Module);
    return isModule ? new CallSite({ kind: ImportSiteKindTag.Require, value: call }, args, null) : null;
  }
  if (name === resolve) {
    if (isImportMeta) return new CallSite({ kind: ImportSiteKindTag.ImportMetaResolve, value: call }, args, null);
    const isRequire = followToOwnRequire(text, object, left.withoutChoices()) !== null;
    return isRequire ? new CallSite({ kind: ImportSiteKindTag.RequireResolve, value: call }, args, null) : null;
  }
  if (name === getBuiltinModule) {
    const onProcess = isProcess(hir, bound, object, [globalThis, global]);
    return onProcess ? new CallSite({ kind: ImportSiteKindTag.GetBuiltinModule, value: call }, args, null) : null;
  }
  const exprKind2 = exprKind(hir, fileInIdAt(hir, args, 0));
  const isWrittenOut = exprKind2 !== null && exprKind2.kind === ExprKindTag.String;
  if (isMockModule(hir, bound, object, name) || (isWrittenOut && isModuleOfPlugin(hir, bound, object, name))) {
    return new CallSite({ kind: ImportSiteKindTag.MockModule, value: call }, args, null);
  }
  if ((name === importActual || name === importMock) && mayBeExportOfTestRunner(hir, bound, object, [vi, vitest])) {
    return new CallSite({ kind: ImportSiteKindTag.ImportByTestRunner, value: call }, args, null);
  }
  const requires = requireActual;
  const requires2 = requireMock;
  const requires3 = createMockFromModule;
  if ((name === requires || name === requires2 || name === requires3) && mayBeExportOfTestRunner(hir, bound, object, [jest])) {
    return new CallSite({ kind: ImportSiteKindTag.RequireByTestRunner, value: call }, args, null);
  }
  return null;
}

export function isModuleCallOfPlugin(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, call: ExprId): boolean {
  const kind = exprKind(hir, call);
  if (!(kind !== null && kind.kind === ExprKindTag.Call)) return false;
  const call2 = kind.value;
  const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, hir.calls[call2].callee));
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (isModuleOfPlugin(hir, bound, fileInSkipTypeAssertions(hir, object), name)) return true;
  }
  return false;
}

function isModuleOfPlugin(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: ExprId, name: SemaAtom): boolean {
  if (name !== module) return false;
  const symbol = settledSymbol(hir, bound, object);
  if (symbol === null) return false;
  const all = bound.symbol(symbol).decls;
  let found: boolean = false;
  for (const item of all) {
    if (item.kind === DeclKind.Param) {
      const pattern = item.value;
      const x = bound.patParent[pattern];
      if (x.kind === PatParentKind.Param) {
        const parameter = x.value;
        const function_ = bound.paramFn[parameter];
        const owner = bound.fns[function_].owner;
        if (owner.kind === FnOwnerKind.Expr) {
          const value = owner.value;
          const self2 = hir.fns[function_].params;
          const fromStart = self2.start;
          const end = (self2.start + self2.len) >>> 0;
          if (fromStart < end && paramIdFrom(fromStart) === parameter) {
            const parentOfExpr = bound.parentOfExpr(value);
            if (
              parentOfExpr.kind === ParentKind.Prop &&
              equalsPropKey(hir.props[parentOfExpr.value].key, { kind: PropKeyKind.Name, value: setup })
            ) {
              found = true;
              break;
            }
          }
        }
      }
    }
  }
  return found;
}

function isMockModule(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, object: ExprId, name: SemaAtom): boolean {
  "use inline";
  let holders: Lasting<SemaAtom[]>;
  if (name === module) holders = [mock];
  else if (name === mock || name === doMock) holders = [jest, vi, vitest];
  else return false;
  return mayBeExportOfTestRunner(hir, bound, object, holders);
}

function isNameThatTranspilerKnows(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  object: ExprId,
  holders: Lasting<SemaAtom[]>,
): boolean {
  const kind = exprKind(hir, object);
  if (kind !== null && kind.kind === ExprKindTag.Ident) {
    const symbolId = settledSymbol(hir, bound, object);
    const imported = symbolId !== null ? findImportedExport(hir, bound, symbolId) : null;
    if (imported !== null && imported[1] !== null) {
      const specifier = imported[0];
      const export_ = imported[1];
      if ((specifier === bun_test || specifier === jest_globals || specifier === vitest) && holders.includes(export_)) return true;
    }
    return false;
  }
  if (kind !== null && kind.kind === ExprKindTag.Cond) {
    return isFreeName(hir, bound, fileInBranches(hir, kind.branches).yes, holders) && mayBeExportOfTestRunner(hir, bound, object, holders);
  }
  return false;
}

function readsFrameOfCaller(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, call: CallId): boolean {
  const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
  const key = fileInMemberKey(hir, callee);
  if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return false;
  const object = key[0];
  const name = getValueOfMemberKey(key[1]);
  if (name === toMatchInlineSnapshot || name === toThrowErrorMatchingInlineSnapshot) return true;
  let holders: Lasting<SemaAtom[]>;
  if (name === mock || name === doMock || name === unmock) holders = [vi, vitest, jest];
  else if (name === doUnmock || name === importActual || name === importMock) holders = [vi, vitest];
  else if (name === dontMock || name === requireActual || name === requireMock || name === createMockFromModule) holders = [jest];
  else return false;
  const object2 = fileInSkipTypeAssertions(hir, object);
  return isNameThatTranspilerKnows(hir, bound, object2, holders);
}

export function endsInCallThatReadsFrameOfCaller(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, value: ExprId): boolean {
  const kind = exprKind(hir, fileInSkipTypeAssertions(hir, value));
  if (kind !== null && kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    return readsFrameOfCaller(hir, bound, call);
  }
  if (kind !== null && kind.kind === ExprKindTag.Cond) {
    const branches2 = fileInBranches(hir, kind.branches);
    const { yes, no } = branches2;
    return endsInCallThatReadsFrameOfCaller(hir, bound, yes) || endsInCallThatReadsFrameOfCaller(hir, bound, no);
  }
  if (
    kind !== null &&
    kind.kind === ExprKindTag.Binary &&
    (kind.op === BinOp.Comma || kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish)
  ) {
    return endsInCallThatReadsFrameOfCaller(hir, bound, kind.right);
  }
  return false;
}

function isExportOfTestRunner(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  object: ExprId,
  holders: Lasting<SemaAtom[]>,
): boolean {
  const object2 = findReceiverOfFirstMethod(hir, object);
  if (object2 === null) return false;
  let object3: ExprId = object2;
  const symbolId = settledSymbol(hir, bound, object3);
  const imported = symbolId !== null ? (findImportedExport(hir, bound, symbolId) ?? findRequiredExport(hir, bound, symbolId)) : null;
  const isTestRunner = (specifier: SemaAtom): boolean => specifier === bun_test || specifier === jest_globals || specifier === vitest;
  if (imported !== null && imported[1] !== null) {
    const specifier = imported[0];
    const export_ = imported[1];
    if (isTestRunner(specifier) && holders.includes(export_)) return true;
  }
  const findConstant = (e: ExprId): Constant | null => {
    const kind = exprKind(hir, e);
    if (kind !== null && kind.kind === ExprKindTag.String) {
      const text = kind.value;
      return { kind: ConstantKind.String, value: text };
    }
    return null;
  };
  const passes = Passes.default();
  const membersBelowModule = findMembersBelowModule(hir, bound, object3, findConstant, isTestRunner, passes);
  if (membersBelowModule !== null) {
    const members = membersBelowModule.all();
    if (members.length === 1 && holders.includes(members[0])) return true;
  }
  const members = pinned(new Vec<u32>());
  for (;;) {
    const key = fileInMemberKey(hir, object3);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) break;
    const below = key[0];
    const name = getValueOfMemberKey(key[1]);
    members.push(name);
    object3 = fileInSkipTypeAssertions(hir, below);
  }
  const symbol = settledSymbol(hir, bound, object3);
  if (symbol === null) return false;
  const bindingInitializer = bound.bindingInitializer(hir, symbol);
  let source: ExprId;
  if (bindingInitializer.kind === BindingInitializerKind.Expression) {
    source = bindingInitializer.value;
  } else if (bindingInitializer.kind === BindingInitializerKind.PatternProperty) {
    const bindingInitializerSource = bindingInitializer.source;
    const all = bindingInitializer.path.all();
    for (let i = all.length - 1; i >= 0; i--) members.push(all[i]);
    source = bindingInitializerSource;
  } else {
    return false;
  }
  const passes2 = Passes.default();
  const below = findMembersBelowModule(hir, bound, source, findConstant, isTestRunner, passes2);
  if (below === null) return false;
  members.add(below.all());
  const members2 = members.all();
  return members2.length === 1 && holders.includes(members2[0]);
}

function findReceiverOfFirstMethod(hir: Pinned<FileInInArena>, object: ExprId): ExprId | null {
  for (;;) {
    const kind = exprKind(hir, object);
    if (!(kind !== null && kind.kind === ExprKindTag.Call)) break;
    const call = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const key = fileInMemberKey(hir, callee);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return null;
    const receiver = key[0];
    object = fileInSkipTypeAssertions(hir, receiver);
  }
  return object;
}

function findRequiredExport(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  symbol: SymbolId,
): [SemaAtom, SemaAtom | null] | null {
  const all = bound.symbol(symbol).decls;
  let found: [u32, u32 | null] | null = null;
  for (const item of all) {
    const f = (given: Decl): [SemaAtom, SemaAtom | null] | null => {
      if (!(given.kind === DeclKind.Var || given.kind === DeclKind.Require)) return null;
      const name = given.value;
      const item = bound.patParent[name];
      if (item.kind !== PatParentKind.Prop) return null;
      const { first: names, second: property } = item;
      const boundItem = bound.patParent[names];
      if (boundItem.kind !== PatParentKind.Var) return null;
      const declarator = boundItem.value;
      const property2 = hir.patProps[property];
      const key = property2.key;
      if (key.kind !== PropKeyKind.Name) return null;
      const export_ = key.value;
      if (property2.isRest || exprIdIsSome(property2.default_)) return null;
      const loaded = fileInSkipTypeAssertions(hir, hir.varDecls[declarator].init);
      const callForm = findCallForm(hir, loaded);
      if (!(callForm !== null && callForm.kind === CallFormKind.Call)) return null;
      const { callee, args } = callForm;
      const callee2 = fileInSkipTypeAssertions(hir, callee);
      const text = Text.of(hir, bound, null);
      const found = followToRequireCall(text, callee2, args, STEPS_LEFT_ALL);
      let args2: IdList<ExprId>;
      if (found !== null) args2 = found.args;
      else if (found === null && holdsImportMetaRequire(hir, bound, callee2)) args2 = args;
      else return null;
      if (args2.isEmpty()) return null;
      const kind = exprKind(hir, fileInSkipTypeAssertions(hir, fileInIdAt(hir, args2, 0)));
      if (kind !== null && kind.kind === ExprKindTag.String) {
        const specifier = kind.value;
        return [specifier, export_];
      }
      return null;
    };
    const atom = f(item);
    if (atom !== null) {
      found = atom;
      break;
    }
  }
  return found;
}

function mayBeExportOfTestRunner(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  object: ExprId,
  holders: Lasting<SemaAtom[]>,
): boolean {
  if (isExportOfTestRunner(hir, bound, object, holders)) return true;
  const object2 = findReceiverOfFirstMethod(hir, object);
  if (object2 === null) return false;
  const kind = exprKind(hir, object2);
  if (kind !== null && kind.kind === ExprKindTag.Cond) {
    const branches2 = fileInBranches(hir, kind.branches);
    const all: Lasting<u32[]> = [branches2.yes, branches2.no];
    return all.some(x => mayBeExportOfTestRunner(hir, bound, fileInSkipTypeAssertions(hir, x), holders));
  }
  const symbol = settledSymbol(hir, bound, object2);
  if (symbol === null) return false;
  const all = bound.symbol(symbol).decls;
  let found: boolean = false;
  for (const item of all) {
    if (item.kind === DeclKind.Var) {
      const pattern = item.value;
      const x = bound.patParent[pattern];
      if (x.kind === PatParentKind.Prop) {
        const property = x.second;
        const default_ = hir.patProps[property].default_;
        if (exprIdIsSome(default_) && isExportOfTestRunner(hir, bound, fileInSkipTypeAssertions(hir, default_), holders)) {
          found = true;
          break;
        }
      }
    }
  }
  return found;
}

export function isFreeName(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId, names: Lasting<SemaAtom[]>): boolean {
  const kind = exprKind(hir, e);
  const x = kind !== null && kind.kind === ExprKindTag.Ident && names.includes(kind.value);
  return x && bound.binding(e).kind === BindingTag.Free && bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: e }) === null;
}

export function isProcess(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  e: ExprId,
  globalObjects: Lasting<SemaAtom[]>,
): boolean {
  const e2 = followSettledBindings(hir, bound, e);
  if (isFreeName(hir, bound, e2, [KNOWN_process])) return true;
  const symbolId = settledSymbol(hir, bound, e2);
  const imported = symbolId !== null ? findImportedExport(hir, bound, symbolId) : null;
  if (imported !== null && imported[1] === null) {
    const specifier = imported[0];
    return specifier === KNOWN_process || specifier === node_process;
  }
  const key = fileInMemberKey(hir, e2);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (name === KNOWN_process && isFreeName(hir, bound, followSettledBindings(hir, bound, object), globalObjects)) return true;
  }
  return false;
}

export function isInWithScope(bound: Pinned<BoundInInArena>, ident: ExprId): boolean {
  let scope: ScopeId | null = bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: ident });
  for (;;) {
    if (scope === null) break;
    const data = bound.scopes[scope];
    if (data.kind.kind === ScopeKindTag.With) return true;
    scope = scopeIdSome(data.parent);
  }
  return false;
}

export function isFreeCommonJs(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId, variable: CommonJsVariable): boolean {
  const kind = exprKind(hir, e);
  return (
    kind !== null &&
    kind.kind === ExprKindTag.Ident &&
    equalsBinding(bound.binding(e), { kind: BindingTag.CommonJs, value: variable }) &&
    !isInWithScope(bound, e)
  );
}

export function findModulePrintedAsRequire(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, access: ExprId): ExprId | null {
  const key = fileInMemberKey(hir, access);
  if (key === null) return null;
  if (!(key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === require)) return null;
  const object = key[0];
  const module = fileInSkipTypeAssertions(hir, object);
  const isLink = (fileInExprFlags(hir, access) & EXPR_FLAGS_OPTIONAL_CHAIN_LINK) !== 0;
  if (isLink || !isFreeCommonJs(hir, bound, module, CommonJsVariable.Module)) return null;
  let callee: ExprId = access;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(callee);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const parent = parentOfExpr.value;
    const kind = exprKind(hir, parent);
    if (kind === null) return null;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      return hir.calls[call].callee === callee ? module : null;
    }
    if (fileInTypeAssertionOperand(hir, parent) !== null) callee = parent;
    else return null;
  }
}

export function isLinkedByBundler(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, site: ImportSiteKind): boolean {
  if (site.kind === ImportSiteKindTag.ImportMetaRequire) return false;
  if (site.kind !== ImportSiteKindTag.Require) return true;
  const call = site.value;
  const kind = exprKind(hir, call);
  if (!(kind !== null && kind.kind === ExprKindTag.Call)) return false;
  const call2 = kind.value;
  const callee = fileInSkipTypeAssertions(hir, hir.calls[call2].callee);
  return (
    hir.calls[call2].args.len === 1 &&
    (isFreeCommonJs(hir, bound, callee, CommonJsVariable.Require) || findModulePrintedAsRequire(hir, bound, callee) !== null)
  );
}

export function isNameReadByTranspiler(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  site: ImportSiteKind,
): boolean {
  if (site.kind === ImportSiteKindTag.ImportMetaRequire || site.kind === ImportSiteKindTag.GetBuiltinModule) return false;
  if (site.kind !== ImportSiteKindTag.Require) return true;
  const call = site.value;
  const callForm = findCallForm(hir, call);
  if (!(callForm !== null && callForm.kind === CallFormKind.Call)) return false;
  const { callee, args } = callForm;
  const text = Text.of(hir, bound, decisions);
  if (args.len !== 1) return false;
  const follow = followToOwnRequire(text, callee, STEPS_LEFT_ALL.withoutChoices());
  return follow !== null && follow.kind === OwnRequireKind.OfFile;
}

export function isNameWrittenOut(hir: Pinned<FileInInArena>, name: ExprId): boolean {
  for (;;) {
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, name)].kind;
    switch (kind.kind) {
      case ExprKindTag.String:
        return true;
      case ExprKindTag.Template: {
        const [from2, to]: [usize, usize] = kind.exprs.range();
        return from2 >= to;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Add) {
          const left = kind.left;
          if (isNameWrittenOut(hir, kind.right)) {
            name = left;
            continue;
          }
        }
        break;
      case ExprKindTag.Cond: {
        const branches2 = fileInBranches(hir, kind.branches);
        const { yes, no } = branches2;
        if (!isNameWrittenOut(hir, yes)) return false;
        name = no;
        continue;
      }
    }
    return false;
  }
}

function readPathGivenToCreateRequire(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  given: ExprId,
  pathsRead: Pinned<Vec<[ExprId, SemaAtom]>>,
): ResolvedFrom | null {
  const asked = pinned(new Vec<[u32, u32]>());
  const found = findAlternatives(inputs, writtenNames, asked, given, Folder.OfFile, null, null, null);
  if (found === null) throw new ThrownUnreadPath(true);
  const resolvedForm = found.resolvedForm;
  const isUrlFromOwnFile = resolvedForm !== null && (resolvedForm === ResolvedForm.Url || resolvedForm === ResolvedForm.UrlObject);
  const x = found.startAtOwnDirectory || isUrlFromOwnFile;
  const item = found.alternatives.length === 1 ? found.alternatives.room[0] : null;
  if (!(found.alternatives.length === 1 && item !== null && item.kind === ImportSpecifierKind.Constant && x && !found.isFromDataFile))
    throw new ThrownUnreadPath(true);
  const path = item.value;
  const above = inputs.atoms.bytes(path);
  const fromOwnFolder = isUrlFromOwnFile && startsWithText(above, "../") ? inputs.atoms.intern(concat(letters("./"), above).bytes()) : path;
  const text = inputs.atoms.bytes(fromOwnFolder);
  const below = stripPrefix(text, "./");
  if (below === null) {
    pathsRead.push([given, fromOwnFolder]);
    return { kind: ResolvedFromKind.PathFromOwnFolder, value: fromOwnFolder };
  }
  const last = pinned(new RSplit(new Split<u8, Bytes>(below, given => given === ch("/"), false))).value.nextBack();
  if (last !== null && ((last.length === 1 && last[0] === ch(".")) || isText(last, ".."))) throw new ThrownUnreadPath(true);
  pathsRead.push([given, fromOwnFolder]);
  if (last !== null && last.length === below.length) return null;
  return { kind: ResolvedFromKind.PathFromOwnFolder, value: fromOwnFolder };
}

function findPathToResolveFrom(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  call: ExprId,
  startsAtOwnDirectory: boolean,
  pathsRead: Pinned<Vec<[ExprId, SemaAtom]>>,
): ResolvedFrom | null {
  const { hir, bound, decisions } = inputs;
  const callForm = findCallForm(hir, call);
  if (!(callForm !== null && callForm.kind === CallFormKind.Call)) return null;
  const callee = fileInSkipTypeAssertions(hir, callForm.callee);
  const key = fileInMemberKey(hir, callee);
  const object = key !== null ? key[0] : null;
  const written = object !== null ? fileInSkipTypeAssertions(hir, object) : null;
  const all: Lasting<(u32 | null)[]> = [callee, written];
  for (const require of all) {
    if (require === null) continue;
    const ownRequire = findOwnRequire(hir, bound, decisions, require);
    if (ownRequire !== null && (ownRequire.kind === OwnRequireKind.OfOtherFile || ownRequire.kind === OwnRequireKind.MadeInOtherFile)) {
      const path = ownRequire.value;
      if (!startsAtOwnDirectory) return { kind: ResolvedFromKind.File, value: path };
    }
    if (ownRequire !== null && ownRequire.kind === OwnRequireKind.MadeForPath) {
      const path = ownRequire.value;
      if (!startsAtOwnDirectory) return readPathGivenToCreateRequire(inputs, writtenNames, path, pathsRead);
    }
  }
  return null;
}

function findFoldersListedForResolve(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  arguments_: IdList<ExprId>,
): Vec<SemaAtom> {
  const { hir, bound, atoms } = inputs;
  if (arguments_.len < 2) return new Vec<u32>();
  const options = fileInSkipTypeAssertions(hir, fileInIdAt(hir, arguments_, 1));
  if (isNothing(hir, bound, options)) return new Vec<u32>();
  const kind = hir.exprs[options].kind;
  if (kind.kind !== ExprKindTag.Object) throw new ThrownUnreadFolders(true);
  const properties = kind.value;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  let found: boolean = true;
  for (let i = from; i < end; i++) {
    const id = propIdFrom(i);
    const kind = hir.props[id].kind;
    const propKind = kind as PropKind;
    if (!(
      (propKind === PropKind.Init || propKind === PropKind.Shorthand) &&
      holdsFor(hir.props[id].key, key => (key as PropKey).kind === PropKeyKind.Name)
    )) {
      found = false;
      break;
    }
  }
  if (!found) throw new ThrownUnreadFolders(true);
  const paths: PropKey = { kind: PropKeyKind.Name, value: atoms.intern(letters("paths")) };
  const fromStart = properties.start;
  const end2 = (properties.start + properties.len) >>> 0;
  const all: Pinned<Vec<PropId>> = new Vec<u32>();
  all.reserve(Math.max(end2 - fromStart, 0));
  for (let i = fromStart; i < end2; i++) all.push(propIdFrom(i));
  let left = all.all();
  let property: u32 | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (!equalsPropKey(hir.props[item].key, paths)) continue;
    property = item;
    break;
  }
  let result: u32 | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (!equalsPropKey(hir.props[item].key, paths)) continue;
    result = item;
    break;
  }
  if (property === null) return new Vec<u32>();
  if (!(property !== null && result === null && arguments_.len === 2)) throw new ThrownUnreadFolders(true);
  const foldersListedUnder = findFoldersListedUnder(inputs, writtenNames, property);
  if (foldersListedUnder === null) throw new ThrownUnreadFolders(true);
  return foldersListedUnder.moved();
}

function findFoldersListedUnder(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  property: PropId,
): Pinned<Vec<SemaAtom>> | null {
  const hir = inputs.hir;
  const folders = findElementsOfListThatNothingChanges(inputs, writtenNames, hir.props[property].value);
  if (folders === null) return null;
  const range = folders.range();
  const all = hir.ids;
  const [from, to] = range;
  const vec = pinned(new Vec<u32>());
  let found: boolean = true;
  for (let i = from; i < to; i++) {
    const f = (folder: ExprId): SemaAtom | null => {
      const asked = pinned(new Vec<[u32, u32]>());
      const found = findAlternatives(inputs, writtenNames, asked, folder, Folder.OfFile, null, null, null);
      if (found === null) return null;
      const item = found.alternatives.length === 1 ? found.alternatives.room[0] : null;
      if (
        found.alternatives.length === 1 &&
        item !== null &&
        item.kind === ImportSpecifierKind.Constant &&
        found.startAtOwnDirectory &&
        !found.isFromDataFile
      ) {
        return item.value;
      }
      return null;
    };
    const atom = f(exprIdFrom(all[i]));
    if (atom !== null) vec.push(atom);
    if (atom === null) {
      found = false;
      break;
    }
  }
  return found ? vec : null;
}

class ScannedCalls implements Value {
  constructor(
    readonly alternatives: Inline<Pinned<Vec<ImportSpecifier>>>,
    readonly pathsFromOwnDirectory: Inline<Pinned<Vec<ExprId>>>,
    readonly answersOfResolvers: Inline<Pinned<Vec<[ExprId, ResolvedForm]>>>,
    readonly namesOfWorkers: Inline<Pinned<Vec<WorkerName>>>,
    readonly pathsOfChangedFiles: Inline<Pinned<Vec<ChangedPath>>>,
    readonly moduleRelativeReads: Inline<Pinned<Vec<[ExprId, SemaAtom]>>>,
    readonly moduleRelativePatterns: Inline<Pinned<Vec<[ExprId, SemaAtom, SemaAtom]>>>,
    readonly readsRuledOut: Inline<Pinned<Vec<[ExprId, SemaAtom]>>>,
    readonly patternsRuledOut: Inline<Pinned<Vec<[ExprId, SemaAtom, SemaAtom]>>>,
    readonly callerRelativeReads: Inline<Pinned<Vec<CallerRelativeRead>>>,
    readonly unknownPathReads: Inline<Pinned<Vec<ExprId>>>,
    readonly pathListings: Inline<Pinned<Vec<ExprId>>>,
    readonly foldersEntered: Inline<Pinned<Vec<[ExprId, SemaAtom]>>>,
    readonly readsBelowWorkingFolder: Inline<Pinned<Vec<[ExprId, SemaAtom]>>>,
    readonly namedPaths: Inline<Pinned<Vec<NamedPath>>>,
    readonly pathsCreated: Inline<Pinned<Vec<SemaAtom>>>,
    readonly webAssemblyNames: Inline<Pinned<Vec<[ExprId, SemaAtom]>>>,
    readonly readingFunctions: Inline<Pinned<Vec<SymbolId>>>,
    readonly ownFolderArguments: Inline<Pinned<Vec<[ExprId, ExprId | null]>>>,
    readonly pathQueries: Inline<Pinned<Vec<ExprId>>>,
    readonly knownLoadNames: Inline<Pinned<Vec<[ExprId, SemaAtom]>>>,
    readonly ownUrlArguments: Inline<Pinned<Vec<OwnUrlArgument>>>,
    readonly exportedFileChangers: Inline<Pinned<Vec<ExportedFileChanger>>>,
    readonly otherFileQueries: Inline<Pinned<Vec<[SemaAtom, SemaAtom]>>>,
    readonly dataFileQueries: Inline<Pinned<Vec<[SemaAtom, SemaAtom]>>>,
    readonly ownPathQueries: Inline<Pinned<Vec<[SemaAtom, SemaAtom]>>>,
    readonly ownExportQueries: Inline<Pinned<Vec<SemaAtom>>>,
    readonly namesFromDataFiles: Inline<Pinned<Vec<[SemaAtom, ExprId, boolean]>>>,
    readonly namesResolvedFromListedFolders: Inline<Pinned<Vec<[SemaAtom, SemaAtom, ExprId]>>>,
    readonly optionsOfResolvesWithUnreadFolders: Inline<Pinned<Vec<ExprId>>>,
    readonly keysStoredInCaches: Inline<Pinned<Vec<[ExprId, ImportSpecifier]>>>,
    readonly moduleRequireObjects: Inline<Pinned<Vec<ExprId>>>,
    readonly requiresOfOtherFiles: Inline<Pinned<Vec<[u32, ResolvedFrom]>>>,
  ) {}
}

export function scanCalls(inputs: Pinned<ScanInputs>, sites: Pinned<Vec<ImportSite>>): ScannedCalls {
  const { hir, bound, decisions } = inputs;
  const alternatives = pinned(FoundAlternatives.default());
  const urlsHanded = pinned(UrlsHanded.default());
  const moduleRequireObjects = pinned(new Vec<u32>());
  const requiresOfOtherFiles = pinned(new Vec<[u32, ResolvedFrom]>());
  const pathsGivenToCreateRequire = pinned(new Vec<[u32, u32]>());
  const namesOfWorkers = pinned(new Vec<WorkerName>());
  const pathsOfChangedFiles = pinned(new Vec<ChangedPath>());
  const moduleRelativeReads = pinned(new Vec<[u32, u32]>());
  const moduleRelativePatterns = pinned(new Vec<[u32, u32, u32]>());
  const readsRuledOut = pinned(new Vec<[u32, u32]>());
  const patternsRuledOut = pinned(new Vec<[u32, u32, u32]>());
  const callerRelativeReads = pinned(new Vec<CallerRelativeRead>());
  const unknownPathReads = pinned(new Vec<u32>());
  const pathListings = pinned(new Vec<u32>());
  const enteredOperands = pinned(new Vec<u32>());
  const foldersEntered = pinned(new Vec<[u32, u32]>());
  const readsBelowWorkingFolder = pinned(new Vec<[u32, u32]>());
  const pathQueries = pinned(new Vec<u32>());
  const reads = pinned(new Vec<[u32, boolean]>());
  const fileObjectPaths = pinned(new Vec<[u32, u32]>());
  const changedOperands = pinned(new Vec<u32>());
  const operandsThatMayChange = pinned(new Vec<u32>());
  const walkedLists = pinned(new Vec<[u32, boolean]>());
  const knownLoadNames = pinned(new Vec<[u32, u32]>());
  const followedLoads = pinned(new Vec<u32>());
  let hasUnknownLoad: boolean = false;
  const namesOfFile = pinned(alternatives.writtenNames.ofSameFile());
  const ownUrlArguments = pinned(new Vec<OwnUrlArgument>());
  let textsOfFile: Pinned<TextsOfFile> | null = null as Pinned<TextsOfFile> | null;
  const exportedFileChangers = pinned(new Vec<ExportedFileChanger>());
  const keysStoredInCaches = pinned(new Vec<[u32, ImportSpecifier]>());
  const namesResolvedFromListedFolders = pinned(new Vec<[u32, u32, u32]>());
  const optionsOfResolvesWithUnreadFolders = pinned(new Vec<u32>());
  const candidates = pinned(new Vec<Candidate>());
  const knownOperands = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
  const namedPaths = pinned(new Vec<NamedPath>());
  const createdOperands = pinned(new Vec<u32>());
  const pathsCreated = pinned(new Vec<u32>());
  const webAssemblyNames = pinned(new Vec<[u32, u32]>());
  const readingFunctions = pinned(new Vec<u32>());
  const ownFolderArguments = pinned(new Vec<[u32, u32 | null]>());
  const end = hir.exprs.length;
  for (let index = 0; index < end; index++) {
    if (bound.mayNameOwnPath() && !decisions.isDeadExpr(index) && bound.parentOfExpr(index).kind !== ParentKind.None)
      collectCandidates(inputs, index, candidates, createdOperands);
    const form = findCallForm(hir, index);
    if (form === null) {
      const kind = hir.exprs[index].kind;
      switch (kind.kind) {
        case ExprKindTag.New: {
          const name = findNameOfWorker(inputs, index, alternatives);
          if (name !== null) namesOfWorkers.push(name);
          if (!decisions.isDeadExpr(index)) {
            const read = findDatabaseRead(inputs, index);
            if (read !== null) reads.push([read, false]);
          }
          continue;
        }
        case ExprKindTag.Index: {
          const key = findKeyStoredInCache(inputs, index, alternatives);
          if (key !== null) keysStoredInCaches.push(key);
          continue;
        }
        case ExprKindTag.String: {
          const name = kind.value;
          if (endsWithText(inputs.atoms.bytes(name), ".wasm") && isRelativePath(inputs.atoms.bytes(name)) && !decisions.isDeadExpr(index)) {
            webAssemblyNames.push([index, name]);
            continue;
          }
          break;
        }
      }
      continue;
    }
    const isDead = decisions.isDeadExpr(index);
    const isDeadInBunRun = isDead && decisions.asFoldedByBunRun().isDeadExpr(index);
    if (bound.parentOfExpr(index).kind === ParentKind.None || isDeadInBunRun) continue;
    const callForm = form;
    if (!isDead && callForm.kind === CallFormKind.Call) {
      const kind = exprKind(hir, callForm.callee);
      if (kind !== null && kind.kind === ExprKindTag.Super) {
        const nameOfWorker = findNameOfWorker(inputs, index, alternatives);
        if (nameOfWorker !== null) namesOfWorkers.push(nameOfWorker);
        continue;
      }
    }
    const callForm2 = form;
    if (!isDead && callForm2.kind === CallFormKind.Call) {
      const { callee, args } = callForm2;
      const named = findFilePathOperands(inputs, callee, args);
      if (named !== null) {
        const read = named.read;
        if (read !== null) reads.push([read, named.isQuery]);
      }
      const listIteratedByRead = findListIteratedByRead(inputs, callee, args);
      if (listIteratedByRead !== null) {
        const [list, isQuery] = listIteratedByRead;
        const names = alternatives.writtenNames;
        const written = findElementsOfListThatNothingChanges(inputs, names, list);
        let idList: IdList<ExprId> | null;
        if (written !== null) {
          const range = written.range();
          const all = hir.ids;
          const [from, to] = range;
          idList = !anyFrom(from, to, i => {
            const it = exprIdFrom(all[i]);
            return hir.exprs[it].kind.kind === ExprKindTag.Spread;
          })
            ? written
            : null;
        } else {
          idList = null;
        }
        if (idList !== null) {
          const range = idList.range();
          const all = hir.ids;
          const [from, to] = range;
          for (let i = from; i < to; i++) {
            const it = exprIdFrom(all[i]);
            reads.push([it, isQuery]);
          }
        } else {
          walkedLists.push([list, isQuery]);
        }
      }
      if (bound.mayNameOwnPath()) ownUrlArguments.add(findOwnUrlArguments(hir, bound, callee, args).all());
      if (named !== null) {
        knownOperands.extend2(named.made);
        const parentOfExpr = bound.parentOfExpr(index);
        const isDiscarded = parentOfExpr.kind === ParentKind.Stmt && hir.stmts[parentOfExpr.value].kind.kind === StmtKindTag.Expr;
        const namedMade = named.made;
        const made = namedMade !== null && !isDiscarded ? namedMade : null;
        if (made !== null) fileObjectPaths.push([made, index]);
        const all = named.changed.all();
        if (named.mayCallAnotherFunction) {
          for (const item of all) operandsThatMayChange.push(item[0].operand);
        } else {
          for (const item of all) changedOperands.push(item[0].operand);
        }
        const created = named.created;
        if (created !== null) createdOperands.push(created);
        knownOperands.extend2(named.created);
        const operand = named.listed;
        if (operand !== null) {
          reads.push([operand, false]);
          pathListings.push(operand);
        }
        const entered = named.entered;
        if (entered !== null) enteredOperands.push(entered);
        for (const item of named.changed.all()) {
          let changed = item[0];
          const around = item[1];
          const names = alternatives.namesFromDataFiles.length;
          const next = pathSpecifier(inputs, changed.operand, alternatives);
          changed = changed.withPath(next);
          alternatives.namesFromDataFiles.truncate(names);
          const path = changed.path;
          if (!(path.kind === ImportSpecifierKind.Constant || path.kind === ImportSpecifierKind.OneOf)) {
            const path2 = findPathBelowWorkingDirectory(inputs, changed.operand, alternatives);
            if (path2 !== null) changed = changed.withPath(path2);
          }
          if (around !== null) {
            const next = writeAround(inputs, changed, around, alternatives);
            changed = changed.withPath(next);
          }
          if (changed.path.kind !== ImportSpecifierKind.Unknown) pathsOfChangedFiles.push(changed);
          const changedPath = changed.path;
          if (changedPath.kind === ImportSpecifierKind.Constant || changedPath.kind === ImportSpecifierKind.OneOf) continue;
          exportedFileChangers.add(findExportsThatTake(inputs, alternatives.writtenNames, changed).all());
        }
      }
    }
    const text = Text.of(hir, bound, decisions);
    const withUrlsHanded = text.withUrlsHanded(urlsHanded);
    const found = findCallSite(withUrlsHanded, index, form, STEPS_LEFT_ALL);
    const old = urlsHanded.foundOwnFile;
    urlsHanded.foundOwnFile = false;
    const isUrlHanded = old && findCallSite(text, index, form, STEPS_LEFT_ALL) === null;
    if (found === null) continue;
    if (isDead) {
      const moduleRequireObject = found.moduleRequireObject;
      if (moduleRequireObject !== null) moduleRequireObjects.push(moduleRequireObject);
      continue;
    }
    const inFront = alternatives.lengths();
    let site = createCallSite(inputs, found, alternatives);
    if (isUrlHanded && !namesJsonAlone(inputs, site, alternatives)) {
      alternatives.cutBackTo(inFront);
      continue;
    }
    if (!isOrdinaryBuiltinCall(site)) {
      const moduleRequireObject = found.moduleRequireObject;
      if (moduleRequireObject !== null) moduleRequireObjects.push(moduleRequireObject);
      const specifier = site.specifier;
      const hasQuery = specifier.kind === ImportSpecifierKind.Constant && containsChar(inputs.atoms.bytes(specifier.value), ch("?"));
      const isFoundLate = isLoadFoundLate(hir, bound, decisions, index);
      if (hasQuery && isFoundLate) {
        site = site.withSpecifier({ kind: ImportSpecifierKind.Unknown });
        site = site.withIsHostValue(false);
      }
      const argument = site.specifierNode;
      const siteSpecifier = site.specifier;
      if (isFoundLate && !isUrlHanded && siteSpecifier.kind === ImportSpecifierKind.Constant) {
        const name = siteSpecifier.value;
        alternatives.namesFromDataFiles.push([name, argument, true]);
      }
      const startsAtOwnDirectory =
        decisions.isPathFromOwnDirectory(argument) ||
        (alternatives.pathsFromOwnDirectory.length > 0 &&
          alternatives.pathsFromOwnDirectory.room[alternatives.pathsFromOwnDirectory.length - 1] === argument);
      const writtenNames = alternatives.writtenNames;
      let path: ResolvedFrom | null | ThrownUnreadPath;
      try {
        path = findPathToResolveFrom(inputs, writtenNames, index, startsAtOwnDirectory, pathsGivenToCreateRequire);
      } catch (e) {
        if (!(e instanceof ThrownUnreadPath)) throw e;
        path = e;
      }
      if (!(path instanceof ThrownUnreadPath) && path !== null) requiresOfOtherFiles.push([sites.length, path]);
      else if (!(!(path instanceof ThrownUnreadPath) && path === null)) continue;
      if (site.kind.kind === ImportSiteKindTag.RequireResolve) {
        const folders = caught(
          (): Pinned<Vec<SemaAtom>> => findFoldersListedForResolve(inputs, writtenNames, found.args),
          ThrownUnreadFolders,
        );
        if (!(folders instanceof ThrownUnreadFolders)) {
          const specifier = site.specifier;
          if (specifier.kind === ImportSpecifierKind.Constant) {
            const name = specifier.value;
            for (const folder of folders.all()) namesResolvedFromListedFolders.push([name, folder, site.specifierNode]);
          }
        } else {
          optionsOfResolvesWithUnreadFolders.push(fileInIdAt(hir, found.args, 1));
        }
      }
      const kind = site.kind;
      const loads =
        kind.kind === ImportSiteKindTag.Require ||
        kind.kind === ImportSiteKindTag.ImportMetaRequire ||
        kind.kind === ImportSiteKindTag.ImportCall;
      const specifier2 = site.specifier as ImportSpecifier;
      const isPartlyUnknown = specifier2.kind === ImportSpecifierKind.Unknown || specifier2.kind === ImportSpecifierKind.Pattern;
      if (loads && isPartlyUnknown && !exprIdIsNone(argument)) {
        hasUnknownLoad = true;
        if (textsOfFile === null) {
          const texts = pinned(TextsOfFile.new(hir, bound, decisions, inputs.fold, inputs.file, inputs.atoms));
          textsOfFile = texts.sharingNames(namesOfFile);
        }
        const texts = textsOfFile!;
        const names = pinned(texts.findKnownLoadNames(argument));
        for (const name of names.all()) knownLoadNames.push([argument, name]);
      } else if (
        loads &&
        alternatives.pathsFromOwnDirectory.length > 0 &&
        alternatives.pathsFromOwnDirectory.room[alternatives.pathsFromOwnDirectory.length - 1] === argument
      ) {
        followedLoads.push(argument);
      }
      sites.push(site);
    }
  }
  // Another load may be given the same path.
  for (const argument of followedLoads.all()) {
    if (!hasUnknownLoad) continue;
    if (textsOfFile === null) {
      const texts = pinned(TextsOfFile.new(hir, bound, decisions, inputs.fold, inputs.file, inputs.atoms));
      textsOfFile = texts.sharingNames(namesOfFile);
    }
    const texts = textsOfFile!;
    const names = pinned(texts.findKnownLoadNames(argument));
    for (const name of names.all()) knownLoadNames.push([argument, name]);
  }
  fileObjectPaths.retain(it => {
    const path = it[0];
    if (changedOperands.all().includes(path) || reads.all().some(x => x[0] === path)) return false;
    const made = it[1];
    // A file object that nothing writes is read: its size, a slice of it or a `Response` made of it need the file.
    if (textsOfFile === null) {
      const texts = pinned(TextsOfFile.new(hir, bound, decisions, inputs.fold, inputs.file, inputs.atoms));
      textsOfFile = texts.sharingNames(namesOfFile);
    }
    const texts = textsOfFile!;
    return !texts.isWrittenAlone(made);
  });
  for (const fileObjectPath of fileObjectPaths.all()) reads.push([fileObjectPath[0], false]);
  const all = changedOperands.all();
  const operandsThatMayChangeAll = operandsThatMayChange.all();
  const createdOperandsAll = createdOperands.all();
  for (const operand of all) {
    if (textsOfFile === null) {
      const texts = pinned(TextsOfFile.new(hir, bound, decisions, inputs.fold, inputs.file, inputs.atoms));
      textsOfFile = texts.sharingNames(namesOfFile);
    }
    const texts = textsOfFile!;
    findPathsCreated(inputs, texts, operand, pathsCreated);
  }
  for (const operand of operandsThatMayChangeAll) {
    if (textsOfFile === null) {
      const texts = pinned(TextsOfFile.new(hir, bound, decisions, inputs.fold, inputs.file, inputs.atoms));
      textsOfFile = texts.sharingNames(namesOfFile);
    }
    const texts = textsOfFile!;
    findPathsCreated(inputs, texts, operand, pathsCreated);
  }
  for (const operand of createdOperandsAll) {
    if (textsOfFile === null) {
      const texts = pinned(TextsOfFile.new(hir, bound, decisions, inputs.fold, inputs.file, inputs.atoms));
      textsOfFile = texts.sharingNames(namesOfFile);
    }
    const texts = textsOfFile!;
    findPathsCreated(inputs, texts, operand, pathsCreated);
  }
  const readsAll = reads.all();
  const changedOperandsAll = changedOperands.all();
  for (const item of readsAll) knownOperands.insert(item[0]);
  for (const value of changedOperandsAll) knownOperands.insert(value);
  const foundReads = pinned(roomy<[u32, boolean, Pinned<ModuleRelativeReads>]>(reads.length));
  const unsure = pinned(HashMap.default2<ExprId, boolean, typeof OfExprId>(OfExprId));
  const all2 = reads.all();
  for (const [operand, isQuery] of all2) {
    if (textsOfFile === null) {
      const texts = pinned(TextsOfFile.new(hir, bound, decisions, inputs.fold, inputs.file, inputs.atoms));
      textsOfFile = texts.sharingNames(namesOfFile);
    }
    const texts = textsOfFile!;
    const found = pinned(texts.findModuleRelativeReads(operand));
    const foundCount = found.paths.length + found.patterns.length;
    const isKnown = texts.isPathFullyKnown(operand);
    if (!isKnown) unknownPathReads.push(operand);
    if (foundCount > 0 || !isKnown) {
      const x = unsure.findOrInsert(operand, false);
      unsure.rows.values.room[x] = either(unsure.rows.values.room[x], foundCount > 0);
    }
    foundReads.push([operand, isQuery, found]);
  }
  const x = unsure.rows.keys.length === 0;
  let executed: Pinned<HashMap<ExprId, [Pinned<Vec<SemaAtom>>, boolean], typeof OfExprId>>;
  if (x) {
    executed = HashMap.default2(OfExprId);
  } else {
    if (textsOfFile === null) {
      const texts = pinned(TextsOfFile.new(hir, bound, decisions, inputs.fold, inputs.file, inputs.atoms));
      textsOfFile = texts.sharingNames(namesOfFile);
    }
    const texts = textsOfFile!;
    executed = texts.findExecutedReads(unsure);
  }
  const executed2 = executed;
  const moduleRelativeReadss = foundReads.all();
  for (const [operand, isQuery, found] of moduleRelativeReadss) {
    if (textsOfFile === null) {
      const texts = pinned(TextsOfFile.new(hir, bound, decisions, inputs.fold, inputs.file, inputs.atoms));
      textsOfFile = texts.sharingNames(namesOfFile);
    }
    const texts = textsOfFile!;
    const finish = executed2.find(operand);
    if (finish !== null && !executed2.rows.values.room[finish][1]) {
      const paths = executed2.rows.values.room[finish][0];
      const all = paths.all();
      found.paths.add(all);
      sharedSortUnstableByKey(found.paths.all(), it => inputs.atoms.bytes(it), boxU8sCmp);
      found.paths.dedup((x, y) => x === y);
    }
    const finish2 = executed2.find(operand);
    if (finish2 !== null && executed2.rows.values.room[finish2][1]) {
      const paths = executed2.rows.values.room[finish2][0];
      if (enteredOperands.all().includes(operand)) {
        for (const path of found.paths.all()) foldersEntered.push([operand, path]);
      }
      const list = found.paths;
      let kept = 0;
      for (let i = 0; i < list.length; i++) {
        const item = list.room[i];
        if (!paths.all().includes(item)) swap(list.room, kept++, i);
      }
      list.length = kept;
      const old = pinned(found.paths.moved());
      found.paths.become(paths.clone());
      for (const item of old.all()) readsRuledOut.push([operand, item]);
      const foundOld = pinned(found.patterns.moved());
      found.patterns.become(new Vec<[u32, u32]>(64));
      for (const item of foundOld.all()) patternsRuledOut.push([operand, item[0], item[1]]);
    }
    if (enteredOperands.all().includes(operand)) {
      for (const path of found.paths.all()) foldersEntered.push([operand, path]);
    }
    for (const path of found.paths.all()) moduleRelativeReads.push([operand, path]);
    for (const item of found.belowWorkingFolder.all()) readsBelowWorkingFolder.push([operand, item]);
    for (const pattern of found.patterns.all()) moduleRelativePatterns.push([operand, pattern[0], pattern[1]]);
    if (isQuery) pathQueries.push(operand);
    for (const openParameter of found.openParameters.all()) {
      const functionOf = texts.findFunctionOf(openParameter);
      if (functionOf === null) continue;
      readingFunctions.push(functionOf);
    }
    if (found.openParameters.length > 0) {
      const parameter = found.openParameters.room[0];
      callerRelativeReads.add(texts.findCallerRelativeReads(operand, parameter, isQuery).all());
    }
  }
  for (const site of sites.all()) knownOperands.insert(site.specifierNode);
  for (const namesOfWorker of namesOfWorkers.all()) knownOperands.insert(namesOfWorker.argument);
  for (const candidate of candidates.all()) {
    if (!knownOperands.has(candidate.operand)) {
      const argument = candidate.findArgument();
      if (argument !== null) {
        const argument2 = argument[0];
        const kind = exprKind(hir, argument2);
        let holds: boolean;
        if (kind !== null && kind.kind === ExprKindTag.Call) {
          const call = kind.value;
          // What a read at a known path gives is the text of the file, not a path.
          const [from, to]: [usize, usize] = hir.calls[call].args.range();
          const range = hir.calls[call].args.range();
          const ids = hir.ids;
          const [rangeFrom, rangeTo] = range;
          let found: u32 | null = null;
          for (let i = rangeFrom; i < rangeTo; i++) {
            found = exprIdFrom(ids[i]);
            break;
          }
          const exprId = found;
          if (exprId !== null) {
            holds = knownOperands.has(exprId);
          } else {
            holds = false;
          }
        } else {
          holds = false;
        }
        const exprId = !holds ? argument : null;
        if (exprId !== null) ownFolderArguments.push(exprId);
      }
      if (textsOfFile === null) {
        const texts = pinned(TextsOfFile.new(hir, bound, decisions, inputs.fold, inputs.file, inputs.atoms));
        textsOfFile = texts.sharingNames(namesOfFile);
      }
      const texts = textsOfFile!;
      findNamedPaths(inputs, texts, candidate, namedPaths);
    }
  }
  sharedSortUnstable<SymbolId>(readingFunctions.all(), u32Cmp);
  readingFunctions.dedup((x, y) => x === y);
  if (readingFunctions.length !== 0) {
    if (textsOfFile === null) {
      const texts = pinned(TextsOfFile.new(hir, bound, decisions, inputs.fold, inputs.file, inputs.atoms));
      textsOfFile = texts.sharingNames(namesOfFile);
    }
    const texts = textsOfFile!;
    addForwardingFunctions(inputs, texts, readingFunctions);
  }
  const walkedListsAll = walkedLists.all();
  for (const [list, isQuery] of walkedListsAll) {
    if (textsOfFile === null) {
      const texts = pinned(TextsOfFile.new(hir, bound, decisions, inputs.fold, inputs.file, inputs.atoms));
      textsOfFile = texts.sharingNames(namesOfFile);
    }
    const texts = textsOfFile!;
    const paths = pinned(texts.findModuleRelativeElements(list));
    for (const path of paths.all()) moduleRelativeReads.push([list, path]);
    unknownPathReads.push(list);
    if (isQuery) pathQueries.push(list);
  }
  sharedSortUnstable<ExprId>(unknownPathReads.all(), u32Cmp);
  sharedSortUnstable<ExprId>(moduleRequireObjects.all(), u32Cmp);
  sharedSortUnstableByKey<[ExprId, SemaAtom], ExprId>(pathsGivenToCreateRequire.all(), it => it[0], u32Cmp);
  pathsGivenToCreateRequire.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  sharedSortUnstable<ExprId>(alternatives.pathsFromOwnDirectory.all(), u32Cmp);
  sharedSortUnstable2<u32, ResolvedForm>(alternatives.answersOfResolvers.all(), u32Cmp, resolvedFormCmp);
  sharedSortUnstableByKey(namesOfWorkers.all(), it => it.argument, u32Cmp);
  sharedSortUnstableByKey<[ExprId, ImportSpecifier], ExprId>(keysStoredInCaches.all(), it => it[0], u32Cmp);
  sharedSortUnstableByKey(
    exportedFileChangers.all(),
    (it: ExportedFileChanger): [u32, u32, boolean] => [it.export_, it.place, it.reachesBelow],
    u32AndU32AndBoolCmpOrd2,
  );
  exportedFileChangers.dedup((x, y) => x.equals(y));
  sharedSortUnstableByKey(
    callerRelativeReads.all(),
    (it: CallerRelativeRead): [u32, u32, [Bytes | null, Bytes]] => {
      const property = it.property;
      const texts = property !== null ? inputs.atoms.bytes(property) : null;
      const inputsTexts = inputs.atoms.bytes(it.path);
      return [it.function_, it.place, [texts, inputsTexts]];
    },
    u32AndU32AndOptionU8sAndU8sCmpOrd2,
  );
  callerRelativeReads.dedup((x, y) => x.equals(y));
  sharedSortUnstable<ExprId>(pathQueries.all(), u32Cmp);
  pathQueries.dedup((x, y) => x === y);
  sharedSortUnstable<ExprId>(pathListings.all(), u32Cmp);
  pathListings.dedup((x, y) => x === y);
  sortPart(knownLoadNames.room, 0, knownLoadNames.length, (x, y) => exprIdCmp(x[0], y[0]));
  const x2 = pinned(askedOfDataFilesTake(alternatives.otherFileQueries));
  const x3 = pinned(askedOfDataFilesTake(alternatives.dataFileQueries));
  const textsOfFile2 = textsOfFile;
  const alternatives2 = pinned(alternatives.found.moved());
  const pathsFromOwnDirectory = pinned(alternatives.pathsFromOwnDirectory.moved());
  const answersOfResolvers = pinned(alternatives.answersOfResolvers.moved());
  const ownPathQueries = textsOfFile2 !== null ? pinned(textsOfFile2.takeOwnPathQueries()) : pinned(new Vec<[u32, u32]>());
  const ownExportQueries = pinned(askedOfOwnExportsTake(alternatives.ownExportQueries));
  const namesFromDataFiles = pinned(alternatives.namesFromDataFiles.moved());
  return new ScannedCalls(
    alternatives2.moved(),
    pathsFromOwnDirectory.moved(),
    answersOfResolvers.moved(),
    namesOfWorkers.moved(),
    pathsOfChangedFiles.moved(),
    moduleRelativeReads.moved(),
    moduleRelativePatterns.moved(),
    readsRuledOut.moved(),
    patternsRuledOut.moved(),
    callerRelativeReads.moved(),
    unknownPathReads.moved(),
    pathListings.moved(),
    foldersEntered.moved(),
    readsBelowWorkingFolder.moved(),
    namedPaths.moved(),
    pathsCreated.moved(),
    webAssemblyNames.moved(),
    readingFunctions.moved(),
    ownFolderArguments.moved(),
    pathQueries.moved(),
    knownLoadNames.moved(),
    ownUrlArguments.moved(),
    exportedFileChangers.moved(),
    /* otherFileQueries */ x2.moved(),
    /* dataFileQueries */ x3.moved(),
    ownPathQueries.moved(),
    ownExportQueries.moved(),
    namesFromDataFiles.moved(),
    namesResolvedFromListedFolders.moved(),
    optionsOfResolvesWithUnreadFolders.moved(),
    keysStoredInCaches.moved(),
    moduleRequireObjects.moved(),
    requiresOfOtherFiles.moved(),
  );
}

export function isSiteOfHandedUrl(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  call: ExprId,
): boolean {
  "use inline";
  const text = Text.of(hir, bound, decisions);
  const form = findCallForm(hir, call);
  return form !== null && findCallSite(text, call, form, STEPS_LEFT_ALL) === null;
}

export function isLoadFoundLate(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  call: ExprId,
): boolean {
  const form = findCallForm(hir, call);
  if (form === null) return false;
  const text = Text.of(hir, bound, decisions);
  return findCallSite(text, call, form, STEPS_LEFT_ALL.withoutLate()) === null;
}

function namesModuleCache(inputs: Pinned<ScanInputs>, table: ExprId): boolean {
  const { hir, bound, decisions, atoms } = inputs;
  const table2 = followSettledBindings(hir, bound, table);
  const key = fileInMemberKey(hir, table2);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (isText(atoms.bytes(name), "cache")) {
      const object2 = fileInSkipTypeAssertions(hir, object);
      return isFreeCommonJs(hir, bound, object2, CommonJsVariable.Require);
    }
  }
  const findConstant = (e: ExprId): Constant | null => {
    const constant = decisions.constant(hir, e);
    if (constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone) {
      const constant2 = constant.value;
      return constant2;
    }
    return null;
  };
  const isModule = (specifier: SemaAtom): boolean => {
    const bytes = atoms.bytes(specifier);
    if (isText(bytes, "module") || isText(bytes, "node:module")) return true;
    return false;
  };
  const exportOfModule = findExportOfModule(hir, bound, table2, findConstant, isModule);
  return exportOfModule !== null && isText(atoms.bytes(exportOfModule), "_cache");
}

function findKeyStoredInCache(
  inputs: Pinned<ScanInputs>,
  entry: ExprId,
  alternatives: Pinned<FoundAlternatives>,
): [ExprId, ImportSpecifier] | null {
  const { hir, bound, decisions } = inputs;
  const kind = exprKind(hir, entry);
  if (kind === null) return null;
  if (kind.kind !== ExprKindTag.Index) return null;
  const exprId = fileInMemberKey(hir, entry);
  if (exprId === null) return null;
  if (exprId[1].kind !== MemberKeyKind.Computed) return null;
  const table = exprId[0];
  const key = getValueOfMemberKey(exprId[1]);
  let target: ExprId = entry;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(target);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) !== target) break;
    target = parent;
  }
  const parentOfExpr = bound.parentOfExpr(target);
  done: {
    if (parentOfExpr.kind === ParentKind.Expr) {
      const parent = parentOfExpr.value;
      const kind = exprKind(hir, parent);
      if (kind !== null && kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) break done;
    }
    if (bound.getAssignmentTarget(hir, target) === null) return null;
  }
  if (decisions.isDeadExpr(entry) || !namesModuleCache(inputs, table)) return null;
  const texts = findTextsOfKey(inputs, alternatives.writtenNames, alternatives.dataFileQueries, key);
  if (texts === null) return null;
  let text: ImportSpecifier;
  if (texts.length === 1) {
    const only = texts.room[0];
    text = only;
  } else {
    const first = alternatives.found.length;
    alternatives.found.add(texts.all());
    text = { kind: ImportSpecifierKind.OneOf, value: new Alternatives(first, texts.length) };
  }
  return [key, text];
}

function isWorkerThreads(specifier: SemaAtom): boolean {
  "use inline";
  return specifier === worker_threads || specifier === node_worker_threads;
}

const enum ConstructorKind {
  Worker,
  Class,
  Other,
}
type Constructor =
  | { readonly kind: ConstructorKind.Worker }
  | { readonly kind: ConstructorKind.Class; readonly value: ClassId }
  | { readonly kind: ConstructorKind.Other };

function constructorWorkerIf(isWorker: boolean): Constructor {
  "use inline";
  if (isWorker) return { kind: ConstructorKind.Worker };
  return { kind: ConstructorKind.Other };
}

function findWhetherConstructorIsWorker(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, callee: ExprId): boolean | null {
  let callee2: ExprId = callee;
  const met = pinned(HashSet.default2<ClassId, typeof OfClassId>(OfClassId));
  let isWorker: boolean;
  outer: for (;;) {
    const constructor = findConstructor(hir, bound, callee2);
    if (constructor === null) return null;
    switch (constructor.kind) {
      case ConstructorKind.Worker:
        isWorker = true;
        break outer;
      case ConstructorKind.Class: {
        const class_ = constructor.value;
        if (exprIdIsSome(hir.classes[class_].extends_)) {
          // A ring of classes constructs nothing.
          if (!met.insert(class_)) return null;
          const heritageConstructed = findHeritageConstructed(hir, bound, class_);
          if (heritageConstructed === null) return null;
          callee2 = heritageConstructed;
          break;
        }
        isWorker = false;
        break outer;
      }
      case ConstructorKind.Other:
        isWorker = false;
        break outer;
    }
  }
  return isWorker || met.all.length === 0 ? isWorker : null;
}

function findConstructor(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, callee: ExprId): Constructor | null {
  const findConstant = (e: ExprId): Constant | null => {
    const kind = exprKind(hir, e);
    if (kind !== null && kind.kind === ExprKindTag.String) {
      const text = kind.value;
      return { kind: ConstantKind.String, value: text };
    }
    return null;
  };
  const export_ = findExportOfModule(hir, bound, callee, findConstant, isWorkerThreads);
  if (export_ !== null) return constructorWorkerIf(export_ === Worker);
  const constructor_ = followSettledBindings(hir, bound, callee);
  const key = fileInMemberKey(hir, constructor_);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const object2 = followSettledBindings(hir, bound, object);
    const globalObjects = globalThis;
    const globalObjects2 = global;
    const globalObjects3 = self_;
    return isFreeName(hir, bound, object2, [globalObjects, globalObjects2, globalObjects3]) ? constructorWorkerIf(name === Worker) : null;
  }
  const kind = exprKind(hir, constructor_);
  if (kind === null) return null;
  switch (kind.kind) {
    case ExprKindTag.Class: {
      const class_ = kind.value;
      return { kind: ConstructorKind.Class, value: class_ };
    }
    case ExprKindTag.Fn:
      return { kind: ConstructorKind.Other };
    case ExprKindTag.Ident: {
      if (isFreeName(hir, bound, constructor_, [Worker])) return { kind: ConstructorKind.Worker };
      if (bound.binding(constructor_).kind === BindingTag.Free) {
        return bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: constructor_ }) === null ? { kind: ConstructorKind.Other } : null;
      }
      const symbolId = settledSymbol(hir, bound, constructor_);
      if (symbolId === null) return null;
      const bindingInitializer = bound.bindingInitializer(hir, symbolId);
      if (bindingInitializer.kind === BindingInitializerKind.Class) {
        const class_ = bindingInitializer.value;
        return { kind: ConstructorKind.Class, value: class_ };
      }
      if (bindingInitializer.kind === BindingInitializerKind.Function) return { kind: ConstructorKind.Other };
      return null;
    }
    default:
      return null;
  }
}

/** `class A extends Worker {}`: what `new A(..)` hands its arguments to. Only a class declared before `class` counts. */
export function findHeritageConstructed(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, class_: ClassId): ExprId | null {
  const heritage = exprIdSome(hir.classes[class_].extends_);
  if (heritage === null) return null;
  const self = hir.classes[class_].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  const declaresConstructor = anyFrom(from, end, i => hir.members[memberIdFrom(i)].kind === MemberKind.Constructor);
  const named = settledSymbol(hir, bound, fileInSkipTypeAssertions(hir, heritage));
  let isLater: boolean;
  if (named !== null) {
    const bindingInitializer = bound.bindingInitializer(hir, named);
    isLater =
      bindingInitializer.kind === BindingInitializerKind.Class &&
      hir.classes[bindingInitializer.value].textStart >= hir.classes[class_].textStart;
  } else {
    isLater = false;
  }
  return !declaresConstructor && !isLater ? heritage : null;
}

/** `super(..)`: the heritage of the class whose constructor holds the call. */
export function findHeritageOfSuperCall(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, call: ExprId): ExprId | null {
  const kind = exprKind(hir, call);
  if (kind === null) return null;
  if (kind.kind !== ExprKindTag.Call) return null;
  const written = kind.value;
  const exprKind2 = exprKind(hir, hir.calls[written].callee);
  if (!(exprKind2 !== null && exprKind2.kind === ExprKindTag.Super)) return null;
  const statementOfExpr = bound.statementOfExpr(call);
  if (statementOfExpr === null) return null;
  let statement: StmtId = statementOfExpr;
  let function_: FnId;
  for (;;) {
    const parentOfStmt = bound.parentOfStmt(statement);
    if (parentOfStmt.kind === ParentKind.Stmt) {
      statement = parentOfStmt.value;
    } else {
      if (parentOfStmt.kind === ParentKind.FnBody) {
        function_ = parentOfStmt.value;
        break;
      }
      return null;
    }
  }
  const owner = bound.fns[function_].owner;
  if (owner.kind !== FnOwnerKind.Member) return null;
  const member = owner.value;
  const item = bound.memberOwner[member];
  if (item.kind === MemberOwnerKind.Class) {
    const class_ = item.value;
    return exprIdSome(hir.classes[class_].extends_);
  }
  return null;
}

export function mayConstructWorker(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, callee: ExprId): boolean {
  const callee2 = fileInSkipTypeAssertions(hir, callee);
  const kind = exprKind(hir, callee2);
  let isCalledWorker: boolean = false;
  if (kind !== null && (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot)) {
    const name = kind.kind === ExprKindTag.Ident ? kind.value : kind.kind === ExprKindTag.Dot ? kind.name : unreachable();
    if (name === Worker) isCalledWorker = true;
  }
  return findWhetherConstructorIsWorker(hir, bound, callee2) ?? isCalledWorker;
}

function findNameOfWorker(inputs: Pinned<ScanInputs>, construction: ExprId, alternatives: Pinned<FoundAlternatives>): WorkerName | null {
  const { hir, bound, decisions } = inputs;
  const kind = exprKind(hir, construction);
  if (kind === null) return null;
  let call: u32;
  let constructor_: u32;
  if (kind.kind === ExprKindTag.New) {
    const call2 = kind.value;
    call = call2;
    constructor_ = hir.calls[call2].callee;
  } else if (kind.kind === ExprKindTag.Call) {
    const call2 = kind.value;
    const heritageOfSuperCall = findHeritageOfSuperCall(hir, bound, construction);
    if (heritageOfSuperCall === null) return null;
    call = call2;
    constructor_ = heritageOfSuperCall;
  } else {
    return null;
  }
  const isEvaluated = bound.parentOfExpr(construction).kind !== ParentKind.None && !decisions.isDeadExpr(construction);
  if (!isEvaluated || !mayConstructWorker(hir, bound, constructor_)) return null;
  const range = hir.calls[call].args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return null;
  const argument = exprIdFrom(ids[rangeFrom]);
  let specifier = callSpecifier(inputs, argument, alternatives);
  const isOnTrust = specifier.kind === ImportSpecifierKind.Unknown;
  if (isOnTrust) specifier = findKnownWorkerNames(inputs, argument, alternatives);
  if (specifier.kind === ImportSpecifierKind.OneOf) {
    const { first, count } = specifier.value;
    const name = findUrlName(hir, argument);
    if (name !== null && writesUrlPath(inputs, alternatives.writtenNames, name)) {
      const known = subarray(alternatives.found.room, first, first + count);
      const found = pinned(new Vec<ImportSpecifier>());
      found.add(known);
      found.push({ kind: ImportSpecifierKind.Unknown });
      const alternativesFirst = alternatives.found.length;
      const foundCount = found.length;
      alternatives.found.add(found.all());
      specifier = { kind: ImportSpecifierKind.OneOf, value: new Alternatives(alternativesFirst, foundCount) } as ImportSpecifier;
    }
  }
  const isKnownInPart = specifier.kind === ImportSpecifierKind.Pattern || specifier.kind === ImportSpecifierKind.OneOf;
  return isKnownInPart ? new WorkerName(argument, specifier, isOnTrust) : null;
}

/** `url`, `url.href`, `fileURLToPath(url)`: the name of the URL. */
function findUrlName(hir: Pinned<FileInInArena>, argument: ExprId): ExprId | null {
  let e: ExprId = argument;
  for (;;) {
    e = fileInSkipTypeAssertions(hir, e);
    const kind = exprKind(hir, e);
    if (kind === null) return null;
    let exprId: ExprId;
    switch (kind.kind) {
      case ExprKindTag.Ident:
        return e;
      case ExprKindTag.Dot:
        exprId = kind.obj;
        break;
      case ExprKindTag.Call: {
        const call = kind.value;
        if (hir.calls[call].args.len === 1) {
          exprId = fileInIdAt(hir, hir.calls[call].args, 0);
          break;
        }
        return null;
      }
      default:
        return null;
    }
    e = exprId;
  }
}

function findKnownWorkerNames(inputs: Pinned<ScanInputs>, argument: ExprId, alternatives: Pinned<FoundAlternatives>): ImportSpecifier {
  const unknown_: ImportSpecifier = { kind: ImportSpecifierKind.Unknown };
  const whole = findWorkerNames(
    inputs,
    alternatives.writtenNames,
    alternatives.dataFileQueries,
    argument,
    UnknownValues.Reject,
    alternatives.findings,
  );
  const isWhole = whole !== null && !inputs.bound.writesImportMetaPath();
  const found =
    whole ??
    findWorkerNames(inputs, alternatives.writtenNames, alternatives.dataFileQueries, argument, UnknownValues.Skip, alternatives.findings);
  if (found === null) return unknown_;
  if (!isWhole) found.alternatives.push(unknown_);
  found.isFromDataFile = false;
  return recordAlternatives(inputs, argument, unknown_, found, alternatives);
}

function isOrdinaryBuiltinCall(site: ImportSite): boolean {
  "use inline";
  return site.kind.kind === ImportSiteKindTag.GetBuiltinModule && site.specifier.kind !== ImportSpecifierKind.Constant;
}

function namesJsonAlone(inputs: Pinned<ScanInputs>, site: ImportSite, alternatives: Pinned<FoundAlternatives>): boolean {
  const specifier = site.specifier;
  switch (specifier.kind) {
    case ImportSpecifierKind.Constant: {
      const name = specifier.value;
      const inputsName = inputs.atoms.bytes(name);
      return (startsWithText(inputsName, "./") || startsWithText(inputsName, "../")) && endsWithText(inputsName, ".json");
    }
    case ImportSpecifierKind.OneOf: {
      const first = specifier.value.first;
      const to = first + specifier.value.count;
      let found: boolean = true;
      for (let i = first; i < to; i++) {
        const x = alternatives.found.room[i];
        if (x.kind === ImportSpecifierKind.Constant) {
          const name = x.value;
          const inputsName = inputs.atoms.bytes(name);
          if ((startsWithText(inputsName, "./") || startsWithText(inputsName, "../")) && endsWithText(inputsName, ".json")) continue;
        }
        found = false;
        break;
      }
      return found;
    }
    case ImportSpecifierKind.Pattern:
    case ImportSpecifierKind.Unknown:
      return false;
  }
  unreachable();
}

function createCallSite(inputs: Pinned<ScanInputs>, found: CallSite, alternatives: Pinned<FoundAlternatives>): ImportSite {
  const { hir, atoms } = inputs;
  const kind = found.kind;
  const range = found.args.range();
  const all = hir.ids;
  const [from, to] = range;
  let arguments_ = subarray(all, from, to);
  const left = arguments_;
  if (left.length > 0) arguments_ = subarray(left, 1);
  const specifierNode = left.length > 0 ? left[0] : null;
  const left2 = arguments_;
  if (left2.length > 0) arguments_ = subarray(left2, 1);
  const options = left2.length > 0 ? left2[0] : null;
  const specifier: ImportSpecifier =
    specifierNode !== null ? callSpecifier(inputs, specifierNode, alternatives) : { kind: ImportSpecifierKind.Unknown };
  const exprId = importSiteKindCall(kind);
  const isResolvedAtRuntime =
    exprId !== null && holdsFor(fileInExprFlags(hir, exprId), flags => (flags & EXPR_FLAGS_RESOLVED_AT_RUNTIME) !== 0);
  const x = specifierNode ?? EXPR_ID_NONE;
  const attributes = options !== null ? callAttributes(hir, kind, options) : EXPR_ID_NONE;
  consultsResolver(atoms, kind, specifier);
  return new ImportSite(
    kind,
    specifier,
    /* specifierNode */ x,
    attributes,
    /* isHostValue */ isResolvedAtRuntime && specifier.kind === ImportSpecifierKind.Constant,
  );
}

const UNRESOLVED_SPECIFIER_PREFIXES: Lasting<Bytes[]> = [
  letters("./"),
  letters("../"),
  letters("/"),
  letters("file://"),
  letters(".\\"),
  letters("..\\"),
  letters("\\"),
  letters("node:"),
  letters("bun:"),
];

function doesImportMetaResolveAskResolver(specifier: Bytes): boolean {
  "use inline";
  return !UNRESOLVED_SPECIFIER_PREFIXES.some(x => startsWith(specifier, x));
}

function consultsResolver(atoms: Pinned<Interner>, kind: ImportSiteKind, specifier: ImportSpecifier): boolean {
  "use inline";
  if (kind.kind === ImportSiteKindTag.ImportMetaResolve) {
    if (specifier.kind === ImportSpecifierKind.Constant) {
      const text = specifier.value;
      return doesImportMetaResolveAskResolver(atoms.bytes(text));
    }
    return false;
  }
  return true;
}

class FoundAlternatives implements Value {
  constructor(
    readonly found: Inline<Pinned<Vec<ImportSpecifier>>>,
    readonly pathsFromOwnDirectory: Inline<Pinned<Vec<ExprId>>>,
    readonly answersOfResolvers: Inline<Pinned<Vec<[ExprId, ResolvedForm]>>>,
    readonly writtenNames: Inline<Pinned<WrittenNames>>,
    readonly findings: Inline<Pinned<HashMap<FollowerMode, Pinned<Findings>, typeof OfFollowerMode>>>,
    readonly dataFileQueries: Inline<Pinned<Vec<[SemaAtom, SemaAtom]>>>,
    readonly otherFileQueries: Inline<Pinned<Vec<[SemaAtom, SemaAtom]>>>,
    readonly ownExportQueries: Inline<Pinned<Vec<SemaAtom>>>,
    readonly namesFromDataFiles: Inline<Pinned<Vec<[SemaAtom, ExprId, boolean]>>>,
  ) {}

  static default(): FoundAlternatives {
    "use inline";
    return new FoundAlternatives(
      /* found */ new Vec<ImportSpecifier>(),
      /* pathsFromOwnDirectory */ new Vec<u32>(),
      /* answersOfResolvers */ new Vec<[u32, ResolvedForm]>(),
      WrittenNames.default(),
      /* findings */ HashMap.default2(OfFollowerMode),
      /* dataFileQueries */ new Vec<[u32, u32]>(),
      /* otherFileQueries */ new Vec<[u32, u32]>(),
      /* ownExportQueries */ new Vec<u32>(),
      /* namesFromDataFiles */ new Vec<[u32, u32, boolean]>(),
    );
  }

  lengths(this: Pinned<FoundAlternatives>): [usize, usize, usize, usize] {
    "use inline";
    return [this.found.length, this.pathsFromOwnDirectory.length, this.answersOfResolvers.length, this.namesFromDataFiles.length];
  }

  cutBackTo(this: Pinned<FoundAlternatives>, lengths: [usize, usize, usize, usize]): void {
    "use inline";
    this.found.truncate(lengths[0]);
    this.pathsFromOwnDirectory.truncate(lengths[1]);
    this.answersOfResolvers.truncate(lengths[2]);
    this.namesFromDataFiles.truncate(lengths[3]);
  }
}

function callSpecifier(inputs: Pinned<ScanInputs>, argument: ExprId, alternatives: Pinned<FoundAlternatives>): ImportSpecifier {
  return findSpecifier(inputs, argument, alternatives, false);
}

function pathSpecifier(inputs: Pinned<ScanInputs>, argument: ExprId, alternatives: Pinned<FoundAlternatives>): ImportSpecifier {
  return findSpecifier(inputs, argument, alternatives, true);
}

function findSpecifier(
  inputs: Pinned<ScanInputs>,
  argument: ExprId,
  alternatives: Pinned<FoundAlternatives>,
  readsOtherFiles: boolean,
): ImportSpecifier {
  const kind = exprKind(inputs.hir, argument);
  if (kind !== null && kind.kind === ExprKindTag.String) {
    const text = kind.value;
    return { kind: ImportSpecifierKind.Constant, value: text };
  }
  const folded = inputs.decisions.specifier(argument);
  if (folded.kind === ImportSpecifierKind.Constant) return folded;
  const found = findAlternatives(
    inputs,
    alternatives.writtenNames,
    alternatives.dataFileQueries,
    argument,
    Folder.OfFile,
    readsOtherFiles ? alternatives.otherFileQueries : null,
    alternatives.ownExportQueries,
    alternatives.findings,
  );
  let isFollowed: boolean;
  if (found !== null) {
    const all = found.alternatives.all();
    isFollowed =
      found.isFromDataFile ||
      all.every(x => {
        return x.kind === ImportSpecifierKind.Constant;
      });
  } else {
    isFollowed = false;
  }
  if (!isFollowed) {
    const written = pinned(findNamesAsWritten(inputs, alternatives.writtenNames, argument));
    for (const item of written.all()) alternatives.namesFromDataFiles.push([item, argument, true]);
  }
  if (found === null) return folded;
  return recordAlternatives(inputs, argument, folded, found, alternatives);
}

function recordAlternatives(
  inputs: Pinned<ScanInputs>,
  argument: ExprId,
  folded: ImportSpecifier,
  found: Pinned<Found>,
  alternatives: Pinned<FoundAlternatives>,
): ImportSpecifier {
  if (found.isFromDataFile) {
    for (const alternative of found.alternatives.all()) {
      const atom: [SemaAtom, ExprId, boolean] | null =
        alternative.kind === ImportSpecifierKind.Constant ? [alternative.value, argument, false] : null;
      if (atom === null) continue;
      alternatives.namesFromDataFiles.push(atom);
    }
    return folded;
  }
  const onlyPattern =
    found.alternatives.length === 1 && found.alternatives.room[0].kind === ImportSpecifierKind.Pattern ? found.alternatives.room[0] : null;
  if (onlyPattern !== null && folded.kind !== ImportSpecifierKind.Unknown && found.resolvedForm === null) {
    const x = onlyPattern.kind === ImportSpecifierKind.Pattern ? inputs.atoms.bytes(onlyPattern.prefix).length : 0;
    const foldedX = folded.kind === ImportSpecifierKind.Pattern ? inputs.atoms.bytes(folded.prefix).length : 0;
    if (x <= foldedX) return folded;
  }
  if (found.startAtOwnDirectory) alternatives.pathsFromOwnDirectory.push(argument);
  const form = found.resolvedForm;
  if (form !== null) alternatives.answersOfResolvers.push([argument, form]);
  if (onlyPattern !== null) return onlyPattern;
  const first = alternatives.found.length;
  alternatives.found.add(found.alternatives.all());
  return { kind: ImportSpecifierKind.OneOf, value: new Alternatives(first, found.alternatives.length) };
}

/**
 * Returns true if the declaration of `symbol` always runs before `e` is evaluated.
 * The declaration must be an earlier statement of a file, function body or block that also contains `e`, with no function boundary between them.
 * A `switch` and the branches of an `if` don't qualify: control can reach a later statement without running the earlier one.
 */
function isDeclaredBefore(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId, symbol: SymbolId): boolean {
  const decls = bound.symbol(symbol).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Var)) return false;
  const pattern = item.value;
  const boundItem = bound.patParent[pattern];
  if (boundItem.kind !== PatParentKind.Var) return false;
  const declaration = boundItem.value;
  const kind = hir.varDecls[declaration].kind;
  if (!(kind === VarKind.Var || kind === VarKind.Let || kind === VarKind.Const)) return false;
  const boundDeclaration = bound.varStmt[declaration];
  const statementList = bound.parentOfStmt(boundDeclaration);
  if (statementList.kind === ParentKind.File || statementList.kind === ParentKind.FnBody) {
  } else if (statementList.kind === ParentKind.Stmt) {
    const owner = statementList.value;
    if (hir.stmts[owner].kind.kind !== StmtKindTag.Block) return false;
  } else {
    return false;
  }
  const statement = bound.statementOfExpr(e);
  if (statement === null) return false;
  let statement2: StmtId = statement;
  for (;;) {
    const above = bound.parentOfStmt(statement2);
    if (equalsParent(above, statementList)) return hir.stmts[boundDeclaration].start < hir.stmts[statement2].start;
    if (above.kind !== ParentKind.Stmt) return false;
    statement2 = above.value;
  }
}

/**
 * Follows `e` through variables that are never reassigned and are initialized before their use, and returns the last initializer.
 * `useSite` is `e`, or the object literal that contains it.
 */
export function followInitializedBindings(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId, useSite: ExprId): ExprId {
  let e2: ExprId = fileInSkipTypeAssertions(hir, e);
  for (;;) {
    const symbol = settledSymbol(hir, bound, e2);
    if (symbol === null) break;
    if (!isDeclaredBefore(hir, bound, useSite, symbol)) break;
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) break;
    const source = bindingInitializer.value;
    e2 = fileInSkipTypeAssertions(hir, source);
    useSite = source;
  }
  return e2;
}

function findOwnUrlArguments(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  callee: ExprId,
  args: IdList<ExprId>,
): Vec<OwnUrlArgument> {
  const callee2 = fileInSkipTypeAssertions(hir, callee);
  const spelled = pinned(new Vec<[u32, u32 | null, u32]>());
  const range = args.range();
  const all = hir.ids;
  const [from, to] = range;
  let count = 0;
  for (let i = from; i < to; i++) {
    const argument = exprIdFrom(all[i]);
    const kind = exprKind(hir, argument);
    if (!!((kind !== null && kind.kind === ExprKindTag.Spread) || kind === null)) break;
    const i2 = count++;
    const initializer = followInitializedBindings(hir, bound, argument, argument);
    if (namesOwnUrl(hir, bound, initializer)) {
      spelled.push([i2, null, argument]);
      continue;
    }
    const exprKind2 = exprKind(hir, fileInSkipTypeAssertions(hir, argument));
    if (!(exprKind2 !== null && exprKind2.kind === ExprKindTag.Object)) continue;
    const properties = exprKind2.value;
    const fromStart = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    const vec: Pinned<Vec<PropId>> = new Vec<u32>();
    vec.reserve(Math.max(end - fromStart, 0));
    for (let i3 = fromStart; i3 < end; i3++) vec.push(propIdFrom(i3));
    let left = vec.all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const initializer = followInitializedBindings(hir, bound, hir.props[item].value, argument);
      if (namesOwnUrl(hir, bound, initializer)) {
        found = true;
        break;
      }
    }
    if (!found) continue;
    const propertiesFrom = properties.start;
    const end2 = (properties.start + properties.len) >>> 0;
    const hasAccessorOrMethod = anyFrom(propertiesFrom, end2, i3 => {
      const property = hir.props[propIdFrom(i3)];
      const kind = property.kind;
      return (
        kind === PropKind.Method ||
        kind === PropKind.Getter ||
        kind === PropKind.Setter ||
        equalsPropKey(property.key, { kind: PropKeyKind.Name, value: __proto__ })
      );
    });
    if (hasAccessorOrMethod) continue;
    const laterKeys = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    const from2 = properties.start;
    const end3 = (properties.start + properties.len) >>> 0;
    for (let i3 = end3 - 1; i3 >= from2; i3--) {
      const property = hir.props[propIdFrom(i3)];
      const key = property.key;
      const x = property.kind === PropKind.Spread;
      if (!(key.kind === PropKeyKind.Name && !x)) break;
      const name = key.value;
      const isLastWriter = laterKeys.insert(name);
      const kind = property.kind;
      const isDataProperty = kind === PropKind.Init || kind === PropKind.Shorthand;
      if (isLastWriter && isDataProperty) {
        const initializer = followInitializedBindings(hir, bound, property.value, argument);
        if (namesOwnUrl(hir, bound, initializer)) spelled.push([i2, name, property.value]);
      }
    }
  }
  const kind = exprKind(hir, callee2);
  const binding = bound.binding(callee2);
  if (!(kind !== null && kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return new Vec<OwnUrlArgument>();
  const function_ = binding.value;
  const spelledAll = spelled.all();
  const vec = pinned(new Vec<OwnUrlArgument>());
  vec.reserve(spelledAll.length);
  for (const item of spelledAll) {
    vec.push(new OwnUrlArgument(/* argument */ item[2], function_, /* place */ item[0], /* property */ item[1]));
  }
  return vec.moved();
}

function findExportsThatTake(
  inputs: Pinned<ScanInputs>,
  writtenNames: Pinned<WrittenNames>,
  changed: ChangedPath,
): Vec<ExportedFileChanger> {
  const { hir, bound, atoms } = inputs;
  const path = findPathAroundParameter(inputs, writtenNames, changed.operand);
  if (path === null) return new Vec<ExportedFileChanger>();
  const parameterNamed = findParameterNamed(hir, bound, path.mention);
  if (parameterNamed === null) return new Vec<ExportedFileChanger>();
  const [function_, place] = parameterNamed;
  const findWritten = (name: SemaAtom): Pinned<Vec<ExprId>> => writtenNames.findExpressions(hir, name);
  const exported = writtenNames.exportedNames(hir, bound);
  const exports = pinned(findNamesExportedFor(hir, bound, exported, function_, findWritten));
  const all = exports.all();
  const list = mappedList<u32, ExportedFileChanger>(
    all,
    item =>
      new ExportedFileChanger(
        /* export_ */ item,
        place >>> 0,
        changed.reachesBelow,
        atoms.intern(path.start.bytes()),
        atoms.intern(path.end.bytes()),
        path.startsAtOwnDirectory,
      ),
  );
  return list.moved();
}

function writeAround(
  inputs: Pinned<ScanInputs>,
  changed: ChangedPath,
  around: ImportedFileChanger,
  alternatives: Pinned<FoundAlternatives>,
): ImportSpecifier {
  const atoms = inputs.atoms;
  const start = atoms.bytes(around.start);
  const end = atoms.bytes(around.end);
  if (start.length === 0 && end.length === 0) return changed.path;
  const isWrittenFromSomewhere =
    (alternatives.pathsFromOwnDirectory.length > 0 &&
      alternatives.pathsFromOwnDirectory.room[alternatives.pathsFromOwnDirectory.length - 1] === changed.operand) ||
    (alternatives.answersOfResolvers.length > 0 &&
      alternatives.answersOfResolvers.room[alternatives.answersOfResolvers.length - 1][0] === changed.operand) ||
    inputs.decisions.isPathFromOwnDirectory(changed.operand);
  const path = changed.path;
  const given: Pinned<Vec<ImportSpecifier>> =
    path.kind === ImportSpecifierKind.OneOf
      ? vecCopied(subarray(alternatives.found.room, path.value.first, path.value.first + path.value.count))
      : vecOf<ImportSpecifier>([path]);
  const whole = pinned(roomy<ImportSpecifier>(given.length));
  for (const part of given.all()) {
    if (part.kind !== ImportSpecifierKind.Constant) return { kind: ImportSpecifierKind.Unknown };
    whole.push({ kind: ImportSpecifierKind.Constant, value: atoms.intern(concat(start, atoms.bytes(part.value), end).bytes()) });
  }
  if (isWrittenFromSomewhere) return { kind: ImportSpecifierKind.Unknown };
  if (around.startsAtOwnDirectory) alternatives.pathsFromOwnDirectory.push(changed.operand);
  const first = alternatives.found.length;
  alternatives.found.add(whole.all());
  return { kind: ImportSpecifierKind.OneOf, value: new Alternatives(first, whole.length) };
}

function findPathBelowWorkingDirectory(
  inputs: Pinned<ScanInputs>,
  path: ExprId,
  alternatives: Pinned<FoundAlternatives>,
): ImportSpecifier | null {
  const asked = pinned(new Vec<[u32, u32]>());
  const writtenNames = alternatives.writtenNames;
  const ofOtherFiles: Pinned<Vec<[SemaAtom, SemaAtom]>> | null = alternatives.otherFileQueries;
  const found: Pinned<Found> | null = findAlternatives(
    inputs,
    writtenNames,
    asked,
    path,
    Folder.WorkingDirectory,
    ofOtherFiles,
    null,
    null,
  );
  if (found === null) return null;
  if (!found.startAtOwnDirectory || found.isFromDataFile) return null;
  const first = alternatives.found.length;
  alternatives.found.add(found.alternatives.all());
  return { kind: ImportSpecifierKind.OneOf, value: new Alternatives(first, found.alternatives.length) };
}

function callAttributes(hir: Pinned<FileInInArena>, kind: ImportSiteKind, options: ExprId): ExprId {
  if (kind.kind === ImportSiteKindTag.ImportCall) return importCallAttributes(hir, options);
  if ((kind.kind === ImportSiteKindTag.Require || kind.kind === ImportSiteKindTag.ImportMetaRequire) && isObject(hir, options))
    return options;
  return EXPR_ID_NONE;
}

function isObject(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  "use inline";
  const kind = exprKind(hir, e);
  if (kind !== null && kind.kind === ExprKindTag.Object) return true;
  return false;
}

function importCallAttributes(hir: Pinned<FileInInArena>, options: ExprId): ExprId {
  const with_ = fileInImportAttributeValue(hir, options, KNOWN_with);
  if (with_ !== null && isObject(hir, with_)) return with_;
  return EXPR_ID_NONE;
}

class ThrownUnreadFolders {
  constructor(readonly error: true) {}
}

class ThrownUnreadPath {
  constructor(readonly error: true) {}
}
