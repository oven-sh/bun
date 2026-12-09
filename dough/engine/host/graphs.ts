"use dough";
// `Bun.ModuleGraph`: modules with a registry, globals and a context of their own
import { atom, weak } from "dough";
import { hangBell } from "../../bun/net/bell.ts";
import { claim, currentOwner, isLeftOver, loop, openFor, Owner, Owners, Possession } from "../../bun/net/poller.ts";
import { forgetWaiters } from "../builtins/atomics.ts";
import * as E from "../index.ts";
import { JSObject, Loose, P, realm, Scope } from "../index.ts";
import type { JS } from "../index.ts";
import { throwCoded } from "../web/dom-exception.ts";
import { isBuiltin } from "./commonjs.ts";
import { inRealm } from "./contexts.ts";
import { enter, leave } from "./loop.ts";
import { eachGlobal, former } from "./renewal.ts";
import { callback, errorWithCode, expose, specificType, text, typeError, whenCollected } from "./system.ts";

/** The modules of the program itself, or those of a graph */
export class Space extends E.Modules {
  /** What `require.cache` has, apart from the ES modules */
  readonly required: Gc<Map<E.Key, JS>> = new Map<E.Key, JS>();
  cache: JS = undefined;
  /** What plugins have said after a while. Null if they pass it on. */
  readonly answers = new Map<string, JS>();
  graph: Graph | null = null;

  constructor(
    /** Null for the global one */
    readonly around: Scope | null,
    /** Null for the first one */
    private readonly realm: E.Realm | null = null,
  ) {
    super();
  }

  get isOpen(): boolean {
    return this.graph?.tenant.isStopped !== true;
  }

  expectOpen(): void {
    if (!this.isOpen) throw errorWithCode(realm.errorProto, "ERR_INVALID_STATE", "ModuleGraph has been disposed");
  }

  isDeaf(): boolean {
    return !this.isOpen && isOver(E.asyncContext.current);
  }

  loading(body: () => void): void {
    if (this.realm === null) body();
    else inRealm(this.realm, () => void body());
  }

  evaluating(body: () => void): void {
    E.lessons.hasRun = true;
    const graph = this.graph;
    if (graph === null) return this.loading(body);
    this.expectOpen();
    if (currentGraph() === graph) body();
    else E.inContext(graph.frame, body);
  }
}

export let home = new Space(null);
eachGlobal<Space>(it => former(home, (home = it)), () => new Space(null, realm === E.outlasting.realm ? realm : null));

/** What `bun test --isolate` ends together with a file */
class TestFile {
  /** Of what belongs to no graph */
  private owner: Owner | null = null;
  /** Of what the lasting global object opens meanwhile */
  guest: Owner | null = null;
  graph: Graph | null = null;
  private readonly finished: Graph[] = [];

  get space(): Space {
    return this.graph?.space ?? home;
  }

  get resident(): Owner | null {
    return this.owner === null || E.outlasting.other === null ? this.owner : (this.guest ??= new Owner());
  }

  clearOut(): void {
    this.guest?.clearOut();
    this.owner?.clearOut();
  }

  run(body: () => JS): JS {
    return this.graph === null ? body() : E.inContext(this.graph.frame, body);
  }

  moveIn(): void {
    keepOwners();
    this.owner ??= new Owner();
  }

  enterGraph(): void {
    this.graph = inGraph(null, () => newGraph(E.rootShape(E.getV(classOfGraphs(), "prototype") as JSObject), null, undefined));
  }

  moveOut(): void {
    const { owner, guest, graph } = this;
    if (guest !== null) tenants.stop(guest);
    if (owner !== null) tenants.stop(owner);
    this.owner = this.guest = this.graph = null;
    E.asyncContext.current = undefined;
    if (graph === null) return;
    graph.dispose();
    if (this.finished.push(graph) > 8) this.finished.shift();
  }
}
export const testFile = new TestFile();

class Tenant extends Owner {
  readonly graph: Weak<Graph> = weak<Graph>(1);
}

