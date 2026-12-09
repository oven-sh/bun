"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, kept } from "../../../rust/bytes.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { beginOnce, endOnce, makeOnce } from "../../../rust/threads.ts";
import { Vec, filled, madeTimes, only, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, bitOf, catchUp, subarray } from "dough";
import {
  BUILTIN_FLAGS_EVALUATES_TEXT,
  BUILTIN_FLAGS_IS_COMPILER_HELPER,
  BUILTIN_FLAGS_LOADS_MODULE_BY_NAME,
  BUILTIN_FLAGS_RUNS_UNSEEN_CODE,
  type BuiltinFlags,
  BuiltinKind,
  MODULE_FLAGS_HAS_SOURCE,
  Origin,
  type Platforms,
  PrototypeKind,
  RuntimeFunctionRole,
} from "./table/entries.ts";
import { resultUnwrapOrOom } from "../../bun-core/global.ts";
import {
  BUILTIN_ID_ALL,
  BUILTIN_ID_COUNT,
  BUILTIN_NAME_COUNT,
  type BuiltinClass,
  BuiltinId,
  type BuiltinName,
  RUNTIME_MODULE_COUNT,
  type RuntimeFunction,
  type RuntimeModule,
  builtinIdCmp,
  builtinNameCmp,
  runtimeFunctionCmp,
  runtimeModuleFromWire,
} from "../../codegen/aot-builtin-ids.ts";
import {
  ACCESSOR_FUNCTIONS,
  ANY_HOST_OBJECT_LEADS_TO_STARTUP_LOADS,
  ENTRIES_HANDING_OUT_WHAT_LIES_UNDER_KEYS,
  ENTRIES_LEADING_TO_STARTUP_LOADS,
  ENTRIES_READING_UNDER_KEYS_THEY_ARE_HANDED,
  ENTRIES_THAT_MAKE_PROMISES,
  ENTRIES_THAT_MAY_HAND_OUT_ANY_HOST_OBJECT,
  FUNCTIONS_FOR_ANY_HOST_OBJECT,
  FUNCTIONS_FOUND_ON_ANY_OPERAND,
  FUNCTIONS_OF_OPEN_REALM,
  MODULE_LOADER_FUNCTIONS,
  PROTOTYPES_THAT_COME_WITH_FIRST_PROMISE,
  STARTUP_FUNCTIONS,
  STARTUP_LOADS,
  STARTUP_MODULES,
  canonicalId,
  classData,
  existsOn,
  isSymbolName,
  lookupEntry,
  members,
  moduleData,
  nameOfSymbol,
  runtimeFunctions,
} from "../../codegen/aot-builtin-table.ts";
import { WellKnownSymbol } from "../../codegen/aot-schema-builtins.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { sharedSortUnstable_RuntimeModuleAndStr } from "../../sema/util.ts";

const HAND_OUT_PROTOTYPES: [BuiltinId, BuiltinId] = [BuiltinId.ObjectGetPrototypeOf, BuiltinId.ObjectPrototype__proto__];
const OF_MENTIONS_TABLE: Lasting<BuiltinId[]> = [HAND_OUT_PROTOTYPES[0], HAND_OUT_PROTOTYPES[1]];

export class RuntimeUses implements Value {
  constructor(
    public modules: Lasting<RuntimeModule[]>,
    public modulesReadWhole: Lasting<RuntimeModule[]>,
    public exportsRead: Lasting<[RuntimeModule, string][]>,
    public functions: Lasting<RuntimeFunction[]>,
    public letsInWhatNobodyNames: boolean,
    readonly asks: Inline<Pinned<AsksOfText>>,
  ) {}

  moved(): RuntimeUses {
    return new RuntimeUses(
      this.modules,
      this.modulesReadWhole,
      this.exportsRead,
      this.functions,
      this.letsInWhatNobodyNames,
      this.asks.moved(),
    );
  }

  become(this: Pinned<RuntimeUses>, other: RuntimeUses): void {
    this.modules = other.modules;
    this.modulesReadWhole = other.modulesReadWhole;
    this.exportsRead = other.exportsRead;
    this.functions = other.functions;
    this.letsInWhatNobodyNames = other.letsInWhatNobodyNames;
    this.asks.become(other.asks);
  }

  clone(this: Pinned<RuntimeUses>): RuntimeUses {
    return new RuntimeUses(
      this.modules.slice(),
      this.modulesReadWhole.slice(),
      this.exportsRead.slice(),
      this.functions.slice(),
      this.letsInWhatNobodyNames,
      this.asks.clone(),
    );
  }

  static default(): Pinned<RuntimeUses> {
    "use inline";
    return new RuntimeUses(
      /* modules */ [],
      /* modulesReadWhole */ [],
      /* exportsRead */ [],
      /* functions */ [],
      /* letsInWhatNobodyNames */ false,
      AsksOfText.default().moved(),
    );
  }

  static ofMentions(mentions: Pinned<Mentions>, platform: Platforms): Pinned<RuntimeUses> {
    const ofMentions2 = Collector.ofMentions(mentions, platform);
    return ofMentions2 !== null ? ofMentions2.finish() : RuntimeUses.default();
  }

  static ofAsks(asks: Pinned<AsksOfText>, platform: Platforms): Pinned<RuntimeUses> {
    const membersRead = pinned(asks.namesReadOffEscapedObjects());
    const asksOperands = asks.asksOperands() || membersRead.length !== 0;
    membersRead.add(asks.membersRead.all());
    sortPart(membersRead.room, 0, membersRead.length, (x, y) => builtinNameCmp(x, y));
    membersRead.dedup((x, y) => x === y);
    const mentions = pinned(
      new Mentions(
        /* mentioned */ [],
        /* calledWithOtherTexts */ [],
        /* calledWithoutOtherCode */ [],
        /* exposed */ [],
        /* linkedFunctions */ [],
        membersRead.all(),
        /* escapedObjects */ [],
        asks.readsByUnknownKey,
        /* mayCallEvaluator */ false,
        /* globalObjectMayBeLookedThrough */ false,
        /* aliasesGlobalObject */ false,
        asks.syntax,
        /* mayHandValuesToNatives */ false,
        /* roadsToNamespaces */ runtimeUses_1InternalBitFlagsDefault(),
        /* namespaceNamesRead */ [],
        /* called */ [],
        /* isOfProgram */ false,
        /* holdsLanguage */ false,
      ),
    );
    const collector = Collector.ofMentions(mentions, platform) ?? Collector.new(platform);
    if (asksOperands) collector.addFunctions(FUNCTIONS_FOUND_ON_ANY_OPERAND);
    if ((3 | asks.roadsToNamespaces) === asks.roadsToNamespaces) collector.addMembersOfNamedNamespaces(asks.namespaceNamesRead.all());
    return collector.finish();
  }

  static ofNativeModulesHandedOut(modules: Lasting<RuntimeModule[]>, platform: Platforms): Pinned<RuntimeUses> {
    const exposed = pinned(new Vec<BuiltinId>());
    for (const module of modules) {
      const data = moduleData(module);
      if ((data.flags & MODULE_FLAGS_HAS_SOURCE) === MODULE_FLAGS_HAS_SOURCE) continue;
      exposed.push(data.namespace);
    }
    if (exposed.length === 0) return RuntimeUses.default();
    sortPart(exposed.room, 0, exposed.length, (x, y) => builtinIdCmp(x, y));
    exposed.dedup((x, y) => x === y);
    const mentions = pinned(
      new Mentions(
        /* mentioned */ exposed.all(),
        /* calledWithOtherTexts */ [],
        /* calledWithoutOtherCode */ [],
        exposed.all(),
        /* linkedFunctions */ [],
        /* membersRead */ [],
        /* escapedObjects */ [],
        /* readsByUnknownKey */ false,
        /* mayCallEvaluator */ false,
        /* globalObjectMayBeLookedThrough */ false,
        /* aliasesGlobalObject */ false,
        /* syntax */ runtimeUsesInternalBitFlagsDefault(),
        /* mayHandValuesToNatives */ false,
        /* roadsToNamespaces */ runtimeUses_1InternalBitFlagsDefault(),
        /* namespaceNamesRead */ [],
        /* called */ [],
        /* isOfProgram */ false,
        /* holdsLanguage */ false,
      ),
    );
    return RuntimeUses.ofMentions(mentions, platform);
  }

