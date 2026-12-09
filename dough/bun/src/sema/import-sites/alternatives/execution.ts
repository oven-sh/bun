"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, isAsciiAlphanumeric, isSame, isText, kept, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { isAsciiCode } from "../../../../rust/formatting.ts";
import { anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { type One, boxed, oneOf } from "../../../../rust/pointers.ts";
import { Records, recordsOf, recordsOver } from "../../../../rust/records.ts";
import { Vec, isSameList, mappedList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { bitOf, int, letters, rawEquals, subarray, u64, wrapU64 } from "dough";
import { u32Hash, vecRcExecutionObjectClone, vecRcExecutionObjectDefault } from "../../../common/answers.ts";
import { OfBuf, OfBytes4, OfUsize } from "../../../common/manuals.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { Split } from "../../../model/core/slice/iter.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import {
  HashMap,
  IntoKeys,
  type Iter as MapIter,
  Keys,
  hashMapHashMapSymbolIdRcExecutionValueFxBuildHasherDefault_Default,
} from "../../../model/std/collections/hash/map.ts";
import { HashSet, Iter as SetIter } from "../../../model/std/collections/hash/set.ts";
import { KNOWN_Object, KNOWN_eval, KNOWN_undefined, type SemaAtom, env, global, globalThis, resolve } from "../../atom.ts";
import {
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  MemberOwnerKind,
  OfSymbolId,
  type Parent,
  ParentKind,
  PatParentKind,
  type ScopeId,
  type SymbolId,
  scopeIdSome,
  symbolIdSome,
} from "../../bind/index.ts";
import {
  BindingInitializerKind,
  BindingKind,
  BindingTag,
  CodeUnitKind,
  bindingKindIsImmutable,
  equalsCodeUnit,
} from "../../bind/runtime.ts";
import { ConstantKind, FoldedValueKind, equalsConstant } from "../../fold.ts";
import { PathBelowFolder, PathEnd } from "../../fold/string-affixes.ts";
import {
  BinOp,
  type Call,
  type CallId,
  type CaseId,
  Chain,
  type ClassId,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_REST,
  FLAGS_STATIC,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  type Member,
  type MemberId,
  MemberKind,
  OfClassId,
  OfExprId,
  OfFnId,
  type PatId,
  PatKindTag,
  type PropKey,
  PropKeyKind,
  PropKind,
  STMT_ID_NONE,
  type Span,
  type StmtId,
  StmtKindTag,
  UnOp,
  type VarDeclId,
  VarKind,
  atomFrom,
  caseIdFrom,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInBranches,
  fileInTemplateTexts,
  memberIdFrom,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  stmtIdSome,
  varDeclIdFrom,
  varDeclIdSome,
} from "../../hir.ts";
import { type MemberKey, MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../hir/expr-flags.ts";
import { fileInRuntimeBindingKey, fileInRuntimePropertyKey } from "../../hir/runtime-syntax.ts";
import {
  Distinct,
  type Follower,
  type Held,
  HeldKind,
  type MemberName,
  MemberNameKind,
  Text,
  cloneHeld,
  equalsHeld,
  findClassNamedBy,
  heldHash,
} from "../alternatives.ts";
import { isFreeName, isProcess } from "../call-sites.ts";
import { filled256U64 } from "../../members.ts";

const HAS_SEEN_EVERY_STORE_TABLE: Lasting<Bytes[]> = [
  letters("assign"),
  letters("push"),
  letters("unshift"),
  letters("splice"),
  letters("pop"),
  letters("shift"),
];

function cloneFlow(flow: Flow): Flow {
  switch (flow.kind) {
    case FlowKind.Next:
      return { kind: FlowKind.Next };
    case FlowKind.Break:
      return { kind: FlowKind.Break };
    case FlowKind.Continue:
      return { kind: FlowKind.Continue };
    case FlowKind.Return:
      return { kind: FlowKind.Return, value: cloneValue(flow.value) };
  }
}

function cloneValue(value: ExecutionValue): ExecutionValue {
  switch (value.kind) {
    case ValueKind.Held:
      return { kind: ValueKind.Held, value: cloneHeld(value.value) };
    case ValueKind.Object:
      return { kind: ValueKind.Object, value: value.value };
    case ValueKind.Function:
      return { kind: ValueKind.Function, value: value.value };
    case ValueKind.Class:
      return { kind: ValueKind.Class, value: value.value };
    case ValueKind.Environment:
      return { kind: ValueKind.Environment };
    case ValueKind.EnvironmentVariable:
      return { kind: ValueKind.EnvironmentVariable, value: value.value };
    case ValueKind.OfEnvironment:
      return { kind: ValueKind.OfEnvironment, value: value.value };
    case ValueKind.Unknown:
      return { kind: ValueKind.Unknown };
  }
}

export function equalsFlow(flow: Flow, flow2: Flow): boolean {
  switch (flow.kind) {
    case FlowKind.Next:
      return flow2.kind === FlowKind.Next;
    case FlowKind.Break:
      return flow2.kind === FlowKind.Break;
    case FlowKind.Continue:
      return flow2.kind === FlowKind.Continue;
    case FlowKind.Return:
      return flow2.kind === FlowKind.Return && equalsValue(flow.value, flow2.value);
  }
}

export function equalsValue(value: ExecutionValue, value2: ExecutionValue): boolean {
  switch (value.kind) {
    case ValueKind.Held:
      return value2.kind === ValueKind.Held && equalsHeld(value.value, value2.value);
    case ValueKind.Object:
      return value2.kind === ValueKind.Object && value.value === value2.value;
    case ValueKind.Function:
      return value2.kind === ValueKind.Function && value.value === value2.value;
    case ValueKind.Class:
      return value2.kind === ValueKind.Class && value.value === value2.value;
    case ValueKind.Environment:
      return value2.kind === ValueKind.Environment;
    case ValueKind.EnvironmentVariable:
      return value2.kind === ValueKind.EnvironmentVariable && value.value === value2.value;
    case ValueKind.OfEnvironment:
      return value2.kind === ValueKind.OfEnvironment && value.value === value2.value;
    case ValueKind.Unknown:
      return value2.kind === ValueKind.Unknown;
  }
}

const MOST_STEPS: u32 = 1 << 15;

const MOST_STEPS_WITH_THROWS: u32 = 1 << 17;

const SIZE_OF_STEP: usize = 16;

const MOST_STATES: usize = 0x100;

const MOST_ROUNDS: usize = 8;

const DEEPEST_CALL: usize = 16;

const DEEPEST_CONSTRUCTION: usize = 64;

export function valueHash(self: ExecutionValue, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case ValueKind.Held: {
      const self0 = self.value;
      heldHash(self0, state);
      return;
    }
    case ValueKind.Object: {
      const self0 = self.value;
      state.writeUsize(self0);
      return;
    }
    case ValueKind.Function: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case ValueKind.Class: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case ValueKind.EnvironmentVariable: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case ValueKind.OfEnvironment: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    default:
      return;
  }
}

export const enum ValueKind {
  Held,
  Object,
  Function,
  Class,
  Environment,
  EnvironmentVariable,
  OfEnvironment,
  Unknown,
}
export type ExecutionValue =
  | { readonly kind: ValueKind.Held; readonly value: Held }
  | { readonly kind: ValueKind.Object; readonly value: usize }
  | { readonly kind: ValueKind.Function; readonly value: FnId }
  | { readonly kind: ValueKind.Class; readonly value: ClassId }
  | { readonly kind: ValueKind.Environment }
  | { readonly kind: ValueKind.EnvironmentVariable; readonly value: SemaAtom }
  | { readonly kind: ValueKind.OfEnvironment; readonly value: ExprId }
  | { readonly kind: ValueKind.Unknown };

export class ExecutionObject implements Value {
  constructor(
    readonly class_: ClassId | null,
    readonly isList: boolean,
    public isShared: boolean,
    public isRead: boolean,
    readonly fields: Inline<Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>>,
  ) {}

  clone(this: Pinned<ExecutionObject>): ExecutionObject {
    return new ExecutionObject(
      this.class_,
      this.isList,
      this.isShared,
      this.isRead,
      vecOf(this.fields.all().map(x => [pinned(x[0].clone()), cloneValue(x[1])])),
    );
  }

  equals(this: Pinned<ExecutionObject>, object2: Pinned<ExecutionObject>): boolean {
    return (
      this.class_ === object2.class_ &&
      this.isList === object2.isList &&
      this.isShared === object2.isShared &&
      this.isRead === object2.isRead &&
      isSameList(this.fields.all(), object2.fields.all(), (x, y) => {
        const buffer = x[0];
        const buffer2 = y[0];
        return isSame(buffer.bytes(), buffer2.bytes()) && equalsValue(x[1], y[1]);
      })
    );
  }

  cloneClone(this: Pinned<ExecutionObject>): Pinned<ExecutionObject> {
    return this.clone();
  }

  eq(this: Pinned<ExecutionObject>, other: Pinned<ExecutionObject>): boolean {
    return this.equals(other);
  }

  hash(this: Pinned<ExecutionObject>, state: Pinned<FxHasher>): void {
    const class2 = this.class_;
    state.writeIsize(bitOf(class2 !== null));
    if (class2 !== null) u32Hash(class2, state);
    state.writeU8(bitOf(this.isList));
    state.writeU8(bitOf(this.isShared));
    state.writeU8(bitOf(this.isRead));
    state.writeUsize(this.fields.length);
    for (const field of this.fields.all()) {
      const buffer = field[0];
      state.writeUsize(buffer.length);
      state.write(buffer.bytes());
      valueHash(field[1], state);
    }
  }
}

class EnvironmentVariable implements Value {
  constructor(
    public isSet: boolean | null,
    public equals_: Pinned<Buf> | null,
    readonly differs: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  clone(this: Pinned<EnvironmentVariable>): EnvironmentVariable {
    const equals = this.equals_;
    return new EnvironmentVariable(
      this.isSet,
      equals !== null ? equals.clone() : null,
      vecOf(this.differs.all().map(x => pinned(x.clone()))),
    );
  }

  equals(this: Pinned<EnvironmentVariable>, environmentVariable: Pinned<EnvironmentVariable>): boolean {
    return (
      this.isSet === environmentVariable.isSet &&
      (this.equals_ === null || environmentVariable.equals_ === null
        ? this.equals_ === null && environmentVariable.equals_ === null
        : isSame(this.equals_.bytes(), environmentVariable.equals_.bytes())) &&
      isSameList(this.differs.all(), environmentVariable.differs.all(), (x, y) => isSame(x.bytes(), y.bytes()))
    );
  }

  static default(): EnvironmentVariable {
    return new EnvironmentVariable(null, null, new Vec<Pinned<Buf>>());
  }

  hash(this: Pinned<EnvironmentVariable>, state: Pinned<FxHasher>): void {
    const isSet = this.isSet;
    state.writeIsize(bitOf(isSet !== null));
    if (isSet !== null) state.writeU8(bitOf(isSet));
    const equals = this.equals_;
    state.writeIsize(bitOf(equals !== null));
    if (equals !== null) {
      state.writeUsize(equals.length);
      state.write(equals.bytes());
    }
    state.writeUsize(this.differs.length);
    for (const differ of this.differs.all()) {
      state.writeUsize(differ.length);
      state.write(differ.bytes());
    }
  }
}

export class State implements Value {
  constructor(
    public variables: Pinned<
      Rc<
        Pinned<HashMap<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, typeof OfSymbolId>>,
        Pinned<HashMap<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, typeof OfSymbolId>>
      >
    >,
    public objects: Pinned<
      Rc<
        Pinned<Vec<Pinned<Rc<Pinned<ExecutionObject>, Pinned<ExecutionObject>>>>>,
        Pinned<Vec<Pinned<Rc<Pinned<ExecutionObject>, Pinned<ExecutionObject>>>>>
      >
    >,
    readonly environment: Inline<Pinned<Vec<[SemaAtom, Pinned<EnvironmentVariable>]>>>,
    readonly constants: Inline<Pinned<Vec<[SymbolId, boolean]>>>,
  ) {}

  moved(): State {
    return new State(this.variables, this.objects, this.environment.moved(), this.constants.moved());
  }

  become(this: Pinned<State>, other: State): void {
    this.variables = other.variables;
    this.objects = other.objects;
    this.environment.become(other.environment);
    this.constants.become(other.constants);
  }

  clone(this: Pinned<State>): State {
    return new State(
      Rc.another(this.variables.it),
      Rc.another(this.objects.it),
      vecOf(this.environment.all().map(x => [x[0], pinned(x[1].clone())])),
      this.constants.clone(),
    );
  }

  ne(this: Pinned<State>, other: Pinned<State>): boolean {
    return !this.eq(other);
  }

  static default(): State {
    "use inline";
    return new State(
      /* variables */ Rc.default_2(hashMapHashMapSymbolIdRcExecutionValueFxBuildHasherDefault_Default),
      /* objects */ Rc.default(vecRcExecutionObjectDefault),
      new Vec<[u32, Pinned<EnvironmentVariable>]>(),
      /* constants */ new Vec<[u32, boolean]>(),
    );
  }

  eq(this: Pinned<State>, other: Pinned<State>): boolean {
    return (
      isSameList(this.environment.all(), other.environment.all(), (x, y) => x[0] === y[0] && x[1].equals(y[1])) &&
      isSameList(this.constants.all(), other.constants.all(), (x, y) => x[0] === y[0] && x[1] === y[1]) &&
      (this.variables.it === other.variables.it || this.variables.it.value.eq(other.variables.it.value)) &&
      (this.objects.it === other.objects.it ||
        isSameList(this.objects.it.value.all(), other.objects.it.value.all(), (x, y) => x.eqRcExecutionObject(y)))
    );
  }

  hash(this: Pinned<State>, hasher: Pinned<FxHasher>): void {
    const iterator: Pinned<
      MapIter<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>>
    > = this.variables.it.value.iter<
      Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>,
      Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>
    >();
    let sum: u64 = 0n;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const state = fxBuildHasherBuildHasher();
      u32Hash(next[0], state);
      valueHash(next[1].it.value.value, state);
      sum = wrapU64(sum + state.finish());
    }
    hasher.writeU64(sum);
    hasher.writeUsize(this.objects.it.value.length);
    for (const item of this.objects.it.value.all()) item.hash2(hasher);
    hasher.writeUsize(this.environment.length);
    for (const item of this.environment.all()) {
      u32Hash(item[0], hasher);
      item[1].hash(hasher);
    }
    hasher.writeUsize(this.constants.length);
    for (const constant of this.constants.all()) {
      u32Hash(constant[0], hasher);
      hasher.writeU8(bitOf(constant[1]));
    }
  }

  size(this: Pinned<State>): usize {
    const all = this.objects.it.value.all();
    const x = this.variables.it.value.rows.keys.length;
    let sum: usize = 0;
    for (const item of all) sum += 1 + item.it.value.fields.length;
    return x + sum;
  }

  addObject(this: Pinned<State>, object: Pinned<ExecutionObject>): ExecutionValue {
    "use inline";
    Rc.makeMut(this.objects, vecRcExecutionObjectClone).push(Rc.of<Pinned<ExecutionObject>, Pinned<ExecutionObject>>(object));
    return { kind: ValueKind.Object, value: this.objects.it.value.length - 1 };
  }

  objectMut(this: Pinned<State>, object: usize): Pinned<ExecutionObject> {
    return Rc.makeMut_2(Rc.makeMut(this.objects, vecRcExecutionObjectClone).room[object]);
  }

  markRead(this: Pinned<State>, object: usize): void {
    "use inline";
    if (!this.objects.it.value.room[object].it.value.isRead) this.objectMut(object).isRead = true;
  }

  setVariable(this: Pinned<State>, symbol: SymbolId, value: ExecutionValue): void {
    Rc.makeMut_2(this.variables).insert(symbol, Rc.of<ExecutionValue, Gc<Ref<ExecutionValue>>>(boxed(value)));
  }

  setField(this: Pinned<State>, object: usize, key: Bytes, value: ExecutionValue): void {
    const object2 = this.objectMut(object);
    const fields = object2.fields;
    const all = fields.all();
    let field: One<[Pinned<Buf>, ExecutionValue]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (isSame(all[i][0].bytes(), key)) {
        field = oneOf(all, i);
        break;
      }
    }
    if (field !== null) {
      field[0] = [field[0][0], value];
      return;
    }
    fields.push([Buf.of(key), value]);
  }

  share(this: Pinned<State>, value: ExecutionValue): void {
    const pending = pinned(vecOf([cloneValue(value)]));
    while (pending.length > 0) {
      const value = pending.pop();
      if (value.kind === ValueKind.Object) {
        const object = value.value;
        if (!this.objects.it.value.room[object].it.value.isShared) {
          this.objectMut(object).isShared = true;
          for (const field of this.objects.it.value.room[object].it.value.fields.all()) pending.push(cloneValue(field[1]));
        }
      }
    }
  }

  environmentVariable(this: Pinned<State>, name: SemaAtom): Pinned<EnvironmentVariable> {
    const all = this.environment.all();
    const place2 = positionFrom(0, all.length, i => all[i][0] === name);
    let place: usize;
    if (place2 !== null) {
      place = place2;
    } else {
      this.environment.push([name, EnvironmentVariable.default()]);
      place = this.environment.length - 1;
    }
    return this.environment.room[place][1];
  }
}

export function flowHash(self: Flow, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(self.kind);
  if (self.kind === FlowKind.Return) {
    const self0 = self.value;
    valueHash(self0, state);
  }
}

export const enum FlowKind {
  Next,
  Break,
  Continue,
  Return,
}
export type Flow =
  | { readonly kind: FlowKind.Next }
  | { readonly kind: FlowKind.Break }
  | { readonly kind: FlowKind.Continue }
  | { readonly kind: FlowKind.Return; readonly value: ExecutionValue };

class Loop implements Value {
  constructor(
    readonly left: StmtId,
    readonly test: ExprId,
    readonly update: ExprId,
    readonly body: StmtId,
  ) {}

  static over(left: StmtId, body: StmtId): Loop {
    return new Loop(left, /* test */ EXPR_ID_NONE, /* update */ EXPR_ID_NONE, body);
  }
}

const enum UseKind {
  Over,
  MayRun,
  Within,
}
type Use = { readonly kind: UseKind.Over } | { readonly kind: UseKind.MayRun } | { readonly kind: UseKind.Within; readonly value: FnId };

const enum AroundKind {
  File,
  Function,
  Unknown,
}
type Around =
  { readonly kind: AroundKind.File } | { readonly kind: AroundKind.Function; readonly value: FnId } | { readonly kind: AroundKind.Unknown };

class Execution implements Value {
  constructor(
    readonly follower: Follower,
    readonly operands: Inline<Pinned<HashSet<ExprId, typeof OfExprId>>>,
    readonly seen: Inline<Pinned<HashMap<ExprId, Pinned<Vec<Held>> | null, typeof OfExprId>>>,
    readonly functionsRun: Inline<Pinned<HashSet<FnId, typeof OfFnId>>>,
    readonly escaped: Inline<Pinned<HashSet<FnId, typeof OfFnId>>>,
    readonly escapedClasses: Inline<Pinned<HashSet<ClassId, typeof OfClassId>>>,
    readonly keysRead: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly symbolsRead: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    readonly ends: Inline<Pinned<Records<State>>>,
    readonly unreachable: Inline<Pinned<HashSet<FnId, typeof OfFnId>>>,
    readonly calls: Inline<Pinned<Vec<FnId>>>,
    readonly loops: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly functionsRunning: Inline<Pinned<Vec<FnId>>>,
    public constructionsRunning: usize,
    readonly receivers: Inline<Pinned<Vec<ExecutionValue>>>,
    readonly attempts: Inline<Pinned<Records<Attempt>>>,
    readonly followsThrows: boolean,
    public mayThrow: boolean,
    readonly functionsAroundCode: Inline<Pinned<HashSet<FnId, typeof OfFnId>>>,
    public stepsLeft: u32,
  ) {}

  static new(follower: Follower, operands: Pinned<HashSet<ExprId, typeof OfExprId>>, followsThrows: boolean): Execution {
    const bound = follower.inputs.bound;
    const end = bound.scopes.length;
    let functionsAroundCode: Pinned<HashSet<FnId, typeof OfFnId>>;
    if (followsThrows) {
      const set = pinned(HashSet.default2<FnId, typeof OfFnId>(OfFnId));
      for (let value = 0; value < end; value++) {
        const f = (scope: ScopeId): FnId | null => {
          const scopeId = scopeIdSome(bound.scopes[scope].parent);
          if (scopeId === null) return null;
          const around = bound.codeUnit(scopeId);
          if (around.kind === CodeUnitKind.Function) {
            const function_ = around.value;
            if (!equalsCodeUnit(around, bound.codeUnit(scope))) return function_;
          }
          return null;
        };
        const value2 = f(value);
        if (value2 === null) continue;
        set.insert(value2);
      }
      functionsAroundCode = set;
    } else {
      functionsAroundCode = HashSet.default2(OfFnId);
    }
    return new Execution(
      follower,
      operands.moved(),
      /* seen */ HashMap.default2(OfExprId),
      /* functionsRun */ HashSet.default2(OfFnId),
      /* escaped */ HashSet.default2(OfFnId),
      /* escapedClasses */ HashSet.default2(OfClassId),
      /* keysRead */ HashSet.default2(OfBuf),
      /* symbolsRead */ HashSet.default2(OfSymbolId),
      /* ends */ new Records<State>(),
      /* unreachable */ HashSet.default2(OfFnId),
      /* calls */ new Vec<u32>(),
      /* loops */ new Vec<[u32, u32]>(),
      /* functionsRunning */ new Vec<u32>(),
      /* constructionsRunning */ 0,
      /* receivers */ new Vec<ExecutionValue>(),
      new Records<Attempt>(),
      followsThrows,
      /* mayThrow */ false,
      functionsAroundCode.moved(),
      /* stepsLeft */ followsThrows ? MOST_STEPS_WITH_THROWS : MOST_STEPS,
    );
  }

  findKnownValues(this: Pinned<Execution>): HashMap<ExprId, Pinned<Vec<Held>>, typeof OfExprId> {
    if (this.runFile() === null) return HashMap.default2(OfExprId);
    const next = pinned(HashMap.default2<ExprId, Pinned<Vec<Held>> | null, typeof OfExprId>(OfExprId));
    const old = next;
    this.seen.swapWith(old);
    const seen = pinned(old.intoIter());
    const map = pinned(HashMap.default2<ExprId, Pinned<Vec<Held>>, typeof OfExprId>(OfExprId));
    for (let next = seen.next_2(); next !== null; next = seen.next_2()) {
      const f = ([operand, values]: [ExprId, Pinned<Vec<Held>> | null]): [ExprId, Pinned<Vec<Held>>] | null => {
        if (values === null) return null;
        return [operand, values];
      };
      const exprIds = f(next);
      if (exprIds === null) continue;
      if (exprIds[1].length === 0) continue;
      const [k, v] = exprIds;
      map.insert(k, v);
    }
    if (map.rows.keys.length === 0) return map.moved();
    this.findUnreachableFunctions();
    if (!this.hasSeenEveryStore()) return HashMap.default2(OfExprId);
    map.retain_2((operand, given) => !this.mayRunAgain(operand));
    return map.moved();
  }

  runFile(this: Pinned<Execution>): true | null {
    const hir = this.follower.inputs.hir;
    const ends = this.runList(State.default(), hir.body);
    if (ends === null) return null;
    const all = ends.all();
    for (const [state] of all) {
      const iterator: Pinned<
        MapIter<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>>
      > = state.variables.it.value.iter<
        Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>,
        Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>
      >();
      const exported = pinned(new Vec<ExecutionValue>());
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (!this.follower.isExported(next[0])) continue;
        exported.push(cloneValue(next[1].it.value.value));
      }
      for (const value of exported.all()) this.escape(state, value);
    }
    const bound = this.follower.inputs.bound;
    const table = bound.table(bound.symbol(bound.fileSymbol).exports);
    for (const [, symbol] of table) {
      for (const declaration of bound.symbol(symbol).decls) {
        switch (declaration.kind) {
          case DeclKind.Fn: {
            const function_ = declaration.value;
            this.escaped.insert(function_);
            break;
          }
          case DeclKind.Class: {
            const class_ = declaration.value;
            this.escapeClass(class_);
            break;
          }
          case DeclKind.ExportSpec: {
            const specifier = declaration.value;
            const exportedBinding = bound.exportedBinding(specifier);
            if (exportedBinding.kind === BindingTag.Symbol) {
              const local = exportedBinding.value;
              const bindingInitializer = bound.bindingInitializer(hir, local);
              if (bindingInitializer.kind === BindingInitializerKind.Function) {
                const function_ = bindingInitializer.value;
                this.escaped.insert(function_);
              } else if (bindingInitializer.kind === BindingInitializerKind.Class) {
                const class_ = bindingInitializer.value;
                this.escapeClass(class_);
              }
            }
            break;
          }
        }
      }
    }
    const states = ends.all();
    const records = pinned(new Records<State>());
    records.reserve(states.length);
    for (const state of states) records.push(state[0]);
    this.ends.become(records);
    return true;
  }

  findUnreachableFunctions(this: Pinned<Execution>): void {
    const { hir, bound } = this.follower.inputs;
    const names = pinned(HashMap.default2<SymbolId, FnId, typeof OfSymbolId>(OfSymbolId));
    const methods = pinned(new Vec<[u32, Bytes]>());
    const end = hir.fns.length;
    for (let function_ = 0; function_ < end; function_++) {
      if (this.functionsRun.has(function_)) continue;
      if (this.escaped.has(function_)) continue;
      const symbol = this.findOnlyName(function_);
      if (symbol !== null) {
        names.insert(symbol, function_);
        this.unreachable.insert(function_);
      } else {
        const name = this.findNameOfMethod(function_);
        if (name !== null) methods.push([function_, kept(name)]);
      }
    }
    if (methods.length !== 0 && !this.callsByComputedKey()) {
      const words = pinned(HashMap.default2<Bytes, u32, typeof OfBytes4>(OfBytes4));
      const lengths = filled256U64(0n);
      for (const method of methods.all()) {
        if (method[1].length === 0) continue;
        const name = method[1];
        words.insert(name, 0);
        lengths[name[0]] |= wrapU64(1n << u64(name.length % 64));
      }
      const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(
        cowDeref_U8s(hir.text),
        it => !(isAsciiAlphanumeric(it) || it === 95 || it === 36 || !isAsciiCode(it)),
        false,
      );
      for (;;) {
        const word = iterator.next_2();
        if (word === null) break;
        if (word.length > 0) {
          const first = word[0];
          if ((lengths[first] & wrapU64(1n << u64(word.length % 64))) !== 0n) {
            const i = words.find(word);
            if (i !== null) words.rows.values.room[i] = (words.rows.values.room[i] + 1) >>> 0;
          }
        }
      }
      const bytess = methods.all();
      for (const [function_, name] of bytess) {
        const wordsIsSame = words.lookUp(name);
        if (wordsIsSame !== undefined && wordsIsSame === 1) this.unreachable.insert(function_);
      }
    }
    const uses = pinned(new Vec<[u32, u32]>());
    const end2 = hir.exprs.length;
    for (let e = 0; e < end2; e++) {
      if (hir.exprs[e].kind.kind !== ExprKindTag.Ident || this.follower.isDead(e)) continue;
      const binding = bound.binding(e);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        const function_ = names.lookUp(symbol);
        if (function_ !== undefined) {
          if (this.isCallee(e)) uses.push([function_, e]);
          else this.unreachable.remove(function_);
        }
      }
    }
    const waiting = pinned(HashMap.default2<FnId, Pinned<Vec<[FnId, ExprId]>>, typeof OfFnId>(OfFnId));
    while (uses.length > 0) {
      const [function_, e] = uses.pop();
      if (!this.unreachable.has(function_)) continue;
      const use = this.findUse(e);
      switch (use.kind) {
        case UseKind.MayRun: {
          this.unreachable.remove(function_);
          const i = waiting.find(function_);
          const fnIds = i !== null ? pinned(waiting.rows.remove_2(i)) : null;
          const all: Lasting<Pinned<Vec<[u32, u32]>>[]> = fnIds !== null ? [fnIds] : [];
          for (const part of all) {
            for (const item of part.all()) uses.push(item);
          }
          break;
        }
        case UseKind.Within: {
          const around = use.value;
          const fnIds = waiting.getOrInsertWith(around, () => new Vec<[u32, u32]>());
          fnIds.push([function_, e]);
          break;
        }
        case UseKind.Over:
          break;
      }
    }
  }

  findOnlyName(this: Pinned<Execution>, function_: FnId): SymbolId | null {
    const { hir, bound } = this.follower.inputs;
    const owner = bound.fns[function_].owner;
    let symbol: SymbolId;
    if (owner.kind === FnOwnerKind.Stmt) {
      const symbolId = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ }));
      if (symbolId === null) return null;
      symbol = symbolId;
    } else if (owner.kind === FnOwnerKind.Expr) {
      const written = owner.value;
      const whole = this.follower.outermostCast(written);
      const parentOfExpr = bound.parentOfExpr(whole);
      if (parentOfExpr.kind !== ParentKind.VarInit) return null;
      const declaration = parentOfExpr.value;
      const declaredSymbol = this.declaredSymbol(hir.varDecls[declaration].pat);
      const symbolId =
        declaredSymbol !== null ? (hir.pats[hir.varDecls[declaration].pat].kind.kind === PatKindTag.Ident ? declaredSymbol : null) : null;
      if (symbolId === null) return null;
      symbol = symbolId;
    } else {
      return null;
    }
    const isOnly = bound.storesTo(symbol).length === 0 && bound.symbol(symbol).decls.length === 1;
    return isOnly ? symbol : null;
  }

  findNameOfMethod(this: Pinned<Execution>, function_: FnId): Bytes | null {
    const { hir, bound, atoms } = this.follower.inputs;
    const owner = bound.fns[function_].owner;
    let propKey: PropKey;
    if (owner.kind === FnOwnerKind.Member && hir.members[owner.value].kind !== MemberKind.Constructor) {
      const member = owner.value;
      propKey = hir.members[member].key;
    } else if (owner.kind === FnOwnerKind.Expr) {
      const written = owner.value;
      const parentOfExpr = bound.parentOfExpr(written);
      if (parentOfExpr.kind === ParentKind.Prop) {
        const property = parentOfExpr.value;
        propKey = fileInRuntimePropertyKey(hir, property);
      } else {
        return null;
      }
    } else {
      return null;
    }
    if (propKey.kind !== PropKeyKind.Name) return null;
    const name = propKey.value;
    const atomsName = atoms.bytes(name);
    return !(
      isSame(atomsName, letters("then")) ||
      isSame(atomsName, letters("toJSON")) ||
      isSame(atomsName, letters("toString")) ||
      isSame(atomsName, letters("valueOf"))
    )
      ? atomsName
      : null;
  }

  callsByComputedKey(this: Pinned<Execution>): boolean {
    const hir = this.follower.inputs.hir;
    const end = hir.exprs.length;
    let found: boolean = false;
    for (let item = 0; item < end; item++) {
      const kind = hir.exprs[item].kind;
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
        const key = fileInMemberKey(hir, callee);
        if (key !== null && key[1].kind === MemberKeyKind.Computed) {
          found = true;
          break;
        }
      }
    }
    return found;
  }

  isCallee(this: Pinned<Execution>, e: ExprId): boolean {
    const { hir, bound } = this.follower.inputs;
    const whole = this.follower.outermostCast(e);
    const parentOfExpr = bound.parentOfExpr(whole);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const above = parentOfExpr.value;
      const kind = hir.exprs[above].kind;
      if (kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === whole) return true;
    }
    return false;
  }

  changesUnreadList(this: Pinned<Execution>, call: ExprId): boolean {
    const { hir, bound } = this.follower.inputs;
    const kind = hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return false;
    const call2 = kind.value;
    const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, hir.calls[call2].callee));
    if (key === null) return false;
    const binding = bound.binding(fileInSkipTypeAssertions(hir, key[0]));
    if (binding.kind !== BindingTag.Symbol) return false;
    const symbol = binding.value;
    if (bound.storesTo(symbol).length !== 0) return false;
    const found = this.ends.all().every(item => {
      const finish = item.variables.it.value.lookUp(symbol);
      const value = finish !== undefined ? finish.it.value.value : null;
      return (
        value !== null &&
        value.kind === ValueKind.Object &&
        item.objects.it.value.room[value.value].it.value.isList &&
        !item.objects.it.value.room[value.value].it.value.isRead
      );
    });
    return found;
  }

  hasSeenEveryStore(this: Pinned<Execution>): boolean {
    const { hir, bound } = this.follower.inputs;
    const members = this.follower.writtenNames.members(hir, bound);
    const iterator: Pinned<SetIter<Pinned<Buf>>> = new SetIter<Pinned<Buf>>(this.keysRead.all.all(), 0);
    for (let key = iterator.next(); key !== null; key = iterator.next()) {
      const name: MemberName = { kind: MemberNameKind.Public, value: this.follower.inputs.atoms.intern(key.bytes()) };
      const equalsAlternativesMemberName2 = members.families.lookUp(name);
      const all: Lasting<Pinned<Vec<u32 | null>>[]> = equalsAlternativesMemberName2 !== undefined ? [equalsAlternativesMemberName2] : [];
      for (const part of all) {
        for (const family of part.all()) {
          const x = members.byName.find([name, family]);
          if (x === null) continue;
          const written = members.byName.rows.values.room[x];
          if (written.stores.all().some(x => !this.follower.isDead(x) && this.mayRunAgain(x))) return false;
        }
      }
    }
    const changesObjects = HAS_SEEN_EVERY_STORE_TABLE;
    for (const method of changesObjects) {
      const k = this.follower.inputs.atoms.intern(method);
      const calls = members.calls.get(k);
      const all: Lasting<Pinned<Vec<u32>>[]> = calls !== null ? [calls] : [];
      let found: boolean = false;
      outer2: for (const part of all) {
        for (const item of part.all()) {
          if (!this.follower.isDead(item) && this.mayRunAgain(item) && !this.changesUnreadList(item)) {
            found = true;
            break outer2;
          }
        }
      }
      if (found) return false;
    }
    const iterator2 = pinned(new SetIter<SymbolId>(this.symbolsRead.all.all(), 0));
    let found: boolean = false;
    for (let symbol2: SymbolId | null = iterator2.next(); symbol2 !== null; symbol2 = iterator2.next()) {
      if (
        bound.storesTo(symbol2).some(x => {
          const e = x.target;
          return !this.follower.isDead(e) && this.mayRunAgain(e);
        })
      ) {
        found = true;
        break;
      }
    }
    return !found;
  }

  mayRunAgain(this: Pinned<Execution>, e: ExprId): boolean {
    "use inline";
    if (this.findUse(e).kind === UseKind.MayRun) return true;
    return false;
  }

  findUse(this: Pinned<Execution>, e: ExprId): Use {
    const { hir, bound } = this.follower.inputs;
    const place = hir.exprs[e].pos;
    if (this.loops.all().some(x => place >= x[0] && place < x[1])) return { kind: UseKind.MayRun };
    let around = this.findAround(bound.parentOfExpr(e));
    for (;;) {
      let function_: FnId;
      switch (around.kind) {
        case AroundKind.File:
          return { kind: UseKind.Over };
        case AroundKind.Unknown:
          return { kind: UseKind.MayRun };
        case AroundKind.Function: {
          const function2 = around.value;
          if (this.unreachable.has(function2)) {
            return { kind: UseKind.Within, value: function2 };
          }
          function_ = around.value;
          break;
        }
      }
      const function2 = function_;
      let finish: boolean = this.escaped.has(function2);
      if (!finish) {
        finish = !this.functionsRun.has(function2);
      }
      if (finish) return { kind: UseKind.MayRun };
      const owner = bound.fns[function2].owner;
      let around3: Around;
      switch (owner.kind) {
        case FnOwnerKind.Expr: {
          const written = owner.value;
          around3 = this.findAround(bound.parentOfExpr(written));
          break;
        }
        case FnOwnerKind.Stmt: {
          const declared = owner.value;
          around3 = this.findAround(bound.parentOfStmt(declared));
          break;
        }
        case FnOwnerKind.Member: {
          const member = owner.value;
          const item = bound.memberOwner[member];
          if (item.kind === MemberOwnerKind.Class) {
            const class_ = item.value;
            const boundItem = bound.classOwner[class_];
            if (boundItem.kind === ClassOwnerKind.Expr) {
              const written = boundItem.value;
              around3 = this.findAround(bound.parentOfExpr(written));
            } else {
              const declared = boundItem.value;
              around3 = this.findAround(bound.parentOfStmt(declared));
            }
          } else {
            around3 = { kind: AroundKind.Unknown };
          }
          break;
        }
        default:
          around3 = { kind: AroundKind.Unknown };
      }
      around = around3;
    }
  }

  findAround(this: Pinned<Execution>, parent: Parent): Around {
    const bound = this.follower.inputs.bound;
    let parent2 = parent;
    for (;;) {
      let parent3: Parent;
      switch (parent2.kind) {
        case ParentKind.Expr: {
          const above = parent2.value;
          parent3 = bound.parentOfExpr(above);
          break;
        }
        case ParentKind.Stmt: {
          const statement = parent2.value;
          parent3 = bound.parentOfStmt(statement);
          break;
        }
        case ParentKind.VarInit: {
          const declaration = parent2.value;
          parent3 = { kind: ParentKind.Stmt, value: bound.varStmt[declaration] };
          break;
        }
        case ParentKind.Prop: {
          const property = parent2.value;
          parent3 = { kind: ParentKind.Expr, value: bound.propOwner[property] };
          break;
        }
        case ParentKind.Case: {
          const case_ = parent2.value;
          parent3 = { kind: ParentKind.Stmt, value: bound.caseStmt[case_] };
          break;
        }
        case ParentKind.FnBody: {
          const function_ = parent2.value;
          return { kind: AroundKind.Function, value: function_ };
        }
        case ParentKind.File:
          return { kind: AroundKind.File };
        default:
          return { kind: AroundKind.Unknown };
      }
      parent2 = parent3;
    }
  }

  escape(this: Pinned<Execution>, state: Pinned<State>, value: ExecutionValue): void {
    const pending = pinned(vecOf([cloneValue(value)]));
    const met = pinned(HashSet.default2<usize, typeof OfUsize>(OfUsize));
    while (pending.length > 0) {
      const value = pending.pop();
      switch (value.kind) {
        case ValueKind.Function: {
          const function_ = value.value;
          this.escaped.insert(function_);
          continue;
        }
        case ValueKind.Class: {
          const class_ = value.value;
          this.escapeClass(class_);
          continue;
        }
        case ValueKind.Object: {
          const object = value.value;
          if (met.insert(object)) {
            const class_ = state.objects.it.value.room[object].it.value.class_;
            if (class_ !== null) this.escapeClass(class_);
            for (const field of state.objects.it.value.room[object].it.value.fields.all()) pending.push(cloneValue(field[1]));
            continue;
          }
          break;
        }
      }
    }
  }

  escapeClass(this: Pinned<Execution>, class_: ClassId): void {
    const hir = this.follower.inputs.hir;
    let next: ClassId | null = class_;
    for (;;) {
      if (!(next !== null && this.escapedClasses.insert(next))) break;
      const self = hir.classes[next].members;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      for (let i = from; i < end; i++) {
        const member = hir.members[memberIdFrom(i)];
        if (member.kind !== MemberKind.Property) this.escaped.insert(member.func);
      }
      next = this.findClassExtended(next);
    }
  }

  findClassExtended(this: Pinned<Execution>, class_: ClassId): ClassId | null {
    const { hir, bound } = this.follower.inputs;
    const exprId = exprIdSome(hir.classes[class_].extends_);
    if (exprId === null) return null;
    const heritage = fileInSkipTypeAssertions(hir, exprId);
    const classNamedBy = findClassNamedBy(hir, bound, heritage);
    return classNamedBy !== null && classNamedBy !== class_ ? classNamedBy : null;
  }

  merge(this: Pinned<Execution>, ways: Pinned<Vec<[Pinned<State>, boolean]>>): Pinned<Vec<[Pinned<State>, boolean]>> | null {
    if (ways.length < 2) return ways;
    const all = ways.all();
    let sum: usize = 0;
    for (const item of all) sum += item[0].size();
    const steps = Math.trunc(sum / SIZE_OF_STEP);
    if (steps > 0xffffffff) return null;
    if (this.stepsLeft < steps) return null;
    this.stepsLeft -= steps;
    const merged = pinned(Distinct.new<[Pinned<State>, boolean]>());
    for (const way of ways.all()) merged.addExecutionStateAndBoolean(way);
    return merged.all;
  }

  mergeFlow(this: Pinned<Execution>, ways: Pinned<Vec<[Pinned<State>, Flow]>>): Pinned<Vec<[Pinned<State>, Flow]>> | null {
    if (ways.length < 2) return ways;
    const all = ways.all();
    let sum: usize = 0;
    for (const item of all) sum += item[0].size();
    const steps = Math.trunc(sum / SIZE_OF_STEP);
    if (steps > 0xffffffff) return null;
    if (this.stepsLeft < steps) return null;
    this.stepsLeft -= steps;
    const merged = pinned(Distinct.new<[Pinned<State>, Flow]>());
    for (const way of ways.all()) merged.addExecutionStateAndExecutionFlow(way);
    return merged.all;
  }

  mergeValue(
    this: Pinned<Execution>,
    ways: Pinned<Vec<[Pinned<State>, ExecutionValue]>>,
  ): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    if (ways.length < 2) return ways;
    const all = ways.all();
    let sum: usize = 0;
    for (const item of all) sum += item[0].size();
    const steps = Math.trunc(sum / SIZE_OF_STEP);
    if (steps > 0xffffffff) return null;
    if (this.stepsLeft < steps) return null;
    this.stepsLeft -= steps;
    const merged = pinned(Distinct.new<[Pinned<State>, ExecutionValue]>());
    for (const way of ways.all()) merged.addExecutionStateAndExecutionValue(way);
    return merged.all;
  }

  merge_4(this: Pinned<Execution>, ways: Pinned<Vec<[Pinned<State>, true]>>): Pinned<Vec<[Pinned<State>, true]>> | null {
    if (ways.length < 2) return ways;
    const all = ways.all();
    let sum: usize = 0;
    for (const item of all) sum += item[0].size();
    const steps = Math.trunc(sum / SIZE_OF_STEP);
    if (steps > 0xffffffff) return null;
    if (this.stepsLeft < steps) return null;
    this.stepsLeft -= steps;
    const merged = pinned(Distinct.new<[Pinned<State>, true]>());
    for (const way of ways.all()) merged.addExecutionStateAndTrue(way);
    return merged.all;
  }

  mergeVecExecutionValue(
    this: Pinned<Execution>,
    ways: Pinned<Vec<[Pinned<State>, Pinned<Vec<ExecutionValue>>]>>,
  ): Pinned<Vec<[Pinned<State>, Pinned<Vec<ExecutionValue>>]>> | null {
    if (ways.length < 2) return ways;
    const all = ways.all();
    let sum: usize = 0;
    for (const item of all) sum += item[0].size();
    const steps = Math.trunc(sum / SIZE_OF_STEP);
    if (steps > 0xffffffff) return null;
    if (this.stepsLeft < steps) return null;
    this.stepsLeft -= steps;
    const merged = pinned(Distinct.new_2<[Pinned<State>, Pinned<Vec<ExecutionValue>>]>());
    for (const way of ways.all()) merged.add_9(way);
    return merged.all;
  }

  mergeVecBufAndExecutionValue(
    this: Pinned<Execution>,
    ways: Pinned<Vec<[Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>]>>,
  ): Pinned<Vec<[Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>]>> | null {
    if (ways.length < 2) return ways;
    const all = ways.all();
    let sum: usize = 0;
    for (const item of all) sum += item[0].size();
    const steps = Math.trunc(sum / SIZE_OF_STEP);
    if (steps > 0xffffffff) return null;
    if (this.stepsLeft < steps) return null;
    this.stepsLeft -= steps;
    const merged = pinned(Distinct.new_2<[Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>]>());
    for (const way of ways.all()) merged.add_10(way);
    return merged.all;
  }

  runList(this: Pinned<Execution>, state: Pinned<State>, statements: IdList<StmtId>): Pinned<Vec<[Pinned<State>, Flow]>> | null {
    const hir = this.follower.inputs.hir;
    let running: Pinned<Records<State>> = recordsOver(recordsOf([state]));
    const ended = pinned(new Vec<[Pinned<State>, Flow]>());
    const range = statements.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const next = pinned(new Vec<[Pinned<State>, Flow]>());
      for (const item of running.all()) {
        const run = this.run(item, statement);
        if (run === null) return null;
        next.add(run.all());
      }
      const nextMergeFlow = this.mergeFlow(next);
      if (nextMergeFlow === null) return null;
      if (nextMergeFlow.length > MOST_STATES) return null;
      running = new Records<State>();
      const states = nextMergeFlow.all();
      for (const [state, flow] of states) {
        if (flow.kind === FlowKind.Next) running.push(state);
        else ended.push([state, flow]);
      }
    }
    for (const item of running.all()) ended.push([item, { kind: FlowKind.Next }]);
    return ended;
  }

  limit(this: Pinned<Execution>, ways: Pinned<Vec<[Pinned<State>, boolean]>>): Pinned<Vec<[Pinned<State>, boolean]>> | null {
    "use inline";
    if (ways.length <= MOST_STATES) return ways;
    const merge = this.merge(ways);
    return merge !== null && merge.length <= MOST_STATES ? merge : null;
  }

  limit_2(this: Pinned<Execution>, ways: Pinned<Vec<[Pinned<State>, true]>>): Pinned<Vec<[Pinned<State>, true]>> | null {
    "use inline";
    if (ways.length <= MOST_STATES) return ways;
    const merge = this.merge_4(ways);
    return merge !== null && merge.length <= MOST_STATES ? merge : null;
  }

  limitVecExecutionValue(
    this: Pinned<Execution>,
    ways: Pinned<Vec<[Pinned<State>, Pinned<Vec<ExecutionValue>>]>>,
  ): Pinned<Vec<[Pinned<State>, Pinned<Vec<ExecutionValue>>]>> | null {
    "use inline";
    if (ways.length <= MOST_STATES) return ways;
    const mergeVecExecutionValue = this.mergeVecExecutionValue(ways);
    return mergeVecExecutionValue !== null && mergeVecExecutionValue.length <= MOST_STATES ? mergeVecExecutionValue : null;
  }

  limitVecBufAndExecutionValue(
    this: Pinned<Execution>,
    ways: Pinned<Vec<[Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>]>>,
  ): Pinned<Vec<[Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>]>> | null {
    "use inline";
    if (ways.length <= MOST_STATES) return ways;
    const mergeVecBufAndExecutionValue = this.mergeVecBufAndExecutionValue(ways);
    return mergeVecBufAndExecutionValue !== null && mergeVecBufAndExecutionValue.length <= MOST_STATES
      ? mergeVecBufAndExecutionValue
      : null;
  }

  setVariable(this: Pinned<Execution>, state: Pinned<State>, symbol: SymbolId, value: ExecutionValue): void {
    "use inline";
    const last = this.attempts.length - 1;
    if (this.attempts.length > 0) {
      const around = this.attempts.room[last];
      around.variables.insert(symbol);
    }
    state.setVariable(symbol, value);
  }

  setField(this: Pinned<Execution>, state: Pinned<State>, object: usize, key: Bytes, value: ExecutionValue): void {
    "use inline";
    this.noteChange(object);
    state.setField(object, key, value);
  }

  noteChange(this: Pinned<Execution>, object: usize): void {
    "use inline";
    const last = this.attempts.length - 1;
    if (this.attempts.length > 0) {
      const around = this.attempts.room[last];
      around.objects.insert(object);
    }
  }

  share(this: Pinned<Execution>, state: Pinned<State>, value: ExecutionValue): void {
    if (value.kind === ValueKind.Object) {
      const object = value.value;
      this.noteChange(object);
    }
    state.share(value);
  }

  run(this: Pinned<Execution>, state: Pinned<State>, statement: StmtId): Pinned<Vec<[Pinned<State>, Flow]>> | null {
    if (this.stepsLeft < 1) return null;
    this.stepsLeft -= 1;
    const hir = this.follower.inputs.hir;
    const kind = hir.stmts[statement].kind;
    let e: ExprId;
    let value: ExprId;
    arm2: {
      switch (kind.kind) {
        case StmtKindTag.Expr:
          e = kind.value;
          break;
        case StmtKindTag.Directive:
          e = kind.expr;
          break;
        case StmtKindTag.Var: {
          const declarations = kind.value;
          let states: Pinned<Records<State>> = recordsOver(recordsOf([state]));
          const from = declarations.start;
          const end = (declarations.start + declarations.len) >>> 0;
          for (let i = from; i < end; i++) {
            const declaration = varDeclIdFrom(i);
            const declared = hir.varDecls[declaration];
            if (exprIdIsNone(declared.init)) {
              if (hir.pats[declared.pat].kind.kind === PatKindTag.Ident) {
                const symbol = this.declaredSymbol(declared.pat);
                if (symbol !== null) {
                  for (const state of states.all()) {
                    if (!state.variables.it.value.has(symbol)) this.setVariable(state, symbol, executionUndefined());
                  }
                }
              }
              continue;
            }
            const bound = pinned(new Records<State>());
            const isName = hir.pats[declared.pat].kind.kind === PatKindTag.Ident;
            for (const state of states.all()) {
              let ways: Pinned<Vec<[Pinned<State>, ExecutionValue]>>;
              if (isName) {
                const evaluateMember = this.evaluateMember(state, declared.init);
                if (evaluateMember === null) return null;
                ways = evaluateMember;
              } else {
                const evaluate = this.evaluate(state, declared.init);
                if (evaluate === null) return null;
                ways = evaluate;
              }
              const waysStates = ways.all();
              for (const [state, value] of waysStates) {
                const kind = declared.kind;
                if (kind === VarKind.Using || kind === VarKind.AwaitUsing) this.notePossibleThrow(state);
                const withBind = this.withBind(state, declared.pat, value);
                if (withBind === null) return null;
                bound.add(withBind.all());
              }
            }
            states = bound;
          }
          const all = states.all();
          const vec = pinned(new Vec<[Pinned<State>, Flow]>());
          vec.reserve(all.length);
          for (const item of all) vec.push([item, { kind: FlowKind.Next }]);
          return vec;
        }
        case StmtKindTag.If: {
          const { test, yes, no } = kind;
          const ways = pinned(new Vec<[Pinned<State>, Flow]>());
          const decide = this.decide(state, test);
          if (decide === null) return null;
          const all = decide.all();
          for (const [state, truth] of all) {
            const branch = truth ? yes : no;
            const branch2 = stmtIdSome(branch);
            if (branch2 !== null) {
              const run2 = this.run(state, branch2);
              if (run2 === null) return null;
              ways.add(run2.all());
            } else {
              ways.push([state, { kind: FlowKind.Next }]);
            }
          }
          return this.mergeFlow(ways);
        }
        case StmtKindTag.Block: {
          const statements = kind.value;
          return this.runList(state, statements);
        }
        case StmtKindTag.ForOf: {
          const { left, expr, body, isAwait } = kind;
          return this.runForOf(state, statement, [left, expr, body], isAwait);
        }
        case StmtKindTag.ForIn: {
          const { left, expr, body } = kind;
          const ways = pinned(new Vec<[Pinned<State>, Flow]>());
          const evaluate = this.evaluate(state, expr);
          if (evaluate === null) return null;
          for (const item of evaluate.all()) {
            const state = item[0];
            if (item[1].kind === ValueKind.Unknown) this.notePossibleThrow(state);
            const around = Loop.over(left, body);
            const runLoop = this.runLoop(state, statement, around);
            if (runLoop === null) return null;
            ways.add(runLoop.all());
          }
          return this.mergeFlow(ways);
        }
        case StmtKindTag.For: {
          const { init, test, update, body } = kind;
          const init2 = stmtIdSome(init);
          let states: Pinned<Vec<[Pinned<State>, Flow]>>;
          if (init2 !== null) {
            const run2 = this.run(state, init2);
            if (run2 === null) return null;
            states = run2;
          } else {
            states = vecOf([[state, { kind: FlowKind.Next }]]);
          }
          const ways = pinned(new Vec<[Pinned<State>, Flow]>());
          const all = states.all();
          for (const [state] of all) {
            const around: Loop = new Loop(/* left */ STMT_ID_NONE, test, update, body);
            const runLoop = this.runLoop(state, statement, around);
            if (runLoop === null) return null;
            ways.add(runLoop.all());
          }
          return this.mergeFlow(ways);
        }
        case StmtKindTag.While: {
          const around = new Loop(/* left */ STMT_ID_NONE, kind.test, /* update */ EXPR_ID_NONE, kind.body);
          return this.runLoop(state, statement, around);
        }
        case StmtKindTag.DoWhile: {
          const body = kind.body;
          const around = new Loop(/* left */ STMT_ID_NONE, kind.test, /* update */ EXPR_ID_NONE, body);
          const ways = pinned(new Vec<[Pinned<State>, Flow]>());
          const run2 = this.run(state, body);
          if (run2 === null) return null;
          const all = run2.all();
          for (const [state, flow] of all) {
            if (flow.kind === FlowKind.Next || flow.kind === FlowKind.Continue) {
              const runLoop = this.runLoop(state, statement, around);
              if (runLoop === null) return null;
              ways.add(runLoop.all());
            } else if (flow.kind === FlowKind.Break) {
              ways.push([state, { kind: FlowKind.Next }]);
            } else {
              ways.push([state, flow]);
            }
          }
          return this.mergeFlow(ways);
        }
        case StmtKindTag.Switch:
          return this.runSwitch(state, kind.expr, kind.cases);
        case StmtKindTag.Try: {
          const { block, param, handler } = kind;
          const finalizer = stmtIdSome(kind.finalizer);
          if (finalizer === null) return this.runCaught(state, block, param, handler);
          this.mayThrow = true;
          const followsThrows = this.followsThrows;
          if (followsThrows) this.beginAttempt(state);
          const ways = this.runCaught(state, block, param, handler);
          const thrown = followsThrows ? pinned(this.endAttempt(true)) : pinned(new Records<State>());
          const ends = pinned(new Vec<[Pinned<State>, Flow]>());
          if (ways === null) return null;
          const all = ways.all();
          for (const [state, flow] of all) {
            const run2 = this.run(state, finalizer);
            if (run2 === null) return null;
            const states = run2.all();
            for (const [state, last] of states) {
              const lastFlow = last.kind === FlowKind.Next ? cloneFlow(flow) : last;
              ends.push([state, lastFlow]);
            }
          }
          const states = thrown.all();
          const thrown2 = pinned(new Vec<[Pinned<State>, true]>());
          thrown2.reserve(states.length);
          for (const state of states) thrown2.push([state, true]);
          const merge = this.merge_4(thrown2);
          if (merge === null) return null;
          const mergeStates = merge.all();
          for (const [state] of mergeStates) {
            const run2 = this.run(state, finalizer);
            if (run2 === null) return null;
            const states = run2.all();
            for (const [state, last] of states) {
              if (last.kind === FlowKind.Next) {
                if (this.noteThrow(state) === null) return null;
              } else {
                ends.push([state, last]);
              }
            }
          }
          return this.mergeFlow(ends);
        }
        case StmtKindTag.Throw: {
          const thrown = kind.value;
          const evaluate = this.evaluate(state, thrown);
          if (evaluate === null) return null;
          for (const item of evaluate.all()) {
            const state = item[0];
            this.escape(state, item[1]);
            if (this.noteThrow(state) === null) return null;
          }
          return new Vec<[Pinned<State>, Flow]>();
        }
        case StmtKindTag.Return: {
          const value = exprIdSome(kind.value);
          if (value !== null) {
            const evaluate = this.evaluate(state, value);
            if (evaluate === null) return null;
            const all = evaluate.all();
            const vec = pinned(new Vec<[Pinned<State>, Flow]>());
            vec.reserve(all.length);
            for (const item of all) vec.push([item[0], { kind: FlowKind.Return, value: item[1] }]);
            return vec;
          }
          return vecOf<[Pinned<State>, Flow]>([[state, { kind: FlowKind.Return, value: executionUndefined() }]]);
        }
        case StmtKindTag.Class: {
          const class_ = kind.value;
          const runClass = this.runClass(state, class_);
          if (runClass === null) return null;
          const all = runClass.all();
          const vec = pinned(new Vec<[Pinned<State>, Flow]>());
          vec.reserve(all.length);
          for (const item of all) vec.push([item, { kind: FlowKind.Next }]);
          return vec;
        }
        case StmtKindTag.Break:
          if (kind.value === 240) return vecOf<[Pinned<State>, Flow]>([[state, { kind: FlowKind.Break }]]);
          return null;
        case StmtKindTag.Continue:
          if (kind.value === 240) return vecOf<[Pinned<State>, Flow]>([[state, { kind: FlowKind.Continue }]]);
          return null;
        case StmtKindTag.ExportDefault:
          value = kind.value;
          break arm2;
        case StmtKindTag.ExportAssign:
          value = kind.value;
          break arm2;
        case StmtKindTag.Labeled:
        case StmtKindTag.With:
        case StmtKindTag.Module:
          return null;
        default:
          return vecOf<[Pinned<State>, Flow]>([[state, { kind: FlowKind.Next }]]);
      }
      const ways = this.evaluate(state, e);
      if (ways === null) return null;
      const all = ways.all();
      const vec = pinned(new Vec<[Pinned<State>, Flow]>());
      vec.reserve(all.length);
      for (const item of all) vec.push([item[0], { kind: FlowKind.Next }]);
      return vec;
    }
    const ways = this.evaluate(state, value);
    if (ways === null) return null;
    for (const way of ways.all()) {
      const state = way[0];
      this.escape(state, way[1]);
    }
    const states = ways.all();
    const vec = pinned(new Vec<[Pinned<State>, Flow]>());
    vec.reserve(states.length);
    for (const state of states) vec.push([state[0], { kind: FlowKind.Next }]);
    return vec;
  }

  runCaught(
    this: Pinned<Execution>,
    state: Pinned<State>,
    block: StmtId,
    param: VarDeclId,
    handler: StmtId,
  ): Pinned<Vec<[Pinned<State>, Flow]>> | null {
    const hir = this.follower.inputs.hir;
    if (this.followsThrows && stmtIdIsNone(handler)) return this.run(state, block);
    this.beginAttempt(state);
    const ways = this.run(state, block);
    const thrown = pinned(this.endAttempt(stmtIdIsSome(handler)));
    if (ways === null) return null;
    const handler2 = stmtIdSome(handler);
    if (handler2 !== null) {
      const all = thrown.all();
      const thrown2 = pinned(new Vec<[Pinned<State>, true]>());
      thrown2.reserve(all.length);
      for (const item of all) thrown2.push([item, true]);
      const merge = this.merge_4(thrown2);
      if (merge === null) return null;
      const states = merge.all();
      for (const [state] of states) {
        const param2 = varDeclIdSome(param);
        let states2: Pinned<Records<State>>;
        if (param2 !== null) {
          const withBind = this.withBind(state, hir.varDecls[param2].pat, { kind: ValueKind.Unknown });
          if (withBind === null) return null;
          states2 = withBind;
        } else {
          states2 = recordsOver(recordsOf([state]));
        }
        for (const item of states2.all()) {
          const run = this.run(item, handler2);
          if (run === null) return null;
          ways.add(run.all());
        }
      }
    }
    return this.mergeFlow(ways);
  }

  beginAttempt(this: Pinned<Execution>, state: Pinned<State>): void {
    this.attempts.push(
      new Attempt(
        /* before */ state.clone(),
        /* thrown */ new Records<State>(),
        /* hasCalls */ false,
        /* variables */ HashSet.default2(OfSymbolId),
        /* objects */ HashSet.default2(OfUsize),
      ),
    );
  }

  notePossibleThrow(this: Pinned<Execution>, state: Pinned<State>): void {
    const last = this.attempts.length - 1;
    if (this.attempts.length === 0) return;
    const around = this.attempts.room[last];
    this.mayThrow = true;
    if (!this.followsThrows || around.hasCalls) return;
    around.thrown.push(state.clone());
    if (around.thrown.length > 2 * MOST_STATES) {
      const all = around.thrown.taken().all();
      const vec = pinned(new Vec<[Pinned<State>, true]>());
      vec.reserve(all.length);
      for (const item of all) vec.push([item, true]);
      const thrown = this.limit_2(vec);
      const last = this.attempts.length - 1;
      if (this.attempts.length > 0) {
        const around = this.attempts.room[last];
        if (thrown !== null) {
          const states = thrown.all();
          const records = pinned(new Records<State>());
          records.reserve(states.length);
          for (const state of states) records.push(state[0]);
          around.thrown.become(records);
          return;
        }
        around.hasCalls = true;
      }
    }
  }

  noteConversion(this: Pinned<Execution>, state: Pinned<State>, values: Lasting<ExecutionValue[]>): void {
    const found = values.every(item => {
      if (item.kind === ValueKind.Held && item.value.kind === HeldKind.Primitive) {
        const constant = item.value.value;
        return constant.kind !== ConstantKind.BigInt;
      }
      if (
        (item.kind === ValueKind.Held &&
          (item.value.kind === HeldKind.Text || item.value.kind === HeldKind.Url || item.value.kind === HeldKind.Resolved)) ||
        item.kind === ValueKind.EnvironmentVariable ||
        item.kind === ValueKind.OfEnvironment
      ) {
        return true;
      }
      return false;
    });
    if (!found) this.notePossibleThrow(state);
  }

  noteMemberRead(this: Pinned<Execution>, state: Pinned<State>, object: ExecutionValue, isOptional: boolean): void {
    let isSafe: boolean;
    switch (object.kind) {
      case ValueKind.Object:
      case ValueKind.Function:
      case ValueKind.Environment:
        isSafe = true;
        break;
      case ValueKind.Held:
        if (
          object.value.kind === HeldKind.Primitive &&
          (object.value.value.kind === ConstantKind.Undefined || object.value.value.kind === ConstantKind.Null)
        ) {
          isSafe = isOptional;
          break;
        }
        isSafe = true;
        break;
      case ValueKind.EnvironmentVariable:
        isSafe = isOptional;
        break;
      default:
        isSafe = false;
    }
    if (!isSafe) this.notePossibleThrow(state);
  }

  noteThrow(this: Pinned<Execution>, state: Pinned<State>): true | null {
    const last = this.attempts.length - 1;
    if (this.attempts.length === 0) return true;
    const around = this.attempts.room[last];
    around.thrown.push(state);
    if (around.thrown.length > 2 * MOST_STATES) {
      const all = around.thrown.taken().all();
      const vec = pinned(new Vec<[Pinned<State>, true]>());
      vec.reserve(all.length);
      for (const item of all) vec.push([item, true]);
      const limit = this.limit_2(vec);
      if (limit === null) return null;
      const states = limit.all();
      const last = this.attempts.length - 1;
      if (this.attempts.length > 0) {
        const around = this.attempts.room[last];
        const records = pinned(new Records<State>());
        records.reserve(states.length);
        for (const state of states) records.push(state[0]);
        around.thrown.become(records);
      }
    }
    return true;
  }

  endAttempt(this: Pinned<Execution>, isCaught: boolean): Records<State> {
    const attempt: Pinned<Attempt> | null = this.attempts.length > 0 ? this.attempts.pop() : null;
    if (attempt === null) return new Records<State>();
    const thrown = pinned(attempt.thrown.moved());
    if (attempt.hasCalls && isCaught) {
      const state = pinned(attempt.before.moved());
      const iterator: Pinned<SetIter<SymbolId>> = new SetIter<SymbolId>(attempt.variables.all.all(), 0);
      for (let iteratorSymbol: SymbolId | null = iterator.next(); iteratorSymbol !== null; iteratorSymbol = iterator.next()) {
        state.setVariable(iteratorSymbol, { kind: ValueKind.Unknown });
      }
      const count = state.objects.it.value.length;
      const iterator2: Pinned<SetIter<usize>> = new SetIter<usize>(attempt.objects.all.all(), 0);
      for (let object2: usize | null = iterator2.next(); object2 !== null; object2 = iterator2.next()) {
        if (object2 >= count) continue;
        state.share({ kind: ValueKind.Object, value: object2 });
      }
      state.constants.retain(it => !attempt.variables.has(it[0]));
      thrown.push(state);
    }
    const last = this.attempts.length - 1;
    if (this.attempts.length > 0) {
      const around = this.attempts.room[last];
      around.variables.extend2HashSet(attempt.variables.moved());
      around.objects.extend2HashSet(attempt.objects.moved());
      around.hasCalls ||= attempt.hasCalls && !isCaught;
    }
    return thrown.moved();
  }

  runForOf(
    this: Pinned<Execution>,
    state: Pinned<State>,
    statement: StmtId,
    given: [StmtId, ExprId, StmtId],
    isAwait: boolean,
  ): Pinned<Vec<[Pinned<State>, Flow]>> | null {
    const [left, expr, body] = given;
    const ends = pinned(new Vec<[Pinned<State>, Flow]>());
    const evaluate = this.evaluate(state, expr);
    if (evaluate === null) return null;
    const all = evaluate.all();
    for (const [state, list] of all) {
      if (!(list.kind === ValueKind.Object && state.objects.it.value.room[list.value].it.value.isList && !isAwait)) {
        this.notePossibleThrow(state);
        const around = Loop.over(left, body);
        const runLoop = this.runLoop(state, statement, around);
        if (runLoop === null) return null;
        ends.add(runLoop.all());
        continue;
      }
      const object = list.value;
      state.markRead(object);
      const items: Pinned<Vec<[Pinned<Buf>, ExecutionValue]>> = vecOf(
        state.objects.it.value.room[object].it.value.fields.all().map(x => [pinned(x[0].clone()), cloneValue(x[1])]),
      );
      let running: Pinned<Records<State>> = recordsOver(recordsOf([state]));
      const bufs: Lasting<[Pinned<Buf>, ExecutionValue][]> = items.all();
      for (const [, item] of bufs) {
        const after = pinned(new Vec<[Pinned<State>, true]>());
        for (const item2 of running.all()) {
          const bindLeft = this.bindLeft(item2, left, cloneValue(item));
          if (bindLeft === null) return null;
          for (const item of bindLeft.all()) {
            const run = this.run(item, body);
            if (run === null) return null;
            const states = run.all();
            for (const [state, flow] of states) {
              if (flow.kind === FlowKind.Next || flow.kind === FlowKind.Continue) after.push([state, true]);
              else if (flow.kind === FlowKind.Break) ends.push([state, { kind: FlowKind.Next }]);
              else ends.push([state, flow]);
            }
          }
        }
        const after2 = this.merge_4(after);
        if (after2 === null) return null;
        if (after2.length > MOST_STATES) return null;
        const states = after2.all();
        const records = pinned(new Records<State>());
        records.reserve(states.length);
        for (const state of states) records.push(state[0]);
        running = records;
      }
      for (const item of running.all()) ends.push([item, { kind: FlowKind.Next }]);
    }
    return this.mergeFlow(ends);
  }

  bindLeft(this: Pinned<Execution>, state: Pinned<State>, left: StmtId, value: ExecutionValue): Pinned<Records<State>> | null {
    const hir = this.follower.inputs.hir;
    const kind = hir.stmts[left].kind;
    if (kind.kind === StmtKindTag.Var) {
      const declarations = kind.value;
      const fromStart = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      if (fromStart >= end) return null;
      const pattern = hir.varDecls[varDeclIdFrom(fromStart)].pat;
      return this.withBind(state, pattern, value);
    }
    if (kind.kind === StmtKindTag.Expr) {
      const target = kind.value;
      return this.store(state, target, value);
    }
    return null;
  }

  runLoop(this: Pinned<Execution>, state: Pinned<State>, statement: StmtId, around: Loop): Pinned<Vec<[Pinned<State>, Flow]>> | null {
    const hir = this.follower.inputs.hir;
    const firstCall = this.calls.length;
    const met = pinned(Distinct.newState());
    let pending: Pinned<Records<State>> = recordsOver(recordsOf([state]));
    let ends: Pinned<Vec<[Pinned<State>, Flow]>> = new Vec<[Pinned<State>, Flow]>();
    for (let round = 0; ; round++) {
      if (round === MOST_ROUNDS) {
        this.loops.push([hir.stmts[statement].start, hir.stmts[statement].loc.end]);
        this.escaped.extend<Lasting<FnId[]>>(subarray(this.calls.room, firstCall, this.calls.length));
        for (const item of pending.all()) ends.push([item, { kind: FlowKind.Next }]);
        break;
      }
      const entered = pinned(new Records<State>());
      for (const item of pending.all()) {
        const count = met.all.length;
        met.addState(item.clone());
        if (met.all.length === count) continue;
        if (stmtIdIsSome(around.left)) {
          ends.push([item.clone(), { kind: FlowKind.Next }]);
          const bindLeft = this.bindLeft(item, around.left, { kind: ValueKind.Unknown });
          if (bindLeft === null) return null;
          entered.add(bindLeft.all());
        } else if (exprIdIsSome(around.test)) {
          const decide = this.decide(item, around.test);
          if (decide === null) return null;
          const states = decide.all();
          for (const [state, truth] of states) {
            if (truth) entered.push(state);
            else ends.push([state, { kind: FlowKind.Next }]);
          }
        } else {
          entered.push(item);
        }
      }
      const after = pinned(new Vec<[Pinned<State>, true]>());
      for (const item of entered.all()) {
        const run = this.run(item, around.body);
        if (run === null) return null;
        const states = run.all();
        for (const [state, flow] of states) {
          switch (flow.kind) {
            case FlowKind.Next:
            case FlowKind.Continue:
              if (exprIdIsSome(around.update)) {
                const ways = this.evaluate(state, around.update);
                if (ways === null) return null;
                for (const way of ways.all()) after.push([way[0], true]);
                break;
              }
              after.push([state, true]);
              break;
            case FlowKind.Break:
              ends.push([state, { kind: FlowKind.Next }]);
              break;
            default:
              ends.push([state, flow]);
          }
        }
      }
      const merge = this.merge_4(after);
      if (merge === null) return null;
      const states = merge.all();
      const records = pinned(new Records<State>());
      records.reserve(states.length);
      for (const state of states) records.push(state[0]);
      pending = records;
      const mergeFlow = this.mergeFlow(ends);
      if (mergeFlow === null) return null;
      ends = mergeFlow;
      if (pending.length === 0) break;
      if (pending.length + ends.length > MOST_STATES) return null;
    }
    return ends;
  }

  runSwitch(this: Pinned<Execution>, state: Pinned<State>, expr: ExprId, cases: Span<CaseId>): Pinned<Vec<[Pinned<State>, Flow]>> | null {
    const hir = this.follower.inputs.hir;
    const ends = pinned(new Vec<[Pinned<State>, Flow]>());
    const evaluate = this.evaluate(state, expr);
    if (evaluate === null) return null;
    const all = evaluate.all();
    for (const [state, value] of all) {
      let testing: Pinned<Records<State>> = recordsOver(recordsOf([state]));
      const entered = pinned(new Vec<[Pinned<State>, usize]>());
      const from = cases.start;
      const end = (cases.start + cases.len) >>> 0;
      const count = end - from;
      for (let place = 0; place < count; place++) {
        const case_ = caseIdFrom(from + place);
        const test = exprIdSome(hir.cases[case_].test);
        if (test === null) continue;
        const after = pinned(new Records<State>());
        for (const item of testing.all()) {
          const evaluate = this.evaluate(item, test);
          if (evaluate === null) return null;
          const states = evaluate.all();
          for (const [state, tested] of states) {
            const compare = this.compare(state, value, tested).all();
            for (const [state, isEqual] of compare) {
              if (isEqual) entered.push([state, place]);
              else after.push(state);
            }
          }
        }
        testing = after;
      }
      const fromStart = cases.start;
      const end2 = (cases.start + cases.len) >>> 0;
      const default_ = positionFrom(fromStart, end2, i => exprIdIsNone(hir.cases[caseIdFrom(i)].test));
      if (default_ !== null) {
        for (const item of testing.all()) entered.push([item, default_]);
      } else {
        for (const item of testing.all()) ends.push([item, { kind: FlowKind.Next }]);
      }
      const states = entered.all();
      for (const [state, place] of states) {
        let running: Pinned<Records<State>> = recordsOver(recordsOf([state]));
        const fromStart = cases.start;
        const end = (cases.start + cases.len) >>> 0;
        const from2 = fromStart + place;
        for (let i = from2; i < end; i++) {
          const case_ = caseIdFrom(i);
          const after = pinned(new Records<State>());
          for (const item of running.all()) {
            const runList = this.runList(item, hir.cases[case_].body);
            if (runList === null) return null;
            const states = runList.all();
            for (const [state, flow] of states) {
              if (flow.kind === FlowKind.Next) after.push(state);
              else if (flow.kind === FlowKind.Break) ends.push([state, { kind: FlowKind.Next }]);
              else ends.push([state, flow]);
            }
          }
          running = after;
        }
        for (const item of running.all()) ends.push([item, { kind: FlowKind.Next }]);
      }
    }
    return this.mergeFlow(ends);
  }

  compare(this: Pinned<Execution>, state: Pinned<State>, left: ExecutionValue, right: ExecutionValue): Vec<[Pinned<State>, boolean]> {
    const atoms = this.follower.inputs.atoms;
    if (left.kind === ValueKind.EnvironmentVariable || right.kind === ValueKind.EnvironmentVariable) {
      const name =
        left.kind === ValueKind.EnvironmentVariable
          ? left.value
          : right.kind === ValueKind.EnvironmentVariable
            ? right.value
            : unreachable();
      const other =
        left.kind === ValueKind.EnvironmentVariable ? right : right.kind === ValueKind.EnvironmentVariable ? left : unreachable();
      const variable = state.environmentVariable(name);
      let buf: Pinned<Buf> | null;
      done2: {
        if (other.kind === ValueKind.Held && other.value.kind === HeldKind.Text) {
          const text = other.value.value;
          if (text.end === null && !text.startsAtOwnDirectory && !text.isFileUrl) {
            buf = text.start.clone();
            break done2;
          }
        }
        if (other.kind === ValueKind.Held && other.value.kind === HeldKind.Primitive && other.value.value.kind === ConstantKind.String) {
          const text = other.value.value.value;
          buf = Buf.of(atoms.bytes(text));
        } else {
          buf = null;
        }
      }
      if (buf === null) {
        if (other.kind === ValueKind.Held && other.value.kind === HeldKind.Primitive) {
          if (!equalsValue(other, executionUndefined())) return vecOf<[Pinned<State>, boolean]>([[state, false]]);
          const equals = variable.equals_;
          const isSet = variable.isSet;
          if (equals !== null || (isSet !== null && isSet)) return vecOf<[Pinned<State>, boolean]>([[state, false]]);
          return vecOf<[Pinned<State>, boolean]>([
            [state.clone(), true],
            [state, false],
          ]);
        }
        return vecOf<[Pinned<State>, boolean]>([
          [state.clone(), true],
          [state, false],
        ]);
      }
      const text = buf;
      const known = variable.equals_;
      if (known !== null) {
        const isEqual = isSame(known.bytes(), text.bytes());
        return vecOf<[Pinned<State>, boolean]>([[state, isEqual]]);
      }
      const isEmpty = text.length === 0;
      if (variable.differs.all().some(other => isSame(other.bytes(), text.bytes())) || variable.isSet === isEmpty)
        return vecOf<[Pinned<State>, boolean]>([[state, false]]);
      const equal = pinned(state.clone());
      const equalVariable = equal.environmentVariable(name);
      equalVariable.equals_ = text.clone();
      equalVariable.isSet = !isEmpty;
      state.environmentVariable(name).differs.push(text);
      return vecOf<[Pinned<State>, boolean]>([
        [equal, true],
        [state, false],
      ]);
    }
    if (
      left.kind === ValueKind.Held &&
      left.value.kind === HeldKind.Primitive &&
      right.kind === ValueKind.Held &&
      right.value.kind === HeldKind.Primitive
    ) {
      const left2 = left.value.value;
      const right2 = right.value.value;
      const isEqual = equalsConstant(left2, right2);
      return vecOf<[Pinned<State>, boolean]>([[state, isEqual]]);
    }
    let buf: Pinned<Buf> | null;
    done: {
      if (left.kind === ValueKind.Held && left.value.kind === HeldKind.Text) {
        const text = left.value.value;
        if (text.end === null && !text.startsAtOwnDirectory && !text.isFileUrl) {
          buf = text.start.clone();
          break done;
        }
      }
      if (left.kind === ValueKind.Held && left.value.kind === HeldKind.Primitive && left.value.value.kind === ConstantKind.String) {
        const text = left.value.value.value;
        buf = Buf.of(atoms.bytes(text));
      } else {
        buf = null;
      }
    }
    let buf2: Pinned<Buf> | null;
    done2: {
      if (right.kind === ValueKind.Held && right.value.kind === HeldKind.Text) {
        const text = right.value.value;
        if (text.end === null && !text.startsAtOwnDirectory && !text.isFileUrl) {
          buf2 = text.start.clone();
          break done2;
        }
      }
      if (right.kind === ValueKind.Held && right.value.kind === HeldKind.Primitive && right.value.value.kind === ConstantKind.String) {
        const text = right.value.value.value;
        buf2 = Buf.of(atoms.bytes(text));
      } else {
        buf2 = null;
      }
    }
    if (buf !== null && buf2 !== null) return vecOf<[Pinned<State>, boolean]>([[state, isSame(buf.bytes(), buf2.bytes())]]);
    return vecOf<[Pinned<State>, boolean]>([
      [state.clone(), true],
      [state, false],
    ]);
  }

  compareLoosely(
    this: Pinned<Execution>,
    state: Pinned<State>,
    left: ExecutionValue,
    right: ExecutionValue,
  ): Vec<[Pinned<State>, boolean]> {
    const holds =
      left.kind === ValueKind.Held &&
      left.value.kind === HeldKind.Primitive &&
      (left.value.value.kind === ConstantKind.Undefined || left.value.value.kind === ConstantKind.Null) &&
      right.kind === ValueKind.Held &&
      right.value.kind === HeldKind.Primitive &&
      (right.value.value.kind === ConstantKind.Undefined || right.value.value.kind === ConstantKind.Null);
    if (holds) return vecOf<[Pinned<State>, boolean]>([[state, true]]);
    if (left.kind === ValueKind.EnvironmentVariable) {
      if (
        right.kind === ValueKind.Held &&
        right.value.kind === HeldKind.Primitive &&
        (right.value.value.kind === ConstantKind.Undefined || right.value.value.kind === ConstantKind.Null)
      )
        return this.compare(state, left, executionUndefined());
    }
    if (right.kind === ValueKind.EnvironmentVariable) {
      if (
        left.kind === ValueKind.Held &&
        left.value.kind === HeldKind.Primitive &&
        (left.value.value.kind === ConstantKind.Undefined || left.value.value.kind === ConstantKind.Null)
      )
        return this.compare(state, right, executionUndefined());
    }
    const holds2 =
      (left.kind === ValueKind.Held &&
        left.value.kind === HeldKind.Primitive &&
        (left.value.value.kind === ConstantKind.Undefined || left.value.value.kind === ConstantKind.Null)) ||
      (right.kind === ValueKind.Held &&
        right.value.kind === HeldKind.Primitive &&
        (right.value.value.kind === ConstantKind.Undefined || right.value.value.kind === ConstantKind.Null));
    if (holds2) return this.compare(state, left, right);
    if (
      (left.kind === ValueKind.EnvironmentVariable || (left.kind === ValueKind.Held && left.value.kind === HeldKind.Primitive)) &&
      (right.kind === ValueKind.EnvironmentVariable || (right.kind === ValueKind.Held && right.value.kind === HeldKind.Primitive))
    ) {
      const x: int | null =
        left.kind === ValueKind.Held && left.value.kind === HeldKind.Primitive && left.value.value.kind === ConstantKind.String
          ? null
          : left.kind === ValueKind.Held && left.value.kind === HeldKind.Primitive
            ? left.value.value.kind
            : null;
      const rightX: int | null =
        right.kind === ValueKind.Held && right.value.kind === HeldKind.Primitive && right.value.value.kind === ConstantKind.String
          ? null
          : right.kind === ValueKind.Held && right.value.kind === HeldKind.Primitive
            ? right.value.value.kind
            : null;
      if (x !== rightX)
        return vecOf<[Pinned<State>, boolean]>([
          [state.clone(), true],
          [state, false],
        ]);
    }
    return this.compare(state, left, right);
  }

  decide(this: Pinned<Execution>, state: Pinned<State>, test: ExprId): Pinned<Vec<[Pinned<State>, boolean]>> | null {
    const { hir, bound } = this.follower.inputs;
    const test2 = fileInSkipTypeAssertions(hir, test);
    const kind = hir.exprs[test2].kind;
    switch (kind.kind) {
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not) {
          const decide2 = this.decide(state, kind.operand);
          if (decide2 === null) return null;
          const all = decide2.all();
          const vec = pinned(new Vec<[Pinned<State>, boolean]>());
          vec.reserve(all.length);
          for (const item of all) vec.push([item[0], !item[1]]);
          return vec;
        }
        break;
      case ExprKindTag.Binary: {
        const op = kind.op;
        switch (op) {
          case BinOp.And:
          case BinOp.Or: {
            const { left, right } = kind;
            const ways = pinned(new Vec<[Pinned<State>, boolean]>());
            const decide2 = this.decide(state, left);
            if (decide2 === null) return null;
            const all = decide2.all();
            for (const [state, truth] of all) {
              if (truth === ((op as BinOp) === BinOp.And)) {
                const decide2 = this.decide(state, right);
                if (decide2 === null) return null;
                ways.add(decide2.all());
              } else {
                ways.push([state, truth]);
              }
            }
            return this.limit(ways);
          }
          case BinOp.EqEqEq:
          case BinOp.NotEqEq:
          case BinOp.EqEq:
          case BinOp.NotEq: {
            const { left, right } = kind;
            const binOp = op as BinOp;
            const isNegated = binOp === BinOp.NotEqEq || binOp === BinOp.NotEq;
            const binOp2 = op as BinOp;
            const isLoose = binOp2 === BinOp.EqEq || binOp2 === BinOp.NotEq;
            const ways = pinned(new Vec<[Pinned<State>, boolean]>());
            const evaluate = this.evaluate(state, left);
            if (evaluate === null) return null;
            const all = evaluate.all();
            for (const [state, first] of all) {
              const evaluate = this.evaluate(state, right);
              if (evaluate === null) return null;
              const states = evaluate.all();
              for (const [state, second] of states) {
                this.noteOperation(state, op, first, second);
                const compared = isLoose ? pinned(this.compareLoosely(state, first, second)) : pinned(this.compare(state, first, second));
                for (const item of compared.all()) ways.push([item[0], item[1] !== isNegated]);
              }
            }
            return ways;
          }
        }
        break;
      }
    }
    const ways = pinned(new Vec<[Pinned<State>, boolean]>());
    const evaluate = this.evaluate(state, test2);
    if (evaluate === null) return null;
    const all = evaluate.all();
    for (const [state, value] of all) {
      const kind = hir.exprs[test2].kind;
      const binding = bound.binding(test2);
      const constant =
        kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol && bound.bindingKind(binding.value) === BindingKind.Const
          ? binding.value
          : null;
      ways.add(this.findTruth(state, value, constant).all());
    }
    return ways;
  }

  findTruth(
    this: Pinned<Execution>,
    state: Pinned<State>,
    value: ExecutionValue,
    constant: SymbolId | null,
  ): Vec<[Pinned<State>, boolean]> {
    let truth: boolean | null;
    matched: {
      switch (value.kind) {
        case ValueKind.Held: {
          const x = value.value;
          switch (x.kind) {
            case HeldKind.Text: {
              const text = x.value;
              if (text.end === null) truth = text.start.length !== 0;
              else truth = text.start.length !== 0 ? true : null;
              break matched;
            }
            case HeldKind.Primitive: {
              const constant = x.value;
              switch (constant.kind) {
                case ConstantKind.Undefined:
                case ConstantKind.Null:
                  truth = false;
                  break;
                case ConstantKind.Boolean:
                  truth = constant.value;
                  break;
                case ConstantKind.Number: {
                  const number = constant.value;
                  truth = number !== 0 && rawEquals(number, number);
                  break;
                }
                case ConstantKind.String: {
                  const text = constant.value;
                  truth = this.follower.inputs.atoms.bytes(text).length !== 0;
                  break;
                }
                case ConstantKind.BigInt:
                  truth = null;
                  break;
              }
              break matched;
            }
            case HeldKind.Url:
            case HeldKind.Resolved:
              truth = true;
              break matched;
            default:
              truth = null;
              break matched;
          }
          unreachable();
        }
        case ValueKind.Object:
        case ValueKind.Function:
        case ValueKind.Class:
        case ValueKind.Environment:
          truth = true;
          break;
        case ValueKind.EnvironmentVariable: {
          const name = value.value;
          const variable = state.environmentVariable(name);
          if (variable.isSet === null) {
            const set = pinned(state.clone());
            set.environmentVariable(name).isSet = true as boolean | null;
            state.environmentVariable(name).isSet = false as boolean | null;
            return vecOf<[Pinned<State>, boolean]>([
              [set, true],
              [state, false],
            ]);
          }
          truth = variable.isSet;
          break;
        }
        case ValueKind.OfEnvironment:
        case ValueKind.Unknown:
          truth = null;
          break;
      }
    }
    if (truth !== null) return vecOf<[Pinned<State>, boolean]>([[state, truth]]);
    if (constant === null)
      return vecOf<[Pinned<State>, boolean]>([
        [state.clone(), true],
        [state, false],
      ]);
    const result = state.constants.all().find(item => item[0] === constant) ?? null;
    if (result !== null) {
      const truth = result[1];
      return vecOf<[Pinned<State>, boolean]>([[state, truth]]);
    }
    const state2 = pinned(state.clone());
    state2.constants.push([constant, true]);
    const state3 = pinned(state.clone());
    state3.constants.push([constant, false]);
    return vecOf<[Pinned<State>, boolean]>([
      [state2, true],
      [state3, false],
    ]);
  }

  evaluate(this: Pinned<Execution>, state: Pinned<State>, e: ExprId): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    if (this.stepsLeft < 1) return null;
    this.stepsLeft -= 1;
    const hir = this.follower.inputs.hir;
    const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
    const evaluateWritten = this.evaluateWritten(state, fileInSkipTypeAssertions(hir, e));
    if (evaluateWritten === null) return null;
    const all = evaluateWritten.all();
    for (const [state, value] of all) {
      if (value.kind === ValueKind.OfEnvironment) {
        const written = value.value;
        const evaluate2 = this.evaluate(state, written);
        if (evaluate2 === null) return null;
        ways.add(evaluate2.all());
      } else {
        ways.push([state, value]);
      }
    }
    const states = ways.all();
    for (let i = 0; i < states.length; i++) {
      const state = states[i][0];
      const x = states[i][1];
      if (x.kind === ValueKind.Object && state.objects.it.value.room[x.value].it.value.isShared) {
        states[i] = [states[i][0], { kind: ValueKind.Unknown }];
      }
    }
    const ways2 = this.mergeValue(ways);
    if (ways2 === null) return null;
    if (ways2.length > MOST_STATES) return null;
    if (this.operands.has(e)) {
      const states = ways2.all();
      for (const [, value] of states) {
        const ones = this.seen.findOrInsertWith(e, () => new Vec<Held>());
        const text = withText(this.follower, value);
        if (
          text.kind === ValueKind.Held &&
          (text.value.kind === HeldKind.Text || text.value.kind === HeldKind.Url || text.value.kind === HeldKind.Resolved)
        ) {
          const held: Held = text.value;
          const values = this.seen.rows.values.room[ones];
          if (values !== null && !values.all().some(other => equalsHeld(other, held))) values.push(held);
        } else {
          this.seen.rows.values.room[ones] = null;
        }
      }
    }
    return ways2;
  }

  evaluateMember(this: Pinned<Execution>, state: Pinned<State>, e: ExprId): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    const hir = this.follower.inputs.hir;
    const e2 = fileInSkipTypeAssertions(hir, e);
    const kind = hir.exprs[e2].kind;
    const chooses = kind.kind === ExprKindTag.Binary || kind.kind === ExprKindTag.Cond || kind.kind === ExprKindTag.Template;
    if (chooses && this.isOfEnvironment(e2)) {
      return vecOf<[Pinned<State>, ExecutionValue]>([[state, { kind: ValueKind.OfEnvironment, value: e2 }]]);
    }
    return this.evaluate(state, e2);
  }

  isOfEnvironment(this: Pinned<Execution>, e: ExprId): boolean {
    const { hir, atoms, decisions } = this.follower.inputs;
    const pending = pinned(vecOf<u32>([e]));
    while (pending.length > 0) {
      const e = pending.pop();
      const e2 = fileInSkipTypeAssertions(hir, e);
      if (decisions.constant(hir, e2).kind !== FoldedValueKind.Unknown) continue;
      const kind = hir.exprs[e2].kind;
      switch (kind.kind) {
        case ExprKindTag.Binary:
          switch (kind.op) {
            case BinOp.Or:
            case BinOp.And:
            case BinOp.Nullish:
            case BinOp.Add:
            case BinOp.EqEq:
            case BinOp.NotEq:
            case BinOp.EqEqEq:
            case BinOp.NotEqEq:
              pending.pushAll(kind.left, kind.right);
              continue;
          }
          break;
        case ExprKindTag.Cond: {
          const test = kind.test;
          const branches2 = fileInBranches(hir, kind.branches);
          pending.pushAll(test, branches2.yes, branches2.no);
          continue;
        }
        case ExprKindTag.Template: {
          const range = kind.exprs.range();
          const all = hir.ids;
          const [from, to] = range;
          for (let i = from; i < to; i++) pending.push(exprIdFrom(all[i]));
          continue;
        }
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Not) {
            pending.push(kind.operand);
            continue;
          }
          break;
        case ExprKindTag.Dot:
        case ExprKindTag.Index: {
          const key = fileInMemberKey(hir, e2);
          done: {
            if (key !== null && key[1].kind === MemberKeyKind.Name) {
              const environment = key[0];
              const name = getValueOfMemberKey(key[1]);
              if (this.namesEnvironment(fileInSkipTypeAssertions(hir, environment)) && !this.setsMember(atoms.bytes(name))) break done;
            }
            return false;
          }
          continue;
        }
      }
      return false;
    }
    return true;
  }

  evaluateEach(
    this: Pinned<Execution>,
    state: Pinned<State>,
    all: Lasting<ExprId[]>,
    areMembers: boolean,
  ): Pinned<Vec<[Pinned<State>, Pinned<Vec<ExecutionValue>>]>> | null {
    const hir = this.follower.inputs.hir;
    let ways: Pinned<Vec<[Pinned<State>, Pinned<Vec<ExecutionValue>>]>> = vecOf([[state, new Vec<ExecutionValue>()]]);
    for (const e of all) {
      const longer = pinned(new Vec<[Pinned<State>, Pinned<Vec<ExecutionValue>>]>());
      const states = ways.all();
      for (const [state, values] of states) {
        const kind = hir.exprs[e].kind;
        let written: u32;
        let isSpread: boolean;
        if (kind.kind === ExprKindTag.Spread) {
          written = kind.value;
          isSpread = true;
        } else {
          written = e;
          isSpread = false;
        }
        const x = areMembers && !isSpread;
        let written2: Pinned<Vec<[Pinned<State>, ExecutionValue]>>;
        if (x) {
          const evaluateMember = this.evaluateMember(state, written);
          if (evaluateMember === null) return null;
          written2 = evaluateMember;
        } else {
          const evaluate = this.evaluate(state, written);
          if (evaluate === null) return null;
          written2 = evaluate;
        }
        const states2 = written2.all();
        for (const [state, value] of states2) {
          const values2 = pinned(vecOf(values.all().map(x => cloneValue(x))));
          if (isSpread && value.kind === ValueKind.Object && state.objects.it.value.room[value.value].it.value.isList) {
            const object = value.value;
            state.markRead(object);
            for (const field of state.objects.it.value.room[object].it.value.fields.all()) values2.push(cloneValue(field[1]));
          } else {
            if (isSpread) return null;
            values2.push(value);
          }
          longer.push([state, values2]);
        }
      }
      const limitVecExecutionValue = this.limitVecExecutionValue(longer);
      if (limitVecExecutionValue === null) return null;
      ways = limitVecExecutionValue;
    }
    return ways;
  }

  evaluateWritten(this: Pinned<Execution>, state: Pinned<State>, e: ExprId): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    const { hir, bound, decisions, atoms } = this.follower.inputs;
    const constant = decisions.constant(hir, e);
    if (constant.kind === FoldedValueKind.Constant || constant.kind === FoldedValueKind.ConstantOutsideDeadZone) {
      const constant2 = constant.value;
      return vecOf<[Pinned<State>, ExecutionValue]>([
        [state, { kind: ValueKind.Held, value: { kind: HeldKind.Primitive, value: constant2 } }],
      ]);
    }
    if (this.follower.namesOwnDirectory(e)) {
      const base = pinned(Text.whole(letters(".")));
      const ownDirectory = pinned(new Text(base.start.moved(), base.end, /* startsAtOwnDirectory */ true, base.isFileUrl));
      return vecOf<[Pinned<State>, ExecutionValue]>([
        [state, { kind: ValueKind.Held, value: { kind: HeldKind.Text, value: ownDirectory } }],
      ]);
    }
    const ownFile = this.follower.findOwnFile(e);
    if (ownFile !== null) {
      return vecOf<[Pinned<State>, ExecutionValue]>([[state, { kind: ValueKind.Held, value: { kind: HeldKind.Text, value: ownFile } }]]);
    }
    const kind = hir.exprs[e].kind;
    let chain: Chain;
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const value = this.valueOfName(state, e);
        return vecOf<[Pinned<State>, ExecutionValue]>([[state, value]]);
      }
      case ExprKindTag.This: {
        const receiver = this.receivers.length > 0 ? cloneValue(this.receivers.room[this.receivers.length - 1]) : null;
        return vecOf<[Pinned<State>, ExecutionValue]>([[state, receiver ?? { kind: ValueKind.Unknown }]]);
      }
      case ExprKindTag.Template: {
        const exprs = kind.exprs;
        const range = fileInTemplateTexts(hir, exprs).range();
        const all = hir.ids;
        const [from, to] = range;
        const texts = pinned(new Vec<u32>());
        texts.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) texts.push(atomFrom(all[i]));
        const exprsRange = exprs.range();
        const ids = hir.ids;
        const [exprsRangeFrom, exprsRangeTo] = exprsRange;
        const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
        vec.reserve(Math.max(exprsRangeTo - exprsRangeFrom, 0));
        for (let i = exprsRangeFrom; i < exprsRangeTo; i++) vec.push(exprIdFrom(ids[i]));
        const ways = this.evaluateEach(state, vec.all(), false);
        if (ways === null) return null;
        const states = ways.all();
        const vec2 = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
        vec2.reserve(states.length);
        for (const [state, values] of states) {
          const parts = pinned(
            vecOf<ExecutionValue>([
              { kind: ValueKind.Held, value: { kind: HeldKind.Text, value: Text.whole(atoms.bytes(texts.room[0])) } },
            ]),
          );
          const values2 = values.all();
          const count = Math.min(values2.length, texts.length - 1);
          for (let i = 0; i < count; i++) {
            const value = values2[i];
            const text = texts.room[1 + i];
            parts.push(value);
            parts.push({ kind: ValueKind.Held, value: { kind: HeldKind.Text, value: Text.whole(atoms.bytes(text)) } });
          }
          this.noteConversion(state, vecOf<ExecutionValue>(parts.all().slice()).all());
          vec2.push([state, this.joinTexts(parts.all())]);
        }
        return vec2;
      }
      case ExprKindTag.Binary:
        return this.evaluateBinary(state, kind.op, kind.left, kind.right);
      case ExprKindTag.Cond: {
        const test = kind.test;
        const branches2 = fileInBranches(hir, kind.branches);
        const { yes, no } = branches2;
        const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
        const decide = this.decide(state, test);
        if (decide === null) return null;
        const all = decide.all();
        for (const [state, truth] of all) {
          const states = this.evaluate(state, truth ? yes : no);
          if (states === null) return null;
          ways.add(states.all());
        }
        return ways;
      }
      case ExprKindTag.Unary: {
        const op = kind.op;
        const operand = kind.operand;
        const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
        const evaluate = this.evaluate(state, operand);
        if (evaluate === null) return null;
        const all = evaluate.all();
        for (const [state, value] of all) {
          if (!(op === UnOp.Not || op === UnOp.Typeof || op === UnOp.Void)) this.noteConversion(state, [value]);
          switch (op as UnOp) {
            case UnOp.Plus:
            case UnOp.Minus:
            case UnOp.BitNot:
            case UnOp.Not:
            case UnOp.Typeof:
            case UnOp.Void:
              break;
            default: {
              const written = fileInSkipTypeAssertions(hir, operand);
              const binding = bound.binding(written);
              if (binding.kind !== BindingTag.Symbol) return null;
              const symbol = binding.value;
              this.setVariable(state, symbol, { kind: ValueKind.Unknown });
            }
          }
          ways.push([state, { kind: ValueKind.Unknown }]);
        }
        return ways;
      }
      case ExprKindTag.Assign: {
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        return this.evaluateAssignment(state, op, kind.target, kind.value);
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        let ways: Pinned<Vec<[Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>]>> = vecOf<
          [Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>]
        >([[state, new Vec<[Pinned<Buf>, ExecutionValue]>()]]);
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        for (let i = from; i < end; i++) {
          const id = propIdFrom(i);
          const property = hir.props[id];
          const longer = pinned(new Vec<[Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>]>());
          const all = ways.all();
          for (const [state, fields] of all) {
            const kind = property.kind as PropKind;
            const propertyKey = fileInRuntimePropertyKey(hir, id);
            if (kind === PropKind.Spread) {
              const evaluate = this.evaluate(state, property.value);
              if (evaluate === null) return null;
              const states = evaluate.all();
              for (const [state, value] of states) {
                const fields2 = pinned(
                  vecOf<[Pinned<Buf>, ExecutionValue]>(fields.all().map(x => [pinned(x[0].clone()), cloneValue(x[1])])),
                );
                if (value.kind === ValueKind.Object) {
                  const object = value.value;
                  const bufs = state.objects.it.value.room[object].it.value.fields.all();
                  for (const [key, value] of bufs) {
                    fields2.retain(it => !isSame(it[0].bytes(), key.bytes()));
                    fields2.push([key.clone(), cloneValue(value)]);
                  }
                } else {
                  return null;
                }
                longer.push([state, fields2]);
              }
            } else if (
              (kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Method) &&
              propertyKey.kind === PropKeyKind.Name
            ) {
              const name = propertyKey.value;
              const evaluateMember = this.evaluateMember(state, property.value);
              if (evaluateMember === null) return null;
              const states = evaluateMember.all();
              for (const [state, value] of states) {
                const fields2 = pinned(
                  vecOf<[Pinned<Buf>, ExecutionValue]>(fields.all().map(x => [pinned(x[0].clone()), cloneValue(x[1])])),
                );
                const key = pinned(Buf.of(atoms.bytes(name)));
                fields2.retain(it => !isSame(it[0].bytes(), key.bytes()));
                fields2.push([key, value]);
                longer.push([state, fields2]);
              }
            } else {
              return null;
            }
          }
          const limitVecBufAndExecutionValue: Pinned<Vec<[Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>]>> | null =
            this.limitVecBufAndExecutionValue(longer);
          if (limitVecBufAndExecutionValue === null) return null;
          ways = limitVecBufAndExecutionValue as Pinned<Vec<[Pinned<State>, Pinned<Vec<[Pinned<Buf>, ExecutionValue]>>]>>;
        }
        const all = ways.all();
        const vec = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
        vec.reserve(all.length);
        for (const [state, fields] of all) {
          const object = state.addObject(
            new ExecutionObject(/* class_ */ null, /* isList */ false, /* isShared */ false, /* isRead */ false, fields.moved()),
          );
          vec.push([state, object]);
        }
        return vec;
      }
      case ExprKindTag.Array: {
        const items = kind.value;
        const range = items.range();
        const all = hir.ids;
        const [from, to] = range;
        if (
          anyFrom(from, to, i => {
            const it = exprIdFrom(all[i]);
            return hir.exprs[it].kind.kind === ExprKindTag.Missing;
          })
        ) {
          return null;
        }
        const itemsRange = items.range();
        const ids = hir.ids;
        const [itemsRangeFrom, itemsRangeTo] = itemsRange;
        const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
        vec.reserve(Math.max(itemsRangeTo - itemsRangeFrom, 0));
        for (let i = itemsRangeFrom; i < itemsRangeTo; i++) vec.push(exprIdFrom(ids[i]));
        const ways = this.evaluateEach(state, vec.all(), true);
        if (ways === null) return null;
        const states = ways.all();
        const vec2 = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
        vec2.reserve(states.length);
        for (const [state, values] of states) vec2.push([state, state.addObject(executionListOf(values))]);
        return vec2;
      }
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        return vecOf<[Pinned<State>, ExecutionValue]>([[state, { kind: ValueKind.Function, value: function_ }]]);
      }
      case ExprKindTag.Class: {
        const class_ = kind.value;
        const runClass = this.runClass(state, class_);
        if (runClass === null) return null;
        const all = runClass.all();
        const vec = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
        vec.reserve(all.length);
        for (const item of all) vec.push([item, { kind: ValueKind.Class, value: class_ }]);
        return vec;
      }
      case ExprKindTag.Dot:
        chain = kind.chain;
        break;
      case ExprKindTag.Index:
        chain = kind.chain;
        break;
      case ExprKindTag.Call: {
        const call = kind.value;
        return this.evaluateCall(state, e, hir.calls[call]);
      }
      case ExprKindTag.New: {
        const call = kind.value;
        return this.evaluateNew(state, hir.calls[call]);
      }
      case ExprKindTag.Await: {
        const awaited = kind.value;
        const ways = this.evaluate(state, awaited);
        if (ways === null) return null;
        const all = ways.all();
        for (let i = 0; i < all.length; i++) {
          const state = all[i][0];
          this.notePossibleThrow(state);
          all[i] = [all[i][0], { kind: ValueKind.Unknown }];
        }
        return ways;
      }
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
        const range = hir.calls[call].args.range();
        const all = hir.ids;
        const [from, to] = range;
        const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
        vec.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
        const evaluateEach = this.evaluateEach(state, vec.all(), false);
        if (evaluateEach === null) return null;
        const states = evaluateEach.all();
        for (const [state, passed] of states) ways.add(this.callUnknown(state, executionUndefined(), passed.all()).all());
        return ways;
      }
      case ExprKindTag.ImportCall: {
        const range = kind.args.range();
        const all = hir.ids;
        const [from, to] = range;
        const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
        vec.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
        const evaluateEach = this.evaluateEach(state, vec.all(), false);
        if (evaluateEach === null) return null;
        const states = evaluateEach.all();
        const vec2 = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
        vec2.reserve(states.length);
        for (const state of states) vec2.push([state[0], { kind: ValueKind.Unknown }]);
        return vec2;
      }
      case ExprKindTag.Regex:
      case ExprKindTag.ImportMeta:
      case ExprKindTag.BigInt:
      case ExprKindTag.Super:
      case ExprKindTag.NewTarget:
        return vecOf<[Pinned<State>, ExecutionValue]>([[state, { kind: ValueKind.Unknown }]]);
      default:
        return null;
    }
    if (this.namesEnvironment(e)) return vecOf<[Pinned<State>, ExecutionValue]>([[state, { kind: ValueKind.Environment }]]);
    const isOptional = chain !== Chain.No;
    const exprId = fileInMemberKey(hir, e);
    if (exprId === null) return null;
    const [object, key] = exprId;
    const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
    const evaluate = this.evaluate(state, object);
    if (evaluate === null) return null;
    const all = evaluate.all();
    for (const [state, object2] of all) {
      const evaluateKey = this.evaluateKey(state, key);
      if (evaluateKey === null) return null;
      const states = evaluateKey.all();
      for (const [state, key] of states) {
        this.noteMemberRead(state, object2, isOptional);
        const field = this.readField(state, object2, key);
        if (field === null) return null;
        ways.add(field.all());
      }
    }
    return ways;
  }

  valueOfName(this: Pinned<Execution>, state: Pinned<State>, name: ExprId): ExecutionValue {
    const { hir, bound } = this.follower.inputs;
    const binding = bound.binding(name);
    if (binding.kind !== BindingTag.Symbol) {
      if (isFreeName(hir, bound, name, [KNOWN_undefined])) return executionUndefined();
      return { kind: ValueKind.Unknown };
    }
    const symbol = binding.value;
    this.symbolsRead.insert(symbol);
    const finish = state.variables.it.value.lookUp(symbol);
    if (finish !== undefined) return cloneValue(finish.it.value.value);
    const bindingKind = bound.bindingKind(symbol);
    const isLexical = bindingKind === BindingKind.Let || bindingKind === BindingKind.Const;
    if (isLexical) this.notePossibleThrow(state);
    if (bound.storesTo(symbol).length !== 0) return { kind: ValueKind.Unknown };
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind === BindingInitializerKind.Function) {
      const function_ = bindingInitializer.value;
      return { kind: ValueKind.Function, value: function_ };
    }
    if (bindingInitializer.kind === BindingInitializerKind.Class) {
      const class_ = bindingInitializer.value;
      return { kind: ValueKind.Class, value: class_ };
    }
    return { kind: ValueKind.Unknown };
  }

  namesEnvironment(this: Pinned<Execution>, e: ExprId): boolean {
    const { hir, bound } = this.follower.inputs;
    const key = fileInMemberKey(hir, e);
    if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === env) {
      const host = key[0];
      if (isProcess(hir, bound, host, [globalThis, global])) return true;
    }
    return false;
  }

  evaluateKey(this: Pinned<Execution>, state: Pinned<State>, key: MemberKey): Pinned<Vec<[Pinned<State>, Pinned<Buf> | null]>> | null {
    const atoms = this.follower.inputs.atoms;
    switch (key.kind) {
      case MemberKeyKind.Name: {
        const name = key.value;
        return vecOf<[Pinned<State>, Pinned<Buf> | null]>([[state, Buf.of(atoms.bytes(name))]]);
      }
      case MemberKeyKind.PrivateName: {
        const name = key.value;
        return vecOf<[Pinned<State>, Pinned<Buf> | null]>([[state, concat(letters("#"), atoms.bytes(name))]]);
      }
      case MemberKeyKind.Computed: {
        const computed = key.value;
        const evaluate = this.evaluate(state, computed);
        if (evaluate === null) return null;
        const all = evaluate.all();
        const vec = pinned(new Vec<[Pinned<State>, Pinned<Buf> | null]>());
        vec.reserve(all.length);
        for (const [state, value] of all) {
          const key = value.kind === ValueKind.Held ? this.follower.asText(value.value) : null;
          const key2 = key !== null ? (key.end === null && !key.startsAtOwnDirectory ? key : null) : null;
          vec.push([state, key2 !== null ? key2.start.moved() : null]);
        }
        return vec;
      }
    }
  }

  readField(
    this: Pinned<Execution>,
    state: Pinned<State>,
    object: ExecutionValue,
    key: Pinned<Buf> | null,
  ): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    const atoms = this.follower.inputs.atoms;
    if (key === null) return vecOf<[Pinned<State>, ExecutionValue]>([[state, { kind: ValueKind.Unknown }]]);
    let value: ExecutionValue;
    if (object.kind === ValueKind.Object) {
      const id = object.value;
      state.markRead(id);
      const held = state.objects.it.value.room[id];
      const field = held.it.value.fields.all().find(item => isSame(item[0].bytes(), key.bytes())) ?? null;
      const class_ = held.it.value.class_;
      if (field !== null) {
        value = cloneValue(field[1]);
      } else if (field === null && class_ !== null) {
        const method = this.findMethod(class_, key.bytes());
        if (method === null) {
          this.keysRead.insert(key);
          return vecOf<[Pinned<State>, ExecutionValue]>([[state, executionUndefined()]]);
        }
        const [kind, function_] = method;
        if (kind === MemberKind.Getter) return this.callFunction(state, function_, cloneValue(object), []);
        value = { kind: ValueKind.Function, value: function_ };
      } else if (field === null && class_ === null && held.it.value.isList) {
        value = { kind: ValueKind.Unknown };
      } else {
        value = executionUndefined();
      }
    } else if (object.kind === ValueKind.Environment) {
      const name = atoms.intern(key.bytes());
      if (this.setsMember(key.bytes())) value = { kind: ValueKind.Unknown };
      else value = { kind: ValueKind.EnvironmentVariable, value: name };
    } else {
      value = { kind: ValueKind.Unknown };
    }
    this.keysRead.insert(key);
    return vecOf<[Pinned<State>, ExecutionValue]>([[state, value]]);
  }

  setsMember(this: Pinned<Execution>, key: Bytes): boolean {
    const { hir, bound, atoms } = this.follower.inputs;
    const members = this.follower.writtenNames.members(hir, bound);
    const name: MemberName = { kind: MemberNameKind.Public, value: atoms.intern(key) };
    const families = members.families.get(name);
    const all: Lasting<Pinned<Vec<u32 | null>>[]> = families !== null ? [families] : [];
    let found: boolean = false;
    outer: for (const part of all) {
      for (const item of part.all()) {
        const x = members.byName.lookUp([name, item]);
        if (x !== undefined && x.stores.length !== 0) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  }

  findMethod(this: Pinned<Execution>, class_: ClassId, key: Bytes): [MemberKind, FnId] | null {
    const { hir, atoms } = this.follower.inputs;
    const met = pinned(HashSet.default2<ClassId, typeof OfClassId>(OfClassId));
    const iterator: Pinned<Successors<ClassId>> = new Successors<ClassId>(class_, it => this.findClassExtended(it));
    let found: [MemberKind, u32] | null = null;
    for (let it: ClassId | null = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
      if (!met.insert(it)) break;
      const self = hir.classes[it].members;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      const all: Pinned<Vec<MemberId>> = new Vec<u32>();
      all.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) all.push(memberIdFrom(i));
      let left = all.all();
      let member: Member | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        const it = hir.members[item];
        const holds = (it.flags & FLAGS_STATIC) === 0 && it.key.kind === PropKeyKind.Name && isSame(atoms.bytes(it.key.value), key);
        if (holds && (it.kind === MemberKind.Method || it.kind === MemberKind.Getter)) {
          member = it;
          break;
        }
      }
      if (member !== null) {
        found = [member.kind, member.func];
        break;
      }
    }
    return found;
  }

  joinTexts(this: Pinned<Execution>, parts: Lasting<ExecutionValue[]>): ExecutionValue {
    const held = pinned(roomy<Pinned<Vec<Held>>>(parts.length));
    for (const part of parts) {
      if (part.kind === ValueKind.Held && (part.value.kind === HeldKind.Text || part.value.kind === HeldKind.Primitive)) {
        held.push(vecOf([cloneHeld(part.value)]));
      } else {
        return { kind: ValueKind.Unknown };
      }
    }
    const joinParts = this.follower.joinParts(held.all());
    if (joinParts !== null && joinParts.length === 1) {
      const joined = joinParts.room[0];
      return { kind: ValueKind.Held, value: cloneHeld(joined) };
    }
    return { kind: ValueKind.Unknown };
  }

  add(this: Pinned<Execution>, left: ExecutionValue, right: ExecutionValue): ExecutionValue {
    if (!(left.kind === ValueKind.Held && right.kind === ValueKind.Held)) return { kind: ValueKind.Unknown };
    const left2 = left.value;
    const right2 = right.value;
    const text = withText(this.follower, { kind: ValueKind.Held, value: cloneHeld(left2) });
    const helds: Pinned<Vec<Held>> | null =
      text.kind === ValueKind.Held && (text.value.kind === HeldKind.Text || text.value.kind === HeldKind.Primitive)
        ? vecOf([text.value])
        : null;
    const withText2 = withText(this.follower, { kind: ValueKind.Held, value: cloneHeld(right2) });
    const right3: Pinned<Vec<Held>> | null =
      withText2.kind === ValueKind.Held && (withText2.value.kind === HeldKind.Text || withText2.value.kind === HeldKind.Primitive)
        ? vecOf([withText2.value])
        : null;
    if (!(helds !== null && right3 !== null)) return { kind: ValueKind.Unknown };
    const addValues = this.follower.addValues(helds, right3);
    if (addValues !== null && addValues.length === 1) {
      const sum = addValues.room[0];
      return { kind: ValueKind.Held, value: cloneHeld(sum) };
    }
    return { kind: ValueKind.Unknown };
  }

  evaluateBinary(
    this: Pinned<Execution>,
    state: Pinned<State>,
    op: BinOp,
    left: ExprId,
    right: ExprId,
  ): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
    switch (op) {
      case BinOp.And:
      case BinOp.Or: {
        const evaluate = this.evaluate(state, left);
        if (evaluate === null) return null;
        const all = evaluate.all();
        for (const [state, value] of all) {
          const truth = this.findTruth(state, value, null).all();
          for (const [state, truth2] of truth) {
            if (truth2 === ((op as BinOp) === BinOp.And)) {
              const evaluate = this.evaluate(state, right);
              if (evaluate === null) return null;
              ways.add(evaluate.all());
            } else {
              ways.push([state, cloneValue(value)]);
            }
          }
        }
        break;
      }
      case BinOp.Nullish: {
        const evaluate = this.evaluate(state, left);
        if (evaluate === null) return null;
        const all = evaluate.all();
        for (const [state, value] of all) {
          const missing = this.findMissing(state, value).all();
          for (const [state, isMissing] of missing) {
            if (isMissing) {
              const evaluate = this.evaluate(state, right);
              if (evaluate === null) return null;
              ways.add(evaluate.all());
            } else {
              ways.push([state, cloneValue(value)]);
            }
          }
        }
        break;
      }
      case BinOp.Comma: {
        const evaluate = this.evaluate(state, left);
        if (evaluate === null) return null;
        const all = evaluate.all();
        for (const [state] of all) {
          const evaluate = this.evaluate(state, right);
          if (evaluate === null) return null;
          ways.add(evaluate.all());
        }
        break;
      }
      default: {
        const evaluate = this.evaluate(state, left);
        if (evaluate === null) return null;
        const all = evaluate.all();
        for (const [state, first] of all) {
          const evaluate = this.evaluate(state, right);
          if (evaluate === null) return null;
          const states = evaluate.all();
          for (const [state, second] of states) {
            this.noteOperation(state, op, first, second);
            const value: ExecutionValue = op === BinOp.Add ? this.add(first, second) : { kind: ValueKind.Unknown };
            ways.push([state, value]);
          }
        }
      }
    }
    return ways;
  }

  noteOperation(this: Pinned<Execution>, state: Pinned<State>, op: BinOp, left: ExecutionValue, right: ExecutionValue): void {
    switch (op) {
      case BinOp.EqEqEq:
      case BinOp.NotEqEq:
        return;
      case BinOp.EqEq:
      case BinOp.NotEq:
        if (
          (left.kind === ValueKind.Held &&
            left.value.kind === HeldKind.Primitive &&
            (left.value.value.kind === ConstantKind.Undefined || left.value.value.kind === ConstantKind.Null)) ||
          (right.kind === ValueKind.Held &&
            right.value.kind === HeldKind.Primitive &&
            (right.value.value.kind === ConstantKind.Undefined || right.value.value.kind === ConstantKind.Null))
        )
          return;
        break;
      case BinOp.In:
        if (right.kind === ValueKind.Object) {
          this.noteConversion(state, [left]);
          return;
        }
        this.notePossibleThrow(state);
        return;
      case BinOp.Instanceof:
        if (right.kind === ValueKind.Function || right.kind === ValueKind.Class) return;
        this.notePossibleThrow(state);
        return;
    }
    this.noteConversion(state, [left, right]);
  }

  findMissing(this: Pinned<Execution>, state: Pinned<State>, value: ExecutionValue): Vec<[Pinned<State>, boolean]> {
    switch (value.kind) {
      case ValueKind.Held:
        if (value.value.kind === HeldKind.Primitive) {
          const constant = value.value.value;
          const isMissing = constant.kind === ConstantKind.Undefined || constant.kind === ConstantKind.Null;
          return vecOf<[Pinned<State>, boolean]>([[state, isMissing]]);
        }
        break;
      case ValueKind.EnvironmentVariable: {
        const name = value.value;
        const variable = state.environmentVariable(name);
        const isSet = variable.isSet;
        if (isSet !== null && isSet) return vecOf<[Pinned<State>, boolean]>([[state, false]]);
        if (variable.equals_ !== null) return vecOf<[Pinned<State>, boolean]>([[state, false]]);
        if (isSet !== null && !isSet)
          return vecOf<[Pinned<State>, boolean]>([
            [state.clone(), true],
            [state, false],
          ]);
        const missing = pinned(state.clone());
        missing.environmentVariable(name).isSet = false as boolean | null;
        return vecOf<[Pinned<State>, boolean]>([
          [missing, true],
          [state, false],
        ]);
      }
      case ValueKind.Unknown:
        return vecOf<[Pinned<State>, boolean]>([
          [state.clone(), true],
          [state, false],
        ]);
    }
    return vecOf<[Pinned<State>, boolean]>([[state, false]]);
  }

  evaluateAssignment(
    this: Pinned<Execution>,
    state: Pinned<State>,
    op: BinOp | null,
    target: ExprId,
    value: ExprId,
  ): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    const hir = this.follower.inputs.hir;
    const target2 = fileInSkipTypeAssertions(hir, target);
    const kind = hir.exprs[target2].kind;
    if (kind.kind === ExprKindTag.Array) {
      const targets = kind.value;
      if (op !== null) return null;
      const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
      const evaluate = this.evaluate(state, value);
      if (evaluate === null) return null;
      const all = evaluate.all();
      for (const [state, value] of all) {
        if (value.kind !== ValueKind.Object) return null;
        const list = value.value;
        state.markRead(list);
        const items = pinned(
          vecOf<[Pinned<Buf>, ExecutionValue]>(
            state.objects.it.value.room[list].it.value.fields.all().map(x => [pinned(x[0].clone()), cloneValue(x[1])]),
          ),
        );
        let states: Pinned<Records<State>> = recordsOver(recordsOf([state]));
        const range = targets.range();
        const ids = hir.ids;
        const [from, to] = range;
        const count = to - from;
        for (let place = 0; place < count; place++) {
          const target = exprIdFrom(ids[from + place]);
          const value = place < items.length ? cloneValue(items.room[place][1]) : executionUndefined();
          const after = pinned(new Records<State>());
          for (const state of states.all()) {
            const store = this.store(state, target, cloneValue(value));
            if (store === null) return null;
            after.add(store.all());
          }
          states = after;
        }
        for (const state of states.all()) ways.push([state, cloneValue(value)]);
      }
      return ways;
    }
    const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
    if (op === null) {
      const evaluate = this.evaluate(state, value);
      if (evaluate === null) return null;
      const all = evaluate.all();
      for (const [state, value] of all) {
        const store = this.store(state, target2, cloneValue(value));
        if (store === null) return null;
        for (const item of store.all()) ways.push([item, cloneValue(value)]);
      }
    } else if (op !== null && (op === BinOp.Or || op === BinOp.And || op === BinOp.Nullish)) {
      const evaluate = this.evaluate(state, target2);
      if (evaluate === null) return null;
      const all = evaluate.all();
      for (const [state, held] of all) {
        const decided = op === BinOp.Nullish ? pinned(this.findMissing(state, held)) : pinned(this.findTruth(state, held, null));
        const states = decided.all();
        for (const [state, truth] of states) {
          if (truth !== ((op as BinOp) !== BinOp.Or)) {
            ways.push([state, cloneValue(held)]);
            continue;
          }
          const evaluate = this.evaluate(state, value);
          if (evaluate === null) return null;
          const evaluateStates = evaluate.all();
          for (const [state, value] of evaluateStates) {
            const store = this.store(state, target2, cloneValue(value));
            if (store === null) return null;
            for (const item of store.all()) ways.push([item, cloneValue(value)]);
          }
        }
      }
    } else {
      const evaluate = this.evaluate(state, target2);
      if (evaluate === null) return null;
      const all = evaluate.all();
      for (const [state, held] of all) {
        const evaluate = this.evaluate(state, value);
        if (evaluate === null) return null;
        const states = evaluate.all();
        for (const [state, value] of states) {
          this.noteOperation(state, op, held, value);
          const value2: ExecutionValue = op === BinOp.Add ? this.add(held, value) : { kind: ValueKind.Unknown };
          const store = this.store(state, target2, cloneValue(value2));
          if (store === null) return null;
          for (const item of store.all()) ways.push([item, cloneValue(value2)]);
        }
      }
    }
    return ways;
  }

  store(this: Pinned<Execution>, state: Pinned<State>, target: ExprId, value: ExecutionValue): Pinned<Records<State>> | null {
    const { hir, bound } = this.follower.inputs;
    const target2 = fileInSkipTypeAssertions(hir, target);
    const kind = hir.exprs[target2].kind;
    if (kind.kind === ExprKindTag.Ident) {
      this.noteStore(state, target2);
      const binding = bound.binding(target2);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        this.setVariable(state, symbol, value);
      } else {
        this.escape(state, value);
      }
      return recordsOver<State>(recordsOf([state]));
    }
    if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
      const exprId = fileInMemberKey(hir, target2);
      if (exprId === null) return null;
      const [object, key] = exprId;
      const states = pinned(new Records<State>());
      const evaluate = this.evaluate(state, object);
      if (evaluate === null) return null;
      const all = evaluate.all();
      for (const [state, object2] of all) {
        const evaluateKey = this.evaluateKey(state, key);
        if (evaluateKey === null) return null;
        const evaluateKeyStates = evaluateKey.all();
        for (const [state, key] of evaluateKeyStates) {
          if (object2.kind === ValueKind.Object && key !== null) {
            const object3 = object2.value;
            if (state.objects.it.value.room[object3].it.value.isList) return null;
            const stateClass = state.objects.it.value.room[object3].it.value.class_;
            const setter = stateClass !== null && this.hasSetter(stateClass, key.bytes()) ? stateClass : null;
            if (setter !== null) return null;
            this.setField(state, object3, key.bytes(), cloneValue(value));
          } else {
            if (object2.kind === ValueKind.Object && key === null) return null;
            this.notePossibleThrow(state);
            this.escape(state, value);
          }
          states.push(state);
        }
      }
      return states;
    }
    return null;
  }

  noteStore(this: Pinned<Execution>, state: Pinned<State>, name: ExprId): void {
    const bound = this.follower.inputs.bound;
    const binding = bound.binding(name);
    let mayThrow: boolean;
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      const kind = bound.bindingKind(symbol);
      if (kind === BindingKind.Let) {
        mayThrow = !state.variables.it.value.has(symbol);
      } else {
        mayThrow = bindingKindIsImmutable(kind);
      }
    } else {
      mayThrow = true;
    }
    if (mayThrow) this.notePossibleThrow(state);
  }

  hasSetter(this: Pinned<Execution>, class_: ClassId, key: Bytes): boolean {
    const { hir, atoms } = this.follower.inputs;
    const met = pinned(HashSet.default2<ClassId, typeof OfClassId>(OfClassId));
    const iterator: Pinned<Successors<ClassId>> = new Successors<ClassId>(class_, it => this.findClassExtended(it));
    let found: boolean = false;
    for (let it: ClassId | null = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
      if (!met.insert(it)) break;
      const self = hir.classes[it].members;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      const all: Pinned<Vec<MemberId>> = new Vec<u32>();
      all.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) all.push(memberIdFrom(i));
      let left = all.all();
      let holds: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        const it = hir.members[item];
        if (it.kind === MemberKind.Setter && it.key.kind === PropKeyKind.Name && isSame(atoms.bytes(it.key.value), key)) {
          holds = true;
          break;
        }
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return found;
  }

  withBind(this: Pinned<Execution>, state: Pinned<State>, pattern: PatId, value: ExecutionValue): Pinned<Records<State>> | null {
    const { hir, atoms } = this.follower.inputs;
    const kind = hir.pats[pattern].kind;
    switch (kind.kind) {
      case PatKindTag.Ident: {
        const symbol = this.declaredSymbol(pattern);
        if (symbol !== null) this.setVariable(state, symbol, value);
        return recordsOver<State>(recordsOf([state]));
      }
      case PatKindTag.Object: {
        const properties = kind.value;
        this.noteMemberRead(state, value, false);
        let states: Pinned<Records<State>> = recordsOver(recordsOf([state]));
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        for (let i = from; i < end; i++) {
          const property = patPropIdFrom(i);
          const bindingKey = fileInRuntimeBindingKey(hir, property);
          if (bindingKey.kind !== PropKeyKind.Name) return null;
          const name = bindingKey.value;
          const property2 = hir.patProps[property];
          if (property2.isRest) return null;
          const after = pinned(new Records<State>());
          for (const state of states.all()) {
            const key: Pinned<Buf> | null = Buf.of(atoms.bytes(name));
            const field: Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null = this.readField(state, value, key);
            if (field === null) return null;
            const fieldStates = field.all();
            for (const [state, read] of fieldStates) {
              const held = this.orDefault(state, read, property2.default_);
              if (held === null) return null;
              const states = held.all();
              for (const [state, held] of states) {
                const withBind = this.withBind(state, property2.value, held);
                if (withBind === null) return null;
                after.add(withBind.all());
              }
            }
          }
          states = after;
        }
        return states;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        this.noteIteration(state, value);
        let states: Pinned<Records<State>> = recordsOver(recordsOf([state]));
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        const count = end - from;
        for (let place = 0; place < count; place++) {
          const element = patElemIdFrom(from + place);
          const element2 = hir.patElems[element];
          if (element2.isRest) return null;
          if (hir.pats[element2.pat].kind.kind === PatKindTag.Missing) continue;
          const after = pinned(new Records<State>());
          for (const state of states.all()) {
            const key: Pinned<Buf> | null = Buf.ofText(String(place));
            const field: Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null = this.readField(state, value, key);
            if (field === null) return null;
            const fieldStates = field.all();
            for (const [state, read] of fieldStates) {
              const held = this.orDefault(state, read, element2.default_);
              if (held === null) return null;
              const states = held.all();
              for (const [state, held] of states) {
                const withBind = this.withBind(state, element2.pat, held);
                if (withBind === null) return null;
                after.add(withBind.all());
              }
            }
          }
          states = after;
        }
        return states;
      }
      case PatKindTag.Missing:
        return recordsOver<State>(recordsOf([state]));
    }
  }

  noteIteration(this: Pinned<Execution>, state: Pinned<State>, value: ExecutionValue): void {
    const isList = value.kind === ValueKind.Object && state.objects.it.value.room[value.value].it.value.isList;
    if (!isList) this.notePossibleThrow(state);
  }

  declaredSymbol(this: Pinned<Execution>, pattern: PatId): SymbolId | null {
    const bound = this.follower.inputs.bound;
    let whole: PatId = pattern;
    let declaration: Decl;
    outer: for (;;) {
      const item = bound.patParent[whole];
      switch (item.kind) {
        case PatParentKind.Param:
          declaration = { kind: DeclKind.Param, value: pattern };
          break outer;
        case PatParentKind.Var:
          declaration = { kind: DeclKind.Var, value: pattern };
          break outer;
        case PatParentKind.Prop:
          whole = item.first;
          break;
        case PatParentKind.Elem:
          whole = item.first;
          break;
        case PatParentKind.None:
          return null;
      }
    }
    return symbolIdSome(bound.declaredSymbol(declaration));
  }

  orDefault(
    this: Pinned<Execution>,
    state: Pinned<State>,
    value: ExecutionValue,
    default_: ExprId,
  ): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    if (value.kind === ValueKind.OfEnvironment) {
      const written = value.value;
      const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
      const evaluate = this.evaluate(state, written);
      if (evaluate === null) return null;
      for (const item of evaluate.all()) {
        const state = item[0];
        const orDefault2 = this.orDefault(state, item[1], default_);
        if (orDefault2 === null) return null;
        ways.add(orDefault2.all());
      }
      return ways;
    }
    const default2 = exprIdSome(default_);
    if (default2 !== null && equalsValue(value, executionUndefined())) return this.evaluate(state, default2);
    if (default2 !== null && (value as ExecutionValue).kind === ValueKind.Unknown) {
      const ways = this.evaluate(state.clone(), default2);
      if (ways === null) return null;
      ways.push([state, value]);
      return ways;
    }
    return vecOf<[Pinned<State>, ExecutionValue]>([[state, value]]);
  }

  evaluateCall(this: Pinned<Execution>, state: Pinned<State>, e: ExprId, call: Call): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    const { hir, bound, atoms } = this.follower.inputs;
    const callee = fileInSkipTypeAssertions(hir, call.callee);
    if (hir.exprs[callee].kind.kind === ExprKindTag.Super) return this.callSuper(state, e, call);
    const function_ = this.follower.findPathJoiningFunction(callee);
    if (function_ !== null) {
      const isJoin = function_ !== resolve;
      const range = call.args.range();
      const all = hir.ids;
      const [from, to] = range;
      const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
      vec.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
      const evaluateEach = this.evaluateEach(state, vec.all(), false);
      if (evaluateEach === null) return null;
      const states = evaluateEach.all();
      const vec2 = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
      vec2.reserve(states.length);
      for (const [state, parts] of states) {
        this.notePathParts(state, parts.all());
        vec2.push([state, this.joinPath(parts.all(), isJoin)]);
      }
      return vec2;
    }
    const function2 = this.follower.findExportOfPath(callee);
    if (function2 !== null && isText(atoms.bytes(function2), "dirname") && call.args.len === 1) {
      const range = call.args.range();
      const ids = hir.ids;
      const [from, to] = range;
      const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
      vec.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) vec.push(exprIdFrom(ids[i]));
      const evaluateEach = this.evaluateEach(state, vec.all(), false);
      if (evaluateEach === null) return null;
      const states = evaluateEach.all();
      const vec2 = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
      vec2.reserve(states.length);
      for (const [state, values] of states) {
        this.notePathParts(state, values.all());
        values.push({ kind: ValueKind.Held, value: { kind: HeldKind.Text, value: Text.whole(letters("..")) } });
        vec2.push([state, this.joinPath(values.all(), true)]);
      }
      return vec2;
    }
    if (isFreeName(hir, bound, callee, [KNOWN_eval])) return null;
    const member = fileInMemberKey(hir, callee);
    if (member !== null && member[1].kind === MemberKeyKind.Name) {
      const object = member[0];
      const name = getValueOfMemberKey(member[1]);
      if (isText(atoms.bytes(name), "assign") && isFreeName(hir, bound, fileInSkipTypeAssertions(hir, object), [KNOWN_Object]))
        return this.assignObjects(state, call);
    }
    const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
    let called: Pinned<Vec<[Pinned<State>, ExecutionValue, ExecutionValue]>>;
    if (member !== null) {
      const [object, key] = member;
      const called2 = pinned(new Vec<[Pinned<State>, ExecutionValue, ExecutionValue]>());
      const evaluate = this.evaluate(state, object);
      if (evaluate === null) return null;
      const all = evaluate.all();
      for (const [state, receiver] of all) {
        const evaluateKey = this.evaluateKey(state, key);
        if (evaluateKey === null) return null;
        const states = evaluateKey.all();
        for (const [state, key] of states) {
          if (receiver.kind === ValueKind.Object && key !== null) {
            const list = receiver.value;
            if (state.objects.it.value.room[list].it.value.isList) {
              const callListMethod = this.callListMethod(state, list, key.bytes(), call);
              if (callListMethod === null) return null;
              ways.add(callListMethod.all());
              continue;
            }
          }
          const field = this.readField(state, receiver, key);
          if (field === null) return null;
          const fieldStates = field.all();
          for (const [state, function2] of fieldStates) called2.push([state, function2, cloneValue(receiver)]);
        }
      }
      called = called2;
    } else {
      const evaluate = this.evaluate(state, callee);
      if (evaluate === null) return null;
      const all = evaluate.all();
      const vec = pinned(new Vec<[Pinned<State>, ExecutionValue, ExecutionValue]>());
      vec.reserve(all.length);
      for (const item of all) vec.push([item[0], item[1], executionUndefined()]);
      called = vec;
    }
    const all = called.all();
    for (const [state, function2, receiver] of all) {
      const isKnown = function2.kind === ValueKind.Function;
      const range = call.args.range();
      const ids = hir.ids;
      const [from, to] = range;
      const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
      vec.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) vec.push(exprIdFrom(ids[i]));
      const evaluateEach = this.evaluateEach(state, vec.all(), !isKnown);
      if (evaluateEach === null) return null;
      const states = evaluateEach.all();
      for (const [state, passed] of states) {
        const value = function2;
        let states2: Pinned<Vec<[Pinned<State>, ExecutionValue]>>;
        if (value.kind === ValueKind.Function) {
          const function2 = value.value;
          const callFunction = this.callFunction(state, function2, cloneValue(receiver), passed.all());
          if (callFunction === null) return null;
          states2 = callFunction;
        } else {
          states2 = this.callUnknown(state, receiver, passed.all());
        }
        ways.add(states2.all());
      }
    }
    return ways;
  }

  callUnknown(
    this: Pinned<Execution>,
    state: Pinned<State>,
    receiver: ExecutionValue,
    passed: Lasting<ExecutionValue[]>,
  ): Vec<[Pinned<State>, ExecutionValue]> {
    for (const value of passed) {
      this.escape(state, value);
      this.share(state, value);
    }
    for (const value of [receiver] as const) {
      this.escape(state, value);
      this.share(state, value);
    }
    const last = this.attempts.length - 1;
    if (this.attempts.length > 0) {
      const around = this.attempts.room[last];
      around.hasCalls = true;
    }
    return vecOf<[Pinned<State>, ExecutionValue]>([[state, { kind: ValueKind.Unknown }]]);
  }

  notePathParts(this: Pinned<Execution>, state: Pinned<State>, parts: Lasting<ExecutionValue[]>): void {
    if (
      !parts.every(
        x =>
          x.kind === ValueKind.Held &&
          (x.value.kind === HeldKind.Text ||
            x.value.kind === HeldKind.Resolved ||
            (x.value.kind === HeldKind.Primitive && x.value.value.kind === ConstantKind.String)),
      )
    ) {
      this.notePossibleThrow(state);
    }
  }

  joinPath(this: Pinned<Execution>, parts: Lasting<ExecutionValue[]>, isJoin: boolean): ExecutionValue {
    const parts2 = mappedList<ExecutionValue, ExecutionValue>(parts, item => withText(this.follower, item));
    const path = joinWholeTexts(parts2.all(), isJoin);
    if (path !== null) return { kind: ValueKind.Held, value: { kind: HeldKind.Text, value: path } };
    return { kind: ValueKind.Unknown };
  }

  assignObjects(this: Pinned<Execution>, state: Pinned<State>, call: Call): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    const hir = this.follower.inputs.hir;
    const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
    const range = call.args.range();
    const all = hir.ids;
    const [from, to] = range;
    const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
    const evaluateEach = this.evaluateEach(state, vec.all(), false);
    if (evaluateEach === null) return null;
    const states = evaluateEach.all();
    for (const [state, passed] of states) {
      const value = passed.length > 0 ? passed.room[0] : null;
      if (!(value !== null && value.kind === ValueKind.Object)) return null;
      const target = value.value;
      for (let i = 1; i < passed.length; i++) {
        const source = passed.room[i];
        switch (source.kind) {
          case ValueKind.Object: {
            const source2 = source.value;
            const list = pinned(
              vecOf<[Pinned<Buf>, ExecutionValue]>(
                state.objects.it.value.room[source2].it.value.fields.all().map(x => [pinned(x[0].clone()), cloneValue(x[1])]),
              ),
            );
            const bufs = list.all();
            for (const [key, value] of bufs) this.setField(state, target, key.bytes(), value);
            continue;
          }
          case ValueKind.Held:
            if (source.value.kind === HeldKind.Primitive && source.value.value.kind === ConstantKind.String) return null;
            if (source.value.kind === HeldKind.Primitive) continue;
            break;
        }
        return null;
      }
      ways.push([state, { kind: ValueKind.Object, value: target }]);
    }
    return ways;
  }

  callListMethod(
    this: Pinned<Execution>,
    state: Pinned<State>,
    list: usize,
    method: Bytes,
    call: Call,
  ): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    const hir = this.follower.inputs.hir;
    const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
    const range = call.args.range();
    const all = hir.ids;
    const [from, to] = range;
    const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
    const evaluateEach = this.evaluateEach(state, vec.all(), false);
    if (evaluateEach === null) return null;
    const states = evaluateEach.all();
    for (const [state, passed] of states) {
      const value: ExecutionValue | null = passed.length > 0 ? passed.room[0] : null;
      if (isText(method, "push")) {
        this.noteChange(list);
        for (const value of passed.all()) {
          const place = state.objects.it.value.room[list].it.value.fields.length;
          const field = pinned(Buf.ofText(String(place)));
          state.objectMut(list).fields.push([field, value]);
        }
        ways.push([state, { kind: ValueKind.Unknown }]);
      } else if ((isText(method, "forEach") || isText(method, "map")) && value !== null && value.kind === ValueKind.Function) {
        const function_ = value.value;
        state.markRead(list);
        const items = pinned(
          vecOf<[Pinned<Buf>, ExecutionValue]>(
            state.objects.it.value.room[list].it.value.fields.all().map(x => [pinned(x[0].clone()), cloneValue(x[1])]),
          ),
        );
        let running: Pinned<Vec<[Pinned<State>, Pinned<Vec<ExecutionValue>>]>> = vecOf([[state, new Vec<ExecutionValue>()]]);
        const bufs = items.all();
        for (const [, item] of bufs) {
          const after = pinned(new Vec<[Pinned<State>, Pinned<Vec<ExecutionValue>>]>());
          const states = running.all();
          for (const [state, made] of states) {
            const passed = cloneValue(item);
            const passed2: ExecutionValue = { kind: ValueKind.Unknown };
            const passed3: ExecutionValue = { kind: ValueKind.Object, value: list };
            const called = this.callFunction(state, function_, executionUndefined(), [passed, passed2, passed3]);
            if (called === null) return null;
            const calledStates = called.all();
            for (const [state, value] of calledStates) {
              const cloneExecutionValue2 = pinned(vecOf(made.all().map(x => cloneValue(x))));
              cloneExecutionValue2.push(value);
              after.push([state, cloneExecutionValue2]);
            }
          }
          const mergeVecExecutionValue: Pinned<Vec<[Pinned<State>, Pinned<Vec<ExecutionValue>>]>> | null =
            this.mergeVecExecutionValue(after);
          if (mergeVecExecutionValue === null) return null;
          running = mergeVecExecutionValue;
          if (running.length > MOST_STATES) return null;
        }
        const states = running.all();
        for (const [state, made] of states) {
          const value: ExecutionValue = isText(method, "map") ? state.addObject(executionListOf(made)) : executionUndefined();
          ways.push([state, value]);
        }
      } else {
        if (
          isText(method, "pop") ||
          isText(method, "shift") ||
          isText(method, "unshift") ||
          isText(method, "splice") ||
          isText(method, "sort") ||
          isText(method, "reverse") ||
          isText(method, "fill")
        )
          return null;
        ways.add(this.callUnknown(state, { kind: ValueKind.Object, value: list }, passed.all()).all());
      }
    }
    return ways;
  }

  callFunction(
    this: Pinned<Execution>,
    state: Pinned<State>,
    function_: FnId,
    receiver: ExecutionValue,
    passed: Lasting<ExecutionValue[]>,
  ): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    const hir = this.follower.inputs.hir;
    const isRefused =
      (hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0 ||
      this.functionsRunning.all().includes(function_) ||
      this.functionsRunning.length >= DEEPEST_CALL;
    if (isRefused) {
      this.notePossibleThrow(state);
      this.escape(state, { kind: ValueKind.Function, value: function_ });
      for (const value of passed) {
        this.escape(state, value);
        this.share(state, value);
      }
      for (const value of [receiver] as const) {
        this.escape(state, value);
        this.share(state, value);
      }
      return vecOf<[Pinned<State>, ExecutionValue]>([[state, { kind: ValueKind.Unknown }]]);
    }
    this.functionsRun.insert(function_);
    this.calls.push(function_);
    this.functionsRunning.push(function_);
    const isArrow = hir.fns[function_].kind === FnKind.Arrow;
    if (!isArrow) this.receivers.push(receiver);
    let states: Pinned<Records<State>> = recordsOver(recordsOf([state]));
    let isFollowed: boolean = true;
    const self = hir.fns[function_].params;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    const count = end - from;
    for (let place = 0; place < count; place++) {
      const parameter = paramIdFrom(from + place);
      const parameter2 = hir.params[parameter];
      const after = pinned(new Records<State>());
      const old = states;
      states = new Records<State>();
      for (const item of old.all()) {
        const x = (parameter2.flags & FLAGS_REST) !== 0;
        let value: ExecutionValue;
        if (x) {
          const rest = vecOf((place <= passed.length ? subarray(passed, place) : []).map(x => cloneValue(x)));
          value = item.addObject(executionListOf(rest));
        } else {
          value = place < passed.length ? cloneValue(passed[place]) : executionUndefined();
        }
        const orDefault = this.orDefault(item, value, parameter2.default_);
        let bound: Pinned<Records<State>> | null;
        if (orDefault !== null) {
          const f = (ways: Pinned<Vec<[Pinned<State>, ExecutionValue]>>): Pinned<Records<State>> | null => {
            const states = pinned(new Records<State>());
            const waysStates = ways.all();
            for (const [state, value] of waysStates) {
              const withBind = this.withBind(state, parameter2.pat, value);
              if (withBind === null) return null;
              states.add(withBind.all());
            }
            return states;
          };
          bound = f(orDefault);
        } else {
          bound = null;
        }
        if (bound !== null) after.add(bound.all());
        else isFollowed = false;
      }
      states = after;
    }
    const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
    for (const state of states.all()) {
      const body = hir.fns[function_].body;
      let ran: Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null;
      switch (body.kind) {
        case FnBodyKind.Expr:
          ran = this.evaluate(state, body.value);
          break;
        case FnBodyKind.Block: {
          const statements = body.value;
          const ends = this.runList(state, statements);
          if (ends !== null) {
            const states = ends.all();
            const vec = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
            vec.reserve(states.length);
            for (const [state, flow] of states) {
              const state2: [Pinned<State>, ExecutionValue] =
                flow.kind === FlowKind.Return ? [state, flow.value] : [state, executionUndefined()];
              vec.push(state2);
            }
            ran = vec;
          } else {
            ran = null;
          }
          break;
        }
        case FnBodyKind.None:
          ran = null;
          break;
      }
      if (ran !== null) ways.add(ran.all());
      else isFollowed = false;
    }
    if (!isArrow) this.receivers.length > 0 ? this.receivers.pop() : null;
    if (this.functionsRunning.length > 0) this.functionsRunning.pop();
    if (this.followsThrows) {
      if (!this.functionsAroundCode.has(function_)) {
        const states = ways.all();
        for (let i = 0; i < states.length; i++) {
          const state = states[i][0];
          this.forgetVariables(state, function_);
        }
      }
    }
    if (isFollowed) return this.mergeValue(ways);
    return null;
  }

  forgetVariables(this: Pinned<Execution>, state: Pinned<State>, function_: FnId): void {
    const bound = this.follower.inputs.bound;
    const room = pinned(
      new Keys<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>>(
        state.variables.it.value.iter<
          Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>,
          Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>
        >(),
      ),
    );
    const iterator: Pinned<
      Keys<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>>
    > = room;
    let found: boolean = false;
    for (let next: SymbolId | null = iterator.next(); next !== null; next = iterator.next()) {
      if (equalsCodeUnit(bound.codeUnit(bound.symbolScope(next)), { kind: CodeUnitKind.Function, value: function_ })) {
        found = true;
        break;
      }
    }
    if (found) {
      Rc.makeMut_2(state.variables).retainSymbolId(
        (given, given2) => !equalsCodeUnit(bound.codeUnit(bound.symbolScope(given)), { kind: CodeUnitKind.Function, value: function_ }),
      );
    }
    state.constants.retain(
      it => !equalsCodeUnit(bound.codeUnit(bound.symbolScope(it[0])), { kind: CodeUnitKind.Function, value: function_ }),
    );
  }

  evaluateNew(this: Pinned<Execution>, state: Pinned<State>, call: Call): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    const hir = this.follower.inputs.hir;
    const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
    const evaluate = this.evaluate(state, call.callee);
    if (evaluate === null) return null;
    const all = evaluate.all();
    for (const [state, callee] of all) {
      const isKnown = callee.kind === ValueKind.Class;
      const range = call.args.range();
      const ids = hir.ids;
      const [from, to] = range;
      const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
      vec.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) vec.push(exprIdFrom(ids[i]));
      const evaluateEach = this.evaluateEach(state, vec.all(), !isKnown);
      if (evaluateEach === null) return null;
      const states = evaluateEach.all();
      for (const [state, passed] of states) {
        if (callee.kind !== ValueKind.Class) {
          ways.add(this.callUnknown(state, executionUndefined(), passed.all()).all());
          continue;
        }
        const class_ = callee.value;
        const object = state.addObject(
          new ExecutionObject(
            class_,
            /* isList */ false,
            /* isShared */ false,
            /* isRead */ false,
            /* fields */ new Vec<[Pinned<Buf>, ExecutionValue]>(),
          ),
        );
        const construct = this.construct(state, class_, object, passed.all());
        if (construct === null) return null;
        ways.add(construct.all());
      }
    }
    return ways;
  }

  runClass(this: Pinned<Execution>, state: Pinned<State>, class_: ClassId): Pinned<Records<State>> | null {
    const hir = this.follower.inputs.hir;
    let states: Pinned<Records<State>> = recordsOver(recordsOf([state]));
    const heritage = exprIdSome(hir.classes[class_].extends_);
    if (heritage !== null) {
      if (states.length === 0) return null;
      const state = states.pop();
      const ways = this.evaluate(state, heritage);
      if (ways === null) return null;
      for (const way of ways.all()) {
        const state = way[0];
        if (way[1].kind !== ValueKind.Class) this.notePossibleThrow(state);
      }
      const waysStates = ways.all();
      const records = pinned(new Records<State>());
      records.reserve(waysStates.length);
      for (const waysState of waysStates) records.push(waysState[0]);
      states = records;
    }
    const self = hir.classes[class_].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i = from; i < end; i++) {
      const member = hir.members[memberIdFrom(i)];
      if (member.kind === MemberKind.StaticBlock || member.key.kind === PropKeyKind.Computed) return null;
      const isStatic = (member.flags & FLAGS_STATIC) !== 0;
      if ((member.kind as MemberKind) !== MemberKind.Property || !isStatic || exprIdIsNone(member.init)) continue;
      const after = pinned(new Records<State>());
      for (const state of states.all()) {
        this.receivers.push({ kind: ValueKind.Class, value: class_ });
        const ways = this.evaluate(state, member.init);
        if (this.receivers.length > 0) this.receivers.pop();
        if (ways === null) return null;
        for (const way of ways.all()) after.push(way[0]);
      }
      states = after;
    }
    return states;
  }

  construct(
    this: Pinned<Execution>,
    state: Pinned<State>,
    class_: ClassId,
    object: ExecutionValue,
    passed: Lasting<ExecutionValue[]>,
  ): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    "use inline";
    if (this.functionsRunning.length >= DEEPEST_CALL || this.constructionsRunning >= DEEPEST_CONSTRUCTION) return null;
    this.constructionsRunning++;
    const made = this.runConstruction(state, class_, object, passed);
    this.constructionsRunning--;
    return made;
  }

  runConstruction(
    this: Pinned<Execution>,
    state: Pinned<State>,
    class_: ClassId,
    object: ExecutionValue,
    passed: Lasting<ExecutionValue[]>,
  ): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    const hir = this.follower.inputs.hir;
    const self = hir.classes[class_].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    const all: Pinned<Vec<MemberId>> = new Vec<u32>();
    all.reserve(Math.max(end - from, 0));
    for (let i = from; i < end; i++) all.push(memberIdFrom(i));
    let left = all.all();
    let constructor_: Member | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const member = hir.members[item];
      if (member.kind === MemberKind.Constructor) {
        constructor_ = member;
        break;
      }
    }
    const extended = this.findClassExtended(class_);
    if (exprIdIsSome(hir.classes[class_].extends_) && extended === null) return null;
    let states: Pinned<Records<State>>;
    if (extended !== null && constructor_ !== null) {
      states = recordsOver(recordsOf([state]));
    } else if (extended !== null && constructor_ === null) {
      const states2 = this.constructParent(state, extended, object, passed);
      if (states2 === null) return null;
      const initializeFields = this.initializeFields(states2, class_, object);
      if (initializeFields === null) return null;
      states = initializeFields;
    } else {
      const initializeFields = this.initializeFields(recordsOver(recordsOf([state])), class_, object);
      if (initializeFields === null) return null;
      states = initializeFields;
    }
    if (constructor_ === null) {
      const states2 = states.all();
      const vec = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
      vec.reserve(states2.length);
      for (const item of states2) vec.push([item, cloneValue(object)]);
      return vec;
    }
    const made = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
    for (const state of states.all()) {
      const ways = this.callFunction(state, constructor_.func, cloneValue(object), passed);
      if (ways === null) return null;
      const waysStates = ways.all();
      for (const [state, returned] of waysStates) {
        made.push(returned.kind === ValueKind.Held ? [state, cloneValue(object)] : [state, returned]);
      }
    }
    return made;
  }

  constructParent(
    this: Pinned<Execution>,
    state: Pinned<State>,
    class_: ClassId,
    object: ExecutionValue,
    passed: Lasting<ExecutionValue[]>,
  ): Pinned<Records<State>> | null {
    const made = this.construct(state, class_, object, passed);
    if (made === null) return null;
    const all = made.all();
    const records = pinned(new Records<State>());
    const found = all.every(item => {
      if (equalsValue(item[1], object)) records.push(item[0]);
      return !!equalsValue(item[1], object);
    });
    return found ? records : null;
  }

  initializeFields(
    this: Pinned<Execution>,
    states: Pinned<Records<State>>,
    class_: ClassId,
    object: ExecutionValue,
  ): Pinned<Records<State>> | null {
    const { hir, atoms } = this.follower.inputs;
    if (object.kind !== ValueKind.Object) return null;
    const id = object.value;
    let states2 = states;
    const self = hir.classes[class_].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i = from; i < end; i++) {
      const member = hir.members[memberIdFrom(i)];
      if (member.kind !== MemberKind.Property || (member.flags & FLAGS_STATIC) !== 0) continue;
      const memberKey = member.key;
      if (memberKey.kind !== PropKeyKind.Name) return null;
      const name = memberKey.value;
      const key = pinned(Buf.of(atoms.bytes(name)));
      const after = pinned(new Records<State>());
      for (const item of states2.all()) {
        const initial = exprIdSome(member.init);
        if (initial === null) {
          this.setField(item, id, key.bytes(), executionUndefined());
          after.push(item);
          continue;
        }
        this.receivers.push(cloneValue(object));
        const ways = this.evaluate(item, initial);
        if (this.receivers.length > 0) this.receivers.pop();
        if (ways === null) return null;
        const states = ways.all();
        for (const [state, value] of states) {
          this.setField(state, id, key.bytes(), value);
          after.push(state);
        }
      }
      states2 = after;
    }
    return states2;
  }

  callSuper(this: Pinned<Execution>, state: Pinned<State>, e: ExprId, call: Call): Pinned<Vec<[Pinned<State>, ExecutionValue]>> | null {
    const { hir, bound } = this.follower.inputs;
    const boundParent = this.follower.inputs.bound.parentOfExpr(e);
    const around = this.findAround(boundParent);
    if (around.kind !== AroundKind.Function) return null;
    const constructor_ = around.value;
    const owner = bound.fns[constructor_].owner;
    if (owner.kind !== FnOwnerKind.Member) return null;
    const member = owner.value;
    const item = bound.memberOwner[member];
    if (item.kind !== MemberOwnerKind.Class) return null;
    const class_ = item.value;
    if (this.receivers.length === 0) return null;
    const object = cloneValue(this.receivers.room[this.receivers.length - 1]);
    const extended = this.findClassExtended(class_);
    if (extended === null) return null;
    const ways = pinned(new Vec<[Pinned<State>, ExecutionValue]>());
    const range = call.args.range();
    const all = hir.ids;
    const [from, to] = range;
    const vec: Pinned<Vec<ExprId>> = new Vec<u32>();
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
    const evaluateEach = this.evaluateEach(state, vec.all(), false);
    if (evaluateEach === null) return null;
    const states = evaluateEach.all();
    for (const [state, passed] of states) {
      const states2 = this.constructParent(state, extended, object, passed.all());
      if (states2 === null) return null;
      const initializeFields = this.initializeFields(states2, class_, object);
      if (initializeFields === null) return null;
      for (const initializeField of initializeFields.all()) ways.push([initializeField, executionUndefined()]);
    }
    return ways;
  }
}