/** A graph that was made in the context of another goes with it. */
class Sublease extends Possession {
  constructor(private readonly tenant: Tenant) {
    super();
  }

  abandon(): void {
    const graph = this.tenant.graph[0];
    if (graph == null) tenants.stop(this.tenant);
    else graph.dispose();
  }
}

export class Graph extends Loose {
  readonly tenant = new Tenant();
  readonly maker: Graph | null = currentGraph();
  /** What was imported first */
  main: string | null = null;
  /** The context in which its modules are evaluated */
  frame: JS = undefined;

  constructor(
    shape: E.Shape,
    readonly space: Space,
    readonly onError: JS,
  ) {
    super(shape);
  }

  dispose(): void {
    this.space.modules.clear();
    tenants.stop(this.tenant);
    forgetWaiters(isOver);
    this.space.required.clear();
    this.space.cache = undefined;
  }
}

// ── the context, which is made of the frames of node:async_hooks ──

export function fieldOf(frame: JSObject, name: Atom): JS {
  const slot = frame.shape.find(name);
  return slot < 0 ? undefined : frame.slot(slot);
}

/** That by which the graph has been entered */
function entranceIn(context: JS): JSObject | null {
  for (let frame = context; frame instanceof JSObject; frame = fieldOf(frame, "prev")) {
    const storage = fieldOf(frame, "storage");
    if (storage instanceof Graph) return frame;
    if (storage === undefined || storage instanceof E.GlobalObject) return null;
  }
  return null;
}

export function graphOf(context: JS): Graph | null {
  if (context === undefined || loop.owners === null) return null;
  const entrance = entranceIn(context);
  return entrance === null ? null : (fieldOf(entrance, "storage") as Graph);
}

export function currentGraph(): Graph | null {
  return graphOf(E.asyncContext.current);
}

export function currentSpace(): Space {
  return currentGraph()?.space ?? home;
}

/** Nothing is called back in it any more. */
export function isOver(context: JS): boolean {
  return graphOf(context)?.tenant.isStopped === true;
}

/** For a function that was handed over in `context`. False if it is not to be called. Without one it is called for who has the event. */
export function enterContext(context: JS): boolean {
  if (!E.isHeard() || isOver(context ?? E.asyncContext.current)) return false;
  E.asyncContext.current = context ?? currentGraph()?.frame;
  return true;
}

export function newFrame(storage: JS, previous: JS, masked: JS, value: JS = undefined): JSObject {
  const frame = new Loose(E.rootShape(null));
  frame.append("storage", storage, P.All);
  frame.append("value", value, P.All);
  frame.append("prev", previous, P.All);
  frame.append("masked", masked, P.All);
  return frame;
}

/** For what must not keep a graph alive */
export function withoutGraphs(context: JS): JS {
  if (loop.owners === null) return context;
  const frames: JSObject[] = [];
  for (let frame = context; frame instanceof JSObject; frame = fieldOf(frame, "prev")) frames.push(frame);
  let rest: JS = undefined;
  for (const frame of frames.reverse()) {
    const storage = fieldOf(frame, "storage");
    if (storage instanceof Graph || storage instanceof E.GlobalObject) continue;
    rest = fieldOf(frame, "prev") === rest ? frame : newFrame(storage, rest, fieldOf(frame, "masked"), fieldOf(frame, "value"));
  }
  return rest;
}

/** The current context, but in `graph`, or in none */
export function contextIn(graph: Graph | null): JS {
  const now = E.asyncContext.current;
  if (graphOf(now) === graph) return now;
  if (graph !== null && now == null) return graph.frame;
  return newFrame(graph ?? realm.global, now, now instanceof JSObject ? fieldOf(now, "masked") : undefined);
}

export function inGraph<T>(graph: Graph | null, body: () => T): T {
  return loop.owners === null ? body() : E.inContext(contextIn(graph), body);
}

