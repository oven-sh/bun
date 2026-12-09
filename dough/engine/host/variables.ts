"use dough";
// What `process.env` starts with
import { atom, contact, EMPTY, excused, getenv, latin1, stackGuard, variablesLike } from "dough";
import { loadDefaultFiles, loadExplicitFiles, loadProcess } from "../../bun/dotenv/loader.ts";
import { parseDotEnv } from "../../bun/dotenv/parser.ts";
import type { Variables } from "../../bun/dotenv/parser.ts";
import { bytesOf, display } from "../../bun/rust/bytes.ts";
import { exactVariables } from "../../bun/sys/exact.ts";
import { resetLocalZone, setLocalZone } from "../builtins/date-zone.ts";
import * as E from "../index.ts";
import { JSObject, P, realm, UnknownNames } from "../index.ts";
import type { JS } from "../index.ts";
import { parseData } from "./formats.ts";
import { parent } from "./lines.ts";
import { utf8, variables as ofHost } from "./net/shared.ts";
import { readText } from "./resolve.ts";
import { callback, errorWithCode, expose, text } from "./system.ts";
import { eachGlobal, former } from "./renewal.ts";

export const envFiles = { named: [] as string[], areWanted: true, isTest: false, loaded: [] as string[] };

function shown(bytes: string): string {
  return display(bytesOf(bytes));
}

function toJs(map: Variables): JSObject {
  const o = E.newObject();
  for (const [name, value] of map) o.create(E.keyOfString(shown(name)), shown(value));
  return o;
}

/** For these the host goes by what the program stores. */
const PROXIES = ["http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY", "no_proxy", "NO_PROXY", "all_proxy", "ALL_PROXY"] as Atom[];
const HEEDED = ["NODE_TLS_REJECT_UNAUTHORIZED", "BUN_CONFIG_VERBOSE_FETCH"] as Atom[];
let watcher: JSObject | null = null;
let current: Environment | null = null;
eachGlobal<JSObject | null>(it => former(watcher, (watcher = it)), () => null);
eachGlobal<Environment | null>(it => former(current, (current = it)), () => null);

function tell(): void {
  const f = watcher!;
  watcher = null;
  E.call0(f, undefined);
}

const NOTICED = ["TZ", "NODE_TLS_REJECT_UNAUTHORIZED", "BUN_CONFIG_VERBOSE_FETCH"] as Atom[];

/** One of these is there even if it has no value. */
class Unset extends E.Accessor {}

/** In its shape nothing is writable, so loads go by the shape and stores come here. */
export class Environment extends UnknownNames {
  constructor() {
    super(realm.objectShape.asDict(realm.objectProto));
    this.flags |= E.O.Virtual;
  }

  /** What the program has stored or, if it is null, deleted. Until it is filled, that is all that it has. */
  private readonly changes: [E.Key, string | null][] = [];
  private isFilled = true;
  private reads = 0;

  leaveEmpty(): void {
    this.isFilled = false;
    this.flags |= E.O.Exotic;
  }

  private fill(): void {
    if (this.isFilled) return;
    if (E.imaging.isOn) contact();
    this.isFilled = true;
    for (const key of super.ownKeys()) super.delete(key);
    if ((this.flags & E.O.IsProto) === 0) this.flags &= ~E.O.Exotic;
    for (const [name, value] of variables()) this.append(E.keyOfString(shown(name)), shown(value), P.Enumerable | P.Configurable);
    for (const key of NOTICED) if (this.shape.find(key) < 0) this.append(key, this.unset(key), P.Accessor | P.Configurable);
    for (const [key, value] of this.changes.splice(0)) value === null ? super.delete(key) : this.put(key, value);
  }

  isUntouched(): boolean {
    return !this.isFilled && this.changes.length === 0;
  }

  preset(key: E.Key, value: string): void {
    if (this.isFilled) this.put(key, value);
  }

  private unset(key: Atom): Unset {
    return new Unset(
      E.newNative("get " + key, 0, () => undefined),
      E.newNative("set " + key, 1, (self, args) => void (self === this ? this.store(key, args.at(0)) : E.toObject(self).create(key, args.at(0)))),
    );
  }

