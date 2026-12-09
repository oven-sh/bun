"use dough";
// Objects, functions, classes and references, from napi.cpp, NapiClass.cpp and napi_body.rs
import { EMPTY, fixed, int, u64, wrapU64 } from "dough";
import { callForeignWith } from "dough/foreign";
import { ProxyObject } from "../../builtins/proxy.ts";
import * as E from "../../index.ts";
import { Args, Desc, Has, JSArray, JSObject, JSSymbol, Loose, O, P, realm } from "../../index.ts";
import type { JS, Key } from "../../index.ts";
import { Status } from "./shared.ts";
import { AUTO_LENGTH, Bar, define, Env, Finalizer, give, giveWord, objectOf, Ref, refAt, tell, textOf, valuesAt } from "./env.ts";
import { backTo, handleOf, ofRegister, pushThree, UNDEFINED, valueAt, valueOf } from "./handles.ts";
import { at, low, onStack, peek, peek32, poke, poke32 } from "./memory.ts";
import { errorOf, test } from "./values.ts";

export class Instance extends Loose {
  wrap: Ref | null = null;
}

export class AddonFunction extends E.Builtin {
  constructor(
    private readonly env: Env,
    private readonly name: string,
    private readonly code: u64,
    readonly data: u64,
  ) {
    super(env.realm.functionShape, env.realm);
    this.flags |= O.Constructor;
  }

  ownName(): string {
    return this.name;
  }

  addOwnProperties(): void {
    const proto = new Instance(this.realm.objectShape);
    proto.append("constructor", this, P.Hidden);
    this.append("length", 0, P.Configurable);
    this.append("name", this.name, P.Hidden);
    this.append("prototype", proto, P.Hidden);
  }

  /** A `napi_callback_info` has the place of these three, and where the arguments are. */
  private run(self: JS, args: Args, newTarget: JSObject | undefined): JS {
    "use inline";
    const env = this.env;
    const place = pushThree(this, self, newTarget);
    const handle = callForeignWith(this.code, env.address, wrapU64(u64(place) | (u64(args.base) << 26n) | (u64(args.length) << 45n)), 0n, 0n);
    backTo(place);
    env.status = Status.Ok;
    if (env.barred !== 0) env.surface();
    return handle === 0n ? undefined : valueOf(handle);
  }

  private unusually(self: JS, args: Args, newTarget: JSObject | undefined): JS {
    "use noinline";
    if (this.env.needsOtherHost) return E.withHost<JS>(this.env.direct === null, () => this.unusually(self, args, newTarget));
    const before = realm;
    E.setRealm(this.env.realm);
    const result = this.run(self == null ? realm.global : E.toObject(self), args, newTarget);
    E.setRealm(before);
    return result;
  }

  call(self: JS, args: Args): JS {
    return self instanceof JSObject && this.env.direct === realm ? this.run(self, args, undefined) : this.unusually(self, args, undefined);
  }

  construct(args: Args, newTarget: JSObject): JSObject {
    const made = new Instance(E.shapeFor(newTarget, r => r.objectShape));
    this.unusually(made, args, newTarget);
    return made;
  }
}

const placeIn = (info: u64): u32 => int(info & 0x3ffffffn);

export function getCallbackInfo(env: Env, info: u64, count: u64, values: u64, self: u64, data: u64): Status {
  if (info === 0n) return Status.InvalidArg;
  const place = placeIn(info);
  if (self !== 0n) poke(self, 0, u64(place + 1) << 4n);
  if (data !== 0n) poke(data, 0, (valueAt(place) as AddonFunction).data);
  if (count === 0n) return Status.Ok;
  const [room, base, length] = [low(peek(count)), int((info >> 26n) & 0x7ffffn), int(info >> 45n)];
  poke(count, 0, u64(length));
  if (values !== 0n) for (let i = 0, to = values; i < room; i++, to = at(to, 8)) poke(to, 0, i < length ? ofRegister(base + i) : UNDEFINED);
  return Status.Ok;
}

/** `napi_property_descriptor` */
const enum Property {
  Text = 0,
  Name = 8,
  Method = 16,
  Getter = 24,
  Setter = 32,
  Value = 40,
  Attributes = 48,
  Data = 56,
  Size = 64,
}

