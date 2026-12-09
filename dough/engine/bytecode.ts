"use dough";
import { Arrival } from "./index.ts";
import type { Expected } from "./index.ts";
import { EMPTY, fixed, fixedOf, getenv } from "dough";
import { Node } from "../compiler/ast.ts";
import { Units } from "../compiler/text.ts";
import { Args, callSpecial, Closure, Contents, interpret, JSObject, Loose, JSSymbol, Needs, Observed, Resumable, NO_SHAPE, nullProtoShape, Shape, TDZ, Variable } from "./index.ts";
import { asCache, Column, More, Evaluated, Coverage, Lessons, NO_COLUMN, Jottings, Script, setTop, StaticScope, uninitialized, vm } from "./index.ts";
import { isGivenUp, keysBeside, noteStaying, NOTHING_ABOVE, realm, shapeAtStage, staying } from "./index.ts";
import type { JS, Key, Modules, Name } from "./index.ts";

// Operands are 16 bits each. r: a register, k: a constant, i: a signed number, n: an unsigned one, c: a cache.
// In two parts: j, a position, and w, an unsigned number.
export const enum Op {
  Mov, // r r
  LoadK, // r k
  LoadKWide, // r w
  LoadI, // r i
  LoadUndefined, // r
  LoadNull,
  LoadTrue,
  LoadFalse,
  LoadTDZ,
  CheckTDZ, // r k(name)
  This, // r, for a sloppy function
  StrictThis, // r
  Callee, // r
  NewTarget, // r
  GetScoped0, // r n
  GetScoped1, // r n
  GetScoped, // r n(hops) n
  SetScoped0, // n r
  SetScoped, // n(hops) n r
  GetScopedWide, // r n(hops) w
  SetScopedWide, // r n(hops) w
  PushScope, // k
  PushWith, // k r
  PopScope,
  CopyScope,
  SaveScope, // r
  RestoreScope, // r
  GetGlobal, // r c n(1: undefined if there is none)
  SetGlobal, // c r n(strict)
  HasGlobal, // r c
  InitGlobalLexical, // k r
  GetImport, // r n
  DerefImport, // r
  Resolve, // r k: what holds the name
  /** If an eval has added the name to one of so many scopes, it takes the place of what follows. */
  GetAdded, // r k n(scopes) n(how far to go)
  HolderOfAdded, // r k n(scopes)
  GetResolved, // r r k n(1: undefined if there is none)
  SetResolved, // r k r n(strict)
  ThisOfResolved, // r r
  DeleteName, // r k
  SetVar, // k r n(1: from a block): a function that a script or eval declares
  Add, // r r r, in the order of `Arith`
  Sub,
  Mul,
  Div,
  Mod,
  Pow,
  Shl,
  Shr,
  UShr,
  And,
  Or,
  Xor,
  AddI, // r r i
  SubI,
  MulI,
  ShlI,
  ShrI,
  UShrI,
  AndI,
  OrI,
  Inc, // r
  Dec,
  Neg, // r r
  BitNot,
  Not,
  ToNumber,
  ToNumeric,
  ToStr,
  ToText, // as `+ ""` does
  ToKey,
  ToObject,
  TypeOf,
  Lt, // r r r
  Le,
  Gt,
  Ge,
  Eq,
  Ne,
  StrictEq,
  StrictNe,
  InstanceOf,
  In,
  PrivateIn, // r r c r(name)
  StrictEqI, // r r i
  StrictNeI,
  Jump, // j
  JTrue, // r j
  JFalse,
  JNullish,
  JNotNullish,
  JUndefined,
  JNotUndefined,
  JEqNull, // r j, as `== null` does
  JNeNull,
  JLt, // r r j
  JLe,
  JGt,
  JGe,
  JNLt,
  JNLe,
  JNGt,
  JNGe,
  JEq,
  JNe,
  JStrictEq,
  JStrictNe,
  JLtI, // r i j
  JLeI,
  JGtI,
  JGeI,
  JNLtI,
  JNLeI,
  JNGtI,
  JNGeI,
  JStrictEqI,
  JStrictNeI,
  JStrictEqK, // r k j
  JStrictNeK,
  JTypeOf, // r k j
  JNotTypeOf,
  JInstanceOf, // r r j
  JNotInstanceOf,
  JAnd, // r w j: if one of these bits is set
  JNotAnd,
  Switch, // r i(least) n(count) j(otherwise) j...
  GetProp, // r r c
  GetLength, // r r c
  SetProp, // r c r n(strict)
  InitProp, // r c r: on an object that a literal or a class is making
  DefineProp, // r c r n(the flags, and 256 times what the descriptor has)
  GetElem, // r r r
  SetElem, // r r r n(strict)
  InitElem, // r r r
  GetKeyed, // r r c r(key): the key may well be the same symbol each time
  SetKeyed, // r c r r(key) n(strict)
  InitKeyed, // r c r r(key)
  DefineMethod, // r r(key) r(function) n(flags)
  Delete, // r r r n(strict)
  SuperHome, // r r(function)
  GetSuper, // r r(base) r(this) r(key)
  SetSuper, // r(base) r(this) r(key) r n(1 strict, 2 the key is that of the cache) c
  SuperBase, // r r(function)
  GetPrivate, // r r c r(name)
  SetPrivate, // r c r r(name)
  AddPrivate, // r c r r(name) n(kind)
  NewPrivateName, // r k n(1: of a method or an accessor, 2: of a field of the host) c
  NewObject, // r n(room) n(born)
  Join, // r r(first) n: of three to five strings
  NewArray, // r r(first) n n(born)
  CopyArray, // r k n(born)
  ArrayPush, // r r
  ArrayHole, // r
  ArraySpread, // r r how many items follow
  CopyProps, // r r r(first excluded) n
  SetProtoOf, // r r
  NewClosure, // r w
  SetName, // r r(key) n(0, 1: get, 2: set)
  SetHome, // r r
  NewClass, // r(class, then constructor that becomes prototype) r(superclass) r(name) n(1: extends)
  SetFields, // r r
  Decorate, // r n(`Step`) r(first) n
  NewRegExp, // r k
  Template, // r k
  Arguments, // r
  MappedArguments, // r
  CallTwin, // r r r(this) r(first) n j(function)
  Inner, // r, n which, r, r, r: what only twins can call
  RestArray, // r: makes it if it is not made yet
  RestLength, // r r(rest)
  RestAt, // r r(rest) r
  RestInto, // r(first) n
  JNotRest, // n r(rest) j: unless it is not made, has so many elements and is iterated as usual
  JNotCount, // n j
  GetSuperProp, // r r(function) c r(this)
  ArgumentsObject, // r: makes it if it is not made yet
  ArgumentCount, // r r(arguments)
  ArgumentAt, // r r r(arguments)
  SliceArguments, // r, r `call`, r `slice`, r start, r(arguments)
  CallForward, // r, r `apply`, r function, r this, r(arguments)
  ForwardRest, // likewise, r(rest), which is not made
  NoteArguments, // for `f.arguments`
  Rest, // r n
  Call, // r r r(first) n
  CallMethod, // r r r(this) r(first) n
  CallSpread, // r, r function, r this, r array, r first of `SPARE` that are free
  CallApply, // r, r apply, r function, r this and list, likewise
  CallEval, // r r r(this) r(array) n(context)
  New, // r r r(first) n n(born)
  NewSpread, // r r r(new.target) r(array)
  SuperCall, // r r(constructor) r(new.target) r(first) n r(the object, if `new` has made it)
  InitFields, // r(function) r(this)
  BindThis, // r(old value)
  DerivedResult, // r r(value) r(this)
  Return, // r
  ReturnUndefined,
  Throw, // r
  ThrowError, // n(0: type, 1: reference, 2: syntax) k
  RequireCoercible, // r
  RequireObject, // r
  ForIn, // r r
  ForInNext, // r r j(done)
  GetIter, // r r
  GetAsyncIter, // r r
  IterNext, // r r j(done) j(got): what lies between does it for an iterator that a script has written
  IterNextPair, // r(first, then second) r n(how many the pattern takes) j(done)
  PatternIter, // r(iterator, then steps taken) r: a plain array stands for its iterator, and null for one that is done
  LiteralIter, // r(the same) r(first) n: undefined stands for the iterator of an array of these
  LiteralArray, // r r(first) n: makes that array if its iterator is to be closed
  IterStep, // r r n(index): undefined at the end
  IterRest, // r r n(index)
  IterClose, // r
  IterCloseQuietly, // r
  IterExpose, // r
  IterParts, // r(iterator, then next) r
  IterDone, // r r
  IterSetDone, // r n
  Yield, // r(value, then mode) r
  Await, // r(value, then mode) r
  InitialYield,
  Async, // r(2): the promise of an async function, and see `Wait`
  Wait, // as Await, and what `Async` has made. Its second part is undefined while somebody waits for the call to return.
  Fulfil, // r(promise) r
  Fail,
  Awaits, // r function, r(what `Async` has made, or itself): the result of the call that follows is awaited at once
  Delegates, // r r(function): whether `yield*` comes to the result of the call that follows
  StepInner, // r r(iterator) r(sent) j(done) j(yields): for `yield*`. Goes on if it takes a call of `next`.
  YieldResult, // as Yield, for an object that `next` returns as it is
  GetMethod, // r r k
  DisposeMethod, // r r
  NewDisposer, // r
  AddDisposable, // r r n(1: async)
  NextDisposable, // r(method, value, whether to await) r j(none)
  Suppress, // r(error) r(earlier error)
  ImportCall, // r r r n(`Phase`)
  ImportMeta, // r
  Debugger, // n(`Halt`, and the context for eval) n n(position): only where a debugger is at work
  Here, // says where the function is
  Pick, // r c n: so many `JStrictEqK` follow, whose texts are the lines of the key. It may do what they come to
  Changes, // n hops, n slot, r: only where there are copies, before an assignment that they may not expect
  Tail, // function, this, first, count: before a call whose result is returned. Makes it, if the stack is deep
  Loop, // only where there are copies: a place to go back to them
  Bail, // not in any code: what a copy does that cannot go on
  Profile, // stands in for the instruction in its upper 8 bits
  // These are only in what `weave-text.ts` writes.
  GetFrom, // r k(scope) n
  SetFrom, // k(scope) n r
  ChangesIn, // k(scope) n r
  ThisOf, // r r
  Out, // r k(function) r(this) r(first) n(plus 2^15 without this) n(position in the function) n(position of the call)
  Back,
  Missed, // not in any code: where woven code goes that has guessed wrong
  // These can only be woven. Each does a part of what another does, whose units it has, and more behind them.
  GetOwn = 256,
  GetKnown,
  Never,
  IsCallee,
  IsCalleeHere,
  IsCalleeCounted,
  IsKey,
  Tread,
  GetKept,
  SetKept,
  GetInherited,
  GetByGetter,
  GetOfText,
  GetFar,
  GetSteady,
  Hold,
  // The same as without that word, and in the order of `HELD`.
  GetOwnHeld,
  GetKnownHeld,
  GetInheritedHeld,
  GetLabelledHeld,
  SetOwnHeld,
  SetAddingHeld,
  SetLabelledHeld,
  InitOwnHeld,
  GetLabelled,
  GetLabelling,
  SetOwn,
  SetAdding,
  SetFar,
  SetLabelled,
  SetLabelling,
  InitOwn,
  LengthOfText,
  LengthOfTyped,
  GetDouble,
  SetDouble,
  GetByte,
  SetByte,
  GetNamed,
  AddDoubles,
  SubDoubles,
  MulDoubles,
  JLtDoubles,
  JLeDoubles,
  JNLtDoubles,
  JNLeDoubles,
  JSame,
  JOther,
  JWord,
  JNotWord,
  JInt,
  JNotInt,
  JZero,
  JNotZero,
  JText,
  JNotText,
  JString,
  JNotString,
  JNumber,
  JNotNumber,
  JFunction,
  JNotFunction,
  JObject,
  JNotObject,
  JSomething,
  JNothing,
  JNotNought,
  JNought,
  CallNative,
  CallNativeMethod,
  CharCodeAt,
  Push,
  GetInt8,
  GetUint8,
  GetClamped,
  GetInt16,
  GetUint16,
  GetInt32,
  GetUint32,
  GetFloat32,
  GetFloat64,
  SetInt8,
  SetUint8,
  SetClamped,
  SetInt16,
  SetUint16,
  SetInt32,
  SetUint32,
  SetFloat32,
  SetFloat64,
}