  private isUnset(key: E.Key): boolean {
    return super.getOwn(key).value instanceof Unset;
  }

  private names(): string[] {
    return this.isFilled ? super.ownKeys().filter(key => !this.isUnset(key)).map(E.keyText) : namesAfter(this.changes);
  }

  laterNames(): (() => string[]) | null {
    if (this.isFilled) return null;
    const changes: Gc<[E.Key, string | null][]> = this.changes.slice();
    if (E.ahead.now !== null && E.toldSoFar().some(c => c instanceof Rewriting)) E.refuse("it lists what it has changed");
    let then: Gc<string[]> | null = null;
    if (E.ahead.now !== null) E.goesBy("", () => E.imaging.isOn || ((then = this.names()), true));
    return () => then?.slice() ?? namesAfter(changes);
  }

  isJustStored(key: E.Key): boolean {
    return E.toldSoFar().some(c => c instanceof Rewriting && c.key === key);
  }

  /** What puts it back as it is */
  backUp(): () => void {
    if (!E.imaging.isOn) this.fill();
    const set = (): E.Key[] => super.ownKeys().filter(key => !this.isUnset(key));
    const keys: Gc<E.Key[]> = set(), values: Gc<JS[]> = keys.map<JS>(key => this.slot(this.shape.find(key))), count = this.changes.length;
    return () => {
      ofHost.known.clear();
      for (const key of set()) super.delete(key);
      for (let i = 0; i < keys.length; i++) this.append(keys[i], values[i], P.Enumerable | P.Configurable);
      this.changes.length = Math.min(this.changes.length, count);
    };
  }

  laterValue(key: E.Key): E.Unknown | null {
    if (this.isFilled || E.isForAll || key instanceof E.JSSymbol || this.changes.some(c => c[0] === key) || this.shape.proto !== realm.objectProto || realm.objectProto.has(key)) return null;
    const name = E.keyText(key);
    if (E.ahead.now === null) return E.unknown(valueOf(name), E.Sample.Likely, () => valueOf(name));
    const now = (): JS => {
      const value = this.getOwn(key).value;
      return value === EMPTY || value instanceof Unset ? undefined : value;
    };
    let then: JS | Empty = EMPTY;
    E.goesBy("", () => E.imaging.isOn || (!this.isSpiedOn(key) && ((then = now()), true)));
    return E.unknown(valueOf(name), E.Sample.Likely, () => (then === EMPTY ? now() : then));
  }

  getOwn(key: E.Key): E.Prop {
    if (!this.isFilled && !E.imaging.isOn && ++this.reads > 32) this.fill();
    if (!this.isFilled && !(key instanceof E.JSSymbol) && !this.changes.some(c => c[0] === key)) {
      const first = atFirst(E.keyText(key)), noticed = first.value === EMPTY ? NOTICED.find(name => name === key) : undefined;
      return noticed === undefined ? first : new E.Prop(this.unset(noticed), P.Accessor | P.Configurable);
    }
    const p = super.getOwn(key);
    return p.value === EMPTY || p.value instanceof E.Accessor ? p : new E.Prop(p.value, P.All);
  }

  ownKeys(): E.Key[] {
    this.fill();
    return super.ownKeys();
  }

  isListedByShape(): boolean {
    this.fill();
    return true;
  }

  storesByItself(): boolean {
    return true;
  }

  delete(key: E.Key): boolean {
    if (E.ahead.now !== null && !E.ahead.isTrusted) E.hasChanged(new Rewriting(this, key, null));
    if (!this.isFilled) this.changes.push([key, null]);
    if (ofHost.known.size > 0) ofHost.known.clear();
    if (key === "TZ" && parent.line === undefined) resetLocalZone();
    return super.delete(key);
  }

  preventExtensions(): boolean {
    this.fill();
    return super.preventExtensions();
  }

  private isSpiedOn(key: E.Key): boolean {
    const slot = this.shape.find(key);
    return slot >= 0 && (this.shape.flagsAt(slot) & P.Accessor) !== 0 && !this.isUnset(key);
  }

