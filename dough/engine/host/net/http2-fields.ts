"use dough";
"use on demand";
// Header sections and settings of HTTP/2, to and from what scripts have
import { latin1, Narrow, unitsOf } from "dough";
import { breaksLines, isToken } from "../../../bun/http2/fields.ts";
import { Field, LONGEST_FIELD } from "../../../bun/http2/hpack.ts";
import { Custom } from "../../../bun/http2/outbound.ts";
import { Settings } from "../../../bun/http2/stream.ts";
import { lowered } from "../../../bun/net/ascii.ts";
import { registeredSymbol } from "../../builtins/symbol.ts";
import * as E from "../../index.ts";
import { JSObject, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { errorWithCode, strings } from "../system.ts";
import { option, typeErrorWith, withBytes } from "./shared.ts";
import { eachGlobal, former } from "../renewal.ts";

const SINGLE = (
  ":status :method :authority :scheme :path :protocol access-control-allow-credentials access-control-max-age access-control-request-method " +
  "age authorization content-encoding content-language content-length content-location content-md5 content-range content-type date dnt etag " +
  "expires from host if-match if-modified-since if-none-match if-range if-unmodified-since last-modified location max-forwards " +
  "proxy-authorization range referer retry-after tk upgrade-insecure-requests user-agent x-content-type-options"
).split(" ");
const OF_REQUESTS = [":path", ":method", ":scheme", ":protocol", ":authority"];
const MOST_CUSTOM = 10;
let bare = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(bare, (bare = it)), () => E.NO_SHAPE);

/** The names and values by turns, as an object, and the names that are not to be remembered */
export function sectionValue(fields: Field[]): JS {
  if (bare === E.NO_SHAPE) bare = E.rootShape(null);
  const raw: (JS | Empty)[] = [],
    sensitive: string[] = [],
    o = new E.PlainObject(bare, (fields.length + 1) & 127);
  for (const { name, value, isSensitive } of fields) {
    const key = E.keyOfString(name),
      before = o.getProp(key);
    raw.push(typeof key === "string" ? key : name, value);
    if (isSensitive) sensitive.push(name);
    if (before === undefined) o.create(key, name === ":status" ? E.toNumber(value) : name === "set-cookie" ? strings([value]) : value);
    else if (before instanceof E.JSArray) before.push(value);
    else if (typeof key !== "number" && !SINGLE.includes(name))
      o.setProp(key, E.toStr(before) + (name === "cookie" ? "; " : ", ") + value);
  }
  const names = strings(sensitive);
  o.create(registeredSymbol("nodejs.http2.sensitiveHeaders"), names);
  return E.arrayOf([E.newArray(raw), o, sensitive.length === 0 ? undefined : names]);
}

function isLatin1(text: string): boolean {
  if (unitsOf(text) instanceof Narrow) return true;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 255) return false;
  return true;
}

/** A unit for each byte */
export function byteText(v: JS): string {
  const text = E.toStr(v);
  return isLatin1(text) ? text : withBytes(text, latin1);
}

export const enum Purpose {
  Request,
  Response,
  Trailers,
}

class Name {
  readonly lower: string;
  readonly key: E.Key;
  readonly single: int;
  readonly isPseudo: boolean;
  readonly isValid: boolean;

  constructor(readonly given: string) {
    this.isPseudo = given.startsWith(":");
    this.lower = lowered(given);
    this.isValid = given.length <= 4096 && isToken(this.lower, this.isPseudo ? 1 : 0);
    this.key = E.keyOfString(this.lower);
    this.single = SINGLE.indexOf(this.lower);
  }
}
const names = new Map<string, Name>();

function nameOf(given: string): Name {
  let name = names.get(given);
  if (name !== undefined) return name;
  if (names.size >= 256) names.clear();
  names.set(given, (name = new Name(given)));
  return name;
}

/** What is to be sent */
export class Draft {
  readonly fields: Field[] = [];
  private readonly seen: int[] = [];
  isTooLong = false;
  method = "";

  /** Without `sensitive` it only looks at the names. */
  constructor(
    private readonly purpose: Purpose,
    private readonly sensitive: JSObject | null,
    private readonly isStrict: boolean,
  ) {}

  private check(name: Name): void {
    const { purpose } = this;
    if (
      name.isPseudo &&
      !(purpose === Purpose.Response ? name.lower === ":status" : purpose !== Purpose.Trailers && OF_REQUESTS.includes(name.lower))
    ) {
      throw typeErrorWith("ERR_HTTP2_INVALID_PSEUDOHEADER", '"' + name.given + '" is an invalid pseudoheader or is used incorrectly');
    }
    if (!name.isValid) throw typeErrorWith("ERR_INVALID_HTTP_TOKEN", 'Header name must be a valid HTTP token ["' + name.given + '"]');
  }

  private add(name: Name, v: JS, isSensitive: boolean): void {
    const value = byteText(v);
    if (breaksLines(value)) throw typeErrorWith("ERR_HTTP2_INVALID_HEADER_VALUE", 'Invalid value for header "' + name.lower + '"');
    this.isTooLong ||= name.lower.length + value.length > LONGEST_FIELD;
    if (name.lower === ":method") this.method ||= value;
    this.fields.push(new Field(name.lower, value, isSensitive));
  }

