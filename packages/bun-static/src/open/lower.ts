// The syntax that only an open program can have, and the entries of dynamic functions.

import type { Class } from "../infer";
import {
  captureKey,
  DENSE,
  hasDirective,
  implicitVar,
  isVariadic,
  Lowering,
  READY,
  SPREAD,
  type Args,
  type Reg,
} from "../lower";
import { positionOfAwait } from "../places";
import {
  boundNames,
  contains,
  HIDDEN,
  isClass,
  isFunction,
  originalNames,
  privateMembers,
  type Fn,
  type Node,
  type PrivateName,
  type Scope,
  type Var,
} from "../scope";
import { LINKED_GLOBAL, NeedsRunTime } from "../snapshot";
import type { RegBlock } from "../ssa";
import { refusalOfCall } from "../wording";
import { guessKind } from "./guess";
import { isOfUnseenBuffer } from "./probes";

/** Positions of the `argument` instruction in front of the arguments. */
export const [CALLEE, RECEIVER, TARGET] = [-3, -2, -1];
const isInCompiledModule = (n?: Node): boolean =>
  !!n && (n.id?.name?.startsWith("__compiled_") || isInCompiledModule(n.parent));
export const usesTarget = (fn: Fn) => !!implicitVar(fn, "%target")?.refs.some(r => r.node.type === "MetaProperty");
/** These members of `import.meta` need no object. */
export const constantsOfMeta = (script: string): Record<string, unknown> => ({
  main: true,
  url: `file://${encodeURI(script)}`,
  path: script,
  filename: script,
  dir: script.slice(0, script.lastIndexOf("/")),
  dirname: script.slice(0, script.lastIndexOf("/")),
  file: script.slice(script.lastIndexOf("/") + 1),
});
export const isMethod = ({ parent: p, start }: Node) =>
  p?.value?.start === start && (p.type === "MethodDefinition" || p.method || p.kind === "get" || p.kind === "set");
export const isConstructor = ({ node, classNode }: Fn) =>
  !!classNode || (/^Function/.test(node.type) && !node.async && !node.generator && !isMethod(node));
const isAnonymous = (n: Node) => (isFunction(n) || isClass(n)) && !n.id;
/** The most keys that a literal is made with at once. */
const MAX_LITERAL_KEYS = 90;
/** How much source text a function may have copies of for guessed types. */
const MAX_COPIED = 12000;
const UNLISTED = 1;
const BRANDS: Record<string, string> = {
  Map: "values",
  Set: "keys",
  RegExp: "pattern",
  ArrayBuffer: "bytes",
  DataView: "view",
};
const listed = (...regs: Reg[]): Args => ({ regs, spread: false });

export function isOnlyCalled({ node }: Fn) {
  const isCalled = (n: Node) => n.parent.type === "CallExpression" && n.parent.callee === n;
  const v: Var | undefined = (node.id ?? node.parent.id)?.v;
  return (node.isOnlyCalled ??= isCalled(node) || (v?.value === node && v!.refs.every(r => isCalled(r.node))));
}

const isLoop = (n: Node) => /^(For|While|DoWhile)/.test(n.type);
/** An innermost loop that goes through a collection, or changes a variable of its test. It usually ends as a built-in's loop does. */
export function isCountedLoop(loop: Node) {
  const { right, test, update, body } = loop;
  if (!isLoop(loop) || contains(body, isLoop)) return false;
  if (!test) return !!right;
  const isTested = ({ name }: Node) => !!name && contains(test, n => n.name === name);
  const advances = (part: Node) =>
    contains(part, n => /^(Assignment|Update)Expression$/.test(n.type) && isTested(n.left ?? n.argument));
  return update ? advances(update) && !advances(body) : advances(test) || advances(body);
}

export class OpenLowering extends Lowering {
  /** The arguments of a built-in that the engine has too. */
  given?: Args;

  native(name: string, ...args: Reg[]) {
    return this.emit("native", args, name);
  }

  /** Takes the arguments as any dynamic function does, and calls `target` with them. */
  lowerEntry(target: Class, constructs: boolean, specializes: boolean): RegBlock {
    const { fn } = this;
    const argument = (n: number) => this.emit("argument", [], n);
    this.placer.fixed = fn.classNode && !fn.prelude ? undefined : 0;
    this.emit("entry");
    const [callee, newTarget] = [argument(CALLEE), argument(TARGET)];
    const isFrame = !!target.code!.resume;
    const isFactory = hasDirective(fn, "use factory") || hasDirective(fn, "use call");
    const makesThis = constructs && !fn.classNode && !isFactory;
    if (fn.classNode)
      this.if(newTarget, undefined, () =>
        fn.prelude
          ? this.refuse(refusalOfCall(fn))
          : this.helper("throwNeedsNewFor", this.const(fn.classNode.id ? fn.name : "")),
      );
    if (hasDirective(fn, "use new"))
      this.if(newTarget, undefined, () =>
        this.refuse(`calling ${(this.code.root.native as Function).name} constructor without new is invalid`),
      );
    this.placer.fixed = 0;
    const receiver = !makesThis
      ? argument(RECEIVER)
      : this.if(
          newTarget,
          () => this.native("dyn_instance", newTarget),
          () => (hasDirective(fn, "use no receiver") ? this.const(undefined) : argument(RECEIVER)),
        );
    const call = (count: number) => {
      const spread = count === SPREAD;
      const regs = spread ? [this.emit("argumentList")] : Array.from({ length: count }, (_, n) => argument(n));
      if (fn.classNode || usesTarget(fn)) this.emit("setTarget", [newTarget]);
      return this.emit("call", [callee, receiver, ...regs], { spread, target });
    };
    const declared = fn.node.params?.length ?? 0;
    // With a known count, passing the arguments on takes no array.
    const list: Var | undefined = fn.node.params?.at(-1)?.argument?.v ?? implicitVar(fn, "arguments");
    const forwards =
      (!fn.prelude || fn.parent?.name === "bind" || fn.name === "onceWrapper") &&
      !list?.captured &&
      list?.refs.every(({ node: { parent: p } }) => p.type === "SpreadElement" || p.callee?.property?.name === "apply");
    const byCount = (count: number): Reg =>
      !specializes || count > (forwards ? Math.max(declared + 2, 3) : Math.max(declared, 2))
        ? call(SPREAD)
        : this.if(
            this.emit("seq", [this.emit("argumentCount"), this.const(count)]),
            () => call(count),
            () => byCount(count + 1),
          );
    const result = isFrame
      ? call(3)
      : isVariadic(fn)
        ? byCount(forwards ? Math.max(declared - 1, 0) : 1)
        : call(declared);
    if (makesThis)
      this.if(newTarget, () => this.if(this.is(result, "%object"), undefined, () => this.end("ret", [receiver])));
    else if (constructs && isFactory && !usesTarget(fn))
      this.if(newTarget, () => {
        if (this.code.root.native === this.snapshot.realm.String) this.helper("refuseSymbol", argument(0));
        this.end("ret", [this.helper("constructed", result, callee, newTarget)]);
      });
    this.end("ret", [result]);
    return this.entry;
  }