const STATIC = 1024;
const isName = (v: JS): boolean => typeof v === "string" || v instanceof JSSymbol;

function defineProperty(env: Env, on: JSObject, property: u64): Status {
  const [text, given] = [peek(property, Property.Text), peek(property, Property.Name)];
  if (text === 0n && (given === 0n || !isName(valueOf(given)))) return Status.NameExpected;
  const key = text === 0n ? E.toKey(valueOf(given)) : E.keyOfString(textOf(text));
  const name = key instanceof JSSymbol ? "" : E.keyText(key);
  const flags = peek32(property, Property.Attributes) & P.All;
  const [method, getter, setter] = [peek(property, Property.Method), peek(property, Property.Getter), peek(property, Property.Setter)];
  const made = (prefix: string, code: u64): JS => (code === 0n ? undefined : new AddonFunction(env, prefix + name, code, peek(property, Property.Data)));
  if (getter !== 0n || setter !== 0n) {
    const has = Has.Enumerable | Has.Configurable | (getter === 0n ? 0 : Has.Get) | (setter === 0n ? 0 : Has.Set);
    return on.define(key, new Desc(has, flags & ~P.Writable, undefined, made("get ", getter), made("set ", setter))) ? Status.Ok : Status.InvalidArg;
  }
  if (method !== 0n) return on.define(key, E.dataDesc(made("", method), flags)) ? Status.Ok : Status.GenericFailure;
  const value = peek(property, Property.Value);
  return on.define(key, E.dataDesc(value === 0n ? undefined : valueOf(value), flags)) ? Status.Ok : Status.InvalidArg;
}

function defineAll(env: Env, properties: u64, count: u64, targetOf: (attributes: u32) => JSObject): Status {
  for (let i = 0n, p = properties; i < count; i++, p = at(p, Property.Size)) {
    const status = defineProperty(env, targetOf(peek32(p, Property.Attributes)), p);
    if (status !== Status.Ok) return status;
  }
  return Status.Ok;
}

function call(env: Env, self: u64, f: u64, count: u64, values: u64, result: u64): Status {
  if (self === 0n || f === 0n || (count !== 0n && values === 0n)) return Status.InvalidArg;
  const callee = valueOf(f);
  if (!E.isCallable(callee)) return Status.InvalidArg;
  const value = count === 1n ? E.call1(callee, valueOf(self), valueOf(peek(values))) : E.callWith(callee, valueOf(self), valuesAt(values, count));
  return result === 0n ? Status.Ok : give(result, value);
}

function defineFunctions(): void {
  define("napi_get_cb_info", 0, getCallbackInfo);
  define("napi_get_new_target", Bar.Collecting, (env, info, result) => {
    if (info === 0n || result === 0n) return Status.InvalidArg;
    return giveWord(result, valueAt(placeIn(info) + 2) === undefined ? 0n : u64(placeIn(info) + 2) << 4n);
  });
  define("napi_create_function", Bar.Gate, (env, name, length, code, data, result) => {
    if (result === 0n || code === 0n) return Status.InvalidArg;
    return give(result, new AddonFunction(env, name === 0n ? "" : textOf(name, length), code, data));
  });
  define("napi_define_class", Bar.Gate, (env, name, length, code, data, count, float, rest) => {
    const [properties, result] = [onStack(rest), onStack(rest, 1)];
    if (result === 0n || name === 0n || code === 0n || (properties === 0n && count !== 0n)) return Status.InvalidArg;
    const made = new AddonFunction(env, textOf(name, length), code, data);
    const proto = made.getProp("prototype") as JSObject;
    const status = defineAll(env, properties, count, attributes => ((attributes & STATIC) !== 0 ? made : proto));
    return status === Status.Ok ? give(result, made) : status;
  });
  define("napi_call_function", Bar.Gate, (env, self, f, count, values, result) => {
    if (self !== 0n && f !== 0n && (count === 0n || values !== 0n) && E.isCallable(valueOf(f))) giveWord(result, UNDEFINED);
    return call(env, self, f, count, values, result);
  });
  define("napi_make_callback", Bar.Gate, (env, context, self, f, count, values, float, rest) =>
    call(env, self, f, count, values, onStack(rest)),
  );
  define("napi_new_instance", Bar.Gate, (env, f, count, values, result) => {
    if (f === 0n || result === 0n || (count !== 0n && values === 0n)) return Status.InvalidArg;
    const callee = valueOf(f);
    if (!E.isCallable(callee)) return Status.InvalidArg;
    return give(result, E.isConstructor(callee) ? E.construct(callee, valuesAt(values, count)) : E.notAConstructor(callee));
  });
  define(
    "napi_instanceof",
    Bar.Gate,
    (env, value, f, result) => {
      if (value === 0n || result === 0n) return Status.InvalidArg;
      tell(result, false);
      if (f === 0n) return Status.InvalidArg;
      const c = objectOf(env, f);
      if (c === null) return Status.ObjectExpected;
      if (E.isCallable(c)) return tell(result, E.instanceOf(valueOf(value), c));
      env.schedule(errorOf(realm.typeErrorProto, "ERR_NAPI_CONS_FUNCTION", "Constructor must be a function"));
      return Status.FunctionExpected;
    },
    Status.GenericFailure,
  );
}