/** For what is called on behalf of a thing that `owner` has */
export function onBehalfOf(owner: Owner | null, body: () => void): void {
  const graph = owner instanceof Tenant ? owner.graph[0] : null;
  if (graph !== undefined && (owner === null || (!owner.isStopped && (graph !== null || !(owner instanceof Tenant))))) inGraph(graph, body);
}

class Tenants extends Owners {
  current(): Owner | null {
    return currentGraph()?.tenant ?? testFile.resident;
  }

  enter(owner: Owner | null): boolean {
    const graph = owner instanceof Tenant ? owner.graph[0] : null;
    E.asyncContext.current = graph?.frame;
    return owner === null || (!owner.isStopped && (graph != null || !(owner instanceof Tenant)));
  }

  private left: E.Realm | null = null;

  private goTo(to: E.Realm, isLasting: boolean): void {
    E.setRealm(to);
    E.turnTo(isLasting);
  }

  arrive(owner: Owner | null): boolean {
    if (owner === null || owner !== testFile.guest || this.left !== null || E.outlasting.other !== null) return false;
    this.left = realm;
    this.goTo(E.outlasting.realm!, true);
    return true;
  }

  depart(): void {
    this.goTo(this.left!, false);
    this.left = null;
  }

  stop(owner: Owner): void {
    enter();
    openFor(owner, () => E.muted(() => E.attempt(() => owner.stop(), () => {})));
    leave();
  }
}
const tenants = new Tenants();

// ── errors ──

function isTakenIn(context: JS, error: JS, kind: string): boolean {
  let graph = graphOf(context);
  while (graph !== null && graph.onError === undefined) graph = graph.maker;
  if (graph === null) return false;
  const { onError, maker } = graph;
  E.inContext(contextIn(maker), () => {
    const own = E.asyncContext.current;
    E.attempt(
      () => void E.call2(onError, undefined, error, kind),
      thrown => {
        E.asyncContext.current = own;
        E.noteThrown(thrown, true);
        E.host.report(thrown);
      },
    );
  });
  return true;
}

/** Whether an `onError` has been given the exception that nobody has caught */
export function isTakenByGraph(thrown: JS): boolean {
  return loop.owners !== null && isTakenIn(E.contextOfThrown(thrown), thrown, "uncaughtException");
}

// ── the class ──

function expectObject(v: JS, name: string): JSObject {
  if (v instanceof JSObject && !E.isCallable(v) && !E.isArray(v)) return v;
  return invalid(name, "object", v);
}

function invalid(name: string, type: string, v: JS): never {
  const kind = name.includes(".") ? "property" : "argument";
  throw typeError('The "' + name + '" ' + kind + " must be of type " + type + ". Received " + specificType(v));
}

function scopeWith(globals: JSObject | null): Scope {
  const info = new E.ScopeInfo(E.ScopeKind.Block);
  const keys = (globals?.ownKeys() ?? []).filter(key => !(key instanceof E.JSSymbol) && (globals!.getOwn(key).flags & P.Enumerable) !== 0);
  const names = keys.map(E.keyText).sort();
  for (const name of names) {
    info.names.push(atom(name));
    info.kinds.push(E.BindingKind.Var);
  }
  info.seal();
  const scope = new Scope(realm.globalScope, info, names.length);
  for (const [i, name] of names.entries()) scope.vars[i] = globals!.getProp(E.keyOfString(name));
  return scope;
}

function construct(given: JS, shape: () => E.Shape): Graph {
  const options = given === undefined ? null : expectObject(given, "options");
  const globals = options?.getProp("globals");
  const from = globals === undefined ? null : expectObject(globals, "options.globals");
  const onError = options?.getProp("onError");
  if (onError !== undefined && !E.isCallable(onError)) invalid("options.onError", "function", onError);
  return newGraph(shape(), from, onError);
}

function keepOwners(): void {
  loop.owners = tenants;
  hangBell();
  E.asyncContext.tellsOwner = true;
  E.host.isTakenIn = isTakenIn;
}

