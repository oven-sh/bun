"use dough";
// `describe`, `test` and the hooks.
import { builtinMatch } from "../../engine/builtins/regexp-exec.ts";
import { withGlobal } from "../../engine/host/renewal.ts";
import * as E from "../../engine/index.ts";
import { Args, JSArray, JSObject, P, realm } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { invalidArgument, typeError } from "../../engine/host/system.ts";
import { current, newError, Phase, TestFile } from "./file.ts";
import { nameOfFunction, showUnquoted } from "./format.ts";
import { addGetter, addMethod, wrongThis } from "./matcher.ts";
import { Step } from "./order.ts";
import { isCI } from "./output.ts";
import { runner } from "./runner.ts";
import { titleFor } from "./titles.ts";
import { Concurrency, Entry, Hook, Mode, MODES, Modifiers, outermost, PLAIN, Scope, settings } from "./tree.ts";

class Arguments {
  name: string | null = null;
  callback: JS = undefined;
  timeout: int = settings.timeoutOfFile >= 0 ? settings.timeoutOfFile : settings.timeout;
  retries: int = settings.retry;
  repeats = 0;

  /** How many parameters the callback has. */
  get arity(): number {
    return this.callback === undefined ? 0 : E.toNumber(E.getV(this.callback, "length"));
  }
}

function whole(n: number): int {
  return n > 0 ? 0 + (Math.min(Math.trunc(n), 4294967295) as int) : 0;
}

function readOptions(into: Arguments, options: JS, signature: string): void {
  if (typeof options === "number") into.timeout = whole(options);
  if (E.isCallable(options)) throw newError(signature + "() expects options to be a number or object, not a function");
  if (!(options instanceof JSObject)) return;
  const number = (key: Atom, otherwise: int): int => {
    const v = options.getProp(key);
    if (key === "retry" && v instanceof JSObject) throw newError(signature + "() expects retry to be a number");
    return v === undefined ? otherwise : typeof v === "number" ? whole(v) : invalidArgument("options." + key, "of type number", v);
  };
  into.timeout = number("timeout", into.timeout);
  into.retries = number("retry", into.retries);
  into.repeats = number("repeats", 0);
  if (into.retries > 0 && options.getProp("repeats") !== undefined) throw newError(signature + "(): Cannot set both retry and repeats");
}

/** It runs in the asynchronous context in which it was declared. */
function bound(f: JS, self: JS, values: JS[]): JS {
  const context = E.asyncContext.current;
  const all: Gc<JS[]> = values.slice();
  return E.newNative("cb", 0, (ignored, args) => {
    E.asyncContext.current = context;
    return E.callWith(f, self, all.concat(args.toArray()));
  });
}

/** `(name?, callback, options?)`, `(name, options, callback)` or `(callback, options?)` */
function readArguments(args: Args, signature: string, isHook: boolean, needsCallback: boolean): Arguments {
  const first = args.at(0);
  if (first != null && !E.isCallable(first) && typeof first !== "string" && typeof first !== "number") {
    throw typeError(isHook ? signature + " expects a function as the first argument" : "The first argument must be a named class, named function, number, or string");
  }
  for (let i = 1; i < 3; i++) {
    if (args.at(i) == null || args.at(i) instanceof JSObject || typeof args.at(i) === "number") continue;
    const nth = (i === 1 ? "second" : "third") + " argument";
    throw typeError(isHook ? signature + " expects a number or object as the " + nth : "The " + nth + " must be a function, number, or object");
  }
  const hasNoName = E.isCallable(first) && !E.isCallable(args.at(1)) && args.at(2) == null;
  const isInOrder = E.isCallable(args.at(1)) || args.at(2) == null;
  const callback = hasNoName ? first : args.at(isInOrder ? 1 : 2);
  if (!E.isCallable(callback) && (callback != null || needsCallback)) {
    throw newError(signature + " expects a function as the " + (isHook ? "first" : "second") + " argument");
  }
  const result = new Arguments();
  result.callback = callback ?? undefined;
  readOptions(result, args.at(isInOrder && !hasNoName ? 2 : 1), signature);
  if (hasNoName || first == null) return result;
  result.name = E.isCallable(first) ? nameOfFunction(first) : E.toStr(first);
  if (result.name === "" && first !== "") throw newError(signature + "() expects first argument to be a named class, named function, number, or string");
  return result;
}

function expectRunner(signature: string): void {
  if (!settings.isOn) throw newError("Cannot use " + signature + ' outside of the test runner. Run "bun test" to run tests.');
}

