// Syntax tree to register code. Parameter 0 is the closure, 1 is `this`, and the arguments follow.

import { HIDDEN, isFunction, needsCell, type Fn, type Node, type Scope, type Var } from "./scope";
import type { Closure, Global, Key, Snapshot } from "./snapshot";
import { liveRegisters, type RegBlock } from "./ssa";
import { UNREACHED } from "./signatures";
import { TYPEOF } from "./types";

/** A function, and the build-time closure whose variables it sees as globals. */
export interface Code {
  fn: Fn;
  root: Closure;
  /** The entry that continues a suspended generator or async function. */
  resume?: RegBlock;
  /** Of a class made at run time. All of its evaluations share one, and an instance points at the closure that has the variables. */
  prototype?: object;
  sharesCaptures?: boolean;
}

/** As an argument count: the arguments come as one array. */
export const SPREAD = -1;
const MAX_EXPANSION = 12;

type Reg = number;
type Args = { regs: Reg[]; spread: boolean };
type Handling = Pick<RegBlock, "handler" | "guarded">;
interface Control extends Handling {
  labels?: string[];
  break?: RegBlock;
  continue?: RegBlock;
  unlabeled?: boolean;
  cleanup?: () => void;
}

const COMPARISONS: Record<string, string> = { "<": "lt", "<=": "le", ">": "gt", ">=": "ge", "===": "seq", "==": "leq" };
const VALUE = HIDDEN + "value";
const READY = HIDDEN + "ready";
const STATE = HIDDEN + "state";
const captureKey = (v: Var) => `${HIDDEN}${v.name}_${v.id}`;
export const capturedName = (key: Key) => String(key).match(`^${HIDDEN}(\\D.*)_\\d+$`)?.[1];
const classKey = (n: Node) => `${HIDDEN}class ${n.start}`;
export const isClassKey = (key: Key) => typeof key === "string" && key.startsWith(`${HIDDEN}class `);
const implicitVar = (fn: Fn, name: string) => fn.scope.parent!.vars.get(name);

export const isVariadic = (fn: Fn) =>
  !!implicitVar(fn, "arguments")?.refs.length || fn.node.params?.at(-1)?.type === "RestElement";
export const usesThis = (fn: Fn) => !!implicitVar(fn, "this")?.refs.length;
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
export const hasDirective = (fn: Fn, text: string) =>
  fn.prelude && !!fn.node.body.body?.some?.((s: Node) => s.directive === text);

let nextSite = 1;

export class Lowering {
  handling: Handling = { handler: null, guarded: false };
  block = this.newBlock();
  entry = this.block;
  nextReg = 0;
  regs = new Map<Var, Reg>();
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
  promise = 0;
  /** In a derived constructor, whether `super()` has returned. */
  superDone?: Reg;
  /** The variables whose initialization has been lowered. */
  initialized = new Set<Var>();

  constructor(
    public snapshot: Snapshot,
    public code: Code,
    readonly argc: number,
  ) {
    const fn = (this.fn = code.fn);
    const n = (this.node = fn.node);
    this.self = this.emit("param", [], 0);
    this.receiver = this.emit("param", [], 1);
    const args = Array.from({ length: argc === SPREAD ? 1 : argc }, (_, i) => this.emit("param", [], i + 2));
    if (code.sharesCaptures && [...fn.free].some(v => !this.global(v))) {
      this.self = this.get(this.receiver, this.const(classKey(n.parent.parent.parent)));
      this.if(this.self, undefined, () => this.unsupported("a method of a run-time class on another object"));
    }
    if (code.prototype) this.emit("set", [this.receiver, this.const(classKey(fn.classNode)), this.self], "define");
    const given = { regs: args, spread: argc === SPREAD };
    if (fn.parent && snapshot.units.has(n)) {
      this.end("ret", [this.runInEngine(n, given)]);
      return;
    }
    if (snapshot.mixed && code.root.fn === fn && snapshot.paths.has(code.root.native)) this.forwardIfRemote(given);
    const expected = code.root.fn === fn && code.root.receiver;
    if (expected) {
      const fits =
        typeof expected === "string"
          ? this.is(this.receiver, expected)
          : this.emit("instanceof", [this.receiver, this.const(expected)]);
      const helper =
        expected === "%indexed" ? "notAnArray" : TYPEOF.includes(expected as string) ? "onWrapper" : "badReceiver";
      this.if(fits, undefined, () =>
        this.end("ret", [
          this.helperWith(helper, [this.receiver, this.const(code.root.native), this.const(expected)], given),
        ]),
      );
    }
    if (fn.classNode?.superClass) this.superDone = this.const(false);
    if (fn.self) this.initialize(fn.self, this.self);
    if (usesThis(fn)) this.initialize(implicitVar(fn, "this")!, this.receiver);
    const body = () => this.scoped(fn.scope.parent!, () => this.scoped(fn.scope, run));
    const run = () => {
      if (!fn.parent) this.topLevel();
      else {
        this.enter(fn.scope);
        if (fn.classNode && !fn.classNode.superClass) this.classFields();
        this.parameters(given);
        if (expected && n.params[0]?.name === "f") this.emit("callable", [this.holder(n.params[0].v)]);
        if (n.generator && n.async) {
          this.promise = this.helper("newAsyncGenerator");
          this.suspend();
          const steps = () => (this.statements(n.body.body, fn.scope), this.return(this.const(undefined)));
          return this.try(true, steps, error => this.invoke(this.promise, HIDDEN + "fail", error));
        }
        if (n.generator) this.afterYield(this.suspend());
        if (n.expression) return this.return(this.expr(n.body));
        this.statements(n.body.body, fn.scope);
      }
      this.return(this.const(undefined));
    };
    if (n.async && !n.generator) {
      this.promise = this.helper("newPromise");
      this.suspend();
      this.try(true, body, error => this.helper(fn.parent ? "rejectPromise" : "rejectModule", this.promise, error));
    } else body();
    this.end("ret", [this.const(undefined)]);
    if (this.suspensions.length) this.splitCoroutine();
  }