  hasOnlyValues(): boolean {
    return !super.ownKeys().some(key => this.isSpiedOn(key));
  }

  private put(key: E.Key, s: string): boolean {
    if (this.isSpiedOn(key) || (this.isUnset(key) && this.isExtensible())) super.delete(key);
    else if (this.isUnset(key)) return false;
    const slot = this.shape.find(key);
    if (slot >= 0) this.overrule(slot, this.shape.flagsAt(slot), s);
    else if (this.isExtensible()) this.append(key, s, P.Enumerable | P.Configurable);
    return slot >= 0 || this.isExtensible();
  }

  /** The prototype that has a say in what becomes of a new variable */
  private inheritedWriter(key: E.Key): JSObject | null {
    for (let o = this.shape.proto; o !== null; o = o.shape.proto) {
      const decides = (o.flags & E.O.Exotic) !== 0 || o instanceof E.JSArray;
      const p = decides ? E.missing() : o.getOwn(key);
      if (!decides && p.value === EMPTY) continue;
      const isPlain = !decides && (p.flags & (P.Accessor | P.Writable)) === P.Writable;
      return isPlain || NOTICED.some(name => name === key) || this.getOwn(key).value !== EMPTY ? null : o;
    }
    return null;
  }

  private store(key: E.Key, value: JS): boolean {
    if (key instanceof E.JSSymbol) E.throwType("Cannot convert a symbol to a string");
    if (key === "") return true;
    if (watcher !== null && typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") tell();
    const s = E.toStr(value);
    const above = this.inheritedWriter(key);
    if (above !== null) return stackGuard(), above.set(key, s, this);
    if (this.changes.length > 32 && !E.imaging.isOn) this.fill();
    if (E.ahead.now !== null && !E.ahead.isTrusted) E.hasChanged(new Rewriting(this, key, s));
    if (!this.isFilled) this.changes.push([key, s]);
    ofHost.known.clear();
    if (!this.put(key, s)) return false;
    if (key === "TZ" && s.length < 32 && parent.line === undefined) setLocalZone(s);
    return true;
  }

  set(key: E.Key, value: JS, receiver: JS): boolean {
    const isSimple = this.isFilled && receiver === this && key !== "TZ" && E.ahead.now === null && ofHost.known.size === 0;
    const slot = isSimple ? this.shape.find(key) : -1;
    if (slot >= 0 && typeof value === "string" && (this.shape.flagsAt(slot) & P.Accessor) === 0) return this.overrule(slot, this.shape.flagsAt(slot), value), true;
    const isNew = isSimple && slot < 0 && typeof key === "string" && key !== "" && this.shape.proto === realm.objectProto && realm.objectProto.shape.find(key) < 0;
    if (isNew && typeof value === "string" && realm.objectProto.shape.proto === null && this.isExtensible()) return this.append(key, value, P.Enumerable | P.Configurable), true;
    return receiver === this && !this.isSpiedOn(key) ? this.store(key, value) : super.set(key, value, receiver);
  }

  define(key: E.Key, desc: E.Desc): boolean {
    const isAccessor = (desc.has & (E.Has.Get | E.Has.Set)) !== 0;
    if (!isAccessor && (desc.has & E.Has.Value) !== 0 && (desc.flags & P.All) === P.All) return this.store(key, desc.value);
    const what = isAccessor ? "does not accept an accessor(getter/setter)" : "only accepts a configurable, writable, and enumerable data";
    throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_OBJECT_DEFINE_PROPERTY", "'process.env' " + what + " descriptor");
  }

  restrict(attributes: u8): boolean {
    return false;
  }
}

class Rewriting extends E.Change {
  private putBack: () => void;

  constructor(
    private readonly env: Environment,
    readonly key: E.Key,
    private readonly value: string | null,
  ) {
    super();
    if (key === "TZ") E.refuse("it sets the zone");
    E.goesBy("the environment", () => env.isExtensible() && env.hasOnlyValues());
    this.isSeen = true;
    this.putBack = env.backUp();
  }