function rowsOf(table: JSArray, values: JS[]): JSArray {
  if (!(table.getOwn("raw").value instanceof JSArray)) return table;
  const line = E.toStr(E.getIndex(table, 0)).trim().split("\n")[0].trimEnd();
  const headings = line.split("|").map(heading => E.keyOfString(heading.trim()));
  if (values.length === 0 || values.length % headings.length !== 0) {
    const wanted = "Expected a value for each of the " + headings.length + ' headings "' + line + '" in every row of the table';
    throw newError(wanted + ", received " + values.length + " values");
  }
  const rows: JS[] = [];
  for (let i = 0; i < values.length; i += headings.length) {
    const row = E.newObject();
    for (let k = 0; k < headings.length; k++) row.create(headings[k], values[i + k]);
    rows.push(row);
  }
  return E.arrayOf(rows);
}

let shape: E.Shape | null = null;
withGlobal(() => void (shape = null));

class Declarer extends E.Builtin {
  constructor(
    private readonly name: string,
    readonly isDescribe: boolean,
    private readonly modifiers: Modifiers,
    private readonly rows: JSArray | null,
    /** The rows are passed as they are. */
    private readonly isFor: boolean,
  ) {
    super((shape ??= newShape()), realm);
  }

  addOwnProperties(): void {
    this.append("length", 1, P.Configurable);
    this.append("name", "bound " + this.name, P.Configurable);
  }

  get signature(): string {
    const m = this.modifiers;
    const start = (this.isDescribe ? "describe" : "test") + ["", ".serial", ".concurrent"][m.concurrency] + (m.mode === Mode.Normal ? "" : "." + MODES[m.mode]);
    return start + (m.isOnly ? ".only" : "") + (this.rows === null ? "" : this.isFor ? ".for()" : ".each()");
  }

  with(name: string, how: string, added: Modifiers): Declarer {
    const m = this.modifiers;
    const clashes = added.concurrency !== Concurrency.Inherited && m.concurrency !== Concurrency.Inherited && m.concurrency !== added.concurrency;
    if (clashes || (this.isDescribe && (added.mode === Mode.Failing || added.mode === Mode.Fails))) throw newError("Cannot " + how + " on " + this.signature);
    if (added.isOnly && isCI) {
      throw newError(".only is disabled in CI environments to prevent accidentally skipping tests. To override, set the environment variable CI=false.");
    }
    const mode = m.mode > Math.max(added.mode, Mode.Fails) || added.mode === Mode.Normal ? m.mode : added.mode;
    const both = new Modifiers(mode, added.concurrency === Concurrency.Inherited ? m.concurrency : added.concurrency, m.isOnly || added.isOnly);
    return new Declarer(name, this.isDescribe, both, this.rows, this.isFor);
  }

  withRows(name: string, args: Args): Declarer {
    const table = args.at(0);
    if (!(table instanceof JSArray)) throw newError("Expected array, got " + showUnquoted(table));
    if (this.rows !== null) throw newError("Cannot " + name + " on " + this.signature);
    return new Declarer(name, this.isDescribe, this.modifiers, rowsOf(table, args.from(1).toArray()), name === "for");
  }

  private declare(file: TestFile, name: string | null, callback: JS, given: Arguments, takesDone: boolean): void {
    if (file.phase === Phase.Execution) throw newError("Cannot call " + this.signature + "() inside a test. Call it inside describe() instead.");
    if (file.phase === Phase.Done) throw newError("Cannot call " + this.signature + "() after the test run has completed");
    const m = this.modifiers;
    const concurrency = m.concurrency === Concurrency.Inherited && settings.isConcurrent ? Concurrency.Yes : m.concurrency;
    const mode = callback === undefined && m.mode < Mode.Todo ? Mode.Todo : m.mode;
    if (this.isDescribe) {
      const scope = new Scope(name, file.scope, new Modifiers(mode, concurrency, m.isOnly));
      file.scope.add(scope);
      return file.enqueue(scope, callback);
    }
    let full = name ?? "";
    for (let s: Scope | null = file.scope; s !== null; s = s.parent) if (s.name !== null) full = s.name + " " + full;
    const filter = settings.filter;
    const isWanted = filter === null || builtinMatch(filter, full);
    const modifiers = new Modifiers(isWanted ? mode : Mode.FilteredOut, concurrency, m.isOnly);
    const test = new Entry(name, file.scope, modifiers, isWanted ? callback : undefined, given.timeout, takesDone);
    test.retries = given.retries;
    test.repeats = given.repeats;
    file.scope.add(test);
  }

