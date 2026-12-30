// Lowering for code that is compiled without the rest of the program. Whatever lies outside is a Link.

import { isSymbolCall, SYMBOL_CALL } from "../constants";
import { RUNS_AGAIN } from "../loader";
import {
  FRAME_KEYS,
  implicitVar,
  isOnlyPeekedAt,
  isSwap,
  NEEDS_SUPER,
  READY,
  VALUE,
  type Args,
  type Reg,
} from "../lower";
import { loaderDeclarations } from "../modules/output";
import { isCountedLoop, OpenLowering, usesTarget } from "../open/lower";
import { QUIET } from "../patterns";
import { positionOfAwait } from "../places";
import { readsQueue } from "../queues";
import { RUNTIME, SYSTEM_NATIVES } from "../runtime";
import {
  AHEAD,
  boundNames,
  contains,
  HIDDEN,
  isFunction,
  needsCell,
  OF_SYMBOL,
  says,
  symbolOfMethod,
  syncedImport,
  valueIn,
  type Fn,
  type Node,
  type PrivateName,
  type Scope,
  type Var,
} from "../scope";
import type { Snapshot } from "../snapshot";
import { reversePostorder, type RegBlock, type RegInstr } from "../ssa";
import { OWN_BODY, SYSTEM_BODY } from "../system";
import { mayBeDeclared, type Struct } from "./annotations";
import { breachIn } from "./breaches";
import { operandsOfCopy } from "./copies";
import { fieldsOf, lowerFields, lowerLiteral } from "./literals";
import type { Loan } from "./loans";
import { expectedName } from "./names";
import { idAt, NO_MODULE, PLAIN, type Callee, type SharedOutline, type TopLevel } from "./outline";
import { passingVariables } from "./passing";
import { DECLARATION, EFFECT, MEMBER, UNRELATED, UNTRIED } from "./prebuilt";
import { mayChange, SEALED_VALUES, sealedMember, unsealed } from "./sealed";
import type { Statement } from "./stores";

/** Something that link.ts gives an address. The first letter of its name is its kind. */
export class Link {
  constructor(public name: string) {}
}
export const HOLE = Symbol("hole");
/** Where the values of a closure and of a cell begin. */
export const [CAPTURES, VARIABLES] = [24, 8];
export const idOf = ({ node }: Fn) => idAt(node.start, node.role ?? PLAIN);

const ofPrelude = (code: string) => new Link("p" + code);
const BUILTINS = new Map<unknown, Link>(
  ["globalThis", "Object.prototype", "Symbol.iterator", "Symbol.dispose", "Symbol.asyncDispose"].map(code => [
    (0, eval)(code),
    ofPrelude(code),
  ]),
);
/** The system library goes on with these, with the functions of Math and with ArrayBuffer.isView if the program replaces them. */
const KEPT_GLOBALS =
  `setTimeout setInterval setImmediate clearTimeout clearInterval clearImmediate queueMicrotask Promise URL
  URLSearchParams AbortController AbortSignal Event EventTarget TextDecoder TextEncoder performance Buffer
  structuredClone`.split(/\s+/);
/** The prelude is compiled meanwhile, for these values and keys. A part that needs another makes that start again. */
export const likelyValues = (system: string, hasSloppyCode: boolean, sealed?: boolean) => [
  ...`__annotations __later __module Object.prototype Map.prototype Set.prototype String.prototype Symbol.iterator
  appendHole badReceiver copyExcept countKeys disposerOf filled firstNames flattened hasOwn hasPrivateField importModule
  leadsOf nextLead swapContext markNamespace imported iterateAsync linkClass nameFunction namesOf newAsyncGenerator newPrivateName optionsIfSeen preparePrivate
  prototypeToExtend readGlobal holderOfGlobal rejectPromise setLiteralPrototype staticKey stepsDirectly storeFor suppress tail takeNothing takeRest
  template throwAbout throwNeedsNewFor throwReferenceError throwTypeError toKey METHODS.adopt METHODS.fail METHODS.finish
  METHODS.sent Symbol.dispose Symbol.asyncDispose REFUSALS REFUSALS[0] NOTHING_LEFT PASSING_PROTOTYPES[0] PASSING_PROTOTYPES[1]`.split(
    /\s+/,
  ),
  // What emit.ts computes in line.
  ..."abs ceil clz32 floor fround imul max min pow round sqrt trunc".split(" ").map(name => "Math." + name),
  "isFinite",
  // A stretch asks these about the properties of a number, and of an array that it has not made.
  "Number.prototype",
  "Array.prototype",
  ...(system ? [...KEPT_GLOBALS, "namespaceOf", "addImporter", "runImporter", "lastSynced"] : []),
  ...(hasSloppyCode ? ["addCallee", "deleteQuietly", "sloppyThis", "storeQuietlyFor"] : []),
  ...(sealed ? [...SEALED_VALUES, "sealBuiltins"] : []),
  ...(system.match(/\$prelude\.\w+|\bMath\.[a-z]\w+|\bArrayBuffer\.isView/g) ?? []).map(code =>
    code.replace("$prelude", "SYSTEM"),
  ),
  ...(system.match(SYMBOL_CALL) ?? []).map(call => OF_SYMBOL + call),
];
export const LOWERED_KEYS = "constructor done length name next prototype return then throw value".split(" ");
/** The members of "$sys" that work on the static heap. A call has to give all of their arguments. */
const OF_RUNTIME: Record<string, string> = {
  callingBack: "calling_back",
  context: "context",
  setContext: "set_context",
  copyOfBytes: "copy_of_bytes",
  copyAsBuffer: "copy_as_buffer",
  takeInput: "take_input",
  discardBytes: "discard_bytes",
  freeBytes: "free_bytes",
  encodePiece: "encode_piece",
  joinBytes: "join_bytes",
  quickHash: "quick_hash",
  joinAscii: "join_ascii",
  joinSpent: "join_spent",
  roomFor: "room_for",
  putChunk: "put_chunk",
  putRange: "put_range",
  moveRange: "move_range",
  plainPairs: "plain_pairs",
  plainHead: "plain_head",
  areUsualBytes: "are_usual_bytes",
  textsOfRecord: "texts_of_record",
  isFieldValue: "is_field_value",
  pendingPromise: "pending_promise",
  tryFulfill: "try_fulfill",
  tryReact: "try_react",
  fieldsOfLines: "fields_of_lines",
  objectOfFields: "object_of_fields",
  readDocument: "read_document",
  fileStatus: "file_status",
  fileContent: "file_content",
  fileLink: "file_link",
  fileRealPath: "file_real_path",
  fileRead: "file_read",
  fileWrite: "file_write",
  callingFromSQL: "calling_from_sql",
  countNative: "count_native",
  targetNews: "target_news",
  registryNews: "registry_news",
  hasLooked: "has_looked",
  referWeakly: "refer_weakly",
  showTarget: "show_target",
  peekAtTarget: "peek_at_target",
  registerTarget: "register_target",
  registeredTarget: "registered_target",
  unregisterTarget: "unregister_target",
  goneTargets: "gone_targets",
  goneLabel: "gone_label",
  takeGoneTarget: "take_gone_target",
  endShowings: "end_showings",
  reviewTargets: "review_targets",
  sqliteValues: "sqlite_values",
  sqliteRows: "sqlite_rows",
  sqliteBind: "sqlite_bind",
  sqliteBindAll: "sqlite_bind_all",
};
function numberOfNative(name: string) {
  if (!SYSTEM_NATIVES.has(name)) throw new Error("this Bun has no native function " + name);
  return SYSTEM_NATIVES.get(name)!;
}
/** What the classes above ask of a snapshot. */
export const standInFor = (script: string, runsScripts = false) =>
  ({
    open: true,
    mixed: true,
    script,
    seesGlobalObject: true,
    runsScripts,
    realm: globalThis,
    prelude: ofPrelude,
    hasGlobal: (name: string) => name in globalThis,
    units: new Map(),
    deadZones: new Map(),
    signatures: { weak: [], expected: new Map() },
  }) as unknown as Snapshot;

/** What the functions of one part share. */
export interface Part {
  outline: SharedOutline;
  /** It is of the system library. */
  isSystem: boolean;
  /** See LIMITS_FROM_DISK. */
  countsLoops?: boolean;
  textOf(n: Node): string;
  /** See ../constants.ts. */
  constants: Map<Var, string>;
  sealed: boolean;
  without: string[];
  snapshot: Snapshot;
  /** Those that have to be compiled. */
  functions: Set<Fn>;
  /** Those that a sealed build may run. */
  statements: Map<Node, Statement>;
  /** For stores.ts: what each closure holds, and the links of the inner variables whose uses the build sees. */
  captures: Map<Fn, Var[]>;
  watched: Map<Var, string>;
  /** For records/: the functions that other parts or the runtime may call, and the links of the variables that those cannot name. */
  exposed: Set<Fn>;
  hidden: Set<string>;
  /** For --no-function-names. */
  hidesNames: boolean;
  /** Bun.deepMatch reads private fields. */
  showsPrivate: boolean;
  /** The program can tell when an object is collected. */
  seesDeaths: boolean;
  /** It may send a stream, which can end when its response is collected. */
  mayUpload: boolean;
  /** It can tell asynchronous contexts apart. */
  hasContexts: boolean;
  /** See ../addresses.ts. */
  addressings: number[];
  loans: Loan[];
  /** The indexes of the annotations that have applied to something, and the complements of those of its directives. */
  applied: Set<number>;
  /** The declared classes that have private members. */
  branded: [position: number, struct: number][];
}

