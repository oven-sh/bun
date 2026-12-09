"use on demand";
"use among threads";
import { Buf, concat, oneByte, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, kept, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, USIZE_MAX, orderOf, unreachable } from "../../../../rust/core.ts";
import { numberFract, numberIsFinite, numberMax, numberRemEuclid, u32OfFloat, usizeOfFloat } from "../../../../rust/formatting.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { saturatingAddU32 } from "../../../../rust/integers.ts";
import { allFrom, anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, madeTimes, mappedList, pinned, reversePart, roomy, sortPart, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, floatOf, letters, subarray, u64 } from "dough";
import { type CodeBeside, type EvaluatingCall, EvaluatingKind } from "../known-evaluations.ts";
import {
  callMethod,
  expandReplacement,
  findMatches,
  isMatch,
  parseMatcher,
  parsePattern,
  replaceCharacters,
  split,
  splitAtBlanks,
} from "./strings.ts";
import {
  type EnvironmentId,
  Global,
  type Matcher,
  MatcherKind,
  type ObjectId,
  type Pattern,
  ValuesObject,
  type ValuesValue,
  ValuesValueKind,
  cloneValuesValue,
  equalsValuesValue,
  getValueOfValuesValue_2,
  globalHash_12,
  globalIsFunction,
  globalIsPrototypeOfClass,
  globalOfModule,
  globalProperty as knownEvaluationsValuesGlobalProperty,
  globalTakesProperties,
  valueAsNumber,
  valueAsString,
  valueIsIdentical,
  valueIsKnown,
  valueString,
  valueToBoolean,
  valueToText,
} from "./values.ts";
import { partsHashOne, u32Hash, usizeHash } from "../../../common/answers.ts";
import { OfU32AndVecBooleanAndMaybeRcU8s, OfU32AndVecRcU8s, OfValuesGlobalAndRcU8s } from "../../../common/manuals.ts";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { OfRcU8s, Rc } from "../../../model/alloc/rcs/rc.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap, Keys, Values } from "../../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter } from "../../../model/std/collections/hash/set.ts";
import {
  ATOM_NONE,
  type Interner,
  KNOWN_arguments,
  KNOWN_default,
  OfU32,
  type SemaAtom,
  atomIsSome,
  empty,
  exports as atomExports,
  module as atomModule,
  require,
} from "../../../sema/atom.ts";
import { fromArgument } from "../../../sema/driver/host.ts";
import { ConstantKind } from "../../../sema/fold.ts";
import {
  BinOp,
  Call,
  type CallId,
  Chain,
  type ClassId,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_REST,
  FLAGS_STATIC,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  type ImportedConstant,
  ImportedName,
  type KnownEvaluation,
  MemberKind,
  OfCallId,
  OfFnId,
  OfImportedName,
  type PatId,
  PatKindTag,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  VarKind,
  atomFrom,
  caseIdFrom,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInBranches,
  fileInKnownEvaluationsOf,
  fileInTemplateTexts,
  fileInWrittenArgs,
  fileInWrittenTextEnd,
  fnIdIsNone,
  importSpecIdFrom,
  memberIdFrom,
  paramIdFrom,
  patElemIdFrom,
  patIdIsNone,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  varDeclIdFrom,
} from "../../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../../sema/hir/expr-flags.ts";
import { fileInRuntimeMemberKind } from "../../../sema/hir/runtime-syntax.ts";
import type { FileInInArena } from "../../../sema/node.ts";
import { parentDirectory } from "../../../sema/resolve.ts";

function cloneContents(contents: Contents): Contents {
  switch (contents.kind) {
    case ContentsKind.Variable: {
      const value = contents.value;
      return { kind: ContentsKind.Variable, value: value !== null ? cloneValuesValue(value) : null };
    }
    case ContentsKind.Object:
      return { kind: ContentsKind.Object, value: pinned(contents.value.clone()) };
  }
}

function equalsCompletion(completion: Completion, completion2: Completion): boolean {
  switch (completion.kind) {
    case CompletionKind.Normal:
      return completion2.kind === CompletionKind.Normal;
    case CompletionKind.Break:
      return completion2.kind === CompletionKind.Break && completion.value === completion2.value;
    case CompletionKind.Continue:
      return completion2.kind === CompletionKind.Continue && completion.value === completion2.value;
    case CompletionKind.Return:
      return completion2.kind === CompletionKind.Return;
    case CompletionKind.Throw:
      return completion2.kind === CompletionKind.Throw;
  }
}

function equalsContents(contents: Contents, contents2: Contents): boolean {
  switch (contents.kind) {
    case ContentsKind.Variable:
      return (
        contents2.kind === ContentsKind.Variable &&
        (contents.value === null || contents2.value === null
          ? contents.value === null && contents2.value === null
          : equalsValuesValue(contents.value, contents2.value))
      );
    case ContentsKind.Object:
      return contents2.kind === ContentsKind.Object && contents.value.equals(contents2.value);
  }
}

function equalsPlace(place: Place, place2: Place): boolean {
  switch (place.kind) {
    case PlaceKind.Variable:
      return place2.kind === PlaceKind.Variable && place.first === place2.first && place.second === place2.second;
    case PlaceKind.Object:
      return place2.kind === PlaceKind.Object && place.value === place2.value;
  }
}

function placeEq(self: Place, other: Place): boolean {
  return equalsPlace(self, other);
}

const ALLOWANCE: u32 = 1 << 18;

export const TEXT_PER_SOURCE: usize = 8;

const MAX_DEPTH: u32 = 0x100;

const GLOBAL_ENVIRONMENT: EnvironmentId = 1;

const enum CompletionKind {
  Normal,
  Break,
  Continue,
  Return,
  Throw,
}
type Completion =
  | { readonly kind: CompletionKind.Normal }
  | { readonly kind: CompletionKind.Break; readonly value: SemaAtom }
  | { readonly kind: CompletionKind.Continue; readonly value: SemaAtom }
  | { readonly kind: CompletionKind.Return }
  | { readonly kind: CompletionKind.Throw };

const enum AlternativeKind {
  Nothing,
  Statement,
  Statements,
  Expression,
  Iteration,
}
type Alternative =
  | { readonly kind: AlternativeKind.Nothing }
  | { readonly kind: AlternativeKind.Statement; readonly value: StmtId }
  | { readonly kind: AlternativeKind.Statements; readonly value: IdList<StmtId> }
  | { readonly kind: AlternativeKind.Expression; readonly value: ExprId }
  | { readonly kind: AlternativeKind.Iteration; readonly first: StmtId; readonly second: ExprId };

function placeHash_42(self: Place, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  if (self.kind === PlaceKind.Variable) {
    const { first: self0, second: self1 } = self;
    usizeHash(self0, state);
    u32Hash(self1, state);
    return;
  }
  const self0 = self.value;
  usizeHash(self0, state);
}

const enum PlaceKind {
  Variable,
  Object,
}
type Place =
  | { readonly kind: PlaceKind.Variable; readonly first: EnvironmentId; readonly second: SemaAtom }
  | { readonly kind: PlaceKind.Object; readonly value: ObjectId };

const enum ContentsKind {
  Variable,
  Object,
}
type Contents =
  | { readonly kind: ContentsKind.Variable; readonly value: ValuesValue | null }
  | { readonly kind: ContentsKind.Object; readonly value: Pinned<ValuesObject> };

class Environment implements Value {
  constructor(
    readonly parent: EnvironmentId | null,
    readonly isOfFunction: boolean,
    readonly variables: Inline<Pinned<HashMap<SemaAtom, ValuesValue, typeof OfU32>>>,
  ) {}
}