  isEmpty(this: Pinned<RuntimeUses>): boolean {
    "use inline";
    return this.modules.length === 0 && this.modulesReadWhole.length === 0 && this.exportsRead.length === 0 && this.functions.length === 0;
  }

  hasModuleOfHost(this: Pinned<RuntimeUses>): boolean {
    "use inline";
    const hasSource = (module: RuntimeModule): boolean => (moduleData(module).flags & MODULE_FLAGS_HAS_SOURCE) === MODULE_FLAGS_HAS_SOURCE;
    return this.modules.some(x => hasSource(x));
  }

  static ofUnseenCode(platform: Platforms): Pinned<RuntimeUses> {
    const collector = Collector.new(platform);
    collector.addWhatUnseenCodeFinds();
    return collector.finish();
  }
}

export type RoadsToNamespaces = u8;

type Marks = u8;

export type SyntaxWithHelpers = u8;

export class AsksOfText implements Value {
  constructor(
    readonly membersRead: Inline<Pinned<Vec<BuiltinName>>>,
    readonly membersNamed: Inline<Pinned<Vec<BuiltinId>>>,
    readonly escapedObjects: Inline<Pinned<Vec<BuiltinId>>>,
    public readsByUnknownKey: boolean,
    public syntax: SyntaxWithHelpers,
    public mayHandValuesToNatives: boolean,
    public roadsToNamespaces: RoadsToNamespaces,
    readonly namespaceNamesRead: Inline<Pinned<Vec<BuiltinName>>>,
  ) {}

  moved(): AsksOfText {
    return new AsksOfText(
      this.membersRead.moved(),
      this.membersNamed.moved(),
      this.escapedObjects.moved(),
      this.readsByUnknownKey,
      this.syntax,
      this.mayHandValuesToNatives,
      this.roadsToNamespaces,
      this.namespaceNamesRead.moved(),
    );
  }

  become(this: Pinned<AsksOfText>, other: AsksOfText): void {
    this.membersRead.become(other.membersRead);
    this.membersNamed.become(other.membersNamed);
    this.escapedObjects.become(other.escapedObjects);
    this.readsByUnknownKey = other.readsByUnknownKey;
    this.syntax = other.syntax;
    this.mayHandValuesToNatives = other.mayHandValuesToNatives;
    this.roadsToNamespaces = other.roadsToNamespaces;
    this.namespaceNamesRead.become(other.namespaceNamesRead);
  }

  clone(this: Pinned<AsksOfText>): AsksOfText {
    return new AsksOfText(
      this.membersRead.clone(),
      this.membersNamed.clone(),
      this.escapedObjects.clone(),
      this.readsByUnknownKey,
      this.syntax,
      this.mayHandValuesToNatives,
      this.roadsToNamespaces,
      this.namespaceNamesRead.clone(),
    );
  }

  static default(): Pinned<AsksOfText> {
    "use inline";
    return new AsksOfText(
      /* membersRead */ new Vec<u32>(),
      /* membersNamed */ new Vec<BuiltinId>(),
      /* escapedObjects */ new Vec<BuiltinId>(),
      /* readsByUnknownKey */ false,
      /* syntax */ runtimeUsesInternalBitFlagsDefault(),
      /* mayHandValuesToNatives */ false,
      /* roadsToNamespaces */ runtimeUses_1InternalBitFlagsDefault(),
      /* namespaceNamesRead */ new Vec<u32>(),
    );
  }

  asksOperands(this: Pinned<AsksOfText>): boolean {
    "use inline";
    return this.mayHandValuesToNatives || this.readsByUnknownKey || this.membersRead.length !== 0 || this.syntax !== 0;
  }

  add(this: Pinned<AsksOfText>, other: Pinned<AsksOfText>): void {
    this.membersRead.add(other.membersRead.all());
    this.membersNamed.add(other.membersNamed.all());
    this.escapedObjects.add(other.escapedObjects.all());
    this.readsByUnknownKey ||= other.readsByUnknownKey;
    this.syntax |= other.syntax;
    this.mayHandValuesToNatives ||= other.mayHandValuesToNatives;
    this.roadsToNamespaces |= other.roadsToNamespaces;
    this.namespaceNamesRead.add(other.namespaceNamesRead.all());
  }

  namesReadOffEscapedObjects(this: Pinned<AsksOfText>): Vec<BuiltinName> {
    const escaped = pinned(this.escapedObjects.clone());
    sortPart(escaped.room, 0, escaped.length, (x, y) => builtinIdCmp(x, y));
    escaped.dedup((x, y) => x === y);
    const isEscaped = (object: BuiltinId): boolean => {
      const key = canonicalId(object);
      return !(searchBy(escaped.all(), x => builtinIdCmp(x, key)) instanceof ThrownUsize);
    };
    const all = this.membersNamed.all();
    const vec = pinned(new Vec<u32>());
    for (const item of all) {
      const iterator = holdersOf(item);
      let found: boolean = false;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (isEscaped(next)) {
          found = true;
          break;
        }
      }
      if (!found) continue;
      vec.push(lookupEntry(item).name);
    }
    return vec.moved();
  }
}

export function runtimeUsesInternalBitFlagsDefault(): u8 {
  return 0;
}

export function runtimeUses_1InternalBitFlagsDefault(): u8 {
  return 0;
}

function holdersOf(member: BuiltinId): Pinned<Successors<BuiltinId>> {
  "use inline";
  return new Successors<BuiltinId>(lookupEntry(member).holder, given => lookupEntry(given).holder);
}

export function holdsNameOfMemberWithCode(object: BuiltinId): boolean {
  makeOnce(HOLDS_NAME_OF_MEMBER_WITH_CODE_HOLDERS, 0, () => {
    const holders = pinned(vecOf(filled(BUILTIN_ID_COUNT, false)));
    for (const member of BUILTIN_ID_ALL) {
      if (isNameOfLanguageMemberWithCode(lookupEntry(member).name)) {
        const iterator = holdersOf(member);
        for (let iteratorObject = iterator.iteratorNext(); iteratorObject !== null; iteratorObject = iterator.iteratorNext()) {
          holders.room[canonicalId(iteratorObject)] = true;
        }
      }
    }
    return holders.all();
  });
  catchUp();
  const holders = HOLDS_NAME_OF_MEMBER_WITH_CODE_HOLDERS[0]!;
  return holders[canonicalId(object)];
}

const HOLDS_NAME_OF_MEMBER_WITH_CODE_HOLDERS: Lasting<(Lasting<boolean[]> | null)[]> = only<Lasting<boolean[]> | null>(null);

class Collected implements Value {
  constructor(
    readonly modules: Inline<Pinned<DynamicBitSet>>,
    readonly modulesReadWhole: Inline<Pinned<DynamicBitSet>>,
    readonly exportsRead: Inline<Pinned<Vec<[RuntimeModule, string]>>>,
    readonly functions: Inline<Pinned<DynamicBitSet>>,
  ) {}

  moved(): Collected {
    return new Collected(this.modules.moved(), this.modulesReadWhole.moved(), this.exportsRead.moved(), this.functions.moved());
  }