export const enum Kind {
  Normal,
  Generator,
  Async,
  AsyncGenerator,
}

export const enum Mode {
  Next,
  Throw,
  Return,
}

export const enum ScopeKind {
  Block,
  /** Sloppy direct eval may add variables, which go in the object in slot 0. */
  EvalVars,
  /** The object is in slot 0. */
  With,
  Global,
}

export const enum BindingKind {
  Var,
  Let,
  Const,
  /** The name of a function expression: assigning to it does nothing. */
  FunctionName,
  Import,
  CatchParameter,
}

/** What a variable keeps once it has been given it. */
export const enum Lasting {
  No,
  Value,
  /** If it is a function, this is its scope. */
  OwnFunction,
}

export const enum Assigned {
  Never,
  Once,
  /** In several places, which all announce it. None has changed a value so far. */
  Alike,
  /** Nobody can say where. It has not been seen to change. */
  Somewhere,
  /** Only by the function that it belongs to */
  ByOwner,
  Often,
}

/** The promises that the variables of a scope keep their values */
export class Pledged {
  readonly promises: Uint32Array;

  constructor(public vars: Fixed<JS> | null) {
    this.promises = new Uint32Array(vars?.length ?? 0);
  }
}

const NOTHING_PLEDGED = new Pledged(null);