export class Evaluator implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly atoms: Pinned<Interner>,
    readonly beside: CodeBeside,
    readonly firstCall: CallId,
    readonly files: Inline<Pinned<HashMap<Pinned<Rc<Bytes, Bytes>>, Pinned<Rc<Bytes, Bytes>> | null, typeof OfRcU8s>>>,
    readonly appended: u32,
    readonly evals: Inline<Pinned<HashSet<CallId, typeof OfCallId>>>,
    readonly callsOfFunction: Inline<Pinned<HashSet<CallId, typeof OfCallId>>>,
    readonly indirectEvals: Inline<Pinned<HashSet<CallId, typeof OfCallId>>>,
    readonly texts: Inline<Pinned<Vec<[CallId, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>]>>>,
    readonly noted: Inline<Pinned<HashSet<[CallId, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>], typeof OfU32AndVecRcU8s>>>,
    public textAllowance: usize,
    readonly environments: Inline<Pinned<Vec<Pinned<Environment>>>>,
    public current: EnvironmentId,
    readonly closures: Inline<Pinned<HashMap<FnId, EnvironmentId, typeof OfFnId>>>,
    readonly ends: Inline<Pinned<HashMap<FnId, u32, typeof OfFnId>>>,
    readonly prototypes: Inline<
      Pinned<HashMap<FnId, Pinned<HashMap<Pinned<Rc<Bytes, Bytes>>, ValuesValue, typeof OfRcU8s>>, typeof OfFnId>>
    >,
    readonly propertiesOfGlobals: Inline<Pinned<HashMap<[Global, Pinned<Rc<Bytes, Bytes>>], ValuesValue, typeof OfValuesGlobalAndRcU8s>>>,
    readonly imports: Inline<Pinned<HashMap<SemaAtom, ImportedName, typeof OfU32>>>,
    readonly importedConstants: Inline<Pinned<HashMap<ImportedName, ValuesValue, typeof OfImportedName>>>,
    readonly unknownImports: Inline<Pinned<HashSet<ImportedName, typeof OfImportedName>>>,
    readonly evaluating: Inline<Pinned<HashSet<FnId, typeof OfFnId>>>,
    readonly evaluatingMethods: Inline<Pinned<Vec<[FnId, FnId]>>>,
    public receiver: ValuesValue,
    readonly entered: Inline<Pinned<HashSet<FnId, typeof OfFnId>>>,
    readonly objects: Inline<Pinned<Vec<Pinned<ValuesObject>>>>,
    readonly journal: Inline<Pinned<Vec<[Place, Contents]>>>,
    public alternatives: u32,
    public returned: ValuesValue | null,
    public allowance: u32,
    public repetitions: u32,
    public depth: u32,
  ) {}

  static new(
    hir: Pinned<FileInInArena>,
    atoms: Pinned<Interner>,
    beside: CodeBeside,
    calls: Lasting<EvaluatingCall[]>,
    firstCall: CallId,
    textAllowance: usize,
  ): Pinned<Evaluator> {
    const appended = ((cowDeref_U8s(hir.text).length >>> 0) - fileInWrittenTextEnd(hir)) >>> 0;
    const callsOf = (kind: EvaluatingKind): Pinned<HashSet<CallId, typeof OfCallId>> => {
      const set = pinned(HashSet.default2<CallId, typeof OfCallId>(OfCallId));
      for (const value of calls) {
        if (value.kind !== kind) continue;
        set.insert(value.call);
      }
      return set;
    };
    const callsOf2 = callsOf(EvaluatingKind.DirectEval);
    const callsOf3 = callsOf(EvaluatingKind.Function);
    const callsOf4 = callsOf(EvaluatingKind.IndirectEval);
    const environment = pinned(
      vecOf<Pinned<Environment>>([
        new Environment(GLOBAL_ENVIRONMENT, true, HashMap.default2(OfU32)),
        new Environment(null, true, HashMap.default2(OfU32)),
      ]),
    );
    const set = pinned(HashSet.default2<FnId, typeof OfFnId>(OfFnId));
    for (const part of calls) {
      for (const value of part.functions.all()) set.insert(value);
    }
    return new Evaluator(
      hir,
      atoms,
      beside,
      firstCall,
      /* files */ HashMap.default2(OfRcU8s),
      appended,
      /* evals */ callsOf2.moved(),
      callsOf3.moved(),
      /* indirectEvals */ callsOf4.moved(),
      /* texts */ new Vec<[u32, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>]>(),
      /* noted */ HashSet.default2(OfU32AndVecRcU8s),
      textAllowance,
      environment.moved(),
      /* current */ 0,
      /* closures */ HashMap.default2(OfFnId),
      /* ends */ HashMap.default2(OfFnId),
      /* prototypes */ HashMap.default2(OfFnId),
      /* propertiesOfGlobals */ HashMap.default2(OfValuesGlobalAndRcU8s),
      /* imports */ HashMap.default2(OfU32),
      /* importedConstants */ HashMap.default2(OfImportedName),
      /* unknownImports */ HashSet.default2(OfImportedName),
      /* evaluating */ set.moved(),
      /* evaluatingMethods */ new Vec<[u32, u32]>(),
      /* receiver */ { kind: ValuesValueKind.Unknown },
      /* entered */ HashSet.default2(OfFnId),
      /* objects */ new Vec<Pinned<ValuesObject>>(),
      /* journal */ new Vec<[Place, Contents]>(),
      /* alternatives */ 0,
      /* returned */ null,
      saturatingAddU32(ALLOWANCE, appended),
      /* repetitions */ 0,
      /* depth */ 0,
    );
  }

  renewAllowance(this: Pinned<Evaluator>): void {
    this.allowance = saturatingAddU32(ALLOWANCE, this.appended);
  }

  declareModuleNames(this: Pinned<Evaluator>): void {
    const exports = this.create(ValuesObject.unseen());
    const module = ValuesObject.unseen();
    module.set(letters("exports"), cloneValuesValue(exports));
    const module2 = this.create(module);
    const folder: ValuesValue = {
      kind: ValuesValueKind.Path,
      value: Rc.of<Bytes, Bytes>(kept(parentDirectory(this.beside.path))),
    };
    const names: [
      [SemaAtom, ValuesValue],
      [SemaAtom, ValuesValue],
      [SemaAtom, ValuesValue],
      [SemaAtom, ValuesValue],
      [SemaAtom, ValuesValue],
    ] = [
      [require, { kind: ValuesValueKind.Global, value: Global.Require }],
      [atomExports, exports],
      [atomModule, module2],
      [this.atoms.intern(letters("__dirname")), folder],
      [this.atoms.intern(letters("__filename")), { kind: ValuesValueKind.Path, value: Rc.of<Bytes, Bytes>(kept(this.beside.path)) }],
    ];
    for (const item of [names[0], names[1], names[2], names[3], names[4]] as const) {
      const name = item[0];
      this.declare(0, name, item[1]);
    }
    const hir = this.hir;
    const imports = hir.imports;
    const count = imports.length;
    for (let i = 0; i < count; i++) {
      const it = imports[i];
      if (it.typeOnly) continue;
      const global = globalOfModule(this.atoms.bytes(it.spec));
      if (global === null) {
        const whole: [[SemaAtom, SemaAtom], [SemaAtom, SemaAtom]] = [
          [it.default_, KNOWN_default],
          [it.namespace, ATOM_NONE],
        ];
        const from = it.named.start;
        const end = (it.named.start + it.named.len) >>> 0;
        for (const [local, export_] of [whole[0], whole[1]] as const) {
          if (atomIsSome(local)) {
            this.declare(0, local, { kind: ValuesValueKind.Unknown });
            const name: ImportedName = new ImportedName(i, export_, ATOM_NONE);
            this.imports.insert(local, name);
          }
        }
        for (let i2 = from; i2 < end; i2++) {
          const spec = hir.importSpecs[importSpecIdFrom(i2)];
          const { local, imported: export_ } = spec;
          if (atomIsSome(local)) {
            this.declare(0, local, { kind: ValuesValueKind.Unknown });
            const name: ImportedName = new ImportedName(i, export_, ATOM_NONE);
            this.imports.insert(local, name);
          }
        }
        continue;
      }
      const all: Lasting<u32[]> = [it.default_, it.namespace];
      for (const whole of all) if (atomIsSome(whole)) this.declare(0, whole, { kind: ValuesValueKind.Global, value: global });
      const from = it.named.start;
      const end = (it.named.start + it.named.len) >>> 0;
      for (let i2 = from; i2 < end; i2++) {
        const spec = importSpecIdFrom(i2);
        const spec2 = hir.importSpecs[spec];
        const value = knownEvaluationsValuesGlobalProperty(global, this.atoms.bytes(spec2.imported));
        if (value !== null) this.declare(0, spec2.local, { kind: ValuesValueKind.Global, value });
      }
    }
  }

  declareImportedConstants(this: Pinned<Evaluator>): void {
    const list = this.hir.importedConstants;
    const all: Lasting<ImportedConstant[]> = list !== null ? list.all() : [];
    for (const constant of all) {
      const x = constant.value;
      let value: ValuesValue;
      switch (x.kind) {
        case ConstantKind.String: {
          const text = x.value;
          value = this.string(Buf.of(this.atoms.bytes(text)));
          break;
        }
        case ConstantKind.Number: {
          const number = x.value;
          value = { kind: ValuesValueKind.Number, value: number };
          break;
        }
        case ConstantKind.Boolean:
          value = { kind: ValuesValueKind.Boolean, value: x.value };
          break;
        case ConstantKind.Null:
          value = { kind: ValuesValueKind.Null };
          break;
        case ConstantKind.Undefined:
          value = { kind: ValuesValueKind.Undefined };
          break;
        case ConstantKind.BigInt:
          value = { kind: ValuesValueKind.Unknown };
          break;
      }
      this.importedConstants.insert(constant.name, value);
    }
    const iterator = pinned(this.imports.iter<ImportedName, ImportedName>());
    const known = pinned(new Vec<[u32, ValuesValue]>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const f = ([local, name]: [SemaAtom, ImportedName]): [SemaAtom, ValuesValue] | null => {
        const equals = this.importedConstants.find(name);
        if (equals === null) return null;
        return [local, cloneValuesValue(this.importedConstants.rows.values.room[equals])];
      };
      const atom = f(next);
      if (atom === null) continue;
      known.push(atom);
    }
    for (const item of known.all()) {
      const local = item[0];
      this.declare(0, local, item[1]);
    }
  }

  intoUnknownImports(this: Pinned<Evaluator>): Pinned<HashSet<ImportedName, typeof OfImportedName>> {
    return this.unknownImports;
  }

  findTexts(
    this: Pinned<Evaluator>,
    calls: Lasting<EvaluatingCall[]>,
  ): [Pinned<Vec<[CallId, Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>]>>, usize] {
    this.declareModuleNames();
    this.declareImportedConstants();
    this.hoist(this.hir.body);
    this.statements(this.hir.body);
    this.callMethodsOfGlobals();
    for (const call of calls) {
      let around: EnvironmentId = 0;
      for (const function_ of call.functions.all()) {
        const own = this.closures.get(function_);
        around = own ?? around;
        if (!this.entered.has(function_)) {
          this.renewAllowance();
          around = this.run(function_, around, [], { kind: ValuesValueKind.Unknown })[0];
        }
      }
    }
    this.constructWithConstants();
    return [pinned(this.texts.taken()), this.textAllowance];
  }

  callMethodsOfGlobals(this: Pinned<Evaluator>): void {
    const hir = this.hir;
    const added = pinned(
      new Values<[Global, Pinned<Rc<Bytes, Bytes>>], ValuesValue, ValuesValue>(this.propertiesOfGlobals.iter<ValuesValue, ValuesValue>()),
    );
    let found: boolean = false;
    for (;;) {
      const it = added.next<ValuesValue, ValuesValue>();
      if (it === null) break;
      let holds: boolean = false;
      if (it.kind === ValuesValueKind.Function) {
        const fnId = it.first;
        if (this.evaluating.has(fnId)) holds = true;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    if (!found) return;
    this.renewAllowance();
    const called = pinned(
      HashSet.default2<[FnId, Pinned<Vec<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>>], typeof OfU32AndVecBooleanAndMaybeRcU8s>(
        OfU32AndVecBooleanAndMaybeRcU8s,
      ),
    );
    for (const expression of hir.exprs) {
      const kind = expression.kind;
      if (kind.kind !== ExprKindTag.Call) continue;
      const call = kind.value;
      const site = hir.calls[call];
      const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, site.callee)].kind;
      if (kind2.kind !== ExprKindTag.Dot) continue;
      const { obj, name } = kind2;
      const kind3 = hir.exprs[fileInSkipTypeAssertions(hir, obj)].kind;
      const holder: ValuesValue = kind3.kind === ExprKindTag.Ident ? this.read(kind3.value) : { kind: ValuesValueKind.Unknown };
      const method =
        holder.kind === ValuesValueKind.Global
          ? this.property(holder, this.atoms.bytes(name))
          : this.methodOfGlobal(this.atoms.bytes(name));
      if (method.kind !== ValuesValueKind.Function) continue;
      const { first: function_, second: around } = method;
      const range = site.args.range();
      const ids = hir.ids;
      const [from, to] = range;
      const args = pinned(new Vec<ValuesValue>());
      args.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) args.push(this.constant(exprIdFrom(ids[i])));
      const values = args.all();
      if (args.all().some(x => valueIsKnown(x))) {
        const list = mappedList<ValuesValue, [boolean, Pinned<Rc<Bytes, Bytes>> | null]>(values, item => [
          valueAsString(item) !== null,
          valueToText(item),
        ]);
        if (called.insert([function_, list])) this.callFunction(function_, around, args.all(), holder);
      }
    }
  }

  methodOfGlobal(this: Pinned<Evaluator>, name: Bytes): ValuesValue {
    const left = pinned(this.propertiesOfGlobals.iter<ValuesValue, ValuesValue>());
    let found: [[Global, Pinned<Rc<Bytes, Bytes>>], ValuesValue] | null = null;
    for (let next = left.next(); next !== null; next = left.next()) {
      const holder = next[0][0];
      const key = next[0][1];
      if (!(globalIsPrototypeOfClass(holder) && isSame(key.it.value, name))) continue;
      found = next;
      break;
    }
    let global: [[Global, Pinned<Rc<Bytes, Bytes>>], ValuesValue] | null = null;
    for (let next = left.next(); next !== null; next = left.next()) {
      const holder = next[0][0];
      const key = next[0][1];
      if (!(globalIsPrototypeOfClass(holder) && isSame(key.it.value, name))) continue;
      global = next;
      break;
    }
    if (found !== null && found[1].kind === ValuesValueKind.Function && global === null) {
      const method: ValuesValue = found[1];
      return cloneValuesValue(method);
    }
    return { kind: ValuesValueKind.Unknown };
  }

  constructWithConstants(this: Pinned<Evaluator>): void {
    const hir = this.hir;
    const all = this.evaluatingMethods.all();
    const constructors = pinned(new Vec<u32>());
    constructors.reserve(all.length);
    for (const item of all) constructors.push(item[0]);
    sortPart(constructors.room, 0, constructors.length, (x, y) => orderOf(x, y));
    constructors.dedup((x, y) => x === y);
    if (constructors.length === 0) return;
    this.renewAllowance();
    const outer = this.current;
    const constructed = pinned(
      HashSet.default2<[FnId, Pinned<Vec<[boolean, Pinned<Rc<Bytes, Bytes>> | null]>>], typeof OfU32AndVecBooleanAndMaybeRcU8s>(
        OfU32AndVecBooleanAndMaybeRcU8s,
      ),
    );
    for (const expression of hir.exprs) {
      const kind = expression.kind;
      if (kind.kind !== ExprKindTag.New) continue;
      const call = kind.value;
      const site = hir.calls[call];
      const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, site.callee)].kind;
      if (kind2.kind !== ExprKindTag.Ident) continue;
      const name = kind2.value;
      for (const constructor_ of constructors.all()) {
        const around = this.closures.lookUp(constructor_);
        if (around === undefined) continue;
        this.current = around;
        if (!equalsValuesValue(this.read(name), { kind: ValuesValueKind.Function, first: constructor_, second: around })) continue;
        const range = site.args.range();
        const ids = hir.ids;
        const [from, to] = range;
        const args = pinned(new Vec<ValuesValue>());
        args.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) args.push(this.constant(exprIdFrom(ids[i])));
        const values = args.all();
        const list = mappedList<ValuesValue, [boolean, Pinned<Rc<Bytes, Bytes>> | null]>(values, item => [
          valueAsString(item) !== null,
          valueToText(item),
        ]);
        if (constructed.insert([constructor_, list])) {
          const instance = this.construct(constructor_, around, args.all());
          this.callEvaluatingMethods(constructor_, instance);
        }
      }
    }
    this.current = outer;
  }

  callEvaluatingMethods(this: Pinned<Evaluator>, constructor_: FnId, instance: ValuesValue): void {
    const end = this.evaluatingMethods.length;
    for (let index = 0; index < end; index++) {
      const [owner, method] = this.evaluatingMethods.room[index];
      const around = this.closures.get(method);
      if (around !== null && owner === constructor_) {
        const each: ValuesValue = { kind: ValuesValueKind.Unknown };
        const args = pinned(vecOf(madeTimes(this.hir.fns[method].params.len, () => cloneValuesValue(each))));
        this.callFunction(method, around, args.all(), cloneValuesValue(instance));
      }
    }
  }

  constant(this: Pinned<Evaluator>, expression: ExprId): ValuesValue {
    const hir = this.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, expression)].kind;
    switch (kind.kind) {
      case ExprKindTag.Null:
        return { kind: ValuesValueKind.Null };
      case ExprKindTag.True:
        return { kind: ValuesValueKind.Boolean, value: true };
      case ExprKindTag.False:
        return { kind: ValuesValueKind.Boolean, value: false };
      case ExprKindTag.Number: {
        const number = kind.value;
        return { kind: ValuesValueKind.Number, value: hir.numbers[number] };
      }
      case ExprKindTag.String: {
        const text = kind.value;
        return valueString(this.atoms.bytes(text));
      }
      default:
        return { kind: ValuesValueKind.Unknown };
    }
  }

  construct(this: Pinned<Evaluator>, function_: FnId, around: EnvironmentId, args: Lasting<ValuesValue[]>): ValuesValue {
    const instance = this.create(ValuesObject.instance(function_));
    const object = this.callFunction(function_, around, args, cloneValuesValue(instance));
    if (object.kind === ValuesValueKind.Object) return object;
    return instance;
  }

  hasEvaluatingMethods(this: Pinned<Evaluator>, constructor_: FnId): boolean {
    "use inline";
    return this.evaluatingMethods.all().some(x => x[0] === constructor_);
  }

  setOnPrototype(this: Pinned<Evaluator>, constructor_: FnId, key: Bytes, value: ValuesValue): void {
    if (value.kind === ValuesValueKind.Function) {
      const method = value.first;
      if (this.evaluating.has(method)) this.evaluatingMethods.push([constructor_, method]);
    }
    const properties = this.prototypes.getOrInsertWith(constructor_, () => HashMap.default2(OfRcU8s));
    properties.insert(Rc.of<Bytes, Bytes>(kept(key)), value);
  }

  class(this: Pinned<Evaluator>, class_: ClassId): ValuesValue {
    const { hir, current } = this;
    let constructor_: FnId | null = null;
    const self = hir.classes[class_].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i = from; i < end; i++) {
      const member = memberIdFrom(i);
      const function_ = hir.members[member].func;
      if (fnIdIsNone(function_) || hir.fns[function_].body.kind === FnBodyKind.None) continue;
      this.closures.insert(function_, current);
      if (fileInRuntimeMemberKind(hir, member) === MemberKind.Constructor) constructor_ = function_;
    }
    if (constructor_ === null) return { kind: ValuesValueKind.Unknown };
    const self2 = hir.classes[class_].members;
    const fromStart = self2.start;
    const end2 = (self2.start + self2.len) >>> 0;
    for (let i = fromStart; i < end2; i++) {
      const member = memberIdFrom(i);
      const it = hir.members[member];
      if (fileInRuntimeMemberKind(hir, member) === MemberKind.Method && (it.flags & FLAGS_STATIC) === 0) {
        const key = it.key;
        if (key.kind === PropKeyKind.Name) {
          const name = key.value;
          if (this.closures.has(it.func)) {
            const key = this.atoms.bytes(name);
            this.setOnPrototype(constructor_, key, { kind: ValuesValueKind.Function, first: it.func, second: current });
          }
        }
      }
    }
    return { kind: ValuesValueKind.Function, first: constructor_, second: current };
  }

  pays(this: Pinned<Evaluator>, cost: usize): boolean {
    if (this.repetitions === 0) return true;
    const cost2 = cost <= 0xffffffff ? cost : 0xffffffff;
    if (this.allowance >= cost2) {
      this.allowance -= cost2;
      return true;
    }
    this.allowance = 0;
    return false;
  }

  paysForText(this: Pinned<Evaluator>, length: usize): boolean {
    "use inline";
    this.repetitions = (this.repetitions + 1) >>> 0;
    const pays = this.pays(Math.trunc(length / 16) + 1);
    this.repetitions = (this.repetitions - 1) >>> 0;
    return pays;
  }

  string(this: Pinned<Evaluator>, text: Pinned<Buf>): ValuesValue {
    if (this.paysForText(text.length)) return { kind: ValuesValueKind.String, value: Rc.of<Bytes, Bytes>(text.bytes()) };
    return { kind: ValuesValueKind.Unknown };
  }

  create(this: Pinned<Evaluator>, object: Pinned<ValuesObject>): ValuesValue {
    "use inline";
    if (!this.pays(object.size() + 1)) return { kind: ValuesValueKind.Unknown };
    this.objects.push(object);
    return { kind: ValuesValueKind.Object, value: this.objects.length - 1 };
  }

  createArray(this: Pinned<Evaluator>, elements: Pinned<Vec<ValuesValue>>): ValuesValue {
    return this.create(ValuesObject.array(elements));
  }

  elementsOf(this: Pinned<Evaluator>, value: ValuesValue): Pinned<Vec<ValuesValue>> | null {
    if (value.kind === ValuesValueKind.Object) {
      const id = value.value;
      const object = this.objects.room[id];
      return object.isArray && !object.isOpen ? vecOf(object.elements.all().map(x => cloneValuesValue(x))) : null;
    }
    if (value.kind === ValuesValueKind.String) {
      const text = value.value;
      if (isAscii(text.it.value)) {
        const count = Math.trunc((text.it.value.length + 1 - 1) / 1);
        const all = pinned(new Vec<ValuesValue>());
        all.reserve(count);
        for (let i = 0; i < count; i++) all.push(valueString(text.it.value.subarray(i * 1, Math.min(i * 1 + 1, text.it.value.length))));
        return all;
      }
    }
    return null;
  }

  contents(this: Pinned<Evaluator>, place: Place): Contents {
    if (place.kind === PlaceKind.Variable) {
      const { first: environment, second: name } = place;
      const variables = this.environments.room[environment].variables;
      const finish = variables.find(name);
      return { kind: ContentsKind.Variable, value: finish !== null ? cloneValuesValue(variables.rows.values.room[finish]) : null };
    }
    const id = place.value;
    return { kind: ContentsKind.Object, value: pinned(this.objects.room[id].clone()) };
  }

  restore(this: Pinned<Evaluator>, place: Place, contents: Contents): void {
    if (place.kind === PlaceKind.Variable && contents.kind === ContentsKind.Variable) {
      const { first: environment, second: name } = place;
      const value = contents.value;
      const variables = this.environments.room[environment].variables;
      if (value !== null) {
        variables.insert(name, value);
      } else {
        const i = variables.find(name);
        if (i !== null) variables.rows.remove_3<ValuesValue, Vec<ValuesValue>, ValuesValue>(i);
      }
      return;
    }
    if (place.kind === PlaceKind.Object && contents.kind === ContentsKind.Object) {
      const id = place.value;
      const object = contents.value;
      this.objects.room[id] = object;
      return;
    }
    unreachable();
  }

  noteWrite(this: Pinned<Evaluator>, place: Place): void {
    if (this.alternatives > 0) {
      if (place.kind === PlaceKind.Object) {
        const id = place.value;
        const size = this.objects.room[id].size();
        this.pays(size);
      }
      const before = this.contents(place);
      this.journal.push([place, before]);
    }
  }

  declare(this: Pinned<Evaluator>, environment: EnvironmentId, name: SemaAtom, value: ValuesValue): void {
    "use inline";
    this.noteWrite({ kind: PlaceKind.Variable, first: environment, second: name });
    this.environments.room[environment].variables.insert(name, value);
  }

  environmentOf(this: Pinned<Evaluator>, name: SemaAtom): EnvironmentId | null {
    let environment: EnvironmentId | null = this.current;
    for (;;) {
      if (environment === null) break;
      const it: Pinned<Environment> = this.environments.room[environment];
      if (it.variables.has(name)) return environment;
      environment = it.parent;
    }
    return null;
  }

  functionEnvironment(this: Pinned<Evaluator>): EnvironmentId {
    "use inline";
    let at: EnvironmentId = this.current;
    while (!this.environments.room[at].isOfFunction) at = this.environments.room[at].parent ?? 0;
    return at;
  }

  enterBlock(this: Pinned<Evaluator>): EnvironmentId {
    const outer = this.current;
    this.environments.push(new Environment(outer, false, HashMap.default2(OfU32)));
    this.current = this.environments.length - 1;
    return outer;
  }

  read(this: Pinned<Evaluator>, name: SemaAtom): ValuesValue {
    const environment = this.environmentOf(name);
    if (environment !== null) {
      if (environment === 0) {
        const import_ = this.imports.lookUp(name);
        if (import_ !== undefined) {
          this.noteImport(import_);
        }
      }
      const value = this.environments.room[environment].variables.get(name);
      return value !== null ? cloneValuesValue(value) : { kind: ValuesValueKind.Unknown };
    }
    const bytes = this.atoms.bytes(name);
    if (isText(bytes, "undefined")) return { kind: ValuesValueKind.Undefined };
    if (isText(bytes, "NaN")) return { kind: ValuesValueKind.Number, value: floatOf(0x7ff8000000000000n) };
    if (isText(bytes, "Infinity")) return { kind: ValuesValueKind.Number, value: floatOf(0x7ff0000000000000n) };
    if (isText(bytes, "Object")) return { kind: ValuesValueKind.Global, value: Global.Object };
    if (isText(bytes, "Array")) return { kind: ValuesValueKind.Global, value: Global.Array };
    if (isText(bytes, "Date")) return { kind: ValuesValueKind.Global, value: Global.Date };
    if (isText(bytes, "Number")) return { kind: ValuesValueKind.Global, value: Global.Number };
    if (isText(bytes, "String")) return { kind: ValuesValueKind.Global, value: Global.String };
    if (isText(bytes, "RegExp")) return { kind: ValuesValueKind.Global, value: Global.RegExp };
    if (isText(bytes, "URL")) return { kind: ValuesValueKind.Global, value: Global.Url };
    return { kind: ValuesValueKind.Unknown };
  }

  noteImport(this: Pinned<Evaluator>, name: ImportedName): void {
    const isValue = atomIsSome(name.export_) || atomIsSome(name.member);
    if (isValue) {
      if (!this.importedConstants.has(name)) {
        this.unknownImports.insert(name);
      }
    }
  }

  importedMember(this: Pinned<Evaluator>, holder: ExprId, member: SemaAtom): ValuesValue | null {
    const hir = this.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, holder)].kind;
    if (kind.kind !== ExprKindTag.Ident) return null;
    const local = kind.value;
    const holder2 = this.imports.lookUp(local);
    if (holder2 === undefined) return null;
    if (this.environmentOf(local) !== 0) return null;
    if (this.importedConstants.has(holder2)) return null;
    const name = new ImportedName(holder2.import_, holder2.export_, member);
    this.noteImport(name);
    const equals = this.importedConstants.lookUp(name);
    return equals !== undefined ? cloneValuesValue(equals) : null;
  }

  assign(this: Pinned<Evaluator>, name: SemaAtom, value: ValuesValue): void {
    "use inline";
    const environment = this.environmentOf(name) ?? GLOBAL_ENVIRONMENT;
    this.declare(environment, name, value);
  }

  changeObject(this: Pinned<Evaluator>, id: ObjectId, change: (a: Pinned<ValuesObject>) => void): void {
    "use inline";
    this.noteWrite({ kind: PlaceKind.Object, value: id });
    change(this.objects.room[id]);
  }

  runAlternatives(this: Pinned<Evaluator>, alternatives: Lasting<Alternative[]>): [Completion, ValuesValue] {
    const first = this.journal.length;
    this.alternatives = (this.alternatives + 1) >>> 0;
    const results = pinned(new Vec<[Completion, ValuesValue, Pinned<HashMap<Place, Contents, typeof OfEvaluatorPlace>>]>());
    for (const alternative of alternatives) {
      let completion: Completion;
      let value: ValuesValue;
      switch (alternative.kind) {
        case AlternativeKind.Nothing:
          completion = { kind: CompletionKind.Normal };
          value = { kind: ValuesValueKind.Undefined };
          break;
        case AlternativeKind.Statement: {
          const statement = alternative.value;
          completion = this.statement(statement);
          value = { kind: ValuesValueKind.Undefined };
          break;
        }
        case AlternativeKind.Statements:
          completion = this.statements(alternative.value);
          value = { kind: ValuesValueKind.Undefined };
          break;
        case AlternativeKind.Expression: {
          const expression = alternative.value;
          completion = { kind: CompletionKind.Normal };
          value = this.expression(expression);
          break;
        }
        case AlternativeKind.Iteration: {
          const { first: body, second: update } = alternative;
          const completion2 = this.statement(body);
          if (exprIdIsSome(update)) this.expression(update);
          completion = completion2;
          value = { kind: ValuesValueKind.Undefined };
          break;
        }
      }
      const map = pinned(HashMap.default2<Place, Contents, typeof OfEvaluatorPlace>(OfEvaluatorPlace));
      for (let i = first; i < this.journal.length; i++) {
        const place = this.journal.room[i][0];
        const v = this.contents(place);
        map.insert(place, v);
      }
      while (this.journal.length > first) {
        if (this.journal.length === 0) break;
        const [place, before] = this.journal.pop();
        this.restore(place, before);
      }
      results.push([completion, value, map]);
    }
    this.alternatives = (this.alternatives - 1) >>> 0;
    const some = results.all().some(x => x[0].kind === CompletionKind.Normal);
    const completion: Completion = some
      ? { kind: CompletionKind.Normal }
      : results.length > 0
        ? results.room[0][0]
        : { kind: CompletionKind.Normal };
    results.retain(it => equalsCompletion(it[0], completion));
    const completions = results.all();
    const set = pinned(HashSet.default2<Place, typeof OfEvaluatorPlace>(OfEvaluatorPlace));
    for (const part of completions) {
      const iterator: Pinned<Keys<Place, Contents, Contents>> = new Keys<Place, Contents, Contents>(part[2].iter<Contents, Contents>());
      for (let value = iterator.next(); value !== null; value = iterator.next()) set.insert(value);
    }
    reversePart(set.all.room, 0, set.all.length);
    const iterator: Pinned<IntoIter<Place>> = new IntoIter<Place>(set.all.moved());
    while (iterator.reversed.length > 0) {
      const place = iterator.reversed.pop();
      const finals = (result: [Completion, ValuesValue, Pinned<HashMap<Place, Contents, typeof OfEvaluatorPlace>>]): Contents => {
        const placesEqualsEvaluatorPlace = result[2].lookUp(place);
        const written = placesEqualsEvaluatorPlace !== undefined ? cloneContents(placesEqualsEvaluatorPlace) : null;
        return written ?? this.contents(place);
      };
      const completions = results.all();
      const vec = pinned(new Vec<Contents>());
      vec.reserve(completions.length);
      for (const completion of completions) vec.push(finals(completion));
      let contentss = vec.all();
      const left = contentss;
      if (left.length > 0) contentss = subarray(left, 1);
      if (left.length === 0) continue;
      const merged = left[0];
      let sum = merged;
      for (const item of contentss) sum = merge(sum, item);
      this.noteWrite(place);
      this.restore(place, sum);
    }
    const resultsCompletions = results.all();
    const list = pinned(vecOf(resultsCompletions));
    let left = list.all();
    let found: ValuesValue | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      found = left2[0][1];
      break;
    }
    const first2 = found ?? { kind: ValuesValueKind.Undefined };
    let holds: boolean = true;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      if (!equalsValuesValue(left2[0][1], first2)) {
        holds = false;
        break;
      }
    }
    const value: ValuesValue = holds ? first2 : { kind: ValuesValueKind.Unknown };
    return [completion, value];
  }

  run(
    this: Pinned<Evaluator>,
    function_: FnId,
    around: EnvironmentId,
    args: Lasting<ValuesValue[]>,
    receiver: ValuesValue,
  ): [EnvironmentId, ValuesValue] {
    const hir = this.hir;
    const func = hir.fns[function_];
    const returned = this.returned;
    this.returned = null as ValuesValue | null;
    const outer = this.current;
    const funcReceiver = func.kind === FnKind.Arrow ? cloneValuesValue(this.receiver) : receiver;
    const outerReceiver = this.receiver;
    this.receiver = funcReceiver;
    this.entered.insert(function_);
    this.environments.push(new Environment(around, true, HashMap.default2(OfU32)));
    const own = this.environments.length - 1;
    this.current = own;
    if (func.name !== ATOM_NONE && func.name !== empty) {
      this.declare(own, func.name, { kind: ValuesValueKind.Function, first: function_, second: around });
    }
    const namesArguments = KNOWN_arguments;
    this.declare(own, namesArguments, { kind: ValuesValueKind.Unknown });
    const from = func.params.start;
    const end = (func.params.start + func.params.len) >>> 0;
    const count = end - from;
    for (let index = 0; index < count; index++) {
      const param = paramIdFrom(from + index);
      const param2 = hir.params[param];
      if ((param2.flags & FLAGS_REST) !== 0) {
        const x = args.length === 0;
        const rest: ValuesValue = x
          ? { kind: ValuesValueKind.Unknown }
          : this.createArray(vecOf((index <= args.length ? subarray(args, index) : []).map(x => cloneValuesValue(x))));
        this.withBind(param2.pat, rest, null);
        break;
      }
      const given: ValuesValue =
        index < args.length
          ? cloneValuesValue(args[index])
          : !(index < args.length) && args.length === 0
            ? { kind: ValuesValueKind.Unknown }
            : { kind: ValuesValueKind.Undefined };
      const x = given.kind === ValuesValueKind.Undefined && exprIdIsSome(param2.default_);
      const value: ValuesValue = x ? this.expression(param2.default_) : given;
      this.withBind(param2.pat, value, null);
    }
    const body = func.body;
    let result: ValuesValue;
    switch (body.kind) {
      case FnBodyKind.None:
        result = { kind: ValuesValueKind.Unknown };
        break;
      case FnBodyKind.Expr: {
        const expression = body.value;
        result = this.expression(expression);
        break;
      }
      case FnBodyKind.Block: {
        const body2 = body.value;
        this.hoist(body2);
        const completion = this.statements(body2);
        const returned = this.returned;
        this.returned = null as ValuesValue | null;
        if (completion.kind === CompletionKind.Return && returned !== null) result = returned;
        else if (completion.kind === CompletionKind.Normal && returned === null) result = { kind: ValuesValueKind.Undefined };
        else result = { kind: ValuesValueKind.Unknown };
        break;
      }
    }
    this.current = outer;
    this.returned = returned;
    this.receiver = outerReceiver;
    return [own, result];
  }

  callFunction(
    this: Pinned<Evaluator>,
    function_: FnId,
    around: EnvironmentId,
    args: Lasting<ValuesValue[]>,
    receiver: ValuesValue,
  ): ValuesValue {
    const func = this.hir.fns[function_];
    if ((func.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0) return { kind: ValuesValueKind.Unknown };
    const isInstance = receiver.kind === ValuesValueKind.Object && this.objects.room[receiver.value].constructor_ !== null;
    if (args.length !== 0 && !isInstance && !args.some(x => valueIsKnown(x))) return { kind: ValuesValueKind.Unknown };
    const handed: Lasting<ValuesValue[]> = args.length === 0 ? [{ kind: ValuesValueKind.Undefined }] : args;
    if ((this.depth + 4) >>> 0 >= MAX_DEPTH || this.allowance === 0) return { kind: ValuesValueKind.Unknown };
    const share = Math.min(Math.max(Math.trunc(this.allowance / 4), 1), this.allowance);
    const rest = (this.allowance - share) >>> 0;
    this.allowance = share;
    this.repetitions = (this.repetitions + 1) >>> 0;
    this.depth = (this.depth + 4) >>> 0;
    const result = this.run(function_, around, handed, receiver)[1];
    this.depth = (this.depth - 4) >>> 0;
    this.repetitions = (this.repetitions - 1) >>> 0;
    const isExhausted = this.allowance === 0;
    this.allowance = (this.allowance + rest) >>> 0;
    if (isExhausted) return { kind: ValuesValueKind.Unknown };
    return result;
  }

  callValue(this: Pinned<Evaluator>, callee: ValuesValue, args: Lasting<ValuesValue[]>, receiver: ValuesValue): ValuesValue {
    switch (callee.kind) {
      case ValuesValueKind.Function: {
        const { first: function_, second: around } = callee;
        return this.callFunction(function_, around, args, receiver);
      }
      case ValuesValueKind.Global:
        switch (callee.value) {
          case Global.String: {
            const value = args.length > 0 ? args[0] : null;
            if (value !== null && value.kind === ValuesValueKind.Function) {
              const source = this.textOf(value);
              return source !== null ? { kind: ValuesValueKind.String, value: source } : { kind: ValuesValueKind.Unknown };
            }
            if (value !== null) {
              const text = valueToText(value);
              return text !== null ? { kind: ValuesValueKind.String, value: text } : { kind: ValuesValueKind.Unknown };
            }
            return valueString(NOTHING);
          }
          case Global.RegExp:
            return this.createPattern(args);
          case Global.Array:
            return this.createArrayOf(vecOf(args.map(x => cloneValuesValue(x))));
          case Global.Require: {
            const module = args.length > 0 ? valueAsString(args[0]) : null;
            const module2 = module !== null ? globalOfModule(module.it.value) : null;
            return module2 !== null ? { kind: ValuesValueKind.Global, value: module2 } : { kind: ValuesValueKind.Unknown };
          }
          case Global.RequireResolve: {
            const item = args.length === 1 ? args[0] : null;
            if (args.length === 1 && item !== null && item.kind === ValuesValueKind.String) {
              const specifier = item.value;
              if (isRelative(specifier.it.value))
                return this.joinPath(Rc.of<Bytes, Bytes>(kept(parentDirectory(this.beside.path))), specifier.it.value);
            }
            return { kind: ValuesValueKind.Unknown };
          }
          case Global.ReadFileSync:
            return this.readFile(args);
          case Global.PathDirname: {
            const item = args.length === 1 ? args[0] : null;
            if (args.length === 1 && item !== null && item.kind === ValuesValueKind.Path) {
              const path = item.value;
              return { kind: ValuesValueKind.Path, value: Rc.of<Bytes, Bytes>(kept(parentDirectory(path.it.value))) };
            }
            return { kind: ValuesValueKind.Unknown };
          }
          case Global.PathJoin: {
            if (!(args.length > 0 && args[0].kind === ValuesValueKind.Path)) return { kind: ValuesValueKind.Unknown };
            const path = getValueOfValuesValue_2(args[0]);
            const rest = subarray(args, 1);
            let joined = Rc.another(path.it);
            for (const part of rest) {
              if (part.kind !== ValuesValueKind.String) return { kind: ValuesValueKind.Unknown };
              const part2 = part.value;
              const joinPath = this.joinPath(joined, part2.it.value);
              if (joinPath.kind === ValuesValueKind.Path) joined = joinPath.value;
              else return { kind: ValuesValueKind.Unknown };
            }
            return { kind: ValuesValueKind.Path, value: joined };
          }
          case Global.FileUrlToPath:
            if (args.length === 1 && args[0].kind === ValuesValueKind.Path) {
              const path = args[0];
              return cloneValuesValue(path);
            }
            return { kind: ValuesValueKind.Unknown };
        }
        break;
      case ValuesValueKind.Evaluated:
        return this.create(ValuesObject.unseen());
    }
    return { kind: ValuesValueKind.Unknown };
  }

  joinPath(this: Pinned<Evaluator>, folder: Pinned<Rc<Bytes, Bytes>>, relative: Bytes): ValuesValue {
    if ((relative.length > 0 && relative[0] === ch("/")) || relative.length === 0) return { kind: ValuesValueKind.Unknown };
    const buffer = pinned(fromArgument(folder.it.value, relative));
    return { kind: ValuesValueKind.Path, value: Rc.of<Bytes, Bytes>(buffer.bytes()) };
  }

  readFile(this: Pinned<Evaluator>, args: Lasting<ValuesValue[]>): ValuesValue {
    const value = args.length > 0 ? args[0] : null;
    if (!(value !== null && value.kind === ValuesValueKind.Path)) return { kind: ValuesValueKind.Unknown };
    const path = value.value;
    const value2: ValuesValue | null = 1 < args.length ? args[1] : null;
    const encoding: ValuesValue =
      value2 !== null && value2.kind === ValuesValueKind.Object
        ? this.objects.room[value2.value].get(letters("encoding"))
        : value2 !== null
          ? cloneValuesValue(value2)
          : { kind: ValuesValueKind.Undefined };
    let isText2: boolean;
    if (encoding.kind === ValuesValueKind.Undefined || encoding.kind === ValuesValueKind.Null) {
      isText2 = false;
    } else {
      done2: {
        if (encoding.kind === ValuesValueKind.String) {
          const name = encoding.value;
          if (
            isText(name.it.value, "utf8") ||
            isText(name.it.value, "utf-8") ||
            isText(name.it.value, "UTF-8") ||
            isText(name.it.value, "UTF8")
          ) {
            isText2 = true;
            break done2;
          }
        }
        return { kind: ValuesValueKind.Unknown };
      }
    }
    const state = fxBuildHasherBuildHasher();
    state.writeUsize(path.it.value.length);
    state.write(path.it.value);
    const isSame2 = this.files.rows.places.find(state.finish(), i => isSame(this.files.rows.keys.room[i].it.value, path.it.value));
    let contents: Pinned<Rc<Bytes, Bytes>> | null;
    if (isSame2 !== null) {
      const contents2 = this.files.rows.values.room[isSame2];
      contents = contents2 !== null ? Rc.another(contents2.it) : null;
    } else {
      const contents2 = this.beside.readFile(path.it.value);
      let contents3: Pinned<Buf> | null;
      if (contents2 !== null) {
        const bytes = contents2.bytes();
        contents3 = isUtf8(bytes) ? contents2 : null;
      } else {
        contents3 = null;
      }
      const contents4 = contents3 !== null ? Rc.of<Bytes, Bytes>(contents3.bytes()) : null;
      const length = contents4 !== null ? contents4.it.value.length : 0;
      this.textAllowance += length * TEXT_PER_SOURCE;
      const x = 4 * length;
      const added = x <= 0xffffffff ? x : 0xffffffff;
      this.allowance = saturatingAddU32(this.allowance, added);
      this.files.insert_2(Rc.another(path.it), contents4 !== null ? Rc.another(contents4.it) : null);
      contents = contents4;
    }
    if (contents !== null && isText2) return { kind: ValuesValueKind.String, value: contents };
    if (contents !== null) return { kind: ValuesValueKind.Contents, value: contents };
    return { kind: ValuesValueKind.Unknown };
  }

  withHasOwnProperty(this: Pinned<Evaluator>, object: ValuesValue | null, key: ValuesValue | null): ValuesValue {
    if (!(object !== null && object.kind === ValuesValueKind.Object && key !== null && key.kind === ValuesValueKind.String)) {
      return { kind: ValuesValueKind.Unknown };
    }
    const id = object.value;
    const key2 = key.value;
    const keys = this.objects.room[id].keys();
    if (keys !== null) return { kind: ValuesValueKind.Boolean, value: keys.all().some(x => isSame(x.it.value, key2.it.value)) };
    return { kind: ValuesValueKind.Unknown };
  }

  createArrayOf(this: Pinned<Evaluator>, args: Pinned<Vec<ValuesValue>>): ValuesValue {
    const item = args.length === 1 ? args.room[0] : null;
    if (args.length === 1 && item !== null && item.kind === ValuesValueKind.Number) {
      const length = item.value;
      if (length >= 0 && length < 1024 && numberFract(+length) === 0) {
        const each: ValuesValue = { kind: ValuesValueKind.Undefined };
        return this.createArray(vecOf(madeTimes(usizeOfFloat(length), () => cloneValuesValue(each))));
      }
    }
    if (args.length === 1 && (args.room[0].kind === ValuesValueKind.Number || args.room[0].kind === ValuesValueKind.Unknown)) {
      return { kind: ValuesValueKind.Unknown };
    }
    return this.createArray(args);
  }

  createPattern(this: Pinned<Evaluator>, args: Lasting<ValuesValue[]>): ValuesValue {
    const source = args.length > 0 ? valueAsString(args[0]) : null;
    if (source === null) return { kind: ValuesValueKind.Unknown };
    const value: ValuesValue | null = 1 < args.length ? args[1] : null;
    let flags: Bytes;
    if (value === null || (value !== null && value.kind === ValuesValueKind.Undefined)) flags = NOTHING;
    else if (value !== null && value.kind === ValuesValueKind.String) flags = value.value.it.value;
    else return { kind: ValuesValueKind.Unknown };
    return patternOf(source.it.value, flags);
  }

  hoist(this: Pinned<Evaluator>, list: IdList<StmtId>): void {
    const hir = this.hir;
    const range = list.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      this.hoistVars(statement, 0);
    }
    this.hoistFunctions(list);
  }

  hoistFunctions(this: Pinned<Evaluator>, list: IdList<StmtId>): void {
    const hir = this.hir;
    const range = list.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.Fn) {
        const function_ = kind.value;
        if (hir.fns[function_].body.kind !== FnBodyKind.None) {
          const current = this.current;
          this.closures.insert(function_, current);
          this.ends.insert(function_, hir.stmts[statement].loc.end);
          this.declare(current, hir.fns[function_].name, { kind: ValuesValueKind.Function, first: function_, second: current });
        }
      }
    }
  }

  hoistVars(this: Pinned<Evaluator>, statement: StmtId, depth: u32): void {
    const hir = this.hir;
    if (stmtIdIsNone(statement) || depth > MAX_DEPTH || !this.pays(1)) return;
    const kind = hir.stmts[statement].kind;
    let left: StmtId;
    let body: StmtId;
    let body2: StmtId;
    arm2: {
      switch (kind.kind) {
        case StmtKindTag.Var: {
          const declarations = kind.value;
          const from = declarations.start;
          const end = (declarations.start + declarations.len) >>> 0;
          for (let i = from; i < end; i++) {
            const declaration = varDeclIdFrom(i);
            const declaration2 = hir.varDecls[declaration];
            if (declaration2.kind === VarKind.Var) {
              const kind = hir.pats[declaration2.pat].kind;
              if (kind.kind === PatKindTag.Ident) {
                const name = kind.value;
                const current = this.current;
                const variables = this.environments.room[current].variables;
                if (!variables.has(name)) {
                  this.declare(current, name, { kind: ValuesValueKind.Undefined });
                }
              }
            }
          }
          return;
        }
        case StmtKindTag.If: {
          const { yes, no } = kind;
          this.hoistVars(yes, (depth + 1) >>> 0);
          this.hoistVars(no, (depth + 1) >>> 0);
          return;
        }
        case StmtKindTag.For: {
          const { init, body } = kind;
          this.hoistVars(init, (depth + 1) >>> 0);
          this.hoistVars(body, (depth + 1) >>> 0);
          return;
        }
        case StmtKindTag.ForIn: {
          const { left: left2, body: body2 } = kind;
          left = left2;
          body = body2;
          break;
        }
        case StmtKindTag.ForOf: {
          const { left: left2, body: body2 } = kind;
          left = left2;
          body = body2;
          break;
        }
        case StmtKindTag.While:
          body2 = kind.body;
          break arm2;
        case StmtKindTag.DoWhile:
          body2 = kind.body;
          break arm2;
        case StmtKindTag.Labeled:
          body2 = kind.body;
          break arm2;
        case StmtKindTag.With:
          body2 = kind.body;
          break arm2;
        case StmtKindTag.Block: {
          const range = kind.value.range();
          const all = hir.ids;
          const [from, to] = range;
          for (let i = from; i < to; i++) {
            const statement = stmtIdFrom(all[i]);
            this.hoistVars(statement, (depth + 1) >>> 0);
          }
          return;
        }
        case StmtKindTag.Switch: {
          const cases = kind.cases;
          const from = cases.start;
          const end = (cases.start + cases.len) >>> 0;
          for (let i = from; i < end; i++) {
            const case_ = caseIdFrom(i);
            const range = hir.cases[case_].body.range();
            const all = hir.ids;
            const [rangeFrom, to] = range;
            for (let i2 = rangeFrom; i2 < to; i2++) {
              const statement = stmtIdFrom(all[i2]);
              this.hoistVars(statement, (depth + 1) >>> 0);
            }
          }
          return;
        }
        case StmtKindTag.Try: {
          const { block, handler, finalizer } = kind;
          this.hoistVars(block, (depth + 1) >>> 0);
          this.hoistVars(handler, (depth + 1) >>> 0);
          this.hoistVars(finalizer, (depth + 1) >>> 0);
          return;
        }
        default:
          return;
      }
      this.hoistVars(left, (depth + 1) >>> 0);
      this.hoistVars(body, (depth + 1) >>> 0);
      return;
    }
    this.hoistVars(body2, (depth + 1) >>> 0);
  }

  withBind(this: Pinned<Evaluator>, pat: PatId, value: ValuesValue, kind: VarKind | null): void {
    const hir = this.hir;
    const kind2 = hir.pats[pat].kind;
    switch (kind2.kind) {
      case PatKindTag.Missing:
        return;
      case PatKindTag.Ident: {
        const name = kind2.value;
        const environment = kind !== null && kind === VarKind.Var ? this.functionEnvironment() : this.current;
        this.declare(environment, name, value);
        return;
      }
      case PatKindTag.Object: {
        const props = kind2.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i = from; i < end; i++) {
          const prop = patPropIdFrom(i);
          const prop2 = hir.patProps[prop];
          const key = prop2.key;
          const own: ValuesValue =
            key.kind === PropKeyKind.Name && !prop2.isRest
              ? this.property(value, this.atoms.bytes(key.value))
              : { kind: ValuesValueKind.Unknown };
          const x = own.kind === ValuesValueKind.Undefined && exprIdIsSome(prop2.default_);
          const own2: ValuesValue = x ? this.expression(prop2.default_) : own;
          this.withBind(prop2.value, own2, kind);
        }
        return;
      }
      case PatKindTag.Array: {
        const elems = kind2.value;
        const elements = this.elementsOf(value);
        const from = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        const count = end - from;
        for (let index = 0; index < count; index++) {
          const elem = patElemIdFrom(from + index);
          const elem2 = hir.patElems[elem];
          if (patIdIsNone(elem2.pat)) continue;
          let own: ValuesValue;
          if (elements !== null && elem2.isRest) {
            const rest = vecOf(
              (index <= elements.length ? subarray(elements.room, index, elements.length) : []).map(x => cloneValuesValue(x)),
            );
            own = this.createArray(rest);
          } else if (elements !== null) {
            own = index < elements.length ? cloneValuesValue(elements.room[index]) : { kind: ValuesValueKind.Undefined };
          } else {
            own = { kind: ValuesValueKind.Unknown };
          }
          const x = own.kind === ValuesValueKind.Undefined && exprIdIsSome(elem2.default_);
          const own2 = x ? this.expression(elem2.default_) : own;
          this.withBind(elem2.pat, own2, kind);
        }
        return;
      }
    }
  }

  statements(this: Pinned<Evaluator>, list: IdList<StmtId>): Completion {
    const hir = this.hir;
    const range = list.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const completion = this.statement(statement);
      if (completion.kind !== CompletionKind.Normal) return completion;
    }
    return { kind: CompletionKind.Normal };
  }

  block(this: Pinned<Evaluator>, list: IdList<StmtId>): Completion {
    const hir = this.hir;
    const range = list.range();
    const all = hir.ids;
    const [from, to] = range;
    const hasOwnNames = anyFrom(from, to, i => {
      const statement = stmtIdFrom(all[i]);
      const kind = hir.stmts[statement].kind;
      return kind.kind === StmtKindTag.Var || kind.kind === StmtKindTag.Fn || kind.kind === StmtKindTag.Class;
    });
    if (!hasOwnNames) return this.statements(list);
    const outer = this.enterBlock();
    this.hoistFunctions(list);
    const completion = this.statements(list);
    this.current = outer;
    return completion;
  }

  statement(this: Pinned<Evaluator>, statement: StmtId): Completion {
    if (stmtIdIsNone(statement)) return { kind: CompletionKind.Normal };
    if (this.depth >= MAX_DEPTH || !this.pays(1)) return { kind: CompletionKind.Throw };
    this.depth = (this.depth + 1) >>> 0;
    const completion = this.statementOfKind(statement);
    this.depth = (this.depth - 1) >>> 0;
    return completion;
  }

  statementOfKind(this: Pinned<Evaluator>, statement: StmtId): Completion {
    const hir = this.hir;
    const kind = hir.stmts[statement].kind;
    switch (kind.kind) {
      case StmtKindTag.Expr: {
        const expression = kind.value;
        this.expression(expression);
        return { kind: CompletionKind.Normal };
      }
      case StmtKindTag.ExportDefault: {
        const expression = kind.value;
        this.expression(expression);
        return { kind: CompletionKind.Normal };
      }
      case StmtKindTag.Var: {
        const declarations = kind.value;
        const from = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        for (let i = from; i < end; i++) {
          const declaration = varDeclIdFrom(i);
          const declaration2 = hir.varDecls[declaration];
          if (exprIdIsNone(declaration2.init)) {
            if (declaration2.kind !== VarKind.Var) this.withBind(declaration2.pat, { kind: ValuesValueKind.Undefined }, declaration2.kind);
            continue;
          }
          const value = this.expression(declaration2.init);
          this.withBind(declaration2.pat, value, declaration2.kind);
        }
        return { kind: CompletionKind.Normal };
      }
      case StmtKindTag.Class: {
        const class_ = kind.value;
        const name = hir.classes[class_].name;
        this.declare(this.current, name, this.class(class_));
        return { kind: CompletionKind.Normal };
      }
      case StmtKindTag.Return: {
        const expression = kind.value;
        const value: ValuesValue = exprIdIsSome(expression) ? this.expression(expression) : { kind: ValuesValueKind.Undefined };
        const earlier = this.returned;
        this.returned = null as ValuesValue | null;
        this.returned = earlier !== null && !equalsValuesValue(earlier, value) ? { kind: ValuesValueKind.Unknown } : value;
        return { kind: CompletionKind.Return };
      }
      case StmtKindTag.Throw: {
        const expression = kind.value;
        this.expression(expression);
        return { kind: CompletionKind.Throw };
      }
      case StmtKindTag.Break: {
        const label = kind.value;
        return { kind: CompletionKind.Break, value: label };
      }
      case StmtKindTag.Continue: {
        const label = kind.value;
        return { kind: CompletionKind.Continue, value: label };
      }
      case StmtKindTag.Block:
        return this.block(kind.value);
      case StmtKindTag.If: {
        const { test, yes, no } = kind;
        const boolean2 = valueToBoolean(this.expression(test));
        if (boolean2 !== null && boolean2) return this.statement(yes);
        if (boolean2 !== null && !boolean2) return this.statement(no);
        const no2: Alternative = stmtIdIsSome(no) ? { kind: AlternativeKind.Statement, value: no } : { kind: AlternativeKind.Nothing };
        return this.runAlternatives([{ kind: AlternativeKind.Statement, value: yes }, no2])[0];
      }
      case StmtKindTag.Labeled: {
        const label = kind.label;
        const completion = this.statement(kind.body);
        if (completion.kind === CompletionKind.Break && completion.value === label) return { kind: CompletionKind.Normal };
        return completion;
      }
      case StmtKindTag.For: {
        const { init, test, update, body } = kind;
        const outer = this.enterBlock();
        this.statement(init);
        const completion = this.repeat(test, body, update, true);
        this.current = outer;
        return completion;
      }
      case StmtKindTag.While:
        return this.repeat(kind.test, kind.body, EXPR_ID_NONE, true);
      case StmtKindTag.DoWhile: {
        const body = kind.body;
        return this.repeat(kind.test, body, EXPR_ID_NONE, false);
      }
      case StmtKindTag.ForOf: {
        const { left, expr, body } = kind;
        const iterated = this.expression(expr);
        const values = this.elementsOf(iterated);
        return this.forEach(left, values, body);
      }
      case StmtKindTag.ForIn: {
        const { left, expr, body } = kind;
        const expression = this.expression(expr);
        const keys: Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>> | null =
          expression.kind === ValuesValueKind.Object
            ? this.objects.room[expression.value].keys()
            : expression.kind === ValuesValueKind.Undefined || expression.kind === ValuesValueKind.Null
              ? new Vec<Pinned<Rc<Bytes, Bytes>>>()
              : null;
        let values: Pinned<Vec<ValuesValue>> | null;
        if (keys !== null) {
          const all = keys.all();
          const vec = pinned(new Vec<ValuesValue>());
          vec.reserve(all.length);
          for (const item of all) vec.push({ kind: ValuesValueKind.String, value: item });
          values = vec;
        } else {
          values = null;
        }
        return this.forEach(left, values, body);
      }
      case StmtKindTag.Switch: {
        const { expr, cases } = kind;
        const other = this.expression(expr);
        let first: usize | null = null;
        const from = cases.start;
        const end = (cases.start + cases.len) >>> 0;
        const count = end - from;
        for (let index = 0; index < count; index++) {
          const case_ = caseIdFrom(from + index);
          const test = hir.cases[case_].test;
          if (exprIdIsNone(test)) continue;
          const candidate = this.expression(test);
          const identical = valueIsIdentical(candidate, other);
          if (identical !== null && identical) {
            first = index as usize | null;
            break;
          }
          if (!(identical !== null && !identical)) {
            const fromStart = cases.start;
            const end = (cases.start + cases.len) >>> 0;
            for (let i = fromStart; i < end; i++) {
              const case2 = caseIdFrom(i);
              const body: Alternative = { kind: AlternativeKind.Statements, value: hir.cases[case2].body };
              this.runAlternatives([body, { kind: AlternativeKind.Nothing }]);
            }
            return { kind: CompletionKind.Normal };
          }
        }
        let first2: usize | null;
        if (first !== null) {
          first2 = first;
        } else {
          const fromStart = cases.start;
          const end = (cases.start + cases.len) >>> 0;
          first2 = positionFrom(fromStart, end, i => exprIdIsNone(hir.cases[caseIdFrom(i)].test));
        }
        const fromStart = cases.start;
        const end2 = (cases.start + cases.len) >>> 0;
        const from2 = fromStart + (first2 ?? USIZE_MAX);
        for (let i = from2; i < end2; i++) {
          const case_ = caseIdFrom(i);
          const completion = this.statements(hir.cases[case_].body);
          if (completion.kind !== CompletionKind.Normal) {
            if (completion.kind === CompletionKind.Break && completion.value === 240) return { kind: CompletionKind.Normal };
            return completion;
          }
        }
        return { kind: CompletionKind.Normal };
      }
      case StmtKindTag.Try: {
        const { block, handler, finalizer } = kind;
        const completion2 = this.statement(block);
        const completion: Completion =
          completion2.kind === CompletionKind.Throw && stmtIdIsSome(handler) ? { kind: CompletionKind.Normal } : completion2;
        if (stmtIdIsSome(handler)) {
          const handler2: Alternative = { kind: AlternativeKind.Statement, value: handler };
          this.runAlternatives([{ kind: AlternativeKind.Nothing }, handler2]);
        }
        const completion3 = this.statement(finalizer);
        if (completion3.kind === CompletionKind.Normal) return completion;
        return completion3;
      }
      default:
        return { kind: CompletionKind.Normal };
    }
  }

  repeat(this: Pinned<Evaluator>, test: ExprId, body: StmtId, update: ExprId, testsFirst: boolean): Completion {
    this.repetitions = (this.repetitions + 1) >>> 0;
    let isTested = testsFirst;
    let completion: Completion;
    for (;;) {
      if (!this.pays(1)) {
        completion = { kind: CompletionKind.Throw };
        break;
      }
      const old = isTested;
      isTested = true;
      if (old && exprIdIsSome(test)) {
        const boolean2 = valueToBoolean(this.expression(test));
        if (!(boolean2 !== null && boolean2)) {
          if (boolean2 !== null && !boolean2) {
            completion = { kind: CompletionKind.Normal };
            break;
          }
          const iteration: Alternative = { kind: AlternativeKind.Iteration, first: body, second: update };
          this.runAlternatives([{ kind: AlternativeKind.Nothing }, iteration]);
          completion = { kind: CompletionKind.Normal };
          break;
        }
      }
      const completion2 = this.statement(body);
      if (!(completion2.kind === CompletionKind.Normal || (completion2.kind === CompletionKind.Continue && completion2.value === 240))) {
        if (completion2.kind === CompletionKind.Break && completion2.value === 240) {
          completion = { kind: CompletionKind.Normal };
          break;
        }
        completion = completion2;
        break;
      }
      if (exprIdIsSome(update)) this.expression(update);
    }
    this.repetitions = (this.repetitions - 1) >>> 0;
    return completion;
  }

  forEach(this: Pinned<Evaluator>, left: StmtId, values: Pinned<Vec<ValuesValue>> | null, body: StmtId): Completion {
    if (values === null) {
      const outer = this.enterBlock();
      this.bindLeft(left, { kind: ValuesValueKind.Unknown });
      const iteration: Alternative = { kind: AlternativeKind.Statement, value: body };
      this.runAlternatives([{ kind: AlternativeKind.Nothing }, iteration]);
      this.current = outer;
      return { kind: CompletionKind.Normal };
    }
    this.repetitions = (this.repetitions + 1) >>> 0;
    let result: Completion = { kind: CompletionKind.Normal };
    for (const value of values.all()) {
      const outer = this.enterBlock();
      this.bindLeft(left, value);
      const completion = this.statement(body);
      this.current = outer;
      if (!(completion.kind === CompletionKind.Normal || (completion.kind === CompletionKind.Continue && completion.value === 240))) {
        if (completion.kind === CompletionKind.Break && completion.value === 240) break;
        result = completion as Completion;
        break;
      }
    }
    this.repetitions = (this.repetitions - 1) >>> 0;
    return result;
  }

  bindLeft(this: Pinned<Evaluator>, left: StmtId, value: ValuesValue): void {
    const hir = this.hir;
    const kind = hir.stmts[left].kind;
    if (kind.kind === StmtKindTag.Var) {
      const declarations = kind.value;
      const from = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      for (let i = from; i < end; i++) {
        const declaration = varDeclIdFrom(i);
        const declaration2 = hir.varDecls[declaration];
        this.withBind(declaration2.pat, cloneValuesValue(value), declaration2.kind);
      }
      return;
    }
    if (kind.kind === StmtKindTag.Expr) {
      const target = kind.value;
      this.store(target, value);
    }
  }

  expression(this: Pinned<Evaluator>, expression: ExprId): ValuesValue {
    if (exprIdIsNone(expression) || this.depth >= MAX_DEPTH || !this.pays(1)) return { kind: ValuesValueKind.Unknown };
    this.depth = (this.depth + 1) >>> 0;
    const value = this.expressionOfKind(fileInSkipTypeAssertions(this.hir, expression));
    this.depth = (this.depth - 1) >>> 0;
    return value;
  }

  expressionOfKind(this: Pinned<Evaluator>, expression: ExprId): ValuesValue {
    const hir = this.hir;
    const kind = hir.exprs[expression].kind;
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const name = kind.value;
        return this.read(name);
      }
      case ExprKindTag.This:
        return cloneValuesValue(this.receiver);
      case ExprKindTag.Class: {
        const class_ = kind.value;
        return this.class(class_);
      }
      case ExprKindTag.Null:
        return { kind: ValuesValueKind.Null };
      case ExprKindTag.True:
        return { kind: ValuesValueKind.Boolean, value: true };
      case ExprKindTag.False:
        return { kind: ValuesValueKind.Boolean, value: false };
      case ExprKindTag.Number: {
        const number = kind.value;
        return { kind: ValuesValueKind.Number, value: hir.numbers[number] };
      }
      case ExprKindTag.String: {
        const text = kind.value;
        const text2 = this.atoms.bytes(text);
        if (this.pays(Math.trunc(text2.length / 16))) return valueString(text2);
        return { kind: ValuesValueKind.Unknown };
      }
      case ExprKindTag.Regex: {
        const { pattern, flags } = kind;
        return patternOf(this.atoms.bytes(pattern), this.atoms.bytes(flags));
      }
      case ExprKindTag.Template: {
        const exprs = kind.exprs;
        const range = fileInTemplateTexts(hir, exprs).range();
        const all = hir.ids;
        const [from, to] = range;
        const vec: Pinned<Vec<SemaAtom>> = new Vec<u32>();
        vec.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) vec.push(atomFrom(all[i]));
        let texts = vec.all();
        const joined = pinned(new Buf());
        let isKnown2: boolean = true;
        let path: Pinned<Rc<Bytes, Bytes>> | null = null;
        const left = texts;
        if (left.length > 0) texts = subarray(left, 1);
        const bytes = left.length > 0 ? this.atoms.bytes(left[0]) : OF_TEXT_TABLE;
        joined.add(bytes);
        const exprsRange = exprs.range();
        const ids = hir.ids;
        const [exprsRangeFrom, exprsRangeTo] = exprsRange;
        for (let i = exprsRangeFrom; i < exprsRangeTo; i++) {
          const substitution = exprIdFrom(ids[i]);
          const value = this.expression(substitution);
          if (value.kind === ValuesValueKind.Path && joined.length === 0 && path === null) {
            path = value.value;
          } else if (!isKnown2 || !valueIsKnown(value)) {
            isKnown2 = false;
          } else {
            const text = this.textOf(value);
            if (text !== null) joined.add(text.it.value);
            else isKnown2 = false;
          }
          const left = texts;
          if (left.length > 0) texts = subarray(left, 1);
          const bytes = left.length > 0 ? this.atoms.bytes(left[0]) : OF_TEXT_TABLE;
          joined.add(bytes);
        }
        if (!isKnown2) return { kind: ValuesValueKind.Unknown };
        if (path !== null) return appendToPath(path.it.value, joined.bytes());
        return this.string(joined);
      }
      case ExprKindTag.ImportMeta:
        return { kind: ValuesValueKind.Global, value: Global.ImportMeta };
      case ExprKindTag.Array: {
        const list = kind.value;
        const array = ValuesObject.array(new Vec<ValuesValue>());
        const range = list.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const element = exprIdFrom(all[i]);
          const kind = hir.exprs[element].kind;
          if (kind.kind === ExprKindTag.Spread) {
            const operand = kind.value;
            const elements = this.elementsOf(this.expression(operand));
            if (elements !== null) array.elements.add(elements.all());
            else array.isOpen = true;
          } else if (kind.kind === ExprKindTag.Missing) {
            array.elements.push({ kind: ValuesValueKind.Undefined });
          } else {
            const value = this.expression(element);
            array.elements.push(value);
          }
        }
        return this.create(array);
      }
      case ExprKindTag.Object: {
        const props = kind.value;
        const object = ValuesObject.default();
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i = from; i < end; i++) {
          const prop = propIdFrom(i);
          const prop2 = hir.props[prop];
          switch (prop2.kind) {
            case PropKind.Spread: {
              const value = this.expression(prop2.value);
              const keys = value.kind === ValuesValueKind.Object ? this.objects.room[value.value].keys() : null;
              if (keys !== null) {
                for (const key of keys.all()) {
                  const property = this.property(value, key.it.value);
                  object.set(key.it.value, property);
                }
              } else {
                object.isOpen = true;
              }
              continue;
            }
            case PropKind.Getter:
            case PropKind.Setter:
              this.expression(prop2.value);
              object.isOpen = true;
              continue;
            default:
              break;
          }
          const key2 = prop2.key;
          let key: Pinned<Rc<Bytes, Bytes>> | null;
          switch (key2.kind) {
            case PropKeyKind.Name: {
              const name = key2.value;
              key = Rc.of<Bytes, Bytes>(kept(this.atoms.bytes(name)));
              break;
            }
            case PropKeyKind.Computed: {
              const key3 = key2.value;
              const key4 = this.expression(key3);
              key = this.textOf(key4);
              break;
            }
            case PropKeyKind.None:
            case PropKeyKind.Private:
              key = null;
              break;
          }
          const value = this.expression(prop2.value);
          if (key !== null) object.set(key.it.value, value);
          else object.isOpen = true;
        }
        return this.create(object);
      }
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        const current = this.current;
        this.closures.insert(function_, current);
        this.ends.insert(function_, hir.exprs[expression].end);
        return { kind: ValuesValueKind.Function, first: function_, second: current };
      }
      case ExprKindTag.Dot: {
        const { obj, name } = kind;
        const object = this.expression(obj);
        return this.importedMember(obj, name) ?? this.property(object, this.atoms.bytes(name));
      }
      case ExprKindTag.Index: {
        const { obj, index } = kind;
        const object = this.expression(obj);
        const index2 = this.expression(index);
        const key = this.textOf(index2);
        if (key !== null) return this.importedMember(obj, this.atoms.intern(key.it.value)) ?? this.property(object, key.it.value);
        return { kind: ValuesValueKind.Unknown };
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        return this.withCall(call, hir.calls[call]);
      }
      case ExprKindTag.New: {
        const call = kind.value;
        if (this.callsOfFunction.has(call)) return this.evaluateFunction(call);
        const call2 = kind.value;
        const callee = this.expression(hir.calls[call2].callee);
        const args = this.withArguments(hir.calls[call2]);
        if (callee.kind === ValuesValueKind.Global && callee.value === Global.RegExp && args !== null)
          return this.createPattern(args.all());
        if (callee.kind === ValuesValueKind.Global && callee.value === Global.Array && args !== null) return this.createArrayOf(args);
        if (callee.kind === ValuesValueKind.Global && callee.value === Global.Url && args !== null) {
          const item = args.length === 2 ? args.room[0] : null;
          const argsItem = args.length === 2 ? args.room[1] : null;
          if (
            args.length === 2 &&
            item !== null &&
            item.kind === ValuesValueKind.String &&
            argsItem !== null &&
            argsItem.kind === ValuesValueKind.Path
          ) {
            const relative = item.value;
            const path = argsItem.value;
            if (isRelative(relative.it.value))
              return this.joinPath(Rc.of<Bytes, Bytes>(kept(parentDirectory(path.it.value))), relative.it.value);
          }
          return { kind: ValuesValueKind.Unknown };
        }
        if (callee.kind === ValuesValueKind.Evaluated && args !== null) return this.create(ValuesObject.unseen());
        if (callee.kind === ValuesValueKind.Function && args !== null) {
          const { first: function_, second: around } = callee;
          if (this.hasEvaluatingMethods(function_)) return this.construct(function_, around, args.all());
        }
        return { kind: ValuesValueKind.Unknown };
      }
      case ExprKindTag.Unary:
        return this.unary(kind.op, kind.operand);
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Add) return this.addition(expression);
        return this.binary(kind.op, kind.left, kind.right);
      case ExprKindTag.Assign: {
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        return this.assignment(op, kind.target, kind.value);
      }
      case ExprKindTag.Cond: {
        const test = kind.test;
        const branches2 = fileInBranches(hir, kind.branches);
        const boolean2 = valueToBoolean(this.expression(test));
        if (boolean2 !== null && boolean2) return this.expression(branches2.yes);
        if (boolean2 !== null && !boolean2) return this.expression(branches2.no);
        const yes: Alternative = { kind: AlternativeKind.Expression, value: branches2.yes };
        const no: Alternative = { kind: AlternativeKind.Expression, value: branches2.no };
        return this.runAlternatives([yes, no])[1];
      }
      case ExprKindTag.Await: {
        const operand = kind.value;
        this.expression(operand);
        return { kind: ValuesValueKind.Unknown };
      }
      case ExprKindTag.Spread: {
        const operand = kind.value;
        this.expression(operand);
        return { kind: ValuesValueKind.Unknown };
      }
      default:
        return { kind: ValuesValueKind.Unknown };
    }
  }

  textOf(this: Pinned<Evaluator>, value: ValuesValue): Pinned<Rc<Bytes, Bytes>> | null {
    "use inline";
    if (value.kind === ValuesValueKind.Object) return this.join(value, letters(","));
    if (value.kind === ValuesValueKind.Function) {
      const function_ = value.first;
      return this.sourceOf(function_);
    }
    return valueToText(value);
  }

  sourceOf(this: Pinned<Evaluator>, function_: FnId): Pinned<Rc<Bytes, Bytes>> | null {
    const hir = this.hir;
    const end = this.ends.lookUp(function_);
    if (end === undefined) return null;
    if (!hir.isJs) return null;
    const all = cowDeref_U8s(hir.text);
    const from = hir.fns[function_].textStart;
    if (!(from <= end && end <= all.length)) return null;
    const source = all.subarray(from, end);
    const string2 = this.string(Buf.of(source));
    if (string2.kind === ValuesValueKind.String) return string2.value;
    return null;
  }

  join(this: Pinned<Evaluator>, array: ValuesValue, separator: Bytes): Pinned<Rc<Bytes, Bytes>> | null {
    if (array.kind !== ValuesValueKind.Object) return null;
    const elements = this.elementsOf(array);
    if (elements === null) return null;
    const joined = pinned(new Buf());
    const all = elements.all();
    for (let index = 0; index < all.length; index++) {
      const element = all[index];
      if (index > 0) joined.add(separator);
      if (!(element.kind === ValuesValueKind.Undefined || element.kind === ValuesValueKind.Null)) {
        const text = valueToText(element);
        if (text === null) return null;
        joined.add(text.it.value);
      }
    }
    const string2 = this.string(joined);
    if (string2.kind === ValuesValueKind.String) return string2.value;
    return null;
  }

  property(this: Pinned<Evaluator>, object: ValuesValue, key: Bytes): ValuesValue {
    switch (object.kind) {
      case ValuesValueKind.Object: {
        const id = object.value;
        const object2 = this.objects.room[id];
        const value = object2.get(key);
        const constructor_ = object2.constructor_;
        const parent = object2.parent;
        if (value.kind === ValuesValueKind.Undefined && constructor_ !== null) return this.propertyOfPrototype(constructor_, key);
        if (value.kind === ValuesValueKind.Undefined && constructor_ === null && parent !== null && parent < id) {
          return this.property({ kind: ValuesValueKind.Object, value: parent }, key);
        }
        return value;
      }
      case ValuesValueKind.Global: {
        if (object.value === Global.ImportMeta) {
          if (isText(key, "url") || isText(key, "filename") || isText(key, "path")) {
            return { kind: ValuesValueKind.Path, value: Rc.of<Bytes, Bytes>(kept(this.beside.path)) };
          }
          if (isText(key, "dirname") || isText(key, "dir")) {
            return { kind: ValuesValueKind.Path, value: Rc.of<Bytes, Bytes>(kept(parentDirectory(this.beside.path))) };
          }
          return { kind: ValuesValueKind.Unknown };
        }
        const global = object.value;
        const k = Rc.of<Bytes, Bytes>(kept(key));
        const state = fxBuildHasherBuildHasher();
        globalHash_12(global, state);
        state.writeUsize(k.it.value.length);
        state.write(k.it.value);
        const x = this.propertiesOfGlobals.rows.places.find(state.finish(), i => {
          const key = this.propertiesOfGlobals.rows.keys.room[i];
          return key[0] === global && isSame(key[1].it.value, k.it.value);
        });
        const added = x !== null ? this.propertiesOfGlobals.rows.values.room[x] : null;
        const own = (): ValuesValue | null => {
          const globalProperty = knownEvaluationsValuesGlobalProperty(global, key);
          return globalProperty !== null ? { kind: ValuesValueKind.Global, value: globalProperty } : null;
        };
        const value = added !== null ? cloneValuesValue(added) : own();
        return value ?? { kind: ValuesValueKind.Unknown };
      }
      case ValuesValueKind.Path: {
        const path = object.value;
        if (isText(key, "pathname")) return { kind: ValuesValueKind.Path, value: Rc.another(path.it) };
        break;
      }
      case ValuesValueKind.Function: {
        const function_ = object.first;
        if (isText(key, "prototype")) return { kind: ValuesValueKind.Prototype, value: function_ };
        const objectFunction = object.first;
        if (isText(key, "length")) {
          const hir = this.hir;
          const self = hir.fns[objectFunction].params;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          let count = 0;
          for (let i = from; i < end; i++) {
            const param = paramIdFrom(i);
            if (!(exprIdIsNone(hir.params[param].default_) && (hir.params[param].flags & FLAGS_REST) === 0)) break;
            count++;
          }
          return { kind: ValuesValueKind.Number, value: count as number };
        }
        break;
      }
      case ValuesValueKind.Prototype: {
        const constructor_ = object.value;
        return this.propertyOfPrototype(constructor_, key);
      }
      case ValuesValueKind.String: {
        const text = object.value;
        if (isAscii(text.it.value)) {
          if (isText(key, "length")) return { kind: ValuesValueKind.Number, value: text.it.value.length };
          const index = ValuesObject.indexOfKey(key);
          if (index !== null) {
            if (index < text.it.value.length) {
              const byte = text.it.value[index];
              return valueString(oneByte(byte));
            }
            return { kind: ValuesValueKind.Undefined };
          }
          return { kind: ValuesValueKind.Unknown };
        }
        break;
      }
    }
    return { kind: ValuesValueKind.Unknown };
  }

  propertyOfPrototype(this: Pinned<Evaluator>, constructor_: FnId, key: Bytes): ValuesValue {
    const properties = this.prototypes.get(constructor_);
    let value: ValuesValue | null;
    if (properties !== null) {
      const state = fxBuildHasherBuildHasher();
      state.writeUsize(key.length);
      state.write(key);
      const propertiesIsSame = properties.rows.places.find(state.finish(), i => isSame(properties.rows.keys.room[i].it.value, key));
      value = propertiesIsSame !== null ? properties.rows.values.room[propertiesIsSame] : null;
    } else {
      value = null;
    }
    return value !== null ? cloneValuesValue(value) : { kind: ValuesValueKind.Unknown };
  }

  unary(this: Pinned<Evaluator>, op: UnOp, operand: ExprId): ValuesValue {
    if (op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec) {
      const before = this.expression(operand);
      const number = valueAsNumber(before);
      if (number === null) {
        this.store(operand, { kind: ValuesValueKind.Unknown });
        return { kind: ValuesValueKind.Unknown };
      }
      const step = op === UnOp.PreInc || op === UnOp.PostInc ? 1 : -1;
      const after: ValuesValue = { kind: ValuesValueKind.Number, value: number + step };
      this.store(operand, cloneValuesValue(after));
      if (op === UnOp.PreInc || op === UnOp.PreDec) return after;
      return before;
    }
    const knownEvaluationsValuesValue = this.expression(operand);
    switch (op) {
      case UnOp.Not: {
        const boolean2 = valueToBoolean(knownEvaluationsValuesValue);
        return boolean2 !== null ? { kind: ValuesValueKind.Boolean, value: !boolean2 } : { kind: ValuesValueKind.Unknown };
      }
      case UnOp.Minus: {
        const number2 = valueAsNumber(knownEvaluationsValuesValue);
        return number2 !== null ? { kind: ValuesValueKind.Number, value: -number2 } : { kind: ValuesValueKind.Unknown };
      }
      case UnOp.Plus: {
        const number2 = valueAsNumber(knownEvaluationsValuesValue);
        return number2 !== null ? { kind: ValuesValueKind.Number, value: number2 } : { kind: ValuesValueKind.Unknown };
      }
      case UnOp.Void:
        return { kind: ValuesValueKind.Undefined };
      case UnOp.Typeof:
        switch (knownEvaluationsValuesValue.kind) {
          case ValuesValueKind.Unknown:
            return { kind: ValuesValueKind.Unknown };
          case ValuesValueKind.Undefined:
            return valueString(letters("undefined"));
          case ValuesValueKind.Boolean:
            return valueString(letters("boolean"));
          case ValuesValueKind.Number:
            return valueString(letters("number"));
          case ValuesValueKind.String:
            return valueString(letters("string"));
          case ValuesValueKind.Global: {
            const global = knownEvaluationsValuesValue.value;
            if (!globalIsFunction(global)) return valueString(letters("object"));
            return valueString(letters("function"));
          }
          case ValuesValueKind.Function:
          case ValuesValueKind.Evaluated:
            return valueString(letters("function"));
          case ValuesValueKind.Path:
            return { kind: ValuesValueKind.Unknown };
          case ValuesValueKind.Null:
          case ValuesValueKind.Object:
          case ValuesValueKind.Pattern:
          case ValuesValueKind.Matcher:
          case ValuesValueKind.Contents:
          case ValuesValueKind.Prototype:
            return valueString(letters("object"));
        }
        unreachable();
      default:
        return { kind: ValuesValueKind.Unknown };
    }
  }

  addition(this: Pinned<Evaluator>, expression: ExprId): ValuesValue {
    const hir = this.hir;
    const operands = pinned(new Vec<u32>());
    let at: ExprId = expression;
    for (;;) {
      const kind = hir.exprs[at].kind;
      if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add)) break;
      const left = kind.left;
      operands.push(kind.right);
      at = fileInSkipTypeAssertions(hir, left);
    }
    let sum: ValuesValue = this.expression(at);
    let joined: Pinned<Buf> | null = null;
    const all = operands.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const operand = all[i];
      const value = this.expression(operand);
      if (joined !== null) {
        const added = this.textOf(value);
        if (added !== null) {
          joined.add(added.it.value);
        } else {
          joined = null;
          sum = { kind: ValuesValueKind.Unknown } as ValuesValue;
        }
        continue;
      }
      const value2 = sum;
      let value3: ValuesValue;
      matched: {
        arm: {
          switch (value2.kind) {
            case ValuesValueKind.Unknown:
              value3 = { kind: ValuesValueKind.Unknown };
              break matched;
          }
          if (value.kind === ValuesValueKind.Unknown) {
            value3 = { kind: ValuesValueKind.Unknown };
            break matched;
          }
          switch (value2.kind) {
            case ValuesValueKind.Number:
              if (value.kind === ValuesValueKind.Number) {
                const left = value2.value;
                const right = value.value;
                value3 = { kind: ValuesValueKind.Number, value: left + right };
                break matched;
              }
              break;
            case ValuesValueKind.Path:
              if (value.kind === ValuesValueKind.String) {
                const path = value2.value;
                const added = value.value;
                value3 = appendToPath(path.it.value, added.it.value);
                break matched;
              }
              break;
            case ValuesValueKind.String:
            case ValuesValueKind.Contents:
            case ValuesValueKind.Object:
            case ValuesValueKind.Function:
              break arm;
          }
          if (
            value.kind === ValuesValueKind.String ||
            value.kind === ValuesValueKind.Contents ||
            value.kind === ValuesValueKind.Object ||
            value.kind === ValuesValueKind.Function
          )
            break arm;
          value3 = { kind: ValuesValueKind.Unknown };
          break matched;
        }
        const left = this.textOf(sum);
        const right = this.textOf(value);
        if (left !== null && right !== null) joined = concat(left.it.value, right.it.value);
        value3 = { kind: ValuesValueKind.Unknown };
      }
      sum = value3;
    }
    if (joined !== null) return this.string(joined);
    return sum;
  }

  binary(this: Pinned<Evaluator>, op: BinOp, left: ExprId, right: ExprId): ValuesValue {
    if (op === BinOp.Comma) {
      this.expression(left);
      return this.expression(right);
    }
    if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) {
      const knownEvaluationsValuesValue = this.expression(left);
      let goesOn: boolean | null;
      if (op === BinOp.And) {
        goesOn = valueToBoolean(knownEvaluationsValuesValue);
      } else if (op === BinOp.Or) {
        const boolean2 = valueToBoolean(knownEvaluationsValuesValue);
        goesOn = boolean2 !== null ? !boolean2 : null;
      } else if (valueIsKnown(knownEvaluationsValuesValue)) {
        goesOn =
          knownEvaluationsValuesValue.kind === ValuesValueKind.Undefined || knownEvaluationsValuesValue.kind === ValuesValueKind.Null;
      } else {
        goesOn = null;
      }
      if (goesOn !== null && goesOn) return this.expression(right);
      if (goesOn !== null && !goesOn) return knownEvaluationsValuesValue;
      const right2: Alternative = { kind: AlternativeKind.Expression, value: right };
      this.runAlternatives([{ kind: AlternativeKind.Nothing }, right2]);
      return { kind: ValuesValueKind.Unknown };
    }
    const left2 = this.expression(left);
    const right2 = this.expression(right);
    const identity = (isEqual: boolean): ValuesValue => {
      const answer = valueIsIdentical(left2, right2);
      return answer !== null ? { kind: ValuesValueKind.Boolean, value: answer === isEqual } : { kind: ValuesValueKind.Unknown };
    };
    const left3 = valueAsNumber(left2);
    const right3 = valueAsNumber(right2);
    if (left3 !== null && right3 !== null) {
      switch (op) {
        case BinOp.Sub:
          return { kind: ValuesValueKind.Number, value: left3 - right3 };
        case BinOp.Mul:
          return { kind: ValuesValueKind.Number, value: left3 * right3 };
        case BinOp.Div:
          return { kind: ValuesValueKind.Number, value: left3 / right3 };
        case BinOp.Rem:
          return { kind: ValuesValueKind.Number, value: left3 % right3 };
        case BinOp.BitOr:
          return { kind: ValuesValueKind.Number, value: (toInt32(left3) | toInt32(right3)) as number };
        case BinOp.BitAnd:
          return { kind: ValuesValueKind.Number, value: toInt32(left3) & toInt32(right3) };
        case BinOp.BitXor:
          return { kind: ValuesValueKind.Number, value: toInt32(left3) ^ toInt32(right3) };
        case BinOp.Lt:
          return { kind: ValuesValueKind.Boolean, value: left3 < right3 };
        case BinOp.Le:
          return { kind: ValuesValueKind.Boolean, value: left3 <= right3 };
        case BinOp.Gt:
          return { kind: ValuesValueKind.Boolean, value: left3 > right3 };
        case BinOp.Ge:
          return { kind: ValuesValueKind.Boolean, value: left3 >= right3 };
        case BinOp.EqEq:
        case BinOp.EqEqEq:
          return { kind: ValuesValueKind.Boolean, value: left3 === right3 };
        case BinOp.NotEq:
        case BinOp.NotEqEq:
          return { kind: ValuesValueKind.Boolean, value: left3 !== right3 };
        default:
          return { kind: ValuesValueKind.Unknown };
      }
    }
    arm: {
      switch (op) {
        case BinOp.EqEqEq:
          return identity(true);
        case BinOp.NotEqEq:
          return identity(false);
        case BinOp.EqEq:
          if (valueIsKnown(left2) && valueIsKnown(right2) && (isNullish(left2) || isNullish(right2))) break arm;
          if (left2.kind === right2.kind) return identity(true);
          break;
        case BinOp.NotEq:
          if (valueIsKnown(left2) && valueIsKnown(right2) && (isNullish(left2) || isNullish(right2))) break arm;
          if (left2.kind === right2.kind) return identity(false);
          break;
      }
      return { kind: ValuesValueKind.Unknown };
    }
    const areEqual = isNullish(left2) && isNullish(right2);
    return { kind: ValuesValueKind.Boolean, value: areEqual === ((op as BinOp) === BinOp.EqEq) };
  }

  assignment(this: Pinned<Evaluator>, op: BinOp | null, target: ExprId, value: ExprId): ValuesValue {
    let value2: ValuesValue;
    if (op === null) {
      value2 = this.expression(value);
    } else if (op !== null && op === BinOp.Add) {
      const before = this.expression(target);
      const added = this.expression(value);
      if (before.kind === ValuesValueKind.Unknown || added.kind === ValuesValueKind.Unknown) {
        value2 = { kind: ValuesValueKind.Unknown };
      } else if (before.kind === ValuesValueKind.Number && added.kind === ValuesValueKind.Number) {
        const left = before.value;
        const right = added.value;
        value2 = { kind: ValuesValueKind.Number, value: left + right };
      } else if (before.kind === ValuesValueKind.String || added.kind === ValuesValueKind.String) {
        const left = this.textOf(before);
        const right = this.textOf(added);
        if (left !== null && right !== null) value2 = this.string(concat(left.it.value, right.it.value));
        else value2 = { kind: ValuesValueKind.Unknown };
      } else {
        value2 = { kind: ValuesValueKind.Unknown };
      }
    } else if (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) {
      value2 = this.binary(op, target, value);
    } else {
      value2 = this.binary(op, target, value);
    }
    this.store(target, cloneValuesValue(value2));
    return value2;
  }

  store(this: Pinned<Evaluator>, target: ExprId, value: ValuesValue): void {
    const hir = this.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, target)].kind;
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const name = kind.value;
        this.assign(name, value);
        return;
      }
      case ExprKindTag.Dot: {
        const { obj, name } = kind;
        const key = this.atoms.bytes(name);
        const expression = this.expression(obj);
        switch (expression.kind) {
          case ValuesValueKind.Object:
            this.changeObject(expression.value, object => {
              object.set(key, value);
            });
            return;
          case ValuesValueKind.Prototype: {
            const constructor_ = expression.value;
            this.setOnPrototype(constructor_, key, value);
            return;
          }
          case ValuesValueKind.Global: {
            const global = expression.value;
            if (globalTakesProperties(global)) {
              this.propertiesOfGlobals.insert([global, Rc.of<Bytes, Bytes>(kept(key))], value);
              return;
            }
            break;
          }
          case ValuesValueKind.Function: {
            const constructor_ = expression.first;
            if (isText(key, "prototype")) {
              if (value.kind === ValuesValueKind.Object) {
                const id = value.value;
                const properties = pinned(
                  vecOf<[Pinned<Rc<Bytes, Bytes>>, ValuesValue]>(
                    this.objects.room[id].properties.all().map(x => [Rc.another(x[0].it), cloneValuesValue(x[1])]),
                  ),
                );
                const all = properties.all();
                for (const [key, value] of all) this.setOnPrototype(constructor_, key.it.value, value);
                return;
              }
              return;
            }
            break;
          }
        }
        return;
      }
      case ExprKindTag.Index: {
        const { obj, index } = kind;
        const object = this.expression(obj);
        const index2 = this.expression(index);
        const key = this.textOf(index2);
        if (object.kind === ValuesValueKind.Object) {
          this.changeObject(object.value, object2 => {
            if (key !== null) {
              object2.set(key.it.value, value);
              return;
            }
            object2.isOpen = true;
          });
          return;
        }
        return;
      }
      default:
        return;
    }
  }

  withArguments(this: Pinned<Evaluator>, site: Call): Pinned<Vec<ValuesValue>> | null {
    const hir = this.hir;
    const args = pinned(new Vec<ValuesValue>());
    let isKnown: boolean = true;
    const range = site.args.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const arg = exprIdFrom(all[i]);
      const kind = hir.exprs[arg].kind;
      if (kind.kind === ExprKindTag.Spread) {
        const operand = kind.value;
        const elements = this.elementsOf(this.expression(operand));
        if (elements !== null) args.add(elements.all());
        else isKnown = false;
      } else {
        args.push(this.expression(arg));
      }
    }
    return isKnown ? args : null;
  }

  withCall(this: Pinned<Evaluator>, call: CallId, site: Call): ValuesValue {
    const hir = this.hir;
    if (this.evals.has(call)) {
      const args = this.withArguments(this.writtenSite(call));
      const values: Lasting<Pinned<Vec<ValuesValue>>[]> = args !== null ? [args] : [];
      let found: ValuesValue | null = null;
      outer: for (const part of values) {
        for (const item of part.all()) {
          found = item;
          break outer;
        }
      }
      if (!(found !== null && found.kind === ValuesValueKind.String)) return { kind: ValuesValueKind.Unknown };
      const text = found.value;
      const text2 = Rc.another(text.it);
      const current = this.current;
      const function_ = this.knownFunction(call, [text2], current);
      if (function_ !== null) return function_;
      this.noteTexts(call, vecOf([text2].map(x => Rc.another(x.it))));
      return { kind: ValuesValueKind.Unknown };
    }
    if (this.callsOfFunction.has(call)) return this.evaluateFunction(call);
    if (this.indirectEvals.has(call)) {
      const args = this.withArguments(this.writtenSite(call));
      const values: Lasting<Pinned<Vec<ValuesValue>>[]> = args !== null ? [args] : [];
      let found: ValuesValue | null = null;
      outer: for (const part of values) {
        for (const item of part.all()) {
          found = item;
          break outer;
        }
      }
      if (found !== null && found.kind === ValuesValueKind.String) {
        const text = found.value;
        const text2 = Rc.another(text.it);
        this.noteTexts(call, vecOf([text2]));
      }
      return { kind: ValuesValueKind.Unknown };
    }
    const callee = fileInSkipTypeAssertions(hir, site.callee);
    const kind = hir.exprs[callee].kind;
    let method: [ValuesValue, Pinned<Rc<Bytes, Bytes>> | null] | null;
    if (kind.kind === ExprKindTag.Dot) {
      const { obj, name } = kind;
      const name2 = Rc.of<Bytes, Bytes>(kept(this.atoms.bytes(name)));
      method = [this.expression(obj), name2];
    } else if (kind.kind === ExprKindTag.Index) {
      const { obj, index } = kind;
      const object = this.expression(obj);
      const index2 = this.expression(index);
      const name = this.textOf(index2);
      method = [object, name];
    } else {
      method = null;
    }
    if (method !== null) {
      const [receiver, name] = method;
      const args = this.withArguments(site);
      if (name !== null && args !== null && site.chain === Chain.No) return this.callMethod(receiver, name.it.value, args.all());
      return { kind: ValuesValueKind.Unknown };
    }
    const callee2 = this.expression(callee);
    const args = this.withArguments(site);
    if (args !== null && site.chain === Chain.No) return this.callValue(callee2, args.all(), { kind: ValuesValueKind.Unknown });
    return { kind: ValuesValueKind.Unknown };
  }

  noteTexts(this: Pinned<Evaluator>, call: CallId, arguments_: Pinned<Vec<Pinned<Rc<Bytes, Bytes>>>>): void {
    const all = arguments_.all();
    let sum: usize = 0;
    for (const item of all) sum += item.it.value.length;
    if (
      call >= this.firstCall &&
      this.noted.insert([call, vecOf(arguments_.all().map(x => Rc.another(x.it)))]) &&
      this.paysForText(sum * 16) &&
      this.textAllowance >= sum
    ) {
      this.textAllowance -= sum;
      this.texts.push([call, arguments_]);
    }
  }

  writtenSite(this: Pinned<Evaluator>, call: CallId): Call {
    const args = fileInWrittenArgs(this.hir, call);
    return new Call(
      this.hir.calls[call].callee,
      args,
      this.hir.calls[call].typeArgs,
      this.hir.calls[call].closePos,
      this.hir.calls[call].chain,
      this.hir.calls[call].isPure,
    );
  }

  evaluateFunction(this: Pinned<Evaluator>, call: CallId): ValuesValue {
    const site = this.writtenSite(call);
    const args = this.withArguments(site);
    const all: Lasting<Pinned<Vec<ValuesValue>>[]> = args !== null ? [args] : [];
    const texts = pinned(new Vec<Pinned<Rc<Bytes, Bytes>>>());
    let found: boolean = true;
    outer: for (const part of all) {
      for (const item of part.all()) {
        const rc = valueAsString(item);
        const rc2 = rc !== null ? Rc.another(rc.it) : null;
        if (rc2 !== null) texts.push(rc2);
        if (rc2 === null) {
          found = false;
          break outer;
        }
      }
    }
    if (!found) return { kind: ValuesValueKind.Unknown };
    if (texts.length !== site.args.len) return { kind: ValuesValueKind.Unknown };
    const function_ = this.knownFunction(call, texts.all(), GLOBAL_ENVIRONMENT);
    if (function_ !== null) return function_;
    this.noteTexts(call, texts);
    return { kind: ValuesValueKind.Evaluated };
  }

  knownFunction(
    this: Pinned<Evaluator>,
    call: CallId,
    texts: Lasting<Pinned<Rc<Bytes, Bytes>>[]>,
    around: EnvironmentId,
  ): ValuesValue | null {
    const hir = this.hir;
    const all = fileInKnownEvaluationsOf(hir, call);
    let evaluation: KnownEvaluation | null = null;
    for (const item of all) {
      const range = item.arguments_.range();
      const ids = hir.ids;
      const [from, to] = range;
      let holds = item.arguments_.len === texts.length;
      if (holds) {
        const count = Math.min(to - from, texts.length);
        holds = allFrom(0, count, i => {
          const atom = atomFrom(ids[from + i]);
          return isSame(this.atoms.bytes(atom), texts[i].it.value);
        });
      }
      if (holds) {
        evaluation = item;
        break;
      }
    }
    if (evaluation === null) return null;
    const root = fileInSkipTypeAssertions(hir, evaluation.function_);
    if (hir.exprs[root].kind.kind === ExprKindTag.Assign) {
      const current = this.current;
      this.current = around;
      const assigned = this.expression(root);
      this.current = current;
      return assigned;
    }
    const kind = hir.exprs[root].kind as ExprKind;
    if (kind.kind !== ExprKindTag.Fn) return null;
    const function_ = kind.value;
    if (evaluation.isCalled()) {
      const body = hir.fns[function_].body;
      if (body.kind === FnBodyKind.Expr) {
        const body2 = body.value;
        const current = this.current;
        this.current = around;
        const returned = this.expression(body2);
        this.current = current;
        return returned;
      }
    }
    this.closures.insert(function_, around);
    this.ends.insert(function_, hir.exprs[root].end);
    return { kind: ValuesValueKind.Function, first: function_, second: around };
  }

  callMethod(this: Pinned<Evaluator>, receiver: ValuesValue, name: Bytes, args: Lasting<ValuesValue[]>): ValuesValue {
    switch (receiver.kind) {
      case ValuesValueKind.String: {
        const text = receiver.value;
        return this.callStringMethod(text, name, args);
      }
      case ValuesValueKind.Object: {
        const id = receiver.value;
        if (this.objects.room[id].isArray) return this.callArrayMethod(id, name, args);
        if (isText(name, "hasOwnProperty")) return this.withHasOwnProperty(receiver, args.length > 0 ? args[0] : null);
        const method = this.property(receiver, name);
        return this.callValue(method, args, cloneValuesValue(receiver));
      }
      case ValuesValueKind.Matcher: {
        const matcher = receiver.value;
        if (isText(name, "test")) {
          const item = args.length === 1 ? args[0] : null;
          if (args.length === 1 && item !== null && item.kind === ValuesValueKind.String) {
            const text = item.value;
            const match = isMatch(text.it.value, matcher.it.value.value);
            return match !== null ? { kind: ValuesValueKind.Boolean, value: match } : { kind: ValuesValueKind.Unknown };
          }
          return { kind: ValuesValueKind.Unknown };
        }
        break;
      }
      case ValuesValueKind.Contents: {
        const text = receiver.value;
        if (isText(name, "toString")) {
          if (args.length === 0) return { kind: ValuesValueKind.String, value: Rc.another(text.it) };
          const item = args.length === 1 ? args[0] : null;
          if (args.length === 1 && item !== null && item.kind === ValuesValueKind.String) {
            const encoding = item.value;
            if (isText(encoding.it.value, "utf8") || isText(encoding.it.value, "utf-8")) {
              return { kind: ValuesValueKind.String, value: Rc.another(text.it) };
            }
          }
          return { kind: ValuesValueKind.Unknown };
        }
        break;
      }
      case ValuesValueKind.Global: {
        switch (receiver.value) {
          case Global.HasOwnProperty:
            if (isText(name, "call")) return this.withHasOwnProperty(args.length > 0 ? args[0] : null, 1 < args.length ? args[1] : null);
            break;
          case Global.Object:
            return this.callStaticOfObject(name, args);
          case Global.Array:
            if (isText(name, "isArray")) {
              const value = args.length > 0 ? args[0] : null;
              if (value !== null && value.kind === ValuesValueKind.Object) {
                const id = value.value;
                return { kind: ValuesValueKind.Boolean, value: this.objects.room[id].isArray };
              }
              if (value !== null && value.kind === ValuesValueKind.Unknown) return { kind: ValuesValueKind.Unknown };
              return { kind: ValuesValueKind.Boolean, value: false };
            }
            break;
        }
        const method = this.property(receiver, name);
        return this.callValue(method, args, cloneValuesValue(receiver));
      }
      case ValuesValueKind.Function: {
        const { first: function_, second: around } = receiver;
        if (isText(name, "call")) {
          const receiver: ValuesValue = args.length > 0 ? cloneValuesValue(args[0]) : { kind: ValuesValueKind.Unknown };
          const args2: Lasting<ValuesValue[]> = 1 <= args.length ? subarray(args, 1) : [];
          return this.callFunction(function_, around, args2, receiver);
        }
        const receiverFunction = receiver.first;
        if (isText(name, "toString")) {
          const source = this.sourceOf(receiverFunction);
          return source !== null ? { kind: ValuesValueKind.String, value: source } : { kind: ValuesValueKind.Unknown };
        }
        const { first: function2, second: around2 } = receiver;
        if (isText(name, "apply")) {
          const receiver: ValuesValue = args.length > 0 ? cloneValuesValue(args[0]) : { kind: ValuesValueKind.Unknown };
          const args2: Pinned<Vec<ValuesValue>> | null = 1 < args.length ? this.elementsOf(args[1]) : null;
          if (args2 !== null) return this.callFunction(function2, around2, args2.all(), receiver);
          return { kind: ValuesValueKind.Unknown };
        }
        break;
      }
      case ValuesValueKind.Unknown: {
        const method = this.methodOfGlobal(name);
        return this.callValue(method, args, { kind: ValuesValueKind.Unknown });
      }
    }
    return { kind: ValuesValueKind.Unknown };
  }

  callStaticOfObject(this: Pinned<Evaluator>, name: Bytes, args: Lasting<ValuesValue[]>): ValuesValue {
    if (isText(name, "create") && args.length === 1) {
      const x = args[0];
      let parent: ObjectId | null;
      if (x.kind === ValuesValueKind.Object) parent = x.value;
      else if (x.kind === ValuesValueKind.Null) parent = null;
      else return { kind: ValuesValueKind.Unknown };
      return this.create(
        new ValuesObject(
          /* isArray */ false,
          /* isOpen */ false,
          /* isUnseen */ false,
          parent,
          /* constructor_ */ null,
          /* elements */ new Vec<ValuesValue>(),
          /* properties */ new Vec<[Pinned<Rc<Bytes, Bytes>>, ValuesValue]>(),
        ),
      );
    }
    const value = args.length > 0 ? args[0] : null;
    if (!(value !== null && value.kind === ValuesValueKind.Object)) return { kind: ValuesValueKind.Unknown };
    const id = value.value;
    const object: ValuesValue = { kind: ValuesValueKind.Object, value: id };
    if (isText(name, "freeze")) return object;
    const keys = this.objects.room[id].keys();
    if (keys === null) return { kind: ValuesValueKind.Unknown };
    let elements: Pinned<Vec<ValuesValue>>;
    if (isText(name, "keys")) {
      const all = keys.all();
      const vec = pinned(new Vec<ValuesValue>());
      vec.reserve(all.length);
      for (const item of all) vec.push({ kind: ValuesValueKind.String, value: item });
      elements = vec;
    } else if (isText(name, "values")) {
      const all = keys.all();
      const vec = pinned(new Vec<ValuesValue>());
      vec.reserve(all.length);
      for (const item of all) vec.push(this.property(object, item.it.value));
      elements = vec;
    } else if (isText(name, "entries")) {
      const entries = pinned(roomy<ValuesValue>(keys.length));
      for (const key of keys.all()) {
        entries.push(this.createArray(vecOf([{ kind: ValuesValueKind.String, value: key }, this.property(object, key.it.value)])));
      }
      elements = entries;
    } else {
      return { kind: ValuesValueKind.Unknown };
    }
    return this.createArray(elements);
  }

  callStringMethod(this: Pinned<Evaluator>, text: Pinned<Rc<Bytes, Bytes>>, name: Bytes, args: Lasting<ValuesValue[]>): ValuesValue {
    if (isText(name, "replace") || isText(name, "replaceAll")) return this.replace(text, isText(name, "replaceAll"), args);
    if (isText(name, "split") && args.length === 1) {
      const x = args[0];
      let parts: Pinned<Vec<ValuesValue>> | null;
      switch (x.kind) {
        case ValuesValueKind.String: {
          const separator = x.value;
          parts = split(text.it.value, separator.it.value);
          break;
        }
        case ValuesValueKind.Pattern: {
          const pattern = x.value;
          parts = split(text.it.value, pattern.it.value.value.literal.it.value);
          break;
        }
        case ValuesValueKind.Matcher:
          if (x.value.it.value.value.kind === MatcherKind.Blanks) {
            parts = splitAtBlanks(text.it.value);
            break;
          }
          parts = null;
          break;
        default:
          parts = null;
      }
      if (parts !== null && this.paysForText(text.it.value.length + 16 * parts.length)) return this.createArray(parts);
      return { kind: ValuesValueKind.Unknown };
    }
    const value = callMethod(text, name, args);
    if (value !== null && value.kind === ValuesValueKind.String) {
      const given = value.value;
      if (this.paysForText(given.it.value.length)) return { kind: ValuesValueKind.String, value: given };
      return { kind: ValuesValueKind.Unknown };
    }
    if (value !== null) return value;
    return { kind: ValuesValueKind.Unknown };
  }

  replace(this: Pinned<Evaluator>, text: Pinned<Rc<Bytes, Bytes>>, replacesAll: boolean, args: Lasting<ValuesValue[]>): ValuesValue {
    const value = args.length > 0 ? args[0] : null;
    let literal: Pinned<Rc<Bytes, Bytes>>;
    let isGlobal: boolean;
    if (value !== null && value.kind === ValuesValueKind.String && value.value.it.value.length !== 0) {
      const literal2 = value.value;
      literal = Rc.another(literal2.it);
      isGlobal = replacesAll;
    } else if (value !== null && value.kind === ValuesValueKind.Pattern && (value.value.it.value.value.isGlobal || !replacesAll)) {
      const pattern = value.value;
      literal = Rc.another(pattern.it.value.value.literal.it);
      isGlobal = pattern.it.value.value.isGlobal;
    } else {
      if (value !== null && value.kind === ValuesValueKind.Matcher) {
        const matcher = value.value;
        const x = matcher.it.value.value;
        if (x.kind !== MatcherKind.Characters) return { kind: ValuesValueKind.Unknown };
        const pattern = x.value;
        const replacement: Pinned<Rc<Bytes, Bytes>> | null = 1 < args.length ? valueAsString(args[1]) : null;
        const replaced =
          replacement !== null && (pattern.isGlobal || !replacesAll)
            ? replaceCharacters(text.it.value, pattern, replacement.it.value)
            : null;
        if (replaced !== null) return this.string(replaced);
        return { kind: ValuesValueKind.Unknown };
      }
      return { kind: ValuesValueKind.Unknown };
    }
    const matches = pinned(findMatches(text.it.value, literal.it.value, isGlobal));
    if (!this.paysForText(text.it.value.length)) return { kind: ValuesValueKind.Unknown };
    const replaced = pinned(new Buf(text.it.value.length));
    let from: usize = 0;
    for (const at of matches.all()) {
      replaced.add(text.it.value.subarray(from, at));
      const value: ValuesValue | null = 1 < args.length ? args[1] : null;
      let replacement: Pinned<Rc<Bytes, Bytes>> | null;
      if (value !== null && value.kind === ValuesValueKind.Function && isAscii(text.it.value)) {
        const { first: function_, second: around } = value;
        const args: ValuesValue = { kind: ValuesValueKind.String, value: Rc.another(literal.it) };
        const args2: ValuesValue = { kind: ValuesValueKind.Number, value: at as number };
        const args3: ValuesValue = { kind: ValuesValueKind.String, value: Rc.another(text.it) };
        replacement = this.textOf(this.callFunction(function_, around, [args, args2, args3], { kind: ValuesValueKind.Unknown }));
      } else if (value !== null && value.kind === ValuesValueKind.Function) {
        replacement = null;
      } else if (value !== null) {
        const textOf = this.textOf(value);
        const expanded = textOf !== null ? expandReplacement(textOf.it.value, literal.it.value) : null;
        replacement = expanded !== null ? Rc.of<Bytes, Bytes>(expanded.bytes()) : null;
      } else {
        replacement = null;
      }
      if (replacement === null) return { kind: ValuesValueKind.Unknown };
      const replacement2 = replacement as Pinned<Rc<Bytes, Bytes>>;
      replaced.add(replacement2.it.value);
      from = at + literal.it.value.length;
    }
    replaced.add(text.it.value.subarray(from));
    return this.string(replaced);
  }

  callArrayMethod(this: Pinned<Evaluator>, id: ObjectId, name: Bytes, args: Lasting<ValuesValue[]>): ValuesValue {
    const array: ValuesValue = { kind: ValuesValueKind.Object, value: id };
    if (isText(name, "push")) {
      const added = pinned(vecOf(args.map(x => cloneValuesValue(x))));
      this.changeObject(id, object => {
        object.elements.add(added.all());
      });
      return this.property(array, letters("length"));
    }
    const elements = this.elementsOf(array);
    if (elements === null) return { kind: ValuesValueKind.Unknown };
    if (!this.pays(elements.length + 1)) return { kind: ValuesValueKind.Unknown };
    if (isText(name, "join")) {
      const separator =
        args.length === 0 || (args.length > 0 && args[0].kind === ValuesValueKind.Undefined)
          ? Rc.of<Bytes, Bytes>(letters(","))
          : valueToText(args[0]);
      const joined = separator !== null ? this.join(array, separator.it.value) : null;
      return joined !== null ? { kind: ValuesValueKind.String, value: joined } : { kind: ValuesValueKind.Unknown };
    }
    if (isText(name, "toString")) {
      const join = this.join(array, letters(","));
      return join !== null ? { kind: ValuesValueKind.String, value: join } : { kind: ValuesValueKind.Unknown };
    }
    if (isText(name, "concat")) {
      for (const arg of args) {
        const more = this.elementsOf(arg);
        if (arg.kind === ValuesValueKind.Object && more !== null) {
          elements.add(more.all());
        } else if (arg.kind === ValuesValueKind.Object && more === null && !this.objects.room[arg.value].isArray) {
          elements.push(cloneValuesValue(arg));
        } else {
          if (arg.kind === ValuesValueKind.Unknown || arg.kind === ValuesValueKind.Object) return { kind: ValuesValueKind.Unknown };
          elements.push(cloneValuesValue(arg));
        }
      }
      return this.createArray(elements);
    }
    if (isText(name, "slice") && args.length <= 1) {
      const value = args.length > 0 ? args[0] : null;
      let start: number;
      if (value === null || (value !== null && value.kind === ValuesValueKind.Undefined)) {
        start = 0;
      } else if (value !== null && value.kind === ValuesValueKind.Number && value.value < 0) {
        const start2 = value.value;
        start = (elements.length as number) + start2;
      } else if (value !== null && value.kind === ValuesValueKind.Number) {
        start = value.value;
      } else {
        return { kind: ValuesValueKind.Unknown };
      }
      const start2 = Math.min(usizeOfFloat(numberMax(+start, +0)), elements.length);
      return this.createArray(vecOf(subarray(elements.room, start2, elements.length).map(x => cloneValuesValue(x))));
    }
    if (isText(name, "reverse")) {
      const all = elements.all();
      const reversed = pinned(new Vec<ValuesValue>());
      reversed.reserve(all.length);
      for (let i = all.length - 1; i >= 0; i--) reversed.push(all[i]);
      this.changeObject(id, object => {
        object.elements.become(reversed);
      });
      return array;
    }
    if ((isText(name, "includes") || isText(name, "indexOf")) && args.length === 1) {
      const all = elements.all();
      const answers = pinned(new Vec<boolean>());
      const found = all.every(item => {
        const identical = valueIsIdentical(item, args[0]);
        if (identical !== null) answers.push(identical);
        return identical !== null;
      });
      if (!found) return { kind: ValuesValueKind.Unknown };
      const answersAll = answers.all();
      const position = positionFrom(0, answersAll.length, i => answersAll[i]);
      if (isText(name, "includes")) return { kind: ValuesValueKind.Boolean, value: position !== null };
      return { kind: ValuesValueKind.Number, value: position !== null ? (position as number) : -1 };
    }
    if (isText(name, "forEach") || isText(name, "map") || isText(name, "filter") || isText(name, "some") || isText(name, "every")) {
      const value = args.length > 0 ? args[0] : null;
      if (!(value !== null && value.kind === ValuesValueKind.Function)) return { kind: ValuesValueKind.Unknown };
      const { first: function_, second: around } = value;
      const results = pinned(roomy<ValuesValue>(elements.length));
      const all = elements.all();
      for (let index = 0; index < all.length; index++) {
        const element = all[index];
        const args = cloneValuesValue(element);
        const args2: ValuesValue = { kind: ValuesValueKind.Number, value: index as number };
        const args3 = cloneValuesValue(array);
        results.push(this.callFunction(function_, around, [args, args2, args3], { kind: ValuesValueKind.Unknown }));
      }
      if (isText(name, "forEach")) return { kind: ValuesValueKind.Undefined };
      if (isText(name, "map")) return this.createArray(results);
      if (isText(name, "filter")) {
        const values = results.all();
        const kept = pinned(new Vec<boolean>());
        const found = values.every(item => {
          const boolean2 = valueToBoolean(item);
          if (boolean2 !== null) kept.push(boolean2);
          return boolean2 !== null;
        });
        if (!found) return { kind: ValuesValueKind.Unknown };
        const elementsValues = elements.all();
        const all = kept.all();
        const count = Math.min(elementsValues.length, all.length);
        const kept2 = pinned(new Vec<ValuesValue>());
        for (let i = 0; i < count; i++) {
          const elementsValue = elementsValues[i];
          if (!all[i]) continue;
          kept2.push(elementsValue);
        }
        return this.createArray(kept2);
      }
      return { kind: ValuesValueKind.Unknown };
    }
    if (isText(name, "reduce") && args.length === 2) {
      const x = args[0];
      if (x.kind !== ValuesValueKind.Function) return { kind: ValuesValueKind.Unknown };
      const { first: function_, second: around } = x;
      let sum = cloneValuesValue(args[1]);
      const all = elements.all();
      for (let index = 0; index < all.length; index++) {
        const element = all[index];
        const args2 = cloneValuesValue(element);
        const args3: ValuesValue = { kind: ValuesValueKind.Number, value: index as number };
        const args4 = cloneValuesValue(array);
        sum = this.callFunction(function_, around, [sum, args2, args3, args4], { kind: ValuesValueKind.Unknown });
      }
      return sum;
    }
    return { kind: ValuesValueKind.Unknown };
  }
}