  static new(): Pinned<Collected> {
    return new Collected(
      /* modules */ createIdSet(RUNTIME_MODULE_COUNT).moved(),
      /* modulesReadWhole */ createIdSet(RUNTIME_MODULE_COUNT).moved(),
      /* exportsRead */ new Vec<[RuntimeModule, string]>(),
      createIdSet(runtimeFunctions().length).moved(),
    );
  }

  finish(this: Pinned<Collected>, platform: Platforms): Pinned<RuntimeUses> {
    const isReadWhole = (module: RuntimeModule): boolean => this.modulesReadWhole.isSet(module);
    this.exportsRead.retain(([module]) => {
      return !isReadWhole(module);
    });
    sharedSortUnstable_RuntimeModuleAndStr(this.exportsRead.all());
    this.exportsRead.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
    const rows = runtimeFunctions();
    const setRows = pinned(this.functions.iterator());
    const next = (): usize | null => setRows.next();
    const modules = listModules(this.modules);
    const modulesReadWhole = listModules(this.modulesReadWhole);
    const list = pinned(this.exportsRead.clone());
    const all: Pinned<Vec<RuntimeFunction>> = new Vec<u32>();
    for (let item = next(); item !== null; item = next()) {
      const row = rows[item];
      if ((row.platforms & platform) !== platform) continue;
      all.push(row.function_);
    }
    return new RuntimeUses(
      modules,
      modulesReadWhole,
      /* exportsRead */ list.all(),
      /* functions */ all.all(),
      /* letsInWhatNobodyNames */ false,
      AsksOfText.default().moved(),
    );
  }
}

class Collector implements Value {
  constructor(
    readonly platform: Platforms,
    readonly visited: Inline<Pinned<DynamicBitSet>>,
    readonly workStack: Inline<Pinned<Vec<BuiltinId>>>,
    readonly collected: Inline<Pinned<Collected>>,
    public hasUnknownModuleLoader: boolean,
    public marksMet: Marks,
    public letsInWhatNobodyNames: boolean,
    public findsLanguageByNames: boolean,
    public holdsFunctionsForAnyHostObject: boolean,
    readonly asks: Inline<Pinned<AsksOfText>>,
  ) {}

  static new(platform: Platforms): Pinned<Collector> {
    return new Collector(
      platform,
      /* visited */ createIdSet(BUILTIN_ID_COUNT).moved(),
      /* workStack */ new Vec<BuiltinId>(),
      Collected.new().moved(),
      /* hasUnknownModuleLoader */ false,
      /* marksMet */ 0,
      /* letsInWhatNobodyNames */ false,
      /* findsLanguageByNames */ false,
      /* holdsFunctionsForAnyHostObject */ false,
      AsksOfText.default().moved(),
    );
  }

  addModule(this: Pinned<Collector>, module: RuntimeModule): void {
    this.collected.modules.set(module);
  }

  addLoad(this: Pinned<Collector>, module: RuntimeModule, exportsRead: Lasting<string[]> | null): void {
    this.addModule(module);
    const collected = this.collected;
    if (exportsRead !== null) {
      for (const item of exportsRead) collected.exportsRead.push([module, item]);
      return;
    }
    collected.modulesReadWhole.set(module);
  }

  addFunctions(this: Pinned<Collector>, functions: Lasting<RuntimeFunction[]>): void {
    const rows = runtimeFunctions();
    for (const function_ of functions) {
      const row = searchBy(rows, x => runtimeFunctionCmp(x.function_, function_));
      if (!(row instanceof ThrownUsize)) this.collected.functions.set(row);
    }
  }

  addLanguage(this: Pinned<Collector>): void {
    "use inline";
    for (const id of languageEntriesWithCode()) this.addEntry(id);
  }

  addLanguageMembersNamed(this: Pinned<Collector>, name: BuiltinName): void {
    if (namesOfWhatPromisesCanDo()[name]) this.workStack.add(holdersThatComeWithFirstPromise());
    if (name === lookupEntry(BuiltinId.StringPrototypeMatchAll).name) this.addWhatIsWrittenInPlaceOf(BuiltinId.StringPrototypeMatchAll);
    const members = languageMembersWithCode();
    const first = partitionPoint(members, 0, members.length, member => builtinNameCmp(member[0], name) < 0);
    for (let i = first; i < members.length; i++) {
      const member = members[i];
      if (member[0] !== name) break;
      const id = member[1];
      this.addEntry(id);
      const class2 = lookupEntry(id).class_;
      const all: Lasting<BuiltinClass[]> = class2 !== null ? [class2] : [];
      for (const part of all) {
        const data = classData(part);
        const builtinIds: Lasting<(BuiltinId | null)[]> = [data.constructor_, data.prototype];
        for (const object of builtinIds) {
          if (object === null) continue;
          this.addFunctions(lookupEntry(object).calls());
        }
      }
    }
  }

  addMembersOfNamespaces(this: Pinned<Collector>): void {
    const isMemberOfNamespace = (id: BuiltinId): boolean => {
      const holder2 = lookupEntry(id).holder;
      const holder = holder2 !== null ? canonicalId(holder2) : null;
      return holder !== null && isOfLanguage(holder) && lookupEntry(holder).kind === BuiltinKind.Namespace;
    };
    for (const id of languageEntriesWithCode()) {
      if (!isMemberOfNamespace(id)) continue;
      this.addEntryCalledWithoutOtherCode(id);
    }
  }

  addMembersOfNamedNamespaces(this: Pinned<Collector>, names: Lasting<BuiltinName[]>): void {
    const isMemberOfNamespace = (id: BuiltinId): boolean => {
      const holder2 = lookupEntry(id).holder;
      const holder = holder2 !== null ? canonicalId(holder2) : null;
      return holder !== null && isOfLanguage(holder) && lookupEntry(holder).kind === BuiltinKind.Namespace;
    };
    for (const id of languageEntriesWithCode()) {
      if (!isMemberOfNamespace(id)) continue;
      if (names.includes(lookupEntry(id).name)) {
        this.addEntryCalledWithoutOtherCode(id);
        if (readsMemberUnderKeyItIsHanded(id)) this.addLanguage();
      }
    }
  }

  addWhatIsWrittenInPlaceOf(this: Pinned<Collector>, id: BuiltinId): void {
    const id2 = canonicalId(id);
    let found: [BuiltinId, Lasting<BuiltinId[]>] | null = null;
    for (const item of WRITTEN_IN_PLACE_OF) {
      const replaced = item[0];
      if (replaced === id2) {
        found = item;
        break;
      }
    }
    if (found !== null) {
      const helpers = found[1];
      for (const helper of helpers) this.addEntry(helper);
    }
  }

  addHelpersOf(this: Pinned<Collector>, syntax: SyntaxWithHelpers): void {
    for (const item of HELPERS_OF_SYNTAX) {
      const other = item[0];
      if ((syntax & other) !== other) continue;
      const helpers = item[1];
      for (const helper of helpers) this.addEntry(helper);
    }
    if ((syntax & SYNTAX_WITH_HELPERS_ITERATION) !== 0) {
      for (const method of METHODS_OF_GENERATORS) this.addLanguageMembersNamed(lookupEntry(method).name);
    }
    if ((syntax & SYNTAX_WITH_HELPERS_DISPOSAL) !== 0) this.addLanguageMembersNamed(nameOfSymbol(WellKnownSymbol.Dispose));
    if ((syntax & SYNTAX_WITH_HELPERS_ASYNC_DISPOSAL) !== 0) this.addLanguageMembersNamed(nameOfSymbol(WellKnownSymbol.AsyncDispose));
  }