class Attempt implements Value {
  constructor(
    readonly before: Inline<Pinned<State>>,
    readonly thrown: Inline<Pinned<Records<State>>>,
    public hasCalls: boolean,
    readonly variables: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    readonly objects: Inline<Pinned<HashSet<usize, typeof OfUsize>>>,
  ) {}

  moved(): Attempt {
    return new Attempt(this.before.moved(), this.thrown.moved(), this.hasCalls, this.variables.moved(), this.objects.moved());
  }

  become(this: Pinned<Attempt>, other: Attempt): void {
    this.before.become(other.before);
    this.thrown.become(other.thrown);
    this.hasCalls = other.hasCalls;
    this.variables.become(other.variables);
    this.objects.become(other.objects);
  }
}

export class ExecutedValues implements Value {
  constructor(
    readonly values: Pinned<Vec<Held>>,
    readonly areAll: boolean,
  ) {}
}

export function findExecutedValues(
  follower: Follower,
  operands: Pinned<HashMap<ExprId, boolean, typeof OfExprId>>,
): HashMap<ExprId, ExecutedValues, typeof OfExprId> {
  operands.retain((it, hasPath) => mayDependOnStores(follower, it, hasPath.value));
  const iter = pinned(new IntoKeys<ExprId, boolean>(operands.intoIter()));
  const set = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
  set.extend2IntoKeys(iter);
  if (set.all.length === 0) return HashMap.default2(OfExprId);
  const execution = pinned(Execution.new(follower, set.clone(), false));
  const known = pinned(execution.findKnownValues());
  const mayThrow = execution.mayThrow && known.rows.keys.length !== 0;
  const thrown: Pinned<HashMap<ExprId, Pinned<Vec<Held>>, typeof OfExprId>> = mayThrow
    ? Execution.new(follower, set, true).findKnownValues()
    : HashMap.default2(OfExprId);
  const iterator = pinned(known.intoIter());
  const map = pinned(HashMap.default2<ExprId, ExecutedValues, typeof OfExprId>(OfExprId));
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [operand, values] = next;
    const i: usize | null = thrown.find(operand);
    const found: Pinned<Vec<Held>> | null = i !== null ? pinned(thrown.rows.remove_2(i)) : null;
    const areAll = !mayThrow || found !== null;
    const all: Lasting<Pinned<Vec<Held>>[]> = found !== null ? [found] : [];
    for (const part of all) {
      for (const value of part.all()) if (!values.all().some(other => equalsHeld(other, value))) values.push(value);
    }
    const v = new ExecutedValues(values, areAll);
    map.insert(operand, v);
  }
  return map.moved();
}