  private take(name: Name, value: JS): void {
    const all = value instanceof E.JSArray ? E.listFrom(value) : null;
    if (all?.length === 0) return;
    if (name.single >= 0 && this.isStrict) {
      if ((all?.length ?? 1) > 1 || this.seen.includes(name.single))
        throw typeErrorWith("ERR_HTTP2_HEADER_SINGLE_VALUE", 'Header field "' + name.lower + '" must only have a single value');
      this.seen.push(name.single);
    }
    const sensitive = this.sensitive;
    if (sensitive === null) return;
    const isSensitive = typeof name.key !== "number" && E.toBoolean(option(sensitive, name.key));
    if (all === null) this.add(name, value, isSensitive);
    else for (const item of all) this.add(name, item, isSensitive);
  }

  read(headers: JS): void {
    const names: Name[] = [];
    const values: JS[] = [];
    const note = (given: string, value: JS): void => {
      if (given === "" || value === undefined) return;
      const name = nameOf(given);
      this.check(name);
      if (name.isPseudo) return this.take(name, value);
      names.push(name);
      values.push(value);
    };
    if (headers instanceof E.JSArray) {
      const pairs = E.listFrom(headers);
      for (let i = 0; i + 1 < pairs.length; i += 2) if (pairs[i] != null) note(E.toStr(pairs[i]), pairs[i + 1]);
    } else if (headers instanceof JSObject) {
      for (const key of E.enumerableKeys(headers)) note(E.toStr(E.keyToValue(key)), headers.getProp(key));
    }
    names.forEach((name, i) => this.take(name, values[i]));
  }

  /** How long it can get at most */
  get bound(): int {
    return this.fields.reduce<int>((sum, f) => sum + f.size - 20, 12);
  }
}

export function settingsValue(s: Settings, custom: Custom[]): JS {
  const o = E.newObject();
  o.append("headerTableSize", s.tableSize, P.All);
  o.append("enablePush", s.allowsPush > 0, P.All);
  o.append("maxConcurrentStreams", s.mostStreams, P.All);
  o.append("initialWindowSize", s.window, P.All);
  o.append("maxFrameSize", s.longestFrame, P.All);
  o.append("maxHeaderListSize", s.longestSection, P.All);
  o.append("maxHeaderSize", s.longestSection, P.All);
  o.append("enableConnectProtocol", s.allowsProtocol > 0, P.All);
  if (custom.length === 0) return o;
  const more = E.newObject();
  for (const { id, value } of custom) more.append(id, value, P.All);
  o.append("customSettings", more, P.All);
  return o;
}

function settingFrom(name: string, v: JS, least: number, most: number): u32 {
  if (typeof v === "number" && v >= least && v <= most) return v >>> 0;
  throw errorWithCode(realm.rangeErrorProto, "ERR_HTTP2_INVALID_SETTING_VALUE", 'Invalid value for setting "' + name + '"');
}

export function settingsFrom(options: JSObject, before: Settings): Settings {
  const s = before.copy();
  s.said = 0;
  const set = (id: u8, value: u32): void => {
    s.set(id, value);
    s.said |= 1 << id;
  };
  const amount = (name: Atom, id: u8, least: number, most: number): void => {
    const v = option(options, name);
    if (v !== undefined) set(id, settingFrom(name, v, least, most));
  };
  const choice = (name: Atom, id: u8): void => {
    const v = option(options, name);
    if (typeof v === "boolean") set(id, v ? 1 : 0);
  };
  amount("headerTableSize", 1, 0, 4294967295);
  choice("enablePush", 2);
  amount("initialWindowSize", 4, 0, 2147483647);
  amount("maxFrameSize", 5, 16384, 16777215);
  amount("maxConcurrentStreams", 3, 0, 4294967295);
  amount("maxHeaderListSize", 6, 0, 4294967295);
  amount("maxHeaderSize", 6, 0, 4294967295);
  choice("enableConnectProtocol", 8);
  return s;
}

export function customFrom(options: JSObject): Custom[] {
  const given = option(options, "customSettings");
  const all: Custom[] = [];
  if (!(given instanceof JSObject)) return all;
  for (const key of E.enumerableKeys(given)) {
    if (typeof key !== "number" || key > 65535) continue;
    if (all.length === MOST_CUSTOM)
      throw errorWithCode(realm.errorProto, "ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS", "Number of custom settings exceeds MAX_ADDITIONAL_SETTINGS");
    all.push(new Custom(key, settingFrom(String(key), given.getProp(key), 0, 4294967295)));
  }
  return all;
}

export function noteCustom(all: Custom[], id: u16, value: u32): void {
  const known = all.find(c => c.id === id);
  if (known !== undefined) known.value = value;
  else if (all.length < MOST_CUSTOM) all.push(new Custom(id, value));
}

export function addWanted(wanted: u16[], options: JSObject): void {
  const given = option(options, "remoteCustomSettings");
  for (const v of given instanceof E.JSArray ? E.listFrom(given) : []) {
    if (typeof v === "number" && v >= 0 && v <= 65535 && !wanted.includes(v & 65535) && wanted.length < MOST_CUSTOM) wanted.push(v & 65535);
  }
}