  newBlock(): RegBlock {
    return { instrs: [], succs: [], ...this.handling };
  }
  emit(op: string, args: Reg[] = [], x?: unknown, dst = this.nextReg++): Reg {
    this.block.instrs.push({ op, dst, args, x, site: nextSite++, node: this.node });
    return dst;
  }
  end(op: string, args: Reg[], succs: RegBlock[] = []) {
    this.keep();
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
    if (this.handling.handler) this.fallInto();
  }
  const(value: unknown) {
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
      () => this.emit("copy", [to, from], "define"),
      () => this.helper("spreadSlowly", to, from, ...except),
    );
  }
  invoke(object: Reg, key: string, ...regs: Reg[]) {
    return this.call(this.get(object, this.const(key)), object, { regs, spread: false });
  }
  call(callee: Reg, receiver: Reg, { regs, spread }: Args, explicitThis = false) {
    this.emit("callable", [callee]);
    return this.emit("call", [callee, receiver, ...regs], { spread, explicitThis });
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
  try(guarded: boolean, body: () => void, onError: (error: Reg) => void) {
    const outer = this.handling;
    const handler = this.newBlock();
    const done = this.newBlock();
    this.setHandling({ handler, guarded: guarded || outer.guarded });
    body();
    this.handling = outer;
    this.jump(done);
    this.block = handler;
    onError(this.emit("catch"));
    this.fallInto(done);
  }
  within(control: Partial<Control>, body: () => void) {
    this.controls.push({ ...control, ...this.handling });
    body();
    this.controls.pop();
  }
  /** Runs the cleanups of everything above `depth`, then `exit`. */
  leave(depth: number, exit: () => void) {
    const { controls, handling } = this;
    for (let i = controls.length - 1; i > depth; i--) {
      if (!controls[i].cleanup) continue;
      this.controls = controls.slice(0, i);
      this.setHandling(controls[i]);
      controls[i].cleanup!();
    }
    exit();
    this.controls = controls;
    this.setHandling(handling);
  }
  return(value: Reg) {
    this.leave(-1, () => {
      if (this.superDone !== undefined) {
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
      if (this.fn.node.async && this.fn.node.generator) this.invoke(this.promise, HIDDEN + "finish", value);
      else if (this.fn.node.async) this.helper("resolvePromise", this.promise, value);
      else if (this.fn.node.generator) this.emit("store", [this.frame, value], HIDDEN + "result");
      else return this.end("ret", [value]);
      this.end("ret", [this.const(false)]);
    });
  }

  // Variables

  reg(v: Var): Reg {
    if (!this.regs.has(v)) this.regs.set(v, this.nextReg++);
    return this.regs.get(v)!;
  }
  global(v: Var): Global | undefined {
    const { root } = this.code;
    let owner: Fn | null = v.fn;
    while (owner && owner !== root.fn) owner = owner.parent;
    if (!owner || (v.captured && v.scope === this.snapshot.main.scope)) return this.snapshot.global(v, root.env);
  }
  /** The variable's value, or its cell if it has one. */
  holder(v: Var): Reg {
    return v.fn === this.fn ? this.emit("mov", [this.reg(v)]) : this.emit("load", [this.self], captureKey(v));
  }
  newCell(v: Var, key: string, value: Reg) {
    this.move(this.reg(v), this.emit("cell", [value], { v, keys: [key] }));
  }
  /** A weak field can tell when its target goes, so variables then hold on to their values for as long as they are in scope. */
  keep() {
    if (this.fn.prelude || !this.snapshot.signatures.weak.length || !this.scopes.length) return;
    const vars = this.scopes.flatMap(scope => [...scope.vars.values()]);
    const closure = this.fn.parent && this.suspensions.length ? [this.self] : [];
    this.emit("keep", [...closure, ...vars.flatMap(v => this.regs.get(v) ?? this.lists.get(v) ?? [])]);
  }
  scoped(scope: Scope | undefined, body: () => void) {
    if (!scope) return body();
    this.scopes.push(scope);
    body();
    this.keep();
    this.scopes.pop();
  }
  enter(scope: Scope) {
    for (const v of scope.vars.values()) {
      this.initialized.delete(v);
      if (!v.early || this.global(v)) continue;
      if (!needsCell(v)) this.move(this.reg(v), this.const(undefined));
      else if (v.kind === "var") this.newCell(v, VALUE, this.const(undefined));
      else this.newCell(v, READY, this.const(false));
    }
  }
  initialize(v: Var, value: Reg) {
    this.initialized.add(v);
    if (v.kind === "var" && v.reassigned) this.keep();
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
      this.helper("throwReferenceError", this.const(`Cannot access '${v.name}' before initialization.`));
    const global = this.global(v);
    if (global) global.initialized || this.if(this.emit("gready", [], global), undefined, fail);
    else if (v.kind === "param" && v.fn === this.fn && !this.initialized.has(v)) fail();
    else if (!v.early || v.kind === "var") return;
    else if (needsCell(v)) this.if(this.emit("load", [this.holder(v)], READY), undefined, fail);
    else if (v.kind !== "function" && id.start < v.ready && !this.initialized.has(v)) fail();
  }
  checkSuper(done: boolean) {
    if (this.superDone === undefined) return;
    const message = done
      ? "'super()' must be called in derived constructor before accessing |this| or returning non-object."
      : "'super()' can't be called more than once in a constructor.";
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
    this.checkReady(id);
    const global = this.global(v);
    if (global) return global.constant ? this.const(global.value) : this.emit("gget", [], global);
    return needsCell(v) ? this.emit("load", [this.holder(v)], VALUE) : this.holder(v);
  }
  write(id: Node, value: Reg): unknown {
    const v: Var | undefined = id.v;
    if (!v && !(id.name in this.snapshot.realm)) return this.read(id);
    if (!v) return this.unsupported(`assignment to the global ${id.name}`);
    this.checkReady(id);
    if (v.kind === "const" || v.kind === "self")
      return this.helper("throwTypeError", this.const("Attempted to assign to readonly property."));
    const global = this.global(v);
    if (global) this.emit("gset", [value], global);
    else if (needsCell(v)) this.emit("store", [this.holder(v), value], VALUE);
    else {
      this.keep();
      this.move(this.reg(v), value);
    }
  }
  key(n: Node): Reg {
    const key = n.key ?? n.property;
    return n.computed ? this.expr(key) : this.const(key.slot ?? key.name ?? String(key.value));
  }
  branded(member: Node, object: Reg): Reg {
    if (!member.property.slot || (this.fn.classNode && member.object.type === "ThisExpression")) return object;
    const fail = () => this.helper("throwTypeError", this.const("Cannot access invalid private field"));
    this.if(
      this.is(object, "%object"),
      () => this.if(this.emit("has", [object, this.key(member)]), undefined, fail),
      fail,
    );
    return object;
  }
  place(n: Node): { read(): Reg; write(value: Reg): unknown } {
    if (n.type === "Identifier") return { read: () => this.read(n), write: value => this.write(n, value) };
    const object = this.expr(n.object);
    const key = this.key(n);
    this.branded(n, object);
    const pair = { store: -1 };
    const suspensions = this.suspensions.length;
    return {
      read: () => this.get(object, key, pair),
      write: value => {
        this.emit("nonnull", [object]);
        // Across a suspension, the converted key would not be saved.
        if (this.suspensions.length === suspensions) pair.store = nextSite;
        this.emit("set", [object, key, value]);
      },
    };
  }
  bind(p: Node, value: Reg, declaring: boolean): unknown {
    switch (p.type) {
      case "AssignmentPattern": {
        const chosen = this.if(
          this.is(value, "undefined"),
          () => this.expr(p.right),
          () => value,
        );
        return this.bind(p.left, chosen, declaring);
      }
      case "ArrayPattern": {
        const list = this.if(
          this.is(value, "%array"),
          () => value,
          () => this.helper("take", value),
        );
        const either = (ofArray: (() => Reg) | undefined, method: string) =>
          this.if(this.is(list, "%array"), ofArray, () => this.invoke(list, HIDDEN + method));
        const bindAll = () =>
          p.elements.forEach((e: Node, i: number) => {
            if (e?.type === "RestElement")
              this.bind(
                e.argument,
                either(() => this.helper("tail", list, this.const(i)), "rest"),
                declaring,
              );
            else if (e)
              this.bind(
                e,
                either(() => this.get(list, this.const(i)), "next"),
                declaring,
              );
            else either(undefined, "skip");
          });
        if (this.fn.prelude || p.elements.every((e: Node) => !e || (declaring && e.type === "Identifier"))) bindAll();
        else
          this.within({ labels: [], cleanup: () => either(undefined, "close") }, () =>
            this.try(false, bindAll, error => (either(undefined, "abandon"), this.end("throw", [error]))),
          );
        return either(undefined, "close");
      }
      case "ObjectPattern": {
        this.emit("nonnull", [value]);
        const keys: Reg[] = [];
        for (const q of p.properties) {
          if (q.type === "RestElement") {
            const rest = this.emit("object", [], { keys: [] });
            this.copy(rest, value, keys);
            for (const key of keys) this.emit("delete", [rest, key]);
            this.bind(q.argument, rest, declaring);
          } else {
            keys.push(this.key(q));
            this.bind(q.value, this.get(value, keys.at(-1)!), declaring);
          }
        }
        return;
      }
    }
    return declaring ? this.initialize(p.v, value) : this.place(p).write(value);
  }

  // Functions

  helperWith(name: string, first: Reg[], { regs, spread }: Args) {
    const all = spread ? [this.helper("append", this.emit("array", first), regs[0])] : [...first, ...regs];
    return this.emit("call", [this.const(this.snapshot.prelude(name)), this.const(undefined), ...all], { spread });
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
      this.if(this.is(operand, /^(define|assign|freeze|set)/.test(native.name) ? "%host" : "%remote"), () =>
        this.end("ret", [this.helperWith("engine", first(), args)]),
      );
  }
  runInEngine(n: Node, args: Args = { regs: [], spread: false }): Reg {
    const unit = this.snapshot.units.get(n)!;
    const captures = unit.variables.filter(v => !this.global(v));
    if (!captures.every(v => this.fn.free.has(v)))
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
      { code: { ...this.code, resume }, keys: captures.map(captureKey) },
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
    for (const f of this.snapshot.postponed.keys()) this.call(this.const(f), this.const(undefined), this.args([]));
    for (const s of this.snapshot.rest) this.statement(s);
  }
  parameters({ regs, spread }: Args) {
    const list = (target: Node, from: number) => {
      const v: Var | undefined = target.v;
      const onlyRead = ({ node }: Var["refs"][0]) => {
        const p = node.parent;
        if (p.type === "SpreadElement") return true;
        if (p.type === "CallExpression") return p.callee.property?.name === "apply" && p.arguments[1] === node;
        const q = p.parent;
        const isRead =
          q.left === p
            ? /Binary|Logical/.test(q.type)
            : /Binary|Logical|Conditional|Declarator|If|Switch|Return/.test(q.type) ||
              q.right === p ||
              q.operator === "!" ||
              q.arguments?.includes(p);
        return (
          p.object === node && isRead && (p.computed ? p.property.type === "Literal" : p.property.name === "length")
        );
      };
      if (spread) this.bind(target, this.helper("tail", regs[0], this.const(from)), true);
      else if (v && !v.captured && !v.reassigned && (this.fn.prelude || v.refs.every(onlyRead)))
        this.lists.set(v, regs.slice(from));
      else this.bind(target, this.emit("array", regs.slice(from)), true);
    };
    const all = implicitVar(this.fn, "arguments");
    // These uses cannot tell `arguments` from an array.
    const asList = ({ parent: p }: Node): boolean =>
      (p.init?.v === all && p.id.v?.refs.every((r: Var["refs"][0]) => asList(r.node))) ||
      /^(SpreadElement|ForOfStatement)$/.test(p.type) ||
      p.computed ||
      /^(length|apply|call|from)$/.test((p.callee ?? p).property?.name);
    if (all?.refs.some(r => !asList(r.node))) {
      const object = this.emit("array", spread ? [] : regs, this.snapshot.prelude("ARGUMENTS"));
      if (spread) this.helper("append", object, regs[0]);
      this.initialize(all, object);
    } else if (all?.refs.length) list({ v: all }, 0);
    this.fn.node.params.forEach((p: Node, i: number) => {
      if (p.type === "RestElement") list(p.argument, i);
      else this.bind(p, spread ? this.get(regs[0], this.const(i)) : (regs[i] ?? this.const(undefined)), true);
    });
  }
  classFields() {
    for (const m of this.fn.classNode.body.body) {
      if (m.type !== "PropertyDefinition" || m.static) continue;
      const key = m.computed && m.key.type !== "Literal" ? this.unsupported("computed class fields") : this.key(m);
      const value = m.value ? this.expr(m.value) : this.const(undefined);
      this.emit("set", [this.receiver, key, value], m.value ? "define" : "declare");
    }
  }
  closure(n: Node): Reg {
    const captures = [...(n.fn as Fn).free].filter(v => !this.global(v));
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
      (n.id && n.type === "ClassExpression") ||
      members.some(m => m.static || m.computed || !m.key || m.key.slot)
    )
      return this.unsupported("a class created at run time");
    const methods = members.filter(m => m.type === "MethodDefinition" && m.kind !== "constructor");
    if (!(n.prototypes ??= new Map()).has(root)) {
      const prototype = Object.create(snapshot.realm.Object.prototype, {
        constructor: { get: snapshot.prelude("slotGetter")(classKey(n)) },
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

  suspend(): Reg {
    this.fallInto();
    this.suspensions.push(this.block);
    this.fallInto();
    return this.emit("mov", [this.sentValue]);
  }
  afterYield(sent: Reg): Reg {
    const mode = (n: number) => this.emit("seq", [this.sentMode, this.const(n)]);
    this.if(mode(2), () => this.end("throw", [sent]));
    this.if(mode(1), () => this.return(sent));
    return sent;
  }
  await(value: Reg): Reg {
    const promise = this.helper("toPromise", value);
    this.helper("subscribe", promise, this.frame);
    this.suspend();
    return this.helper("settledValue", promise);
  }
  yield(value: Reg): Reg {
    if (this.fn.node.async) {
      this.if(this.invoke(this.promise, HIDDEN + "yield", this.await(value)), undefined, () => void this.suspend());
      const sent = this.invoke(this.promise, HIDDEN + "sent");
      this.if(this.invoke(this.promise, HIDDEN + "returns"), () => this.return(this.await(sent)));
      return sent;
    }
    this.emit("store", [this.frame, value], VALUE);
    return this.afterYield(this.suspend());
  }
  delegateAsync(source: Reg): Reg {
    const member = (object: Reg, key: string) => this.get(object, this.const(key));
    const iterator = this.helper("iterateAsync", source);
    const next = member(iterator, "next");
    const [mode, sent] = [this.const(0), this.const(undefined)];
    const returns = () => this.emit("seq", [mode, this.const(1)]);
    const [head, done] = [this.newBlock(), this.newBlock()];
    this.fallInto(head);
    const method = this.if(
      mode,
      () =>
        this.if(
          returns(),
          () => member(iterator, "return"),
          () => member(iterator, "throw"),
        ),
      () => next,
    );
    this.if(this.is(method, "%nullish"), () =>
      this.if(
        returns(),
        () => this.return(this.await(sent)),
        () => void this.await(this.helper("closeIfPossible", iterator)),
      ),
    );
    const step = this.helper(
      "iteratorResult",
      this.await(this.call(method, iterator, { regs: [sent], spread: false })),
    );
    this.if(member(step, "done"), () => this.jump(done));
    this.if(this.invoke(this.promise, HIDDEN + "yield", member(step, "value")), undefined, () => void this.suspend());
    const request = this.invoke(this.promise, HIDDEN + "first");
    this.move(mode, member(request, "mode"));
    this.move(sent, member(request, "value"));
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
  /** The frame is a closure whose fields are the registers that live across a suspension. */
  splitCoroutine() {
    const live = liveRegisters(this.entry);
    this.handling = { handler: null, guarded: false };
    const resume = (this.block = this.newBlock());
    this.emit("param", [], 0, this.frame);
    this.emit("param", [], 2, this.sentMode);
    this.emit("param", [], 3, this.sentValue);
    const state = this.emit("load", [this.frame], STATE);
    this.emit("store", [this.frame, this.const(-1)], STATE);
    this.suspensions.forEach((point, index) => {
      const next = point.succs[0];
      if (!live.has(next)) return;
      const saved = [...live.get(next)!].filter(r => r > this.sentValue);
      const keys = saved.map(r => HIDDEN + r);
      this.if(this.emit("seq", [state, this.const(index)]), () => {
        saved.forEach((r, i) => this.emit("take", [this.frame], keys[i], r));
        this.jump(next);
      });
      const dispatch = this.block;
      this.block = Object.assign(point, { instrs: [], handler: null });
      if (index) {
        saved.forEach((r, i) => this.emit("store", [this.frame, r], keys[i]));
        this.emit("store", [this.frame, this.const(index)], STATE);
        this.end("ret", [this.const(true)]);
      } else {
        const frame = this.emit("closure", [this.const(0), this.const(undefined), ...saved], {
          code: { ...this.code, resume },
          keys: [STATE, HIDDEN + "result", ...keys],
        });
        const { async } = this.fn.node;
        if (async && this.fn.node.generator) this.emit("set", [this.promise, this.const(HIDDEN + "frame"), frame]);
        else if (async) this.emit("call", [frame, this.const(undefined)], {});
        this.end("ret", [async ? this.promise : this.helper("newGenerator", frame)]);
      }
      this.block = dispatch;
    });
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
  iterate(source: Reg, labels: string[], body: (value: Reg) => void): Reg {
    const indexed = () => this.is(iterator, "%indexed");
    const iterator = this.if(
      this.is(source, "%indexed"),
      () => source,
      () => this.helper("iterate", source),
    );
    const index = this.const(0);
    const [head, done] = [this.newBlock(), this.newBlock()];
    const stop = () => this.jump(done);
    this.fallInto(head);
    const value = this.if(
      indexed(),
      () => {
        this.if(this.emit("lt", [index, this.get(iterator, this.const("length"))]), undefined, stop);
        const element = this.emit("at", [iterator, index]);
        this.move(index, this.emit("binary", [index, this.const(1)], "+"));
        return element;
      },
      () => {
        this.if(this.invoke(iterator, HIDDEN + "step"), undefined, stop);
        return this.invoke(iterator, HIDDEN + "current");
      },
    );
    const close = (how: string) => void this.if(indexed(), undefined, () => this.invoke(iterator, HIDDEN + how));
    this.loopBody(head, done, labels, close, () => body(value));
    return iterator;
  }
  iterateAsync(source: Reg, labels: string[], body: (value: Reg) => void) {
    const iterator = this.helper("iterateAsync", source);
    const member = (object: Reg, key: string) => this.get(object, this.const(key));
    const result = (method: Reg) =>
      this.helper("iteratorResult", this.await(this.call(method, iterator, this.args([]))));
    const next = member(iterator, "next");
    const [head, done] = [this.newBlock(), this.newBlock()];
    this.fallInto(head);
    const step = result(next);
    this.if(member(step, "done"), () => this.jump(done));
    const value = member(step, "value");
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
  /** Unless the loop is `guarded`, an error that nothing catches ends the process without closing the iterator. */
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
  statement(n: Node, labels: string[] = []): void {
    this.scoped(/^For(In|Of)/.test(n.type) ? undefined : n.scope, () => this.#statement(n, labels));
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
      case "ExpressionStatement":
        return void (n.directive || this.expr(n.expression));
      case "BlockStatement":
        this.enter(n.scope);
        return this.statements(n.body, n.scope);
      case "VariableDeclaration":
        if (n.kind.includes("using")) this.unsupported("using");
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
        if (n.left.kind?.includes("using")) this.unsupported("using");
        const subject = this.expr(n.right);
        const keys = n.type === "ForInStatement";
        this[n.await ? "iterateAsync" : "iterate"](
          keys ? this.helper("namesOf", subject, this.const(true)) : subject,
          labels,
          value => {
            const body = () => {
              this.enter(n.scope);
              this.bind(n.left.declarations?.[0].id ?? n.left, value, !!n.left.declarations);
              this.scoped(n.scope, () => this.statement(n.body));
            };
            keys ? this.if(this.helper("isStillListed", subject, value), body) : body();
          },
        );
        return;
      }
      case "SwitchStatement": {
        const value = this.expr(n.discriminant);
        this.enter(n.scope);
        for (const f of n.scope.functions) this.initialize(f.id.v, this.closure(f));
        const bodies: RegBlock[] = n.cases.map(() => this.newBlock());
        const done = this.newBlock();
        n.cases.forEach((c: Node, i: number) => {
          if (c.test) this.if(this.emit("seq", [value, this.expr(c.test)]), () => this.jump(bodies[i]));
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
        const caught = () =>
          this.try(true, block, error => {
            this.enter(n.handler.scope);
            if (n.handler.param) this.bind(n.handler.param, error, true);
            this.scoped(n.handler.scope, () => this.statement(n.handler.body));
          });
        if (!n.finalizer) return caught();
        const cleanup = () => this.statement(n.finalizer);
        this.controls.push({ cleanup, ...this.handling });
        this.try(true, n.handler ? caught : block, error => {
          this.controls.pop();
          cleanup();
          this.end("throw", [error]);
        });
        return cleanup();
      }
    }
    this.unsupported(n.type);
  }

  // Expressions

  args(nodes: Node[]): Args {
    const regs: Reg[] = [];
    let array: Reg | undefined;
    for (const n of nodes) {
      const known = n?.type === "SpreadElement" ? this.lists.get(n.argument.v) : n && [this.expr(n)];
      if (known) for (const r of known) array === undefined ? regs.push(r) : this.emit("push", [array, r]);
      else if (n) this.helper("append", (array ??= this.emit("array", regs)), this.expr(n.argument));
      else this.helper("appendHole", (array ??= this.emit("array", regs)));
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
    const parent = Object.getPrototypeOf(home);
    const getter = (Object.prototype as any).__lookupGetter__.call(parent, n.property.name);
    if (getter) return this.call(this.const(getter), this.read(n.object), this.args([]));
    return this.get(this.const(parent), this.key(n));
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
    if (name === "load") return this.emit("load", [this.expr(nodes[0])], HIDDEN + nodes[1].value);
    if (name === "store")
      return this.emit("store", [this.expr(nodes[0]), this.expr(nodes[2])], HIDDEN + nodes[1].value);
    const { regs } = this.args(nodes);
    if (name === "region" || name === "noHeap") {
      this.emit("callable", regs);
      return this.emit("call", [regs[0], this.const(undefined)], { [name]: true });
    }
    if (name === "min" || name === "max") return this.emit("binary", regs, name);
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
      const { regs, spread } = this.args(n.arguments);
      this.emit("call", [parent, this.receiver, ...regs], { spread, explicitThis: true, super: true });
      this.checkSuper(false);
      this.move(this.superDone!, this.const(true));
      this.classFields();
      return this.receiver;
    }
    if (callee.type === "ChainExpression") return this.unsupported("a call of a parenthesized optional chain");
    if (callee.type !== "MemberExpression")
      return this.call(this.optional(n, this.expr(callee)), this.const(undefined), this.args(n.arguments));
    if (callee.object.type === "Super")
      return this.call(this.optional(n, this.superMember(callee)), this.read(callee.object), this.args(n.arguments));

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

    const object = this.branded(callee, this.optional(callee, this.expr(callee.object)));
    const method = this.optional(n, this.get(object, this.key(callee)));
    const [first, ...rest] = n.arguments;
    const ordinary = () => this.call(method, object, this.args(n.arguments));
    const forwarded = name === "apply" && rest.length === 1 && this.lists.get(rest[0].v);
    if (!first || first.type === "SpreadElement" || (name !== "call" && !forwarded)) return ordinary();
    return this.if(
      this.emit("seq", [method, this.const(realm.Function.prototype[name])]),
      () => this.call(object, this.expr(first), forwarded ? { regs: forwarded, spread: false } : this.args(rest), true),
      ordinary,
    );
  }
  objectLiteral(n: Node): Reg {
    const keys: string[] = [];
    const values: Reg[] = [];
    let object: Reg | undefined;
    let tag = "";
    const nameOf = (p: Node) => (p.key && !p.computed ? String(p.key.name ?? p.key.value) : undefined);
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
          this.snapshot.prelude("accessorFor")(...["get", "set"].map(kind => keys.find(key => key === slot(kind)))),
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
        if (a.operator === "typeof" && TYPEOF.includes(b.value))
          return this.is(this.typeofOperand(a.argument), b.value);
        const wraps = a.callee?.name === "Object" && !a.callee.v && a.arguments.length === 1;
        if (op === "===" && wraps && b.v && a.arguments[0].v === b.v) return this.is(this.expr(b), "%object");
        if (op === "==" && (b.raw === "null" || (b.name === "undefined" && !b.v)))
          return this.is(this.expr(a), "%nullish");
      }
    }
    const a = left.slot ? this.const(left.slot) : this.expr(left);
    const b = this.expr(right);
    if (op === "instanceof") return this.emit(op, [a, b]);
    if (op === "in") {
      this.if(this.is(b, "%object"), undefined, () => this.helper("throwTypeError", this.const("Not an Object.")));
      return this.emit("has", [b, a]);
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
    const value = isFunction(n) ? this.closure(n) : this.snapshot.units.has(n) ? this.runInEngine(n) : this.#expr(n);
    for (const { kind, rule } of expected) this.if(this.emit("is", [value], kind), undefined, () => broken(rule));
    this.node = outer;
    return value;
  }
  #expr(n: Node): Reg {
    switch (n.type) {
      case "Literal": {
        if (!n.regex) return this.const(n.value);
        const pattern = this.snapshot.prelude("knownPattern")(n.regex.pattern, n.regex.flags);
        if (this.snapshot.mixed && (!pattern || pattern.error))
          return this.helper(
            "engine",
            ...["new", this.snapshot.realm.RegExp, n.regex.pattern, n.regex.flags].map(x => this.const(x)),
          );
        return !pattern || pattern.error
          ? this.unsupported(pattern?.error ?? "this pattern")
          : this.helper("regExpLiteral", this.const(pattern));
      }
      case "Identifier":
      case "ThisExpression":
        return this.read(n);
      case "TemplateLiteral": {
        const parts: Reg[] = [];
        n.quasis.forEach((q: Node, i: number) => {
          if (q.value.cooked || !n.expressions.length) parts.push(this.const(q.value.cooked));
          if (!q.tail) parts.push(this.emit("tostring", [this.expr(n.expressions[i])]));
        });
        return parts.length === 1 ? parts[0] : this.emit("concat", parts);
      }
      case "TaggedTemplateExpression": {
        const texts = (kind: string) =>
          this.snapshot.realm.Array.from(n.quasi.quasis, (q: Node) => q.value[kind] ?? undefined);
        n.strings ??= Object.freeze(
          Object.defineProperty(texts("cooked"), "raw", { value: Object.freeze(texts("raw")) }),
        );
        return this.callExpression({
          callee: n.tag,
          arguments: [{ type: "Literal", value: n.strings }, ...n.quasi.expressions],
        });
      }
      case "MetaProperty":
        if (n.meta.name !== "new" || !this.fn.classNode) break;
        if (this.code.prototype) return this.self;
        return this.get(this.emit("prototypeOf", [this.receiver]), this.const("constructor"));
      case "ArrayExpression": {
        const { regs, spread } = this.args(n.elements);
        return spread ? regs[0] : this.emit("array", regs);
      }
      case "ObjectExpression":
        return this.objectLiteral(n);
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
          if (n.argument.type !== "MemberExpression") return this.unsupported("this use of delete");
          const operands = [this.expr(n.argument.object), this.key(n.argument)];
          this.emit("nonnull", [operands[0]]);
          this.emit("delete", operands);
          return this.const(true);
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
        if (!op) return assign(this.expr(n.right));
        if (["&&", "||", "??"].includes(op)) return this.logical(op, place!.read(), () => assign(this.expr(n.right)));
        return assign(this.emit("binary", [place!.read(), this.expr(n.right)], op));
      }
      case "MemberExpression": {
        if (n.object.meta?.name === "import" && n.property.name === "require")
          return this.const(this.snapshot.realm.__module);
        if (n.object.type === "Super") return this.superMember(n);
        const list = this.lists.get(n.object.v);
        if (list && !n.computed && n.property.name === "length") return this.const(list.length);
        if (list && typeof n.property.value === "number") return list[n.property.value] ?? this.const(undefined);
        return this.get(this.branded(n, this.optional(n, this.expr(n.object))), this.key(n));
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
        const { regs, spread } = this.args(n.arguments);
        this.emit("callable", [callee]);
        return this.emit("new", [callee, this.const(undefined), ...regs], { spread });
      }
      case "YieldExpression": {
        const value = n.argument ? this.expr(n.argument) : this.const(undefined);
        if (!n.delegate) return this.yield(value);
        if (this.fn.node.async) return this.delegateAsync(value);
        const inner = this.iterate(value, [], item => {
          this.emit("store", [this.frame, item], VALUE);
          const sent = this.suspend();
          this.helper("checkDelegated", this.sentMode, sent);
          this.afterYield(sent);
        });
        return this.helper("delegatedResult", inner);
      }
      case "AwaitExpression":
        return this.await(this.expr(n.argument));
    }
    return n.type === "ClassExpression" ? this.class(n) : this.unsupported(n.type);
  }
}