export class ScopeInfo {
  readonly names: Atom[] = [];
  readonly kinds: BindingKind[] = [];
  /** `var` in eval code stops here. */
  isVarScope = false;
  isParameters = false;
  initial: Fixed<JS> = fixed<JS>(0, undefined);
  /** If an eval can see it. */
  origin: StaticScope | null = null;
  /** What a book says of that. 1: there is one, 2: `mayBeSingle`, 4: `isSingle` */
  aboutOrigin: u8 = 0;
  placeOfOrigin = "";
  /** How many there are, up to two, and the promise that there is no second one. */
  made: u8 = 0;
  once: u32 = 0;
  /** Compiled code may count on the values of its variables. */
  isWatched = false;
  /** By variable, if all code that assigns it is seen as it is made and `made` counts all: `Assigned`. */
  writes: Gc<Uint8Array> | null = null;
  /** Plaits count on that, or on `made`. */
  isRelied = false;
  relied: Gc<Set<int>> | null = null;
  /** It is made by code that runs once. */
  isLasting = false;
  /** That code, whether it has come to its end, and by variable whether other code assigns it */
  owner: Code | null = null;
  isOver = false;
  byOthers: Gc<Uint8Array> | null = null;
  /** Of a module: even constants can be overridden. */
  isExported = false;
  /** Of the one that has been looked up last */
  pledged: Pledged = NOTHING_PLEDGED;
  constructor(readonly kind: ScopeKind) {}

  /** As it has been stored. `kind`: twice that, and one if it is assigned once. */
  fill(count: int, isSeen: boolean, name: () => Atom, kind: () => int): void {
    const writes = (this.writes = isSeen ? new Uint8Array(count) : null);
    for (let i = 0; i < count; i++) {
      this.names.push(name());
      const both = kind();
      this.kinds.push((both >> 1) as BindingKind);
      if (writes !== null) writes[i] = (both & 1) !== 0 ? Assigned.Once : both >> 1 === BindingKind.Const ? Assigned.Alike : Assigned.Somewhere;
    }
    this.seal();
  }

  seal(): void {
    this.initial = fixed<JS>(this.names.length, undefined);
    for (let i = 0; i < this.names.length; i++) if (this.kinds[i] === BindingKind.Let || this.kinds[i] === BindingKind.Const) this.initial[i] = TDZ;
  }
}

export class Scope {
  readonly vars: Tail<Fixed<JS>>;
  constructor(
    readonly parent: Scope | null,
    readonly info: ScopeInfo,
    size: u32,
  ) {
    "use inline";
    "use open";
    this.vars = fixed<JS>(size, undefined);
  }
}

export const NOBODY = new Loose(nullProtoShape);
/** No cache knows anything of it. */
export const STRANGER = new Loose(NO_SHAPE);
/** It stands in for the shape of what has none. */
export const OF_PRIMITIVES = NO_SHAPE.asDict(null);
OF_PRIMITIVES.lineage = NOTHING_ABOVE;
/** No cache knows its shape. */
export const APART = new Loose(NO_SHAPE.asDict(null));

/** Added to the register of a handler that does not look at what has been thrown. */
export const IGNORED = 0x10000;

/** What a general copy looks at before it calls for help: `own`, the part for what is inherited or added, or both. */
export const enum Look {
  Own,
  Other,
  Both,
}

/** How a general copy does arithmetic. */
export const enum Reckons {
  AsItComes,
  /** In doubles, if an operand is one. */
  LikeOperands,
  InDoubles,
}

export const NOWHERE = 0xffffffff;

/** No cache knows a slot from there on. */
export const FAR = 0xffff;

export const enum Fill {
  /** It has met more shapes than it has room for. */
  Full = 1,
  /** So many that it does not pay to go through them. Then it has the hash of the key, and the key as its value. */
  Crowded = 2,
  Proxies = 4,
  /** It has added to a function that had not made its usual properties. */
  Functions = 8,
  /** From there on: how often it has not had the answer. That goes round. */
  Miss = 16,
}

/** What is looked at first: 64 bytes, as much as the processor fetches at a time. */
class Glance {
  isAccessor = false;
  /** How often what it has been asked for has been found at second sight. From 256 it goes back to 192. */
  passed: u8 = 0;
  hash: u16 = 0;
  /** The place of its only instruction, or 0 */
  usedAt: u16 = 0;
  fill: u16 = 0;
  more: More | null = null;
  /** For a load, a shape that inherits the property from `holder`. For a store, the shape that it adds the property to. */
  other: Shape = NO_SHAPE;
  /** For a load, a shape for which the value is known. For a store `after`, or without `other` a shape that inherits a setter from `holder`. */
  known: Shape = NO_SHAPE;
  value: JS = undefined;
  holder: Loose = NOBODY;
  own: Shape = NO_SHAPE;
  otherSlot: u16 = 0;
  slot: u16 = 0;
}

export class Cache extends Glance {
  /** Only a specializer knows. */
  declare readonly spelling: Ghost<string>;
  column: Column = NO_COLUMN;
  /** Of the first fitted object, and of the last that was at another */
  stage: u16 = 0;
  otherStage: u16 = 0;
  /** One more than the stage of an object that has no such field, but properties beside its fields */
  beside: u16 = 0;
  isUsed = false;
  isDependent = false;
  isListed = false;
  nextDependent: Cache | null = null;
  /** Its value is the private name that the shapes are for. */
  isPrivate = false;
  /** Instructions have been woven that refer to these for what `more` knows. Each leads to the next. */
  copies: Cache | null = null;
  /** No instruction refers to it any more. */
  isSpent = false;
  /** Only a specializer knows these: how many cases it expects, what to do in each, and whether there are others. */
  readonly ways: Hinted<u8> = 0;
  declare readonly plan: Ghost<Fixed<u32>>;
  readonly isOpen: Hinted<boolean> = false;
  /** Other shapes are to be reckoned with, but not on the usual way. */
  readonly strays: Hinted<boolean> = false;
  /** They go by the name alone. */
  readonly isGuessed: Hinted<boolean> = false;
  /** Whether they may be about primitives. */
  readonly meetsTexts: Hinted<boolean> = false;
  readonly meetsNumbers: Hinted<boolean> = false;
  readonly meetsProxies: Hinted<boolean> = false;
  readonly meetsAccessors: Hinted<boolean> = false;
  /** The slot in which faces have it */
  readonly facet: Hinted<u8> = 0;
  /** In `knownCaches`: its plan leads to them. */
  readonly finder: Hinted<u32> = 0;
  /** The same for fitted objects, by stage. */
  readonly fits: Hinted<u8> = 0;
  declare readonly fitted: Ghost<Fixed<u32>>;
  /** If the first case has gaps: by stage from its lowest on, 0 for these. */
  declare readonly among: Ghost<string>;
  /** Lists of stages at which a store adds the property, each with the one that follows. They end with 0. */
  declare readonly steps: Ghost<Fixed<u32>>;
  readonly cases: Hinted<u8> = 0;
  /** For when the cases are many, by layout from `first` on: one more than the slot, or `LISTED` more than the place among the closures, or 0. */
  declare readonly table: Ghost<string>;
  readonly first: Hinted<u32> = 0;
  /** There is no other private name from the same place. */
  readonly isSingle: Hinted<boolean> = false;
  readonly isLength: Hinted<boolean> = false;
  readonly look: Hinted<Look> = 0;
  readonly isOfTexts: Hinted<boolean> = false;
  readonly hasSlots: Hinted<boolean> = false;
  readonly hasListed: Hinted<boolean> = false;
  readonly listsGetters: Hinted<boolean> = false;
  /** 1 `call`, 2 `apply` */
  readonly calls: Hinted<u8> = 0;
  readonly serial: Hinted<u32> = 0;
  /** Of the symbol that is expected as the key */
  readonly mark: Hinted<u32> = 0;
  /** How often the key has been another one */
  changes: u8 = 0;
  /** Where general copies look first. */
  gists: Fixed<Gist> = NO_GISTS;
  place: u32 = 0;
  readonly hasGist: Hinted<boolean> = false;
  showsOwn = false;
  /** Of the key, once it reads from the crowd */
  number: u32 = NOWHERE;
  /** The place in `paths` that it has filled */
  path: u32 = 0;
  /** In a literal, by another one that adds a new key */
  isFollowed = false;
  isInChain = false;
  isRelied = false;
  hasLetGo = false;
  /** It can be crowded. */
  isFiled = false;
  /** One more than the slots in which many shapes have it. */
  usual: u8 = 0;
  second: u8 = 0;
  constructor(public key: Key) {
    super();
  }