  call(self: JS, args: Args): JS {
    expectRunner(this.signature);
    const file = current.file;
    if (runner.isLoadingPreload) throw newError("Cannot use " + this.signature + " during preload.");
    if (file === null) throw newError("Cannot use " + this.signature + " outside of a test file.");
    const given = readArguments(args, this.signature, false, this.modifiers.mode < Mode.Todo);
    const { name, callback, arity } = given;
    const rows = this.rows;
    if (rows === null) return void this.declare(file, name, callback === undefined ? undefined : bound(callback, undefined, []), given, arity > 0);
    for (let i = 0; i < rows.length; i++) {
      const row = E.getIndex(rows, i);
      const values = row instanceof JSArray ? E.listFrom(row) : [row];
      const f = callback === undefined ? undefined : bound(callback, row, this.isFor ? [row] : values);
      this.declare(file, name === null ? null : titleFor(name, values, i), f, given, !this.isFor && arity > values.length);
    }
    return undefined;
  }
}

function newShape(): E.Shape {
  const proto = E.newProto(realm.functionProto);
  const of = (self: JS): Declarer => (self instanceof Declarer ? self : wrongThis("ScopeFunctions", self));
  const always = (name: string, m: Modifiers): void => addGetter(proto, name, self => of(self).with(name, "get ." + name, m));
  const when = (name: string, is: boolean, m: Modifiers): void =>
    addMethod(proto, name, 1, (self, args) => of(self).with(name, "call ." + name + "()", E.toBoolean(args.at(0)) === is ? m : PLAIN));
  const both = (name: string, mode: Mode, concurrency: Concurrency): void => {
    always(name, new Modifiers(mode, concurrency, false));
    when(name + "If", true, new Modifiers(mode, concurrency, false));
  };
  both("skip", Mode.Skip, Concurrency.Inherited);
  both("todo", Mode.Todo, Concurrency.Inherited);
  both("failing", Mode.Failing, Concurrency.Inherited);
  both("concurrent", Mode.Normal, Concurrency.Yes);
  both("serial", Mode.Normal, Concurrency.No);
  always("fails", new Modifiers(Mode.Fails, Concurrency.Inherited, false));
  always("sequential", new Modifiers(Mode.Normal, Concurrency.No, false));
  always("only", new Modifiers(Mode.Normal, Concurrency.Inherited, true));
  for (const name of ["if", "runIf"]) when(name, false, new Modifiers(Mode.Skip, Concurrency.Inherited, false));
  for (const name of ["each", "for"]) addMethod(proto, name, 1, (self, args) => of(self).withRows(name, args));
  addGetter(proto, "describe", self => (of(self).isDescribe ? undefined : newDeclarer("describe", true, Mode.Normal)));
  for (const [hook, name] of HOOKS.slice(0, 4).entries()) addGetter(proto, name, self => (of(self).isDescribe ? undefined : newHook(hook)));
  E.tag(proto, "ScopeFunctions");
  return E.rootShape(proto);
}

export function newDeclarer(name: string, isDescribe: boolean, mode: Mode): JSObject {
  return new Declarer(name, isDescribe, new Modifiers(mode, Concurrency.Inherited, false), null, false);
}

export const HOOKS = ["beforeAll", "beforeEach", "afterEach", "afterAll", "onTestFinished"];

function addInsideTest(file: TestFile, hook: Hook, entry: Entry): void {
  const cannot = "Cannot call " + HOOKS[hook] + "() ";
  const s = file.here().running();
  const advice = hook === Hook.OnTestFinished ? "Use test.serial or remove test.concurrent." : "Call it inside describe() instead.";
  if (s === null) throw newError(cannot + "here. It cannot be called inside a concurrent test. " + advice);
  if (hook < Hook.AfterEach) throw newError(cannot + "inside a test. Call it inside describe() instead.");
  let after = s.active!;
  for (let step: Step | null = after; step !== null; step = step.next) if (hook === Hook.OnTestFinished || step === s.test) after = step;
  entry.wasAddedByTest = true;
  after.link(new Step(entry));
}

export function newHook(hook: Hook): JSObject {
  const name = HOOKS[hook];
  return E.newNative(name, 1, (self, args) => {
    const given = readArguments(args, name + "()", true, true);
    expectRunner(name + "()");
    const file = runner.isLoadingPreload ? null : current.file;
    const entryIn = (scope: Scope | null): Entry => new Entry(null, scope, PLAIN, bound(given.callback, undefined, []), given.timeout, given.arity > 0);
    if (file?.phase === Phase.Execution) return void addInsideTest(file, hook, entryIn(null));
    if (file?.phase === Phase.Done) throw newError("Cannot call " + name + "() after the test run has completed");
    if (hook === Hook.OnTestFinished) {
      throw newError("Cannot call " + name + "() " + (file === null ? "in preload" : "outside of a test") + ". It can only be called inside a test.");
    }
    const entry = entryIn(file?.scope ?? outermost);
    if (entry.hasCallback) entry.parent!.hooks[hook].push(entry);
    return undefined;
  });
}