  redo(): void {
    this.putBack = this.env.backUp();
    if (this.value === null) this.env.delete(this.key);
    else this.env.set(this.key, this.value, this.env);
  }

  undo(): void {
    this.putBack();
  }
}

function isTurnedOff(): boolean {
  const text = readText("bunfig.toml");
  const env = text === null ? undefined : (parseData("toml", text, message => E.throwSyntax(message)) as JSObject).getProp("env");
  return env === false || (env instanceof JSObject && env.getProp("file") === false);
}

function withFiles(map: Own<Variables>): Variables {
  if (envFiles.named.length > 0) loadExplicitFiles(envFiles.named, map);
  else if (envFiles.areWanted && !isTurnedOff()) loadDefaultFiles(envFiles.isTest, map);
  return map;
}

let all: Gc<Variables> | null = null;
let hasLooked = false;

/** They are read when they are first needed, or when a process starts from an image. */
function lookAtFiles(): void {
  hasLooked = true;
  readFiles();
  for (const [name, value] of early.splice(0)) variables().set(name, value);
}

const early: [string, string][] = [];

function readFiles(): void {
  if (envFiles.loaded.length > 0 && !E.imaging.isOn) return void (all = loadProcess(envFiles.loaded, true));
  const modes = loadProcess(["BUN_ENV", "NODE_ENV"].flatMap(variablesLike)), before = modes.size;
  all = withFiles(modes).size === before ? null : withFiles(loadProcess(exactVariables(), true));
}

function variables(): Gc<Variables> {
  return (all ??= loadProcess(excused(exactVariables), true));
}

/** As if the process had been given it */
export function presetVariable(name: string, value: string): void {
  presetBytes(latin1(utf8(name)), latin1(utf8(value)));
}

export function presetBytes(name: string, value: string): void {
  if (!hasLooked) early.push([name, value]);
  variables().set(name, value);
  current?.preset(E.keyOfString(shown(name)), shown(value));
}

function valueOf(name: string): string | undefined {
  if (all === null) return name === "" || name.includes("=") ? undefined : variablesLike(name).findLast(e => (e + "=").startsWith(name + "="))?.slice(name.length + 1);
  const value = name.isWellFormed() ? all.get(latin1(utf8(name))) : undefined;
  return value === undefined ? undefined : shown(value);
}

function atFirst(name: string): E.Prop {
  const value = valueOf(name);
  if (E.imaging.isOn && E.isForAll && !E.RARE.includes(name)) E.leaveOut("it needs " + name);
  if (E.imaging.isOn) E.countOn("process.env." + name, () => valueOf(name) === value);
  return value === undefined ? E.missing() : new E.Prop(value, P.All);
}

function namesAfter(changes: [E.Key, string | null][]): string[] {
  const names = new Set<string>([...variables().keys()].map(shown));
  for (const [key, value] of changes) value === null ? names.delete(E.keyText(key)) : names.add(E.keyText(key));
  const isIndex = (name: string): boolean => E.arrayIndexOf(name) >= 0;
  return [...[...names].filter(isIndex).sort((a, b) => Number(a) - Number(b)), ...[...names].filter(name => !isIndex(name))];
}

function seeToFiles(): undefined {
  if (!hasLooked) excused(lookAtFiles);
  if (E.imaging.isOn) E.beforeImage(() => void ((all = null), (hasLooked = false)));
  if (E.imaging.isOn) E.countOn("", () => (hasLooked || lookAtFiles(), true));
}

const givenTo = (binding: JSObject): JS => (E.imaging.isOn ? seeToFiles() : E.call0(binding.getProp("environment"), undefined));

const ownIn = (o: JSObject, name: Atom): JS => (o.hasOwn(name) ? o.getProp(name) : undefined);

/** What the program has made of it, or EMPTY if it has left it alone */
function madeOf(binding: JSObject, name: Atom): JS | Empty {
  const given = givenTo(binding), isShared = binding.getProp("sharedEnvironment") !== undefined;
  const now = isShared ? E.call0(binding.getProp("ownEnvironment"), undefined) : current;
  if (!(now instanceof JSObject) || (now instanceof Environment && now.isUntouched())) return EMPTY;
  const value = ownIn(now, name);
  return E.strictEquals(value, given instanceof JSObject ? ownIn(given, name) : valueOf(name)) ? EMPTY : value;
}

/** What Bun itself goes by. Of what the program stores only the proxies count. */
function ofBun(binding: JSObject): [string, string][] {
  if (E.imaging.isOn) contact();
  givenTo(binding);
  const own = new Map<string, string>(variables());
  own.delete("NODE_CHANNEL_FD");
  own.delete("NODE_CHANNEL_SERIALIZATION_MODE");
  for (const name of PROXIES) {
    const value = madeOf(binding, name);
    if (typeof value === "string") own.set(name, latin1(utf8(value)));
    else if (value !== EMPTY) own.delete(name);
  }
  return [...own];
}

function proxyIn(binding: JSObject, name: Atom): JS {
  const value = madeOf(binding, name);
  return value === EMPTY ? E.orUndefined(atFirst(name).value) : value;
}

function heeded(binding: JSObject, name: Atom): JS | Empty {
  const isShared = binding.getProp("sharedEnvironment") !== undefined;
  if (isShared) return ownIn(E.toObject(E.call0(binding.getProp("ownEnvironment"), undefined)), name);
  if (givenTo(binding) instanceof JSObject) return proxyIn(binding, name);
  return current === null ? atFirst(name).value : ownIn(current, name);
}

function forHost(binding: JSObject, name: Atom): JS {
  givenTo(binding);
  const found = PROXIES.includes(name) ? proxyIn(binding, name) : HEEDED.includes(name) ? heeded(binding, name) : atFirst(name).value;
  const value = typeof found === "string" ? found : "";
  if (binding.getProp("sharedEnvironment") === undefined) ofHost.known.set(name, value);
  return value;
}

export function exposeVariables(binding: JSObject): void {
  ofHost.read = name => forHost(binding, name);
  expose(binding, "environment", 0, () => seeToFiles());
  expose(binding, "variablesAtFirst", 0, () => toJs(new Map<string, string>(ofBun(binding))));
  expose(binding, "variableAtFirst", 1, (self, args) => (givenTo(binding), E.orUndefined(atFirst(text(args.at(0), "name")).value)));
  expose(binding, "proxy", 1, (self, args) => proxyIn(binding, atom(text(args.at(0), "name"))));
  /** What a child gets if it is told nothing else. Each character is a byte. */
  expose(binding, "inheritedLines", 0, () => E.arrayOf(ofBun(binding).map<JS>(([name, value]) => (name + "=" + value).split("\0")[0])));
  /** A Worker has those of the process, and what its parent has besides. */
  expose(binding, "variablesToHandOn", 0, () =>
    E.arrayOf(ofBun(binding).flatMap<JS>(([name, value]) => (getenv(shown(name)) === undefined ? [name, value] : []))),
  );
  expose(binding, "inheritVariables", 1, (self, args) => {
    const parts = E.listFrom(args.at(0)).map(it => text(it, "part"));
    for (let i = 0; i + 1 < parts.length; i += 2) variables().set(parts[i], parts[i + 1]);
    return undefined;
  });
  expose(binding, "guardEnvironment", 1, (self, args) => {
    const from = args.at(0), env = (current = new Environment());
    if (!(from instanceof JSObject)) env.leaveEmpty();
    else for (const key of from.ownKeys()) env.append(key, from.getProp(key), P.Enumerable | P.Configurable);
    return env;
  });
  expose(binding, "whenOddValueIsStored", 1, (self, args) => void (watcher = callback(args.at(0), "f")));
  expose(binding, "parseEnv", 1, (self, args) => {
    const map = new Map<string, string>();
    const content = args.at(0);
    parseDotEnv(utf8(text(content instanceof E.StringObject ? E.toStr(content) : content, "content")), map, true, false);
    return toJs(map);
  });
}