  get isFull(): boolean {
    "use inline";
    return (this.fill & Fill.Full) !== 0;
  }

  get isCrowded(): boolean {
    "use inline";
    return (this.fill & Fill.Crowded) !== 0;
  }

  get hasMetProxy(): boolean {
    return (this.fill & Fill.Proxies) !== 0;
  }

  get after(): Shape {
    "use inline";
    return this.known;
  }

  /** The accessor is in the object itself. */
  get isOwnAccessor(): boolean {
    "use inline";
    return this.isAccessor && this.holder === NOBODY;
  }

  /** The symbol that the shapes are for */
  get name(): JSSymbol | null {
    const name = this.isPrivate ? this.value : this.key;
    return name instanceof JSSymbol ? name : null;
  }

  isFor(name: JSSymbol): void {
    this.value = name;
    this.isPrivate = true;
  }

  findsIn(shape: Shape, slot: int): void {
    this.own = slot < FAR ? shape : NO_SHAPE;
    this.slot = slot & FAR;
  }

  addsTo(before: Shape, after: Shape, slot: int): void {
    this.other = slot < FAR ? before : NO_SHAPE;
    this.known = slot < FAR ? after : NO_SHAPE;
    this.otherSlot = slot & FAR;
  }

  /** All but `own` */
  knowsLike(c: Cache): void {
    [this.other, this.known, this.value] = [c.other, c.known, c.value];
    [this.holder, this.otherSlot, this.isAccessor] = [c.holder, c.otherSlot, c.isAccessor];
  }

  /** Itself, and one for each shape in `more` */
  get links(): Cache[] {
    const all: Cache[] = [this], more = this.more;
    for (let i = 0; i < 3 && more !== null; i++) {
      if (more.shapes[i] === NO_SHAPE) continue;
      const link = new Cache(this.key);
      more.tell(i, link);
      all.push(link);
    }
    return all;
  }

  /** What is kept of it with the instructions */
  get use(): u32 {
    return this.usedAt + (this.isFollowed ? 65536 : 0);
  }

  set use(n: u32) {
    this.usedAt = n & 0xffff;
    this.isFollowed = n > 0xffff;
  }

  /** If it has met fitted objects too, or `isOld`: it has met them before they were fitted. */
  forgetLoose(isOld: boolean): void {
    const isPast = (stage: u16): boolean => isGivenUp(stage) || (keysBeside.has(this.key as Name) && (shapeAtStage(stage)?.find(this.key) ?? 0) < 0);
    const wasFilled = this.isFull && (this.stage !== 0 || this.column !== NO_COLUMN);
    if (isPast(this.otherStage)) this.otherStage = 0;
    if (isPast(this.stage)) [this.stage, this.otherStage] = [this.otherStage, 0];
    if (this.stage === 0) this.column = NO_COLUMN;
    for (const { own } of isOld ? this.links : []) {
      if (isGivenUp(own.stage)) continue;
      if (this.stage === 0) this.stage = own.stage;
      else if (own.stage !== 0 && own.stage !== this.stage) this.otherStage = own.stage;
    }
    this.beside = 0;
    if ((this.stage === 0 && !wasFilled) || this.isCrowded) return;
    this.own = NO_SHAPE;
    this.more?.forgetIf(shape => wasFilled || shape.stage !== 0);
    this.fill &= ~Fill.Full;
    this.show();
  }

  /** It must not be among those that depend on prototypes. */
  empty(): void {
    this.own = this.other = this.known = NO_SHAPE;
    this.value = undefined;
    this.holder = NOBODY;
    this.more = null;
    this.column = NO_COLUMN;
    this.stage = this.otherStage = this.beside = 0;
    this.fill = 0;
    this.show();
  }

  /** After each change. */
  show(): void {
    if (this.place >= this.gists.length) return;
    const adds = this.other !== NO_SHAPE && this.after !== NO_SHAPE;
    const knows = this.known !== NO_SHAPE;
    if (this.own !== NO_SHAPE && (this.showsOwn || !(adds || knows))) this.gists[this.place] = new Gist(this, this.own, this.slot, this.name ?? EMPTY, this.number);
    else if (adds) this.gists[this.place] = new Gist(this, this.after, this.number, this.name ?? EMPTY, this.otherSlot);
    else this.gists[this.place] = new Gist(this, this.known, NOWHERE, knows ? this.value : EMPTY, this.number);
  }
}

/** It has `value` while `steady` is the `holder`. */
export class Steady extends Cache {
  steady: Loose | null = null;
}

/** One thing that a cache knows. Those of a function lie side by side. */
export class Gist implements Value {
  constructor(
    readonly cache: Cache,
    readonly shape: Shape,
    /** Where objects of that shape have the property, or something too large. */
    readonly slot: u32,
    /** If that is nowhere, what they get for it. Otherwise the private name, if there is one. */
    readonly value: JS | Empty,
    /** Where it is added to objects of the parent of that shape. Either this or `slot` is the number of the cache. */
    readonly added: u32,
  ) {}
}

export const NO_GISTS: Fixed<Gist> = fixedOf<Gist>([]);
export const NO_CACHE = new Cache("");

const NO_POSITIONS = fixed<u32>(0, 0);

/** A text that is only read as far as it is needed. */
export abstract class Unread {
  constructor(readonly length: int) {}
  abstract slice(from: int, to: int): string;
  abstract findLines(starts: u32[]): void;
}

export class Location {
  constructor(
    readonly path: string,
    /** From 1 */
    readonly line: int,
    readonly column: int,
  ) {}
}

/** What a source has been made from */
export abstract class Original {
  /** They count from 1. */
  abstract placeFor(line: int, column: int): Location | null;
  abstract textOf(path: string): string | null;
}

/** A function in a text that has been printed, and a place at its start in the text that has been written */
export class Reprint implements Value {
  constructor(
    readonly written: u32,
    readonly start: u32,
    readonly end: u32,
    readonly isClass: boolean,
    /** What it is called for where it stands */
    readonly name: string,
  ) {}
}

