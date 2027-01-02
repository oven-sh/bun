// The built-in objects, and what calls of their functions do to the sets. Most of that is in the models.

import { allModels, CALLED, parseModels, REST, RESULT, THIS, type Model, type Place, type Source } from "../models";
import TEXT from "./builtins.txt";
import { NOTHING } from "./graph";
import { CONSTRUCTOR, hasFields, VALUE } from "./objects";
import type { Invocation, Solver } from "./solve";
import { Call, CERTAIN, Key, keyOf, keyOfPath, KIND_OF, Store, Type } from "./steps";
import { IS_ACCESSOR } from "./things";

/** How often a built-in such as "map" is taken to call back. */
const ROUNDS = 5;
const [GET, SET, KEY] = ["get", "set", "key"].map(keyOf);
const ERRORS = "Error TypeError RangeError SyntaxError ReferenceError EvalError URIError AggregateError".split(" ");
const SYMBOLS = "iterator asyncIterator hasInstance toPrimitive toStringTag species dispose asyncDispose".split(" ");

/** By the kind of a model. */
const TYPES: Record<string, Type> = {
  undefined: Type.Nullish,
  null: Type.Nullish,
  boolean: Type.Boolean,
  number: Type.Number,
  string: Type.String,
  bigint: Type.BigInt,
  json: Type.Data,
  typed: Type.View,
  regexp: Type.RegExp,
  date: Type.Date,
  object: Type.Object,
  array: Type.Array,
  map: Type.Map,
  set: Type.Set,
  weakMap: Type.WeakMap,
  weakSet: Type.WeakSet,
  iterator: Type.Iterator,
};
/** By the step of a place. */
const KEYS = new Map<string, number>([
  ["[]", Key.Element],
  ["*", Key.Values],
  ["$key", Key.MapKey],
  ["$prototype", Key.Prototype],
  ["$each", Key.Each],
  ["$listed", Key.Each],
  ["$flat", Key.Flat],
  ["$names", Key.Names],
  ["$awaited", Key.Awaited],
]);
/** The name of the constructor by type. */
export const CLASSES = new Map<Type, string>([
  [Type.Boolean, "Boolean"],
  [Type.Number, "Number"],
  [Type.String, "String"],
  [Type.Text, "String"],
  [Type.KeyOf, "String"],
  [Type.BigInt, "BigInt"],
  [Type.Symbol, "Symbol"],
  [Type.View, "TypedArray"],
  [Type.Buffer, "Buffer"],
  [Type.DataView, "DataView"],
  [Type.RegExp, "RegExp"],
  [Type.Date, "Date"],
  [Type.Error, "Error"],
  [Type.Array, "Array"],
  [Type.Tuple, "Array"],
  [Type.Arguments, "Array"],
  [Type.Map, "Map"],
  [Type.Set, "Set"],
  [Type.WeakMap, "WeakMap"],
  [Type.WeakSet, "WeakSet"],
  [Type.Iterator, "Iterator"],
  [Type.Promise, "Promise"],
  [Type.Function, "Function"],
  [Type.Bound, "Function"],
  [Type.Builtin, "Function"],
]);

/** Returns the set of the results. */
type Behavior = (call: Invocation) => number;
interface Builtin {
  name: string;
  call?: Behavior;
  construct?: Behavior;
}

/** Of the models of one name, the last that may be for that many arguments. */
function modelFor(models: Model[], count: number) {
  const fits = ({ needs }: Model) =>
    needs.every(
      (kinds, root) =>
        root <= count || root === REST || !kinds || kinds.includes("undefined") || kinds.includes("absent"),
    );
  return models.length === 1 ? models[0] : (models.findLast(fits) ?? models[0]);
}

/** Applies a model to one call. */
class Application {
  /** The latest new object at each depth of the result. */
  #made: number[] = [];
  #called = NOTHING;
  #receivers: number | undefined;

  constructor(
    private solver: Solver,
    private model: Model,
    private call: Invocation,
    /** The object that has the function. */
    private holder: number,
  ) {}