  // Stack traces

  #traces(what: string) {
    return !this.fn.prelude && !!this.snapshot.awaits && this.snapshot.realm.__mentions[what];
  }
  override emit(op: string, args: Reg[] = [], x?: unknown, dst?: Reg): Reg {
    // Only on a dynamic function does a stack trace find it.
    if (op === "set" && this.node.left?.property?.name === "displayName" && this.#traces("frameNames"))
      this.native("dyn_is_constructor", args[0]);
    return super.emit(op, args, x, dst);
  }
  override await(value: Reg, mayGoOn?: boolean): Reg {
    if (this.#traces("stack") && this.fn.parent && !this.node.delegate) {
      const position = positionOfAwait(this.node);
      this.snapshot.awaits.set(position, this.fn);
      value = this.helper("noteAwait", this.promise, value, this.const(position));
    }
    return super.await(value, mayGoOn);
  }
  override suspend(isJob?: boolean): Reg {
    const sent = super.suspend(isJob);
    if (this.fn.node.async && this.suspensions.length > 1 && this.#traces("stack"))
      this.helper("noteResumed", this.promise);
    return sent;
  }
  /** Programs count on JavaScriptCore to keep the parameters of a function that waits. See "Idle parameters" in DESIGN.md. */
  protected override keptRegisters() {
    const { fn } = this;
    if (this.suspensions.length < 2 || !fn.parent || !this.seesDeaths) return [];
    if (!fn.node.async && !(fn.node.seemsToWait ??= seemsToWait(fn.node))) return [];
    const parameters: Node[] = fn.node.params.flatMap(boundNames).slice(0, 64);
    const kept = [implicitVar(fn, "this"), ...parameters.map(id => id.v)].flatMap(v =>
      this.initialized.has(v) && !this.isGlobal(v) ? this.reg(v.record ?? v) : [],
    );
    // A transpiled async function has its parameters in the function around its generator.
    const hasOuter = fn.free.values().some(v => v.kind === "param" && v.fn === fn.parent && !this.isGlobal(v));
    return hasOuter ? [...kept, this.self] : kept;
  }
  protected get seesDeaths(): boolean {
    return !this.fn.prelude && !!this.snapshot.realm.__mentions?.weak;
  }

  // Built-ins

  override forwardIfRemote(args: Args) {
    if (this.fn.classNode) return;
    this.given = args;
    super.forwardIfRemote(args);
  }
  override is(value: Reg, kind: string): Reg {
    if (kind === "%shared") return this.helper("isBuiltin", value);
    return super.is(value, kind === "%remote" ? "%host" : kind);
  }
  override checkReceiver(expected: string | Function, otherwise: () => void) {
    // An object can have the prototype without the slots, and a dynamic one the slots without the prototype.
    if (typeof expected === "function") {
      super.checkReceiver(expected, () => {
        if (!/^(Map|Set|RegExp)$/.test(expected.name)) return otherwise();
        this.if(this.emit("isDynamic", [this.receiver]), undefined, otherwise);
        this.if(this.is(this.receiver, "%plain"), undefined, otherwise);
        if (expected.name !== "RegExp")
          this.if(
            this.helper("isStrayTable", this.receiver, this.const(expected.name === "Map")),
            undefined,
            otherwise,
          );
      });
      return void this.if(
        this.emit("has", [this.receiver, this.const(HIDDEN + BRANDS[expected.name])], "own"),
        undefined,
        otherwise,
      );
    }
    super.checkReceiver(expected, () => (this.#forwardIfBigView(expected), otherwise()));
    if (
      expected === "%typed" &&
      this.#detaches &&
      this.fn.node.parent.kind !== "get" &&
      !/^(set|subarray|sort|toSorted)$/.test(this.fn.name)
    )
      this.if(this.denseLength(this.receiver), undefined, () => void this.helper("checkAttached", this.receiver));
  }
  /** A view of BigInts that the system library has made is a proxy. */
  #forwardIfBigView(expected: string) {
    const { given, receiver } = this;
    if (expected !== "%typed" || !this.snapshot.parts || !given) return;
    const native = this.code.root.native as Function;
    this.if(this.helper("hasWords", this.emit("any", [receiver])), () =>
      this.end("ret", [
        this.helperWith("callOnWords", [this.const(native), this.const(native.name), receiver], given),
      ]),
    );
  }
  get #detaches(): boolean {
    return this.snapshot.realm.__mentions.transfer;
  }
  override leaveIfIrregular({ regs, spread }: Args) {
    const { root } = this.code;
    const found = this.fn.prelude && root.fn === this.fn && this.snapshot.prelude("SPECIFIED").get(root.native);
    if (!found) return false;
    const [fits, other] = [this.newBlock(), this.newBlock()];
    this.if(this.is(this.receiver, found.kind), undefined, () => this.jump(other));
    // Converting one may change the array.
    for (const n of found.positions)
      if (spread || n < regs.length)
        this.if(this.is(spread ? this.get(regs[0], this.const(n)) : regs[n], "%object"), () => this.jump(other));
    this.branch(this.emit("isRegular", [this.receiver], found.needs), fits, other);
    this.block = other;
    this.#forwardIfBigView(found.kind);
    const operands = [this.receiver, spread ? regs[0] : this.emit("array", regs)].map(r => this.emit("any", [r]));
    this.end("ret", [this.emit("call", [this.const(found.steps), this.const(undefined), ...operands], {})]);
    this.block = fits;
    return found.kind === "%list";
  }
  override spreadInto(list: Reg, source: Reg) {
    this.helper(this.fn.prelude ? "append" : "spreadInto", list, source);
  }
  override hasItem(list: Reg, index: Reg): Reg {
    const isElsewhere = () =>
      this.if(
        this.emit("isRegular", [list], "elements"),
        () => this.const(false),
        () => this.emit("has", [list, index]),
      );
    return this.if(
      super.hasItem(list, index),
      () => this.const(true),
      () => this.if(this.is(list, "%typed"), () => this.const(this.#detaches), isElsewhere),
    );
  }
  override item(list: Reg, index: Reg): Reg {
    const [stored, found] = [() => super.item(list, index), () => this.emit("get", [list, index], DENSE)];
    const mayBeGone = this.fn.prelude && this.#detaches && this.code.root.receiver === "%typed";
    return mayBeGone ? found() : this.if(this.is(list, "%dense"), stored, found);
  }
  override endOfList(list: Reg, index: Reg, stop: () => void) {
    if (this.#detaches) this.if(this.is(list, "%typed"), () => void this.helper("checkAttached", list));
    this.if(this.is(list, "%dense"), stop);
    this.if(this.emit("isRegular", [list], "elements"), stop);
    this.if(this.emit("lt", [index, this.native("dyn_length", list)]), undefined, stop);
  }
  override intrinsic(name: string, nodes: Node[]): Reg {
    if (name === "unsupported") {
      const { native } = this.code.root;
      if (!this.given || (native as Function).prototype) return this.helper("throwUnsupported", this.expr(nodes[0]));
      this.end("ret", [this.helperWith("forward", [this.const(native), this.receiver], this.given)]);
      return this.const(undefined);
    }
    if (name === "load") return this.emit("get", [this.expr(nodes[0]), this.const(HIDDEN + nodes[1].value)]);
    if (name === "store" && nodes[1].value === "value")
      return this.emit("set", [this.expr(nodes[0]), this.const(HIDDEN + "value"), this.expr(nodes[2])], "define");
    if (name === "prototypeOf") return this.native("dyn_prototype", this.expr(nodes[0]));
    if (name === "isRegular") return this.emit(name, [this.expr(nodes[0])], nodes[1]?.value ?? "elements");
    if (name === "isUntouched") return this.emit("isRegular", [this.expr(nodes[0])], "everything");
    if (name === "create") return this.native("dyn_create", this.expr(nodes[0]));
    return super.intrinsic(name, nodes);
  }
  override listOr(source: Reg, kind: string, helper: string): Reg {
    if (helper === "iterate" && this.node.type === "ForInStatement") return super.listOr(source, kind, helper);
    const slowly = () => this.helper(helper, source);
    const unusual = () => this.if(this.helper("iteratesPlainly", source), () => source, slowly);
    if (
      this.fn.prelude &&
      !hasDirective(this.fn, "use visible") &&
      !/^(spreadInto|arrayFrom|combine|fromEntries|)$/.test(this.fn.name)
    )
      return super.listOr(source, kind, helper);
    return this.if(
      this.is(source, kind),
      () => this.if(this.emit("isRegular", [source], "everything"), () => source, unusual),
      slowly,
    );
  }
  override copy(to: Reg, from: Reg, except: Reg[] = []) {
    except.length ? this.helper("copyExcept", to, from, this.emit("array", except)) : this.helper("spread", to, from);
  }

  // Variables

  #isGlobalProperty(id: Node) {
    return id.type === "Identifier" && !id.v && !this.fn.prelude && !/^(undefined|NaN|Infinity)$/.test(id.name);
  }
  #inRecord = (v?: Var) => v?.record && !this.isGlobal(v);
  #store(v: Var, key: string, value: Reg) {
    this.emit("store", [this.holder(v.record!), value], key);
  }
  override enter(scope: Scope) {
    super.enter(scope);
    for (const record of scope.records ?? []) {
      const early = [...scope.vars.values()].filter(v => v.record === record && v.early && v.kind !== "function");
      const values = early.map(v => this.const(v.kind === "var" ? undefined : false));
      const keys = early.map(v => captureKey(v) + (v.kind === "var" ? "" : READY));
      this.move(this.reg(record), this.emit("cell", values, { v: record, keys }));
    }
  }
  override initialize(v: Var, value: Reg) {
    const { node } = this;
    if (!v.reassigned) this.node = { start: node.start, end: node.end, isFirstStore: true };
    this.#inRecord(v) ? this.#initializeInRecord(v, value) : super.initialize(v, value);
    this.node = node;
  }
  #initializeInRecord(v: Var, value: Reg) {
    this.initialized.add(v);
    this.#store(v, captureKey(v), value);
    if (v.early && v.kind !== "var" && v.kind !== "function") this.#store(v, captureKey(v) + READY, this.const(true));
  }
  override checkReady(id: Node) {
    const v: Var = id.v;
    if (!this.#inRecord(v)) return super.checkReady(id);
    if (!v.early || v.kind === "var" || v.kind === "function") return;
    this.if(this.emit("load", [this.holder(v.record!)], captureKey(v) + READY), undefined, () =>
      this.helper(
        "throwReferenceError",
        this.const(`Cannot access '${originalNames.get(v.name) ?? v.name}' before initialization.`),
      ),
    );
  }
  override read(id: Node): Reg {
    if (this.#inRecord(id.v))
      return (this.checkReady(id), this.emit("load", [this.holder(id.v.record)], captureKey(id.v)));
    const { snapshot } = this;
    if (id.v?.name[0] === "%" && this.global(id.v)) return this.const(this.#impliedConstant(id.v));
    if (!this.#isGlobalProperty(id)) return super.read(id);
    if (id.name === "require") return this.const(snapshot.realm.__module);
    if (snapshot.hasGlobal(id.name))
      return snapshot.seesGlobalObject && !LINKED_GLOBAL.test(id.name)
        ? this.get(this.const(snapshot.realm), this.const(id.name))
        : super.read(id);
    return snapshot.seesGlobalObject
      ? this.helper("readGlobal", this.const(id.name))
      : this.helper("throwReferenceError", this.const(`${id.name} is not defined`));
  }
  override write(id: Node, value: Reg): unknown {
    if (this.#inRecord(id.v) && id.v.kind !== "const")
      return (this.checkReady(id), this.#store(id.v, captureKey(id.v), value));
    if (id.v) return super.write(id, value);
    if (!this.isSloppy) this.read(id);
    const operands = [this.#holderOfGlobal(id.name), this.const(id.name), value];
    return this.fn.isSloppy && !this.isSloppy ? this.helper("storeStrictly", ...operands) : this.emit("set", operands);
  }
  #holderOfGlobal(name: string) {
    const { snapshot } = this;
    return snapshot.runsScripts && !snapshot.hasGlobal(name)
      ? this.helper("holderOfGlobal", this.const(name))
      : this.const(snapshot.realm);
  }
  override parameters(args: Args, named?: Reg[]) {
    this.#stopIfAsked();
    return super.parameters(args, named);
  }
  #stopIfAsked(anyway = false) {
    // Bound built-ins can call each other. Parts have "call_at_limit" for that.
    const stops = !this.fn.prelude || (!this.snapshot.parts && this.fn.parent?.name === "bind");
    if (anyway || (stops && this.snapshot.realm?.__mentions?.timeLimits)) this.helper("stopIfAsked");
  }
  /** Whether the loop of a built-in that is being lowered is the copy for sparse arrays. */
  #isSparseLoop?: boolean;
  /** It tries each position, and there may be billions. The copy for other arrays has no checks. */
  #stoppableLoop(n: Node, labels?: string[]) {
    const given = this.fn.node.params.filter((p: Node) => /^(list|items|entries)$/.test(p.name));
    const isSparse = this.const(false);
    for (const list of [this.receiver, ...given.map((p: Node) => this.read(p))])
      this.if(this.is(list, "%array"), () =>
        this.if(this.emit("isSparse", [list]), () => void this.move(isSparse, this.const(true))),
      );
    const copy = (stops: boolean) => () => void ((this.#isSparseLoop = stops), super.statement(n, labels));
    this.if(isSparse, copy(true), copy(false));
    this.#isSparseLoop = undefined;
  }
  override typeofOperand(n: Node): Reg {
    const { snapshot } = this;
    if (!this.#isGlobalProperty(n) || n.name === "require" || snapshot.hasGlobal(n.name)) return this.expr(n);
    return snapshot.seesGlobalObject
      ? this.get(this.#holderOfGlobal(n.name), this.const(n.name))
      : this.const(undefined);
  }
  /** Of a class or a literal that the build has made. */
  #impliedConstant(v: Var) {
    const made = isClass(v.scope.node) && this.evaluationOf(v.scope.node);
    if (made && v.name.startsWith("%key"))
      return this.snapshot.closures.get(made.value)!.fieldKeys!.get(+v.name.slice("%key".length));
    if (made) return v.name === "%class" ? made.value : made.value.prototype;
    const { fn, home } = this.code.root;
    if (!home || fn.scope.parent!.parent !== v.scope) throw new NeedsRunTime("super or new.target in a closure");
    return home;
  }

  // Classes

  get #this() {
    return implicitVar(this.fn, "this")!;
  }
  override bindThis() {
    const { fn, code } = this;
    if (this.#traces(fn.node.parent?.computed ? "stack" : "frameNames") && fn.parent) this.emit("keep", [this.self]);
    const target = implicitVar(fn, "%target");
    if (code.allocates || usesTarget(fn))
      this.initialize(target!, isFunction(fn.node) ? this.emit("target") : this.const(undefined));
    if (code.allocates && !fn.classNode.superClass) this.receiver = this.native("dyn_instance", this.holder(target!));
    if (!code.allocates || !fn.classNode.superClass) return super.bindThis();
    this.receiver = this.const(undefined);
    if (this.#this.early) this.enter(fn.scope.parent!);
    else this.superDone = this.const(false);
  }
  override end(op: string, args: Reg[], succs?: RegBlock[]) {
    if (op === "ret" && this.code.allocates) {
      const [value] = args;
      const self = () => (this.#this.early ? this.read({ v: this.#this }) : this.receiver);
      args = [this.if(this.is(value, "%object"), () => value, self)];
    }
    super.end(op, args, succs);
  }
  override classFields(n: Node = this.fn.classNode, object = this.receiver, mayBeOld = false) {
    const names: PrivateName[] = privateMembers(n, false).map(m => m.key.private);
    const first = names.find(name => !name.field) ?? names[0];
    const prepare = () =>
      this.helper(
        "preparePrivate",
        object,
        this.hasOwnPrivate(object, this.privateKey(first)),
        this.const(!first.field),
      );
    if (mayBeOld && first && !first.field) prepare();
    this.addBrand(n, object, false);
    for (const m of n.body.body) {
      if (m.type !== "PropertyDefinition" || m.static) continue;
      const key = m.savedKey ? this.read(m.savedKey) : this.key(m);
      const value = m.value ? this.#named(m, key) : this.const(undefined);
      if (mayBeOld && m === first?.field) prepare();
      this.emit("set", [object, key, value], m.value || m.savedKey ? "define" : "declare");
    }
  }
  #superCall({ callee, arguments: nodes }: Node): Reg {
    const { fn, code } = this;
    if (fn.classNode && !code.allocates) {
      const { regs, spread } = this.args(nodes);
      const parent = this.const(Object.getPrototypeOf(code.root.value));
      this.emit("call", [parent, this.receiver, ...regs], { spread, explicitThis: true, super: true });
      this.move(this.superDone!, this.const(true));
      this.classFields();
      return this.receiver;
    }
    const parent = this.native("dyn_prototype", fn.classNode ? this.self : this.read(callee.home));
    const { regs, spread } = this.args(nodes);
    const target = this.read(callee.target);
    const made = this.emit("new", [parent, target, ...regs], { spread, hasTarget: true });
    this.checkSuper(false);
    if (callee.v.early) {
      const { record } = callee.v;
      const isBound = this.emit(
        "load",
        [this.holder(record ?? callee.v)],
        (record ? captureKey(callee.v) : "") + READY,
      );
      this.if(isBound, () =>
        this.helper("throwReferenceError", this.const("'super()' can't be called more than once in a constructor.")),
      );
    }
    this.initialize(callee.v, made);
    if (this.superDone !== undefined) this.move(this.superDone, this.const(true));
    if (fn.classNode) this.move(this.receiver, made);
    this.classFields(callee.v.fn.classNode, made, true);
    return made;
  }
  /** A read only has to check its object if it finds nothing. */
  override privateField(member: Node, object: Reg): Reg {
    const name: PrivateName = member.property.private;
    const isRepeated = this.isRepeated(name.classNode);
    if (name.isStatic || (isRepeated && name.classNode.superClass) || this.isSurelyBranded(member))
      return super.privateField(member, object);
    if (isRepeated) this.if(this.isOfEvaluation(object, name), undefined, () => this.throwUnbranded(member));
    const value = this.get(object, this.key(member));
    this.if(this.is(value, "undefined"), () => void this.branded(member, object));
    return value;
  }
  override callDeclared(f: Reg, v: Var, receiver: Reg, args: Args): Reg {
    const known: Fn = v.kind === "self" ? v.fn : v.value.fn;
    if (this.isGlobal(v) || known === this.code.root.fn) return super.callDeclared(f, v, receiver, args);
    this.emit("callable", [f]);
    return this.emit("call", [f, receiver, ...args.regs], { spread: args.spread, known });
  }
  override generatorPrototype(): Reg[] {
    const { prelude, node } = this.fn;
    // Those of Bun's own modules have no `prototype`.
    if (isInCompiledModule(node)) return [this.const(undefined)];
    // Such a function is made for a call or two, and an object for it would cost more than those.
    const { callee, key, method } = node.parent;
    const isWrapped = !node.id && /awaiter|async/i.test((callee?.property ?? callee)?.name);
    const isPassing =
      this.fn.parent?.parent && (isOnlyCalled(this.fn) || isWrapped || (method && key.object?.name === "Symbol"));
    if (prelude || isPassing) return [this.const(this.snapshot.prelude(`PASSING_PROTOTYPES[${+node.async}]`))];
    return [this.get(this.callee(), this.const("prototype"))];
  }
  override superMember(n: Node): Reg {
    const { home, fn } = this.code.root;
    const parent = home && n.object.v.fn === fn && fn.node.parent.type !== "Property" && Object.getPrototypeOf(home);
    const general = () => this.place(n).read();
    if (!parent || n.computed || !this.snapshot.findProperty(parent, n.property.name)?.value) return general();
    const [, above] = [this.read(n.object), this.emit("prototypeOf", [this.const(home)])];
    const direct = () => this.get(above, this.key(n));
    // A getter would get its holder as the receiver. Only a dynamic object can be given one.
    if (this.fn.prelude || this.snapshot.paths.has(parent)) return direct();
    return this.if(
      this.emit("isDynamic", [above]),
      () => (this.emit("nonnull", [above]), this.native("dyn_get_above", above, this.key(n), this.read(n.object))),
      direct,
    );
  }
  override place(n: Node) {
    if (n.object?.type !== "Super") return super.place(n);
    const [self, key] = [this.read(n.object), this.key(n)];
    const parent = this.native("dyn_prototype", this.read(n.object.home));
    return {
      read: () => (this.emit("nonnull", [parent]), this.native("dyn_get_for", parent, key, self)),
      write: (value: Reg) => this.helper(this.isSloppy ? "storeQuietlyFor" : "storeFor", parent, key, value, self),
    };
  }
  #propertyKey(m: Node) {
    return m.computed ? this.helper("toKey", this.expr(m.key), this.const("string")) : this.key(m);
  }
  /** The value of a member. A function takes its name from a computed key. */
  #named(m: Node, key: Reg) {
    const value = this.expr(m.value);
    if (m.computed && isAnonymous(m.value)) this.nameMember(m, value, key);
    return value;
  }
  protected nameMember({ kind }: Node, value: Reg, key: Reg) {
    this.helper("nameFunction", value, key, this.const(/^[gs]et$/.test(kind) ? `${kind} ` : ""));
  }
  #member(home: Reg, m: Node, key: Reg, flags: number) {
    if (m.key.private) return this.initialize(m.key.private.functions[m.kind].v, this.expr(m.value));
    const kind = this.const(m.kind === "get" ? 1 : m.kind === "set" ? 2 : 0);
    this.native("dyn_member", home, key, this.#named(m, key), kind, this.const(flags));
  }
  override class(n: Node): Reg {
    const members: Node[] = n.body.body.filter((m: Node) => m.kind !== "constructor");
    const implied = (name: string, value: Reg) => this.initialize(n.implied.vars.get(name), value);
    if (n.nameScope) this.enter(n.nameScope);
    this.enter(n.implied);
    this.classDepth++;
    const parent = n.superClass && this.expr(n.superClass);
    const above = n.superClass
      ? this.helper("prototypeToExtend", parent)
      : this.const(this.snapshot.realm.Object.prototype);
    const prototype = this.native("dyn_create", above);
    implied("%home", prototype);
    if (n.privateNames) this.enter(n.privateNames);
    for (const v of n.privateNames?.vars.values() ?? [])
      if (!v.value) this.initialize(v, n.superClass && this.isRepeated(n) ? this.helper("newPrivateName") : prototype);
    const keys = members.map(m =>
      m.static && m.computed ? this.helper("staticKey", this.#propertyKey(m)) : m.key && this.#propertyKey(m),
    );
    this.classDepth--;
    members.forEach((m, at) => m.savedKey && this.initialize(m.savedKey.v, keys[at]));
    const made = this.closure(n.ctor.node);
    this.helper("linkClass", made, prototype, parent ?? this.const(null));
    implied("%class", made);
    members.forEach(
      (m, at) => m.type === "MethodDefinition" && this.#member(m.static ? made : prototype, m, keys[at], UNLISTED),
    );
    this.addBrand(n, made, true);
    if (n.id) this.initialize(n.innerName, made);
    members.forEach((m, at) => {
      if (m.type === "MethodDefinition" || (m.key && !m.static)) return;
      const value = m.fn ? this.call(this.closure(m), made, listed()) : this.const(undefined);
      if (m.computed && m.value && isAnonymous(m.value)) this.helper("nameFunction", value, keys[at], this.const(""));
      if (m.key) this.emit("set", [made, keys[at], value], "define");
    });
    if (n.id && n.id.v !== n.innerName) this.initialize(n.id.v, made);
    return made;
  }

  // Statements

  override statement(n: Node, labels?: string[]) {
    if (n.parent?.finalizer === n || (n.parent?.body === n && /^(For|While|DoWhile|Catch)/.test(n.parent.type)))
      this.#stopIfAsked(
        !this.fn.prelude && this.snapshot.realm?.__mentions?.limitsFromDisk && !isCountedLoop(n.parent),
      );
    if (this.#isSparseLoop && n.parent.body === n) this.helper("stopIfLate");
    if (this.#isSparseLoop === undefined && hasDirective(this.fn, "use sparse") && /^(For|While)/.test(n.type))
      if (!this.snapshot.parts && this.snapshot.realm?.__mentions?.timeLimits) return this.#stoppableLoop(n, labels);
    // It initializes its own name, for its static members to see.
    if (n.type === "ClassDeclaration" && !this.snapshot.units.has(n)) return void ((this.node = n), this.class(n));
    if (n.type === "ForStatement" && n.init?.kind?.includes("using")) {
      this.enter(n.scope);
      return this.statements([n.init, { ...n, init: null, scope: undefined, labels }], n.scope);
    }
    // A closure in the head can mention the variable of the loop.
    if (n.type === "ForOfStatement" || n.type === "ForInStatement") this.enter(n.scope);
    super.statement(n, labels ?? n.labels);
  }
  /** Inference sets it where the size of the code allows. */
  guesses = false;
  #copied = 0;

  /** The statements behind a declaration, once for its variables being what they seem to be and once for the rest. */
  #withGuesses(list: Node[], scope: Scope, declared: Node[]): void {
    const { node } = this.fn;
    const size = list.length && list.at(-1).end - list[0].start;
    const fits = size && this.#copied + size <= Math.min(MAX_COPIED, 3 * (node.end - node.start));
    const known = fits ? declared.map(p => (p.left ?? p).v).filter(v => guessKind(v) && !this.isGlobal(v)) : [];
    if (known.length) {
      this.#copied += size;
      const [other, done, initialized] = [this.newBlock(), this.newBlock(), new Set(this.initialized)];
      for (const v of known) this.if(this.is(this.holder(v), guessKind(v)!), undefined, () => this.jump(other));
      this.#withGuesses(list, scope, []);
      this.jump(done);
      Object.assign(this, { block: other, initialized, guesses: false });
      super.statements(list, scope);
      this.guesses = true;
      return this.fallInto(done);
    }
    const unknown = (s: Node): Node[] =>
      s.declarations?.flatMap((d: Node) => (d.init && d.init.type !== "Literal" && guessKind(d.id.v) ? d.id : [])) ??
      [];
    let end = list.findIndex(s => unknown(s).length) + 1;
    while (
      end &&
      list[end]?.declarations &&
      unknown(list[end]).length &&
      guessKind(unknown(list[end - 1])[0].v) === "number"
    )
      end++;
    if (!end) return super.statements(list, scope);
    super.statements(list.slice(0, end), scope);
    const functions = scope.functions.filter(f => f.createdAt >= list[end - 1].start);
    this.#withGuesses(list.slice(end), { ...scope, functions }, list.slice(0, end).flatMap(unknown));
  }

  override statements(list: Node[], scope: Scope) {
    const at = list.findIndex(s => s.kind?.includes("using"));
    if (at < 0 && this.guesses)
      return this.#withGuesses(list, scope, list === this.fn.node.body.body ? this.fn.node.params : []);
    if (at < 0) return super.statements(list, scope);
    const { declarations, kind, start } = list[at];
    super.statements([...list.slice(0, at), { type: "EmptyStatement", start }], scope);
    const declare = ([d, ...rest]: Node[]): void => {
      if (!d)
        return this.statements(list.slice(at + 1), {
          ...scope,
          functions: scope.functions.filter(f => f.createdAt >= start),
        });
      const resource = this.expr(d.init);
      this.bind(d.id, resource, true);
      this.placer.holdAt(this.node, d.id.end);
      this.using(resource, kind, () => declare(rest), list[at].parent.end, true);
    };
    declare(declarations);
  }
  override using(resource: Reg, kind: string, body: () => void, end = this.node.end, isInBlock = false) {
    const nothing = () => this.const(undefined);
    const read = (key: symbol) => () =>
      this.if(this.is(resource, "%object"), () => this.get(resource, this.const(key)), nothing);
    const isAsync = kind !== "using";
    const found = isAsync ? read(Symbol.asyncDispose)() : nothing();
    const method = isAsync ? this.if(this.is(found, "%nullish"), read(Symbol.dispose), () => found) : found;
    const other = () => this.helper("disposerOf", resource, method, this.const(isAsync));
    const dispose = isAsync ? this.if(this.is(method, "function"), () => method, other) : other();
    const last = this.controls.at(-1)?.disposal;
    const previous = isInBlock && last?.block.end === end ? last : undefined;
    const flag = () => this.emit("mov", [this.const(false)]);
    // The resources of a block that are null wait once for all, and not at all if another has waited.
    const block =
      previous?.block ??
      (isAsync ? { end: isInBlock ? end : -1, isShared: false, hasWaited: flag(), mustWait: flag() } : undefined);
    if (previous && isAsync) block!.isShared = true;
    const set = (flag: Reg, value: boolean) => void (block!.isShared && this.move(flag, this.const(value)));
    const settle = () => {
      if (!block!.isShared || previous?.isAsync) return;
      const wait = () => void (set(block!.mustWait, false), this.await(nothing()));
      this.if(block!.mustWait, () => void this.if(block!.hasWaited, undefined, wait));
    };
    const disposeAndWait = () => {
      const result = this.nextReg++;
      const wait = (value: Reg) => void (set(block!.hasWaited, true), this.await(value));
      this.try(
        true,
        () => this.move(result, this.call(dispose, resource, listed())),
        error => (this.if(this.is(found, "%nullish"), () => wait(nothing()), settle), this.end("throw", [error])),
      );
      // What a synchronous one returns is not awaited.
      wait(this.if(this.is(found, "%nullish"), nothing, () => result));
    };
    const cleanup = () => {
      this.placer.holdAt(this.node, end);
      if (!isAsync) this.call(dispose, resource, listed());
      else if (!block!.isShared) disposeAndWait();
      else this.if(this.is(resource, "%nullish"), () => (set(block!.mustWait, true), settle()), disposeAndWait);
    };
    this.controls.push({ cleanup, disposal: block && { isAsync, block }, ...this.handling });
    this.try(true, body, error => {
      this.controls.pop();
      this.try(true, cleanup, later => this.end("throw", [this.helper("suppress", later, error)]));
      this.end("throw", [error]);
    });
    cleanup();
  }

  // Expressions

  /** And its receiver. */
  #methodOfChain(chain: Node): [Reg, Reg] {
    const last = chain.expression;
    if (last.type !== "MemberExpression") return [this.expr(chain), this.const(undefined)];
    const [method, self, outer, done] = [this.nextReg++, this.nextReg++, this.chainExit, this.newBlock()];
    for (const r of [method, self]) this.emit("const", [], undefined, r);
    this.chainExit = done;
    this.move(self, this.optional(last, this.expr(last.object)));
    this.move(method, this.member(last, self));
    this.chainExit = outer;
    this.fallInto(done);
    return [method, self];
  }
  override callExpression(n: Node): Reg {
    const { callee } = n;
    if (callee.type === "Super") return this.#superCall(n);
    if (callee.type === "ChainExpression") {
      const call = () => this.callExpression({ ...n, callee: callee.expression });
      if (n.optional) return call();
      // The arguments are copied below, which must not go on doubling.
      if (n.arguments.some((a: Node) => contains(a, e => e.callee?.type === "ChainExpression")))
        return this.call(...this.#methodOfChain(callee), this.args(n.arguments));
      const [outer, exit, done] = [this.chainExit, this.newBlock(), this.newBlock()];
      this.chainExit = exit;
      const result = call();
      this.jump(done);
      [this.block, this.chainExit] = [exit, outer];
      this.call(this.const(undefined), this.const(undefined), this.args(n.arguments));
      this.end("throw", [this.const(undefined)]);
      this.fallInto(done);
      return result;
    }
    if (callee.name === "eval" && !callee.v)
      return this.call(this.expr(callee), this.const(undefined), this.args(n.arguments));
    const v: Var | undefined = callee.type === "Identifier" ? callee.v : undefined;
    const known: Fn | undefined = v?.kind === "self" ? v.fn : v?.reassigned ? undefined : v?.value?.fn;
    if (known && !this.isGlobal(v!) && known !== this.code.root.fn && !n.optional) {
      const [f, { regs, spread }] = [this.expr(callee), this.args(n.arguments)];
      this.emit("callable", [f]);
      return this.emit("call", [f, this.const(undefined), ...regs], { spread, known, awaited: this.shareJob() });
    }
    // Each level of these would double the code of the arguments.
    if (
      callee.property?.name === "call" &&
      !this.fn.prelude &&
      n.end - callee.end > 400 &&
      callee.object.type !== "Super"
    ) {
      const object = this.optional(callee, this.expr(callee.object));
      return this.call(this.optional(n, this.member(callee, object)), object, this.args(n.arguments));
    }
    return super.callExpression(n);
  }
  /** The smallest built-ins are called directly if the method turns out to be one, so that they are inlined. */
  override callMethod(name: string | null, method: Reg, object: Reg, args: Args): Reg {
    const { String, Array } = this.snapshot.realm;
    const [holder, kind] = /^(charCodeAt|charAt|codePointAt)$/.test(name!)
      ? [String, "string"]
      : /^(push|pop)$/.test(name!)
        ? [Array, "%array"]
        : [];
    if (!holder || args.spread || args.regs.length > 1) return super.callMethod(name, method, object, args);
    const [result, builtin] = [this.nextReg++, this.const(holder.prototype[name!])];
    const [done, other] = [this.newBlock(), this.newBlock()];
    const require = (test: Reg) => this.if(test, undefined, () => this.jump(other));
    require(this.emit("seq", [method, builtin]));
    require(this.is(object, kind!));
    if (holder === String && args.regs.length) require(this.is(args.regs[0], "number"));
    this.emit("mov", [this.call(builtin, object, args)], null, result);
    this.jump(done);
    this.block = other;
    this.emit("mov", [this.call(method, object, args)], null, result);
    this.fallInto(done);
    return result;
  }
  override objectLiteral(n: Node): Reg {
    const keys: string[] = [];
    const values: Reg[] = [];
    const home: Var | undefined = n.implied?.vars.get("%home");
    let object: Reg | undefined;
    const start = () => (object ??= this.emit("object", values, { keys, open: true, room: n.properties.length }));
    if (home?.refs.length) this.initialize(home, start());
    for (const p of n.properties) {
      const name = p.key && !p.computed ? String(p.key.name ?? p.key.value) : undefined;
      if (p.type === "SpreadElement") this.copy(start(), this.expr(p.argument));
      else if (p.kind !== "init") this.#member(start(), p, this.#propertyKey(p), 0);
      else if (name === "__proto__" && !p.shorthand && !p.method)
        this.helper("setLiteralPrototype", start(), this.expr(p.value));
      else if (
        object === undefined &&
        name !== undefined &&
        !/^-?\d/.test(name) &&
        !keys.includes(name) &&
        keys.length < MAX_LITERAL_KEYS
      )
        (values.push(this.expr(p.value)), keys.push(name));
      else {
        const [to, key] = [start(), this.#propertyKey(p)];
        this.emit("set", [to, key, this.#named(p, key)], "define");
      }
    }
    // Reading the elements that this lacks would make it dynamic, and with it the result. An empty array inherits as many.
    const { callee, arguments: [first] = [] } = n.parent ?? {};
    const isBlank = first === n && `${keys}` === "length" && callee.property?.name === "from" && !callee.object.v;
    if (isBlank && !object && this.snapshot.awaits && /Array$/.test(callee.object.name))
      (keys.push(HIDDEN + "blank"), values.push(this.emit("array")));
    return object ?? this.emit("object", values, { keys, tag: "" });
  }
  protected override step(iterator: Reg, stop: () => void): Reg {
    if (this.snapshot.parts) return this.#step(iterator, stop);
    const [result, done] = [this.nextReg++, this.newBlock()];
    this.if(this.helper("stepsInRuntime", iterator), () => {
      this.emit("mov", [this.helper("nextEntry", iterator)], null, result);
      this.if(this.helper("endsEntries", result), stop);
      this.if(this.helper("isKnownEntry", result), () => this.jump(done));
    });
    this.emit("mov", [this.#step(iterator, stop)], null, result);
    this.fallInto(done);
    return result;
  }
  #step(iterator: Reg, stop: () => void): Reg {
    if (this.fn.prelude || !this.snapshot.words?.has("yield")) return super.step(iterator, stop);
    this.if(this.helper("stepOf", iterator), undefined, stop);
    return this.helper("currentOf", iterator);
  }
  #delegate(source: Reg): Reg {
    const member = (object: Reg, key: string) => this.get(object, this.const(key));
    const iterator = this.call(this.get(source, this.const(Symbol.iterator)), source, listed());
    const next = member(iterator, "next");
    const [mode, sent] = [this.const(0), this.const(undefined)];
    const [head, done] = [this.newBlock(), this.newBlock()];
    this.fallInto(head);
    const step = this.helper("delegateStep", iterator, next, mode, sent);
    this.if(member(step, "done"), () => this.jump(done));
    this.emit("store", [this.frame, member(step, "value")], HIDDEN + "value");
    this.move(sent, this.suspend());
    this.move(mode, this.sentMode);
    this.jump(head);
    this.block = done;
    const value = member(step, "value");
    this.if(this.emit("seq", [mode, this.const(1)]), () => this.return(value));
    return value;
  }
  override evaluate(n: Node): Reg {
    switch (n.type) {
      case "MemberExpression": {
        if (n.object.meta?.name !== "import" || n.computed) break;
        const known = constantsOfMeta(this.snapshot.script);
        if (Object.hasOwn(known, n.property.name)) return this.const(known[n.property.name]);
        break;
      }
      case "ObjectExpression":
        if (isOfUnseenBuffer(n)) return this.helper("optionsIfSeen", super.evaluate(n));
        break;
      case "MetaProperty":
        if (n.isUndefined) break;
        return n.v ? this.read(n) : this.helper("importMeta");
      case "ImportExpression":
        if (this.importsMembers(n)) break;
        return this.helper(
          "importModule",
          this.expr(n.source),
          n.options ? this.expr(n.options) : this.const(undefined),
        );
      case "YieldExpression":
        if (n.delegate && !this.fn.node.async) return this.#delegate(this.expr(n.argument));
        break;
      case "UnaryExpression": {
        if (n.operator !== "delete") break;
        const { argument } = n;
        if (argument.type === "Identifier")
          return argument.v
            ? this.const(false)
            : this.helper("deleteQuietly", this.const(this.snapshot.realm), this.const(argument.name));
        if (argument.type === "ChainExpression") {
          const result = this.expr({ ...argument, expression: { ...n, argument: argument.expression } });
          if (this.fn.isSloppy) return this.emit("not", [this.emit("seq", [result, this.const(false)])]);
        } else if (argument.type !== "MemberExpression") this.expr(argument);
        else if (argument.object.type === "Super")
          this.helper("throwReferenceError", this.const("Cannot delete a super property"));
        else {
          const operands = [this.optional(argument, this.expr(argument.object)), this.key(argument)];
          if (argument.property.name === "stack" && !argument.computed) this.helper("ownStack", operands[0]);
          this.emit("nonnull", [operands[0]]);
          if (this.fn.isSloppy)
            return this.unmapping(n, operands, () =>
              this.helper(this.isSloppy ? "deleteQuietly" : "deleteStrictly", ...operands),
            );
          this.emit("delete", operands);
        }
        return this.const(true);
      }
    }
    return super.evaluate(n);
  }
}

/** A generator that is run like an async function, or makes a weak reference. A mere iterator is much faster if it keeps nothing. */
const seemsToWait = (generator: Node) =>
  !!generator.parent?.arguments?.includes(generator) ||
  contains(generator.body, n =>
    n.type === "YieldExpression"
      ? !n.delegate && n.parent.type !== "ExpressionStatement"
      : n.name === "WeakRef" || n.name === "register" || n.name === "signal",
  );
