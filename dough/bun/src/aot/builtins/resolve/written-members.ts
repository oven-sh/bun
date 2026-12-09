"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { holdsFor, unreachable } from "../../../../rust/core.ts";
import { ThrownUsize, allFrom, anyFrom } from "../../../../rust/lists.ts";
import { beginOnce, endOnce, makeOnce } from "../../../../rust/threads.ts";
import { Vec, filled, only, pinned, searchBy, vecOf } from "../../../../rust/vec.ts";
import { addressOfElement, letters, subarray } from "dough";
import { type CommonJsBuiltins, type ResolveInput, SourceDialect, SpyCall, passesEveryAssertion } from "../resolve.ts";
import { isLocalAlias, isStable } from "./aliases.ts";
import { findExport, hasSource, isImportAwaitedAtOnce } from "./imports.ts";
import { MentionUseKind, classifyUse, isDeleted, isInheritedObjectPrototypeMember } from "./mention-use.ts";
import { type WhoseThis, isFunctionReadingThis, mentionedId } from "./mentions.ts";
import { isFunctionThatLoaderCalls } from "./module-cache.ts";
import { findMemberOf, isNullishConstant, isOnlyTested } from "./module-objects.ts";
import { findNamedMember } from "./paths.ts";
import {
  type AliasSource,
  AliasSourceKind,
  ExprStateKind,
  type ExprStates,
  type FileFacts,
  type FunctionsReadingThis,
  HolderKind,
  type HooksOfInstanceof,
  ResolvedValue,
  type ResolverOutput,
  evaluatedCalls,
  heldValueOf,
  isExported,
  isNamedOutside,
  isResolved,
  knownSet,
  placesThatWrite,
  state as resolverState,
  symbolThatKeyIs,
  valueOf,
} from "./resolver.ts";
import { isBehindTestThatFindsMemberMissing } from "./stores-behind-tests.ts";
import { MOST_VARIABLES_FOLLOWED } from "./unnamed-uses.ts";
import {
  BUILTIN_FLAGS_IS_CLOSED_TO_OTHER_NAMES,
  BUILTIN_FLAGS_IS_GLOBAL_OBJECT,
  BUILTIN_FLAGS_IS_LOCKED_OBJECT,
  BuiltinKind,
  Mutability,
  Scope,
} from "../table/entries.ts";
import {
  BUILTIN_ID_COUNT,
  BuiltinId,
  type BuiltinName,
  RuntimeModule,
  builtinIdCmp,
  builtinIdFromWire,
} from "../../../codegen/aot-builtin-ids.ts";
import {
  HOLDERS_OF_MATCHERS,
  MemberLookupKind,
  canonicalId,
  fakesTimers,
  findName,
  hasFlag,
  lookupEntry,
  member as aotBuiltinTableMember,
  members,
  nameOfSymbol,
  namespaceOf,
  objectReplacingNamespace,
  ownMember,
  resetsModules as aotBuiltinTableResetsModules,
  rootOf,
  stubsGlobal,
  wellKnownSymbol,
} from "../../../codegen/aot-builtin-table.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfBuiltinIdAndU32, type OfSymbolIdAndBoolean, type OfSymbolIdAndU32, type OfU32AndBuiltinId } from "../../../common/manuals.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  KNOWN_get,
  KNOWN_set,
  KNOWN_value,
  type SemaAtom,
  __proto__,
  contexts,
  instances,
  mock,
  mockImplementation,
  mockImplementationOnce,
  mockReturnThis,
  withImplementation,
} from "../../../sema/atom.ts";
import {
  AssignmentTargetKind,
  DeclKind,
  OfSymbolId,
  ParentKind,
  PatParentKind,
  type SymbolId,
  patParentInitializer,
  scopeIdFrom,
  symbolIdIsNone,
} from "../../../sema/bind/index.ts";
import { BindingInitializerKind, BindingStability, BindingTag, StoreKindTag } from "../../../sema/bind/runtime.ts";
import { type Constant, ConstantKind, FoldedValueKind } from "../../../sema/fold.ts";
import type { KnownSets } from "../../../sema/fold/known-sets.ts";
import {
  BinOp,
  type CallId,
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_EXPORT,
  FLAGS_STATIC,
  FnBodyKind,
  type FnId,
  MemberKind,
  OfExprId,
  OfFnId,
  type PatId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  StmtKindTag,
  exportSpecIdFrom,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInBranches,
  memberIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
} from "../../../sema/hir.ts";
import {
  type MemberKey,
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../../sema/hir/expr-flags.ts";
import { type ImportSiteKind, ImportSiteKindTag } from "../../../sema/import-sites.ts";
import { findValuesPassedFor } from "../../../sema/import-sites/parameters.ts";
import { NodeDataKind } from "../../../sema/node.ts";
import { sharedSortByKey, sharedSortUnstable } from "../../../sema/util.ts";

const LOOK_AT_MENTION_OF_BUILTIN_TABLE: Lasting<BuiltinId[]> = [HOLDERS_OF_MATCHERS[0], HOLDERS_OF_MATCHERS[1], HOLDERS_OF_MATCHERS[2]];

const enum Writer {
  Spy,
  MemberOfOperand,
  MemberOfReceiverOperand,
  MemberOfReceiver,
  KeysOfOperands,
  Global,
  Matchers,
  Timers,
  SystemTime,
  LoadedModules,
  MockedModules,
  TestRunner,
}

const enum WriteRuns {
  Always,
  WhereNothingIsThere,
}

const enum WrittenKeyKind {
  Text,
  Symbol,
}
type WrittenKey =
  { readonly kind: WrittenKeyKind.Text; readonly value: SemaAtom } | { readonly kind: WrittenKeyKind.Symbol; readonly value: BuiltinName };

const enum PlaceOfKeysKind {
  Key,
  /** An object that is written out, whose own keys are asked for. */
  Object,
}
type PlaceOfKeys =
  { readonly kind: PlaceOfKeysKind.Key; readonly value: ExprId } | { readonly kind: PlaceOfKeysKind.Object; readonly value: ExprId };

class WalkOverKeys implements Value {
  constructor(
    readonly pending: Inline<Pinned<Vec<PlaceOfKeys>>>,
    readonly asked: Inline<Pinned<HashSet<ExprId, typeof OfExprId>>>,
    readonly objectsSeen: Inline<Pinned<HashSet<ExprId, typeof OfExprId>>>,
    readonly keys: Inline<Pinned<Vec<WrittenKey>>>,
  ) {}

  static default(): Pinned<WalkOverKeys> {
    "use inline";
    return new WalkOverKeys(
      /* pending */ new Vec<PlaceOfKeys>(64),
      /* asked */ HashSet.default2(OfExprId),
      /* objectsSeen */ HashSet.default2(OfExprId),
      /* keys */ new Vec<WrittenKey>(64),
    );
  }
}

class NamesOfWriters implements Value {
  constructor(
    readonly spyOn: BuiltinName,
    readonly extend: BuiltinName | null,
    readonly setSystemTime: BuiltinName | null,
    readonly isolateModules: [BuiltinName | null, BuiltinName | null],
    readonly mockModule: [BuiltinName | null, BuiltinName | null, BuiltinName | null],
    /** Nobody gets what the functions that these are given return. */
    readonly hooks: Inline<Lasting<(u32 | null)[]>, 7>,
  ) {}
}

function namesOfWriters(): Pinned<NamesOfWriters> {
  makeOnce(NAMES, 0, () =>
    pinned(
      new NamesOfWriters(
        lookupEntry(BuiltinId.BunTestSpyOn).name,
        /* extend */ findName(letters("extend")),
        /* setSystemTime */ findName(letters("setSystemTime")),
        /* isolateModules */ [findName(letters("isolateModules")), findName(letters("isolateModulesAsync"))],
        /* mockModule */ [findName(letters("module")), findName(letters("mock")), findName(letters("doMock"))],
        /* hooks */ [
          findName(letters("beforeAll")),
          findName(letters("beforeEach")),
          findName(letters("afterAll")),
          findName(letters("afterEach")),
          findName(letters("onTestFinished")),
          findName(letters("test")),
          findName(letters("it")),
        ],
      ),
    ),
  );
  return NAMES[0]!;
}

const NAMES: Lasting<(Pinned<NamesOfWriters> | null)[]> = only<Pinned<NamesOfWriters> | null>(null);

export function holderOf(id: BuiltinId): BuiltinId {
  "use inline";
  if (hasFlag(id, BUILTIN_FLAGS_IS_GLOBAL_OBJECT)) return BuiltinId.GlobalThis;
  return canonicalId(id);
}

function isOfTestRunner(id: BuiltinId): boolean {
  const module = lookupEntry(rootOf(id)).module;
  if (module !== null && (module === RuntimeModule.BunTest || module === RuntimeModule.BunTestVitest)) return true;
  return false;
}

function isTestHook(id: BuiltinId): boolean {
  "use inline";
  if (!isOfTestRunner(id)) return false;
  const name = lookupEntry(id).name;
  return namesOfWriters().hooks.some(other => other === name);
}

function mocksModules(object: BuiltinId): boolean {
  const all = members(object);
  return object === canonicalId(BuiltinId.BunTestMock) || all.some(x => aotBuiltinTableResetsModules(x));
}

export function writesOnFirstOperand(function_: BuiltinId): boolean {
  "use inline";
  const writer = findWriter(function_);
  if (
    writer !== null &&
    (writer === Writer.Spy ||
      writer === Writer.MemberOfOperand ||
      writer === Writer.MemberOfReceiverOperand ||
      writer === Writer.KeysOfOperands)
  )
    return true;
  return false;
}

function findWriter(function_: BuiltinId): Writer | null {
  switch (function_) {
    case BuiltinId.BunTestSpyOn:
    case BuiltinId.BunTestJestSpyOn:
    case BuiltinId.BunTestViSpyOn:
    case BuiltinId.BunTestVitestSpyOn:
    case BuiltinId.BunTestVitestViSpyOn:
      return Writer.Spy;
    case BuiltinId.ObjectDefineProperty:
    case BuiltinId.ReflectDefineProperty:
    case BuiltinId.ReflectDeleteProperty:
    case BuiltinId.ObjectGetOwnPropertyDescriptor:
    case BuiltinId.ReflectGetOwnPropertyDescriptor:
      return Writer.MemberOfOperand;
    case BuiltinId.ReflectSet:
      return Writer.MemberOfReceiverOperand;
    case BuiltinId.ObjectPrototype__defineGetter__:
    case BuiltinId.ObjectPrototype__defineSetter__:
    case BuiltinId.ObjectPrototype__lookupSetter__:
      return Writer.MemberOfReceiver;
    case BuiltinId.ObjectAssign:
    case BuiltinId.ObjectDefineProperties:
      return Writer.KeysOfOperands;
    case BuiltinId.BunJest:
      return Writer.TestRunner;
  }
  if (fakesTimers(function_)) return Writer.Timers;
  if (stubsGlobal(function_)) return Writer.Global;
  if (aotBuiltinTableResetsModules(function_)) return Writer.LoadedModules;
  const entry = lookupEntry(function_);
  const names = namesOfWriters();
  const name: BuiltinName | null = entry.name;
  const id = entry.holder;
  const holder: BuiltinId | null = id !== null ? canonicalId(id) : null;
  if (holder === BuiltinId.Expect && name === names.extend) return Writer.Matchers;
  if (!isOfTestRunner(function_)) return null;
  if (entry.name === names.spyOn) return Writer.Spy;
  if (name === names.setSystemTime) return Writer.SystemTime;
  if (name === names.isolateModules[0] || name === names.isolateModules[1]) return Writer.LoadedModules;
  if (
    (name === names.mockModule[0] || name === names.mockModule[1] || name === names.mockModule[2]) &&
    holder !== null &&
    mocksModules(holder)
  ) {
    return Writer.MockedModules;
  }
  return null;
}

function leavesOperandsAsTheyAre(function_: BuiltinId): boolean {
  "use inline";
  switch (function_) {
    case BuiltinId.ObjectCreate:
    case BuiltinId.ObjectSetPrototypeOf:
    case BuiltinId.ReflectSetPrototypeOf:
    case BuiltinId.ObjectGetPrototypeOf:
    case BuiltinId.ReflectGetPrototypeOf:
      return true;
    default:
      return false;
  }
}

function answersFirstOperand(function_: BuiltinId): boolean {
  "use inline";
  if (
    function_ === BuiltinId.ObjectDefineProperty ||
    function_ === BuiltinId.ObjectDefineProperties ||
    function_ === BuiltinId.ObjectAssign ||
    function_ === BuiltinId.ObjectSetPrototypeOf
  )
    return true;
  return false;
}

function handsFirstOperandOn(function_: BuiltinId): boolean {
  "use inline";
  if (function_ === BuiltinId.ObjectFreeze || function_ === BuiltinId.ObjectSeal || function_ === BuiltinId.ObjectPreventExtensions)
    return true;
  return false;
}

function mayBeReplaced(member: BuiltinId): boolean {
  "use inline";
  const entry = lookupEntry(member);
  return entry.mutability !== Mutability.ChangesOnItsOwn && entry.scope === Scope.Realm;
}

function comesWithHolder(holder: BuiltinId, member: BuiltinId): boolean {
  "use inline";
  const isCheap = lookupEntry(member).mutability === Mutability.ConstantUnlessWritten;
  return mayBeReplaced(member) && (isCheap || holder !== BuiltinId.GlobalThis);
}

function opensWhereHandedOn(object: BuiltinId): boolean {
  const kind = lookupEntry(object).kind;
  const isFunction = kind === BuiltinKind.Function || kind === BuiltinKind.Method;
  return members(object).some(x => {
    const isPlainData = lookupEntry(x).kind === BuiltinKind.DataProperty && members(x).length === 0;
    return comesWithHolder(object, x) && !(isFunction && isPlainData);
  });
}

function leadsToFunctionThatLoaderCalls(object: BuiltinId): boolean {
  if (LEADING[0] === null) {
    const turn = beginOnce(addressOfElement(LEADING, 0));
    try {
      if (LEADING[0] === null) {
        LEADING[0] = null;
        const places = (): Lasting<BuiltinId[]> => {
          const all = pinned(new Vec<BuiltinId>());
          for (let word = 0; word < BUILTIN_ID_COUNT; word++) {
            const wire = builtinIdFromWire(word);
            if (wire === null) continue;
            all.push(wire);
          }
          return all.all();
        };
        const leading = pinned(vecOf(filled(BUILTIN_ID_COUNT, false)));
        const left = places();
        const pending = pinned(new Vec<BuiltinId>());
        for (const item of left) {
          if (!isFunctionThatLoaderCalls(item)) continue;
          pending.push(canonicalId(item));
        }
        while (pending.length > 0) {
          const reached = pending.pop();
          const old = leading.room[reached];
          leading.room[reached] = true;
          if (old) continue;
          for (const item of places()) {
            if (canonicalId(item) !== reached) continue;
            const id = lookupEntry(item).holder;
            if (id === null) continue;
            pending.push(canonicalId(id));
          }
        }
        LEADING[0] = leading;
      }
    } finally {
      endOnce(turn);
    }
  }
  const leading = LEADING[0]!;
  return leading.room[canonicalId(object)];
}

const LEADING: Lasting<(Pinned<Vec<boolean>> | null)[]> = only<Pinned<Vec<boolean>> | null>(null);

function takesNoNames(holder: BuiltinId): boolean {
  "use inline";
  return hasFlag(holder, BUILTIN_FLAGS_IS_LOCKED_OBJECT) || hasFlag(holder, BUILTIN_FLAGS_IS_CLOSED_TO_OTHER_NAMES);
}

export function followsUnlistedNamesOf(object: BuiltinId): boolean {
  return (
    isOfTestRunner(object) ||
    object === HOLDERS_OF_MATCHERS[0] ||
    object === HOLDERS_OF_MATCHERS[1] ||
    object === HOLDERS_OF_MATCHERS[2] ||
    takesNoNames(object)
  );
}

function takesNamesThatAFileSpells(holder: BuiltinId): boolean {
  "use inline";
  return holder !== BuiltinId.ObjectPrototype && takesNoNames(holder);
}

function isThereAndNotFalsy(member: BuiltinId): boolean {
  const entry = lookupEntry(member);
  const kind = entry.kind;
  let isObject: boolean;
  switch (kind) {
    case BuiltinKind.Namespace:
    case BuiltinKind.Constructor:
    case BuiltinKind.Function:
    case BuiltinKind.Prototype:
    case BuiltinKind.Method:
      isObject = true;
      break;
    default:
      isObject = wellKnownSymbol(member) !== null;
      break;
  }
  return isObject && entry.mutability === Mutability.AlwaysLocked && entry.platforms === 31;
}

class WritesFound implements Value {
  constructor(
    readonly members: Inline<Pinned<Vec<BuiltinId>>>,
    readonly opened: Inline<Pinned<Vec<BuiltinId>>>,
    readonly names: Inline<Pinned<Vec<[BuiltinId, SemaAtom]>>>,
    readonly spyCalls: Inline<Pinned<Vec<SpyCall>>>,
    public handsSpyOn: boolean,
    public handsMockOn: boolean,
    public resetsModules: boolean,
    public storesLoaderFunctions: boolean,
    public replacesPromise: boolean,
    readonly followed: Inline<Pinned<Vec<ExprId>>>,
    readonly runnerObjectsOutOfSight: Inline<Pinned<Vec<BuiltinId>>>,
  ) {}

  static default(): Pinned<WritesFound> {
    "use inline";
    return new WritesFound(
      /* members */ new Vec<BuiltinId>(),
      /* opened */ new Vec<BuiltinId>(),
      /* names */ new Vec<[BuiltinId, u32]>(),
      new Vec<SpyCall>(),
      /* handsSpyOn */ false,
      /* handsMockOn */ false,
      /* resetsModules */ false,
      /* storesLoaderFunctions */ false,
      /* replacesPromise */ false,
      /* followed */ new Vec<u32>(),
      /* runnerObjectsOutOfSight */ new Vec<BuiltinId>(),
    );
  }

  replace(this: Pinned<WritesFound>, member: BuiltinId): void {
    "use inline";
    this.members.push(member);
    const object = canonicalId(member);
    if (object !== member) this.members.push(object);
  }

  open(this: Pinned<WritesFound>, holder: BuiltinId): void {
    const all = members(holder);
    this.storesLoaderFunctions ||= all.some(x => isFunctionThatLoaderCalls(x));
    if (members(holder).some(x => comesWithHolder(holder, x))) this.opened.push(holder);
  }

  replaceTimers(this: Pinned<WritesFound>): void {
    const memberOf2 = (holder: BuiltinId, name: Bytes): BuiltinId | null => {
      const builtinName = findName(name);
      if (builtinName === null) return null;
      const member = ownMember(holder, builtinName);
      return member !== null && mayBeReplaced(member) ? member : null;
    };
    const member = memberOf2(BuiltinId.Process, letters("nextTick"));
    const all: Lasting<BuiltinId[]> = member !== null ? [member] : [];
    for (const member of TIMERS) {
      const member2 = memberOf2(BuiltinId.GlobalThis, member);
      if (member2 === null) continue;
      this.replace(member2);
    }
    for (const member of all) this.replace(member);
  }

  noteWriterOutOfSight(this: Pinned<WritesFound>, writer: Writer): void {
    switch (writer) {
      case Writer.Spy:
        this.handsSpyOn = true;
        return;
      case Writer.LoadedModules:
        this.resetsModules = true;
        return;
      case Writer.MockedModules:
        this.handsMockOn = true;
        return;
      case Writer.Timers:
        this.replaceTimers();
        return;
      case Writer.SystemTime:
        this.replace(BuiltinId.Date);
        this.replace(BuiltinId.DateNow);
        return;
      case Writer.Global:
        this.open(BuiltinId.GlobalThis);
        return;
      case Writer.Matchers:
        for (const holder of [HOLDERS_OF_MATCHERS[0], HOLDERS_OF_MATCHERS[1], HOLDERS_OF_MATCHERS[2]] as const) this.open(holder);
        return;
      case Writer.TestRunner:
        this.noteRunnerOutOfSight(namespaceOf(RuntimeModule.BunTest));
        return;
      default:
        return;
    }
  }

  noteRunnerOutOfSight(this: Pinned<WritesFound>, object: BuiltinId): void {
    const pending = pinned(new Vec<BuiltinId>(64));
    pending.push(object);
    while (pending.length > 0) {
      const reached = pending.pop();
      const reached2 = canonicalId(reached);
      const holdsMatchers =
        reached2 === HOLDERS_OF_MATCHERS[0] || reached2 === HOLDERS_OF_MATCHERS[1] || reached2 === HOLDERS_OF_MATCHERS[2];
      if (!(holdsMatchers || isOfTestRunner(reached2)) || this.runnerObjectsOutOfSight.all().includes(reached2)) continue;
      this.runnerObjectsOutOfSight.push(reached2);
      const more = mocksModules(reached2);
      this.handsMockOn ||= more;
      if (holdsMatchers) {
        this.noteWriterOutOfSight(Writer.Matchers);
        continue;
      }
      const writer = findWriter(reached2);
      if (writer !== null) this.noteWriterOutOfSight(writer);
      pending.add(members(reached2));
    }
  }

  noteObjectOutOfSight(this: Pinned<WritesFound>, object: BuiltinId): void {
    if (
      isOfTestRunner(object) ||
      object === HOLDERS_OF_MATCHERS[0] ||
      object === HOLDERS_OF_MATCHERS[1] ||
      object === HOLDERS_OF_MATCHERS[2]
    ) {
      this.noteRunnerOutOfSight(object);
    } else {
      const writer = findWriter(object);
      if (writer !== null) this.noteWriterOutOfSight(writer);
    }
    const more = leadsToFunctionThatLoaderCalls(object);
    this.storesLoaderFunctions ||= more;
    if (opensWhereHandedOn(object)) this.opened.push(object);
  }
}

const TIMERS: Lasting<Bytes[]> = [
  letters("setTimeout"),
  letters("clearTimeout"),
  letters("setInterval"),
  letters("clearInterval"),
  letters("setImmediate"),
  letters("clearImmediate"),
  letters("queueMicrotask"),
  letters("performance"),
];

export class Resolver {
  constructor(
    readonly input: Pinned<ResolveInput>,
    readonly states: Inline<Pinned<ExprStates>>,
    readonly facts: Pinned<FileFacts> | null,
    public hasSeenDeclarations: boolean,
    readonly aliases: Inline<Pinned<HashMap<SymbolId, AliasSource, typeof OfSymbolId>>>,
    readonly exportedSymbols: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    readonly commonjs: Inline<Pinned<CommonJsBuiltins>>,
    public exposesOwnModuleObject: boolean,
    public exposesOwnRequire: boolean,
    readonly storesToExports: Inline<Pinned<Vec<ExprId>>>,
    readonly mayHoldMadeRequire: boolean,
    public hooksOfInstanceofSupposed: HooksOfInstanceof,
    public functionsReadingThis: Pinned<FunctionsReadingThis> | null,
    public placesOfThis: Pinned<Vec<u32>> | null,
    readonly endsOfRows: Inline<Pinned<HashMap<ExprId, ExprId, typeof OfExprId>>>,
    readonly whoseThisIsBelow: Inline<Pinned<HashMap<ExprId, WhoseThis, typeof OfExprId>>>,
    public exposesSpyReceivers: boolean | null,
    public usesOfVariables: Pinned<HashMap<SymbolId, Pinned<Vec<ExprId>>, typeof OfSymbolId>> | null,
    public valuesOfFunctions: Pinned<HashMap<FnId, ExprId, typeof OfFnId>> | null,
    public importedSpyImplementations: Pinned<Vec<ExprId>> | null,
    readonly output: Inline<Pinned<ResolverOutput>>,
    readonly within: Lasting<[u32, u32][]> | null,
    public namedOutside: Pinned<HashSet<SymbolId, typeof OfSymbolId>> | null,
    public namesByVariable: Pinned<Vec<[u32, u32]>> | null,
    public namesByText: Pinned<Vec<[u32, u32]>> | null,
    readonly keptVariables: Inline<Pinned<HashMap<[SymbolId, BuiltinId], boolean, typeof OfU32AndBuiltinId>>>,
    readonly variablesAskedForNumbers: Inline<Pinned<HashMap<[SymbolId, u32], boolean, typeof OfSymbolIdAndU32>>>,
    readonly variablesThatMayBeUndefined: Inline<Pinned<HashMap<SymbolId, boolean, typeof OfSymbolId>>>,
    /** By variable, and by whether the key is the variable itself: what `symbolThatKeyIs` found behind it. */
    readonly variablesFollowedToSymbols: Inline<Pinned<HashMap<[SymbolId, boolean], boolean, typeof OfSymbolIdAndBoolean>>>,
    public variablesLetOutOfSight: Pinned<HashSet<SymbolId, typeof OfSymbolId>> | null,
    readonly knownSets: Inline<Pinned<KnownSets>>,
    public evaluated: [u32, u32],
    readonly computed: Inline<Pinned<Vec<ExprId>>>,
    /** The reads of a member named `constructor` in `computed`. */
    readonly constructorReads: Inline<Pinned<Vec<ExprId>>>,
    readonly calls: Inline<Pinned<Vec<ExprId>>>,
    readonly writtenPatterns: Inline<Pinned<Vec<ExprId>>>,
    readonly foundOrThis: Inline<Pinned<Vec<ExprId>>>,
    readonly workStack: Inline<Pinned<Vec<ExprId>>>,
  ) {}

  /** Whether code of the program gets the object as `this` when it calls the member that the call replaces. */
  exposesFirstOperand(call: CallId, operand: ExprId, function_: BuiltinId): boolean {
    const hir = this.input.hir;
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    const from2 = from + 1;
    let operands = subarray(all, from2, to);
    const writer = findWriter(function_);
    if (writer !== null && writer === Writer.Spy) {
      const operand2 = this.outermostAssertionOf(operand);
      const parentOfExpr = this.input.bound.parentOfExpr(operand2);
      const stays = parentOfExpr.kind === ParentKind.Expr && this.spyStaysInSight(parentOfExpr.value, pinned(new Vec<u32>(64)));
      if (!stays) return true;
      return (this.exposesSpyReceivers ??= this.spiesExposeReceivers());
    }
    if (writer !== null && writer === Writer.MemberOfOperand) {
      operands = subarray(operands, Math.min(1, operands.length));
      const left2 = operands;
      if (left2.length > 0) operands = subarray(left2, 1);
      if (left2.length === 0) return false;
      const descriptor = left2[0];
      return this.describesFunctionReadingThis(descriptor) || this.hasSpread(descriptor);
    }
    if (writer !== null && writer === Writer.MemberOfReceiverOperand) {
      operands = subarray(operands, Math.min(1, operands.length));
      const left2 = operands;
      if (left2.length > 0) operands = subarray(left2, 1);
      return left2.length > 0 && isFunctionReadingThis(this, left2[0]);
    }
    if (writer !== null && writer === Writer.KeysOfOperands) {
      let found: boolean = false;
      for (;;) {
        const left = operands;
        if (left.length === 0) break;
        operands = subarray(left, 1);
        const operand = left[0];
        if (
          this.hasSpread(operand) ||
          this.anyWrittenProperty(operand, (given, value) => {
            if (function_ === BuiltinId.ObjectDefineProperties) return this.describesFunctionReadingThis(value) || this.hasSpread(value);
            return isFunctionReadingThis(this, value);
          })
        ) {
          found = true;
          break;
        }
      }
      return found;
    }
    return false;
  }

  noteImportedReplacements(object: ExprId, id: BuiltinId): void {
    if (!this.input.runsTests) return;
    const hir = this.input.hir;
    const operand = this.outermostAssertionOf(object);
    const parentOfExpr = this.input.bound.parentOfExpr(operand);
    if (parentOfExpr.kind !== ParentKind.Expr) return;
    const user = parentOfExpr.value;
    const kind = hir.exprs[user].kind;
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let operands = subarray(all, from, to);
    const left = operands;
    if (left.length > 0) operands = subarray(left, 1);
    if (!(left.length > 0 && left[0] === operand)) return;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const builtinId = mentionedId(resolverState(this, callee));
    if (builtinId === null) return;
    const function_ = canonicalId(builtinId);
    const found = pinned(new Vec<u32>());
    const writer = findWriter(function_);
    if (writer !== null && writer === Writer.Spy) {
      this.importedSpyImplementations ??= this.findImportedSpyImplementations();
      found.add(this.importedSpyImplementations.all());
    } else if (writer !== null && writer === Writer.MemberOfOperand) {
      operands = subarray(operands, Math.min(1, operands.length));
      const left2 = operands;
      if (left2.length > 0) operands = subarray(left2, 1);
      if (left2.length > 0) {
        const descriptor = left2[0];
        this.collectImportedFromDescriptor(descriptor, found);
      }
    } else if (writer !== null && writer === Writer.MemberOfReceiverOperand) {
      operands = subarray(operands, Math.min(1, operands.length));
      const left2 = operands;
      if (left2.length > 0) operands = subarray(left2, 1);
      if (left2.length > 0) this.collectImportedFunctions(left2[0], found);
    } else if (writer !== null && writer === Writer.KeysOfOperands) {
      for (const operand of operands) {
        const writtenProperties = this.writtenProperties(operand).all();
        for (const [, value] of writtenProperties) {
          if (function_ === BuiltinId.ObjectDefineProperties) this.collectImportedFromDescriptor(value, found);
          else this.collectImportedFunctions(value, found);
        }
      }
    } else {
      return;
    }
    for (const item of found.all()) this.output.importedReplacements.push([id, item]);
  }

  writtenProperties(object: ExprId): Vec<[PropKey, ExprId]> {
    const hir = this.input.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, object)].kind;
    if (kind.kind === ExprKindTag.Object) {
      const properties = kind.value;
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      const all = pinned(new Vec<[PropKey, u32]>());
      for (let i = from; i < end; i++) {
        const property = hir.props[propIdFrom(i)];
        if (property.kind === PropKind.Spread) continue;
        all.push([property.key, property.value]);
      }
      return all.moved();
    }
    return new Vec<[PropKey, u32]>();
  }

  collectImportedFromDescriptor(descriptor: ExprId, found: Pinned<Vec<ExprId>>): void {
    const all = this.writtenProperties(descriptor).all();
    for (const [key, value2] of all) {
      if (key.kind === PropKeyKind.Name && (key.value === KNOWN_value || key.value === KNOWN_get || key.value === KNOWN_set))
        this.collectImportedFunctions(value2, found);
    }
  }

  findImportedSpyImplementations(): Vec<ExprId> {
    const hir = this.input.hir;
    const found = pinned(new Vec<u32>());
    const from = this.evaluated[0];
    const end = this.evaluated[1];
    for (let member = from; member < end; member++) {
      const key = fileInMemberKey(hir, member);
      if (!(
        key !== null &&
        key[1].kind === MemberKeyKind.Name &&
        (getValueOfMemberKey(key[1]) === mockImplementation ||
          getValueOfMemberKey(key[1]) === mockImplementationOnce ||
          getValueOfMemberKey(key[1]) === withImplementation)
      ))
        continue;
      const object = key[0];
      const callee = this.outermostAssertionOf(member);
      const parentOfExpr = this.input.bound.parentOfExpr(callee);
      if (parentOfExpr.kind !== ParentKind.Expr) continue;
      const user = parentOfExpr.value;
      const kind = hir.exprs[user].kind;
      if (kind.kind !== ExprKindTag.Call) continue;
      const call = kind.value;
      if (hir.calls[call].callee === callee) {
        const range = hir.calls[call].args.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        if (rangeFrom < to) {
          const first = exprIdFrom(ids[rangeFrom]);
          if (!this.isMockOfAnotherObject(object)) this.collectImportedFunctions(first, found);
        }
      }
    }
    return found.moved();
  }

  /** Adds the imported names that the value is, or that a call which makes the value is given. */
  collectImportedFunctions(value: ExprId, found: Pinned<Vec<ExprId>>): void {
    const { hir, bound } = this.input;
    const isImported = (name: ExprId): boolean => {
      const binding = bound.binding(name);
      if (binding.kind !== BindingTag.Symbol) return false;
      const bindingName = binding.value;
      const decls = bound.symbol(bindingName).decls;
      if (
        decls.length === 1 &&
        (decls[0].kind === DeclKind.ImportSpec || decls[0].kind === DeclKind.ImportDefault || decls[0].kind === DeclKind.ImportNamespace)
      )
        return true;
      return false;
    };
    let value2: ExprId = fileInSkipTypeAssertions(hir, value);
    const end = MOST_VARIABLES_FOLLOWED + 1;
    for (let i = 0; i < end; i++) {
      const key = fileInMemberKey(hir, value2);
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const object = key[0];
        const object2 = fileInSkipTypeAssertions(hir, object);
        if (hir.exprs[object2].kind.kind === ExprKindTag.Ident && isImported(object2)) found.push(value2);
        return;
      }
      const kind = hir.exprs[value2].kind;
      switch (kind.kind) {
        case ExprKindTag.Ident:
          if (isImported(value2)) {
            found.push(value2);
            return;
          }
          break;
        case ExprKindTag.Call: {
          const call = kind.value;
          const range = hir.calls[call].args.range();
          const all = hir.ids;
          const [from, to] = range;
          for (let i2 = from; i2 < to; i2++) {
            const operand = exprIdFrom(all[i2]);
            const operand2 = fileInSkipTypeAssertions(hir, operand);
            if (hir.exprs[operand2].kind.kind === ExprKindTag.Ident && isImported(operand2)) found.push(operand2);
          }
          return;
        }
        default:
          return;
      }
      const binding = bound.binding(value2);
      if (binding.kind !== BindingTag.Symbol) return;
      const name = binding.value;
      const decls = bound.symbol(name).decls;
      const item = decls.length === 1 ? decls[0] : null;
      if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Var)) return;
      const pattern = item.value;
      const boundItem = bound.patParent[pattern];
      if (boundItem.kind === PatParentKind.Var && exprIdIsSome(hir.varDecls[boundItem.value].init)) {
        const declaration = boundItem.value;
        value2 = fileInSkipTypeAssertions(hir, hir.varDecls[declaration].init);
      } else {
        return;
      }
    }
  }

  anyWrittenProperty(object: ExprId, isFound: (a: PropKey, b: ExprId) => boolean): boolean {
    const hir = this.input.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, object)].kind;
    if (kind.kind !== ExprKindTag.Object) return false;
    const properties = kind.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    return anyFrom(from, end, i => {
      const property = hir.props[scopeIdFrom(i)];
      return property.kind !== PropKind.Spread && isFound(property.key, property.value);
    });
  }

  hasSpread(object: ExprId): boolean {
    const hir = this.input.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, object)].kind;
    if (kind.kind === ExprKindTag.Object) {
      const properties = kind.value;
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      const all: Pinned<Vec<PropId>> = new Vec<u32>();
      all.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) all.push(propIdFrom(i));
      let left = all.all();
      let found: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (hir.props[item].kind === PropKind.Spread) {
          found = true;
          break;
        }
      }
      return found;
    }
    return false;
  }

  describesFunctionReadingThis(descriptor: ExprId): boolean {
    "use inline";
    return this.anyWrittenProperty(
      descriptor,
      (key, value2) =>
        key.kind === PropKeyKind.Name &&
        (key.value === KNOWN_value || key.value === KNOWN_get || key.value === KNOWN_set) &&
        isFunctionReadingThis(this, value2),
    );
  }

  /** Whether every use of the spy that `spy` gives is one that hands nobody the receivers of its calls. */
  spyStaysInSight(spy: ExprId, followed: Pinned<Vec<SymbolId>>): boolean {
    const hir = this.input.hir;
    const value = this.outermostAssertionOf(spy);
    const parentOfExpr = this.input.bound.parentOfExpr(value);
    switch (parentOfExpr.kind) {
      case ParentKind.Stmt: {
        const statement = parentOfExpr.value;
        switch (hir.stmts[statement].kind.kind) {
          case StmtKindTag.Expr:
          case StmtKindTag.If:
          case StmtKindTag.While:
          case StmtKindTag.DoWhile:
          case StmtKindTag.For:
            return true;
          default:
            return false;
        }
        break;
      }
      case ParentKind.VarInit: {
        const declaration = parentOfExpr.value;
        return this.patternKeepsSpy(hir.varDecls[declaration].pat, followed);
      }
      case ParentKind.FnBody: {
        const function_ = parentOfExpr.value;
        return this.isHandedToHook(function_);
      }
      case ParentKind.Expr: {
        const user = parentOfExpr.value;
        const kind = hir.exprs[user].kind;
        switch (kind.kind) {
          case ExprKindTag.Unary:
            return true;
          case ExprKindTag.Binary: {
            const op = kind.op;
            let holds: boolean;
            switch (op) {
              case BinOp.And:
              case BinOp.Or:
              case BinOp.Nullish:
              case BinOp.Comma:
              case BinOp.In:
              case BinOp.Instanceof:
                holds = true;
                break;
              default:
                holds = false;
            }
            return !holds;
          }
          case ExprKindTag.Await:
            return this.spyStaysInSight(user, followed);
          case ExprKindTag.Assign:
            if (kind.target === value) return true;
            if (kind.op === 255) {
              const target = kind.target;
              const statement = this.input.bound.parentOfExpr(this.outermostAssertionOf(user));
              return (
                statement.kind === ParentKind.Stmt &&
                hir.stmts[statement.value].kind.kind === StmtKindTag.Expr &&
                this.targetKeepsSpy(target, followed)
              );
            }
            break;
          case ExprKindTag.Call: {
            const call = kind.value;
            if (hir.calls[call].callee === value) return true;
            const call2 = kind.value;
            const callee = fileInSkipTypeAssertions(hir, hir.calls[call2].callee);
            const id = mentionedId(resolverState(this, callee));
            const function_ = id !== null ? canonicalId(id) : null;
            if (function_ !== null && function_ === BuiltinId.Expect) return true;
            if (function_ !== null && isOfTestRunner(function_)) return this.spyStaysInSight(user, followed);
            return false;
          }
        }
        const key = fileInMemberKey(hir, user);
        if (key !== null && key[1].kind === MemberKeyKind.Name) {
          const object = key[0];
          const name = getValueOfMemberKey(key[1]);
          if (fileInSkipTypeAssertions(hir, object) === fileInSkipTypeAssertions(hir, value))
            return this.memberKeepsSpy(user, name, followed);
        }
        return false;
        break;
      }
      default:
        return false;
    }
  }

  memberKeepsSpy(member: ExprId, name: SemaAtom, followed: Pinned<Vec<SymbolId>>): boolean {
    const hir = this.input.hir;
    const whole = this.outermostAssertionOf(member);
    const parentOfExpr = this.input.bound.parentOfExpr(whole);
    let call: [ExprId, CallId] | null;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const user = parentOfExpr.value;
      const kind = hir.exprs[user].kind;
      if (kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === whole) {
        const call2 = kind.value;
        call = [user, call2];
      } else {
        call = null;
      }
    } else {
      call = null;
    }
    if (name === mock) {
      const parentOfExpr = this.input.bound.parentOfExpr(whole);
      let read: MemberKey | null;
      if (parentOfExpr.kind === ParentKind.Expr) {
        const user = parentOfExpr.value;
        const key = fileInMemberKey(hir, user);
        read = key !== null ? key[1] : null;
      } else {
        read = null;
      }
      return (
        !this.isHandedOnWhole(member) &&
        !(read !== null && read.kind === MemberKeyKind.Name && (read.value === contexts || read.value === instances))
      );
    }
    if (name === mockReturnThis) return false;
    if (name === mockImplementation || name === mockImplementationOnce || name === withImplementation) {
      if (call === null) return false;
      const [made, call2] = call;
      const range = hir.calls[call2].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      const implementation = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
      return (implementation === null || this.isFunctionInSight(implementation)) && this.spyStaysInSight(made, followed);
    }
    return call === null || this.spyStaysInSight(call[0], followed);
  }

  patternKeepsSpy(pattern: PatId, followed: Pinned<Vec<SymbolId>>): boolean {
    const hir = this.input.hir;
    const kind = hir.pats[pattern].kind;
    switch (kind.kind) {
      case PatKindTag.Ident: {
        const variable = this.input.bound.declaredSymbol({ kind: DeclKind.Var, value: pattern });
        return !symbolIdIsNone(variable) && this.variableKeepsSpy(variable, followed);
      }
      case PatKindTag.Object: {
        const properties = kind.value;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        let found: boolean = true;
        for (let i = from; i < end; i++) {
          const property = patPropIdFrom(i);
          const property2 = hir.patProps[property];
          const key = property2.key;
          let holds: boolean;
          if (property2.isRest) {
            holds = false;
          } else if (key.kind === PropKeyKind.Name && key.value === mock) {
            const kind = hir.pats[property2.value].kind;
            if (kind.kind === PatKindTag.Object) {
              const state = kind.value;
              const fromStart = state.start;
              const end = (state.start + state.len) >>> 0;
              let holds2: boolean = true;
              for (let i2 = fromStart; i2 < end; i2++) {
                const read = patPropIdFrom(i2);
                const read2 = hir.patProps[read];
                if (!(
                  !read2.isRest &&
                  holdsFor(read2.key, key => key.kind === PropKeyKind.Name && !(key.value === contexts || key.value === instances))
                )) {
                  holds2 = false;
                  break;
                }
              }
              holds = holds2;
            } else {
              holds = false;
            }
          } else if (key.kind === PropKeyKind.Name) {
            const name = key.value;
            holds = !(
              name === mockImplementation ||
              name === mockImplementationOnce ||
              name === withImplementation ||
              name === mockReturnThis
            );
          } else {
            holds = false;
          }
          if (!holds) {
            found = false;
            break;
          }
        }
        return found;
      }
      case PatKindTag.Array:
      case PatKindTag.Missing:
        return false;
    }
    unreachable();
  }

  targetKeepsSpy(target: ExprId, followed: Pinned<Vec<SymbolId>>): boolean {
    const { hir, bound } = this.input;
    const target2 = fileInSkipTypeAssertions(hir, target);
    if (hir.exprs[target2].kind.kind === ExprKindTag.Ident) {
      const binding = bound.binding(target2);
      if (binding.kind === BindingTag.Symbol) {
        const variable = binding.value;
        return this.variableKeepsSpy(variable, followed);
      }
      return false;
    }
    return false;
  }

  variableKeepsSpy(variable: SymbolId, followed: Pinned<Vec<SymbolId>>): boolean {
    if (followed.all().includes(variable)) return true;
    followed.push(variable);
    const bound = this.input.bound;
    const decls = bound.symbol(variable).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (
      !(decls.length === 1 && item !== null && item.kind === DeclKind.Var) ||
      isExported(this, variable) ||
      isNamedOutside(this, variable) ||
      bound.isVisibleToEval(variable)
    )
      return false;
    if (this.usesOfVariables === null) {
      const uses = pinned(HashMap.default2<SymbolId, Pinned<Vec<ExprId>>, typeof OfSymbolId>(OfSymbolId));
      const from = this.evaluated[0];
      const end = this.evaluated[1];
      for (let expr = from; expr < end; expr++) {
        if (this.input.hir.exprs[expr].kind.kind === ExprKindTag.Ident && bound.parentOfExpr(expr).kind !== ParentKind.None) {
          const binding = bound.binding(expr);
          if (binding.kind === BindingTag.Symbol) {
            const name = binding.value;
            const exprIds = uses.getOrInsertWith(name, () => new Vec<u32>());
            exprIds.push(expr);
          }
        }
      }
      this.usesOfVariables = uses;
    }
    const uses = this.usesOfVariables;
    const finish = uses.lookUp(variable);
    const uses2: Lasting<ExprId[]> = finish !== undefined ? finish.all() : [];
    return uses2.every(x => this.spyStaysInSight(x, followed));
  }

  /** `beforeEach(() => spyOn(process, "exit"))` */
  isHandedToHook(function_: FnId): boolean {
    const hir = this.input.hir;
    if (this.valuesOfFunctions === null) {
      const from = this.evaluated[0];
      const end = this.evaluated[1];
      const map = pinned(HashMap.default2<FnId, ExprId, typeof OfFnId>(OfFnId));
      for (let i = from; i < end; i++) {
        const kind = hir.exprs[i].kind;
        const fnId: [FnId, ExprId] | null = kind.kind === ExprKindTag.Fn ? [kind.value, i] : null;
        if (fnId === null) continue;
        const [k, v] = fnId;
        map.insert(k, v);
      }
      this.valuesOfFunctions = map;
    }
    const values = this.valuesOfFunctions;
    const finish = values.lookUp(function_);
    if (finish === undefined) return false;
    const value = this.outermostAssertionOf(finish);
    const parentOfExpr = this.input.bound.parentOfExpr(value);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const user = parentOfExpr.value;
    const kind = hir.exprs[user].kind;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (hir.calls[call].callee !== value) {
        const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
        const id = mentionedId(resolverState(this, callee));
        return id !== null && isTestHook(canonicalId(id));
      }
    }
    return false;
  }

  /** Whether the value is a function written in this file that doesn't read `this`, or an imported one, which is looked at where it is written. */
  isFunctionInSight(value: ExprId): boolean {
    const { hir, bound } = this.input;
    const isImported = (name: ExprId): boolean => {
      const binding = bound.binding(name);
      if (binding.kind === BindingTag.Symbol) {
        const name = binding.value;
        const decls = bound.symbol(name).decls;
        if (
          decls.length === 1 &&
          (decls[0].kind === DeclKind.ImportSpec || decls[0].kind === DeclKind.ImportDefault || decls[0].kind === DeclKind.ImportNamespace)
        )
          return true;
        return false;
      }
      return false;
    };
    if (isFunctionReadingThis(this, value)) return false;
    let expr: ExprId = fileInSkipTypeAssertions(hir, value);
    const end = MOST_VARIABLES_FOLLOWED + 1;
    for (let i = 0; i < end; i++) {
      const kind = hir.exprs[expr].kind;
      switch (kind.kind) {
        case ExprKindTag.Fn:
        case ExprKindTag.Null:
          return true;
        case ExprKindTag.Ident:
          if (isImported(expr)) return true;
          break;
        case ExprKindTag.Call: {
          const call = kind.value;
          const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
          const id = mentionedId(resolverState(this, callee));
          if (!(id !== null && isOfTestRunner(id))) return false;
          const range = hir.calls[call].args.range();
          const all = hir.ids;
          const [from, to] = range;
          return allFrom(from, to, i2 => this.isFunctionInSight(exprIdFrom(all[i2])));
        }
        default: {
          const key = fileInMemberKey(hir, expr);
          if (key !== null && key[1].kind === MemberKeyKind.Name) {
            const object = key[0];
            const object2 = fileInSkipTypeAssertions(hir, object);
            return hir.exprs[object2].kind.kind === ExprKindTag.Ident && isImported(object2);
          }
          return false;
        }
      }
      const binding = bound.binding(expr);
      if (binding.kind !== BindingTag.Symbol) return valueOf(this, expr) !== null || isNullishConstant(this, expr);
      const name = binding.value;
      const decls = bound.symbol(name).decls;
      const item = decls.length === 1 ? decls[0] : null;
      if (decls.length === 1 && item !== null && item.kind === DeclKind.Fn) return bound.bindingStability(name) === BindingStability.Stable;
      const declsItem = decls.length === 1 ? decls[0] : null;
      if (decls.length === 1 && declsItem !== null && declsItem.kind === DeclKind.Var) {
        const pattern = declsItem.value;
        const item = bound.patParent[pattern];
        if (
          item.kind === PatParentKind.Var &&
          exprIdIsSome(hir.varDecls[item.value].init) &&
          bound.bindingStability(name) === BindingStability.Stable
        ) {
          const declaration = item.value;
          expr = fileInSkipTypeAssertions(hir, hir.varDecls[declaration].init);
        } else {
          return false;
        }
      } else {
        return false;
      }
    }
    return false;
  }

  /** A spy calls its implementation with the receiver, and lists the receivers as mock.contexts and mock.instances. */
  spiesExposeReceivers(): boolean {
    const hir = this.input.hir;
    const from = this.evaluated[0];
    const end = this.evaluated[1];
    return anyFrom(from, end, i => {
      const f = (member: ExprId): boolean => {
        const key = fileInMemberKey(hir, member);
        if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return false;
        const object = key[0];
        const name = getValueOfMemberKey(key[1]);
        if (name === contexts || name === instances) {
          const object2 = fileInSkipTypeAssertions(hir, object);
          const key = fileInMemberKey(hir, object2);
          const read = key !== null ? key[1] : null;
          if (read !== null && read.kind === MemberKeyKind.Name && read.value === mock) return true;
          return false;
        }
        if (name === mock) return this.isHandedOnWhole(member) && !this.isMockOfAnotherObject(object);
        if (name === mockReturnThis) return !this.isMockOfAnotherObject(object);
        if (name === mockImplementation || name === mockImplementationOnce || name === withImplementation)
          return this.isGivenFunctionReadingThis(member) && !this.isMockOfAnotherObject(object);
        return false;
      };
      return f(i);
    });
  }

  /** Whether more is done with the value of `member` than to call it, to compare it or to read a name off it. */
  isHandedOnWhole(member: ExprId): boolean {
    const hir = this.input.hir;
    const value = this.outermostAssertionOf(member);
    const parentOfExpr = this.input.bound.parentOfExpr(value);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const user = parentOfExpr.value;
      const kind = hir.exprs[user].kind;
      matched: {
        let call: CallId;
        switch (kind.kind) {
          case ExprKindTag.Call:
            call = kind.value;
            break;
          case ExprKindTag.New:
            call = kind.value;
            break;
          case ExprKindTag.Assign:
            return kind.target !== value;
          case ExprKindTag.Binary:
            switch (kind.op) {
              case BinOp.And:
              case BinOp.Or:
              case BinOp.Nullish:
              case BinOp.Comma:
              case BinOp.In:
                return true;
              default:
                return false;
            }
            break matched;
          case ExprKindTag.Unary:
            return false;
          default: {
            const key = fileInMemberKey(hir, user);
            return !(key !== null && key[1].kind === MemberKeyKind.Name);
          }
        }
        return hir.calls[call].callee !== value;
      }
    } else if (parentOfExpr.kind === ParentKind.Stmt) {
      const statement = parentOfExpr.value;
      switch (hir.stmts[statement].kind.kind) {
        case StmtKindTag.Return:
        case StmtKindTag.Throw:
        case StmtKindTag.ExportDefault:
        case StmtKindTag.ExportAssign:
        case StmtKindTag.With:
          return true;
        default:
          return false;
      }
    } else {
      return true;
    }
  }

  isGivenFunctionReadingThis(method: ExprId): boolean {
    const hir = this.input.hir;
    const callee = this.outermostAssertionOf(method);
    const parentOfExpr = this.input.bound.parentOfExpr(callee);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const user = parentOfExpr.value;
    const kind = hir.exprs[user].kind;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (hir.calls[call].callee === callee) {
        const range = hir.calls[call].args.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        return rangeFrom < to && isFunctionReadingThis(this, exprIdFrom(ids[rangeFrom]));
      }
    }
    return false;
  }

  /** Whether the chain of calls begins at a mock of no object, or at a spy on an object that is no built-in. */
  isMockOfAnotherObject(mock: ExprId): boolean {
    const { hir, bound } = this.input;
    let mock2: ExprId = fileInSkipTypeAssertions(hir, mock);
    // Twice as far each time, the variable at which the walk looks whether it came back.
    let marked: SymbolId | null = null;
    let followed: i32 = 0;
    let nextMark: i32 = 8;
    for (;;) {
      const kind = hir.exprs[mock2].kind;
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
        const function_ = mentionedId(resolverState(this, callee));
        if (function_ !== null) {
          const range = hir.calls[call].args.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          const first = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
          const isSpy = findWriter(canonicalId(function_)) === Writer.Spy;
          if (first !== null && isSpy) return valueOf(this, first) === null && heldValueOf(this, first) === null;
          return isOfTestRunner(function_);
        }
        const key = fileInMemberKey(hir, callee);
        if (key === null) return false;
        const object = key[0];
        mock2 = fileInSkipTypeAssertions(hir, object);
      } else if (kind.kind === ExprKindTag.Ident) {
        const binding = bound.binding(mock2);
        if (binding.kind !== BindingTag.Symbol) return false;
        const name = binding.value;
        const decls = bound.symbol(name).decls;
        const item = decls.length === 1 ? decls[0] : null;
        if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Var)) return false;
        const pattern = item.value;
        const boundItem = bound.patParent[pattern];
        if (
          boundItem.kind === PatParentKind.Var &&
          exprIdIsSome(hir.varDecls[boundItem.value].init) &&
          bound.bindingStability(name) === BindingStability.Stable
        ) {
          const declaration = boundItem.value;
          const initializer = fileInSkipTypeAssertions(hir, hir.varDecls[declaration].init);
          if (marked === name || hir.exprs[initializer].kind.kind === ExprKindTag.Ident) return false;
          followed = (followed + 1) | 0;
          if (followed === nextMark) {
            marked = name;
            nextMark = Math.imul(nextMark, 2) | 0;
          }
          mock2 = initializer;
        } else {
          return false;
        }
      } else {
        return false;
      }
    }
  }

  findHolderBehind(object: ExprId): BuiltinId | null {
    const state = resolverState(this, fileInSkipTypeAssertions(this.input.hir, object));
    if (state.kind === ExprStateKind.DynamicGlobal) {
      const path = state.value;
      return holderOf(path.id);
    }
    const id = mentionedId(state);
    return id !== null ? holderOf(id) : null;
  }

  isModuleNamespace(object: ExprId): boolean {
    const exprState = resolverState(this, fileInSkipTypeAssertions(this.input.hir, object));
    if (exprState.kind === ExprStateKind.Builtin || exprState.kind === ExprStateKind.Held) {
      return exprState.value.kind === HolderKind.ModuleNamespace;
    }
    return false;
  }

  findFunctionRunBy(callee: ExprId): BuiltinId | null {
    const hir = this.input.hir;
    const callee2 = fileInSkipTypeAssertions(hir, callee);
    const function_ = mentionedId(resolverState(this, callee2));
    if (function_ !== null) return canonicalId(function_);
    const key = fileInMemberKey(hir, callee2);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const holder = this.findHolderBehind(object);
    if (holder === null) return null;
    const name2 = this.input.names.get(name);
    if (name2 === null) return null;
    const memberLookup = aotBuiltinTableMember(holder, name2);
    const member2 = aotBuiltinTableMember(BuiltinId.ObjectPrototype, name2);
    if (memberLookup.kind === MemberLookupKind.Unknown && member2.kind === MemberLookupKind.Found) {
      const inherited = member2.value;
      return canonicalId(inherited);
    }
    return null;
  }

  isRunByPlainCall(call: ExprId, function_: BuiltinId): boolean {
    const hir = this.input.hir;
    const kind = hir.exprs[call].kind;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (this.findFunctionRunBy(hir.calls[call].callee) === function_) return true;
    }
    return false;
  }

  outermostAssertionOf(value: ExprId): ExprId {
    const { hir, bound } = this.input;
    let outermost: ExprId = value;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(outermost);
      if (parentOfExpr.kind !== ParentKind.Expr) break;
      const parent = parentOfExpr.value;
      if (fileInTypeAssertionOperand(hir, parent) !== outermost) break;
      outermost = parent;
    }
    return outermost;
  }

  findPlainCallOf(function_: ExprId): ExprId | null {
    const hir = this.input.hir;
    const callee = this.outermostAssertionOf(function_);
    const parentOfExpr = this.input.bound.parentOfExpr(callee);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const user = parentOfExpr.value;
    const kind = hir.exprs[user].kind;
    return kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === callee ? user : null;
  }

  isCalleeOfSiteOfRunner(callee: ExprId): boolean {
    const call = this.findPlainCallOf(callee);
    if (call === null) return false;
    const sites: ImportSiteKind = { kind: ImportSiteKindTag.MockModule, value: call };
    const sites2: ImportSiteKind = { kind: ImportSiteKindTag.ImportByTestRunner, value: call };
    const sites3: ImportSiteKind = { kind: ImportSiteKindTag.RequireByTestRunner, value: call };
    const all: Lasting<ImportSiteKind[]> = [sites, sites2, sites3];
    return all.some(x => this.input.targets.hasSite(x));
  }

  findObjectWhoseKeysAreWalked(key: ExprId): ExprId | null {
    const { hir, bound } = this.input;
    const kind = hir.exprs[key].kind;
    const binding = bound.binding(key);
    if (!(kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return null;
    const symbol = binding.value;
    const initializingDeclaration = bound.initializingDeclaration(symbol);
    if (!(initializingDeclaration !== null && initializingDeclaration.kind === DeclKind.Var)) return null;
    const name = initializingDeclaration.value;
    const item = bound.patParent[name];
    let whole: u32;
    let function_: BuiltinId;
    if (item.kind === PatParentKind.Elem) {
      const { first: whole2, second: element } = item;
      const kind = hir.pats[whole2].kind;
      if (kind.kind !== PatKindTag.Array) return null;
      const elements = kind.value;
      const fromStart = elements.start;
      const end = (elements.start + elements.len) >>> 0;
      const isFirst =
        fromStart < end &&
        patElemIdFrom(fromStart) === element &&
        !hir.patElems[element].isRest &&
        exprIdIsNone(hir.patElems[element].default_);
      if (!isFirst) return null;
      whole = whole2;
      function_ = BuiltinId.ObjectEntries;
    } else {
      whole = name;
      function_ = BuiltinId.ObjectKeys;
    }
    const boundItem = bound.patParent[whole];
    if (boundItem.kind !== PatParentKind.Var) return null;
    const declaration = boundItem.value;
    const statement = bound.varStmt[declaration];
    const parentOfStmt = bound.parentOfStmt(statement);
    if (parentOfStmt.kind !== ParentKind.Stmt) return null;
    const above = parentOfStmt.value;
    const kind2 = hir.stmts[above].kind;
    if (!(kind2.kind === StmtKindTag.ForOf && !kind2.isAwait)) return null;
    const { left, expr } = kind2;
    const kind3 = hir.exprs[fileInSkipTypeAssertions(hir, expr)].kind;
    if (kind3.kind !== ExprKindTag.Call) return null;
    const call = kind3.value;
    const readsLoopVariable =
      left === statement &&
      exprIdCmp(expr, key) < 0 &&
      isStable(this, symbol) &&
      bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: key }) === null;
    const listsKeys = this.findFunctionRunBy(hir.calls[call].callee) === function_;
    let exprId: ExprId | null | undefined;
    if (readsLoopVariable && listsKeys) {
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      exprId = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
    } else {
      exprId = undefined;
    }
    return exprId !== undefined ? exprId : null;
  }

  isKeyOfWhatStandsAbove(key: ExprId): boolean {
    const keys = this.findWrittenKeys(key);
    if (keys === null) return false;
    const isThatName = (key: WrittenKey): boolean => {
      if (key.kind === WrittenKeyKind.Text && key.value === __proto__) return true;
      return false;
    };
    return keys.length !== 0 && keys.all().every(x => isThatName(x));
  }

  findWrittenKeys(key: ExprId): Pinned<Vec<WrittenKey>> | null {
    const walk = WalkOverKeys.default();
    walk.pending.push({ kind: PlaceOfKeysKind.Key, value: key });
    while (walk.pending.length > 0) {
      const place = walk.pending.pop();
      if (!this.stepToKeys(place, walk)) return null;
    }
    return walk.keys;
  }

  /** The names that an operand of a call spells, where every value that it may have is written in the program. */
  findNamesWrittenAsKey(key: ExprId): Vec<BuiltinName> {
    const keys = this.findWrittenKeys(key) ?? pinned(new Vec<WrittenKey>(64));
    const all = keys.all();
    const vec = pinned(new Vec<u32>(64));
    for (const item of all) {
      const builtinName = item.kind === WrittenKeyKind.Text ? this.input.names.get(item.value) : item.value;
      if (builtinName === null) continue;
      vec.push(builtinName);
    }
    return vec.moved();
  }

  /** Returns whether `place` is known to write no other keys than it adds, with what it leaves to walk over. */
  stepToKeys(place: PlaceOfKeys, walk: Pinned<WalkOverKeys>): boolean {
    "use inline";
    if (place.kind === PlaceOfKeysKind.Key) {
      const key = place.value;
      return this.stepToKey(key, walk);
    }
    const object = place.value;
    return this.stepToKeysOfObject(object, walk);
  }

  stepToKey(key: ExprId, walk: Pinned<WalkOverKeys>): boolean {
    const input = this.input;
    const thatKeyIs = symbolThatKeyIs(this, key);
    if (thatKeyIs !== null) {
      const symbol = thatKeyIs[1];
      walk.keys.push({ kind: WrittenKeyKind.Symbol, value: nameOfSymbol(symbol) });
      return true;
    }
    const key2 = fileInSkipTypeAssertions(input.hir, key);
    const inputConstant = input.decisions.constant(input.hir, key2);
    let constant: [Constant];
    let known: Pinned<Vec<Constant>>;
    let values: Lasting<Constant[]>;
    if (inputConstant.kind === FoldedValueKind.Constant || inputConstant.kind === FoldedValueKind.ConstantOutsideDeadZone) {
      constant = [inputConstant.value];
      values = [constant[0]];
    } else {
      known = knownSet(this, key2);
      values = known.all();
    }
    let left = values;
    if (!passesEveryAssertion(input.hir, key, null)) return false;
    let found: boolean = true;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const constant: Constant | null = left2[0];
      if (!passesEveryAssertion(input.hir, key, constant)) {
        found = false;
        break;
      }
    }
    if (!found) return false;
    if (values.length === 0) {
      if (!walk.asked.insert(key2)) return true;
      const passed = findValuesPassedFor(input.hir, input.bound, input.decisions, key2, name => placesThatWrite(this, name));
      if (passed !== null) {
        for (const item of passed.all()) walk.pending.push({ kind: PlaceOfKeysKind.Key, value: item });
        return true;
      }
      const object = this.findObjectWhoseKeysAreWalked(key2);
      if (object !== null) {
        walk.pending.push({ kind: PlaceOfKeysKind.Object, value: object });
        return true;
      }
      return false;
    }
    for (const value of values) {
      switch (value.kind) {
        case ConstantKind.String: {
          const text = value.value;
          walk.keys.push({ kind: WrittenKeyKind.Text, value: text });
          break;
        }
        case ConstantKind.Number:
        case ConstantKind.Undefined:
        case ConstantKind.Null:
        case ConstantKind.Boolean:
        case ConstantKind.BigInt:
          return false;
      }
    }
    return true;
  }

  findDeclarationBehind(name: ExprId): [FnId | null, ClassId | null] {
    const { hir, bound } = this.input;
    const name2 = fileInSkipTypeAssertions(hir, name);
    const kind = hir.exprs[name2].kind;
    const binding = bound.binding(name2);
    if (!(kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return [null, null];
    const symbol = binding.value;
    const decls = bound.symbol(symbol).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (decls.length === 1 && item !== null && item.kind === DeclKind.Fn) {
      const function_ = item.value;
      return [function_, null];
    }
    const declsItem = decls.length === 1 ? decls[0] : null;
    if (decls.length === 1 && declsItem !== null && declsItem.kind === DeclKind.Class) {
      const class_ = declsItem.value;
      return [null, class_];
    }
    if (!isStable(this, symbol)) return [null, null];
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return [null, null];
    const initializer = bindingInitializer.value;
    const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, initializer)].kind;
    if (kind2.kind === ExprKindTag.Fn) {
      const function_ = kind2.value;
      return [function_, null];
    }
    if (kind2.kind === ExprKindTag.Class) {
      const class_ = kind2.value;
      return [null, class_];
    }
    return [null, null];
  }

  pushValuesReturnedBy(function_: FnId, values: Pinned<Vec<PlaceOfKeys>>): void {
    const hir = this.input.hir;
    const body = hir.fns[function_].body;
    switch (body.kind) {
      case FnBodyKind.Expr:
        values.push({ kind: PlaceOfKeysKind.Object, value: body.value });
        return;
      case FnBodyKind.Block: {
        const statements = body.value;
        const range = statements.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const statement = stmtIdFrom(all[i]);
          const kind = hir.stmts[statement].kind;
          if (kind.kind === StmtKindTag.Return) {
            const exprId = kind.value;
            if (exprIdIsSome(exprId)) values.push({ kind: PlaceOfKeysKind.Object, value: exprId });
          }
        }
        return;
      }
      case FnBodyKind.None:
        return;
    }
  }

  stepToKeysOfObject(object: ExprId, walk: Pinned<WalkOverKeys>): boolean {
    const { hir, bound } = this.input;
    const object2 = fileInSkipTypeAssertions(hir, object);
    if (!walk.objectsSeen.insert(object2)) return true;
    const kind = hir.exprs[object2].kind;
    switch (kind.kind) {
      case ExprKindTag.Object: {
        const properties = kind.value;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        for (let i = from; i < end; i++) {
          const property = propIdFrom(i);
          const property2 = hir.props[property];
          const key = property2.key;
          switch (key.kind) {
            case PropKeyKind.Name: {
              const name = key.value;
              walk.keys.push({ kind: WrittenKeyKind.Text, value: name });
              break;
            }
            case PropKeyKind.Computed: {
              const key2 = key.value;
              walk.pending.push({ kind: PlaceOfKeysKind.Key, value: key2 });
              break;
            }
            case PropKeyKind.None:
              if (property2.kind === PropKind.Spread) {
                walk.pending.push({ kind: PlaceOfKeysKind.Object, value: property2.value });
                break;
              }
              break;
            case PropKeyKind.Private:
              break;
          }
        }
        return true;
      }
      case ExprKindTag.Ident: {
        const binding = bound.binding(object2);
        if (binding.kind === BindingTag.Symbol) {
          const symbol = binding.value;
          if (isStable(this, symbol)) {
            const bindingInitializer = bound.bindingInitializer(hir, symbol);
            if (bindingInitializer.kind === BindingInitializerKind.Expression) {
              const initializer = bindingInitializer.value;
              walk.pending.push({ kind: PlaceOfKeysKind.Object, value: initializer });
            }
          }
        }
        return false;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        const function_ = this.findFunctionRunBy(hir.calls[call].callee);
        if (function_ !== null && (function_ === BuiltinId.ObjectGetOwnPropertyDescriptors || handsFirstOperandOn(function_))) {
          const from = hir.calls[call].args.range()[0];
          const range = hir.calls[call].args.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          const first = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
          if (first !== null) walk.pending.push({ kind: PlaceOfKeysKind.Object, value: first });
          return true;
        }
        if (function_ !== null) return false;
        const declarationBehind = this.findDeclarationBehind(hir.calls[call].callee);
        if (declarationBehind[0] !== null) {
          const declarationBehindFunction = declarationBehind[0];
          this.pushValuesReturnedBy(declarationBehindFunction, walk.pending);
        }
        return false;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        const declarationBehind = this.findDeclarationBehind(hir.calls[call].callee);
        if (declarationBehind[1] !== null) {
          const class_ = declarationBehind[1];
          const self = hir.classes[class_].members;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          for (let i = from; i < end; i++) {
            const it = hir.members[memberIdFrom(i)];
            const key = it.key;
            const writtenKey: WrittenKey | null =
              key.kind === PropKeyKind.Name && it.kind === MemberKind.Property && (it.flags & FLAGS_STATIC) === 0
                ? { kind: WrittenKeyKind.Text, value: key.value }
                : null;
            if (writtenKey === null) continue;
            walk.keys.push(writtenKey);
          }
        }
        return false;
      }
      default:
        return false;
    }
  }

  noteWrittenKey(holder: BuiltinId, key: WrittenKey, runs: WriteRuns, found: Pinned<WritesFound>): void {
    let text: u32 | null;
    let name: u32 | null;
    if (key.kind === WrittenKeyKind.Text) {
      const keyText = key.value;
      text = keyText;
      name = this.input.names.get(keyText);
    } else {
      const keyName = key.value;
      text = null;
      name = keyName;
    }
    const memberLookup = name !== null ? aotBuiltinTableMember(holder, name) : null;
    let isAdded: boolean;
    if (memberLookup !== null && memberLookup.kind === MemberLookupKind.Found) {
      const member = memberLookup.value;
      found.storesLoaderFunctions ||= isFunctionThatLoaderCalls(member);
      // A store that runs where `Promise` is missing needs another one to take it away first.
      found.replacesPromise ||= runs === WriteRuns.Always && canonicalId(member) === BuiltinId.Promise;
      if (runs === WriteRuns.WhereNothingIsThere && isThereAndNotFalsy(member)) return;
      if (mayBeReplaced(member)) found.replace(member);
      const id = lookupEntry(member).holder;
      isAdded = !(id !== null && canonicalId(id) === holder);
    } else {
      isAdded = takesNoNames(holder);
    }
    if (isAdded && text !== null) found.names.push([holder, text]);
  }

  noteWriteUnder(holder: BuiltinId, keys: Pinned<Vec<WrittenKey>> | null, runs: WriteRuns, found: Pinned<WritesFound>): void {
    "use inline";
    if (keys === null) {
      found.open(holder);
      return;
    }
    for (const key of keys.all()) this.noteWrittenKey(holder, key, runs, found);
  }

  noteKeysOfOperand(holders: Lasting<BuiltinId[]>, source: ExprId, found: Pinned<WritesFound>): void {
    const walk = WalkOverKeys.default();
    walk.pending.push({ kind: PlaceOfKeysKind.Object, value: source });
    let knowsAll: boolean = true;
    while (walk.pending.length > 0) {
      const place = walk.pending.pop();
      const more = this.stepToKeys(place, walk);
      knowsAll &&= more;
    }
    const keys = walk.keys;
    for (const holder of holders) {
      for (const key of keys.all()) this.noteWrittenKey(holder, key, WriteRuns.Always, found);
      if (!knowsAll) found.open(holder);
    }
  }

  findHowMemberIsWritten(member: ExprId): WriteRuns | null {
    if (isDeleted(this, member)) return WriteRuns.Always;
    const hir = this.input.hir;
    const assignmentTarget = this.input.bound.getAssignmentTarget(hir, this.outermostAssertionOf(member));
    if (assignmentTarget === null) return null;
    if (
      assignmentTarget.kind === AssignmentTargetKind.Assign &&
      assignmentTarget.value !== 255 &&
      ((assignmentTarget.value as BinOp) === BinOp.Nullish || (assignmentTarget.value as BinOp) === BinOp.Or)
    )
      return WriteRuns.WhereNothingIsThere;
    return WriteRuns.Always;
  }

  lookAtCallOfWriter(expr: ExprId, found: Pinned<WritesFound>): void {
    const hir = this.input.hir;
    const kind = hir.exprs[expr].kind;
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const function_ = this.findFunctionRunBy(hir.calls[call].callee);
    if (function_ === null) return;
    this.lookAtCallOfFunction(expr, function_, found);
    if (isOfTestRunner(function_)) this.lookAtCallsChainedBehind(expr, found);
  }

  lookAtCallsChainedBehind(first: ExprId, found: Pinned<WritesFound>): void {
    const hir = this.input.hir;
    const kind = hir.exprs[first].kind;
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, hir.calls[call].callee));
    if (key === null) return;
    const receiver = key[0];
    const runner = this.findHolderBehind(receiver);
    if (!(runner !== null && isOfTestRunner(runner))) return;
    let link: ExprId = first;
    for (;;) {
      const callee = findMemberOf(this, link);
      if (callee === null) break;
      if (mentionedId(resolverState(this, callee)) !== null) break;
      const call = this.findPlainCallOf(callee);
      if (call === null) break;
      const key = fileInMemberKey(hir, callee);
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const name = getValueOfMemberKey(key[1]);
        const name2 = this.input.names.get(name);
        if (name2 !== null) {
          const memberLookup = aotBuiltinTableMember(runner, name2);
          if (memberLookup.kind === MemberLookupKind.Found) {
            const function_ = memberLookup.value;
            this.lookAtCallOfFunction(call, canonicalId(function_), found);
          }
        }
      }
      link = call;
    }
  }

  lookAtCallOfFunction(expr: ExprId, function_: BuiltinId, found: Pinned<WritesFound>): void {
    const hir = this.input.hir;
    const kind = hir.exprs[expr].kind;
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const writer = findWriter(function_);
    if (writer === null && !leavesOperandsAsTheyAre(function_)) return;
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    const operands = pinned(new Vec<u32>(64));
    operands.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) operands.push(fileInSkipTypeAssertions(hir, exprIdFrom(all[i])));
    if (answersFirstOperand(function_) && classifyUse(this, expr).kind !== MentionUseKind.Inspected && operands.length > 0) {
      const first = operands.room[0];
      const holder = this.findHolderBehind(first);
      if (holder !== null) found.noteObjectOutOfSight(holder);
    }
    if (writer === null) {
      found.followed.add(operands.all());
      return;
    }
    if (
      operands.all().some(x => {
        return hir.exprs[x].kind.kind === ExprKindTag.Spread;
      })
    ) {
      const holder = operands.length > 0 ? this.findHolderBehind(operands.room[0]) : null;
      if (holder !== null) found.open(holder);
      found.noteWriterOutOfSight(writer);
      return;
    }
    switch (writer) {
      case Writer.Spy:
      case Writer.MemberOfOperand:
      case Writer.MemberOfReceiverOperand: {
        if (operands.length < 2) return;
        const first = operands.room[0];
        const key = operands.room[1];
        const object = writer === Writer.MemberOfReceiverOperand && 3 < operands.length ? operands.room[3] : first;
        found.followed.pushAll(first, object);
        const keys = this.findWrittenKeys(key);
        const holder = this.findHolderBehind(object);
        if (holder !== null && ((writer as Writer) !== Writer.Spy || !this.isModuleNamespace(object))) {
          const runs = this.findWhenWriteRuns(expr, holder, keys !== null ? keys.all() : null);
          this.noteWriteUnder(holder, keys, runs, found);
          return;
        }
        if ((writer as Writer) === Writer.Spy) {
          const item = keys !== null && keys.length === 1 ? keys.room[0] : null;
          const name = keys !== null && keys.length === 1 && item !== null && item.kind === WrittenKeyKind.Text ? item.value : null;
          found.spyCalls.push(new SpyCall(expr, object, name));
          return;
        }
        return;
      }
      case Writer.MemberOfReceiver: {
        const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
        const exprId = fileInMemberKey(hir, callee);
        const key = operands.length > 0 ? operands.room[0] : null;
        if (!(exprId !== null && key !== null)) return;
        const receiver = exprId[0];
        const holder = this.findHolderBehind(receiver);
        if (holder === null) return;
        found.followed.push(fileInSkipTypeAssertions(hir, receiver));
        const keys = this.findWrittenKeys(key);
        this.noteWriteUnder(holder, keys, WriteRuns.Always, found);
        return;
      }
      case Writer.KeysOfOperands: {
        if (operands.length === 0) return;
        const object = operands.room[0];
        const sources = subarray(operands.room, 1, operands.length);
        const holder = this.findHolderBehind(object);
        if (holder === null) return;
        found.followed.push(object);
        for (const source of sources) this.noteKeysOfOperand([holder], source, found);
        return;
      }
      case Writer.Global:
        if (operands.length > 0) {
          const key = operands.room[0];
          const keys = this.findWrittenKeys(key);
          this.noteWriteUnder(BuiltinId.GlobalThis, keys, WriteRuns.Always, found);
          return;
        }
        return;
      case Writer.Matchers:
        if (operands.length > 0) {
          const matchers = operands.room[0];
          this.noteKeysOfOperand(LOOK_AT_MENTION_OF_BUILTIN_TABLE, matchers, found);
          return;
        }
        return;
      case Writer.MockedModules: {
        const site: ImportSiteKind = { kind: ImportSiteKindTag.MockModule, value: expr };
        const more = !this.input.targets.hasSite(site);
        found.handsMockOn ||= more;
        return;
      }
      case Writer.TestRunner:
        return;
      default:
        found.noteWriterOutOfSight(writer);
        return;
    }
  }

  findWhenWriteRuns(write: ExprId, holder: BuiltinId, keys: Lasting<WrittenKey[]> | null): WriteRuns {
    const item = keys !== null && keys.length === 1 ? keys[0] : null;
    if (!(keys !== null && keys.length === 1 && item !== null && item.kind === WrittenKeyKind.Text)) return WriteRuns.Always;
    const text = item.value;
    const name = this.input.names.get(text);
    const memberLookup = name !== null ? aotBuiltinTableMember(holder, name) : null;
    if (!(memberLookup !== null && memberLookup.kind === MemberLookupKind.Found)) return WriteRuns.Always;
    const member = memberLookup.value;
    if (isBehindTestThatFindsMemberMissing(this, write, canonicalId(member))) return WriteRuns.WhereNothingIsThere;
    return WriteRuns.Always;
  }

  lookAtMemberWritten(member: ExprId, found: Pinned<WritesFound>): void {
    const exprId = fileInMemberKey(this.input.hir, member);
    if (exprId === null) return;
    const [object, key] = exprId;
    const holder = this.findHolderBehind(object);
    if (holder === null) return;
    const runs = this.findHowMemberIsWritten(member);
    if (runs === null) return;
    let keys: Pinned<Vec<WrittenKey>> | null;
    switch (key.kind) {
      case MemberKeyKind.Name: {
        const name = key.value;
        const vec = pinned(new Vec<WrittenKey>(64));
        vec.push({ kind: WrittenKeyKind.Text, value: name });
        keys = vec;
        break;
      }
      case MemberKeyKind.Computed: {
        const key2 = key.value;
        keys = this.findWrittenKeys(key2);
        break;
      }
      case MemberKeyKind.PrivateName:
        keys = new Vec<WrittenKey>(64);
        break;
    }
    const runs2 = runs === WriteRuns.Always ? this.findWhenWriteRuns(member, holder, keys !== null ? keys.all() : null) : runs;
    this.noteWriteUnder(holder, keys, runs2, found);
  }

  lookAtStoresToGlobals(found: Pinned<WritesFound>): void {
    const input = this.input;
    const all = input.bound.runtime.unboundNameStores();
    for (const [target, kind] of all) {
      const inputKind = input.hir.exprs[target].kind;
      if (inputKind.kind !== ExprKindTag.Ident) continue;
      const name = inputKind.value;
      if (resolverState(this, target).kind === ExprStateKind.NotEvaluated || input.bound.binding(target).kind !== BindingTag.Free) continue;
      let runs: WriteRuns;
      switch (kind.kind) {
        case StoreKindTag.CompoundAssign:
          if (kind.value === BinOp.Nullish || kind.value === BinOp.Or) {
            runs = WriteRuns.WhereNothingIsThere;
            break;
          }
          runs = WriteRuns.Always;
          break;
        case StoreKindTag.Assign:
        case StoreKindTag.Update:
        case StoreKindTag.Destructure:
        case StoreKindTag.ForIn:
        case StoreKindTag.ForOf:
          runs = WriteRuns.Always;
          break;
      }
      this.noteWrittenKey(BuiltinId.GlobalThis, { kind: WrittenKeyKind.Text, value: name }, runs, found);
    }
  }

  lookAtPatternOverBuiltin(holder: ResolvedValue, pattern: PatId, found: Pinned<WritesFound>): void {
    const hir = this.input.hir;
    const pending = pinned(new Vec<[ResolvedValue, u32]>(64));
    pending.push([holder, pattern]);
    while (pending.length > 0) {
      const [holder, pattern] = pending.pop();
      const kind = hir.pats[pattern].kind;
      if (kind.kind !== PatKindTag.Object) continue;
      const properties = kind.value;
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      for (let i = from; i < end; i++) {
        const property = patPropIdFrom(i);
        const property2 = hir.patProps[property];
        const key = property2.key;
        if (!(key.kind === PropKeyKind.Name && !property2.isRest)) {
          found.noteRunnerOutOfSight(holderOf(holder.path.id));
          continue;
        }
        const name = key.value;
        if (isInheritedObjectPrototypeMember(this, holder.path.id, name)) found.noteObjectOutOfSight(holderOf(holder.path.id));
        const member = findNamedMember(this, holder, name);
        if (member === null) {
          found.noteRunnerOutOfSight(holderOf(holder.path.id));
          continue;
        }
        const kind = hir.pats[property2.value].kind;
        switch (kind.kind) {
          case PatKindTag.Ident:
            if (isLocalAlias(this, property2.value)) continue;
            break;
          case PatKindTag.Array:
            break;
          case PatKindTag.Object:
            pending.push([ResolvedValue.object(member), property2.value]);
            continue;
          case PatKindTag.Missing:
            continue;
        }
        found.noteObjectOutOfSight(holderOf(member.id));
      }
    }
  }

  isFollowedWhereExposed(object: ExprId, found: Pinned<WritesFound>): boolean {
    const member = findMemberOf(this, object);
    if (
      !(searchBy(found.followed.all(), x => exprIdCmp(x, object)) instanceof ThrownUsize) ||
      (member !== null && (isDeleted(this, member) || this.isCalleeOfSiteOfRunner(member)))
    )
      return true;
    const value = this.outermostAssertionOf(object);
    if (this.input.bound.parentOfExpr(value).kind === ParentKind.ClassExtends) return true;
    return false;
  }

  lookAtMentionOfBuiltin(expr: ExprId, found: Pinned<WritesFound>): void {
    const state = resolverState(this, expr);
    const id = state.kind === ExprStateKind.DynamicGlobal ? state.value.id : mentionedId(state);
    if (id === null) return;
    const object = holderOf(id);
    const writer = findWriter(object);
    if (
      writer === null &&
      !isOfTestRunner(object) &&
      !(object === HOLDERS_OF_MATCHERS[0] || object === HOLDERS_OF_MATCHERS[1] || object === HOLDERS_OF_MATCHERS[2]) &&
      !opensWhereHandedOn(object)
    )
      return;
    const use = classifyUse(this, expr);
    switch (use.kind) {
      case MentionUseKind.Inspected:
      case MentionUseKind.Aliased:
        return;
      case MentionUseKind.Holder: {
        const member = findMemberOf(this, expr);
        if (isOfTestRunner(object) && member !== null && !isResolved(this, member) && !isOnlyTested(this, member)) {
          found.noteRunnerOutOfSight(object);
          return;
        }
        return;
      }
      case MentionUseKind.Called: {
        const call = use.value;
        if (writer !== null && !this.isRunByPlainCall(call, object)) {
          found.noteObjectOutOfSight(object);
          return;
        }
        return;
      }
      case MentionUseKind.ReadByComputedKey:
        found.noteRunnerOutOfSight(object);
        return;
      case MentionUseKind.Destructured: {
        const pattern = use.value;
        const holder = valueOf(this, expr) ?? heldValueOf(this, expr);
        if (holder !== null) {
          this.lookAtPatternOverBuiltin(holder, pattern, found);
          return;
        }
        found.noteObjectOutOfSight(object);
        return;
      }
      case MentionUseKind.Exposed:
        if (!this.isFollowedWhereExposed(expr, found)) {
          found.noteObjectOutOfSight(object);
          return;
        }
        return;
    }
  }

  lookAtLoadsOfNativeModules(found: Pinned<WritesFound>): void {
    const input = this.input;
    const isEvaluated = (call: ExprId): boolean => {
      return resolverState(this, call).kind !== ExprStateKind.NotEvaluated;
    };
    const all = input.targets.targets.all();
    for (const [site, module] of all) {
      if (module === null) continue;
      if (hasSource(module)) continue;
      const namespace = canonicalId(namespaceOf(module));
      let call: ExprId;
      switch (site.kind) {
        case ImportSiteKindTag.MockModule: {
          const call = site.value;
          if (isEvaluated(call) && objectReplacingNamespace(module) === null && module !== RuntimeModule.BunTest)
            found.members.push(namespace);
          continue;
        }
        case ImportSiteKindTag.ImportCall: {
          const siteCall = site.value;
          if (isImportAwaitedAtOnce(this, siteCall)) continue;
          call = site.value;
          break;
        }
        case ImportSiteKindTag.ImportByTestRunner:
          call = site.value;
          break;
        case ImportSiteKindTag.RequireByTestRunner:
          call = site.value;
          break;
        case ImportSiteKindTag.ExportStar:
          found.noteObjectOutOfSight(namespace);
          continue;
        case ImportSiteKindTag.ImportEquals: {
          const import_ = site.value;
          const list = input.hir.importEquals;
          if (((list !== null ? list.all() : [])[import_].flags & FLAGS_EXPORT) >>> 0 === FLAGS_EXPORT)
            found.noteObjectOutOfSight(namespace);
          continue;
        }
        case ImportSiteKindTag.ExportFrom: {
          const export_ = site.value;
          const self = input.hir.exports[export_].items;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          for (let i = from; i < end; i++) {
            const item = exportSpecIdFrom(i);
            const exportSpec = input.hir.exportSpecs[item];
            const builtinName = input.names.get(exportSpec.local);
            const name = builtinName !== null && !exportSpec.typeOnly ? builtinName : null;
            const exported = name !== null ? findExport(this, namespace, name) : null;
            if (exported !== null) found.noteObjectOutOfSight(holderOf(exported.id));
          }
          continue;
        }
        case ImportSiteKindTag.JsxRuntime:
        case ImportSiteKindTag.JsxPackage:
        case ImportSiteKindTag.Import:
        case ImportSiteKindTag.Require:
        case ImportSiteKindTag.RequireResolve:
        case ImportSiteKindTag.ImportMetaRequire:
        case ImportSiteKindTag.ImportMetaResolve:
        case ImportSiteKindTag.GetBuiltinModule:
          continue;
      }
      if (isEvaluated(call)) found.noteObjectOutOfSight(namespace);
    }
  }

  lookAtImportedNamesHandedOn(found: Pinned<WritesFound>): void {
    const bound = this.input.bound;
    const iterator = pinned(this.aliases.iter<AliasSource, AliasSource>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [symbol, source] = next;
      if (source.kind !== AliasSourceKind.Known) continue;
      const value = source.value;
      if (isExported(this, symbol) || bound.isVisibleToEval(symbol) || isNamedOutside(this, symbol))
        found.noteObjectOutOfSight(holderOf(value.path.id));
    }
  }

  collectReplacedMembers(): void {
    if (!this.input.runsTests) return;
    const found = WritesFound.default();
    this.lookAtLoadsOfNativeModules(found);
    this.lookAtImportedNamesHandedOn(found);
    this.lookAtStoresToGlobals(found);
    for (const call of evaluatedCalls(this)) this.lookAtCallOfWriter(call, found);
    sharedSortUnstable<ExprId>(found.followed.all(), u32Cmp);
    const from = this.evaluated[0];
    const end = this.evaluated[1];
    for (let expr = from; expr < end; expr++) {
      if (resolverState(this, expr).kind === ExprStateKind.NotEvaluated) continue;
      this.lookAtMemberWritten(expr, found);
      this.lookAtMentionOfBuiltin(expr, found);
    }
    const output = this.output;
    output.replacedMembers.become(found.members);
    output.openedHolders.become(found.opened);
    output.namesAdded.become(found.names);
    output.spyCalls.become(found.spyCalls);
    output.handsSpyOn = found.handsSpyOn;
    output.handsMockOn = found.handsMockOn;
    output.resetsModules = found.resetsModules;
    output.storesLoaderFunctions = found.storesLoaderFunctions;
  }

  /** `(root => { root.Promise = other })(globalThis)` */
  writesPromiseThroughVariable(member: ExprId): boolean {
    const key = fileInMemberKey(this.input.hir, member);
    if (key === null || key[1].kind !== MemberKeyKind.Name) return false;
    return (
      this.findHowMemberIsWritten(member) === WriteRuns.Always &&
      this.mayBeGlobalPromise(key[0], getValueOfMemberKey(key[1])) &&
      !isBehindTestThatFindsMemberMissing(this, member, BuiltinId.Promise)
    );
  }

  mayBeGlobalPromise(object: ExprId, name: SemaAtom): boolean {
    return this.input.names.get(name) === lookupEntry(BuiltinId.Promise).name && this.globalObjectFlowsTo(object);
  }

  globalObjectFlowsTo(object: ExprId): boolean {
    const { hir, bound, decisions } = this.input;
    const followed = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
    const pending = pinned(new Vec<u32>(64));
    pending.push(object);
    while (pending.length > 0) {
      const next = pending.pop();
      if (this.findHolderBehind(next) === BuiltinId.GlobalThis) return true;
      const value = fileInSkipTypeAssertions(hir, next);
      const kind = hir.exprs[value].kind;
      switch (kind.kind) {
        case ExprKindTag.Cond: {
          const branches = fileInBranches(hir, kind.branches);
          pending.push(branches.yes);
          pending.push(branches.no);
          break;
        }
        case ExprKindTag.Binary: {
          const mayBeLeft = kind.op === BinOp.Or || kind.op === BinOp.Nullish;
          if (mayBeLeft) pending.push(kind.left);
          if (mayBeLeft || kind.op === BinOp.And || kind.op === BinOp.Comma) pending.push(kind.right);
          break;
        }
        case ExprKindTag.Assign:
          pending.push(kind.target);
          pending.push(kind.value);
          break;
        case ExprKindTag.Ident: {
          const binding = bound.binding(value);
          if (binding.kind !== BindingTag.Symbol || !followed.insert(binding.value)) break;
          const passed = findValuesPassedFor(hir, bound, decisions, value, name => placesThatWrite(this, name));
          if (passed !== null) pending.add(passed.all());
          for (const declaration of bound.symbol(binding.value).decls) {
            if (declaration.kind !== DeclKind.Var) continue;
            const initializer = exprIdSome(patParentInitializer(bound.patParent[declaration.value], hir));
            if (initializer !== null) pending.push(initializer);
          }
          for (const store of bound.storesTo(binding.value)) {
            const parent = bound.parentOfExpr(this.outermostAssertionOf(store.target));
            if (parent.kind === ParentKind.Expr) pending.push(parent.value);
          }
          break;
        }
      }
    }
    return false;
  }

  collectWritesInExecutable(): void {
    if (this.input.dialect !== SourceDialect.Program) return;
    const found = WritesFound.default();
    this.lookAtStoresToGlobals(found);
    if (this.output.mentioned.all().some(id => holderOf(id) === BuiltinId.GlobalThis || takesNamesThatAFileSpells(holderOf(id)))) {
      for (const call of evaluatedCalls(this)) this.lookAtCallOfWriter(call, found);
      const end = this.evaluated[1];
      for (let expr = this.evaluated[0]; expr < end; expr++) {
        if (resolverState(this, expr).kind === ExprStateKind.NotEvaluated) continue;
        this.lookAtMemberWritten(expr, found);
        found.replacesPromise ||= this.writesPromiseThroughVariable(expr);
      }
    }
    this.output.replacesPromise = found.replacesPromise;
    const names = this.input.names;
    found.names.retain(([holder, name]) => {
      const builtinName = names.get(name);
      const member = builtinName !== null ? aotBuiltinTableMember(holder, builtinName) : null;
      return takesNamesThatAFileSpells(holder) && !(member !== null && member.kind === MemberLookupKind.Found);
    });
    this.output.namesAdded.become(found.names);
  }

  collectNamesAdded(): void {
    if (!this.input.runsTests) this.collectWritesInExecutable();
    const names = this.output.namesAdded;
    const seen = pinned(HashSet.default2<[BuiltinId, SemaAtom], typeof OfBuiltinIdAndU32>(OfBuiltinIdAndU32));
    names.retain(given => seen.insert(given));
    sharedSortByKey(names.all(), name => name[0], builtinIdCmp);
  }
}

export function findWhatOpensWhereHandedOn(objects: Lasting<BuiltinId[]>): [Pinned<Vec<BuiltinId>>, Pinned<Vec<BuiltinId>>, boolean] {
  const found = WritesFound.default();
  for (const object of objects) found.noteObjectOutOfSight(holderOf(object));
  return [found.members, found.opened, found.storesLoaderFunctions];
}