/** Each operand takes room in the frame until the last one is there. */
const MAX_JOINED_SUMS = 11;
/** A shorter sum of constants is rather meant to hide a name. */
const MIN_CONSTANT_SUM = 64;

const [OF_PROGRAM, FOR_NATIVE, OF_BUNS_MODULES] = [0, 1, 2];
/** The statement of the top level that it is in, and its name. */
function topOf(fn: Fn): [Node, string] {
  let top = fn.node;
  while (top.parent?.parent) top = top.parent;
  return [top, (top.id ?? top.declarations?.[0].id)?.name ?? ""];
}
/** For such a name in the system library: whether it is not a module of src/js. */
const standsForNative = (name: string) =>
  !name.startsWith(SYSTEM_BODY) || name.startsWith(OWN_BODY) || name === SYSTEM_BODY + "support";
/** It decides whether a read finds the original of a built-in that the program has replaced. See static_tier/replaced.h. */
function readerOf(fn: Fn, { isSystem, outline }: Part) {
  const [top, name] = topOf(fn);
  if (name.endsWith("ForCaller") || fn.node.id?.name.endsWith("ForCaller")) return OF_PROGRAM;
  if (!isSystem) {
    const isOfLoader = name.startsWith("__") && loaderDeclarations().has(name) && outline.variables.has("__addModule");
    return isOfLoader ? FOR_NATIVE : OF_PROGRAM;
  }
  if (standsForNative(name)) return FOR_NATIVE;
  // A module loads later than in Bun, so what it keeps then has to be the original.
  return fn.node === top || name.endsWith("primordials") ? FOR_NATIVE : OF_BUNS_MODULES;
}

/** It only assigns, or calls a native that does. A catch clause has to be `throw (..., error)`. */
function onlyRestores(n: Node): boolean {
  switch (n.type) {
    case "CatchClause": {
      const [first] = n.body.body;
      if (first?.type !== "ThrowStatement" || n.param?.type !== "Identifier") return false;
      return first.argument.expressions?.at(-1)?.name === n.param.name && onlyRestores(first.argument);
    }
    case "BlockStatement":
      return n.body.every(onlyRestores);
    case "ExpressionStatement":
      return onlyRestores(n.expression);
    case "IfStatement":
      return !n.alternate && [n.test, n.consequent].every(onlyRestores);
    case "SequenceExpression":
      return n.expressions.every(onlyRestores);
    case "AssignmentExpression":
      return [n.left, n.right].every(onlyRestores);
    case "UpdateExpression":
      return onlyRestores(n.argument);
    case "MemberExpression":
      return n.property.type === "PrivateIdentifier" && onlyRestores(n.object);
    case "CallExpression":
      return RESTORERS.has(n.callee.object?.name + "." + n.callee.property?.name) && n.arguments.every(onlyRestores);
  }
  return /^(Identifier|Literal|ThisExpression)$/.test(n.type);
}
const RESTORERS = new Set([
  "$sys.setContext",
  "$sys.addQuietly",
  "$sys.noteHandling",
  "$sys.responseParserStep",
  "$prelude.endMaking",
]);

export class PartLowering extends OpenLowering {
  captured: Var[] = [];
  /** The one that it constructs. */
  struct?: Struct;
  #incoming: Reg[] = [];
  #names = new Map<Reg, string>();
  /** Registers that have a built-in, with its code. */
  #builtins = new Map<Reg, string>();
  /** The closures that use themselves only to read their captures, and only until they return. */
  modestClosures = new Set<Reg>();
  /** As in "a && b", whose result is only "a" if that is no object. */
  falsyMoves?: Set<RegInstr> = undefined;
  /** See `readerOf`. */
  reader: number;

  constructor(
    public part: Part,
    fn: Fn,
  ) {
    super(part.snapshot, { fn, root: {} as any, allocates: !!fn.classNode }, 0);
    part.captures.set(fn, (this.captured = this.captures(fn)));
    this.reader = readerOf(fn, part);
  }
  /** With the fields of flow.ts, so that all have one shape. */
  override newBlock() {
    const { handler, guarded } = this.handling;
    return {
      instrs: [],
      succs: [],
      handler,
      guarded,
      walk: 0,
      id: -1,
      preds: undefined,
      inShortLoop: false,
      isTight: false,
      isCounted: !!this.isInCountedLoop,
      scan: undefined,
    };
  }
  override if(test: Node | Reg, yes?: () => Reg | void, no?: () => Reg | void) {
    if (typeof test !== "number" || !no) return super.if(test, yes, no);
    let arm: RegBlock;
    const result = super.if(test, yes, () => ((arm = this.block), no()));
    const [first] = arm!.instrs;
    if (first.op === "mov" && first.args[0] === test) (this.falsyMoves ??= new Set()).add(first);
    return result;
  }
  protected override isTable() {
    return false;
  }