function mayDependOnStores(follower: Follower, operand: ExprId, hasPath: boolean): boolean {
  const { hir, bound, decisions } = follower.inputs;
  const met = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
  const pending = pinned(vecOf<u32>([operand]));
  while (pending.length > 0) {
    const e = pending.pop();
    const e2 = fileInSkipTypeAssertions(hir, e);
    if (decisions.constant(hir, e2).kind !== FoldedValueKind.Unknown || follower.namesOwnDirectory(e2) || follower.findOwnFile(e2) !== null)
      continue;
    const kind = hir.exprs[e2].kind;
    let call: CallId;
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const binding = bound.binding(e2);
        if (binding.kind !== BindingTag.Symbol) continue;
        const symbol = binding.value;
        if (bound.storesTo(symbol).length !== 0) return true;
        const bindingInitializer = bound.bindingInitializer(hir, symbol);
        matched2: {
          switch (bindingInitializer.kind) {
            case BindingInitializerKind.Expression: {
              const source = bindingInitializer.value;
              if (met.insert(symbol)) {
                pending.push(source);
                break matched2;
              }
              break matched2;
            }
            case BindingInitializerKind.PatternProperty:
              return true;
            case BindingInitializerKind.Function:
            case BindingInitializerKind.Class:
              break matched2;
          }
          if (hasPath) return true;
        }
        continue;
      }
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
      case ExprKindTag.This:
        return true;
      case ExprKindTag.Call:
        call = kind.value;
        break;
      case ExprKindTag.New:
        call = kind.value;
        break;
      case ExprKindTag.Template: {
        const range = kind.exprs.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) pending.push(exprIdFrom(all[i]));
        continue;
      }
      case ExprKindTag.Array: {
        const range = kind.value.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) pending.push(exprIdFrom(all[i]));
        continue;
      }
      case ExprKindTag.Spread:
        pending.push(kind.value);
        continue;
      case ExprKindTag.Await: {
        const awaited = kind.value;
        pending.push(awaited);
        continue;
      }
      case ExprKindTag.Binary:
        pending.pushAll(kind.left, kind.right);
        continue;
      case ExprKindTag.Cond: {
        const branches2 = fileInBranches(hir, kind.branches);
        pending.pushAll(branches2.yes, branches2.no);
        continue;
      }
      case ExprKindTag.Assign:
        return true;
      default:
        continue;
    }
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const isOfPath = follower.findExportOfPath(callee) !== null || follower.findPathJoiningFunction(callee) !== null;
    const binding = bound.binding(callee);
    let isOwn: boolean = false;
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      const bindingInitializer = bound.bindingInitializer(hir, symbol);
      if (bindingInitializer.kind === BindingInitializerKind.Function || bindingInitializer.kind === BindingInitializerKind.Expression) {
        isOwn = true;
      }
    }
    if (!isOfPath && isOwn) return true;
    const key = fileInMemberKey(hir, callee);
    if (key !== null && !isOfPath) {
      const object = key[0];
      pending.push(object);
    }
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) pending.push(exprIdFrom(all[i]));
  }
  return false;
}