  run() {
    const { solver, model } = this;
    if (model.call) {
      const [receivers, ...args] = model.call.args.map(sources =>
        solver.union(sources.map(source => this.#valuesOf(source))),
      );
      const rounds = args.length > 1 ? ROUNDS : 1;
      const results = solver.callFor(this.call, this.#at(model.call.callee), receivers, args, Call.Plain, rounds);
      if (this.#called) solver.graph.flow(results, this.#called);
      else this.#called = results;
    }
    const results: number[] = [];
    for (const [to, from] of model.flows) {
      const depth = to.path.length;
      const last = to.path.at(-1);
      if (last === undefined) results.push(this.#valuesOf(from));
      else if (last === "&") solver.copy(this.#at(to, depth - 1), this.#at(from as Place, 0));
      else if (last !== "$source") {
        const objects = to.root === RESULT ? (this.#made[depth - 1] ?? NOTHING) : this.#at(to, depth - 1);
        const key = last === "*" ? Key.Element : (KEYS.get(last) ?? keyOf(last));
        solver.set(objects, key, this.#valuesOf(from, depth), key === CONSTRUCTOR ? Store.Method : Store.Assign);
      }
    }
    return solver.union(results);
  }
  #valuesOf(source: Source, depth = 0) {
    if ("root" in source) return this.#at(source);
    let type = TYPES[source.kind] ?? Type.Unknown;
    if (type === Type.View) return this.solver.builtins.viewsMadeBy(this.model);
    if (type === Type.Array && depth) type = Type.Tuple;
    return type < Type.Global ? type : (this.#made[depth] = newObject(this.solver, type, this.call));
  }
  #at({ root, path }: Place, length = path.length) {
    let set = this.#root(root);
    for (let n = 0; n < length; n++) set = this.solver.get(set, KEYS.get(path[n]) ?? keyOf(path[n]));
    return set;
  }
  #root(root: number) {
    const { solver, call } = this;
    if (root === THIS) return (this.#receivers ??= this.#fittingReceivers());
    if (root === CALLED) return (this.#called ||= solver.graph.newSet());
    if (root !== REST) return call.args[root - 1] ?? NOTHING;
    return call.flags & Call.Spread ? call.args.at(-1)! : solver.union(call.args.slice(this.model.params));
  }
  #fittingReceivers() {
    const { solver } = this;
    const fitting = solver.graph.newSet();
    const { holder } = this;
    solver.each(this.call.receivers, thing => {
      const type = solver.things.type[thing];
      if (
        !KIND_OF[type] ||
        solver.prototypes[type] === holder ||
        (type === Type.Instance && solver.inherits(thing, solver.alone(holder)))
      )
        solver.graph.add(fitting, thing);
    });
    return fitting;
  }
}
const newObject = (solver: Solver, type: Type, { frame, step, weight }: Invocation) =>
  solver.newObject(type, frame, ~step, type === Type.Object ? step : 0, weight);

export class Builtins {
  /** By the detail of a Builtin or a Bound. */
  readonly all: Builtin[] = [];
  #solver: Solver;
  /** Their things, by path. */
  #named = new Map<string, number>([["", Type.Global]]);
  /** By key. */
  #symbols = new Map<number, number>();

  constructor(solver: Solver) {
    this.#solver = solver;
    solver.prototypes.fill(this.#thingAt("Object.prototype"));
    for (const [type, name] of CLASSES) solver.prototypes[type] = this.#thingAt(name + ".prototype");
    for (const name of ["globalThis", "global", "self"]) solver.defineBuiltin(Type.Global, keyOf(name), Type.Global);
    for (const name of SYMBOLS)
      solver.defineBuiltin(this.#thingAt("Symbol"), keyOf(name), this.#symbol(keyOf("Symbol." + name)));
    for (const [name, models] of new Map([...allModels(), ...parseModels(TEXT)])) this.#addModels(name, models);
    for (const [name, call] of Object.entries(this.#calls())) this.#builtinAt(name).call = call;
    for (const name of ERRORS) this.#builtinAt(name).call = this.#builtinAt(name).construct = () => Type.Error;
    solver.defineBuiltin(Type.Global, keyOf("node:path"), solver.alone(this.#thingAt("PATH")));
    const emitter = this.#thingAt("node:events");
    solver.defineBuiltin(emitter, keyOf("EventEmitter"), solver.alone(emitter));
    this.#builtinAt("DataView").construct = () => Type.DataView;
    this.#builtinAt("Promise").construct = call => this.#newPromise(call);
  }
  invoke(thing: number, call: Invocation) {
    const solver = this.#solver;
    const builtin = this.all[solver.things.detail[thing]];
    const behavior = call.flags & Call.New ? builtin.construct : builtin.call;
    // The last stands for the rest.
    if (call.flags & Call.Spread)
      call = { ...call, args: [0, 1, 2, Key.Element].map(key => solver.get(call.args[0], key)) };
    solver.graph.flow(behavior ? behavior(call) : Type.Unknown, call.result);
  }

  /** Their set. The detail of its thing is that of its constructor, if that is known. */
  viewsMadeBy({ name }: Model) {
    if (name.startsWith("Buffer")) return Type.Buffer;
    const constructor = /^(?:new )?(\w+\d\w*Array)\b/.exec(name)?.[1];
    if (!constructor) return Type.View;
    const { things } = this.#solver;
    const maker = this.#thingAt(constructor);
    return this.#solver.alone((things.instance[maker] ||= things.add(Type.View, 0, things.detail[maker], 0)));
  }

  #thingAt(path: string) {
    let thing = this.#named.get(path);
    if (thing) return thing;
    const solver = this.#solver;
    const [holder, name] = this.#split(path);
    const isHolder = /^(prototype|Math|JSON|Reflect|process|performance|PATH|node:util)$/.test(name);
    const number = this.all.push({ name: path }) - 1;
    thing = solver.newBuiltin(isHolder ? Type.Holder : Type.Builtin, number, keyOfPath(path));
    this.#named.set(path, thing);
    solver.defineBuiltin(holder, keyOf(name), solver.alone(thing));
    if (name === "prototype") solver.defineBuiltin(thing, CONSTRUCTOR, solver.alone(holder));
    return thing;
  }
  #split(path: string): [holder: number, name: string] {
    const [, holder = "", name] = /^(?:(.*?)\.)??((?<=\.)Symbol\.\w+|[^.]+)$/.exec(path)!;
    return [this.#thingAt(holder), name];
  }
  #builtinAt(path: string) {
    return this.all[this.#solver.things.detail[this.#thingAt(path)]];
  }
  #addModels(fullName: string, models: Model[]) {
    if (/^(runtime|native):/.test(fullName)) return;
    const solver = this.#solver;
    const path = fullName.replace("new ", "").replace("%iterator", "Iterator.prototype");
    const [holder, name] = this.#split(path);
    if (name.startsWith("get:")) {
      const { kind } = models[0].flows[0][1] as { kind: string };
      return solver.defineBuiltin(holder, keyOf(name.slice("get:".length)), TYPES[kind] ?? Type.Unknown);
    }
    const apply: Behavior = call => new Application(solver, modelFor(models, call.args.length), call, holder).run();
    const builtin = this.#builtinAt(path);
    if (fullName.startsWith("new ")) builtin.construct = apply;
    else builtin.call = path.startsWith("Promise.") ? call => this.#promiseOf(call, apply(call)) : apply;
  }

  /** Those that no model can describe. */
  #calls(): Record<string, Behavior> {
    const solver = this.#solver;
    const defineProperty: Behavior = ({ args: [objects = NOTHING, keys = NOTHING, descriptors = NOTHING] }) => {
      solver.each(keys, key => this.#defineUnder(objects, key, descriptors));
      return objects;
    };
    return {
      "Function.prototype.call": call =>
        solver.callFor(call, call.receivers, call.args[0] ?? NOTHING, call.args.slice(1)),
      "Function.prototype.apply": call => this.#apply(call, call.receivers, call.args[0], call.args[1]),
      "Function.prototype.bind": call => this.#bind(call, call.receivers, call.args[0] ?? NOTHING, call.args.slice(1)),
      "Reflect.apply": call => this.#apply(call, call.args[0], call.args[1], call.args[2]),
      "Reflect.construct": call => {
        const [callees = NOTHING, list = NOTHING, targets = callees] = call.args;
        return solver.callFor(call, callees, targets, [list], Call.New | Call.Super | Call.Spread);
      },
      "Reflect.get": ({ args: [objects = NOTHING, keys = NOTHING] }) => solver.getComputed(objects, keys),
      "Reflect.defineProperty": defineProperty,
      "Object.defineProperty": defineProperty,
      "Object.defineProperties": ({ args }) => this.#defineAll(args[0], args[1]),
      "Object.create": call => {
        const object = newObject(solver, Type.Object, call);
        solver.set(object, Key.Prototype, call.args[0] ?? NOTHING);
        return this.#defineAll(object, call.args[1]);
      },
      "Symbol": ({ step }) => this.#symbol(Key.Named + step),
      "Symbol.for": ({ args: [names = NOTHING], step }) => {
        const name = solver.graph.member(names, 0);
        return this.#symbol(solver.things.type[name] === Type.Text ? solver.things.detail[name] ^ 1 : Key.Named + step);
      },
      "newPrivateName": ({ step }) => this.#symbol(Key.Named + step),
      "newPromise": call => newObject(solver, Type.Promise, call),
    };
  }
  #symbol(key: number) {
    const solver = this.#solver;
    return solver.alone(this.#symbols.getOrInsertComputed(key, () => solver.things.add(Type.Symbol, 0, key, 0)));
  }
  #apply(call: Invocation, callees = NOTHING, receivers = NOTHING, list = NOTHING) {
    return this.#solver.callFor(call, callees, receivers, [list], Call.Spread);
  }
  #bind({ frame, step, hops }: Invocation, callees: number, receivers: number, first: number[]) {
    const solver = this.#solver;
    const pass: Behavior = call =>
      solver.callFor(call, callees, receivers, [...first, ...call.args], call.flags & Call.New);
    // It may only be called by code that is not followed.
    solver.callFor({ frame: 0, step, weight: CERTAIN, hops }, callees, receivers, first);
    return solver.alone(
      solver.things.add(Type.Bound, frame, this.all.push({ name: "", call: pass, construct: pass }) - 1, step),
    );
  }
  #promiseOf(call: Invocation, values: number) {
    const solver = this.#solver;
    const promise = newObject(solver, Type.Promise, call);
    solver.set(promise, Key.Element, solver.get(values, Key.Awaited));
    return promise;
  }
  #newPromise(call: Invocation) {
    const solver = this.#solver;
    const promise = newObject(solver, Type.Promise, call);
    const resolve = this.#bind(call, solver.alone(this.#thingAt("resolvePromise")), NOTHING, [promise]);
    solver.callFor(call, call.args[0] ?? NOTHING, NOTHING, [resolve, this.#bind(call, NOTHING, NOTHING, [])]);
    return promise;
  }

  // Descriptors

  #define(objects: number, key: number, descriptor: number) {
    const solver = this.#solver;
    if (!hasFields(solver.things.type[descriptor])) return;
    solver.eachField(descriptor, field => {
      const part = solver.fields.key[field];
      const store =
        part === VALUE ? Store.Assign : part === GET ? Store.Getter : part === SET ? Store.Setter : undefined;
      if (store !== undefined)
        solver.set(objects, key, solver.fields.values[field], key === CONSTRUCTOR && !store ? Store.Method : store);
    });
  }
  #defineAll(objects = NOTHING, tables = NOTHING) {
    const solver = this.#solver;
    const { fields } = solver;
    solver.each(tables, table =>
      solver.eachToCopy(table, field =>
        solver.each(fields.values[field], descriptor => this.#define(objects, fields.key[field], descriptor)),
      ),
    );
    return objects;
  }
  #defineUnder(objects: number, key: number, descriptors: number) {
    const solver = this.#solver;
    const { fields, graph, things } = solver;
    if (things.type[key] === Type.KeyOf) return this.#defineLike(objects, things.detail[key], descriptors);
    if (things.type[key] !== Type.Text && things.type[key] !== Type.Symbol) return;
    solver.each(descriptors, descriptor => {
      // One of a list may say which key it is for.
      const own = fields.findOwn(descriptor, KEY);
      if (!own || graph.has(fields.values[own], key)) this.#define(objects, things.detail[key], descriptor);
    });
  }
  /** A loop over the keys of a source defines each of them. Either the source is a table of getters, or its properties are passed on. */
  #defineLike(objects: number, source: number, descriptors: number) {
    const solver = this.#solver;
    const { fields, graph } = solver;
    const getters = fields.values[fields.findOwn(graph.member(descriptors, 0), GET)];
    const first = solver.things.firstField[source];
    const isTable =
      first && !(fields.flags[first] & IS_ACCESSOR) && graph.has(getters, graph.member(fields.values[first], 0));
    if (!isTable) return solver.copy(objects, solver.alone(source));
    solver.eachToCopy(source, field => solver.set(objects, fields.key[field], fields.values[field], Store.Getter));
  }
}