  /** A function of static_tier/parts.h. */
  runtime(name: string, ...args: Reg[]) {
    return this.emit("runtime", args, name);
  }
  /** An integer that is no value of the program. */
  word(n: number) {
    return this.emit("word", [], n);
  }
  override slot(key: string) {
    return (this.#names.set(this.nextReg, key), super.slot(key));
  }
  override const(value: unknown): Reg {
    if (typeof value === "string") return super.const(value);
    if (value === globalThis && this.part.sealed) this.#builtins.set(this.nextReg, "globalThis");
    return this.emit("const", [], typeof value === "bigint" ? ofPrelude(value + "n") : (BUILTINS.get(value) ?? value));
  }
  override emit(op: string, args: Reg[] = [], x?: any, dst?: Reg): Reg {
    if ((op !== "load" && op !== "store") || typeof x === "number") return super.emit(op, args, x, dst);
    // The classes above name the fields of frames and cells.
    if (x === READY) return this.emit("not", [this.#isHole(this.emit("load", args, VARIABLES))]);
    return super.emit(op, args, args[0] === this.frame ? CAPTURES + 8 * FRAME_KEYS.indexOf(x) : VARIABLES, dst);
  }
  /** A handler sees the registers as they were at the throw. */
  override move(dst: Reg, value: Reg) {
    this.emit("mov", [value], null, dst);
    this.hold(dst);
  }
  protected override get addressings() {
    return this.part.addressings;
  }
  protected override emitHold(r: Reg, slot: number) {
    return this.runtime("hold", r, this.word(slot));
  }
  override unsupported(what: string): Reg {
    throw new Error(`unsupported: ${what}\n  in ${this.fn.name || "<anonymous>"}`);
  }
  override helper(name: string, ...args: Reg[]) {
    if (name === "append" || name === "spreadInto") return this.runtime("append", ...args);
    const result = super.helper(name, ...args);
    if (name.startsWith("throw")) this.end("unreachable", []);
    return result;
  }
  override copy(to: Reg, from: Reg, except: Reg[] = []) {
    const names = except.map(r => this.#names.get(r));
    if (names.length > 64 || names.some(name => !name || /^-?\d/.test(name))) return super.copy(to, from, except);
    const spare =
      this.node.type === "ObjectExpression" ? this.node.properties.findLastIndex((p: Node) => p.key) + 1 : 0;
    this.runtime(
      "spread",
      to,
      from,
      this.const(names.length ? new Link("o" + JSON.stringify(names)) : undefined),
      this.word(Math.min(spare, 8)),
    );
  }
  override invoke(object: Reg, key: string, ...regs: Reg[]) {
    return this.helper("METHODS." + key.slice(HIDDEN.length), object, ...regs);
  }
  override objectLiteral(n: Node): Reg {
    const object = lowerLiteral(this, n) ?? super.objectLiteral(n);
    const last = this.block.instrs.at(-1);
    if (last?.op === "object" && last.dst === object) last.x.isWhole = true;
    return object;
  }
  override classFields(n: Node = this.fn.classNode, object = this.receiver, mayBeOld = false) {
    lowerFields(this, n, object, mayBeOld) || super.classFields(n, object, mayBeOld);
  }
  nameIn(key: Reg) {
    return this.#names.get(key);
  }
  override native(name: string, ...args: Reg[]) {
    if (name === "dyn_instance") args.push(this.word(Math.min(fieldsOf(this.fn.classNode).length, 240)));
    return name === "dyn_member" ? this.emit("member", args) : this.runtime(name.slice("dyn_".length), ...args);
  }
  /** The runtime checks a name that is a constant. */
  override branded(member: Node, object: Reg) {
    const name: PrivateName = member.property.private;
    if (this.isSurelyBranded(member)) return object;
    if (!this.isRepeated(name.classNode)) name.field || this.get(object, this.privateKey(name));
    else if (name.classNode.superClass) super.branded(member, object);
    else this.if(this.isOfEvaluation(object, name), undefined, () => this.throwUnbranded(member));
    return object;
  }
  override privateField(member: Node, object: Reg) {
    return this.get(this.branded(member, object), this.key(member));
  }
  override hasOwnPrivate(object: Reg, key: Reg) {
    return this.helper("hasPrivateField", object, key);
  }
  override isRepeated(n: Node) {
    return n.isRepeated && !this.#isReachedOnce(n, n.implied.fn);
  }
  override callee() {
    return this.#isStatic(this.fn) ? this.closure(this.fn.node) : this.self;
  }
  override callDeclared(f: Reg, v: Var, receiver: Reg, { regs, spread }: Args) {
    return this.emit("call", [f, receiver, ...regs], { spread, known: calleeOf(this.#functionIn(v)!) });
  }

  override get(object: Reg, key: Reg) {
    const [holder, name] = [this.#builtins.get(object), this.#names.get(key)];
    if (this.part.sealed && !this.part.isSystem && name && this.part.outline.replaced.has("." + String(name)))
      this.#atRunTime(String(name));
    const code = holder && name && sealedMember(holder, name);
    if (!code) return this.emit("get", [object, key]);
    this.#builtins.set(this.nextReg, code);
    return this.const(ofPrelude(code));
  }

  // What is evaluated at most once needs no allocation: its captured variables are global, and its functions are in the image.

  runsOnce(fn: Fn): boolean {
    const { node: n, parent } = fn;
    if (!parent) return true;
    if (fn.isSloppy && implicitVar(fn, "arguments")?.refs.some(r => /^.?callee/.test(keyAt(r.node)))) return false;
    const call = n.parent.type === "CallExpression" && !n.id && n.parent;
    const isWrapped = () =>
      this.part.outline.wrappers.has(call.callee.name) &&
      !call.callee.v.fn.parent &&
      !n.body.body?.some((s: Node) => s.expression?.value === RUNS_AGAIN);
    return (n.runsOnce ??=
      !!call &&
      (call.callee === n ? !this.#watchesForDeath(fn) && !readsQueue(fn) : isWrapped()) &&
      this.#isReachedOnce(n, parent));
  }
  /** Whether it gives a captured variable to a `WeakRef` or a registry. The value of a global one would never die. */
  #watchesForDeath(fn: Fn) {
    const isTarget = ({ node }: Var["refs"][0]) => {
      const { callee, arguments: given } = node.parent ?? {};
      return given?.[0] === node && (callee.name === "WeakRef" || callee.property?.name === "register");
    };
    return this.seesDeaths && fn.scope.vars.values().some(v => v.captured && v.refs.some(isTarget));
  }
  #isReachedOnce(n: Node, fn: Fn): boolean {
    if (!this.runsOnce(fn)) return false;
    while (n !== fn.node && !/^(For|While|DoWhile)/.test(n.type)) n = n.parent;
    return n === fn.node;
  }
  #isPassing = (v: Var): boolean => {
    const { node: n } = v.fn;
    // The build of a sealed program finds more of the changes to what is in a global variable.
    if (this.part.sealed) return false;
    if (n.parent?.callee !== n || this.part.isSystem || this.part.addressings.length || !this.runsOnce(v.fn))
      return false;
    return (n.passing ??= passingVariables(v.fn, fn => this.#isReachedOnce(fn.node, v.fn) && !this.runsOnce(fn))).has(
      v,
    );
  };
  #isStatic = (fn: Fn) =>
    !fn.parent ||
    (fn.node.isStatic ??= this.#isReachedOnce(fn.node, fn.parent) && !fn.free.values().some(this.#isPassing));
  #topLevel(v: Var): TopLevel | undefined {
    return !v.fn.parent && v.scope === v.fn.scope ? this.part.outline.variables.get(v.name) : undefined;
  }
  override keepsFunction(v: Var) {
    return !v.reassigned || this.#topLevel(v)?.kind === "function";
  }
  #constantIn = (v: Var) => {
    const top = this.#topLevel(v);
    return top?.kind === "constant" ? top.value : undefined;
  };
  /** The function that a variable has whenever it can be read. */
  #functionIn(v: Var): Fn | undefined {
    if (v.kind === "self") return v.fn;
    return v.reassigned || (v.early && v.kind === "var") ? undefined : v.value?.fn;
  }
  #isConstant(v: Var) {
    const fn = this.#functionIn(v);
    return !!fn && !this.#isChecked(v) && this.#isStatic(fn);
  }
  #isChecked = (v: Var) => v.early && v.kind !== "var" && v.kind !== "function" && !this.#isOfLibrary(v);
  /** No module of the system library uses a variable of its top level too early. */
  #isOfLibrary({ fn, scope }: Var) {
    return this.part.isSystem && scope === fn.scope && !!fn.parent && !fn.parent.parent && this.runsOnce(fn);
  }
  #spelled(constant: string) {
    return (this.#lastSpelled = this.const(isSymbolCall(constant) ? ofPrelude(OF_SYMBOL + constant) : +constant));
  }
  #lastSpelled?: Reg;
  override isPlainKey(key: Reg) {
    return key === this.#lastSpelled;
  }
  override isGlobal(v: Var & { isGlobal?: boolean }) {
    return (v.isGlobal ??=
      !!this.#topLevel(v) ||
      this.#isConstant(v) ||
      (v.captured && this.#isReachedOnce(v.scope.node, v.fn) && !this.#isPassing(v)));
  }
  override global() {
    return undefined;
  }

  // Variables

  override holder(v: Var): Reg {
    if (!this.owns(v)) return this.emit("load", [this.self], CAPTURES + 8 * this.captured.indexOf(v));
    return (v.reassigned || v.early) && !needsCell(v) ? this.emit("mov", [this.reg(v)]) : this.reg(v);
  }
  /** A base and an offset, unless it is in a register or a closure. */
  #storage(v: Var): [Reg, number] | undefined {
    const top = this.#topLevel(v);
    const at = (name: string): [Reg, number] => {
      if (!top || top.onlyIn !== undefined) this.part.hidden.add(name);
      if (!top && this.#isWatched(v)) this.part.watched.set(v, name);
      return [this.const(new Link(name)), 0];
    };
    if (top?.kind === "lazy") return at("G" + top.id);
    if (top?.kind === "variable") {
      const name = top.storedAs ?? v.name;
      return at(top.initial ? "F" + top.initial : (top.isChecked || this.#isWatched(v) ? "G" : "g") + name);
    }
    if (this.isGlobal(v))
      return at(
        (this.#isChecked(v) || this.#isWatched(v) ? "G" : "g") +
          `${v.name} ${v.scope.node.start} ${v.scope.node.end - v.scope.node.start} ${v.scope.node.type} ${v.scope.vars.get(`%parameter ${v.name}`) === v ? 2 : +(v.scope === v.fn.scope)}`,
      );
    if (v.record) return [this.holder(v.record), VARIABLES + 8 * v.position!];
    if (needsCell(v)) return [this.holder(v), VARIABLES];
  }
  #isHole(value: Reg) {
    return this.emit("seq", [value, this.const(HOLE)]);
  }
  override newCell(v: Var, key: string, value: Reg) {
    this.move(this.reg(v), this.runtime("cell", key === VALUE ? value : this.const(HOLE)));
  }
  override enter(scope: Scope) {
    const locals = [...scope.vars.values()].filter(v => !this.isGlobal(v));
    for (const [record, vars] of scope.records ? Map.groupBy(locals, v => v.record) : [])
      if (record) this.move(this.reg(record), this.runtime("record", this.word(vars.at(-1)!.position! + 1)));
    for (const v of locals) {
      this.initialized.delete(v);
      if (v.record)
        this.#isChecked(v) && this.emit("poke", [this.reg(v.record), this.const(HOLE)], VARIABLES + 8 * v.position!);
      else if (v.early && needsCell(v)) this.newCell(v, this.#isChecked(v) ? READY : VALUE, this.const(undefined));
      else if (v.early) this.move(this.reg(v), this.const(undefined));
    }
  }
  override initialize(v: Var, value: Reg) {
    this.initialized.add(v);
    if (this.#isConstant(v) || this.part.constants.has(v)) return;
    if (!this.isGlobal(v) && !v.record && needsCell(v) && !v.early) return this.newCell(v, VALUE, value);
    this.#assign(v, value);
  }
  #assign(v: Var, value: Reg, wasRead = false) {
    const at = this.#storage(v);
    if (this.#isWatched(v)) {
      const top = this.#topLevel(v);
      const owner = top?.kind === "lazy" ? 2 * (top.takes ? NO_MODULE : this.#module) + 1 : 2 * this.#module;
      if (top?.kind === "lazy" && top.takes === "state") this.runtime("at_run_time", at![0]);
      if (!this.#isState(v)) return void this.runtime("declare", at![0], value, this.word(owner));
      if (!wasRead) this.runtime("at_run_time", at![0]);
    }
    at ? this.emit("store", [at[0], value], at[1]) : this.move(this.reg(v), value);
  }
  #uninitialized(id: Node) {
    const { node } = this;
    if (id.v?.kind === "this") return void this.helper("throwReferenceError", this.const(NEEDS_SUPER));
    if (id.end) this.node = id;
    this.runtime("uninitialized");
    this.end("unreachable", []);
    this.node = node;
  }
  override read(id: Node): Reg {
    if (id.v && id.v === this.#unlisted?.v) {
      const { given, regs } = this.#unlisted!;
      const list = this.runtime("listed", given, this.word(0), ...regs);
      if (id.v.kind === "arguments") this.#revealIfDisturbed(list);
      return (this.move(given, list), list);
    }
    const v: Var | undefined = id.v;
    if (!v) {
      if (/^(undefined|NaN|Infinity)$/.test(id.name)) return this.const((globalThis as any)[id.name]);
      const member = id.name === "__module" && !this.fn.parent && id.parent.parent.property?.name;
      if (member ? mayChange(id.parent.arguments?.[0]?.value, member) : /^(__module|require)$/.test(id.name))
        this.#noteRequire();
      if (/^__(module|later|annotations|evalIn)$/.test(id.name)) return this.const(ofPrelude(id.name));
      if (this.part.isSystem && KEPT_GLOBALS.includes(id.name)) return this.const(ofPrelude(id.name));
      if (this.part.sealed && !this.part.isSystem && (isOfProcess(id) || this.#isReplaced(id)))
        this.#atRunTime(id.name);
      return id.name === "require" ? this.const(ofPrelude("__module")) : super.read(id);
    }
    if (v.kind === "this") this.checkSuper(true);
    if (this.part.constants.has(v)) return this.#spelled(this.part.constants.get(v)!);
    const top = this.#topLevel(v);
    const { parent, node } = this.fn;
    const runsInOrder = !parent || (!parent.parent && (node.static || node.type === "StaticBlock"));
    if (top && runsInOrder && id.start < top.at && (!parent || node.parent.end < top.at)) {
      if (top.isLexical) this.#uninitialized(id);
      if (top.kind !== "variable") return this.const(undefined);
    }
    if (top?.kind === "constant") return this.const(top.value);
    if (top?.kind === "function" && this.#isWatched(v)) this.#noteFunction(id, top.callee.id, top.module);
    const named: Var | undefined = v.kind === "self" ? v.fn.node.parent?.id?.v : undefined;
    const itself = named && this.#topLevel(named);
    if (itself?.kind === "function" && this.#isWatched(named!)) this.#noteFunction(id, itself.callee.id, itself.module);
    if (top?.kind === "function") return this.const(new Link("f" + top.callee.id));
    if (top?.kind === "module")
      return this.runtime("closure1", this.const(new Link("qmodule_wrapper 1 0")), this.const(top.number));
    if (top?.kind === "lazy") return this.emit("lazy", [this.#storage(v)![0]], top.id);
    if (this.#isConstant(v)) return this.closure(this.#functionIn(v)!.node);
    const at = this.#storage(v);
    const isAhead = v.kind === "param" || (!at && this.#isChecked(v) && id.start < v.ready);
    if (isAhead && this.owns(v) && !this.initialized.has(v)) this.#uninitialized(id);
    if (!at) return this.holder(v);
    if (top?.initial && this.#isWatched(v)) this.runtime("at_run_time", at[0]);
    const value = this.#isWatched(v)
      ? this.emit("lazy", [at[0]], (top?.isChecked ?? this.#isChecked(v)) ? "checked_variable" : "variable")
      : this.emit("load", [at[0]], at[1]);
    if (top?.isUndeclared) {
      const absent = () =>
        id.parent?.operator === "typeof"
          ? this.const(undefined)
          : this.helper("throwReferenceError", this.const(`${v.name} is not defined`));
      return this.if(this.#isHole(value), absent, () => value);
    }
    if (top?.isChecked ?? this.#isChecked(v)) this.if(this.#isHole(value), () => this.#uninitialized(id));
    if (top?.isUnread && !id.written) {
      const name = top.storedAs ?? v.name;
      const first = () => (this.helper("runImporter", this.const(name)), this.emit("load", [at[0]], at[1]));
      return this.if(this.is(value, "undefined"), first, () => value);
    }
    return value;
  }
  override write(id: Node, value: Reg): unknown {
    const v: Var | undefined = id.v;
    if (!v) return super.write(id, value);
    const top = this.#topLevel(v);
    if (top?.kind === "lazy" && this.fn.node.isLazy) return this.#assign(v, value);
    if (top?.kind === "variable" && top.isUndeclared) return this.#assign(v, value);
    if (top?.kind === "variable" && !top.isLexical && !top.isAssigned) return this.#assign(v, value);
    this.read(id);
    if (top?.isConst ?? /^(const|self|(await )?using)$/.test(v.kind))
      return this.helper("throwTypeError", this.const("Attempted to assign to readonly property."));
    this.#assign(v, value, true);
  }
  override typeofOperand(n: Node) {
    if (this.part.sealed && n.type === "Identifier" && !n.v && !this.part.isSystem && isOfProcess(n))
      this.#atRunTime(n.name);
    return n.name === "__annotations" ? this.expr(n) : super.typeofOperand(n);
  }

  // Functions

  override closure({ fn }: Node): Reg {
    const fits = (count: number) => CAPTURES + 8 * count <= RUNTIME.MAX_SMALL;
    if (!fits(fn.free.size) && !fits(this.captures(fn).length))
      throw new Error(`unsupported: this many captured variables in ${fn.name || "a function"}`);
    this.part.functions.add(fn);
    if (this.#isStatic(fn)) return this.const(new Link("f" + idOf(fn)));
    const made = this.emit(
      "closure",
      this.captures(fn).map(v => this.holder(v)),
      idOf(fn),
    );
    const { type, async, generator } = fn.node;
    const isPlain = type === "FunctionDeclaration" || fn.node.parent?.type === "CallExpression";
    const isUnseen = type === "ArrowFunctionExpression" || (isPlain && !fn.isSloppy);
    if (isUnseen && !async && !generator && !fn.self) this.modestClosures.add(made);
    return made;
  }
  /** The next call overwrites what the caller has left in memory. */
  override bindThis() {
    const { fn } = this;
    const params: Node[] = fn.node.params ?? [];
    const all = implicitVar(fn, "arguments");
    const isPeeked =
      !!all?.refs.length &&
      !all.captured &&
      params.at(-1)?.type !== "RestElement" &&
      all.refs.every(({ node }) => isOnlyPeekedAt(node) && /^(\d|length)$/.test(keyAt(node)));
    for (const [key, refs] of Map.groupBy(isPeeked ? all.refs : [], r => keyAt(r.node))) {
      const value = key === "length" ? this.emit("count") : this.emit("argument", [], +key);
      for (const { node } of refs) (this.#peeked ??= new Map()).set(node.parent, value);
    }
    const rest = params.at(-1)?.type === "RestElement" && params.at(-1);
    // With so many parameters there is usually a list anyway, and it is quicker to read an element from that.
    const readsList = params.length > 4 && all?.refs.some(({ node }) => node.parent?.computed);
    const list = all?.refs.length
      ? !isPeeked && !rest && !readsList && all
      : params.length <= 4 && rest && rest.argument.v;
    if (list && !fn.node.async && !fn.node.generator && isOnlyPassedOn(list, rest ? rest.start : 0)) {
      const from = rest ? params.length - 1 : 0;
      this.#incoming = Array.from({ length: Math.max(params.length, 4) }, (_, n) => this.emit("argument", [], n));
      const regs = [0, 1, 2, 3].map(n => this.#incoming[from + n] ?? this.const(undefined));
      this.#unlisted = { v: list, given: this.emit("many", [], from), regs };
    } else if (all?.refs.length && !isPeeked)
      this.#incoming = [...params.map((_, n) => this.emit("argument", [], n)), this.emit("rest", [], 0)];
    else this.#incoming = params.map((p, n) => this.emit(p === rest ? "rest" : "argument", [], n));
    if (fn.classNode)
      this.if(this.is(this.emit("target"), "undefined"), () =>
        this.helper("throwNeedsNewFor", this.const(fn.classNode.id && !this.part.hidesNames ? fn.name : "")),
      );
    this.receiver = this.checkThis();
    if (this.#coerces) {
      const given = this.receiver;
      this.receiver = this.if(
        this.is(given, "%object"),
        () => given,
        () => this.helper("sloppyThis", given),
      );
    }
    super.bindThis();
    // Only a flag keeps it from being read before `super()`, and the audit does not follow flags.
    const bound = this.superDone === undefined ? undefined : implicitVar(this.fn, "this");
    if (bound && !bound.record) this.move(this.reg(bound), this.const(undefined));
  }
  protected checkThis() {
    return this.receiver;
  }
  /** The values of `arguments.length` and `arguments[0]`, in a function that needs no more of it. */
  #peeked?: Map<Node, Reg>;
  /** Arguments that are no list yet. `given` is their number, and then that list. */
  #unlisted?: { v: Var; given: Reg; regs: Reg[] };
  #readUnlisted(n: Node) {
    const { v, given, regs } = this.#unlisted!;
    if (!n.computed)
      return this.if(
        this.is(given, "number"),
        () => given,
        () => this.get(given, this.const("length")),
      );
    const key = this.expr(n.property);
    const found = this.runtime("argument_at", given, key, ...regs);
    return this.if(
      this.#isHole(found),
      () =>
        v.kind === "arguments" && !isCounter(n.property)
          ? this.#getArgument(v, this.read(n.object), key)
          : this.get(this.read(n.object), key),
      () => found,
    );
  }
  /** Once arrays have been changed, the one that stands for `arguments` becomes a real one. */
  #revealIfDisturbed(list: Reg) {
    const reveal = () => void this.if(this.is(list, "%array"), () => void this.runtime("arguments", list));
    this.if(this.emit("undisturbed"), undefined, reveal);
  }
  /** A name that it lacks could be a method of arrays, so it is read from a real copy. Loops rely on the array staying one. */
  #getArgument(holder: Var, object: Reg, key: Reg) {
    const isOwn = () =>
      holder.reassigned ? this.emit("seq", [object, this.read({ v: argumentsIn(holder) })]) : this.const(true);
    const isStandIn = this.logical("&&", this.emit("not", [this.is(key, "number")]), () =>
      this.logical("&&", this.is(object, "%array"), isOwn),
    );
    // The conversion may change an element.
    const name = this.if(
      isStandIn,
      () => this.helper("toKey", key, this.const("string")),
      () => key,
    );
    const real = this.if(
      this.logical("&&", isStandIn, () => this.emit("not", [this.helper("hasOwn", object, name)])),
      () => this.argumentsObject({ regs: [this.helper("tail", object, this.const(0))], spread: true }),
      () => object,
    );
    return this.get(real, name);
  }
  override member(n: Node, object: Reg) {
    const holder: Var | undefined = n.computed && typeof n.property.value !== "number" ? n.object.v : undefined;
    const all = holder && argumentsIn(holder);
    return all && (!holder.reassigned || all.fn === this.fn) && !isCounter(n.property)
      ? this.#getArgument(holder, object, this.key(n))
      : super.member(n, object);
  }
  protected override listArguments(v: Var) {
    // Those methods are slower on a real one.
    const isResized = ({ node }: Var["refs"][0], method = node.parent?.callee?.object) =>
      /splice|shift|pop|push/i.test((method?.property ?? method)?.name);
    if (!v.reassigned && !v.refs.some(r => isResized(r))) this.#revealIfDisturbed(this.read({ v }));
  }
  /** `f(a, ...list)`, `f.apply(self, list)` or `slice.call(list, 1)`. */
  #forward({ callee, arguments: args }: Node) {
    const { given, regs } = this.#unlisted!;
    const object = callee.object ? this.expr(callee.object) : this.const(undefined);
    const method = this.#invokerOf(callee) ?? (callee.object ? this.member(callee, object) : this.expr(callee));
    const how = args.at(-1).type === "SpreadElement" ? "spread" : callee.property.name;
    const first: Reg[] = how === "spread" ? args.slice(0, -1).map((a: Node) => this.expr(a)) : [];
    const [f, self] = how === "apply" ? [object, this.expr(args[0])] : [method, object];
    const [result, done, other] = [this.nextReg++, this.newBlock(), this.newBlock()];
    const require = (test: Reg) => this.if(test, undefined, () => this.jump(other));
    const isBuiltin = (value: Reg, code: string) => this.emit("seq", [value, this.const(ofPrelude(code))]);
    require(this.is(given, "number"));
    if (how !== "spread") require(isBuiltin(method, "Function.prototype." + how));
    require(how === "apply" ? this.is(f, "function") : this.emit("undisturbed"));
    if (how === "call") {
      require(isBuiltin(object, "Array.prototype.slice"));
      this.move(result, this.runtime("listed", given, this.word(args[1]?.value ?? 0), ...regs));
    } else {
      if (first.length) require(this.emit("le", [given, this.const(4 - first.length)]));
      const operands = [f, self, ...[...first, ...regs].slice(0, 4), given];
      this.move(result, this.emit("call", operands, { spread: false, isCounted: true, more: first.length }));
    }
    this.jump(done);
    this.block = other;
    const all = (): Args => {
      if (how === "apply") return { regs: [self, this.expr(args[1])], spread: false };
      if (!first.length) return this.args(args);
      const [list, rest] = [this.emit("array", first), this.expr(args.at(-1).argument)];
      return (this.quoting(args.at(-1), () => this.runtime("append", list, rest)), { regs: [list], spread: true });
    };
    this.move(result, this.call(method, object, all()));
    this.fallInto(done);
    return result;
  }
  override args(nodes: Node[]): Args {
    const [n, call] = [nodes[0], nodes[0]?.parent];
    const isAlone = nodes.length === 1 && n?.type === "SpreadElement" && call?.arguments === nodes && forwardedBy(call);
    if (!isAlone || call.callee.object?.name === "$sys") return super.args(nodes);
    const source = this.expr(n.argument);
    return { regs: [this.quoting(n, () => this.runtime("spread_alone", source))], spread: true };
  }
  #coerces = false;
  override coerceThis() {
    this.#coerces = true;
  }
  override parameters() {
    const { fn } = this;
    if (fn.node.isLazy) {
      const at = this.const(new Link("G" + idOf(fn)));
      const value = this.part.sealed ? this.emit("lazy", [at], "reveal") : this.emit("load", [at], 0);
      this.if(this.#isHole(value), undefined, () => this.end("ret", [value]));
      const [module, step] = fn.node.after ?? [];
      if (module)
        this.if(this.emit("reached", [this.const(new Link("m" + module))], step), undefined, () =>
          this.end("ret", [this.part.sealed ? this.runtime("at_run_time", at) : this.const(undefined)]),
        );
    }
    if (this.part.sealed && says(fn.node, "use run time")) this.#atRunTime("<directive>");
    if (implicitVar(fn, "arguments")?.refs.length && !this.#peeked && !this.#unlisted)
      return super.parameters({ regs: this.#incoming.slice(-1), spread: true }, this.#incoming);
    fn.node.params.forEach((p: Node, n: number) => {
      if (p.type !== "RestElement") this.bind(p, this.#incoming[n], true);
      else if (!this.#unlisted) this.bind(p.argument, this.#incoming[n], true);
    });
    if (this.#unlisted) for (const r of [this.#unlisted.given, ...this.#unlisted.regs]) this.holdValue(r);
  }
  protected override argumentIn(_list: Reg, index: number) {
    return this.#incoming[index];
  }
  override topLevel() {
    if (this.part.sealed && !this.part.isSystem)
      this.helper("sealBuiltins", this.const(process.env.BUN_STATIC_FUNCTION_TEXT ?? ""), this.const(unsealed.join()));
    this.statements(this.fn.node.run, { ...this.fn.scope, functions: [] });
    if (!this.fn.node.async) return;
    // To a stack trace, the next part is the same top level.
    const outer = this.placer.fixed;
    this.placer.fixed = 0;
    this.#step(this.fn.node, UNTRIED, () => this.helper("runParts"));
    this.placer.fixed = outer;
  }
  override statements(list: Node[], scope: Scope) {
    const isOfModule = this.part.sealed && !this.#isInStep && (!this.fn.parent || this.fn.node.module);
    const at = isOfModule ? list.findIndex(s => s.kind?.includes("using")) : -1;
    if (at < 0) return super.statements(list, scope);
    // All that follows a resource is inside of its scope, so that is one step.
    super.statements(list.slice(0, at), scope);
    const functions = scope.functions.filter(f => !at || f.createdAt >= list[at - 1].start);
    this.#step(list[at], UNTRIED, () => super.statements(list.slice(at), { ...scope, functions }));
    for (const n of list.slice(at))
      (this.#checkSeal(n), this.part.statements.set(n, this.part.statements.get(list[at])!));
  }
  #checkSeal(n: Node) {
    const breach = !this.fn.parent && !this.part.isSystem && breachIn(n);
    if (breach) throw new Error(`the program changes ${breach}, which --sealed does not allow`);
  }
  isInCountedLoop = false;
  override statement(n: Node, labels?: string[]) {
    // With nothing in front of it, its head may become that of an outer loop too.
    if (
      this.part.countsLoops &&
      !this.isInCountedLoop &&
      isCountedLoop(n) &&
      (n.init || n.right || this.block?.instrs.length)
    ) {
      this.isInCountedLoop = true;
      this.statement(n, labels);
      return void (this.isInCountedLoop = false);
    }
    if (n.type === "Progress") return void this.emit("reach", [this.const(new Link("m" + n.after[0]))], n.after[1]);
    const { parent, node } = this.fn;
    const isOfModule = !this.#isInStep && (!parent || (node.module && n !== node.body));
    if (this.part.sealed && isOfModule && !n.directive && !isFunction(n)) {
      this.#checkSeal(n);
      const { callee } = n.expression ?? {};
      if (!callee?.v || this.#topLevel(callee.v)?.kind !== "module")
        return this.#step(n, this.#kindOfStep(n), () => this.statement(n, labels));
      this.runtime("end_step", this.word(this.#module));
    }
    const operands = operandsOfCopy(n, this.fn)?.map(operand => (operand ? this.expr(operand) : this.const(0)));
    if (operands)
      return void this.if(this.runtime("copy_elements", ...operands), undefined, () => void super.statement(n, labels));
    super.statement(n, labels);
  }

  // With --sealed, the build runs the statements of modules. See prebuilt.ts.

  #isInStep = false;
  #stored?: Node;
  /** Reads a variable that is never set, which a step cannot do during the build. */
  #atRunTime = (name: string) => this.emit("lazy", [this.const(new Link(`G${name} of the process`))], "variable");
  /** The program may have replaced any member of a built-in module. That does not affect a named import. */
  #noteRequire() {
    if (this.part.sealed && !this.part.isSystem && !this.fn.node.isLazy) this.#atRunTime("require");
  }
  #isReplaced(id: Node) {
    const { replaced } = this.part.outline;
    const n = /^(globalThis|global|self)$/.test(id.name) && id.parent?.object === id ? id.parent : id;
    const { name } = n.property ?? n;
    if (name === "Reflect" && maySeePolyfill(n)) return true;
    if (n.parent?.operator === "in" && n.parent.right === n && replaced.has(`${name}.${n.parent.left.value}`))
      return true;
    return replaced.has(name) || (n.parent?.object === n && replaced.has(`${name}.${n.parent.property.name}`));
  }
  /** A function is an object too. Inside of another, just passing it on is too common to be watched. */
  #noteFunction(n: Node, id: number, module = 0) {
    const { type, callee, object, property } = n.parent ?? {};
    const { parent, node } = this.fn;
    if (callee === n && type !== "NewExpression") return;
    if (object === n && /^(call|apply|bind)$/.test(property.name)) return;
    if (callee !== n && object !== n && parent && !node.module && !node.isLazy) return;
    const flag = () => this.const(new Link("G<function> of the process"));
    this.if(
      this.#isHole(this.emit("load", [flag()], 0)),
      () => void this.runtime("use_function", flag(), this.const(new Link("f" + id)), this.word(module)),
    );
  }
  /** A variable whose address stands for a place in the source. */
  #mark = (n: Node, name: string) => new Link(`g${name} ${idAt(n.start, n.role ?? PLAIN)} step`);
  #step(n: Node, kind: number, run: () => void) {
    if (!this.part.sealed) return run();
    const target = n.declarations?.[0].id ?? n.id ?? n.expression?.left;
    const name = (target && boundNames(target)[0]?.name) ?? this.fn.node.shownName ?? "<statement>";
    this.#isInStep = true;
    this.#stored = kind === MEMBER ? n.expression.left : undefined;
    const mark = this.#mark(n, name);
    // The body of a wrapper may run at any time.
    this.part.statements.set(n, [mark.name, this.#isWrapped(n) ? NO_MODULE : this.#module]);
    this.if(this.runtime("step", this.const(mark), this.word(kind), this.word(this.#module)), () => void run());
    this.#isInStep = false;
  }
  /** The build has to see all that the statement changes, and a function in it is only made once. */
  protected override noteStore(target: Node, object: Reg) {
    const { parent } = target;
    if (target !== this.#stored) return;
    if (target.property.name === "prototype" || contains(parent, ({ type }) => /Function|Class/.test(type))) return;
    if (!contains(target.object, ({ type }) => !/^(Member|Identifier|Literal)/.test(type)))
      this.runtime("note_store", object);
  }
  #isWrapped(n: Node) {
    return this.part.outline.wrappers.has(n.declarations?.[0].init?.callee?.name);
  }
  #kindOfStep(n: Node) {
    const { parent, node, scope } = this.fn;
    const { operator, left, callee } = n.expression ?? {};
    if (this.part.isSystem || callee?.name === "__later") return callee ? UNRELATED : DECLARATION;
    if ((callee && syncedImport(n.expression)) || n.label?.name === AHEAD) return UNRELATED;
    if (node.async || n.kind?.includes("using") || (parent && scope.vars.values().some(v => v.refs.length)))
      return UNTRIED;
    if (n.declarations && !n.declarations[0].init) return UNRELATED;
    // The body of a CommonJS module is all effects.
    if (this.#isWrapped(n)) return UNRELATED;
    if (/Declaration$/.test(n.type) || /^__export/.test(callee?.name)) return DECLARATION;
    if (operator === "=" && boundNames(left).length && boundNames(left).every(id => id.v)) return DECLARATION;
    if (!parent) return UNTRIED;
    let root = operator === "=" && left;
    while (root.object) root = root.object;
    return root.v && (this.#topLevel(root.v)?.kind === "function" || this.#isWatched(root.v)) ? MEMBER : EFFECT;
  }
  get #module(): number {
    const { node } = outermost(this.fn);
    return node.module ?? node.after?.[0] ?? 0;
  }
  /** The build has to see each use of it. The caches of the bundler's helpers and namespaces are the same at any time. */
  #isWatched(v: Var) {
    if (!this.part.sealed || this.part.isSystem || v.name.startsWith("%") || !this.isGlobal(v)) return false;
    const top = this.#topLevel(v);
    if (top)
      return !/^__(toESMCache|moduleCache|rawTemplates)/.test(v.name) && !("takes" in top && top.takes === "exports");
    const { node } = outermost(v.fn);
    return !!node.module || !this.part.outline.wrappers.has(node.parent?.callee?.name);
  }
  #isState(v: Var) {
    const top = this.#topLevel(v);
    return top ? top.kind === "variable" && top.isAssigned : v.reassigned;
  }

  /** From its first string on, a row of additions makes one string, and none for the steps between. */
  #joinedSum(n: Node): Reg | undefined {
    const isText = (e: Node) => typeof e.value === "string" || e.type === "TemplateLiteral";
    const isSum = (e: Node) => e.type === "BinaryExpression" && e.operator === "+";
    const sums: Node[] = [];
    for (let e = n; isSum(e) && sums.length < MAX_JOINED_SUMS; e = e.left) sums.unshift(e);
    while (sums.length && !isText(sums[0].left) && !isText(sums[0].right)) sums.shift();
    if (sums.length < 2 || this.part.without.includes("idioms")) return;
    const textOf = (e: Node, value: Reg) => (isText(e) ? value : this.emit("tostring", [value], "+"));
    const pieces = [this.expr(sums[0].left)];
    for (const sum of sums) {
      const value = this.expr(sum.right);
      this.node = sum;
      // Both operands of an addition are evaluated before either is converted.
      if (sum === sums[0]) pieces[0] = textOf(sum.left, pieces[0]);
      pieces.push(textOf(sum.right, value));
    }
    return this.emit("concat", pieces, "+");
  }
  /** The left operands of a sum that is no constant. Each would go through all of its own again. */
  #triedSums?: Set<Node>;
  /** As a long text is written on several lines. */
  #constantSum(sum: Node): Reg | undefined {
    if (this.#triedSums?.has(sum)) return;
    const textOf = (e: Node) => (e.quasis?.length === 1 ? e.quasis[0].value.cooked : e.value);
    let [n, text] = [sum, ""];
    for (; n.type === "BinaryExpression" && n.operator === "+" && typeof textOf(n.right) === "string"; n = n.left)
      text = textOf(n.right) + text;
    if (typeof textOf(n) === "string" && !this.part.without.includes("sums"))
      if ((text = textOf(n) + text).length >= MIN_CONSTANT_SUM && !text.includes(HIDDEN)) return this.const(text);
    while (sum !== n && (sum = sum.left) !== n) (this.#triedSums ??= new Set()).add(sum);
  }
  override binaryExpression(n: Node): Reg {
    if (n.operator === "+") return this.#constantSum(n) ?? this.#joinedSum(n) ?? super.binaryExpression(n);
    // As a minifier writes it.
    if (n.left.operator !== "typeof" || valueIn(n.right) !== "u" || !/^[<>]$/.test(n.operator))
      return super.binaryExpression(n);
    const isUndefined = this.is(this.typeofOperand(n.left.argument), "undefined");
    return n.operator === ">" ? isUndefined : this.emit("not", [isUndefined]);
  }
  #isKept({ object, property, computed }: Node) {
    if (!this.part.isSystem || !object || computed) return false;
    if (object.name === "Math") return /^[a-z]/.test(property.name);
    return object.name === "ArrayBuffer" && property.name === "isView";
  }
  /** As Bun's `$call` and `$apply`, the system library's do not ask the function. One of node:vm would get objects of this realm. */
  #invokerOf({ object, property, computed }: Node) {
    if (!this.part.isSystem || computed || property?.type !== "Identifier") return;
    if (/^(call|apply)$/.test(property.name) && object.name !== "Reflect")
      return this.const(ofPrelude("Function.prototype." + property.name));
  }
  override callExpression(n: Node): Reg {
    const { callee } = n;
    if (this.#isKept(callee) || (this.part.isSystem && callee.object?.name === "$prelude"))
      return this.call(this.expr(callee), this.const(undefined), this.args(n.arguments));
    if (this.part.isSystem && callee.object?.name === "$sys") {
      const { name } = callee.property;
      if (name === "isWithout") return this.const(this.part.without.includes(n.arguments[0].value));
      if (OF_RUNTIME[name]?.startsWith("file_") && this.part.without.includes("paths")) return this.const(undefined);
      if (name in OF_RUNTIME) return this.runtime(OF_RUNTIME[name], ...this.args(n.arguments).regs);
      const { regs, spread } = this.args(n.arguments);
      const number = numberOfNative(name);
      return spread ? this.runtime("native", this.word(number), regs[0]) : this.emit("native", regs, number);
    }
    if (this.#unlisted && forwardedBy(n)?.v === this.#unlisted.v) return this.#forward(n);
    const v: Var | undefined = callee.type === "Identifier" ? callee.v : undefined;
    const [top, fn] = [v && this.#topLevel(v), v ? this.#functionIn(v) : isFunction(callee) && callee.fn];
    if (top?.kind === "module" && !n.arguments.length)
      return top.number ? this.runtime("module", this.word(top.number)) : this.const(undefined);
    const known = top?.kind === "function" && (this.fn.parent || n.start > top.at) ? top.callee : fn && calleeOf(fn);
    if (known) {
      const [f, { regs, spread }] = [this.expr(callee), this.args(n.arguments)];
      return this.emit("call", [f, this.const(undefined), ...regs], { spread, known });
    }
    if (callee.type === "Identifier")
      return this.call(this.optional(n, this.expr(callee)), this.const(undefined), this.args(n.arguments));
    const invoker = this.#invokerOf(callee);
    if (invoker !== undefined) {
      const f = this.optional(callee, this.expr(callee.object));
      const { regs, spread } = this.args(n.arguments);
      return callee.property.name === "call" && !spread && regs.length
        ? this.call(f, regs[0], { regs: regs.slice(1), spread })
        : this.call(invoker, f, { regs, spread });
    }
    if (callee.property?.name !== "call" || callee.object.type === "Super") return super.callExpression(n);
    const object = this.optional(callee, this.expr(callee.object));
    return this.call(this.optional(n, this.member(callee, object)), object, this.args(n.arguments));
  }
  override callMethod(_name: string | null, method: Reg, object: Reg, args: Args): Reg {
    return this.call(method, object, args);
  }

  protected override promiseAtEntry() {
    return this.helper("newPromise");
  }
  protected override get entersContext() {
    return true;
  }
  protected override get delegatesInContext() {
    return this.part.hasContexts;
  }
  protected override awaitYielded(value: Reg) {
    return this.await(value, !this.part.without.includes("steps"), true);
  }
  /** The description has the name for the likely key. */
  protected override nameMember(m: Node, value: Reg, key: Reg) {
    const [symbol, name] = [symbolOfMethod(m), () => super.nameMember(m, value, key)];
    symbol ? this.if(this.emit("seq", [key, this.const(symbol)]), undefined, name) : name();
  }
  override afterYield(sent: Reg) {
    const isMode = (n: number) => this.emit("seq", [this.sentMode, this.const(n)]);
    this.if(isMode(0), undefined, () => (this.if(isMode(2), () => this.end("throw", [sent])), this.return(sent)));
    return sent;
  }
  protected override afterAsyncYield(isUsed: boolean) {
    const read = (name: string) => this.helper(`METHODS.${name}`, this.promise);
    const leave = () => this.return(this.await(read("sent"), false));
    this.if(this.emit("seq", [read("mode"), this.const(0)]), undefined, leave);
    return isUsed ? read("given") : this.const(undefined);
  }
  protected override awaitStep(given: Reg, finish: (step: Reg) => void, isDirect = this.const(false)) {
    this.placer.holdAt(this.node, positionOfAwait(this.node));
    this.runtime("await_step", this.frame, given, isDirect);
    this.suspend(true);
    const bare = this.runtime("stepped", this.frame);
    const unpack = () => this.valueOfStep(this.helper("iteratorResult", this.runtime("awaited", this.frame)), finish);
    return this.if(this.#isHole(bare), unpack, () => bare);
  }
  protected override get mayUpload() {
    return this.part.mayUpload && !this.part.isSystem;
  }
  protected override get seesDeaths() {
    return this.part.seesDeaths && !this.part.isSystem;
  }
  /** Native code has destructors for that, whereas Bun's own modules skip their finalizers. */
  override runsWhenStopped(clause: Node) {
    return this.part.isSystem && standsForNative(topOf(this.fn)[1]) && onlyRestores(clause);
  }
  protected override takeRequest(mode: Reg, sent: Reg) {
    this.move(mode, this.helper("METHODS.mode", this.promise));
    this.move(sent, this.helper("METHODS.given", this.promise));
  }
  override await(value: Reg, mayGoOn = this.mayGoOn, isYielded = false): Reg {
    const wait = () => {
      this.placer.holdAt(this.node, positionOfAwait(this.node));
      this.runtime("await", this.frame, value);
      this.suspend(true);
      return this.runtime("awaited", this.frame);
    };
    if (!mayGoOn) return wait();
    const ready = this.runtime("go_on", this.isJob, value, this.frame, this.const(isYielded));
    return this.if(this.#isHole(ready), wait, () => ready);
  }
  /** Whoever reads the value takes it out of the frame. */
  protected override dropYielded() {}
  /** emit.ts does that, once it knows which registers are live. These are the way out of the first call, and the resumption of a finished frame. */
  coroutine?: { start: RegBlock; finished: RegBlock };
  override splitCoroutine() {
    const { async, generator, params } = this.fn.node;
    // Its parameters may be certain to throw.
    const hasPattern = generator && params.some((p: Node) => p.type !== "Identifier");
    if (hasPattern && !reversePostorder(this.entry).includes(this.suspensions[0])) return;
    this.handling = { handler: null, guarded: false };
    const start = (this.block = this.newBlock());
    const frame = this.emit("frame");
    if (async && generator) this.helper("METHODS.adopt", this.promise, frame);
    else if (async) this.emit("call", [frame, this.const(undefined)], {});
    this.end("ret", [async ? this.promise : this.helper("newGenerator", frame, ...this.above)]);
    this.coroutine = { start, finished: this.block };
    if (!async) this.afterYield(this.sentValue);
    this.end("ret", [this.const(false)]);
  }

  // Iteration

  override refuse(message: string, value?: Reg) {
    return this.helper("throwAbout", this.const(message), ...(value === undefined ? [] : [value]));
  }
  /** A loop adds its count, since a typed array may stand for its iterator. */
  #closing(steps: Reg, control: object, body: () => void, ...count: Reg[]) {
    this.within({ labels: [], ...control, cleanup: () => this.runtime("close", steps, ...count) }, () =>
      this.try(false, body, error => (this.runtime("abandon", steps, error, ...count), this.end("unreachable", []))),
    );
  }
  override iterate(source: Reg, labels: string[], body: (value: Reg) => void): Reg {
    const lends = takesApart(this.node);
    const start = () => this.runtime("iterate", source);
    const steps =
      this.node.type === "ForInStatement" ? this.if(this.is(source, "%array"), () => source, start) : start();
    const index = this.word(0);
    const [head, done] = [this.newBlock(), this.newBlock()];
    this.fallInto(head);
    const value = this.emit("next", [steps, index], lends ? "next_pair" : "next");
    this.if(this.#isHole(value), () => this.jump(done));
    this.emit("advance", [index], null, index);
    this.within({ labels, break: done, unlabeled: true }, () =>
      this.#closing(steps, { labels, continue: head, unlabeled: true }, () => body(value), index),
    );
    this.jump(head);
    this.block = done;
    return steps;
  }
  protected override mayLengthen({ elements, parent }: Node, n: number) {
    const runsCode = (e?: Node) => !!e && contains(e, ({ type }) => /^(Member|Call|New|Yield|Await|Tagged)/.test(type));
    const next = elements[n + 1]?.left ?? elements[n + 1]?.argument ?? elements[n + 1];
    const isFresh = parent?.type === "AssignmentExpression" && parent.right.type === "ArrayExpression";
    return !isFresh && (runsCode(elements[n]) || runsCode(next?.object) || runsCode(next?.property));
  }
  override bind(p: Node, value: Reg, declaring: boolean): unknown {
    if (p.type !== "ArrayPattern") return super.bind(p, value, declaring);
    const taker = this.quoting(p, () => this.runtime("take", value));
    this.placer.holdAt(this.node, p.start);
    const isName = (e: Node) => !e || (declaring && e.type === "Identifier");
    const take = (e: Node, n: number) => {
      if (e?.type === "RestElement") return this.helper("takeRest", taker, this.const(n));
      const ofAny = () => (e ? this.runtime("taken", taker, this.word(n)) : this.helper("takeNothing", taker));
      // Once code has run, a hole may stand for an element that has attributes or is inherited.
      const isAsTaken = () => p.elements.slice(0, n).every(isName) && (e.left ?? e).type !== "MemberExpression";
      const element = () => (!e ? this.const(undefined) : isAsTaken() ? this.emit("element", [taker], n) : ofAny());
      if (n + 1 === p.elements.length || !this.mayLengthen(p, n))
        return e ? ofAny() : this.if(this.emit("listed", [taker]), element, ofAny);
      // What is added to an array comes too late once the pattern has passed its end.
      const end = () => (this.move(taker, this.const(ofPrelude("NOTHING_LEFT"))), this.const(undefined));
      return this.if(this.emit("listed", [taker]), () => this.if(this.emit("inside", [taker], n), element, end), ofAny);
    };
    const bindAll = () =>
      p.elements.forEach((e: Node, n: number) =>
        e ? this.bindPart(e.type === "RestElement" ? e.argument : e, () => take(e, n), declaring) : take(e, n),
      );
    if (p.elements.every(isName)) bindAll();
    else this.#closing(taker, {}, bindAll);
    return this.runtime("close", taker);
  }

  /** As in `[a, b] = [b, a]`. The array is only made if the program could tell. */
  #swap({ left, right }: Node) {
    const values: Reg[] = right.elements.map((e: Node) => this.emit("mov", [this.expr(e)]));
    const isPlain = this.emit("undisturbed");
    const taker = this.if(
      isPlain,
      () => this.const(ofPrelude("NOTHING_LEFT")),
      () => this.quoting(left, () => this.runtime("take", this.emit("array", values))),
    );
    this.placer.holdAt(this.node, left.start);
    const take = (n: number) =>
      this.if(
        isPlain,
        () => values[n],
        () => this.runtime("taken", taker, this.word(n)),
      );
    this.#closing(taker, {}, () =>
      left.elements.forEach((e: Node, n: number) => this.bindPart(e, () => take(n), false)),
    );
    this.if(isPlain, undefined, () => void this.runtime("close", taker));
    return this.const(undefined);
  }

  /** The system library has namespaces. */
  override importsMembers(n: Node) {
    const v: Var | undefined = n.parent.parent?.id?.v;
    const top = v && this.#topLevel(v);
    // The uses in other parts are unknown.
    if (top && top.onlyIn === undefined) return false;
    return !this.part.outline.systemEnd && super.importsMembers(n);
  }
  /** Whether it is for an import that may differ from the present member: a lazy one, or a bound method of `process`. */
  #isImport({ arguments: [name] }: Node) {
    const { isLazy, parent } = this.fn.node;
    if (isLazy || this.#isImporter) return true;
    return parent?.callee?.name === "__later" && /^(node:)?process$/.test(name.value);
  }
  get #isImporter() {
    const { parent } = this.fn.node;
    return !!parent && !!syncedImport(parent);
  }
  #addImporter(n: Node) {
    const { v } = syncedImport(n).left;
    const top = this.#topLevel(v);
    const result = this.helper("addImporter", this.const(v.name), this.expr(n.arguments[0]));
    return top?.kind === "variable" && top.isUnread ? result : this.helper("runImporter", this.const(v.name));
  }
  override evaluate(n: Node): Reg {
    if (n.type === "ImportExpression" && this.importsMembers(n)) return this.helper("__module", this.expr(n.source));
    if (syncedImport(n)) return this.#addImporter(n);
    if (this.#unlisted && n.object?.v === this.#unlisted.v) return this.#readUnlisted(n);
    // As a minifier writes `true`, `false` and `undefined`.
    if (typeof n.argument?.value === "number" && (n.operator === "!" || n.operator === "void"))
      return this.const(n.operator === "!" ? !n.argument.value : undefined);
    if (n.operator === "**" && [n.left, n.right].every(({ value }) => Number.isInteger(value)))
      return this.const(n.left.value ** n.right.value);
    if (n.type === "AssignmentExpression" && isSwap(n)) return this.#swap(n);
    if (this.#peeked?.has(n)) return this.emit("mov", [this.#peeked.get(n)!]);
    if (this.part.isSystem && n.object?.name === "$prelude") return this.const(ofPrelude("SYSTEM." + n.property.name));
    const call = this.part.isSystem && n.type === "CallExpression" && this.part.textOf(n);
    if (call && isSymbolCall(call)) return this.#spelled(call);
    if (this.#isKept(n)) return this.const(ofPrelude(`${n.object.name}.${n.property.name}`));
    if (this.part.isSystem && n.object?.name === "$sys") return this.const(numberOfNative(n.property.name));
    if (n.object?.callee?.name === "__module" && this.#isImport(n.object))
      return n.property.name === "__namespace"
        ? this.helper("namespaceOf", this.expr(n.object.arguments[0]))
        : this.helper(this.#isImporter ? "lastSynced" : "imported", this.expr(n.object), this.key(n));
    const expected = expectedName(n, this.#constantIn);
    if (expected) {
      const areAsExpected = ([first, ...rest]: typeof expected.variables): Reg => {
        if (!first) return this.const(true);
        const isSame = this.emit("seq", [this.expr(first.node), this.const(first.text)]);
        return rest.length
          ? this.if(
              isSame,
              () => areAsExpected(rest),
              () => isSame,
            )
          : isSame;
      };
      return this.if(
        areAsExpected(expected.variables),
        () => this.const(expected.text),
        () => super.evaluate(n),
      );
    }
    if (n.regex) {
      const isQuiet = this.part.isSystem && standsForNative(topOf(this.fn)[1]);
      const name = `${isQuiet ? QUIET : ""}${n.regex.flags}/${n.regex.pattern}`;
      const { object, property, computed, parent: call } = n.parent ?? {};
      const isMatched = object === n && !computed && call?.callee === n.parent && /^(test|exec)$/.test(property.name);
      return this.runtime(
        isMatched && !/[gy]/.test(n.regex.flags) ? "shared_pattern" : "pattern",
        this.const(new Link("g/" + name)),
        this.const(new Link("r" + name)),
      );
    }
    if (n.object?.meta?.name === "import" && n.property.name === "require")
      return (this.#noteRequire(), this.const(ofPrelude("__module")));
    if (n.type === "TaggedTemplateExpression")
      return this.callExpression({
        ...n,
        callee: n.tag,
        arguments: [{ ...n.quasi, type: "Strings" }, ...n.quasi.expressions],
      });
    if (n.type !== "Strings") return super.evaluate(n);
    const at = this.const(new Link("g " + n.start));
    const texts = (kind: string) =>
      this.emit(
        "array",
        n.quasis.map((q: Node) => this.const(q.value[kind] ?? undefined)),
      );
    this.if(this.emit("load", [at], 0), undefined, () =>
      this.emit("store", [at, this.helper("template", texts("cooked"), texts("raw"))], 0),
    );
    return this.emit("load", [at], 0);
  }
}

/** By the program, or as shared memory is, by the engine's once that runs. The last two keep lists for the whole process. */
const OFTEN_REPLACED =
  /^(fetch|WebSocket|Worker|(set|clear)(Timeout|Interval|Immediate)|SharedArrayBuffer|performance|FinalizationRegistry)$/;
/** Whether a global may have what the program or the process has put there. */
function isOfProcess({ name, parent }: Node) {
  const key =
    parent?.object?.name === name && !parent.computed && parent.parent?.left !== parent && parent.property.name;
  if (parent?.operator === "typeof" || !/^(globalThis|global|self|process|console)$/.test(name))
    return !(name in globalThis) || (parent?.operator !== "typeof" && OFTEN_REPLACED.test(name));
  if (name === "process") return !/^(platform|arch|versions?)$/.test(key);
  return !/^[A-Z]/.test(key) || !(key in globalThis) || OFTEN_REPLACED.test(key);
}
/** Polyfills give Reflect more members at run time, and decorators quietly do without those that they do not find. */
function maySeePolyfill(reflect: Node) {
  const p = reflect.parent ?? {};
  const isStandard = ({ computed, property, key = property }: Node) => !computed && Object.hasOwn(Reflect, key?.name);
  if (p.object === reflect) return !isStandard(p);
  return p.operator !== "typeof" && !(p.init === reflect && p.id?.properties?.every(isStandard));
}
/** Whether a loop has read the elements of each item before any other code runs, and does not keep the item. */
function takesApart({ type, left }: Node) {
  const pattern = type === "ForOfStatement" && /^(let|const)$/.test(left.kind) && left.declarations[0].id;
  return pattern.type === "ArrayPattern" && pattern.elements.every((e: Node) => !e || e.type === "Identifier");
}
const keyAt = ({ parent: p }: Node): string => (p?.computed ? p.property?.raw : p?.property?.name);
const outermost = (fn: Fn): Fn => (fn.parent?.parent ? outermost(fn.parent) : fn);
function forwardedBy({ type, callee, optional, arguments: args }: Node): Node {
  if (type !== "CallExpression" || optional || callee.optional || callee.isCallee || callee.object?.type === "Super")
    return;
  if (callee.type !== "Identifier" && callee.type !== "MemberExpression") return;
  const spread = args.findIndex((a: Node) => a.type === "SpreadElement");
  if (spread >= 0) return spread === args.length - 1 && spread < 4 ? args[spread].argument : undefined;
  const name = !callee.computed && callee.property?.name;
  if (name === "apply" && args.length === 2) return args[1];
  const isSlice = name === "call" && /slice/i.test((callee.object.property ?? callee.object).name);
  if (isSlice && (args.length === 1 || (args.length === 2 && /^\d$/.test(args[1].raw)))) return args[0];
}
const isOnlyPassedOn = (v: Var, declaredAt: number) =>
  !v.captured &&
  !v.reassigned &&
  v.refs.length > 0 &&
  v.refs.length <= 4 &&
  v.refs.every(
    ({ node }) =>
      !node.isMapping &&
      node.start >= declaredAt &&
      node.parent?.parent &&
      (isOnlyPeekedAt(node, true) ||
        forwardedBy(node.parent.type === "SpreadElement" ? node.parent.parent : node.parent) === node),
  );

/** The `arguments` that it is, or is declared with. */
function argumentsIn(v: Var) {
  const all = v.kind === "arguments" ? v : v.fn.scope?.parent?.vars.get("arguments");
  if (all?.kind !== "arguments" || all.reassigned) return;
  if (all === v || all.refs.some(({ node }) => node.parent?.init === node && node.parent.id.v === v)) return all;
}

/** As `i` or `i + 1`, where there is an `i++` or a `for (let i = 0; ; )`. With code for names, its loop would not be tight. */
function isCounter(key: Node): boolean {
  if (key.type === "UpdateExpression" || typeof key.value === "number") return true;
  if (key.type === "BinaryExpression") return key.operator !== "+" || isCounter(key.right) || isCounter(key.left);
  const v: Var | undefined = key.v;
  if (v?.refs.some(({ node }) => node.parent?.type === "UpdateExpression")) return true;
  if (!v?.refs.every(({ node }) => /^(Update|Binary|Member|Call)Expression/.test(node.parent?.type))) return false;
  for (let n = key; n; n = n.parent)
    if (n.init?.declarations?.some((d: Node) => d.id.v === v && typeof d.init?.value === "number")) return true;
  return false;
}

export function calleeOf(fn: Fn): Callee {
  const { params } = fn.node;
  const isGeneral =
    params.length > 4 ||
    params.at(-1)?.type === "RestElement" ||
    implicitVar(fn, "arguments")?.refs.length ||
    mayBeDeclared(fn.node) ||
    (!fn.isDissolved && usesTarget(fn));
  return {
    id: idOf(fn),
    params: isGeneral ? -1 : params.length,
    usesThis: fn.isDissolved || !!implicitVar(fn, "this")?.refs.length,
  };
}