function newGraph(shape: E.Shape, globals: JSObject | null, onError: JS): Graph {
  const space = new Space(scopeWith(globals));
  keepOwners();
  const graph = new Graph(shape, space, onError);
  const tenant = graph.tenant;
  const lease = new Sublease(tenant);
  space.graph = tenant.graph[0] = graph;
  graph.frame = newFrame(graph, undefined, undefined);
  lease.enlist();
  whenCollected(graph, () => (lease.delist(), tenants.stop(tenant)));
  return graph;
}

export function importInto(graph: Graph, specifier: JS, mayBeMain: boolean = true): E.JSPromise {
  const promise = E.newPromise();
  if (isOver(E.asyncContext.current)) return promise;
  E.attempt(
    () => {
      graph.space.expectOpen();
      const path = E.host.resolve(text(specifier, "specifier"), process.cwd() + "/[module-graph]", true, process.cwd() + "/[module-graph]");
      if (mayBeMain && graph.main === null && !isBuiltin(path)) graph.main = path;
      E.importInto(graph.space, path, "", E.Phase.Evaluation, promise, null);
    },
    thrown => promise.reject(thrown),
  );
  return promise;
}

function thisGraph(self: JS, method: string): Graph {
  return self instanceof Graph ? self : throwCoded("ERR_INVALID_THIS", "Can only call ModuleGraph." + method + " on instances of ModuleGraph");
}

function defineClass(): JSObject {
  const proto = E.newProto(realm.objectProto);
  const shape = E.rootShape(proto);
  expose(proto, "import", 1, (self, args) => importInto(thisGraph(self, "import"), args.at(0)));
  expose(proto, "dispose", 0, self => void thisGraph(self, "dispose").dispose());
  expose(proto, "run", 1, (self, args) => {
    const graph = thisGraph(self, "run");
    const f = callback(args.at(0), "fn");
    graph.space.expectOpen();
    return inGraph<JS>(graph, () => f.call(undefined, args.from(1)));
  });
  proto.append(E.symDispose, proto.getProp("dispose"), P.Hidden);
  proto.append(E.symToStringTag, "ModuleGraph", P.Configurable);
  const c = E.constructor("ModuleGraph", 1, proto, (self, args, newTarget) => {
    if (newTarget === undefined) E.throwType("Class constructor ModuleGraph cannot be invoked without 'new'");
    return construct(args.at(0), () => E.shapeFor(newTarget, () => shape));
  });
  E.accessor(c, "current", () => currentGraph() ?? undefined, null);
  return c;
}

let made: JSObject | null = null;
eachGlobal<JSObject | null>(it => former(made, (made = it)), () => null);

function classOfGraphs(): JSObject {
  return (made ??= defineClass());
}

export function exposeGraphs(binding: JSObject): void {
  expose(binding, "newModuleGraphClass", 0, () => classOfGraphs());
  expose(binding, "asHost", 2, (self, args) => inGraph<JS>(null, () => E.call1(args.at(0), undefined, args.at(1))));
  expose(binding, "forOwner", 1, (self, args) => {
    const [owner, f] = [currentOwner(), args.at(0)];
    return E.newNative("", 1, (self, args) => void onBehalfOf(owner, () => void E.call1(f, undefined, args.at(0))));
  });
  expose(binding, "claim", 1, (self, args) => {
    const giveUp = args.at(0), it = claim(() => void E.call0(giveUp, undefined));
    return it === null ? undefined : E.newNative("", 0, () => void it.delist());
  });
  expose(binding, "isLeftOver", 0, () => isLeftOver());
  expose(binding, "graphOfFrame", 1, (self, args) => graphOf(args.at(0)) ?? undefined);
  expose(binding, "graphFrameOfFrame", 1, (self, args) => (loop.owners === null ? null : entranceIn(args.at(0))) ?? undefined);
  expose(binding, "isFrameOfStoppedGraph", 1, (self, args) => isOver(args.at(0)));
}