// ── properties ──

let spellings = new BigUint64Array(0);
let spelled = fixed<Key>(0, 0);

const zerosIn = (word: u64): u64 => wrapU64(word - 0x0101010101010101n) & (word ^ 0xffffffffffffffffn) & 0x8080808080808080n;
const before = (zeros: u64): u64 => ((zeros & wrapU64(-zeros)) >> 7n) - 1n;

function lookUp(text: u64): Key {
  "use noinline";
  return E.keyOfString(textOf(text));
}

/** Short names are known by their bytes. What follows them on the same page can be read. */
function keyAt(text: u64): Key {
  if ((text & 4095n) > 4080n) return lookUp(text);
  let [first, second] = [peek(text), peek(text, 8)];
  const [early, late] = [zerosIn(first), zerosIn(second)];
  if ((early === 0n && late === 0n) || (first & 255n) === 0n) return lookUp(text);
  second = early === 0n ? second & before(late) : 0n;
  if (early !== 0n) first &= before(early);
  const place = int(wrapU64((first ^ (second >> 1n)) * 0x9e3779b97f4a7c15n) >> 56n);
  if (spellings[place * 2] === first && spellings[place * 2 + 1] === second) return spelled[place];
  spellings[place * 2] = 0n;
  spelled[place] = lookUp(text);
  spellings[place * 2] = first;
  spellings[place * 2 + 1] = second;
  return spelled[place];
}

const enum By {
  Value,
  Text,
  Index,
}

function keyBy(by: By, given: u64): JS {
  "use inline";
  return by === By.Value ? valueOf(given) : by === By.Text ? keyAt(given) : 0 + low(given);
}

function setBy(by: By, env: Env, object: u64, given: u64, value: u64): Status {
  "use inline";
  if (object === 0n || (given === 0n && by !== By.Index) || value === 0n) return Status.InvalidArg;
  const o = objectOf(env, object);
  if (o === null) return Status.ObjectExpected;
  E.setAnyElem(o, keyBy(by, given), valueOf(value), false);
  return Status.Ok;
}

function getBy(by: By, env: Env, object: u64, given: u64, result: u64): Status {
  "use inline";
  if (object === 0n || (given === 0n && by !== By.Index) || result === 0n) return Status.InvalidArg;
  const o = objectOf(env, object);
  return o === null ? Status.ObjectExpected : give(result, E.getAnyElem(o, keyBy(by, given)));
}

function defineQuestion(name: string, by: By, needsResult: boolean, ask: Own<(o: JSObject, key: Key) => boolean>): void {
  define(name, Bar.Gate, (env, object, given, result) => {
    if (object === 0n || (given === 0n && by !== By.Index) || (result === 0n && needsResult)) return Status.InvalidArg;
    const o = objectOf(env, object);
    return o === null ? Status.ObjectExpected : tell(result, ask(o, E.toKey(keyBy(by, given))));
  });
}