  addWhatUnseenCodeFinds(this: Pinned<Collector>): void {
    for (const load of STARTUP_LOADS) this.addLoad(load.module, load.exportsRead);
    for (const module of STARTUP_MODULES) this.addModule(module);
    this.addFunctions(STARTUP_FUNCTIONS);
    this.addEntry(BuiltinId.UndeclaredNativeCode);
    this.addLanguage();
    this.addFunctions(ACCESSOR_FUNCTIONS);
    this.addFunctions(MODULE_LOADER_FUNCTIONS);
    this.addFunctions(FUNCTIONS_FOR_ANY_HOST_OBJECT);
    this.addFunctions(FUNCTIONS_OF_OPEN_REALM);
    for (const data of runtimeFunctions()) {
      if (!isCalledWithoutAName(data.role)) continue;
      this.addFunctions([data.function_]);
    }
  }

  visit(this: Pinned<Collector>, id: BuiltinId): boolean {
    const isFirstVisit = !this.visited.isSet(id);
    this.visited.set(id);
    return isFirstVisit;
  }

  addEntry(this: Pinned<Collector>, id: BuiltinId): void {
    this.addEntryCalledWithOtherTexts(id);
    const id2 = canonicalId(id);
    if (!existsOn(id2, this.platform)) return;
    for (const listed of lookupEntry(id2).callsForTexts()) this.addFunctions(listed.calls);
  }

  addEntryCalledWithOtherTexts(this: Pinned<Collector>, id: BuiltinId): void {
    const id2 = canonicalId(id);
    if (!existsOn(id2, this.platform)) return;
    const entry = lookupEntry(id2);
    const marks = marksOf(id2);
    if (marks !== 0) {
      this.marksMet |= marks;
      if ((marks & MARKS_MAKES_PROMISE) === MARKS_MAKES_PROMISE) this.workStack.add(holdersThatComeWithFirstPromise());
      const mayHandOutAny = (marks & MARKS_MAY_HAND_OUT_ANY_HOST_OBJECT) !== 0;
      if (mayHandOutAny && !this.holdsFunctionsForAnyHostObject) {
        this.holdsFunctionsForAnyHostObject = true;
        this.addFunctions(FUNCTIONS_FOR_ANY_HOST_OBJECT);
      }
    }
    this.addFunctions(entry.callsWhereCallRunsOtherCode());
    this.addEntryCalledWithoutOtherCode(id2);
  }

  addEntryCalledWithoutOtherCode(this: Pinned<Collector>, id: BuiltinId): void {
    const id2 = canonicalId(id);
    if (!existsOn(id2, this.platform)) return;
    const entry = lookupEntry(id2);
    this.hasUnknownModuleLoader ||= (entry.flags & UNKNOWN_MODULE_LOADERS) !== 0;
    for (const load of entry.loads()) this.addLoad(load.module, load.exportsRead);
    this.addFunctions(entry.calls());
    this.addFunctions(entry.implementedBy());
    this.addFunctions(entry.guessedFunctions());
  }

  exposeClassOf(this: Pinned<Collector>, id: BuiltinId): void {
    const class_ = lookupEntry(id).class_;
    if (class_ !== null) {
      const data = classData(class_);
      const constructor = data.constructor_;
      if (constructor !== null) this.workStack.push(constructor);
      const prototype = data.prototype;
      if (prototype !== null) this.workStack.push(prototype);
    }
  }

  addReachableEntries(this: Pinned<Collector>): void {
    while (this.workStack.length > 0) {
      const id = this.workStack.pop();
      const id2 = canonicalId(id);
      if (!this.visit(id2)) continue;
      const reached = reachedFrom(id2, this.platform, this.findsLanguageByNames);
      const collected = this.collected;
      for (const module of reached.modules) collected.modules.set(module);
      for (const module of reached.modulesReadWhole) collected.modulesReadWhole.set(module);
      collected.exportsRead.add(reached.exportsRead);
      for (const row of reached.functions) collected.functions.set(row);
      this.hasUnknownModuleLoader ||= reached.hasUnknownModuleLoader;
      this.marksMet |= reached.marksMet;
    }
  }

  walkReachableEntries(this: Pinned<Collector>): void {
    while (this.workStack.length > 0) {
      const id = this.workStack.pop();
      const id2 = canonicalId(id);
      if (!this.visit(id2)) continue;
      this.addEntry(id2);
      const entry = lookupEntry(id2);
      if (!(this.findsLanguageByNames && hasMembersFoundByNameAlone(id2))) this.workStack.add(members(id2));
      const prototype = entry.prototype;
      switch (prototype.kind) {
        case PrototypeKind.Builtin: {
          const parent = prototype.value;
          if (this.findsLanguageByNames && isOfLanguage(parent)) break;
          const prototypeParent = prototype.value;
          this.workStack.push(prototypeParent);
          break;
        }
        case PrototypeKind.Unknown:
        case PrototypeKind.Null:
          break;
      }
      this.exposeClassOf(id2);
    }
  }

  finish(this: Pinned<Collector>): Pinned<RuntimeUses> {
    "use inline";
    const base = this.collected.finish(this.platform);
    return new RuntimeUses(
      base.modules,
      base.modulesReadWhole,
      base.exportsRead,
      base.functions,
      this.letsInWhatNobodyNames,
      this.asks.moved(),
    );
  }