export class Printed {
  constructor(
    readonly text: string,
    /** By `written` */
    readonly spans: Reprint[],
  ) {}
}

/** The text with wide units that has last been asked for */
const spelled: { of: Units | null; text: string } = { of: null, text: "" };
asCache(() => {
  spelled.of = null;
  spelled.text = "";
});
const WORTH_SHARING = 512;

export class Source implements Alone {
  private whole = "";
  /** In its place */
  private other: Unread | Units | null = null;
  meta: JS = undefined;
  /** What `import()` calls, if the host does not want it to look for files. */
  importer: JS = undefined;
  /** Where `import` looks, if not among the modules of the program itself. */
  registry: Modules | null = null;
  /** It belongs to the host. */
  isInternal = false;
  /** And it does what is no JavaScript in Bun. */
  isNative = false;
  showsText = true;
  /** By `bun compile` */
  isCompiled = false;
  /** It comes to the value of its statements: it has no function around it, or is a module. */
  hasResult = false;
  /** Undefined until the host has been asked */
  original: Original | null | undefined = undefined;
  isTwin = false;
  /** There is no text. The path is all that a trace says. */
  isPlace = false;
  /** Constants of other modules may have got into its code. */
  folds = false;
  /** The file has been changed since. */
  isOld = false;
  /** Who compiles for the tiers can find it again, and it has not been loaded before. All else may come and go. */
  isOnRecord = false;
  /** The file is not UTF-8. */
  isGarbled = false;
  /** That has been found out about its path. */
  fitsLine = false;
  /** Of the imports that it calls otherwise than who declares them */
  namesOfImports: Map<int, string> | null = null;
  /** What a `sourceURL` comment calls it */
  alias = "";
  /** Empty until it is needed. */
  digest = "";
  /** For what `new Function` makes: where the parameters end. */
  head: i32 = -1;
  /** For what is given to eval: where, if that is of interest, and what `evalContext` said of it. */
  site = "";
  context: u16 = 0;
  /** Empty until it is needed. */
  lineStarts: u32[] = [];
  /** What is said to come before it */
  linesBefore: i32 = 0;
  columnsBefore: i32 = 0;
  /** No source map leads from the end of a name to its beginning. */
  isAsWritten = false;
  /** See `notePrinted`. */
  printedAs: u8 = 0;
  /** The program looks at stacks. */
  isWatched = false;
  /** Of a file that Bun would have transpiled */
  syntax: u16 = 0;
  /** Null until it is needed */
  printed: Printed | null = null;
  private displays: boolean | null = null;
  script: Script | null = null;
  coverage: Coverage | null = null;

  callImport(index: int, name: string): void {
    (this.namesOfImports ??= new Map<int, string>()).set(index, name);
  }

  constructor(
    readonly path: string,
    text: string | Unread | Units,
    /** What `import()` starts from. */
    readonly base: string = path,
  ) {
    if (typeof text === "string") this.whole = text;
    else this.other = text;
  }

  get text(): string {
    const other = this.other;
    if (other instanceof Units) {
      if (!other.isWide) return other.plain;
      if (spelled.of !== other) spelled.text = other.slice(0, other.length);
      spelled.of = other;
      return spelled.text;
    }
    if (other !== null) this.whole = other.slice(0, other.length);
    this.other = null;
    return this.whole;
  }

  /** To look for ASCII in */
  get plain(): string {
    return this.other instanceof Units ? this.other.plain : this.text;
  }

  get length(): int {
    return this.other?.length ?? this.whole.length;
  }

  get mentionsDisplayNames(): boolean {
    return (this.displays ??= !this.isInternal && this.length <= 65536 && this.text.includes("displayName"));
  }

  slice(from: int, to: int): string {
    return this.other?.slice(from, to) ?? this.whole.slice(from, to);
  }

  /** One copy of a long text is enough. */
  toParse(): Units {
    if (this.other instanceof Units) return this.other;
    const text = this.text, units = Units.of(text);
    if (text.length < WORTH_SHARING || this.isInternal) return units;
    if (units.isWide) [spelled.of, spelled.text] = [units, text];
    this.whole = "";
    return (this.other = units);
  }

  /** Where they start. It may leave that to be found in `text`. */
  findLines(starts: u32[]): void {
    this.other?.findLines(starts);
  }
}

/** With `null` for its raw text it is JSON, and gives a new value each time. */
export class TemplateSite {
  made: JS = undefined;
  /** Of data: null once it has been read, and then what is copied */
  model: JS = undefined;
  constructor(
    readonly cooked: JS[],
    readonly raw: JS[],
  ) {}
}

export class Import {
  members: Contents | null = null;
  variable: Variable | null = null;
  from: Source | null = null;
  /** Whose variable it is. */
  scope: Scope | null = null;
  constructor(
    public vars: Fixed<JS>,
    public index: u32,
    readonly name: string,
  ) {}

  whenUnset(): JS {
    uninitialized(this.name);
  }
}

/** Nobody can put anything else in its place. */
export class Unchanging extends Import {}

/** Of a variable in a scope that exists once. */
export class Use {
  constructor(
    readonly v: Variable,
    /** From the scope of the closure. For an import, -1 less its number. */
    readonly hops: int,
  ) {}
}

export type Entry = (fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null) => JS;

/** By the position of an instruction. */
export class Tables {
  readonly calleeNames = new Map<int, string>();
  readonly evals = new Map<int, StaticScope>();
  readonly uses = new Map<int, Use>();
  readonly changes = new Map<int, Variable>();
  readonly reads = new Map<int, Variable>();
  readonly labels = new Set<int>();
  readonly scopes = new Map<int, ScopeInfo>();

  enter(pc: i32, what: Noted, hops: i32): void {
    if (what === null) this.labels.add(pc);
    else if (typeof what === "string") this.calleeNames.set(pc, what);
    else if (what instanceof StaticScope) this.evals.set(pc, what);
    else if (what instanceof ScopeInfo) this.scopes.set(pc, what);
    else if (hops === CHANGED) this.changes.set(pc, what);
    else this.uses.set(pc, new Use(what, hops));
  }
}

/** Nothing for a label */
type Noted = string | StaticScope | ScopeInfo | Variable | null;
/** In place of the hops of a `Use` */
export const CHANGED = 0x7fffffff;

/** Most tables are never looked at. */
class Unfiled {
  readonly noted: Noted[] = [];
  /** The position and the hops of each, and the complements of labels */
  readonly numbers: i32[] = [];
}

/** In place of `this` and of the number of arguments of `Tail`. */
export const enum Instead {
  OfArguments = 0xfffb,
  OfRest,
  OfEval,
  OfList,
  NoThis,
}

/** What code is made from when it is needed */
export abstract class Pending {}

/** It has been compiled before. */
export abstract class Kept extends Pending {
  abstract fill(code: Code): void;
  /** After that: the positions. */
  abstract place(code: Code): void;
  /** And what it takes to watch it. */
  tell(code: Code): void {}
}

const NO_OPS = fixed<u16>(0, 0);
const NO_CONSTANTS = fixed<JS>(0, undefined);
export const NO_CACHES = fixed<Cache>(0, NO_CACHE);
const NO_IMPORTS: Gc<Import[]> = [];

