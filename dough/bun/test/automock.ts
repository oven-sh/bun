"use dough";
"use on demand";
// `vi.mockObject()`, and modules that are mocked without a factory
import { EMPTY } from "dough";
import { objectToString } from "../../engine/builtins/object.ts";
import { ContextGlobal } from "../../engine/host/contexts.ts";
import * as E from "../../engine/index.ts";
import { Accessor, JSArray, JSObject, P, Prop, realm } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";
import { eachIndex, putDirect, putOwn } from "./direct.ts";
import { Mock } from "./mock.ts";

const enum Kind {
  Keep,
  Array,
  Object,
  Module,
  Function,
}

export const enum Role {
  Member,
  Exports,
  Prototype,
}

function kindOf(o: JSObject): Kind {
  if (o instanceof Mock || o instanceof E.RealmGlobal || o instanceof ContextGlobal) return Kind.Keep;
  if (E.isArray(o)) return Kind.Array;
  const tag = E.attempt<string>(
    () => objectToString(o),
    () => (E.isCallable(o) ? "[object Function]" : "[object Object]"),
  );
  if (tag === "[object Object]") return Kind.Object;
  if (tag === "[object Module]") return Kind.Module;
  return E.isCallable(o) && tag.includes("Function") ? Kind.Function : Kind.Keep;
}

class Pending implements Value {
  constructor(
    readonly original: JSObject,
    readonly replacement: JSObject,
    readonly kind: Kind,
  ) {}
}

const OF_FUNCTIONS: Key[] = ["length", "name", "arguments", "caller"];

class Automocker {
  private readonly replacements = new Map<JSObject, JSObject>();
  private readonly pending: Pending[] = [];
  private readonly nothing: JSObject = E.newNative("", 0, () => undefined);

  constructor(
    private readonly spies: boolean,
    private readonly leavesOriginalAlone: boolean,
  ) {}

  private noted(original: JSObject, replacement: JSObject, kind: Kind): JSObject {
    this.replacements.set(original, replacement);
    if (kind !== Kind.Array || this.spies) this.pending.push(new Pending(original, replacement, kind));
    return replacement;
  }

  private moduleFor(original: JSObject): JSObject {
    const made = new E.PlainObject(E.rootShape(null), 4);
    made.append(E.symToStringTag, "Module", P.Hidden);
    return this.noted(original, made, Kind.Module);
  }

  /** What is spied on stays in place, so that methods still find the private fields of their `this`. */
  private objectFor(original: JSObject, role: Role): JSObject {
    const isCareful = this.spies && this.leavesOriginalAlone;
    if (isCareful && role === Role.Prototype) return this.noted(original, new E.PlainObject(E.rootShape(original), 4), Kind.Object);
    if (role === Role.Exports || isCareful) {
      const proto = original.getProto();
      const isPlain = proto === null || proto === realm.objectProto;
      if (isPlain) return this.noted(original, E.newObject(), role === Role.Exports ? Kind.Module : Kind.Object);
      if (isCareful) return original;
    }
    return this.noted(original, this.spies ? original : E.newObject(), Kind.Object);
  }

  replacementFor(value: JS, role: Role): JS {
    if (!(value instanceof JSObject)) return value;
    const known = this.replacements.get(value);
    if (known !== undefined) return known;
    const kind = kindOf(value);
    if (kind === Kind.Keep) return value;
    if (kind === Kind.Array) return this.noted(value, E.arrayOf([]), kind);
    if (kind === Kind.Object) return this.objectFor(value, role);
    if (kind === Kind.Module) return this.moduleFor(value);
    const mock = new Mock(true);
    mock.isAutomock = true;
    mock.copyNameAndLength(value);
    if (this.spies) mock.startWith(value);
    return this.noted(value, mock, kind);
  }

  private elements(original: JSObject, replacement: JSArray): void {
    const length = E.toUint32(original.getProp("length"));
    eachIndex(original, length, i => {
      if (original.has(E.keyOfInt(i))) E.createIndex(replacement, i, this.replacementFor(E.getIndex(original, i), Role.Member));
    });
    E.setLength(replacement, length);
  }

  /** The getters of a transpiled module are its exports. No other getter is called. */
  private member(to: Pending, key: Key, p: Prop, isModule: boolean): void {
    const accessor = p.value instanceof Accessor ? p.value : null;
    const isInPlace = to.original === to.replacement;
    if (accessor !== null && !isModule && accessor.getter !== undefined) {
      const setter = accessor.setter === undefined ? undefined : this.nothing;
      if (!isInPlace) putOwn(to.replacement, key, this.spies ? p : new Prop(new Accessor(this.nothing, setter), p.flags), false);
      return;
    }
    const value = accessor !== null ? to.original.getProp(key) : E.orUndefined(p.value);
    const isPrototype = to.kind === Kind.Function && key === "prototype";
    const mocked = this.replacementFor(value, isPrototype ? Role.Prototype : Role.Member);
    if (isPrototype && to.replacement instanceof Mock) to.replacement.takePrototype(mocked);
    else if (!isInPlace) putDirect(to.replacement, key, mocked, P.All);
    else if (mocked !== value) to.replacement.set(key, mocked, to.replacement);
  }

  private members(to: Pending): void {
    const isModule = to.kind === Kind.Module || E.toBoolean(to.original.getProp("__esModule"));
    const seen = new Set<Key>();
    const last: JS[] = [realm.objectProto, realm.functionProto, realm.regexpProto];
    for (let holder: JSObject | null = to.original; holder !== null && !last.includes(holder); holder = holder.getProto()) {
      for (const key of holder.ownKeys()) {
        if (seen.has(key)) continue;
        seen.add(key);
        if (to.kind === Kind.Function ? OF_FUNCTIONS.includes(key) : to.kind === Kind.Module && key === E.symToStringTag) continue;
        const p = holder.getOwn(key);
        if (p.value !== EMPTY) this.member(to, key, p, isModule);
      }
      if (to.kind === Kind.Module) break;
    }
  }

  finish(): void {
    for (let next = this.pending.pop(); next !== undefined; next = this.pending.pop()) {
      if (next.kind === Kind.Array && next.replacement instanceof JSArray) this.elements(next.original, next.replacement);
      else this.members(next);
    }
  }
}

export function automock(value: JS, role: Role, spies: boolean, leavesOriginalAlone: boolean): JS {
  const mocker = new Automocker(spies, leavesOriginalAlone);
  const result = mocker.replacementFor(value, role);
  mocker.finish();
  return result;
}