function defineAccess(): void {
  spellings = new BigUint64Array(512);
  spelled = fixed<Key>(256, 0);
  define("napi_set_property", Bar.Gate, (env, object, key, value) => setBy(By.Value, env, object, key, value));
  define("napi_set_named_property", Bar.Gate, (env, object, name, value) => setBy(By.Text, env, object, name, value));
  define("napi_set_element", Bar.Gate, (env, object, index, value) => setBy(By.Index, env, object, index, value));
  define("napi_get_property", Bar.Gate, (env, object, key, result) => getBy(By.Value, env, object, key, result));
  define("napi_get_named_property", Bar.Gate, (env, object, name, result) => getBy(By.Text, env, object, name, result));
  define("napi_get_element", Bar.Gate, (env, object, index, result) => getBy(By.Index, env, object, index, result));
  defineQuestion("napi_has_property", By.Value, true, (o, key) => o.has(key));
  defineQuestion("napi_has_named_property", By.Text, true, (o, key) => o.has(key));
  defineQuestion("napi_has_element", By.Index, true, (o, key) => o.has(key));
  defineQuestion("napi_delete_property", By.Value, false, (o, key) => o.delete(key));
  defineQuestion("napi_delete_element", By.Index, false, (o, key) => o.delete(key));
}

function inheritedKeys(o: JSObject, isWanted: (owner: JSObject, key: Key) => boolean): Key[] {
  const seen = new Set<Key>();
  const all: Key[] = [];
  for (let owner: JSObject | null = o; owner !== null; owner = owner.getProto()) {
    for (const key of owner.ownKeys()) {
      if (seen.has(key)) continue;
      seen.add(key);
      if (isWanted(owner, key)) all.push(key);
    }
  }
  return all;
}

const enum Filter {
  SkipStrings = 8,
  SkipSymbols = 16,
}

function isOfKind(filter: u32, key: Key): boolean {
  return (filter & Filter.SkipSymbols) !== 0 ? !(key instanceof JSSymbol) : (filter & Filter.SkipStrings) === 0 || key instanceof JSSymbol;
}

function hasAttributes(filter: u32, o: JSObject, key: Key, looksUp: boolean): boolean {
  let owner = o;
  let p = owner.getOwn(key);
  while (looksUp && p.value === EMPTY) {
    const above = owner.getProto();
    if (above === null) break;
    owner = above;
    p = owner.getOwn(key);
  }
  const isExempt = owner instanceof ProxyObject || (owner instanceof E.StringObject && typeof key === "number" && key < owner.value.length);
  const flags = p.flags | ((p.flags & P.Accessor) !== 0 ? P.Writable : 0) | (isExempt ? P.Writable | P.Configurable : 0);
  return (filter & P.All & ~flags) === 0;
}

function listOf(keys: Key[], keepsNumbers: boolean): JSArray {
  return E.arrayOf(keys.map<JS>(key => (keepsNumbers && E.indexOfKey(key) >= 0 ? 0 + E.indexOfKey(key) : E.keyToValue(key))));
}

function onObject(name: string, gate: u8, needsResult: boolean, use: Own<(o: JSObject, a: u64, env: Env) => Status>): void {
  define(name, gate, (env, object, a) => {
    if (object === 0n || (a === 0n && needsResult)) return Status.InvalidArg;
    const o = objectOf(env, object);
    return o === null ? Status.ObjectExpected : use(o, a, env);
  });
}

function restrict(name: string, alsoValues: boolean): void {
  onObject("napi_object_" + name, Bar.Gate, false, o => {
    if (!E.freeze(o, alsoValues)) E.throwType("Unable to prevent extension in Object." + name);
    return Status.Ok;
  });
}