function isNullish(value: ValuesValue): boolean {
  "use inline";
  if (value.kind === ValuesValueKind.Undefined || value.kind === ValuesValueKind.Null) return true;
  return false;
}

function isRelative(specifier: Bytes): boolean {
  "use inline";
  return startsWithText(specifier, "./") || startsWithText(specifier, "../");
}

function appendToPath(folder: Bytes, added: Bytes): ValuesValue {
  const relative = stripPrefix(added, "/");
  if (relative !== null) {
    const buffer = pinned(fromArgument(folder, relative));
    return { kind: ValuesValueKind.Path, value: Rc.of<Bytes, Bytes>(buffer.bytes()) };
  }
  return { kind: ValuesValueKind.Unknown };
}

function patternOf(source: Bytes, flags: Bytes): ValuesValue {
  const pattern = parsePattern(source, flags);
  if (pattern !== null) return { kind: ValuesValueKind.Pattern, value: Rc.of<Pattern, Gc<Ref<Pattern>>>(boxed(pattern)) };
  const matcher = parseMatcher(source, flags);
  return matcher !== null
    ? { kind: ValuesValueKind.Matcher, value: Rc.of<Matcher, Gc<Ref<Matcher>>>(boxed(matcher)) }
    : { kind: ValuesValueKind.Unknown };
}

function toInt32(number: number): i32 {
  "use inline";
  if (numberIsFinite(+number)) return u32OfFloat(numberRemEuclid(+Math.trunc(+number), +4294967296)) | 0;
  return 0;
}

function merge(left: Contents, right: Contents): Contents {
  if (equalsContents(left, right)) return left;
  if (left.kind === ContentsKind.Object && right.kind === ContentsKind.Object) {
    const left2 = left.value;
    const right2 = right.value;
    return { kind: ContentsKind.Object, value: left2.merge(right2) };
  }
  return { kind: ContentsKind.Variable, value: { kind: ValuesValueKind.Unknown } };
}

class OfEvaluatorPlace {
  static hashOne(self: Place): u64 {
    "use inline";
    return partsHashOne<Place>(self, placeHash_42);
  }

  static eq(self: Place, other: Place): boolean {
    "use inline";
    return placeEq(self, other);
  }
}