  static ofMentions(mentions: Pinned<Mentions>, platform: Platforms): Pinned<Collector> | null {
    const mentioned = mentions.mentioned;
    const calledWithOtherTexts = mentions.calledWithOtherTexts;
    const calledWithoutOtherCode = mentions.calledWithoutOtherCode;
    const exposed = mentions.exposed;
    const linkedFunctions = mentions.linkedFunctions;
    const membersRead = mentions.membersRead;
    const escapedObjects = mentions.escapedObjects;
    const { readsByUnknownKey, mayCallEvaluator, globalObjectMayBeLookedThrough, aliasesGlobalObject, syntax, mayHandValuesToNatives } =
      mentions;
    let roadsToNamespaces: RoadsToNamespaces = mentions.roadsToNamespaces;
    const namespaceNamesRead = mentions.namespaceNamesRead;
    const called = mentions.called;
    const { isOfProgram, holdsLanguage } = mentions;
    const isHeld = (id: BuiltinId): boolean => holdsLanguage && isOfLanguage(canonicalId(id));
    const namesNothing =
      mentioned.every(x => isHeld(x)) &&
      exposed.length === 0 &&
      linkedFunctions.length === 0 &&
      membersRead.length === 0 &&
      syntax === 0 &&
      !readsByUnknownKey &&
      !mayCallEvaluator &&
      !globalObjectMayBeLookedThrough &&
      !aliasesGlobalObject &&
      !mayHandValuesToNatives &&
      roadsToNamespaces === 0 &&
      namespaceNamesRead.length === 0;
    if (namesNothing) return null;
    const collector = Collector.new(platform);
    collector.findsLanguageByNames = true;
    collector.holdsFunctionsForAnyHostObject = holdsLanguage;
    for (const id of mentioned) {
      if (isHeld(id)) continue;
      if (!(searchBy(calledWithoutOtherCode, x => builtinIdCmp(x, id)) instanceof ThrownUsize)) {
        collector.addEntryCalledWithoutOtherCode(id);
      } else {
        if (!(searchBy(calledWithOtherTexts, x => builtinIdCmp(x, id)) instanceof ThrownUsize)) collector.addEntryCalledWithOtherTexts(id);
        else collector.addEntry(id);
        collector.exposeClassOf(id);
      }
      collector.addWhatIsWrittenInPlaceOf(id);
    }
    if (!isOfProgram) {
      for (const name of membersRead) collector.addLanguageMembersNamed(name);
      collector.addHelpersOf(syntax);
    }
    collector.addFunctions(linkedFunctions);
    collector.workStack.add(exposed);
    collector.addReachableEntries();
    let left = called;
    const holderOfRegistry = lookupEntry(BuiltinId.SymbolFor).holder;
    let left2 = exposed;
    const holdsWhatHandsOut = (id: BuiltinId): boolean => {
      const id2 = canonicalId(id);
      const all = members(id2);
      return (
        lookupEntry(id2).kind === BuiltinKind.Namespace &&
        all.some(x => (marksOf(canonicalId(x)) & MARKS_HANDS_OUT_MEMBER_BY_KEY) === MARKS_HANDS_OUT_MEMBER_BY_KEY)
      );
    };
    let holds: boolean =
      mayCallEvaluator ||
      globalObjectMayBeLookedThrough ||
      readsByUnknownKey ||
      mentioned.some(x => holdsWhatHandsOut(x)) ||
      membersRead.some(x => findsWhatLetsInWhatNobodyNames(x));
    if (!holds) {
      let found: boolean = false;
      for (;;) {
        const left = left2;
        if (left.length === 0) break;
        left2 = subarray(left, 1);
        if (holderOfRegistry === canonicalId(left[0])) {
          found = true;
          break;
        }
      }
      holds = found;
    }
    let letsInWhatNobodyNames = holds;
    if (!letsInWhatNobodyNames) {
      let found: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const id = canonicalId(left2[0]);
        if ((lookupEntry(id).flags & EVALUATORS) !== 0 || id === BuiltinId.SymbolFor) {
          found = true;
          break;
        }
      }
      letsInWhatNobodyNames = found;
    }
    const findsCodeWithoutNames = (collector.marksMet & (MARKS_LEADS_TO_PRINTER | MARKS_HANDS_OUT_MEMBER_BY_KEY)) !== 0;
    collector.letsInWhatNobodyNames = isOfProgram && (letsInWhatNobodyNames || findsCodeWithoutNames);
    const readsByUnknownKey2 = readsByUnknownKey || (collector.marksMet & MARKS_READS_MEMBER_BY_KEY) !== 0;
    if (collector.letsInWhatNobodyNames) return collector;
    if (isOfProgram) {
      const hasCode = (id: BuiltinId): boolean => isNameOfLanguageMemberWithCode(lookupEntry(id).name);
      if (
        mentioned.some(x => {
          const canonicalId2 = canonicalId(x);
          return canonicalId2 === HAND_OUT_PROTOTYPES[0] || canonicalId2 === HAND_OUT_PROTOTYPES[1];
        })
      ) {
        roadsToNamespaces |= ROADS_TO_NAMESPACES_CLIMBS_PROTOTYPES;
      }
      const x = readsByUnknownKey2 ? pinned(new Vec<u32>()) : pinned(vecOf(membersRead.slice()));
      const all = pinned(new Vec<BuiltinId>());
      for (const item of mentioned) {
        const canonicalId2 = canonicalId(item);
        if (!hasCode(canonicalId2)) continue;
        all.push(canonicalId2);
      }
      collector.asks.become(
        new AsksOfText(
          /* membersRead */ x.moved(),
          /* membersNamed */ all.moved(),
          vecOf(escapedObjects.slice()),
          readsByUnknownKey2,
          syntax,
          mayHandValuesToNatives ||
            exposed.length !== 0 ||
            collector.collected.functions.count() > 0 ||
            collector.collected.modules.count() > 0,
          roadsToNamespaces,
          vecOf(namespaceNamesRead.slice()),
        ),
      );
    } else if (readsByUnknownKey2) {
      collector.addLanguage();
    }
    if (aliasesGlobalObject) collector.addMembersOfNamespaces();
    return collector;
  }
}

class Reached implements Value {
  constructor(
    public modules: Lasting<RuntimeModule[]>,
    readonly modulesReadWhole: Lasting<RuntimeModule[]>,
    readonly exportsRead: Lasting<[RuntimeModule, string][]>,
    readonly functions: Lasting<u32[]>,
    readonly hasUnknownModuleLoader: boolean,
    readonly marksMet: Marks,
  ) {}
}