function executionUndefined(): ExecutionValue {
  "use inline";
  return { kind: ValueKind.Held, value: { kind: HeldKind.Primitive, value: { kind: ConstantKind.Undefined } } };
}

function withText(follower: Follower, value: ExecutionValue): ExecutionValue {
  if (value.kind === ValueKind.Held && value.value.kind === HeldKind.Primitive && value.value.value.kind === ConstantKind.String) {
    const text = value.value.value;
    return { kind: ValueKind.Held, value: follower.heldConstant(text) };
  }
  return cloneValue(value);
}

function joinWholeTexts(parts: Lasting<ExecutionValue[]>, isJoin: boolean): Pinned<Text> | null {
  const path = pinned(PathBelowFolder.default());
  let startsAtOwnDirectory: boolean = false;
  for (let place = 0; place < parts.length; place++) {
    const part = parts[place];
    if (!(part.kind === ValueKind.Held && part.value.kind === HeldKind.Text)) return null;
    const text = part.value.value;
    if (text.end !== null || text.isFileUrl || (place > 0 && text.startsAtOwnDirectory)) return null;
    if (place === 0) {
      startsAtOwnDirectory = text.startsAtOwnDirectory;
      if (!startsAtOwnDirectory && (!isJoin || startsWithText(text.start.bytes(), "/"))) return null;
    }
    if (path.push(text.start.bytes(), isJoin || place === 0) === null) return null;
  }
  const written = pinned(path.write(new PathEnd(isJoin, false)));
  const below = stripPrefix(written.bytes(), "/");
  const start = startsAtOwnDirectory
    ? pinned(concat(letters("."), written.bytes()))
    : !startsAtOwnDirectory && below !== null
      ? pinned(Buf.of(below))
      : pinned(Buf.ofText("."));
  const base = pinned(Text.whole(start.bytes()));
  return new Text(base.start.moved(), base.end, startsAtOwnDirectory, base.isFileUrl);
}

function executionListOf(values: Pinned<Vec<ExecutionValue>>): ExecutionObject {
  const end = values.length;
  const all = values.all();
  const count = Math.min(end, all.length);
  const vec = pinned(new Vec<[Pinned<Buf>, ExecutionValue]>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) vec.push([Buf.ofText(String(i)), all[i]]);
  return new ExecutionObject(/* class_ */ null, /* isList */ true, /* isShared */ false, /* isRead */ false, /* fields */ vec.moved());
}
