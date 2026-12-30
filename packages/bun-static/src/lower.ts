// Syntax tree to register code. Parameter 0 is the closure, 1 is `this`, and the arguments follow.

import { isHeld, isHeldOperand, isHeldWhileWaiting, needsHolds, needsLaterRead } from "./addresses";
import { readerOfBody } from "./bodies";
import { isMostlyStatic } from "./library";
import { shareSlots } from "./open/slots";
import { placeAt, Placer, places, START } from "./places";
import { seesCoercion } from "./receivers";
import {
  afterSuper,
  awaitsIn,
  brandOf,
  children,
  contains,
  HIDDEN,
  isCoroutine,
  isFunction,
  isInField,
  isReserved,
  lasting,
  loaderCall,
  needsCell,
  originalNames,
  privateMembers,
  valueIn,
  type Fn,
  type Node,
  type PrivateName,
  type Scope,
  type Var,
} from "./scope";
import { UNREACHED } from "./signatures";
import type { Closure, Global, Key, Snapshot } from "./snapshot";
import { EMPTY, liveRegisters, type RegBlock } from "./ssa";
import { isTable, tableOf } from "./tables";
import { TYPEOF } from "./types";
import { finerNodes, OFFENDER, QUOTES_ACCESS, QUOTES_IN, refusalOf } from "./wording";

/** A function, and the build-time closure whose variables it sees as globals. */
export interface Code {
  fn: Fn;
  root: Closure;
  /** The entry that continues a suspended generator or async function. */
  resume?: RegBlock;
  /** Of a class made at run time. All of its evaluations share one, and an instance points at the closure that has the variables. */
  prototype?: object;
  sharesCaptures?: boolean;
  /** The fields of a frame, or of another closure whose fields are not the variables of `fn`. */
  keys?: Key[];
  /** A constructor that makes its own `this` from `new.target`. */
  allocates?: boolean;
  /** It has the calling convention of dynamic functions. */
  isEntry?: boolean;
}

/** As an argument count: the arguments come as one array. */
export const SPREAD = -1;
const MAX_EXPANSION = 12;
/** How many held variables a coroutine takes across its suspensions, since its frame has to fit a cell. */
const MAX_CARRIED = 64;
export const NEEDS_SUPER =
  "'super()' must be called in derived constructor before accessing |this| or returning non-object.";

export type Reg = number;
export type Args = { regs: Reg[]; spread: boolean };
type Handling = Pick<RegBlock, "handler" | "guarded">;
interface Control extends Handling {
  labels?: string[];
  break?: RegBlock;
  continue?: RegBlock;
  unlabeled?: boolean;
  /** It gets the value that is being returned, and may leave that in another register. */
  cleanup?: (pending: { value?: Reg }) => void;
  /** Of `using`. */
  disposal?: { isAsync: boolean; block: { end: number; isShared: boolean; hasWaited: Reg; mustWait: Reg } };
}

const COMPARISONS: Record<string, string> = { "<": "lt", "<=": "le", ">": "gt", ">=": "ge", "===": "seq", "==": "leq" };
export const VALUE = HIDDEN + "value";
export const READY = HIDDEN + "ready";
const STATE = HIDDEN + "state";
export const FRAME_KEYS = [STATE, HIDDEN + "result", VALUE];
export const captureKey = (v: Var) => `${HIDDEN}${v.name}_${v.id}`;
export const capturedName = (key: Key) => String(key).match(`^${HIDDEN}(\\D.*)_\\d+$`)?.[1];
const classKey = (n: Node) => `${HIDDEN}class ${lasting(n.start)}`;
export const isClassKey = (key: Key) => typeof key === "string" && key.startsWith(`${HIDDEN}class `);
const IDLE = `${HIDDEN}idle `;
/** As in static_tier/tracing.h: where a frame has a bit for each idle field, and how many bits there are. */
export const [IDLE_SLOTS, MAX_IDLE] = [12, 29];
/** Such a field of a frame is never read. */
export const isIdleKey = (key: Key) => typeof key === "string" && key.startsWith(IDLE);
/** A use behind a suspension, which never becomes code. See parts/idle.ts for the second kind. */
export const isKeep = (i: { op: string; x: unknown }) => i.op === "not" && (i.x === "keeps" || i.x === "idle");
export const implicitVar = (fn: Fn, name: string) => fn.scope.parent!.vars.get(name);

/** Whether this use of a list reads its length or a constant key. */
export function isOnlyPeekedAt(node: Node, anywhere = false) {
  const [p, q] = [node.parent, node.parent.parent];
  if (p.object !== node || (p.computed ? !anywhere && p.property.type !== "Literal" : p.property?.name !== "length"))
    return false;
  return q.left === p
    ? /Binary|Logical/.test(q.type)
    : /Binary|Logical|Conditional|Declarator|If|Switch|Return/.test(q.type) ||
        q.right === p ||
        q.operator === "!" ||
        !!q.arguments?.includes(p);
}
export const isVariadic = (fn: Fn) =>
  !!implicitVar(fn, "arguments")?.refs.length || fn.node.params?.at(-1)?.type === "RestElement";
export const usesThis = (fn: Fn) => !!implicitVar(fn, "this")?.refs.length;
function isSloppyFunction({ v, isCallee }: Node, lowering: Lowering) {
  const node: Node = v?.kind === "self" ? v.fn.node : v && lowering.keepsFunction(v) && v.value;
  return isCallee || (!!node && node.fn.isSloppy && /^Function/.test(node.type) && !node.async && !node.generator);
}
/** Whether a method looks like a part of a constructor. */
export const initializesThis = ({ prelude, node }: Fn) =>
  !prelude &&
  isFunction(node) &&
  !node.async &&
  !node.generator &&
  node.type !== "ArrowFunctionExpression" &&
  node.body.body.filter((s: Node) => s.expression?.left?.object?.type === "ThisExpression").length > 2;
export const takesKey = (fn: Fn) =>
  fn.node.params?.some((p: Node) => p.v?.refs.some(({ node }: Var["refs"][0]) => node.parent.property === node));
/** The methods of an array that `walkHost` has. */
export const WALKERS = /^(forEach|map|filter|some|every|find|findIndex|reduce)$/;
const prologueOf = ({ body }: Node): string[] =>
  body?.type === "BlockStatement" ? body.body.flatMap((s: Node) => s.directive || []) : [];
export const hasDirective = (fn: Fn, text: string) =>
  fn.prelude && (fn.prologue ??= prologueOf(fn.node)).includes(text);

let nextSite = 1;
/** Lets go of the trees that have been lowered. */
export function forgetSites() {
  if (finerNodes.size) finerNodes.clear();
  places.length = nextSite = 1;
}

/** Marks the reads of a walk over an array. Its `length` is that of the storage, as in the prelude. */
export const DENSE = {};
/** Marks the read of a member above `super`, whose getter would have the wrong receiver. */
export const ABOVE = {};

/** As in `[a, b] = [b, a]`, whose array nothing sees. */
export function isSwap({ left, right, parent: p }: Node) {
  const isUnused = (p?.type === "SequenceExpression" ? p.parent : p)?.type === "ExpressionStatement";
  return (
    isUnused &&
    left.type === "ArrayPattern" &&
    left.elements.length === right.elements?.length &&
    left.elements.every((e?: Node) => /^(Identifier|MemberExpression)$/.test(e?.type)) &&
    right.elements.every((e?: Node) => e && e.type !== "SpreadElement")
  );
}

const isUpdated = (n: Node, p = n.parent) =>
  p?.type === "UpdateExpression" || (p?.left === n && /.=$/.test(p.operator));

/** Whether a statement or the head of a loop of this function has always assigned it by then. */
const followsAssignment = (id: Node, fn: Fn) =>
  id.v.refs.some(({ node, fn: user }: Var["refs"][0]) => {
    if (user !== fn || node.parent.left !== node || node.parent.operator !== "=") return false;
    const whole = node.parent.parent.type === "SequenceExpression" ? node.parent.parent : node.parent;
    const p = whole.parent;
    const range =
      p.type === "ForStatement"
        ? p.init === whole && p
        : p.type === "ExpressionStatement" && Array.isArray(p.parent.body) && p.parent;
    return range && whole.end <= id.start && id.end <= range.end;
  });

const isNamed = (n: Node, name: string) =>
  n?.property?.name === name && !n.computed && !n.optional && !n.property.private;
const spreadsIntoCall = (n: Node) =>
  isNamed(n.callee, "call") && n.arguments.some((a: Node) => a.type === "SpreadElement");
const nestingOfSpreads = (n: Node): number =>
  children(n).reduce((most, c) => Math.max(most, nestingOfSpreads(c)), 0) + +!!spreadsIntoCall(n);
const unbornKey = (fn: Fn) => `${HIDDEN}unborn${fn.id}`;
/** Whether this `this` is in a closure that a derived constructor calls or passes on before `super()`, or may make without it. */
function mayPrecedeSuper(use: Node) {
  const fn: Fn | undefined = use.v?.fn;
  if (!fn?.classNode?.superClass || fn.prelude) return false;
  let closure: Node;
  for (let n = use; n !== fn.node; n = n.parent) {
    if (!n.parent) return false;
    if (isFunction(n)) closure = n;
  }
  if (!closure) return false;
  const ready = afterSuper(fn.node.body);
  const mentions: Node[] = closure.parent.id?.v?.refs.map((r: Var["refs"][0]) => r.node) ?? [closure];
  const isOnlyKept = (n: Node) => n.parent.callee?.type === "Super" && constructsQuietly(fn.classNode.superClass);
  return ready === undefined || mentions.some(n => n !== closure.parent.id && n.start < ready && !isOnlyKept(n));
}
/** Whether it names a base class whose constructor calls nothing. */
function constructsQuietly({ v }: Node) {
  if (!v || v.reassigned) return false;
  const C = v.initializer ?? v.scope.node.body?.find?.((s: Node) => s.id?.name === v.name);
  if (!/^Class/.test(C?.type) || C.superClass) return false;
  return !C.body.body.some((m: Node) => m.kind === "constructor" && contains(m, n => !!(n.callee ?? n.tag)));
}
/** Whether the body of a loop runs at most once. */
function leavesAtOnce(body: Node) {
  const first = (body.type === "BlockStatement" ? body.body : [body]).find(
    (s: Node) => !/^(ExpressionStatement|VariableDeclaration)$/.test(s.type),
  );
  return /^(Return|Break|Throw)Statement$/.test(first?.type);
}
const isCountOfKeys = (n: Node, call = n.object) =>
  isNamed(n, "length") &&
  call.type === "CallExpression" &&
  !call.optional &&
  isNamed(call.callee, "keys") &&
  call.callee.object.name === "Object" &&
  call.arguments.length === 1 &&
  call.arguments[0].type !== "SpreadElement";

/** In nodes. A shared finalizer is slower, so that is mostly for those whose copies multiply. */
const [MAX_COPIED_FINALIZER, MAX_NESTED_FINALIZER] = [200_000, 5000];
const sum = (n: Node, of: (n: Node) => number) =>
  isFunction(n) ? 0 : children(n).reduce((total, c) => total + of(c), 0);
/** `inner` has the labels and the kinds of jumps that stay inside. */
function exitsIn(n: Node, inner: string[] = []): number {
  if (/^(Break|Continue)/.test(n.type)) return +!inner.includes(n.label?.name ?? n.type);
  if (n.label) inner = [...inner, n.label.name];
  else if (n.type === "SwitchStatement") inner = [...inner, "BreakStatement"];
  else if (/^(For|While|DoWhile)/.test(n.type)) inner = [...inner, "BreakStatement", "ContinueStatement"];
  return +/^(Return|Yield)/.test(n.type) + sum(n, c => exitsIn(c, inner));
}
/** The size of all copies but one. */
const copiedBy = (n: Node): number =>
  (n.copied ??= (1 + exitsIn(n.block) + (n.handler ? exitsIn(n.handler) : 0)) * loweredSize(n.finalizer));
const loweredSize = (n: Node): number =>
  1 + sum(n, loweredSize) + (n.finalizer && !sharesFinalizer(n) ? copiedBy(n) : 0);
/** Otherwise each way out gets a copy of it, and of the finalizers in it. */
const sharesFinalizer = (n: Node) =>
  copiedBy(n) > MAX_NESTED_FINALIZER &&
  (copiedBy(n) > MAX_COPIED_FINALIZER || exitsIn(n.finalizer) > 0 || contains(n.finalizer, c => !!c.finalizer));

/** The second entry has its own copy of the body and of the helpers of each `await`. */
const isWorthSecondEntry = (n: Node) => n.end - n.start <= 1500 && awaitsIn(n.body).length <= 5;
/** The other entry of an async function, for a caller that does nothing with the result but await it. It makes a frame and a promise only if it has to wait. */
export const awaitedEntries = new WeakMap<RegBlock, RegBlock & { frameKeys?: Key[] }>();

export class Lowering {
  handling: Handling = { handler: null, guarded: false };
  block = this.newBlock();
  entry = this.block;
  nextReg = 0;
  regs = new Map<Var, Reg>();
  cells = new Set<Reg>();
  /** `arguments` and rest parameters that never have to become an array. */
  lists = new Map<Var, Reg[]>();
  controls: Control[] = [];
  scopes: Scope[] = [];
  suspensions: RegBlock[] = [];
  chainExit: RegBlock | null = null;
  node: Node;
  fn: Fn;
  self = 0;
  receiver = 0;
  frame = this.nextReg++;
  sentMode = this.nextReg++;
  sentValue = this.nextReg++;
  /** Whether the coroutine was last resumed by a job, and so has no caller to return to. */
  isJob = this.nextReg++;
  /** Whether it has come in through `awaitedEntries`, and not waited yet. Each instance knows. */
  isAwaited = this.nextReg++;
  promise = 0;
  /** The result of `generatorPrototype`. */
  above: Reg[] = [];
  /** In a derived constructor, whether `super()` has returned. */
  superDone?: Reg;
  /** The variables whose initialization has been lowered. */
  initialized = new Set<Var>();
  placer: Placer;