const ONLY_INTERPRETS = ["0", "false"].includes(getenv("BUN_JSC_useJIT") ?? "");
const COLD = Number(getenv("DOUGH_WEAVE_AFTER") ?? (ONLY_INTERPRETS ? 0x3ffffff : 2000)) | 0;
const PLAIT_AFTER = Number(getenv("DOUGH_PLAIT_AFTER") ?? 0) | 0;
export const FIRST_DUE = PLAIT_AFTER > 0 && PLAIT_AFTER < 100 ? PLAIT_AFTER : 0x7fffffff;
/** Much of it runs a few times at each start. */
const COLD_IF_INTERNAL = Math.imul(COLD, Number(getenv("DOUGH_WEAVE_INTERNAL") ?? 16) | 0);

/** What code has no use for until it is compiled, which most never is */
/** Names that an object literal may get later on, to go by the text of that function */
export class Awaited {
  constructor(
    readonly names: Gc<string[]>,
    readonly from: Code,
  ) {}

  /** Nothing there that has to do with them has run. */
  mayCome(code: Code = this.from): boolean {
    return !code.caches.some(c => c.isUsed && this.names.some(name => name === c.key)) && code.functions.every(it => this.mayCome(it));
  }
}

class RareInCode {
  /** By the position of `NewObject` */
  awaited: Gc<Map<u32, Awaited>> | null = null;
  /** From which instruction on, the place in the text, and how far before it a quotation starts times 65536 plus its length. */
  positions: Fixed<u32> = NO_POSITIONS;
  /** What has them, until they are needed */
  unplaced: Kept | null = null;
  untold: Kept | null = null;
  /** For `MappedArguments`. */
  argumentMap: i32[] = [];
  sharedMap: Gc<i32[]> | null = null;
  /** The calls after which the function counts as gone. */
  readonly lastCalls: u32[] = [];
  /** The computed key that names its closures */
  nameByKey: string | null = null;
  /** If it is too large for one copy: where the pieces start, and their copies, which are entered like that. */
  cuts: u32[] = [];
  pieces: (Entry | null)[] = [];
  lessons: Lessons | null = null;
  /** Calls, or rounds that come to as much, since it has last been considered for a plait. */
  busy: i32 = 0;
  calls: i32 = 0;
  rounds: i32 = 0;
  formerDue: i32 = 0;
  /** Where the closure is that has last been found busy. */
  busyAt: u32 = 0;
  /** Microseconds, for want of a plait */
  lost: number = 0;
  lostByNextLook: number = 0;
  /** What the last one has taken */
  price: u16 = 0;
  listedAt: u16 = 0;
  /** See `unitsOfCall` */
  way: u16 = 0;
  hasBeenBusy = false;
  /** The rounds of its cloth from the last look to the next */
  granted: u16 = 255;
  /** The numbers of cloths in which it may stand in place of a call. */
  hosts: Gc<u32[]> | null = null;
  treads: Gc<Map<u32, u16>> | null = null;
  /** How often its copies have handed over. */
  handed: u32 = 0;
  /** When that was last looked at, in ms */
  lookedAt: u32 = 0;
  /** After that it is only asked now and then why. */
  looksUpTo: u32 = 0xffffffff;
  oftenInARow: u16 = 0;
  patience: u32 = 0;
  /** The copies that have come for it while the program runs. */
  arrival: Arrival | null = null;
  entryInUse: Entry | null = null;
  /** The copy from before objects were fitted, for the objects from before. */
  former: Entry | null = null;
  /** How often its general copy has counted rounds. */
  laps: u32 = 0;
  /** One more than the position of the loop at which the copy keeps turning it away, and how often it has not been asked since */
  refusedAt: u32 = 0;
  unasked: u32 = 0;
  /** A closure that has it. */
  sample: Weak<Closure> | null = null;
  tables: Tables | Unfiled | null = null;
  /** What has been found of the objects that a closure of it makes. */
  expected: Expected | null = null;
  /** What has to hold before its copies can be used. */
  needs: Needs | null = null;
  /** The functions in blocks that cannot become variables, because of what is declared around the eval. */
  blocked: Atom[] = [];
  /** What it has given to eval, and by position what eval can see. */
  evaluated: Gc<Map<string, Evaluated>> | null = null;
}

const NOT_COMPILED = new RareInCode();

export class Code implements Alone {
  ops: Fixed<u16> = NO_OPS;
  constants: Fixed<JS> = NO_CONSTANTS;
  caches: Fixed<Cache> = NO_CACHES;
  functions: Code[] = [];
  /** First, end, where to go, the register for the exception, perhaps with `IGNORED`. The innermost come first. */
  handlers: u32[] = [];
  imports: Gc<Import[]> = NO_IMPORTS;
  /** How many calls have been counted in advance. */
  due: i32 = FIRST_DUE;
  registers: u32 = 0;
  /** The registers that the arguments arrive in. */
  parameters: u32 = 0;
  /** The registers up to here start as undefined. */
  locals: u32 = 0;
  arity: u32 = 0;
  room: u32 = 4;
  hasGuessedRoom = false;
  isStrict = false;
  isConstructor = false;
  isClass = false;
  isDerived = false;
  /** A constructor that makes the object. */
  isBase = false;
  isArrow = false;
  /** Bun's transpiler may put it in the place of the variable that gives it its name. */
  mayBeMoved = false;
  /** A call just runs it. */
  isPlain = false;
  /** Null once it is compiled. */
  pending: Pending | null = null;
  /** `Role`, or -1 for a constructor that is not written */
  role: i8 = -1;
  start: u32 = 0;
  end: u32 = 0;