function defineObjects(): void {
  define("napi_create_object", Bar.Collecting, (env, result) => (result === 0n ? Status.InvalidArg : give(result, E.newObject())));
  define("napi_create_array", Bar.Collecting, (env, result) => (result === 0n ? Status.InvalidArg : give(result, E.arrayOf([]))));
  define("napi_create_array_with_length", Bar.Collecting, (env, length, result) =>
    result === 0n ? Status.InvalidArg : give(result, E.newArrayOfLength(Math.max(low(length) | 0, 0), realm.arrayShape)),
  );
  test("napi_is_array", Bar.Collecting, v => v instanceof JSArray);
  define("napi_get_array_length", Bar.Gate, (env, value, result) => {
    if (value === 0n || result === 0n) return Status.InvalidArg;
    const v = valueOf(value);
    return v instanceof JSArray ? (poke32(result, 0, E.lengthOf(v) >>> 0), Status.Ok) : Status.ArrayExpected;
  });
  defineAccess();
  define("napi_has_own_property", Bar.Gate, (env, object, key, result) => {
    if (object === 0n || key === 0n || result === 0n) return Status.InvalidArg;
    const o = objectOf(env, object);
    if (o === null) return Status.ObjectExpected;
    return isName(valueOf(key)) ? tell(result, o.hasOwn(E.toKey(valueOf(key)))) : Status.NameExpected;
  });
  define("napi_define_properties", Bar.Gate, (env, object, count, properties) => {
    if (object === 0n || (properties === 0n && count !== 0n)) return Status.InvalidArg;
    const o = objectOf(env, object);
    return o === null ? Status.ObjectExpected : defineAll(env, properties, count, () => o);
  });
  onObject("napi_get_property_names", Bar.Gate, true, (o, result) =>
    give(result, listOf(inheritedKeys(o, (owner, key) => !(key instanceof JSSymbol) && E.isEnumerable(owner, key)), false)),
  );
  define("napi_get_all_property_names", Bar.Gate, (env, object, mode, filter, conversion, result) => {
    if (object === 0n || result === 0n) return Status.InvalidArg;
    const o = objectOf(env, object);
    if (o === null) return Status.ObjectExpected;
    if (low(mode) > 1 || low(conversion) > 1) return Status.InvalidArg;
    const [wanted, looksUp] = [low(filter), low(mode) === 0];
    const all = (looksUp ? inheritedKeys(o, () => true) : o.ownKeys()).filter(key => isOfKind(wanted, key));
    return give(result, listOf(all.filter(key => (wanted & P.All) === 0 || hasAttributes(wanted, o, key, looksUp)), low(conversion) === 0));
  });
  onObject("napi_get_prototype", Bar.Gate, true, (o, result) => give(result, o instanceof ProxyObject ? null : o.getProto()));
  onObject("node_api_set_prototype", Bar.Gate | Bar.Collecting, true, (o, value) => {
    const proto = valueOf(value);
    if (proto !== null && !(proto instanceof JSObject)) return Status.InvalidArg;
    return o.setProto(proto) ? Status.Ok : Status.GenericFailure;
  });
  define("node_api_create_object_with_properties", Bar.Gate | Bar.Collecting, (env, above, names, values, count, result) => {
    if (result === 0n || (count !== 0n && (names === 0n || values === 0n))) return Status.InvalidArg;
    for (let i = 0; i < low(count); i++) if (peek(names, i * 8) === 0n || !isName(valueOf(peek(names, i * 8)))) return Status.NameExpected;
    const proto = above === 0n ? null : valueOf(above);
    if (proto !== null && !(proto instanceof JSObject)) return Status.InvalidArg;
    const made = new E.PlainObject(E.rootShape(proto), 4);
    for (let i = 0; i < low(count); i++) {
      const value = peek(values, i * 8);
      made.create(E.toKey(valueOf(peek(names, i * 8))), value === 0n ? undefined : valueOf(value));
    }
    return give(result, made);
  });
  restrict("freeze", true);
  restrict("seal", false);
}

// ── what addons attach to objects ──

class Tag {
  constructor(
    readonly lower: u64,
    readonly upper: u64,
  ) {}
}

function hiddenKey(name: string): JSSymbol {
  const made = new JSSymbol(name);
  made.isPrivate = true;
  return made;
}

export class Hidden {
  private readonly key: JSSymbol;

  constructor(name: string) {
    this.key = hiddenKey(name);
  }

  get(o: JSObject): JS {
    const slot = o.shape.find(this.key);
    return slot < 0 ? undefined : o.slot(slot);
  }

  set(o: JSObject, value: JS): void {
    const slot = o.shape.find(this.key);
    if (slot < 0) o.append(this.key, value, 0);
    else o.setSlot(slot, value);
  }
}