  constructor(
    public snapshot: Snapshot,
    public code: Code,
    readonly argc: number,
  ) {
    this.fn = code.fn;
    this.node = code.fn.node;
    this.placer = new Placer(code.fn);
  }
  /** Whether nothing can tell that a callee has gone on above its caller, and not in a job. */
  get #sharesJobs() {
    if (!this.#sparesPromises) return false;
    const { open, realm, words } = this.snapshot;
    return !(open && realm.__mentions.stack) && !words.has("enterWith") && !words.has("withScope");
  }
  get #sparesPromises() {
    return !this.fn.prelude && !this.entersContext;
  }
  #hasAwaitedEntry = false;
  #awaitedCall?: Node;
  /** If it has to be made before anything else runs. */
  protected promiseAtEntry(): Reg | undefined {
    return undefined;
  }
  #lateFrame = { code: undefined as Code | undefined, keys: [STATE, HIDDEN + "result"] };
  #promiseSite?: number;
  /** All of a function's promises are of one class. */
  #makePromise() {
    const promise = this.helper("newPromise");
    const call = this.block.instrs.findLast(i => i.op === "call")!;
    call.site = this.#promiseSite ??= call.site;
    this.move(this.promise, promise);
  }
  #ifAwaited(yes: () => void, no?: () => void) {
    this.#hasAwaitedEntry ? this.if(this.isAwaited, () => void yes(), no && (() => void no())) : no?.();
  }
  lower(): RegBlock {
    const { snapshot, code, argc, fn, node: n } = this;
    this.self = this.emit("param", [], 0);
    this.receiver = this.emit("param", [], 1);
    const args = Array.from({ length: argc === SPREAD ? 1 : argc }, (_, i) => this.emit("param", [], i + 2));
    this.#hasAwaitedEntry =
      n.async &&
      !n.generator &&
      !!fn.parent &&
      isWorthSecondEntry(n) &&
      (isCoroutine(fn) ? this.#sharesJobs : this.#sparesPromises);
    if (this.#hasAwaitedEntry) this.emit("const", [], false, this.isAwaited);
    const promise = n.async && !n.generator ? this.promiseAtEntry() : undefined;
    if (code.sharesCaptures && [...fn.free].some(v => !this.global(v))) {
      this.self = this.get(this.receiver, this.slot(classKey(n.parent.parent.parent)));
      this.if(this.self, undefined, () => this.unsupported("a method of a run-time class on another object"));
    }
    if (code.prototype) this.emit("set", [this.receiver, this.slot(classKey(fn.classNode)), this.self], "define");
    const given = { regs: args, spread: argc === SPREAD };
    if (fn.parent && snapshot.units.has(n)) {
      this.end("ret", [this.runInEngine(n, given)]);
      return this.entry;
    }
    if (snapshot.mixed && code.root.fn === fn && snapshot.paths.has(code.root.native)) this.forwardIfRemote(given);
    const expected = code.root.fn === fn && code.root.receiver;
    if (!this.leaveIfIrregular(given) && expected) {
      const helper =
        expected === "%indexed" ? "notAnArray" : TYPEOF.includes(expected as string) ? "onWrapper" : "badReceiver";
      this.checkReceiver(expected, () =>
        helper === "badReceiver"
          ? this.refuseReceiver(code.root.native as Function)
          : this.end("ret", [
              this.#onOtherReceiver(helper, [this.receiver, this.const(code.root.native), this.const(expected)], given),
            ]),
      );
    }
    if (fn.isSloppy && fn.parent && !fn.prelude && implicitVar(fn, "this")?.refs.some(r => seesCoercion(r.node, fn)))
      this.coerceThis(given);
    if (fn.shared || needsHolds(fn, this.addressings))
      this.#holds = { slots: new Map(), staying: new Map(), carried: new Map(), onlyIfRead: [] };
    if (fn.self) this.initialize(fn.self, this.self);
    this.bindThis();
    if (this.#holds && fn.free.values().some(v => !this.isGlobal(v) && isHeld(v, this.addressings)))
      this.holdValue(this.self, true);
    for (const v of fn.shared ? this.captures(fn, fn.shared) : EMPTY) this.holdValue(this.holder(v), true);
    const body = () => this.scoped(fn.scope.parent!, () => this.scoped(fn.scope, run));
    const run = () => {
      if (!fn.parent) this.topLevel();
      else {
        this.enter(fn.scope);
        if (n.type === "PropertyDefinition") return this.return(this.expr(n.value));
        if (n.type === "StaticBlock") return this.statements(n.body, fn.scope);
        if (fn.classNode && !fn.classNode.superClass) this.classFields();
        this.parameters(given);
        for (const v of fn.scope.vars.values()) if (v.startsAs) this.initialize(v, this.read(v.startsAs));
        if (expected && n.params[0]?.name === "f")
          this.emit(
            "callable",
            [this.holder(n.params[0].v)],
            typeof expected === "function"
              ? refusalOf(code.root.native as Function, expected)
              : `${expected === "%typed" ? "Typed" : ""}Array.prototype.${fn.name} callback must be a function`,
          );
        if (n.generator && n.async) {
          this.promise = this.helper("newAsyncGenerator", ...this.generatorPrototype());
          this.suspend();
          const steps = () => (this.statements(n.body.body, fn.scope), this.return(this.const(undefined)));
          return this.try(true, steps, error => this.invoke(this.promise, HIDDEN + "fail", error));
        }
        if (n.generator) ((this.above = this.generatorPrototype()), this.afterYield(this.suspend()));
        if (n.expression) return this.return(this.expr(n.body));
        this.statements(n.body.body, fn.scope);
      }
      this.return(this.const(undefined));
    };
    if (n.async && !n.generator) {
      this.promise = promise ?? (this.#hasAwaitedEntry ? this.const(undefined) : this.helper("newPromise"));
      if (!fn.parent) this.helper("beginTopLevel");
      this.#ifAwaited(
        () => isCoroutine(fn) && this.move(this.isJob, this.helper("sharedJob")),
        () => (this.#hasAwaitedEntry && this.#makePromise(), isCoroutine(fn) && this.suspend()),
      );
      this.try(true, body, error => {
        this.#ifAwaited(() => this.#makePromise());
        this.helper(fn.parent ? "rejectPromise" : "rejectModule", this.promise, error);
        if (!fn.parent) this.helper("endTopLevel");
      });
    } else body();
    this.#ifAwaited(() => this.end("ret", [this.promise]));
    this.end("ret", [n.async && !isCoroutine(fn) ? this.promise : this.const(undefined)]);
    this.placer.fixed = fn.prelude ? 0 : placeAt(n.start, START);
    if (this.#holds?.carried.size) (this.#dropUnreadHolds(), this.#dropUnsetHolds());
    if (this.suspensions.length) this.splitCoroutine();
    if (this.#hasAwaitedEntry) {
      const instrs = this.entry.instrs.map(i => (i.dst === this.isAwaited ? { ...i, x: true } : i));
      awaitedEntries.set(this.entry, { ...this.entry, instrs, frameKeys: this.#lateFrame.code?.keys });
    }
    return this.entry;
  }
  /** Throws a TypeError, in whose message OFFENDER stands for `value`. That is no function. */
  refuse(message: string, value = this.const(undefined)) {
    this.emit("callable", [value], message);
    return (this.end("throw", [this.const(undefined)]), this.const(undefined));
  }
  /** An error of what `body` emits quotes `n`. */
  quoting<Result>(n: Node, body: () => Result) {
    const [first, result] = [nextSite, body()];
    if (!this.fn.prelude) for (let site = first; site < nextSite; site++) finerNodes.set(site, n);
    this.placer.refine(first, nextSite, n);
    return result;
  }
  refuseReceiver(native: Function) {
    const { prototype } = this.snapshot.realm.RegExp;
    if (this.snapshot.open && this.code.root.receiver === prototype.constructor && native.name.startsWith("get "))
      this.if(this.emit("seq", [this.receiver, this.const(prototype)]), () =>
        this.end("ret", [this.const(native.call(prototype))]),
      );
    const message = refusalOf(native, "nullish") ?? "Type error";
    if (this.code.root.receiver === "%object") return this.refuse(message, this.receiver);
    if (!message.includes(OFFENDER) && message === (refusalOf(native, "object") ?? message))
      return this.refuse(message);
    for (const kind of message.includes(OFFENDER) ? ["%object", "string", "symbol", "bigint"] : ["%object"])
      this.if(this.is(this.receiver, kind), () => this.refuse(refusalOf(native, "object") ?? "Type error"));
    this.refuse(message, this.receiver);
  }
  /** Returns whether that is all there is to check of the receiver. */
  leaveIfIrregular(given: Args) {
    return false;
  }
  checkReceiver(expected: string | Function, otherwise: () => void) {
    if (expected === "%coercible")
      return void this.emit("nonnull", [this.receiver], refusalOf(this.code.root.native as Function, "nullish"));
    const fits =
      typeof expected === "string"
        ? this.is(this.receiver, expected)
        : this.emit("instanceof", [this.receiver, this.const(expected)]);
    this.if(fits, undefined, otherwise);
    if (
      expected === "%typed" &&
      this.snapshot.detaches &&
      this.fn.node.parent.kind !== "get" &&
      !/^(set|subarray|sort|toSorted)$/.test(this.fn.name)
    )
      this.if(this.denseLength(this.receiver), undefined, () => void this.helper("checkAttached", this.receiver));
    // A copy of an object can have its prototype without its slots.
    if (!this.snapshot.open && /^(Map|Set)$/.test((expected as Function).name))
      this.if(this.emit("has", [this.receiver, this.slot(HIDDEN + "table")], "own"), undefined, otherwise);
  }
  /** By calling itself, so that `this` stays a parameter and the global object gets an instance of its own. */
  coerceThis(given: Args) {
    this.if(this.is(this.receiver, "%object"), undefined, () =>
      this.end("ret", [this.call(this.self, this.helper("sloppyThis", this.receiver), given, true)]),
    );
  }
  callee(): Reg {
    return this.self;
  }
  /** Tells the closures that may run too early. The mark is on the object, since a cell would take an allocation. */
  #markUnborn(isUnborn: boolean) {
    if (this.snapshot.open || !implicitVar(this.fn, "this")?.refs.some(r => mayPrecedeSuper(r.node))) return;
    this.emit("set", [this.receiver, this.slot(unbornKey(this.fn)), this.const(isUnborn)], "define");
  }
  bindThis() {
    if (this.fn.classNode?.superClass) this.superDone = this.const(false);
    this.#markUnborn(true);
    if (usesThis(this.fn)) this.initialize(implicitVar(this.fn, "this")!, this.receiver);
  }
  spreadInto(list: Reg, source: Reg) {
    this.helper("append", list, source);
  }
  /** The length of the storage of an array. */
  denseLength(list: Reg) {
    return this.emit("get", [list, this.const("length")], DENSE);
  }
  /** `$has`: whether a walk over an array that may have changed since its start visits this position. */
  hasItem(list: Reg, index: Reg): Reg {
    return this.if(
      this.emit("lt", [index, this.denseLength(list)]),
      () => this.emit("present", [list, index]),
      () => (this.snapshot.detaches && !this.snapshot.open ? this.is(list, "%typed") : this.const(false)),
    );
  }
  /** `$item`: the element that it finds there. */
  item(list: Reg, index: Reg): Reg {
    return this.emit("at", [list, index]);
  }
  /** Where `for...of` has got to the end of that storage. */
  endOfList(list: Reg, index: Reg, stop: () => void) {
    stop();
  }
  /** `source` itself if it is of a kind that is walked by index, and otherwise what the helper makes of it. */
  listOr(source: Reg, kind: string, helper: string): Reg {
    return this.if(
      this.is(source, kind),
      () => source,
      () => this.helper(helper, source),
    );
  }

  newBlock(): RegBlock {
    return { instrs: [], succs: [], handler: this.handling.handler, guarded: this.handling.guarded, walk: 0 };
  }
  emit(op: string, args: Reg[] = [], x?: unknown, dst = this.nextReg++): Reg {
    this.placer.note(nextSite, this.node, op, x);
    this.block.instrs.push({ op, dst, args, x, site: nextSite++, node: this.node });
    return dst;
  }
  end(op: string, args: Reg[], succs: RegBlock[] = []) {
    this.emit(op, args);
    this.block.succs = succs;
    this.block = this.newBlock();
  }
  jump(to: RegBlock) {
    this.end("jmp", [], [to]);
  }
  fallInto(to = this.newBlock()) {
    this.jump(to);
    this.block = to;
  }
  setHandling({ handler, guarded }: Handling) {
    this.handling = { handler, guarded };
    this.fallInto();
  }
  move(dst: Reg, value: Reg) {
    this.emit("mov", [value], null, dst);
    this.hold(dst);
    if (this.handling.handler) this.fallInto();
  }
  /** A key as it is, which may be that of an internal slot or a private name. */
  slot(key: string) {
    return this.emit("const", [], key);
  }
  const(value: unknown): Reg {
    if (typeof value === "string")
      return isReserved(value) && !this.fn.prelude
        ? this.emit("concat", [this.const(value[0]), this.const(value.slice(1))])
        : this.slot(value);
    return typeof value === "bigint" && !this.snapshot.mixed
      ? this.unsupported("BigInt")
      : this.emit("const", [], value);
  }
  /** `subjects` are the objects that it would not be unsupported for if they were the engine's. */
  unsupported(what: string, ...subjects: Reg[]) {
    return this.emit("unsupported", subjects, what);
  }
  helper(name: string, ...args: Reg[]) {
    return this.emit("call", [this.const(this.snapshot.prelude(name)), this.const(undefined), ...args], {});
  }
  is(value: Reg, kind: string) {
    return this.emit("is", [value], kind);
  }
  get(object: Reg, key: Reg, pair?: { store: number }) {
    this.emit("nonnull", [object]);
    return this.emit("get", [object, key], pair);
  }
  copy(to: Reg, from: Reg, except: Reg[] = []) {
    this.if(
      this.is(from, "%plain"),
      () => this.emit("copy", [to, from, ...except], "define"),
      () => this.helper("spreadSlowly", to, from, ...except),
    );
    for (const key of except) this.emit("delete", [to, key]);
  }
  invoke(object: Reg, key: string, ...regs: Reg[]) {
    return this.call(this.get(object, this.slot(key)), object, { regs, spread: false });
  }
  call(callee: Reg, receiver: Reg, { regs, spread }: Args, explicitThis = false) {
    this.emit("callable", [callee]);
    return this.emit("call", [callee, receiver, ...regs], { spread, explicitThis, awaited: this.shareJob() });
  }
  /** Right before a call. If that is awaited, returns in which instances it takes the callee's other entry. */
  protected shareJob() {
    const call = this.#awaitedCall;
    if (this.node !== call) return;
    const share = () => this.helper("shareJob", this.isJob);
    this.#awaitedCall = undefined;
    this.mayGoOn ? share() : this.#ifAwaited(share);
    this.#awaitedCall = call;
    return this.mayGoOn ? "all" : "awaited";
  }

  branch(test: Node | Reg, yes: RegBlock, no: RegBlock): void {
    if (test.type === "UnaryExpression" && test.operator === "!") return this.branch(test.argument, no, yes);
    if (test.operator === "!==" || test.operator === "!=")
      return this.branch({ ...test, operator: test.operator.replace("!", "=") }, no, yes);
    if (test.operator === "&&" || test.operator === "||") {
      const right = this.newBlock();
      test.operator === "&&" ? this.branch(test.left, right, no) : this.branch(test.left, yes, right);
      this.block = right;
      return this.branch(test.right, yes, no);
    }
    const value = typeof test === "number" ? test : this.expr(test);
    const edges = [this.newBlock(), this.newBlock()];
    this.end("br", [value], edges);
    [yes, no].forEach((target, i) => {
      this.block = edges[i];
      this.jump(target);
    });
  }
  if(test: Node | Reg, yes?: () => Reg | void, no?: () => Reg | void): Reg {
    const result = this.nextReg++;
    const arms = [this.newBlock(), this.newBlock()];
    const done = this.newBlock();
    this.branch(test, arms[0], arms[1]);
    [yes, no].forEach((body, i) => {
      this.block = arms[i];
      const value = body?.();
      if (value !== undefined) this.emit("mov", [value], null, result);
      this.jump(done);
    });
    this.block = done;
    return result;
  }
  try(guarded: boolean, body: () => void, onError: (error: Reg) => void, takesStops?: true) {
    const outer = this.handling;
    const handler = this.newBlock();
    const done = this.newBlock();
    this.setHandling({ handler, guarded: guarded || outer.guarded });
    body();
    this.handling = outer;
    this.jump(done);
    this.block = handler;
    onError(this.emit("catch", [], takesStops));
    this.fallInto(done);
  }
  /** Whether a timeout of node:vm runs this finalizer on its way out, or the catch clause before such a one. */
  runsWhenStopped(_clause: Node) {
    return false;
  }
  within(control: Partial<Control>, body: () => void) {
    this.controls.push({ ...control, ...this.handling });
    body();
    this.controls.pop();
  }
  /** Runs the cleanups of everything above `depth`, then `exit`. */
  leave(depth: number, exit: (value: Reg) => void, value?: Reg) {
    const { controls, handling } = this;
    const pending = { value };
    for (let i = controls.length - 1; i > depth; i--) {
      if (!controls[i].cleanup) continue;
      this.controls = controls.slice(0, i);
      this.setHandling(controls[i]);
      controls[i].cleanup!(pending);
    }
    exit(pending.value!);
    this.controls = controls;
    this.setHandling(handling);
  }
  /** One copy of a finalizer, behind which a number says where to go on. The types of all ways into it are mixed. */
  #withSharedFinalizer(finalizer: Node, body: () => void) {
    const [way, carried, start, ways] = [this.nextReg++, this.nextReg++, this.newBlock(), [] as RegBlock[]];
    this.move(way, this.const(0));
    this.move(carried, this.const(undefined));
    const cleanup = (pending: { value?: Reg }) => {
      if (pending.value !== undefined) (this.move(carried, pending.value), (pending.value = carried));
      this.move(way, this.const(ways.length));
      this.jump(start);
      ways.push(this.block);
    };
    this.controls.push({ cleanup, ...this.handling });
    this.try(true, body, value => {
      this.controls.pop();
      cleanup({ value });
      this.end("throw", [carried]);
    });
    cleanup({});
    const done = ways.pop()!;
    this.block = start;
    this.statement(finalizer);
    ways.forEach((block, n) => this.if(this.emit("seq", [way, this.const(n)]), () => this.jump(block)));
    this.fallInto(done);
  }
  return(result: Reg) {
    const exit = (value: Reg) => {
      if (this.superDone !== undefined || (this.code.allocates && this.fn.classNode.superClass)) {
        this.setHandling({ handler: null, guarded: false });
        const fail = () =>
          this.helper(
            "throwTypeError",
            this.const("Cannot return a non-object type in the constructor of a derived class."),
          );
        this.if(
          this.is(value, "undefined"),
          () => this.checkSuper(true),
          () => this.if(this.is(value, "%object"), undefined, fail),
        );
      }
      this.#ifAwaited(() => {
        this.ifPlain(value, plain => this.end("ret", [plain]));
        this.#makePromise();
        this.helper("resolvePromise", this.promise, value);
        this.end("ret", [this.promise]);
      });
      if (this.fn.node.async && this.fn.node.generator) this.invoke(this.promise, HIDDEN + "finish", value);
      else if (this.fn.node.async && !this.fn.parent) this.helper("endTopLevel");
      else if (this.fn.node.async) this.helper("resolvePromise", this.promise, value);
      else if (this.fn.node.generator) this.emit("store", [this.frame, value], HIDDEN + "result");
      else return this.end("ret", [value]);
      this.end("ret", [isCoroutine(this.fn) ? this.const(false) : this.promise]);
    };
    this.leave(-1, exit, result);
  }

  // Held variables. See DESIGN.md.

  #holds?: {
    /** The word of the stack for each such register. */
    slots: Map<Reg, number>;
    /** Those that outlast the suspensions in a scope, or all of them. */
    staying: Map<Reg, Scope | undefined>;
    /** Their uses behind suspensions. */
    carried: Map<Reg, [RegBlock, Reg][]>;
    /** Those that only outlast a suspension from which a read can be reached. */
    onlyIfRead: Reg[];
  };
  #addHeld(r: Reg, v: Var) {
    const { slots, staying, onlyIfRead } = this.#holds!;
    slots.set(r, slots.size);
    if (needsLaterRead(v)) onlyIfRead.push(r);
    if (isHeldWhileWaiting(v, this.addressings)) staying.set(r, v.kind === "this" ? undefined : v.scope);
  }
  protected holdValue(r: Reg, stays = false) {
    if (!this.#holds) return;
    this.emitHold(r, this.#holds.slots.getOrInsert(r, this.#holds.slots.size));
    if (stays) this.#holds.staying.set(r, undefined);
  }
  protected get addressings(): number[] {
    return this.fn.prelude ? EMPTY : this.snapshot.addressings;
  }
  protected emitHold(r: Reg, slot: number) {
    return this.emit("keep", [r], slot);
  }
  protected hold(r: Reg) {
    if (this.#holds?.slots.has(r)) return this.emitHold(r, this.#holds.slots.get(r)!);
  }
  #holdAgain() {
    const { staying, carried } = this.#holds!;
    for (const [r, scope] of staying)
      if ((!scope || this.scopes.includes(scope)) && (carried.has(r) || carried.size < MAX_CARRIED))
        carried.getOrInsert(r, []).push([this.block, this.hold(r)!]);
  }
  #dropUnreadHolds() {
    const { carried, onlyIfRead } = this.#holds!;
    const uses = onlyIfRead.flatMap(r => carried.get(r) ?? []);
    const holds = uses.flatMap(([b, use]) => b.instrs.filter(i => i.dst === use).map(i => ({ b, i, args: i.args })));
    for (const { i } of holds) i.args = [];
    const live = liveRegisters(this.entry);
    for (const { b, i, args } of holds)
      if (live.get(b)?.has(args[0])) i.args = args;
      else b.instrs.splice(b.instrs.indexOf(i), 1);
  }
  /** A suspension can be reached before a variable is set, as when an error leads to a disposal. */
  #dropUnsetHolds() {
    const unset = liveRegisters(this.entry).get(this.entry)!;
    for (const [r, uses] of this.#holds!.carried) {
      if (!unset.has(r)) continue;
      const { instrs } = this.entry;
      if (this.isValue(r)) instrs.splice(-1, 0, { ...instrs.at(-1)!, op: "const", dst: r, args: [], x: undefined });
      else for (const [b, use] of uses) b.instrs = b.instrs.filter(i => i.dst !== use);
    }
  }

  // Variables

  reg(v: Var): Reg {
    if (!this.regs.has(v)) {
      if (this.#holds && isHeld(v, this.addressings)) this.#addHeld(this.nextReg, v);
      this.regs.set(v, this.nextReg++);
    }
    if (needsCell(v) || v.name === "%record") this.cells.add(this.regs.get(v)!);
    return this.regs.get(v)!;
  }
  global(v: Var): Global | undefined {
    if (this.isGlobal(v)) return this.snapshot.global(v, this.code.root.env);
  }
  isGlobal(v: Var) {
    const { root } = this.code;
    let owner: Fn | null = v.fn;
    while (owner && owner !== root.fn) owner = owner.parent;
    return !owner || (v.captured && v.scope === this.snapshot.main.scope);
  }
  /** The variable's value, or its cell if it has one. */
  /** An arrow function that calls `super` evaluates the fields of its constructor, and the classes and literals among them. */
  owns(v: Var) {
    return (
      v.fn === this.fn ||
      (!!v.fn.classNode && /^(Class|Object)Expression$/.test(v.scope.node.type) && !this.fn.free.has(v))
    );
  }
  holder(v: Var): Reg {
    return this.owns(v) ? this.emit("mov", [this.reg(v)]) : this.emit("load", [this.self], captureKey(v));
  }
  newCell(v: Var, key: string, value: Reg) {
    this.move(this.reg(v), this.emit("cell", [value], { v, keys: [key] }));
  }
  keepsFunction(v: Var) {
    return !v.reassigned;
  }
  scoped(scope: Scope | undefined, body: () => void) {
    if (!scope) return body();
    this.scopes.push(scope);
    body();
    this.scopes.pop();
  }
  enter(scope: Scope) {
    for (const v of scope.vars.values()) {
      this.initialized.delete(v);
      if (!v.early || v.record || this.isGlobal(v)) continue;
      if (!needsCell(v)) this.move(this.reg(v), this.const(undefined));
      else if (v.kind === "var") this.newCell(v, VALUE, this.const(undefined));
      else this.newCell(v, READY, this.const(false));
    }
  }
  initialize(v: Var, value: Reg) {
    this.initialized.add(v);
    const global = this.global(v);
    if (global) this.emit("gset", [value], global);
    else if (!needsCell(v)) this.move(this.reg(v), value);
    else if (!v.early) this.newCell(v, VALUE, value);
    else {
      this.emit("store", [this.holder(v), value], VALUE);
      if (v.kind !== "var") this.emit("store", [this.holder(v), this.const(true)], READY);
    }
  }
  checkReady(id: Node) {
    const v: Var = id.v;
    const fail = () =>
      this.helper(
        "throwReferenceError",
        this.const(
          v.kind === "this"
            ? NEEDS_SUPER
            : v.isUndeclared
              ? `${v.name} is not defined`
              : `Cannot access '${originalNames.get(v.name) ?? v.name}' before initialization.`,
        ),
      );
    if (v.isUndeclared && followsAssignment(id, this.fn)) return;
    const global = this.snapshot.deadZones.get(v) ?? this.global(v);
    if (global) global.initialized || this.if(this.emit("gready", [], global), undefined, fail);
    else if (v.kind === "param" && v.fn === this.fn && !this.initialized.has(v)) fail();
    else if (!v.early || v.kind === "var") return;
    else if (needsCell(v)) this.if(this.emit("load", [this.holder(v)], READY), undefined, fail);
    else if (v.kind !== "function" && id.start < v.ready && !this.initialized.has(v)) fail();
  }
  checkSuper(done: boolean) {
    if (this.superDone === undefined) return;
    const message = done ? NEEDS_SUPER : "'super()' can't be called more than once in a constructor.";
    const fail = () => this.helper("throwReferenceError", this.const(message));
    done ? this.if(this.superDone, undefined, fail) : this.if(this.superDone, fail);
  }
  read(id: Node): Reg {
    const v: Var | undefined = id.v;
    if (!v) {
      if (this.snapshot.missingGlobals.has(id.name)) return this.unsupported(`the global ${id.name}`);
      if (id.name in this.snapshot.realm) return this.const(this.snapshot.realm[id.name]);
      return this.helper("throwReferenceError", this.const(`${id.name} is not defined`));
    }
    if (v.kind === "this") this.checkSuper(true);
    if (this.lists.has(v)) return this.emit("array", this.lists.get(v));
    const global = this.global(v);
    // Code in the engine does not say what it reads a variable for.
    if (v.isUndeclared && !global!.initialized && (!id.parent || id.parent.operator === "typeof"))
      return this.if(
        this.emit("gready", [], global),
        () => this.emit("gget", [], global),
        () => this.const(undefined),
      );
    this.checkReady(id);
    if (global) return global.constant ? this.const(global.value) : this.emit("gget", [], global);
    return needsCell(v) ? this.emit("load", [this.holder(v)], VALUE) : this.holder(v);
  }
  write(id: Node, value: Reg): unknown {
    const v: Var | undefined = id.v;
    if (!v && !(id.name in this.snapshot.realm) && !this.fn.isSloppy) return this.read(id);
    if (!v) return this.unsupported(`assignment to the global ${id.name}`);
    if (!v.isUndeclared) this.checkReady(id);
    if (v.kind === "const" || v.kind === "self")
      return this.helper("throwTypeError", this.const("Attempted to assign to readonly property."));
    const global = this.global(v);
    if (global) this.emit("gset", [value], global);
    else if (needsCell(v)) this.emit("store", [this.holder(v), value], VALUE);
    else {
      this.move(this.reg(v), value);
    }
  }
  /** Runs `use` if a parameter of a sloppy function is still an element of its `arguments`. */
  #ifMapped({ list, count, index, loose }: Node, use: (list: Reg, index: Reg) => Reg, otherwise?: () => Reg) {
    const [object, key] = [this.read(list), this.const(index)];
    const has = () => this.emit("has", [object, key]);
    const isPresent = () => (loose ? this.logical("&&", this.emit("not", [this.read(loose)]), has) : has());
    return this.if(
      this.logical("&&", this.emit("lt", [key, this.read(count)]), isPresent),
      () => use(object, key),
      otherwise,
    );
  }
  /** Around `delete arguments[key]`, which may fail. */
  unmapping({ unmaps = [] }: Node, [list, key]: Reg[], remove: () => Reg) {
    const forKey = (act: (names: Node) => unknown) =>
      unmaps.forEach((names: Node, index: number) => {
        for (const spelling of this.global(names.loose.v) ? [] : [index, `${index}`])
          this.if(this.emit("seq", [key, this.const(spelling)]), () => void act(names));
      });
    forKey(({ parameter }) => this.write(parameter, this.readName(parameter)));
    const result = remove();
    forKey(({ loose }) =>
      this.if(this.emit("has", [list, key]), undefined, () => void this.write(loose, this.const(true))),
    );
    return result;
  }
  readName(id: Node): Reg {
    if (!id.mapping?.isRead || this.global(id.v) || this.lists.has(id.mapping.list.v)) return this.read(id);
    return this.#ifMapped(
      id.mapping,
      (list, index) => this.get(list, index),
      () => this.read(id),
    );
  }
  /** The heritage and the keys of a class are strict code in any function. */
  classDepth = 0;
  get isSloppy() {
    return this.fn.isSloppy && !this.classDepth;
  }
  writeName(id: Node, value: Reg) {
    const isFixed = id.v ? id.v.kind === "self" : /^(undefined|NaN|Infinity)$/.test(id.name);
    if (!isFixed || !this.isSloppy) this.write(id, value);
    if (!id.mapping || this.global(id.v)) return;
    const regs = this.lists.get(id.mapping.list.v);
    if (!regs) this.#ifMapped(id.mapping, (list, index) => this.emit("set", [list, index, value]));
    else if (id.mapping.index < regs.length) this.move(regs[id.mapping.index], value);
  }
  /** That of a member of a literal. */
  protected constantKey(p: Node) {
    const name = p.key && !p.computed ? String(p.key.name ?? p.key.value) : undefined;
    return isReserved(name) && !this.fn.prelude ? undefined : name;
  }
  key(n: Node): Reg {
    const key = n.key ?? n.property;
    return n.computed
      ? this.expr(key)
      : key.slot
        ? this.privateKey(key.private)
        : this.const(key.name ?? String(key.value));
  }

  member(n: Node, object: Reg): Reg {
    const name: PrivateName | undefined = n.property.private;
    if (!name) return this.get(object, this.key(n));
    if (name.field) return this.privateField(n, object);
    this.branded(n, object);
    if (name.functions.method) return this.privateFunction(n, "method");
    return this.callPrivate(n, "get", object, this.args([]));
  }

  // Private names. A field is a hidden property. A method is a constant or a variable of its class, for objects that have its brand.

  /** Of a class around this code, if the build has made it. */
  evaluationOf(n: Node) {
    const { root } = this.code;
    const isInside = root.fn?.classNode === n || (root.fn?.node.start > n.body.start && root.fn.node.end < n.end);
    return isInside ? this.snapshot.evaluationOf(n, root) : undefined;
  }
  /** Whether this code has to tell the evaluations of a class apart. */
  isRepeated(n: Node) {
    return n.isRepeated && !this.evaluationOf(n);
  }
  privateKey({ classNode, slot, own }: PrivateName): Reg {
    if (classNode.superClass && this.isRepeated(classNode)) return this.read(own);
    return this.slot(slot + (this.evaluationOf(classNode)?.suffix ?? ""));
  }
  hasOwnPrivate(object: Reg, key: Reg) {
    return this.emit("has", [object, key], "own");
  }
  hasPrivate(object: Reg, name: PrivateName): Reg {
    const has = this.hasOwnPrivate(object, this.privateKey(name));
    if (name.classNode.superClass || !this.isRepeated(name.classNode)) return has;
    return this.logical("&&", has, () => this.isOfEvaluation(object, name));
  }
  isOfEvaluation(object: Reg, { classNode, isStatic, own }: PrivateName) {
    return this.emit("seq", [this.get(object, this.slot(brandOf(classNode, isStatic))), this.read(own)]);
  }
  /** In its constructor, an object has every private name of the class but the fields that are still to come. */
  isSurelyBranded(member: Node) {
    const { classNode, isStatic, field }: PrivateName = member.property.private;
    if (member.object.type !== "ThisExpression" || this.fn.classNode !== classNode || isStatic) return false;
    return !field || field.end <= member.start || !isInField(member, this.fn);
  }
  throwUnbranded(member: Node) {
    const { field }: PrivateName = member.property.private;
    const text = field ? "Cannot access invalid private field" : "Cannot access private method or acessor";
    const builtin = this.fn.prelude && this.fn.node.parent.parent?.parent?.id?.name;
    return this.refuse(builtin ? `Called ${builtin} function on a non-${builtin} object` : text + QUOTES_ACCESS);
  }
  branded(member: Node, object: Reg): Reg {
    if (this.isSurelyBranded(member)) return object;
    const fail = () => this.throwUnbranded(member);
    this.if(
      this.is(object, "%object"),
      () => this.if(this.hasPrivate(object, member.property.private), undefined, fail),
      () => (this.emit("nonnull", [object]), fail()),
    );
    return object;
  }
  privateField(member: Node, object: Reg): Reg {
    return this.get(this.branded(member, object), this.key(member));
  }
  privateFunction({ property }: Node, kind: "method" | "get" | "set"): Reg {
    const made = this.evaluationOf(property.private.classNode);
    if (!made) return this.read(property.private.functions[kind]);
    return this.const(made.members.get(property.slot)![kind === "method" ? "value" : kind]);
  }
  callPrivate(member: Node, kind: "method" | "get" | "set", object: Reg, args: Args): Reg {
    const id = member.property.private.functions[kind];
    if (id) return this.callDeclared(this.privateFunction(member, kind), id.v, object, args);
    return this.helper("throwTypeError", this.const(`Trying to access an undefined private ${kind}ter`));
  }
  /** `v` always has the function that it was declared with. */
  callDeclared(f: Reg, _v: Var, receiver: Reg, args: Args): Reg {
    return this.emit("call", [f, receiver, ...args.regs], { spread: args.spread, isMethod: true });
  }
  addBrand(n: Node, object: Reg, isStatic: boolean) {
    const names: PrivateName[] = privateMembers(n, isStatic).map(m => m.key.private);
    const needed = names.find(name => name.slot === brandOf(n, isStatic));
    if (names.length && !n.superClass && this.isRepeated(n))
      this.emit("set", [object, this.slot(brandOf(n, isStatic)), this.read(names[0].own)], "define");
    else if (needed) this.emit("set", [object, this.privateKey(needed), this.const(true)], "define");
  }
  #privatePlace(n: Node, object: Reg) {
    let isChecked = false;
    return {
      read: () => ((isChecked = true), this.member(n, object)),
      write: (value: Reg) => {
        if (!isChecked) this.branded(n, object);
        if (!n.property.private.field) return this.callPrivate(n, "set", object, { regs: [value], spread: false });
        this.emit("nonnull", [object]);
        this.emit("set", [object, this.key(n), value]);
      },
    };
  }

  protected noteStore(_target: Node, _object: Reg) {}
  /** Whether it is no object, so that it may be converted twice. */
  isPlainKey(_key: Reg) {
    return !!this.fn.prelude;
  }
  place(n: Node): { read(): Reg; write(value: Reg): unknown } {
    if (n.type === "Identifier") return { read: () => this.readName(n), write: value => this.writeName(n, value) };
    const object = this.expr(n.object);
    if (n.property.private) return this.#privatePlace(n, object);
    this.noteStore(n, object);
    let key = this.key(n);
    const suspends = (e: Node) => /^(Await|Yield)/.test(e.type);
    if (n.computed && n.parent?.left === n && /.=$/.test(n.parent.operator) && contains(n.parent.right, suspends))
      key = (this.emit("nonnull", [object]), this.helper("toKey", key, this.const("string")));
    else if (n.computed && this.snapshot.open && !this.snapshot.parts && !this.isPlainKey(key) && isUpdated(n)) {
      const given = key;
      const convert = () => (this.emit("nonnull", [object]), this.helper("toKey", given, this.const("string")));
      key = this.if(this.is(given, "%object"), convert, () => given);
    }
    const pair = { store: -1 };
    const suspensions = this.suspensions.length;
    return {
      read: () => this.get(object, key, pair),
      write: value => {
        this.emit("nonnull", [object]);
        if (this.fn.isSloppy && !this.isSloppy) return void this.helper("storeStrictly", object, key, value);
        // Across a suspension, the converted key would not be saved.
        if (this.suspensions.length === suspensions) pair.store = nextSite;
        this.emit("set", [object, key, value]);
      },
    };
  }
  #orDefault(p: Node, value: Reg): Reg {
    if (p.type !== "AssignmentPattern") return value;
    return this.if(
      this.is(value, "undefined"),
      () => this.expr(p.right),
      () => value,
    );
  }
  /** A member that a pattern assigns is evaluated before its value. */
  bindPart(p: Node, take: () => Reg, declaring: boolean) {
    if ((p.left ?? p).type !== "MemberExpression" || this.fn.prelude) return this.bind(p, take(), declaring);
    this.place(p.left ?? p).write(this.#orDefault(p, take()));
  }
  /** What a default adds to an array comes too late once the pattern has passed its end. */
  bindElements(p: Node, list: Reg, declaring: boolean, take: (element: Node, n: number) => Reg) {
    const { elements } = p;
    let ended: Reg | undefined;
    const unlessEnded = (otherwise: () => Reg, body: () => Reg) =>
      ended === undefined ? body() : this.if(ended, otherwise, body);
    elements.forEach((e: Node, n: number) => {
      const isRest = e?.type === "RestElement";
      const isPast = () => this.emit("ge", [this.const(n), this.get(list, this.const("length"))]);
      const next = () => {
        const value = unlessEnded(
          () => (isRest ? this.emit("array") : this.const(undefined)),
          () => take(e, n),
        );
        const no = () => this.const(false);
        const hasEnded = () =>
          unlessEnded(
            () => this.const(true),
            () => this.if(this.is(list, "%indexed"), isPast, no),
          );
        // A default asks for `undefined` itself, and asking twice is slower than looking at the length.
        if (n + 1 < elements.length && this.mayLengthen(p, n))
          ended = e && !e.right && this.snapshot.open ? this.if(this.is(value, "undefined"), hasEnded, no) : hasEnded();
        return value;
      };
      e ? this.bindPart(isRest ? e.argument : e, next, declaring) : next();
    });
  }
  /** Whether the source of an array pattern may grow between this element and the next. */
  protected mayLengthen({ elements, parent }: Node, n: number): boolean {
    const holder = (elements[n]?.left ?? elements[n])?.object?.v;
    const changesSource = (x: Node) =>
      x.object?.v === parent.right.v && (x.parent.callee === x || /^(Update|Assignment)/.test(x.parent.type));
    const calls = (e?: Node, key = (e?.left ?? e?.argument ?? e)?.property) => !!key && contains(key, changesSource);
    const runsCode = (x: Node) => /^(Call|New|Tagged|Sequence|AssignmentEx|Update|Yield|Await)/.test(x.type);
    // Otherwise all that is stored past the end is `undefined`, which is also what would be read there.
    const hasDefaultOrRest = elements.some((e?: Node) => e?.right || e?.argument);
    return (
      (!!elements[n]?.right && contains(elements[n].right, runsCode)) ||
      (!!holder && holder === parent?.right?.v && hasDefaultOrRest) ||
      (!!parent?.right?.v && (calls(elements[n]) || calls(elements[n + 1])))
    );
  }
  bind(p: Node, value: Reg, declaring: boolean): unknown {
    if (p.type === "Identifier" && p.parent?.type !== "VariableDeclarator") this.placer.bound(p);
    switch (p.type) {
      case "AssignmentPattern":
        return this.bind(p.left, this.#orDefault(p, value), declaring);
      case "ArrayPattern": {
        const list = this.quoting(p, () => this.listOr(value, "%array", "take"));
        this.placer.holdAt(this.node, p.start);
        const either = (ofArray: (() => Reg) | undefined, method: string) =>
          this.if(this.is(list, "%array"), ofArray, () => this.invoke(list, HIDDEN + method));
        const bindAll = () =>
          this.bindElements(p, list, declaring, (e, i) =>
            !e
              ? either(undefined, "pass")
              : e.type === "RestElement"
                ? either(
                    () =>
                      this.helper(
                        this.snapshot.open && contains(p, e => /^(Call|New|Assignment)Expression/.test(e.type))
                          ? "lateTail"
                          : "tail",
                        list,
                        this.const(i),
                      ),
                    "rest",
                  )
                : either(() => this.get(list, this.const(i)), "next"),
          );
        if (this.fn.prelude || p.elements.every((e: Node) => !e || (declaring && e.type === "Identifier"))) bindAll();
        else
          this.within({ labels: [], cleanup: () => either(undefined, "close") }, () =>
            this.try(false, bindAll, error => (either(undefined, "abandon"), this.end("throw", [error]))),
          );
        return either(undefined, "close");
      }
      case "ObjectPattern": {
        this.quoting(p, () => this.emit("nonnull", [value]));
        const keys: Reg[] = [];
        for (const q of p.properties) {
          if (q.type === "RestElement") {
            this.placer.holdAt(this.node, p.start);
            const rest = this.emit("object", [], { keys: [] });
            this.bindPart(q.argument, () => (this.copy(rest, value, keys), rest), declaring);
          } else {
            // The rest needs it again, and a member as the target is evaluated in between.
            const isKept =
              q.computed &&
              q.key.type !== "Literal" &&
              (p.properties.at(-1).type === "RestElement" || !!(q.value.left ?? q.value).object);
            const key = this.key(q);
            const convert = () => this.helper("toKey", key, this.const("string"));
            keys.push(isKept ? this.if(this.is(key, "%object"), convert, () => key) : key);
            this.bindPart(q.value, () => this.quoting(p, () => this.get(value, keys.at(-1)!)), declaring);
          }
        }
        return;
      }
    }
    return declaring && !p.mapping && !p.written ? this.initialize(p.v, value) : this.place(p).write(value);
  }

  // Functions

  /** In one list with spread arguments, the method would be no constant, and the helper could not tell which it is. */
  #onOtherReceiver(helper: string, first: Reg[], given: Args) {
    if (helper !== "notAnArray" || !given.spread || this.snapshot.open) return this.helperWith(helper, first, given);
    const [[receiver, method], [list]] = [first, given.regs];
    if (!isVariadic(this.fn))
      return this.helper(
        helper,
        ...first,
        ...this.fn.node.params.map((_: Node, n: number) => this.get(list, this.const(n))),
      );
    return this.if(
      this.helper("takesSpread", receiver, method),
      () => this.helper("spreadOnOther", receiver, method, list),
      () => this.helperWith(helper, first, given),
    );
  }
  helperWith(name: string, first: Reg[], { regs, spread }: Args) {
    const all = spread ? [this.helper("append", this.emit("array", first), regs[0])] : [...first, ...regs];
    return this.emit("call", [this.const(this.snapshot.prelude(name)), this.const(undefined), ...all], { spread });
  }
  /** Whether it is `await import()` of a built-in module, only for members that the module itself has too. */
  importsMembers({ source, options, parent: awaited }: Node) {
    if (options || awaited.type !== "AwaitExpression" || !isMostlyStatic(source.value)) return false;
    const isNamed = (n: Node, key?: Node) =>
      !n.computed && Object.hasOwn(require(source.value), key?.name) && key!.name !== "default";
    const isRead = (n: Node) =>
      n.parent.object === n &&
      isNamed(n.parent, n.parent.property) &&
      !/^(Assign|Update|Unary)/.test(n.parent.parent.type);
    const { id } = awaited.parent;
    if (id?.type === "ObjectPattern") return id.properties.every((p: Node) => isNamed(p, p.key));
    return id?.v ? id.v.refs.every(({ node }: { node: Node }) => node === id || isRead(node)) : isRead(awaited);
  }
  /** A built-in that needs to look into an object of the engine leaves the whole call to the engine. */
  forwardIfRemote(args: Args) {
    const { native, inspects = [] } = this.code.root as Closure & { native: Function };
    const operands = inspects.map(n =>
      args.spread ? this.get(args.regs[0], this.const(n)) : (args.regs[n] ?? this.const(undefined)),
    );
    const isMethod = usesThis(this.fn) && !native.prototype && !/^(call|apply|bind)$/.test(this.fn.name);
    const first = () =>
      native.prototype
        ? [this.const("new"), this.const(native)]
        : [this.const("call"), this.const(native), isMethod ? this.receiver : this.const(undefined)];
    for (const operand of isMethod ? [this.receiver, ...operands] : operands)
      this.if(
        this.is(
          operand,
          /^(define|assign|freeze|set)/.test(native.name) || native === this.snapshot.realm.Object.prototype.toString
            ? "%host"
            : "%remote",
        ),
        () =>
          this.end("ret", [
            WALKERS.test(native.name) && native === this.snapshot.realm.Array.prototype[native.name]
              ? this.helperWith(
                  "walkOrCall",
                  [this.const(this.snapshot.prelude("Walk")[native.name]), this.const(native), operand],
                  args,
                )
              : this.helperWith("engine", first(), args),
          ]),
      );
  }
  runInEngine(n: Node, args: Args = { regs: [], spread: false }): Reg {
    const unit = this.snapshot.units.get(n)!;
    const captures = this.captures({ ...this.fn, free: new Set(unit.variables) });
    if (!unit.variables.every(v => this.isGlobal(v) || this.fn.free.has(v)))
      return this.unsupported("this variable in code that runs in the engine");
    const { block, self } = this;
    const resume = (this.block = { instrs: [], succs: [], handler: null, guarded: false });
    const { handling, scopes } = this;
    Object.assign(this, { handling: { handler: null, guarded: false }, scopes: [], self: this.emit("param", [], 0) });
    const [index, writes, value] = [2, 3, 4].map(position => this.emit("param", [], position));
    unit.variables.forEach((v, position) =>
      this.if(this.emit("seq", [index, this.const(position)]), () => {
        if (unit.written.has(v)) this.if(writes, () => void this.write({ v }, value));
        this.end("ret", [this.read({ v })]);
      }),
    );
    this.end("ret", [this.const(undefined)]);
    Object.assign(this, { block, self, handling, scopes });
    const variables = this.emit(
      "closure",
      captures.map(v => this.holder(v)),
      { code: { ...this.code, resume, keys: captures.map(captureKey) }, keys: captures.map(captureKey) },
    );
    const [callee, receiver] = [
      n.fn?.self?.refs.length ? self : this.const(undefined),
      n.fn && usesThis(n.fn) ? this.receiver : this.const(undefined),
    ];
    const isUnique = this.code.root.fn === this.fn || (!captures.length && callee !== self);
    return this.helperWith(
      "runInEngine",
      [this.const(unit.id), variables, this.const(isUnique ? nextSite : 0), callee, receiver],
      args,
    );
  }
  topLevel() {
    for (const v of this.fn.scope.vars.values()) {
      if (v.captured || !v.refs.some(r => r.node.start >= this.snapshot.rest[0]?.start)) continue;
      this.move(this.reg(v), this.const(this.snapshot.global(v, this.snapshot.env).value));
    }
    if (!this.snapshot.parts) this.helper(this.snapshot.awaitsPreloads ? "awaitPreloads" : "warnOfPreloads");
    for (const f of this.snapshot.postponed.keys()) this.call(this.const(f), this.const(undefined), this.args([]));
    const ends = Array.from(this.snapshot.deadZones, ([v, flag]) => ({ type: "Declared", start: v.ready - 1, flag }));
    const statements = [...this.snapshot.rest, ...ends];
    if (ends.length) statements.sort((a, b) => a.start - b.start);
    this.statements(statements, { ...this.fn.scope, functions: [] });
  }
  /** `named` has the first elements of a spread list, which would inherit those that it lacks. */
  parameters({ regs, spread }: Args, named?: Reg[]) {
    const list = (target: Node, from: number) => {
      const v: Var | undefined = target.v;
      const onlyRead = ({ node }: Var["refs"][0]) => {
        const p = node.parent;
        if (p.type === "SpreadElement" || node.isMapping || p.isCallee) return true;
        // A method of that name may change the array, which a later use would see.
        if (p.type === "CallExpression")
          return (
            p.callee.property?.name === "apply" &&
            p.arguments[1] === node &&
            (v!.refs.length < 2 || !target.type || !this.snapshot.definesApply)
          );
        return isOnlyPeekedAt(node);
      };
      // The caller has made the array for this call.
      if (
        spread &&
        !from &&
        this.snapshot.open &&
        (target.type ? !all?.refs.length : this.fn.node.params.every((p: Node) => p.v))
      )
        this.bind(target, regs[0], true);
      else if (spread) this.bind(target, this.helper("tail", regs[0], this.const(from)), true);
      else if (v && !v.captured && !v.reassigned && (this.fn.prelude || v.refs.every(onlyRead))) {
        this.lists.set(v, regs.slice(from));
        for (const r of regs.slice(from)) this.holdValue(r, true);
      } else this.bind(target, this.emit("array", regs.slice(from)), true);
    };
    const all = implicitVar(this.fn, "arguments");
    const isChanged = (n: Node) =>
      (/^(delete|\+\+|--|([-+*/%&|^]|\*\*|<<|>>>?|&&|\|\||\?\?)?=)$/.test(n.parent.operator) ||
        /Pattern$|^(RestElement|For(In|Of))/.test(n.parent.type) ||
        (n.parent.value === n && n.parent.parent.type === "ObjectPattern")) &&
      n.parent.right !== n;
    const changes: Node[] = all?.refs.map(r => r.node.parent).filter(p => p?.object?.v === all && isChanged(p)) ?? [];
    const lengths = changes.filter(p => p.property.name === "length");
    // Code that keeps the length itself means an array, which is all that a closed program has for that.
    // But an array would grow twice if a store behind its end comes first.
    const resizes =
      !this.snapshot.open &&
      lengths.length > 0 &&
      !lengths.some(p => p.parent.operator[0] === "+" && changes.some(store => store.computed && store.end <= p.start));
    // These uses cannot tell `arguments` from an array.
    const isOnlyListed = ({ callee, arguments: given }: Node) =>
      callee.property?.name === "apply"
        ? given[0].v !== all && (callee.object.name !== "Reflect" || given[1]?.v !== all)
        : callee.property?.name === "call"
          ? given[0].v === all &&
            // A callback gets the list after the index.
            !(given[1]?.params?.length > (/reduce/i.test(callee.object.property?.name) ? 3 : 2)) &&
            /sp?lice|shift|pop|push|join|map|each|reduce|filter|index|some|every/i.test(
              (callee.object.property ?? callee.object).name,
            )
          : callee.property?.name === "from" && !!callee.object.name && !callee.object.v;
    const asList = (n: Node, p: Node = n.parent): boolean =>
      (p.init?.v === all && p.id.v?.refs.every((r: Var["refs"][0]) => asList(r.node))) ||
      /^(SpreadElement|ForOfStatement)$/.test(p.type) ||
      (p.callee
        ? isOnlyListed(p)
        : p.object === n && (p.computed || p.property?.name === "length") && (resizes || !isChanged(p)));
    for (const v of this.fn.scope.parent!.vars.values())
      if (v.name.startsWith("%loose")) this.initialize(v, this.const(false));
    const count = implicitVar(this.fn, "%count");
    if (count) this.initialize(count, spread ? this.get(regs[0], this.const("length")) : this.const(regs.length));
    const readsName = ({ parent: p }: Node) =>
      p.computed && typeof p.property?.value === "string" && !/^(\d+|length)$/.test(p.property.value);
    if (all?.refs.some(r => !r.node.isMapping && !r.node.parent.isCallee && (!asList(r.node) || readsName(r.node))))
      this.initialize(all, this.addCallee(this.argumentsObject({ regs, spread })));
    else if (all?.refs.length) (list({ v: all }, 0), this.listArguments(all));
    this.fn.node.params.forEach((p: Node, i: number) => {
      if (p.type === "RestElement") list(p.argument, i);
      else if (named) this.bind(p, named[i], true);
      else this.bind(p, spread ? this.argumentIn(regs[0], i) : (regs[i] ?? this.const(undefined)), true);
    });
  }
  protected argumentIn(list: Reg, index: number) {
    return this.get(list, this.const(index));
  }
  argumentsObject({ regs, spread }: Args) {
    const object = this.emit("array", spread ? [] : regs, this.snapshot.prelude("ARGUMENTS"));
    if (spread) this.helper("append", object, regs[0]);
    return object;
  }
  addCallee(object: Reg) {
    if (this.fn.isSloppy && this.snapshot.open && this.fn.node.params.every((p: Node) => p.v))
      if (this.snapshot.words?.has("callee") ?? true) this.helper("addCallee", object, this.callee());
    return object;
  }
  /** An array that stands for `arguments` begins here. */
  protected listArguments(_all: Var) {}
  /** Whether it has the same value now as when the class was made. */
  #isFixedKey(n: Node) {
    if (n.type === "MemberExpression")
      return (
        n.object.name === "Symbol" &&
        !n.object.v &&
        !n.computed &&
        /^(toStringTag|iterator|asyncIterator)$/.test(n.property.name)
      );
    const found = n.type === "Identifier" && n.v?.ready < n.start && this.global(n.v);
    return n.type === "Literal" || (found && found.constant && Object(found.value) !== found.value);
  }

  classFields() {
    this.addBrand(this.fn.classNode, this.receiver, false);
    for (const m of this.fn.classNode.body.body) {
      if (m.type !== "PropertyDefinition" || m.static) continue;
      const key = m.computed && !this.#isFixedKey(m.key) ? this.unsupported("computed class fields") : this.key(m);
      const value = m.value ? this.expr(m.value) : this.const(undefined);
      this.emit("set", [this.receiver, key, value], m.value ? "define" : "declare");
    }
  }
  /** What a closure of `fn` has for fields, or only for those variables. */
  captures(fn: Fn, vars: Iterable<Var> = fn.free): Var[] {
    return [...new Set([...vars].flatMap(v => (this.isGlobal(v) ? [] : (v.record ?? v))))];
  }
  closure(n: Node): Reg {
    const captures = this.captures(n.fn);
    const code = { fn: n.fn, root: this.code.root };
    return this.emit(
      "closure",
      captures.map(v => this.holder(v)),
      { code, keys: captures.map(captureKey) },
    );
  }
  class(n: Node): Reg {
    const { snapshot } = this;
    const { root } = this.code;
    const members: Node[] = n.body.body;
    if (
      !snapshot.mixed ||
      n.superClass ||
      n.nameScope?.vars.size ||
      members.some(m => m.static || m.computed || !m.key || m.key.slot)
    )
      return this.unsupported("a class created at run time");
    const methods = members.filter(m => m.type === "MethodDefinition" && m.kind !== "constructor");
    if (!(n.prototypes ??= new Map()).has(root)) {
      const prototype = Object.create(snapshot.realm.Object.prototype, {
        constructor: { get: snapshot.prelude("slotGetter")(snapshot.inRealm(classKey(n))) },
      });
      for (const {
        kind,
        value: { fn, params },
      } of methods) {
        const f = snapshot.prelude("placeholder")(
          fn.name,
          params.slice(0, params.findIndex((p: Node) => /^(Assignment|Rest)/.test(p.type)) >>> 0).length,
        );
        snapshot.closures.set(f, { fn, env: root.env, within: root });
        Object.defineProperty(prototype, fn.name, {
          configurable: true,
          ...(kind === "method" ? { value: f, writable: true } : { [kind]: f }),
        });
      }
      snapshot.prototypes.add(prototype);
      n.prototypes.set(root, prototype);
    }
    const free = new Set<Var>([n.ctor, ...methods.map(m => m.value.fn)].flatMap(fn => [...fn.free]));
    const captures = [...free].filter(v => !this.global(v));
    return this.emit(
      "closure",
      captures.map(v => this.holder(v)),
      { code: { fn: n.ctor, root, prototype: n.prototypes.get(root) }, keys: captures.map(captureKey) },
    );
  }

  /** What the object of this call inherits from, where that can vary. */
  generatorPrototype(): Reg[] {
    return [];
  }
  suspend(isJob = false): Reg {
    this.fallInto();
    this.suspensions.push(this.block);
    this.fallInto();
    const { async, generator } = this.fn.node;
    const isStep = async && generator && !isJob && this.#sharesJobs;
    if (async) this.emit("mov", [this.const(isJob)], null, this.isJob);
    for (const r of new Set(this.keptRegisters())) this.emit("not", [r], "keeps");
    if (this.#holds) this.#holdAgain();
    if (isStep) (this.fallInto(), this.move(this.isJob, this.helper("takeStep")));
    return this.emit("mov", [this.sentValue]);
  }
  /** What a suspension keeps, whether or not it is used again. */
  protected keptRegisters(): Reg[] {
    return [];
  }
  afterYield(sent: Reg): Reg {
    const mode = (n: number) => this.emit("seq", [this.sentMode, this.const(n)]);
    this.if(mode(2), () => this.end("throw", [sent]));
    this.if(mode(1), () => this.return(sent));
    return sent;
  }
  /** In a loop, a job that would only queue itself and be the next to run goes on instead. */
  get mayGoOn() {
    return !this.fn.prelude && this.controls.some(c => c.continue);
  }
  /** If it is sure to be no thenable. */
  protected ifPlain(value: Reg, then: (plain: Reg) => void) {
    this.if(this.helper("lacksThen", value), () => void then(this.helper("notPromise", value)));
  }
  #subscribe(promise: Reg) {
    if (!this.fn.node.generator && this.snapshot.prelude("HAS_LEADS")) this.helper("noteLead", promise, this.promise);
    this.helper("subscribe", promise, this.frame);
  }
  await(value: Reg, mayGoOn = this.mayGoOn): Reg {
    const [result, settled, done] = [this.nextReg++, this.newBlock(), this.newBlock()];
    const whereAllowed = (attempt: () => void) => (mayGoOn ? attempt() : this.#ifAwaited(attempt));
    whereAllowed(() =>
      this.ifPlain(value, plain =>
        this.if(this.helper("goesOn", this.isJob), () => (this.emit("mov", [plain], null, result), this.jump(done))),
      ),
    );
    const promise = this.helper("toAwaited", value);
    whereAllowed(() => this.if(this.helper("goesOnWith", this.isJob, promise), () => this.jump(settled)));
    this.#ifAwaited(() => {
      this.#makePromise();
      this.move(this.frame, this.emit("closure", [this.const(0), this.const(undefined)], this.#lateFrame));
    });
    this.#subscribe(promise);
    this.suspend(true);
    this.fallInto(settled);
    this.emit("mov", [this.helper("settledValue", promise)], null, result);
    this.fallInto(done);
    return result;
  }
  protected awaitYielded(value: Reg) {
    return this.await(value, this.mayGoOn && this.#sharesJobs);
  }
  /** Awaits a step, and returns its value. A last step leaves through `finish`. */
  protected awaitStep(given: Reg, finish: (step: Reg) => void, isDirect?: Reg, mayGoOn?: boolean) {
    return this.valueOfStep(
      isDirect ? this.stepInContext(isDirect, given) : this.helper("iteratorResult", this.await(given, mayGoOn)),
      finish,
    );
  }
  protected valueOfStep(step: Reg, finish: (step: Reg) => void) {
    this.if(this.get(step, this.const("done")), () => void finish(step));
    return this.get(step, this.const("value"));
  }
  /** What an async generator was resumed with. */
  protected takeRequest(mode: Reg, sent: Reg) {
    const { open } = this.snapshot;
    const request = open ? this.promise : this.invoke(this.promise, HIDDEN + "oldest");
    this.move(mode, this.get(request, this.slot(open ? HIDDEN + "mode" : "mode")));
    this.move(sent, this.get(request, this.slot(open ? HIDDEN + "given" : "value")));
  }
  protected afterAsyncYield(_isUsed: boolean): Reg {
    const sent = this.invoke(this.promise, HIDDEN + "sent");
    this.if(this.invoke(this.promise, HIDDEN + "returns"), () => this.return(this.await(sent, false)));
    return sent;
  }
  yield(value: Reg, isUsed = true): Reg {
    if (this.fn.node.async) {
      this.if(
        this.invoke(this.promise, HIDDEN + "yield", this.awaitYielded(value)),
        this.#sharesJobs ? () => this.move(this.isJob, this.const(false)) : undefined,
        () => void this.suspend(),
      );
      return this.afterAsyncYield(isUsed);
    }
    return this.afterYield(this.suspendWith(value));
  }
  /** The frame only has the value while it waits, since a generator may be kept long after its end. */
  protected suspendWith(value: Reg) {
    this.emit("store", [this.frame, value], VALUE);
    const sent = this.suspend();
    return (this.dropYielded(), sent);
  }
  protected dropYielded() {
    this.emit("take", [this.frame], VALUE);
  }
  #receiverOfSteps(iterator: Reg) {
    return this.snapshot.open ? iterator : this.helper("receiverOfSteps", iterator);
  }
  delegateAsync(source: Reg): Reg {
    const member = (object: Reg, key: string) => this.get(object, this.const(key));
    const iterator = this.helper("iterateAsync", source);
    const receiver = this.#receiverOfSteps(iterator);
    const next = member(iterator, "next");
    const stepsDirectly = this.delegatesInContext ? this.helper("stepsDirectly", source, iterator, next) : undefined;
    const [mode, sent] = [this.const(0), this.const(undefined)];
    const returns = () => this.emit("seq", [mode, this.const(1)]);
    const [head, done] = [this.newBlock(), this.newBlock()];
    this.fallInto(head);
    const isDirect = stepsDirectly && this.emit("mov", [stepsDirectly]);
    const method = this.if(
      mode,
      () => {
        // The engine takes a step as a loop does, but makes ordinary calls of these.
        if (isDirect) this.move(isDirect, this.const(false));
        return this.if(
          returns(),
          () => member(iterator, "return"),
          () => member(iterator, "throw"),
        );
      },
      () => next,
    );
    this.if(this.is(method, "%nullish"), () =>
      this.if(
        returns(),
        () => this.return(this.await(sent)),
        () => {
          const close = member(iterator, "return");
          this.if(
            this.is(close, "%nullish"),
            undefined,
            () => void this.await(this.call(close, receiver, { regs: [], spread: false })),
          );
          const text = "The iterator, to which yield* delegated iteration, does not have a 'throw' method.";
          this.helper("throwTypeError", this.const(text));
        },
      ),
    );
    let step!: Reg;
    const given = this.call(method, receiver, { regs: [sent], spread: false });
    const item = this.awaitStep(given, last => ((step = last), this.jump(done)), isDirect);
    this.if(
      this.invoke(this.promise, HIDDEN + "yield", item),
      this.#sharesJobs ? () => this.move(this.isJob, this.const(false)) : undefined,
      () => void this.suspend(),
    );
    this.takeRequest(mode, sent);
    this.if(returns(), () =>
      this.try(
        true,
        () => this.move(sent, this.await(sent)),
        error => (this.move(mode, this.const(2)), this.move(sent, error)),
      ),
    );
    this.jump(head);
    this.block = done;
    const value = member(step, "value");
    this.if(returns(), () => this.return(value));
    return value;
  }
  /** Whether a register holds a value of the program, rather than a cell or a closure of known layout. */
  isValue(r: Reg) {
    return r !== this.self && !this.cells.has(r);
  }
  /** The frame is a closure whose fields are the registers that live across a suspension. */
  splitCoroutine() {
    const live = liveRegisters(this.entry);
    const keepers = this.suspensions.map(point => point.succs[0]).filter(b => b.instrs.some(isKeep));
    for (const b of keepers) b.instrs = b.instrs.filter(i => !isKeep(i));
    const needed = keepers.length ? liveRegisters(this.entry) : live;
    const fixed = new Set(keepers.length ? this.keptRegisters() : []);
    for (const [v, r] of keepers.length ? this.regs : []) if (v.reassigned && this.isValue(r)) fixed.delete(r);
    this.handling = { handler: null, guarded: false };
    const resume = (this.block = this.newBlock());
    this.emit("param", [], 0, this.frame);
    this.emit("param", [], 2, this.sentMode);
    this.emit("param", [], 3, this.sentValue);
    const state = this.emit("load", [this.frame], STATE);
    this.emit("store", [this.frame, this.const(-1)], STATE);
    // Only a generator passes values through its frame. In parts, steps.h reads these slots of any frame.
    const first = this.fn.node.async && !this.snapshot.parts ? [STATE] : FRAME_KEYS;
    const [allKeys, suspensionsOf] = [[...first], new Map<string, Set<number>>()];
    const code = (this.#lateFrame.code = { ...this.code, resume, keys: allKeys });
    if (this.#hasAwaitedEntry) this.emit("const", [], false, this.isAwaited);
    this.suspensions.forEach((point, index) => {
      const next = point.succs[0];
      if (!live.has(next)) return;
      const idle = index ? [...live.get(next)!].filter(r => fixed.has(r) && !needed.get(next)!.has(r)) : [];
      const saved = [...live.get(next)!].filter(r => r > this.sentValue && r !== this.isAwaited && !idle.includes(r));
      const idleKeys = idle.map(r => `${IDLE}${r} of ${this.fn.id}`);
      // Only the first fields can be marked for the collector.
      allKeys.splice(first.length, 0, ...idleKeys.filter(key => !allKeys.includes(key)));
      // A frame has to fit a cell, so in a long function the registers of different suspensions share fields.
      const keys = saved.map((r, n) => {
        const name = allKeys.length < 100 || !this.snapshot.open ? r : `${n} shared`;
        // Dynamic frames have one class, and another lowering of this function may have a value in the same register.
        return `${HIDDEN}${this.isValue(r) ? name : r === this.self ? "self" : `${r} cell`} of ${this.fn.id}`;
      });
      allKeys.push(...keys.filter(key => !allKeys.includes(key)));
      for (const key of keys) suspensionsOf.getOrInsert(key, new Set()).add(index);
      this.if(this.emit("seq", [state, this.const(index)]), () => {
        saved.forEach((r, i) => this.emit("take", [this.frame], keys[i], r));
        for (const r of idle) this.emit("const", [], undefined, r);
        this.jump(next);
      });
      const dispatch = this.block;
      this.block = Object.assign(point, { instrs: [], handler: null });
      if (index) {
        saved.forEach((r, i) => this.emit("store", [this.frame, r], keys[i]));
        // The first suspension to come by stores it for good.
        idle.forEach((r, i) =>
          this.if(this.is(r, "undefined"), undefined, () => void this.emit("store", [this.frame, r], idleKeys[i])),
        );
        this.emit("store", [this.frame, this.const(index)], STATE);
        this.#ifAwaited(() => this.end("ret", [this.promise]));
        this.end("ret", [this.const(true)]);
      } else {
        const frame = this.emit("closure", [this.const(0), this.const(undefined), ...saved], {
          code,
          keys: [STATE, HIDDEN + "result", ...keys],
        });
        const { async } = this.fn.node;
        if (async && this.fn.node.generator) this.emit("set", [this.promise, this.slot(HIDDEN + "frame"), frame]);
        else if (async) this.emit("call", [frame, this.const(undefined)], {});
        this.end("ret", [async ? this.promise : this.helper("newGenerator", frame, ...this.above)]);
      }
      this.block = dispatch;
    });
    if (this.snapshot.open) shareSlots(allKeys, suspensionsOf);
    this.afterYield(this.sentValue);
    this.end("ret", [this.const(false)]);
  }

  // Statements

  statements(list: Node[], scope: Scope) {
    let next = 0;
    for (const s of list) {
      for (let f; (f = scope.functions[next]) && f.createdAt < s.start; next++)
        this.initialize(f.id.v, this.closure(f));
      this.statement(s);
    }
  }
  protected step(iterator: Reg, stop: () => void): Reg {
    this.if(this.invoke(iterator, HIDDEN + "step"), undefined, stop);
    return this.invoke(iterator, HIDDEN + "current");
  }
  iterate(source: Reg, labels: string[], body: (value: Reg) => void): Reg {
    const indexed = () => this.is(iterator, "%indexed");
    const ifText = <T extends Reg | void>(x: Reg, yes: () => T, no: () => T) =>
      (this.snapshot.open ? no() : this.if(this.is(x, "string"), yes, no)) as T;
    const iterator = ifText(
      source,
      () => source,
      () => this.listOr(source, "%indexed", "iterate"),
    );
    const index = this.const(0);
    const [head, done] = [this.newBlock(), this.newBlock()];
    const stop = () => this.jump(done);
    this.fallInto(head);
    const value = this.if(
      indexed(),
      () => {
        this.if(this.emit("lt", [index, this.denseLength(iterator)]), undefined, () =>
          this.endOfList(iterator, index, stop),
        );
        const element = this.item(iterator, index);
        this.move(index, this.emit("binary", [index, this.const(1)], "+"));
        return element;
      },
      () =>
        ifText(
          iterator,
          () => this.#nextCharacter(iterator, index, stop),
          () => this.step(iterator, stop),
        ),
    );
    const close = (how: string) =>
      void this.if(indexed(), undefined, () =>
        ifText(
          iterator,
          () => {},
          () => void this.invoke(iterator, HIDDEN + how),
        ),
      );
    this.loopBody(head, done, labels, close, () => body(value));
    return iterator;
  }
  #nextCharacter(text: Reg, index: Reg, stop: () => void): Reg {
    this.if(this.emit("lt", [index, this.emit("get", [text, this.const("length")])]), undefined, stop);
    const take = (helper: string, length: number) => () => {
      const character = this.helper(helper, text, index);
      this.move(index, this.emit("binary", [index, this.const(length)], "+"));
      return character;
    };
    return this.if(this.helper("startsPair", text, index), take("pairAt", 2), take("singleAt", 1));
  }
  protected get entersContext(): boolean {
    return this.snapshot.realm?.__mentions?.entersContext;
  }
  protected get delegatesInContext(): boolean {
    return this.entersContext;
  }
  protected stepInContext(isDirect: Reg, given: Reg) {
    const promise = this.helper("toAwaited", given);
    this.#subscribe(promise);
    this.suspend();
    this.helper("adoptContext", isDirect, promise);
    return this.helper("iteratorResult", this.helper("settledValue", promise));
  }
  iterateAsync(source: Reg, labels: string[], body: (value: Reg) => void) {
    const iterator = this.helper("iterateAsync", source);
    const receiver = this.#receiverOfSteps(iterator);
    const member = (object: Reg, key: string) => this.get(object, this.const(key));
    const result = (method: Reg) =>
      this.helper("iteratorResult", this.await(this.call(method, receiver, this.args([]))));
    const next = member(iterator, "next");
    // The prelude's loop is that of Array.fromAsync, which keeps its context.
    const isDirect = this.entersContext && !this.fn.prelude && this.helper("stepsDirectly", source, iterator, next);
    const [head, done] = [this.newBlock(), this.newBlock()];
    this.fallInto(head);
    if (this.#sharesJobs) this.helper("offerStep", this.isJob, next);
    const given = this.call(next, receiver, this.args([]));
    if (this.#sharesJobs) this.helper("takeStep");
    const value = this.awaitStep(given, () => this.jump(done), isDirect || undefined, this.mayGoOn || this.#sharesJobs);
    const leave = () => {
      const method = member(iterator, "return");
      this.if(this.is(method, "%nullish"), undefined, () => void result(method));
    };
    this.loopBody(
      head,
      done,
      labels,
      how => (how === "close" ? leave() : this.try(true, leave, () => {})),
      () => body(value),
      true,
    );
  }
  /** Unless the loop is `guarded`, ownership.ts finds out whether closing matters for an error that nothing catches. */
  loopBody(
    head: RegBlock,
    done: RegBlock,
    labels: string[],
    close: (how: string) => void,
    body: () => void,
    guarded = false,
  ) {
    const next = this.newBlock();
    this.within({ labels, break: done, unlabeled: true }, () =>
      this.within({ labels, continue: next, unlabeled: true, cleanup: () => close("close") }, () =>
        this.try(guarded, body, error => {
          close("abandon");
          this.end("throw", [error]);
        }),
      ),
    );
    this.fallInto(next);
    this.jump(head);
    this.block = done;
  }
  using(_resource: Reg, _kind: string, _body: () => void) {
    this.unsupported("using");
  }
  statement(n: Node, labels: string[] = []): void {
    const outer = this.node;
    this.scoped(/^For(In|Of)/.test(n.type) ? undefined : n.scope, () => this.#statement(n, labels));
    if (outer.type === "ForOfStatement") this.node = outer;
  }
  #statement(n: Node, labels: string[]): void {
    this.node = n;
    if (n.type === "ClassDeclaration")
      return this.initialize(n.id.v, this.snapshot.units.has(n) ? this.runInEngine(n) : this.class(n));
    if (!isFunction(n) && this.snapshot.units.has(n)) return void this.runInEngine(n);
    switch (n.type) {
      case "EmptyStatement":
      case "DebuggerStatement":
      case "FunctionDeclaration":
        return;
      case "Declared":
        return void this.emit("gset", [this.const(true)], n.flag);
      case "ExpressionStatement":
        return void (n.directive || this.expr(n.expression));
      case "BlockStatement":
        this.enter(n.scope);
        return this.statements(n.body, n.scope);
      case "VariableDeclaration":
        if (n.kind.includes("using") && !this.snapshot.open) this.unsupported("using");
        for (const d of n.declarations)
          if (d.init || n.kind !== "var") this.bind(d.id, d.init ? this.expr(d.init) : this.const(undefined), true);
        return;
      case "ReturnStatement":
        if (n.argument && this.fn.node.async && this.fn.node.generator)
          return this.return(this.await(this.expr(n.argument)));
        return this.return(n.argument ? this.expr(n.argument) : this.const(undefined));
      case "ThrowStatement":
        return this.end("throw", [this.expr(n.argument)]);
      case "IfStatement":
        return void this.if(
          n.test,
          () => this.statement(n.consequent),
          () => void (n.alternate && this.statement(n.alternate)),
        );
      case "LabeledStatement": {
        const done = this.newBlock();
        this.within({ labels: [n.label.name], break: done }, () => this.statement(n.body, [...labels, n.label.name]));
        return this.fallInto(done);
      }
      case "BreakStatement":
      case "ContinueStatement": {
        const kind = n.type === "BreakStatement" ? "break" : "continue";
        const depth = this.controls.findLastIndex(
          c => c[kind] && (n.label ? c.labels!.includes(n.label.name) : c.unlabeled),
        );
        const target = this.controls[depth][kind]!;
        return this.leave(depth, () => this.jump(target));
      }
      case "WhileStatement":
      case "DoWhileStatement":
      case "ForStatement": {
        if (n.scope) this.enter(n.scope);
        if (n.init?.kind?.includes("using")) this.unsupported("using");
        if (n.init) n.init.type === "VariableDeclaration" ? this.statement(n.init) : this.expr(n.init);
        const freshBindings = () => {
          for (const v of n.scope?.vars.values() ?? []) {
            if (!needsCell(v)) continue;
            const value = this.emit("load", [this.holder(v)], VALUE);
            if (v.early) this.newCell(v, READY, this.const(false));
            this.initialize(v, value);
          }
        };
        freshBindings();
        const [head, body, next, done] = [this.newBlock(), this.newBlock(), this.newBlock(), this.newBlock()];
        this.jump(n.type === "DoWhileStatement" ? body : head);
        this.block = head;
        n.test ? this.branch(n.test, body, done) : this.jump(body);
        this.block = body;
        this.within({ labels, break: done, continue: next, unlabeled: true }, () => this.statement(n.body));
        this.fallInto(next);
        freshBindings();
        if (n.update) this.expr(n.update);
        this.jump(head);
        this.block = done;
        return;
      }
      case "ForInStatement":
      case "ForOfStatement": {
        // The subject has the variables of the loop in their dead zone.
        const isInSubject = ({ node }: Var["refs"][0]) => n.right.start <= node.start && node.start < n.right.end;
        if (n.scope.vars.values().some((v: Var) => v.early && v.refs.some(isInSubject))) this.enter(n.scope);
        const subject = this.expr(n.right);
        const keys = n.type === "ForInStatement";
        this[n.await ? "iterateAsync" : "iterate"](
          !keys
            ? subject
            : leavesAtOnce(n.body)
              ? this.helper("firstNames", subject)
              : this.helper("namesOf", subject, this.const(true)),
          labels,
          value => {
            const body = () => {
              this.enter(n.scope);
              this.bind(n.left.declarations?.[0].id ?? n.left, value, !!n.left.declarations);
              const run = () => this.scoped(n.scope, () => this.statement(n.body));
              n.left.kind?.includes("using") ? this.using(value, n.left.kind, run) : run();
            };
            keys ? this.if(this.helper("isStillListed", subject, value), body) : body();
          },
        );
        return;
      }
      case "SwitchStatement": {
        const isByType =
          n.discriminant.operator === "typeof" &&
          n.cases.every((c: Node) => !c.test || TYPEOF.includes(valueIn(c.test)));
        const value = isByType ? this.typeofOperand(n.discriminant.argument) : this.expr(n.discriminant);
        const matches = (test: Node) =>
          isByType ? this.is(value, valueIn(test)) : this.emit("seq", [value, this.expr(test)]);
        this.enter(n.scope);
        for (const f of n.scope.functions) this.initialize(f.id.v, this.closure(f));
        const bodies: RegBlock[] = n.cases.map(() => this.newBlock());
        const done = this.newBlock();
        n.cases.forEach((c: Node, i: number) => {
          if (c.test) this.if(matches(c.test), () => this.jump(bodies[i]));
        });
        this.jump(bodies[n.cases.findIndex((c: Node) => !c.test)] ?? done);
        this.within({ labels, break: done, unlabeled: true }, () =>
          n.cases.forEach((c: Node, i: number) => {
            this.fallInto(bodies[i]);
            for (const s of c.consequent) this.statement(s);
          }),
        );
        return this.fallInto(done);
      }
      case "TryStatement": {
        const block = () => this.statement(n.block);
        const handle = (error: Reg) => {
          this.enter(n.handler.scope);
          if (n.handler.param) this.bind(n.handler.param, error, true);
          this.scoped(n.handler.scope, () => this.statement(n.handler.body));
        };
        const takesStops = (n.finalizer && this.runsWhenStopped(n.finalizer)) || undefined;
        const caught = () =>
          this.try(true, block, handle, (takesStops && this.runsWhenStopped(n.handler)) || undefined);
        if (!n.finalizer) return caught();
        if (sharesFinalizer(n)) return this.#withSharedFinalizer(n.finalizer, n.handler ? caught : block);
        const cleanup = () => this.statement(n.finalizer);
        this.controls.push({ cleanup, ...this.handling });
        const onError = (error: Reg) => {
          this.controls.pop();
          cleanup();
          this.end("throw", [error]);
        };
        this.try(true, n.handler ? caught : block, onError, takesStops);
        return cleanup();
      }
    }
    this.unsupported(n.type);
  }

  // Expressions

  protected isTable(n: Node): boolean {
    return !this.fn.prelude && !this.snapshot.units.size && isTable(n);
  }
  args(nodes: Node[]): Args {
    const regs: Reg[] = [];
    let array: Reg | undefined;
    for (const n of nodes) {
      const known = n?.type === "SpreadElement" ? this.lists.get(n.argument.v) : n && [this.expr(n)];
      if (known) for (const r of known) array === undefined ? regs.push(r) : this.emit("push", [array, r]);
      else if (n?.isImplicit && this.snapshot.open) array = this.expr(n.argument);
      else if (n) {
        const [list, source] = [(array ??= this.emit("array", regs)), this.expr(n.argument)];
        this.quoting(n, () => this.spreadInto(list, source));
      } else this.helper("appendHole", (array ??= this.emit("array", regs)));
    }
    // A function is compiled for each number of arguments, and `f(x, ...rest)` in `f` would never stop adding one.
    if (regs.length > Math.max(this.argc, nodes.length + MAX_EXPANSION)) array ??= this.emit("array", regs);
    return array === undefined ? { regs, spread: false } : { regs: [array], spread: true };
  }
  optional(n: Node, value: Reg): Reg {
    if (n.optional) this.if(this.is(value, "%nullish"), () => this.jump(this.chainExit!));
    return value;
  }
  superMember(n: Node): Reg {
    const { home, fn } = this.code.root;
    if (!home || !Object.getPrototypeOf(home) || n.computed || n.object.v.fn !== fn)
      return this.unsupported("this use of super");
    this.checkSuper(true);
    const parent = Object.getPrototypeOf(home);
    const getter = (Object.prototype as any).__lookupGetter__.call(parent, n.property.name);
    if (getter) return this.call(this.const(getter), this.read(n.object), this.args([]));
    return this.emit("get", [this.const(parent), this.key(n)], ABOVE);
  }
  /** A sum of constants of the prelude. */
  #textOf(n: Node): string {
    return n.left ? this.#textOf(n.left) + this.#textOf(n.right) : (n.value ?? this.snapshot.prelude(n.name));
  }
  intrinsic(name: string, nodes: Node[]): Reg {
    if (name === "is") return this.is(this.expr(nodes[0]), "%" + nodes[1].value);
    if (name === "unsupported")
      return this.unsupported(nodes[0].value ?? this.global(nodes[0].v)!.value, ...this.args(nodes.slice(1)).regs);
    if (name === "raw") {
      const { regs } = this.args(nodes.slice(1));
      this.node = { ...this.node, access: nodes[0].value };
      return this.emit(/^(peek|describe)$/.test(nodes[0].value) ? "get" : nodes[0].value, regs);
    }
    if (name === "bound")
      return this.emit(
        "load",
        [this.expr(nodes[0])],
        captureKey(this.snapshot.closure(this.snapshot.prelude("bind"))!.fn.scope.vars.get(nodes[1].value)!),
      );
    if (name === "callable" || name === "nonnull")
      return this.emit(name, [this.expr(nodes[0])], nodes[1] && this.#textOf(nodes[1]));
    if (name === "refuse") return this.refuse(this.#textOf(nodes[1]), this.expr(nodes[0]));
    if (name === "box") return this.emit("box", [this.expr(nodes[1])], { name: nodes[0].value, keys: [VALUE] });
    if (name === "operator") {
      const op = nodes[2].value ?? this.global(nodes[2].v)!.value;
      const { regs } = this.args(nodes.slice(0, 2));
      return op === "identical"
        ? this.emit("seq", regs, op)
        : /^[lg][te]$/.test(op)
          ? this.emit(op, regs)
          : this.emit("binary", regs, op);
    }
    if (name === "call") return this.call(this.expr(nodes[0]), this.expr(nodes[1]), this.args(nodes.slice(2)));
    if (name === "load" || name === "fromFrame")
      return this.emit("load", [this.expr(nodes[0])], HIDDEN + nodes[1].value);
    if (name === "store" || name === "toFrame")
      return this.emit("store", [this.expr(nodes[0]), this.expr(nodes[2])], HIDDEN + nodes[1].value);
    const { regs } = this.args(nodes);
    if (name === "region" || name === "noHeap") {
      this.emit("callable", regs);
      return this.emit("call", [regs[0], this.const(undefined)], { [name]: true });
    }
    if (name === "min" || name === "max") return this.emit("binary", regs, name);
    if (name === "isSparse")
      return this.if(
        this.is(regs[0], "%array"),
        () => this.emit(name, regs),
        () => this.const(false),
      );
    if (name === "stays") return this.emit("present", regs, "walked");
    if (name === "has") return this.hasItem(regs[0], regs[1]);
    if (name === "item") return this.item(regs[0], regs[1]);
    // This only throws if the length is read-only.
    if (name === "changes" || name === "shrink") return this.emit("truncate", regs, name);
    if (name === "rotate" || name === "sink") return this.emit("swap", regs, name);
    if (name === "define") return this.emit("set", regs, "define");
    if (name === "keys") return this.emit("keys", regs.slice(0, 2), nodes[2].value);
    if (name === "hasOwn") return this.emit("has", regs, "own");
    return name.startsWith("c_") ? this.emit("native", regs, name.slice(2)) : this.emit(name, regs);
  }
  callExpression(n: Node): Reg {
    const callee = n.callee;
    const { realm } = this.snapshot;
    if (this.fn.prelude && !callee.v && callee.name?.[0] === "$")
      return this.intrinsic(callee.name.slice(1), n.arguments);
    if (callee.name === "eval" && !callee.v) return this.unsupported("direct eval");
    if (callee.type === "Super") {
      if (!this.fn.classNode) return this.unsupported("super() in an arrow function");
      const parent = this.emit("prototypeOf", [this.self]);
      this.if(this.is(parent, "function"), undefined, () => this.unsupported("a base that is no constructor"));
      const { regs, spread } = this.args(n.arguments);
      this.emit("call", [parent, this.receiver, ...regs], { spread, explicitThis: true, super: true });
      this.checkSuper(false);
      this.move(this.superDone!, this.const(true));
      this.#markUnborn(false);
      this.classFields();
      return this.receiver;
    }
    if (callee.type === "ChainExpression") return this.unsupported("a call of a parenthesized optional chain");
    if (callee.type !== "MemberExpression" || callee.isCallee)
      return this.call(this.optional(n, this.expr(callee)), this.const(undefined), this.args(n.arguments));
    if (callee.object.type === "Super")
      return this.call(this.optional(n, this.superMember(callee)), this.read(callee.object), this.args(n.arguments));

    if (callee.property.private) {
      const object = this.optional(callee, this.expr(callee.object));
      if (callee.property.private.functions.method)
        return this.callPrivate(callee, "method", this.branded(callee, object), this.args(n.arguments));
      return this.call(this.optional(n, this.member(callee, object)), object, this.args(n.arguments));
    }

    const reader = !this.fn.prelude && !this.snapshot.open && readerOfBody(n, this.snapshot.source);
    // With an argument of many classes, all such calls would share one instance.
    if (reader && this.snapshot.typesBody())
      return this.helper(reader, this.helper("hostOnly", this.expr(callee.object)));

    const name = callee.computed ? null : callee.property.name;
    const single = (args: Node[]) => args.length === 1 && args[0].type !== "SpreadElement";
    const made = callee.object;
    if (
      name === "fill" &&
      made.callee?.name === "Array" &&
      !made.callee.v &&
      single(made.arguments) &&
      single(n.arguments)
    )
      return this.helper("filled", this.expr(made.arguments[0]), this.expr(n.arguments[0]));

    const object = this.optional(callee, this.expr(callee.object));
    const original = this.fn.prelude && this.snapshot.open && this.#originalMethod(callee.object, name);
    if (original) return this.call(this.const(original), object, this.args(n.arguments));
    const method = this.optional(n, this.get(object, this.key(callee)));
    const [first, ...rest] = n.arguments;
    const ordinary = () => this.callMethod(name, method, object, this.args(n.arguments));
    const mentions = !this.fn.prelude && !this.snapshot.parts && realm.__mentions;
    if (mentions?.readers && name === "read" && !first && n.parent?.type === "AwaitExpression")
      return this.if(
        this.helper("isStepOfStream", method, object),
        () => this.helper("stepInStream", method, object),
        ordinary,
      );
    if (this.#makers.has(n)) this.#makers.set(n, method);
    if (mentions?.makesStreams && (name === "enqueue" || name === "write") && single(n.arguments))
      return this.#callWithChunk(method, object, first) ?? ordinary();
    const forwarded = name === "apply" && rest.length === 1 && this.lists.get(rest[0].v);
    if (name === "apply" && !forwarded && this.#appliesToHolder(n)) {
      const args = this.args(n.arguments);
      const list = () =>
        this.helper(
          "listOf",
          this.logical("??", args.regs[1], () => this.emit("array", [])),
        );
      return this.if(
        this.is(object, "%leftOut"),
        () => this.call(object, args.regs[0], { regs: [list()], spread: true }, true),
        () => this.call(method, object, args),
      );
    }
    if (!first || first.type === "SpreadElement" || (name !== "call" && !forwarded)) return ordinary();
    const given = !forwarded && !rest.some((a: Node) => a.type === "SpreadElement") && this.args(n.arguments);
    // Each arm has a copy of the arguments then, which must not go on doubling.
    if (!given && !forwarded && nestingOfSpreads(n) > 3) return ordinary();
    return this.if(
      this.emit("seq", [method, this.const(realm.Function.prototype[name])]),
      () =>
        given
          ? this.call(object, given.regs[0], { regs: given.regs.slice(1), spread: false }, true)
          : this.call(object, this.expr(first), forwarded ? { regs: forwarded, spread: false } : this.args(rest), true),
      given ? () => this.callMethod(name, method, object, given) : ordinary,
    );
  }
  /** What the calls that make chunks have called. */
  #makers = new Map<Node, Reg | undefined>();
  /** Nothing else has the bytes that a built-in has just made. So the engine can have a copy, which takes far less than to share a few. */
  #callWithChunk(method: Reg, object: Reg, chunk: Node) {
    const { TextEncoder, Buffer, Uint8Array } = this.snapshot.realm;
    const name = chunk.type === "NewExpression" ? chunk.callee.name : chunk.callee?.property?.name;
    const holder = name === "encode" ? TextEncoder?.prototype : name === "from" ? Buffer : { Uint8Array };
    const builtin = holder && Object.getOwnPropertyDescriptor(holder, name)?.value;
    if (typeof builtin !== "function" || !this.snapshot.closure(builtin)?.fn.prelude) return;
    this.#makers.set(chunk, undefined);
    const [args, maker] = [this.args([chunk]), this.#makers.get(chunk)];
    const ordinary = () => this.call(method, object, args);
    if (maker === undefined) return ordinary();
    return this.if(
      this.helper("takesCopy", method, object, args.regs[0], this.emit("seq", [maker, this.const(builtin)])),
      () => this.helper("callWithCopy", method, object, args.regs[0], this.const(name === "from")),
      ordinary,
    );
  }
  /** The prelude's own tables may be dynamic. A method that the program has replaced must neither see nor answer for them. */
  #originalMethod({ v }: Node, name: string) {
    const made = v?.kind === "const" && v.initializer;
    const kind = made?.type === "ArrayExpression" ? "Array" : made?.type === "NewExpression" && made.callee.name;
    return /^(Array|Map|Set)$/.test(kind) && this.snapshot.prelude("FIRST_METHODS")[kind][name];
  }
  /** As in `o[key].apply(o, list)`. A built-in method can only be called by the function that has found it. */
  #appliesToHolder({ callee: { object }, arguments: given }: Node) {
    const read = object.v?.initializer ?? object;
    return (
      !this.snapshot.open &&
      !this.fn.prelude &&
      given.length === 2 &&
      given[1].type !== "SpreadElement" &&
      read.computed &&
      given[0].name &&
      given[0].name === read.object.name
    );
  }
  /** Rounding a quotient has the operands of that too, since for integers it gives an integer. */
  callMethod(name: string | null, method: Reg, object: Reg, args: Args): Reg {
    const [ordinary, last] = [() => this.call(method, object, args), this.block.instrs.at(-1)];
    const isQuotient = last?.op === "binary" && last.x === "/" && last.dst === args.regs[0];
    if (!isQuotient || this.fn.prelude || !/^(floor|ceil|trunc)$/.test(name!)) return ordinary();
    const round = () => this.emit("round", [args.regs[0], this.const(name), ...last.args]);
    return this.if(
      this.emit("seq", [method, this.const(this.snapshot.prelude("ROUNDERS")[name!])]),
      () => this.if(this.is(args.regs[0], "number"), round, ordinary),
      ordinary,
    );
  }
  #countKeys(n: Node): Reg {
    const { callee, arguments: given } = (this.node = n.object);
    const holder = this.expr(callee.object);
    const [method, args] = [this.get(holder, this.key(callee)), this.args(given)];
    const count = this.helper("countKeys", method, args.regs[0]);
    return this.if(
      this.emit("ge", [count, this.const(0)]),
      () => count,
      () => {
        const keys = this.call(method, holder, args);
        return this.member((this.node = n), keys);
      },
    );
  }

  objectLiteral(n: Node): Reg {
    const keys: string[] = [];
    const values: Reg[] = [];
    let object: Reg | undefined;
    let tag = "";
    const nameOf = (p: Node) => this.constantKey(p);
    const isDescriptor = n.properties.some((p: Node) => /^(enumerable|writable|configurable)$/.test(nameOf(p)!));
    const shape = { keys, accessors: new Map<string, PropertyDescriptor>(), bare: false, open: isDescriptor };
    for (const p of n.properties) {
      const name = nameOf(p);
      if (name === "__proto__") {
        if (p.value.raw !== "null") return this.unsupported("__proto__ in a run-time object literal");
        shape.bare = shape.open = true;
        continue;
      }
      if (p.kind === "get" || p.kind === "set") {
        const slot = (kind: string) => `${HIDDEN}${kind} ${name}`;
        if (object !== undefined || name === undefined || keys.includes(slot(p.kind)))
          return this.unsupported("this accessor in a run-time object literal");
        if (!keys.includes(name)) values[keys.push(name) - 1] = this.const(undefined);
        values[keys.push(slot(p.kind)) - 1] = this.expr(p.value);
        shape.accessors.set(
          name,
          this.snapshot.prelude("accessorFor")(
            ...["get", "set"].map(kind =>
              keys.includes(slot(kind)) ? this.snapshot.inRealm(HIDDEN) + `${kind} ${name}` : undefined,
            ),
          ),
        );
        shape.open = true;
        continue;
      }
      if (object === undefined && name !== undefined && !keys.includes(name)) {
        keys.push(name);
        values.push(this.expr(p.value));
        if (/^(kind|type|tag)$/.test(name) && p.value.type === "Literal") tag += p.value.raw;
        continue;
      }
      object ??= this.emit("object", values, Object.assign(shape, { open: true }));
      if (p.type === "SpreadElement") this.copy(object, this.expr(p.argument));
      else this.emit("set", [object, this.key(p), this.expr(p.value)], "define");
    }
    return object ?? this.emit("object", values, { ...shape, tag });
  }
  typeofOperand(n: Node): Reg {
    const undeclared = n.type === "Identifier" && !n.v && !(n.name in this.snapshot.realm);
    return undeclared ? this.const(undefined) : this.expr(n);
  }
  binaryExpression(n: Node): Reg {
    const { operator: op, left, right } = n;
    if (op === "!==" || op === "!=") return this.emit("not", [this.expr({ ...n, operator: op.replace("!", "=") })]);
    if (op === "===" || op === "==") {
      for (const [a, b] of [
        [left, right],
        [right, left],
      ]) {
        if (a.operator === "typeof" && TYPEOF.includes(valueIn(b)))
          return this.is(this.typeofOperand(a.argument), valueIn(b));
        const wraps = a.callee?.name === "Object" && !a.callee.v && a.arguments.length === 1;
        if (op === "===" && wraps && b.v && a.arguments[0].v === b.v) return this.is(this.expr(b), "%object");
        if (op === "==" && (b.raw === "null" || (b.name === "undefined" && !b.v)))
          return this.is(this.expr(a), "%nullish");
      }
    }
    const a = left.slot ? this.const(undefined) : this.expr(left);
    // Making the wrapper of a string takes a step for each character.
    if (
      op === "in" &&
      !left.slot &&
      right.callee?.name === "Object" &&
      !right.callee.v &&
      right.arguments.length === 1 &&
      right.arguments[0].v &&
      !this.snapshot.open
    ) {
      const general = () => this.emit("has", [this.expr(right), a]);
      const onPrototype = () => this.emit("has", [this.const(this.snapshot.realm.String.prototype), a]);
      return this.if(
        this.is(a, "symbol"),
        () => this.if(this.is(this.expr(right.arguments[0]), "string"), onPrototype, general),
        general,
      );
    }
    const b = this.expr(right);
    if (op === "instanceof" && !this.fn.prelude && !this.snapshot.open)
      this.emit("nonnull", [b], "Right hand side of instanceof is not an object");
    if (op === "instanceof") return this.emit(op, [a, b]);
    if (op === "in") {
      this.if(this.is(b, "%object"), undefined, () => this.refuse(`${OFFENDER} is not an Object.${QUOTES_IN}`, b));
      if (left.value === "stack" && this.snapshot.open && !this.fn.prelude)
        return this.if(
          this.emit("has", [b, a]),
          () => this.helper("hasRealStack", b),
          () => this.const(false),
        );
      return left.slot ? this.hasPrivate(b, left.private) : this.emit("has", [b, a]);
    }
    return op in COMPARISONS ? this.emit(COMPARISONS[op], [a, b]) : this.emit("binary", [a, b], op);
  }
  logical(op: string, left: Reg, right: () => Reg): Reg {
    if (op === "||") return this.if(left, () => left, right);
    return this.if(op === "??" ? this.is(left, "%nullish") : left, right, () => left);
  }
  expr(n: Node): Reg {
    const outer = this.node;
    this.node = n;
    const expected = this.snapshot.signatures.expected.get(n) ?? [];
    const broken = (rule: string) => this.end("throw", [this.emit("native", [this.const(rule)], "sys_broken")]);
    for (const { kind, rule } of expected) if (kind === UNREACHED && !this.chainExit) broken(rule);
    const value = isFunction(n) ? this.closure(n) : this.snapshot.units.has(n) ? this.runInEngine(n) : this.evaluate(n);
    for (const { kind, rule } of expected) this.if(this.emit("is", [value], kind), undefined, () => broken(rule));
    if (this.#holds && isHeldOperand(n, this.addressings)) this.holdValue(value);
    this.node = outer;
    return value;
  }
  evaluate(n: Node): Reg {
    const call = loaderCall(n);
    if (call) return this.helper(call.callee.property.name, ...call.arguments.map((a: Node) => this.expr(a)));
    switch (n.type) {
      case "Literal": {
        if (!n.regex) return this.const(n.value);
        const pattern = this.snapshot.prelude("knownPattern")(n.regex.pattern, n.regex.flags);
        if (this.snapshot.mixed && !pattern)
          return this.helper(
            "engine",
            ...["new", this.snapshot.realm.RegExp, n.regex.pattern, n.regex.flags].map(x => this.const(x)),
          );
        return !pattern || (pattern.error && !this.snapshot.mixed)
          ? this.unsupported(pattern?.error ?? "this pattern")
          : this.helper("regExpLiteral", this.const(pattern));
      }
      case "Identifier":
        return this.readName(n);
      case "ThisExpression": {
        const object = this.readName(n);
        if (!this.snapshot.open && mayPrecedeSuper(n))
          this.if(this.get(object, this.slot(unbornKey(n.v.fn))), () =>
            this.helper("throwReferenceError", this.const(NEEDS_SUPER)),
          );
        return object;
      }
      case "ImportExpression":
        return this.importsMembers(n)
          ? this.const(this.snapshot.realm.__module(n.source.value))
          : this.unsupported(n.type);
      case "TemplateLiteral": {
        const parts: Reg[] = [];
        n.quasis.forEach((q: Node, i: number) => {
          if (q.value.cooked || !n.expressions.length) parts.push(this.const(q.value.cooked));
          if (!q.tail) parts.push(this.emit("tostring", [this.expr(n.expressions[i])]));
        });
        return parts.length === 1 ? parts[0] : this.emit("concat", parts);
      }
      case "TaggedTemplateExpression":
        return this.callExpression({
          callee: n.tag,
          arguments: [{ type: "Literal", value: this.snapshot.stringsOf(n) }, ...n.quasi.expressions],
        });
      case "MetaProperty":
        if (n.isUndefined) return this.const(undefined);
        if (n.meta.name !== "new" || !this.fn.classNode) break;
        if (this.code.prototype) return this.self;
        return this.get(this.emit("prototypeOf", [this.receiver]), this.const("constructor"));
      case "ArrayExpression": {
        if (this.isTable(n)) return this.const(tableOf(n, this.snapshot.realm));
        const { regs, spread } = this.args(n.elements);
        return spread ? regs[0] : this.emit("array", regs);
      }
      case "ObjectExpression":
        return this.isTable(n) ? this.const(tableOf(n, this.snapshot.realm)) : this.objectLiteral(n);
      case "SequenceExpression":
        return n.expressions.map((e: Node) => this.expr(e)).at(-1);
      case "ConditionalExpression":
        return this.if(
          n.test,
          () => this.expr(n.consequent),
          () => this.expr(n.alternate),
        );
      case "LogicalExpression":
        return this.logical(n.operator, this.expr(n.left), () => this.expr(n.right));
      case "BinaryExpression":
        return this.binaryExpression(n);
      case "UnaryExpression": {
        if (n.operator === "typeof") return this.emit("typeof", [this.typeofOperand(n.argument)]);
        if (n.operator === "-" && /number|bigint/.test(typeof n.argument.value)) return this.const(-n.argument.value);
        if (n.operator === "delete") {
          if (n.argument.type === "Identifier" && n.argument.v) return this.const(false);
          if (n.argument.type !== "MemberExpression") return this.unsupported("this use of delete");
          const operands = [this.expr(n.argument.object), this.key(n.argument)];
          this.emit("nonnull", [operands[0]]);
          const [isAsked, key] = [this.fn.isSloppy && n.parent.type !== "ExpressionStatement", operands[1]];
          if (isAsked && n.argument.computed)
            operands[1] = this.if(
              this.is(key, "%object"),
              () => this.helper("toKey", key, this.const("string")),
              () => key,
            );
          this.unmapping(n, operands, () => this.emit("delete", operands));
          if (!isAsked) return this.const(true);
          return this.emit("not", [this.helper("hasOwn", ...operands)]);
        }
        const value = this.expr(n.argument);
        if (n.operator === "void") return this.const(undefined);
        if (n.operator === "!" || n.operator === "+")
          return this.emit(n.operator === "!" ? "not" : "tonumber", [value]);
        return this.emit("binary", [value, this.const(-1)], n.operator === "-" ? "*" : "^");
      }
      case "UpdateExpression": {
        const place = this.place(n.argument);
        const before = this.emit("tonumber", [place.read()]);
        const after = this.emit("binary", [before, this.const(1)], n.operator[0]);
        place.write(after);
        return n.prefix ? after : before;
      }
      case "AssignmentExpression": {
        const op = n.operator.slice(0, -1);
        const place = n.left.type.endsWith("Pattern") ? null : this.place(n.left);
        const assign = (value: Reg) => (place ? place.write(value) : this.bind(n.left, value, false), value);
        if (!this.snapshot.open && isSwap(n)) {
          const values: Reg[] = n.right.elements.map((e: Node) => this.emit("mov", [this.expr(e)]));
          return (values.forEach((value, at) => this.bind(n.left.elements[at], value, false)), this.const(undefined));
        }
        if (!op) return assign(this.expr(n.right));
        if (["&&", "||", "??"].includes(op)) return this.logical(op, place!.read(), () => assign(this.expr(n.right)));
        return assign(this.emit("binary", [place!.read(), this.expr(n.right)], op));
      }
      case "MemberExpression": {
        if (n.object.meta?.name === "import" && n.property.name === "require")
          return this.const(this.snapshot.realm.__module);
        if (n.isCallee && n.object.v.kind === "arguments") return this.callee();
        // As in AOT.
        if (!n.computed && /^(caller|arguments)$/.test(n.property.name) && isSloppyFunction(n.object, this))
          return this.const(null);
        if (n.object.type === "Super") return this.superMember(n);
        const list = this.lists.get(n.object.v);
        if (list && !n.computed && n.property.name === "length") return this.const(list.length);
        if (list && typeof n.property.value === "number") return list[n.property.value] ?? this.const(undefined);
        return isCountOfKeys(n) ? this.#countKeys(n) : this.member(n, this.optional(n, this.expr(n.object)));
      }
      case "ChainExpression": {
        const outer = this.chainExit;
        const [exit, done] = [(this.chainExit = this.newBlock()), this.newBlock()];
        const result = this.emit("mov", [this.expr(n.expression)]);
        this.jump(done);
        this.block = exit;
        this.emit("const", [], undefined, result);
        this.fallInto(done);
        this.chainExit = outer;
        return result;
      }
      case "CallExpression":
        return this.callExpression(n);
      case "NewExpression": {
        const callee = this.expr(n.callee);
        if (this.#makers.has(n)) this.#makers.set(n, callee);
        const { regs, spread } = this.args(n.arguments);
        this.emit("callable", [callee]);
        return this.emit("new", [callee, this.const(undefined), ...regs], { spread });
      }
      case "YieldExpression": {
        const value = n.argument ? this.expr(n.argument) : this.const(undefined);
        if (!n.delegate) return this.yield(value, n.parent?.type !== "ExpressionStatement");
        if (this.fn.node.async) return this.delegateAsync(value);
        // The test would make each result possibly undefined, and a call hardly gives a generator that has run.
        const wasDone = n.argument.callee ? this.const(false) : this.helper("isFinishedGenerator", value);
        const inner = this.iterate(value, [], item => {
          const sent = this.suspendWith(item);
          this.helper("checkDelegated", this.sentMode, sent);
          this.afterYield(sent);
        });
        return this.helper("delegatedResult", inner, wasDone);
      }
      case "AwaitExpression": {
        const outer = this.#awaitedCall;
        if (n.argument.type === "CallExpression" && this.#sparesPromises) this.#awaitedCall = n.argument;
        const value = this.expr(n.argument);
        this.#awaitedCall = outer;
        return this.await(value);
      }
    }
    return n.type === "ClassExpression" ? this.class(n) : this.unsupported(n.type);
  }
}