  /** It looks at arguments that it has no parameters for. */
  needsArguments = false;
  /** If so, a bit for each number of them that it has been interpreted with */
  counts: u32 = 0;
  usesThis = false;
  /** Like the last operand of `New`, for what is made `INDIRECTLY`. */
  born: u16 = 0;
  /** How many arguments the direct copy takes. */
  readonly passed: Hinted<u16> = 0;
  notesArguments = false;
  isEval = false;
  /** A script or a module */
  isProgram = false;
  /** It can stop and go on. */
  isResumable = false;
  /** What runs it: the interpreter, or a copy of it that was specialized for this code. */
  entry: Entry = interpret;
  /** What a call does. */
  call: Entry = callSpecial;
  gists: Fixed<Gist> = NO_GISTS;
  /** What goes on after a stop. */
  resumed: Entry = interpret;
  neverYields = false;
  /** 1 if it subtracts the key of its second argument from that of the first, -1 if it is the other way round. */
  keySign: Int<-1, 1> = 0;
  /** More than a few values at a time have been sorted by it. */
  ordersMany = false;
  /** What takes over from a copy that took too much for granted. */
  general: Entry = interpret;
  /** The copy that can be entered at a `Loop`, and how many times to go round before it is tried. */
  reentry: Entry | null = null;
  readonly isReentered: Hinted<boolean> = false;
  /** Other copies hand over to the general one. */
  readonly takesOver: Hinted<boolean> = false;
  /** What `isResumable` says outside copies. */
  readonly canStop: Hinted<boolean> = false;
  /** How many registers a piece leaves room for on the stack. */
  readonly kept: Hinted<u16> = 0;
  /** For how much longer it is left to the interpreter, and what has been woven for it. */
  chill: i32 = COLD;
  cloth: Entry | null = null;
  isOutgrown = false;
  notes: Jottings | null = null;
  /** For plaits that call it with up to four arguments, whatever it is. */
  anyGate: u32 = 0;
  /** The same for `new`, if it gets the object. */
  newGate: u32 = 0;
  /** Bits in no order, by which it is likely to differ from what is called in turns with it. */
  token: u8 = 0;
  /** The registers, with those of the functions that woven code has in place of calls. */
  extent: u32 = 0;
  /** How often its copy has been entered from outside since that was last looked at. */
  arrivals: u32 = 0;
  wait: u32 = 0;
  isNative = false;
  isActive = false;
  uses: u16 = 0;
  /** Its copies have handed over too often. If they do so at once, it is called. */
  beginsAnew = false;
  /** See `weightOf`. */
  weight: u8 = 0;
  /** The promise that breaks if `needs` are replaced before they have been met. */
  needsAreMet: u32 = 0;
  /** Of the addition that has been loaded. */
  wasCalled = false;
  /** Calls and rounds, as far as they have been counted */
  ran: u32 = 0;
  isInProfile = false;
  /** By a session. */
  isPlannedAnew = false;
  /** How the copies of other functions know it. */
  id: u32 = 0;
  /** How a profile knows it. */
  serial: u32 = 0;
  /** While a profile is taken or a program is compiled: where the instructions start, and the names by which functions are called. */
  starts: u32[] = [];
  observed: Observed | null = null;
  /** Only a specializer knows these. By position: the layout of the object that is made, and the slots that it will need. */
  declare readonly roots: Ghost<u32[]>;
  declare readonly rooms: Ghost<u32[]>;
  /** Where the constructor is among the known closures. */
  declare readonly makers: Ghost<u32[]>;
  /** 1 if the constructor is another one every so often. */
  declare readonly renews: Ghost<u8[]>;
  /** What stands for the last operand of an instruction that makes an object, and its first stage if that is known. */
  declare readonly births: Ghost<u16[]>;
  declare readonly firsts: Ghost<u16[]>;
  /** The promise that such objects are wanted */
  declare readonly wanted: Ghost<u32[]>;
  /** For `instanceof`: stages of the objects that `firsts` is the first stage of. */
  declare readonly lows: Ghost<u16[]>;
  declare readonly highs: Ghost<u16[]>;
  declare readonly usuals: Ghost<u16[]>;
  /** Of its instances. */
  readonly firstStage: Hinted<u16> = 0;
  readonly lastStage: Hinted<u16> = 0;
  readonly isWanted: Hinted<u32> = 0;
  /** See `Listing`. */
  declare readonly listing: Ghost<u8[]>;
  declare readonly listings: Ghost<u8[]>;
  declare readonly listed: Ghost<u32[]>;
  declare readonly originals: Ghost<u32[]>;
  /** The names that a spread leaves out, by their places among the constants. */
  declare readonly omitted: Ghost<u16[]>;
  /** Whether `instanceof` is asked of objects at other stages. */
  declare readonly meetsOthers: Ghost<u8[]>;
  declare readonly met: Ghost<u16[]>;
  declare readonly holds: Ghost<u8[]>;
  /** Whether a copy can be entered at the loop. */
  declare readonly reentered: Ghost<u8[]>;
  /** Whether a copy hands over at the loop if it is asked. */
  declare readonly looksUp: Ghost<u8[]>;
  /** Now and then the interpreter is to take over. The copy hands over at once then, and if the stack is low. */
  declare readonly isSampled: Ghost<boolean>;
  /** See `handed`. */
  declare readonly handsAside: Ghost<boolean>;
  /** One more than the length that the array always has, or 0. */
  declare readonly lengths: Ghost<u8[]>;
  /** Where the scope is found, what is known of the result, where that is found, and the bits that are set if it no longer holds. */
  declare readonly singles: Ghost<u32[]>;
  declare readonly lasting: Ghost<u8[]>;
  declare readonly settled: Ghost<u8[]>;
  declare readonly places: Ghost<u32[]>;
  declare readonly values: Ghost<number[]>;
  declare readonly bits: Ghost<u32[]>;
  /** The promise that the scope is the only one, or 0 if it goes without saying. Whether it may turn out to be the only one. */
  declare readonly guards: Ghost<u32[]>;
  declare readonly tallies: Ghost<u8[]>;
  declare readonly reckons: Ghost<u8[]>;
  declare readonly callsNative: Ghost<u8[]>;
  /** The tests on the way do not tell which of many functions is called. */
  declare readonly varies: Ghost<u8[]>;
  /** What the variable has, once it has something, or `Infinity`. */
  declare readonly literals: Ghost<number[]>;
  /** The program assigns the global variable. 2: this is in a loop. */
  declare readonly assigned: Ghost<u8[]>;
  /** One more than the register of the `for...in` that the key is likely to come from, or 0. */
  declare readonly listers: Ghost<u32[]>;
  declare readonly picks: Ghost<u8[]>;
  /** One more than the `Elem` that a general copy expects, or 0. */
  declare readonly typed: Ghost<u8[]>;
  /** Where a chain starts: its place in `chains`, or 0, its length, the register that is compared, the nearest scope, and by 256 where each case leads. */
  declare readonly chains: Ghost<u32[]>;
  declare readonly links: Ghost<u8[]>;
  declare readonly compared: Ghost<u16[]>;
  declare readonly nearest: Ghost<u16[]>;
  declare readonly leads: Ghost<u32[]>;
  /** The place in `paths`, or 0. */
  declare readonly paths: Ghost<u32[]>;
  /** Whether a getter or a setter has been called there */
  declare readonly delegates: Ghost<u8[]>;
  /** See `palsIn`. */
  declare readonly pals: Ghost<u8[]>;
  /** Places in `usual`, and the serial numbers of what is there. */
  declare readonly likely: Ghost<u8[]>;
  declare readonly likelySerial: Ghost<u32[]>;
  declare readonly possibly: Ghost<u8[]>;
  declare readonly possiblySerial: Ghost<u32[]>;
  runsOnce = false;
  /** There will be no more than one closure. */
  isSingle = false;
  hasClosure = false;
  /** Its closures are not all called the same. */
  isNamedApart = false;
  hasTreads = false;
  sole: u32 = 0;
  /** There is one at most for each of these. */
  around: ScopeInfo | null = null;
  hasFields = false;
  /** They are private methods. */
  hasOnlyBrand = false;
  /** The serial number of the built-in function that it does the same as. */
  /** The serial numbers of the methods that it can stand in for. */
  readonly twinOf: u32[] = [];
  needsElement = false;
  /** What it calls back may be bound, or need not be a script. */
  takesBound = false;
  takesNatives = false;
  /** Copies count on the kind of list that it makes. */
  makesDoubles = false;
  /** Only a specializer knows these: by position, one more than the size of a new scope, and a bit for each variable that has no value yet. */
  declare readonly sizes: Ghost<u8[]>;
  declare readonly holes: Ghost<u32[]>;
  constantCount: u32 = 0;
  cacheCount: u32 = 0;
  private aside: RareInCode = NOT_COMPILED;