function defineWraps(): void {
  const [wraps, tags] = [new Hidden("wrap"), new Hidden("tag")];
  const wrapOf = (o: JS): Ref | null => {
    if (o instanceof Instance) return o.wrap;
    const found = o instanceof JSObject ? wraps.get(o) : undefined;
    return found instanceof Ref ? found : null;
  };
  const setWrap = (o: JSObject, wrap: Ref | null): void => void (o instanceof Instance ? (o.wrap = wrap) : wraps.set(o, wrap));
  define("napi_wrap", Bar.Gate, (env, object, data, finalizer, hint, result) => {
    const o = object === 0n ? undefined : valueOf(object);
    if (!(o instanceof JSObject) || wrapOf(o) !== null) return Status.InvalidArg;
    const made = new Ref(env, finalizer, data, hint);
    setWrap(o, made);
    if (finalizer !== 0n) env.bind(made);
    if (finalizer !== 0n || result !== 0n) made.watch(o);
    return result === 0n ? Status.Ok : giveWord(result, made.handOut());
  });
  define("napi_unwrap", Bar.Gate, (env, object, result) => {
    const wrap = object === 0n || result === 0n ? null : wrapOf(valueOf(object));
    return wrap === null ? Status.InvalidArg : giveWord(result, wrap.data);
  });
  define("napi_remove_wrap", Bar.Gate, (env, object, result) => {
    const o = object === 0n ? undefined : valueOf(object);
    const wrap = wrapOf(o);
    if (wrap === null) return Status.InvalidArg;
    setWrap(o as JSObject, null);
    wrap.finalizer = 0n;
    return giveWord(result, wrap.data);
  });
  define("napi_add_finalizer", Bar.Collecting, (env, object, data, finalizer, hint, result) => {
    const o = object === 0n || finalizer === 0n ? undefined : valueOf(object);
    if (!(o instanceof JSObject)) return Status.InvalidArg;
    if (result === 0n) return env.whenCollected(o, new Finalizer(env, finalizer, data, hint)), Status.Ok;
    const made = new Ref(env, finalizer, data, hint);
    made.watch(o);
    return giveWord(result, made.handOut());
  });
  define("napi_type_tag_object", Bar.Gate, (env, value, tag) => {
    if (value === 0n || tag === 0n) return Status.InvalidArg;
    const o = E.toObject(valueOf(value));
    if (tags.get(o) !== undefined) return Status.InvalidArg;
    tags.set(o, new Tag(peek(tag), peek(tag, 8)));
    return Status.Ok;
  });
  define("napi_check_object_type_tag", Bar.Gate, (env, value, tag, result) => {
    if (value === 0n || tag === 0n) return Status.InvalidArg;
    const found = tags.get(E.toObject(valueOf(value)));
    return tell(result, found instanceof Tag && found.lower === peek(tag) && found.upper === peek(tag, 8));
  });
}

function giveCount(result: u64, ref: Ref): Status {
  if (result !== 0n) poke32(result, 0, ref.count);
  return Status.Ok;
}

function defineReferences(): void {
  define("napi_create_reference", Bar.Collecting, (env, value, count, result) => {
    if (value === 0n || result === 0n) return Status.InvalidArg;
    const v = valueOf(value);
    if (env.version < 10 && !(v instanceof JSObject || v instanceof JSSymbol)) return Status.InvalidArg;
    return giveWord(result, Ref.to(env, v, low(count)).handOut());
  });
  const onRef = (name: string, gate: u8, use: Own<(ref: Ref, result: u64) => Status>): void =>
    define(name, gate, (env, handle, result) => {
      const ref = refAt(handle);
      return ref === null ? Status.InvalidArg : use(ref, result);
    });
  onRef("napi_delete_reference", 0, ref => (ref.delete(), Status.Ok));
  onRef("napi_reference_ref", Bar.Collecting, (ref, result) => (ref.ref(), giveCount(result, ref)));
  onRef("napi_reference_unref", Bar.Collecting, (ref, result) => (ref.count === 0 ? Status.GenericFailure : (ref.unref(), giveCount(result, ref))));
  onRef("napi_get_reference_value", Bar.Collecting, (ref, result) => {
    if (result === 0n) return Status.InvalidArg;
    const v = ref.value();
    return giveWord(result, v === EMPTY ? 0n : handleOf(v));
  });
}

export function defineObjectsAndFunctions(): void {
  defineFunctions();
  defineObjects();
  defineWraps();
  defineReferences();
}