function reachedFrom(id: BuiltinId, platform: Platforms, findsLanguageByNames: boolean): Pinned<Reached> {
  const way = platform * 2 + bitOf(findsLanguageByNames);
  if (REACHED[way] === null) {
    const turn = beginOnce(addressOfElement(REACHED, way));
    try {
      if (REACHED[way] === null) {
        REACHED[way] = null;
        const all = pinned(new Vec<Pinned<Reached> | null>());
        all.reserve(BUILTIN_ID_COUNT);
        for (let i = 0; i < BUILTIN_ID_COUNT; i++) all.push(null);
        REACHED[way] = all.all();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  const byEntry = REACHED[way]!;
  if (byEntry[id] === null) {
    const turn = beginOnce(addressOfElement(byEntry, id));
    try {
      if (byEntry[id] === null) {
        byEntry[id] = null;
        const collector = Collector.new(platform);
        collector.findsLanguageByNames = findsLanguageByNames;
        collector.workStack.push(id);
        collector.walkReachableEntries();
        const modules = pinned(collector.collected.modules.moved());
        const modulesReadWhole = pinned(collector.collected.modulesReadWhole.moved());
        const exportsRead = pinned(collector.collected.exportsRead.moved());
        const functions = pinned(collector.collected.functions.moved());
        sharedSortUnstable_RuntimeModuleAndStr(exportsRead.all());
        exportsRead.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
        const to = runtimeFunctions().length;
        const runtimeModules = listModules(modules);
        const modulesReadWholeListModules = listModules(modulesReadWhole);
        const all = pinned(new Vec<u32>());
        for (let item = 0; item < to; item++) {
          if (!functions.isSet(item)) continue;
          all.push(item);
        }
        byEntry[id] = new Reached(
          runtimeModules,
          modulesReadWholeListModules,
          exportsRead.all(),
          /* functions */ all.all(),
          collector.hasUnknownModuleLoader,
          collector.marksMet,
        );
      }
    } finally {
      endOnce(turn);
    }
  }
  return byEntry[id]!;
}

const REACHED: Lasting<(Lasting<(Pinned<Reached> | null)[]> | null)[]> = madeTimes<Lasting<(Pinned<Reached> | null)[]> | null>(
  64,
  () => null,
);

const UNKNOWN_MODULE_LOADERS: BuiltinFlags = BUILTIN_FLAGS_LOADS_MODULE_BY_NAME | BUILTIN_FLAGS_RUNS_UNSEEN_CODE;
const EVALUATORS: BuiltinFlags = BUILTIN_FLAGS_EVALUATES_TEXT | BUILTIN_FLAGS_RUNS_UNSEEN_CODE;

const WRITTEN_IN_PLACE_OF: Lasting<[BuiltinId, Lasting<BuiltinId[]>][]> = [
  [
    BuiltinId.Array,
    [
      BuiltinId.CompilerHelpersCheckedArrayLength,
      BuiltinId.CompilerHelpersArrayOfUndefined,
      BuiltinId.CompilerHelpersArrayFromLength,
      BuiltinId.CompilerHelpersFilledArray,
      BuiltinId.CompilerHelpersMappedFilledArray,
    ],
  ],
  [
    BuiltinId.ArrayFrom,
    [BuiltinId.CompilerHelpersArrayOfUndefined, BuiltinId.CompilerHelpersArrayFromLength, BuiltinId.CompilerHelpersArrayFromList],
  ],
  [BuiltinId.NodeModuleCreateRequire, [BuiltinId.PrivateGlobalsCreateCommonJSModule]],
  [BuiltinId.StringPrototypeMatchAll, [BuiltinId.CompilerHelpersWayToStepMatches, BuiltinId.CompilerHelpersStepMatchesInWay]],
];

const DECORATOR_HELPERS: Lasting<BuiltinId[]> = [
  BuiltinId.CompilerHelpersApplyAccessorDecorators,
  BuiltinId.CompilerHelpersApplyClassDecorators,
  BuiltinId.CompilerHelpersApplyFieldDecorators,
  BuiltinId.CompilerHelpersApplyMethodDecorators,
  BuiltinId.CompilerHelpersApplyPrivateAccessorDecorators,
  BuiltinId.CompilerHelpersApplyPrivateFieldDecorators,
  BuiltinId.CompilerHelpersApplyPrivateMethodDecorators,
  BuiltinId.CompilerHelpersCreateDecoratorMetadata,
  BuiltinId.CompilerHelpersCreateElement,
  BuiltinId.CompilerHelpersCreatePrivateStorage,
  BuiltinId.CompilerHelpersDecorateClass,
  BuiltinId.CompilerHelpersDecorateMethod,
  BuiltinId.CompilerHelpersDecorateParameter,
  BuiltinId.CompilerHelpersDecorateProperty,
  BuiltinId.CompilerHelpersDefineMetadata,
  BuiltinId.CompilerHelpersKeepInitializerLists,
  BuiltinId.CompilerHelpersRunInitializers,
  BuiltinId.CompilerHelpersRunValueInitializers,
  BuiltinId.CompilerHelpersSetDecoratorMetadata,
];

const ITERATION_HELPERS: Lasting<BuiltinId[]> = [
  BuiltinId.CompilerHelpersOpenIterator,
  BuiltinId.CompilerHelpersOpenWrappedIterator,
  BuiltinId.CompilerHelpersStepIterator,
  BuiltinId.CompilerHelpersWayToStepIterator,
  BuiltinId.CompilerHelpersStepIteratorInWay,
  BuiltinId.CompilerHelpersCloseIterator,
  BuiltinId.CompilerHelpersCloseIteratorAfterThrow,
  BuiltinId.CompilerHelpersAppendGenerator,
  BuiltinId.CompilerHelpersAppendIterable,
  BuiltinId.CompilerHelpersTakeFromIterable,
  BuiltinId.CompilerHelpersNextOfStepsOverText,
];

const METHODS_OF_GENERATORS: Lasting<BuiltinId[]> = [
  BuiltinId.GeneratorPrototypeNext,
  BuiltinId.GeneratorPrototypeReturn,
  BuiltinId.GeneratorPrototypeThrow,
];

export const SYNTAX_WITH_HELPERS_DECORATOR: SyntaxWithHelpers = 1 << 0;
export const SYNTAX_WITH_HELPERS_DISPOSAL: SyntaxWithHelpers = 1 << 1;
export const SYNTAX_WITH_HELPERS_ASYNC_DISPOSAL: SyntaxWithHelpers = 1 << 6;
export const SYNTAX_WITH_HELPERS_ITERATION: SyntaxWithHelpers = 1 << 2;
export const SYNTAX_WITH_HELPERS_GENERATOR: SyntaxWithHelpers = 1 << 3;
export const SYNTAX_WITH_HELPERS_PROMISE: SyntaxWithHelpers = 1 << 4;
export const SYNTAX_WITH_HELPERS_IMPORT_CALL: SyntaxWithHelpers = 1 << 5;

const HELPERS_OF_SYNTAX: Lasting<[SyntaxWithHelpers, Lasting<BuiltinId[]>][]> = [
  [SYNTAX_WITH_HELPERS_DECORATOR, DECORATOR_HELPERS],
  [SYNTAX_WITH_HELPERS_DISPOSAL, [BuiltinId.CompilerHelpersGetDisposeMethod]],
  [SYNTAX_WITH_HELPERS_ASYNC_DISPOSAL, [BuiltinId.CompilerHelpersGetAsyncDisposeMethod]],
  [SYNTAX_WITH_HELPERS_ITERATION, ITERATION_HELPERS],
  [SYNTAX_WITH_HELPERS_GENERATOR, METHODS_OF_GENERATORS],
  [SYNTAX_WITH_HELPERS_PROMISE, [BuiltinId.Promise]],
  [SYNTAX_WITH_HELPERS_IMPORT_CALL, [BuiltinId.CompilerHelpersImportRejectedByLoader]],
];

export function isNameOfPrototypeProperty(name: BuiltinName): boolean {
  "use inline";
  return OF_MENTIONS_TABLE.some(x => lookupEntry(x).name === name);
}

function readsMemberUnderKeyItIsHanded(id: BuiltinId): boolean {
  return ENTRIES_READING_UNDER_KEYS_THEY_ARE_HANDED.includes(id);
}

function isCalledWithoutAName(role: RuntimeFunctionRole): boolean {
  "use inline";
  if (role === RuntimeFunctionRole.CompilerFunction || role === RuntimeFunctionRole.Model) return true;
  return false;
}

function isOfLanguage(id: BuiltinId): boolean {
  "use inline";
  const entry = lookupEntry(id);
  return entry.origin === Origin.Engine || (entry.flags & BUILTIN_FLAGS_IS_COMPILER_HELPER) !== 0;
}

function hasCodeOfLibrary(id: BuiltinId): boolean {
  const entry = lookupEntry(canonicalId(id));
  if (!(
    entry.loads().length === 0 &&
    entry.calls().length === 0 &&
    entry.callsForTexts().length === 0 &&
    entry.callsWhereCallRunsOtherCode().length === 0 &&
    entry.implementedBy().length === 0 &&
    entry.guessedFunctions().length === 0
  ))
    return true;
  const class2 = lookupEntry(id).class_;
  const all: Lasting<BuiltinClass[]> = class2 !== null ? [class2] : [];
  let found: boolean = false;
  outer: for (const part of all) {
    const data = classData(part);
    const builtinIds: Lasting<(BuiltinId | null)[]> = [data.constructor_, data.prototype];
    for (const builtinId of builtinIds) {
      if (builtinId === null) continue;
      if (lookupEntry(builtinId).calls().length !== 0) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

function languageEntriesWithCode(): Lasting<BuiltinId[]> {
  if (ENTRIES[0] === null) {
    const turn = beginOnce(addressOfElement(ENTRIES, 0));
    try {
      if (ENTRIES[0] === null) {
        ENTRIES[0] = null;
        const all = pinned(new Vec<BuiltinId>());
        for (const item of BUILTIN_ID_ALL) {
          if (!(isOfLanguage(item) && (hasCodeOfLibrary(item) || readsMemberUnderKeyItIsHanded(item) || item === BuiltinId.SymbolFor)))
            continue;
          all.push(item);
        }
        ENTRIES[0] = all.all();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  return ENTRIES[0]!;
}

const ENTRIES: Lasting<(Lasting<BuiltinId[]> | null)[]> = only<Lasting<BuiltinId[]> | null>(null);

function marksOf(id: BuiltinId): Marks {
  makeOnce(MARKS, 0, () => {
    const all = pinned(new Buf());
    all.reserve(7464);
    for (const item of BUILTIN_ID_ALL) {
      let marks: Marks = 0;
      if (readsMemberUnderKeyItIsHanded(item)) marks |= MARKS_READS_MEMBER_BY_KEY;
      else marks &= ~MARKS_READS_MEMBER_BY_KEY & 255;
      all.push(marks);
    }
    const marks = kept(all.bytes());
    for (const id of ENTRIES_THAT_MAKE_PROMISES) marks[id] = marks[id] | MARKS_MAKES_PROMISE;
    for (const id of ENTRIES_LEADING_TO_STARTUP_LOADS) marks[id] = marks[id] | MARKS_LEADS_TO_PRINTER;
    for (const id of [BuiltinId.BunInspectCustom] as const) marks[id] = marks[id] | MARKS_LEADS_TO_PRINTER;
    for (const id of ENTRIES_THAT_MAY_HAND_OUT_ANY_HOST_OBJECT) {
      marks[id] = marks[id] | MARKS_MAY_HAND_OUT_ANY_HOST_OBJECT;
      if (ANY_HOST_OBJECT_LEADS_TO_STARTUP_LOADS) marks[id] = marks[id] | MARKS_LEADS_TO_PRINTER;
    }
    for (const id of ENTRIES_HANDING_OUT_WHAT_LIES_UNDER_KEYS) marks[id] = marks[id] | MARKS_HANDS_OUT_MEMBER_BY_KEY;
    return marks;
  });
  catchUp();
  const marks = MARKS[0]!;
  return marks[id];
}

const MARKS: Lasting<(Bytes | null)[]> = only<Bytes | null>(null);

function holdersThatComeWithFirstPromise(): Lasting<BuiltinId[]> {
  if (HOLDERS_THAT_COME_WITH_FIRST_PROMISE_HOLDERS[0] === null) {
    const turn = beginOnce(addressOfElement(HOLDERS_THAT_COME_WITH_FIRST_PROMISE_HOLDERS, 0));
    try {
      if (HOLDERS_THAT_COME_WITH_FIRST_PROMISE_HOLDERS[0] === null) {
        HOLDERS_THAT_COME_WITH_FIRST_PROMISE_HOLDERS[0] = null;
        const makesPromise = (id: BuiltinId): boolean => (marksOf(id) & MARKS_MAKES_PROMISE) === MARKS_MAKES_PROMISE;
        const holders = pinned(new Vec<BuiltinId>());
        for (const item of BUILTIN_ID_ALL) {
          if (!(isOfLanguage(item) && makesPromise(item))) continue;
          const id = lookupEntry(item).holder;
          if (id === null) continue;
          const holder = canonicalId(id);
          if (!(makesPromise(holder) || lookupEntry(holder).kind === BuiltinKind.Prototype)) continue;
          holders.push(holder);
        }
        holders.add(PROTOTYPES_THAT_COME_WITH_FIRST_PROMISE);
        sortPart(holders.room, 0, holders.length, (x, y) => builtinIdCmp(x, y));
        holders.dedup((x, y) => x === y);
        HOLDERS_THAT_COME_WITH_FIRST_PROMISE_HOLDERS[0] = holders.all();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  return HOLDERS_THAT_COME_WITH_FIRST_PROMISE_HOLDERS[0]!;
}

const HOLDERS_THAT_COME_WITH_FIRST_PROMISE_HOLDERS: Lasting<(Lasting<BuiltinId[]> | null)[]> = only<Lasting<BuiltinId[]> | null>(null);

function hasMembersFoundByNameAlone(holder: BuiltinId): boolean {
  return (
    isOfLanguage(holder) &&
    lookupEntry(holder).kind !== BuiltinKind.Namespace &&
    searchBy(holdersThatComeWithFirstPromise(), x => builtinIdCmp(x, holder)) instanceof ThrownUsize
  );
}

function isFoundByNameAlone(id: BuiltinId): boolean {
  const kind = lookupEntry(canonicalId(id)).kind;
  const runsCode = kind === BuiltinKind.Function || kind === BuiltinKind.Method || kind === BuiltinKind.Accessor;
  const holder2 = lookupEntry(id).holder;
  const holder = holder2 !== null ? canonicalId(holder2) : null;
  return runsCode && holder !== null && hasMembersFoundByNameAlone(holder);
}

function languageMembersWithCode(): Lasting<[BuiltinName, BuiltinId][]> {
  if (MEMBERS[0] === null) {
    const turn = beginOnce(addressOfElement(MEMBERS, 0));
    try {
      if (MEMBERS[0] === null) {
        MEMBERS[0] = null;
        const all = languageEntriesWithCode();
        const members = pinned(new Vec<[u32, BuiltinId]>());
        for (const item of all) {
          if (!isFoundByNameAlone(item)) continue;
          members.push([lookupEntry(item).name, item]);
        }
        sortPart(members.room, 0, members.length, (x, y) => builtinNameCmp(x[0], y[0]) || builtinIdCmp(x[1], y[1]));
        MEMBERS[0] = members.all();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  return MEMBERS[0]!;
}

const MEMBERS: Lasting<(Lasting<[u32, BuiltinId][]> | null)[]> = only<Lasting<[u32, BuiltinId][]> | null>(null);

function findsWhatLetsInWhatNobodyNames(name: BuiltinName): boolean {
  const members = languageMembersWithCode();
  const first = partitionPoint(members, 0, members.length, member => builtinNameCmp(member[0], name) < 0);
  let found: boolean = false;
  for (let i = first; i < members.length; i++) {
    const member = members[i];
    if (member[0] !== name) break;
    const id = member[1];
    if (id === BuiltinId.SymbolFor || (marksOf(id) & MARKS_HANDS_OUT_MEMBER_BY_KEY) !== 0) {
      found = true;
      break;
    }
  }
  return found;
}

function namesOfWhatPromisesCanDo(): Lasting<boolean[]> {
  if (NAMES_OF_WHAT_PROMISES_CAN_DO_NAMES[0] === null) {
    const turn = beginOnce(addressOfElement(NAMES_OF_WHAT_PROMISES_CAN_DO_NAMES, 0));
    try {
      if (NAMES_OF_WHAT_PROMISES_CAN_DO_NAMES[0] === null) {
        NAMES_OF_WHAT_PROMISES_CAN_DO_NAMES[0] = null;
        const names = pinned(vecOf(filled(BUILTIN_NAME_COUNT, false)));
        const class2 = lookupEntry(BuiltinId.Promise).class_;
        const all: Lasting<BuiltinClass[]> = class2 !== null ? [class2] : [];
        for (const part of all) {
          const data = classData(part);
          const builtinIds: Lasting<(BuiltinId | null)[]> = [data.constructor_, data.prototype];
          for (const holder of builtinIds) {
            if (holder === null) continue;
            for (const member of members(holder)) {
              const entry = lookupEntry(member);
              const kind = lookupEntry(canonicalId(member)).kind;
              const runsCode = kind === BuiltinKind.Constructor || kind === BuiltinKind.Function || kind === BuiltinKind.Method;
              names.room[entry.name] ||= runsCode && !isSymbolName(entry.name);
            }
          }
        }
        NAMES_OF_WHAT_PROMISES_CAN_DO_NAMES[0] = names.all();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  return NAMES_OF_WHAT_PROMISES_CAN_DO_NAMES[0]!;
}

const NAMES_OF_WHAT_PROMISES_CAN_DO_NAMES: Lasting<(Lasting<boolean[]> | null)[]> = only<Lasting<boolean[]> | null>(null);

export function isNameUnderWhichEvaluatorHangs(name: BuiltinName): boolean {
  makeOnce(IS_NAME_UNDER_WHICH_EVALUATOR_HANGS_NAMES, 0, () => {
    const names = pinned(vecOf(filled(BUILTIN_NAME_COUNT, false)));
    for (const id of BUILTIN_ID_ALL) {
      const entry = lookupEntry(id);
      const found = lookupEntry(canonicalId(id));
      names.room[entry.name] ||= entry.holder !== null && (found.flags & EVALUATORS) !== 0;
    }
    return names.all();
  });
  catchUp();
  const names = IS_NAME_UNDER_WHICH_EVALUATOR_HANGS_NAMES[0]!;
  return names[name];
}

const IS_NAME_UNDER_WHICH_EVALUATOR_HANGS_NAMES: Lasting<(Lasting<boolean[]> | null)[]> = only<Lasting<boolean[]> | null>(null);

export function isNameOfNamespaceMemberWithCode(name: BuiltinName): boolean {
  if (IS_NAME_OF_NAMESPACE_MEMBER_WITH_CODE_NAMES[0] === null) {
    const turn = beginOnce(addressOfElement(IS_NAME_OF_NAMESPACE_MEMBER_WITH_CODE_NAMES, 0));
    try {
      if (IS_NAME_OF_NAMESPACE_MEMBER_WITH_CODE_NAMES[0] === null) {
        IS_NAME_OF_NAMESPACE_MEMBER_WITH_CODE_NAMES[0] = null;
        const names = pinned(vecOf(filled(BUILTIN_NAME_COUNT, false)));
        const isMemberOfNamespace = (id: BuiltinId): boolean => {
          const holder2 = lookupEntry(id).holder;
          const holder = holder2 !== null ? canonicalId(holder2) : null;
          return holder !== null && isOfLanguage(holder) && lookupEntry(holder).kind === BuiltinKind.Namespace;
        };
        for (const id of languageEntriesWithCode()) {
          if (!isMemberOfNamespace(id)) continue;
          names.room[lookupEntry(id).name] = true;
        }
        IS_NAME_OF_NAMESPACE_MEMBER_WITH_CODE_NAMES[0] = names.all();
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  const names = IS_NAME_OF_NAMESPACE_MEMBER_WITH_CODE_NAMES[0]!;
  return names[name];
}

const IS_NAME_OF_NAMESPACE_MEMBER_WITH_CODE_NAMES: Lasting<(Lasting<boolean[]> | null)[]> = only<Lasting<boolean[]> | null>(null);

export function isNameOfLanguageMemberWithCode(name: BuiltinName): boolean {
  makeOnce(IS_NAME_OF_LANGUAGE_MEMBER_WITH_CODE_NAMES, 0, () => {
    const names = pinned(vecOf(namesOfWhatPromisesCanDo().slice()));
    const all = languageMembersWithCode();
    for (const [name] of all) names.room[name] = true;
    names.room[lookupEntry(BuiltinId.StringPrototypeMatchAll).name] = true;
    return names.all();
  });
  catchUp();
  const names = IS_NAME_OF_LANGUAGE_MEMBER_WITH_CODE_NAMES[0]!;
  return names[name];
}

const IS_NAME_OF_LANGUAGE_MEMBER_WITH_CODE_NAMES: Lasting<(Lasting<boolean[]> | null)[]> = only<Lasting<boolean[]> | null>(null);

function createIdSet(idCount: u32): Pinned<DynamicBitSet> {
  return resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(idCount));
}

function listModules(set: Pinned<DynamicBitSet>): Lasting<RuntimeModule[]> {
  const setModules = pinned(set.iterator());
  const next = (): usize | null => setModules.next();
  const all = pinned(new Vec<RuntimeModule>());
  for (let item = next(); item !== null; item = next()) {
    const wire = runtimeModuleFromWire(item >>> 0);
    if (wire === null) continue;
    all.push(wire);
  }
  return all.all();
}

export const ROADS_TO_NAMESPACES_CLIMBS_PROTOTYPES: RoadsToNamespaces = 1 << 1;
export const ROADS_TO_NAMESPACES_HANDS_ON_BUILTIN: RoadsToNamespaces = 1 << 0;
const MARKS_HANDS_OUT_MEMBER_BY_KEY: Marks = 1 << 4;
const MARKS_LEADS_TO_PRINTER: Marks = 1 << 1;
const MARKS_MAKES_PROMISE: Marks = 1 << 2;
const MARKS_MAY_HAND_OUT_ANY_HOST_OBJECT: Marks = 1 << 3;
const MARKS_READS_MEMBER_BY_KEY: Marks = 1 << 0;

export const ENTRIES_LEADING_TO_HOOK_OF_INSTANCEOF: Lasting<BuiltinId[]> = [
  BuiltinId.SymbolHasInstance,
  BuiltinId.Proxy,
  BuiltinId.ProxyRevocable,
  BuiltinId.ObjectGetOwnPropertySymbols,
  BuiltinId.ObjectGetOwnPropertyDescriptors,
  BuiltinId.ReflectOwnKeys,
];

export function isEvaluator(id: BuiltinId): boolean {
  "use inline";
  return (lookupEntry(id).flags & EVALUATORS) !== 0;
}

export function isUnknownModuleLoader(id: BuiltinId): boolean {
  "use inline";
  return (lookupEntry(id).flags & UNKNOWN_MODULE_LOADERS) !== 0;
}

export function reachesUnknownModuleLoader(
  loaded: Lasting<BuiltinId[]>,
  called: Lasting<BuiltinId[]>,
  exposed: Lasting<BuiltinId[]>,
  platform: Platforms,
): boolean {
  const isLoader = (given: BuiltinId): boolean => {
    const id = canonicalId(given);
    return existsOn(id, platform) && (lookupEntry(id).flags & UNKNOWN_MODULE_LOADERS) !== 0;
  };
  const reachesLoader = (id: BuiltinId): boolean => reachedFrom(canonicalId(id), platform, false).hasUnknownModuleLoader;
  const classReachesLoader = (given: BuiltinId): boolean => {
    const class_ = lookupEntry(given).class_;
    if (class_ === null) return false;
    const data = classData(class_);
    const constructor = data.constructor_;
    const all: Lasting<BuiltinId[]> = constructor !== null ? [constructor] : [];
    const prototype = data.prototype;
    const builtinIds: Lasting<BuiltinId[]> = prototype !== null ? [prototype] : [];
    let found: boolean = false;
    outer: {
      for (const item of all) {
        if (reachesLoader(item)) {
          found = true;
          break outer;
        }
      }
      for (const builtinId of builtinIds) {
        if (reachesLoader(builtinId)) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  };
  const holdsModuleObjects = (given: BuiltinId): boolean => {
    const id = canonicalId(given);
    if (id === BuiltinId.ModuleObjectParent || id === BuiltinId.ModuleObjectChildren) return true;
    return false;
  };
  let found: boolean = false;
  outer: {
    for (const item of loaded) {
      if (isLoader(item)) {
        found = true;
        break outer;
      }
    }
    for (const item of called) {
      if (isLoader(item)) {
        found = true;
        break outer;
      }
    }
  }
  return found || called.some(x => classReachesLoader(x)) || called.some(x => holdsModuleObjects(x)) || exposed.some(x => reachesLoader(x));
}

export class Mentions implements Value {
  constructor(
    public mentioned: Lasting<BuiltinId[]>,
    readonly calledWithOtherTexts: Lasting<BuiltinId[]>,
    readonly calledWithoutOtherCode: Lasting<BuiltinId[]>,
    readonly exposed: Lasting<BuiltinId[]>,
    readonly linkedFunctions: Lasting<RuntimeFunction[]>,
    readonly membersRead: Lasting<BuiltinName[]>,
    readonly escapedObjects: Lasting<BuiltinId[]>,
    readonly readsByUnknownKey: boolean,
    readonly mayCallEvaluator: boolean,
    readonly globalObjectMayBeLookedThrough: boolean,
    readonly aliasesGlobalObject: boolean,
    readonly syntax: SyntaxWithHelpers,
    readonly mayHandValuesToNatives: boolean,
    readonly roadsToNamespaces: RoadsToNamespaces,
    readonly namespaceNamesRead: Lasting<BuiltinName[]>,
    readonly called: Lasting<BuiltinId[]>,
    readonly isOfProgram: boolean,
    readonly holdsLanguage: boolean,
  ) {}
}