  constructor(
    public name: string,
    readonly kind: Kind,
    readonly source: Source,
  ) {
    if (source.isInternal) this.chill = COLD_IF_INTERNAL;
  }

  /** To write to. Code that has been compiled has it. */
  more(): RareInCode {
    if (this.aside === NOT_COMPILED) this.aside = new RareInCode();
    return this.aside;
  }

  get positions(): Fixed<u32> { return this.aside.positions; }
  set positions(to: Fixed<u32>) { this.more().positions = to; }
  get unplaced(): Kept | null { return this.aside.unplaced; }
  set unplaced(to: Kept | null) { this.more().unplaced = to; }
  get untold(): Kept | null { return this.aside.untold; }
  set untold(to: Kept | null) { this.more().untold = to; }
  get argumentMap(): View<i32[]> { return this.aside.argumentMap; }
  mapToShare(): Gc<i32[]> { return this.aside.sharedMap ?? (this.more().sharedMap = this.argumentMap.slice()); }
  get lastCalls(): View<u32[]> { return this.aside.lastCalls; }
  get nameByKey(): string | null { return this.aside.nameByKey; }
  get cuts(): View<u32[]> { return this.aside.cuts; }
  get pieces(): View<(Entry | null)[]> { return this.aside.pieces; }
  get lessons(): Lessons | null { return this.aside.lessons; }
  set lessons(to: Lessons | null) { this.more().lessons = to; }
  get busy(): i32 { return this.aside.busy; }
  set busy(to: i32) { this.more().busy = to; }
  get calls(): i32 { return this.aside.calls; }
  set calls(to: i32) { this.more().calls = to; }
  get rounds(): i32 { return this.aside.rounds; }
  set rounds(to: i32) { this.more().rounds = to; }
  get formerDue(): i32 { return this.aside.formerDue; }
  set formerDue(to: i32) { this.more().formerDue = to; }
  get busyAt(): u32 { return this.aside.busyAt; }
  set busyAt(to: u32) { this.more().busyAt = to; }
  get lost(): number { return this.aside.lost; }
  set lost(to: number) { this.more().lost = to; }
  get lostByNextLook(): number { return this.aside.lostByNextLook; }
  set lostByNextLook(to: number) { this.more().lostByNextLook = to; }
  get price(): u16 { return this.aside.price; }
  set price(to: u16) { this.more().price = to; }
  get listedAt(): u16 { return this.aside.listedAt; }
  set listedAt(to: u16) { this.more().listedAt = to; }
  get way(): u16 { return this.aside.way; }
  set way(to: u16) { this.more().way = to; }
  get hasBeenBusy(): boolean { return this.aside.hasBeenBusy; }
  set hasBeenBusy(to: boolean) { this.more().hasBeenBusy = to; }
  get granted(): u16 { return this.aside.granted; }
  set granted(to: u16) { this.more().granted = to; }
  get hosts(): Gc<u32[]> | null { return this.aside.hosts; }
  set hosts(to: Gc<u32[]> | null) { this.more().hosts = to; }
  get arrival(): Arrival | null { return this.aside.arrival; }
  set arrival(to: Arrival | null) { this.more().arrival = to; }
  get entryInUse(): Entry | null { return this.aside.entryInUse; }
  set entryInUse(to: Entry | null) { this.more().entryInUse = to; }
  get former(): Entry | null { return this.aside.former; }
  set former(to: Entry | null) { this.more().former = to; }
  get sample(): Weak<Closure> | null { return this.aside.sample; }
  set sample(to: Weak<Closure> | null) { this.more().sample = to; }
  get expected(): Expected | null { return this.aside.expected; }
  set expected(to: Expected | null) { this.more().expected = to; }
  get needs(): Needs | null { return this.aside.needs; }
  set needs(to: Needs | null) { this.more().needs = to; }
  get blocked(): View<Atom[]> { return this.aside.blocked; }
  get evaluated(): Gc<Map<string, Evaluated>> | null { return this.aside.evaluated; }
  set evaluated(to: Gc<Map<string, Evaluated>> | null) { this.more().evaluated = to; }
  get handed(): u32 { return this.aside.handed; }
  set handed(to: u32) { this.more().handed = to; }
  get lookedAt(): u32 { return this.aside.lookedAt; }
  set lookedAt(to: u32) { this.more().lookedAt = to; }
  get oftenInARow(): u16 { return this.aside.oftenInARow; }
  set oftenInARow(to: u16) { this.more().oftenInARow = to; }
  get looksUpTo(): u32 { return this.aside.looksUpTo; }
  set looksUpTo(to: u32) { this.more().looksUpTo = to; }
  get patience(): u32 { return this.aside.patience; }
  set patience(to: u32) { this.more().patience = to; }
  get refusedAt(): u32 { return this.aside.refusedAt; }
  set refusedAt(to: u32) { this.more().refusedAt = to; }
  get unasked(): u32 { return this.aside.unasked; }
  set unasked(to: u32) { this.more().unasked = to; }
  get laps(): u32 { return this.aside.laps; }
  set laps(to: u32) { this.more().laps = to; }

  /** Most functions are never compiled. */
  get at(): Tables {
    const known = this.aside.tables;
    if (known instanceof Tables) return known;
    const all = (this.more().tables = new Tables());
    for (let i = 0, k = 0; known !== null && i < known.numbers.length; i++) {
      const pc = known.numbers[i];
      if (pc < 0) all.labels.add(~pc);
      else all.enter(pc, known.noted[k++], known.numbers[++i]);
    }
    return all;
  }

  note(pc: i32, what: Noted, hops: i32 = 0): void {
    const known = (this.more().tables ??= new Unfiled());
    if (known instanceof Tables) return known.enter(pc, what, hops);
    if (what === null) return void known.numbers.push(~pc);
    known.noted.push(what);
    known.numbers.push(pc, hops);
  }

  getCaches(caches: Fixed<Cache>): void {
    this.more();
    this.caches = caches;
    this.gists = NO_GISTS;
    this.cacheCount = caches.length;
    if (staying.realm === realm) noteStaying(this);
  }

  /** What has been handed over lies above the top. */
  makeGists(): Fixed<Gist> {
    "use cold";
    const top = vm.top;
    setTop(top + this.registers);
    this.gists = fixed<Gist>(this.caches.length, new Gist(NO_CACHE, NO_SHAPE, NOWHERE, EMPTY, NOWHERE));
    setTop(top);
    for (let i = 0; i < this.caches.length; i++) {
      const c = this.caches[i];
      c.gists = this.gists;
      c.place = i;
      c.show();
    }
    return this.gists;
  }

  /** Before `starts` and `at` are looked at. */
  reveal(): void {
    this.untold?.tell(this);
  }

  setSpan(n: Node): void {
    this.start = n.pos;
    this.end = n.end;
  }
}
