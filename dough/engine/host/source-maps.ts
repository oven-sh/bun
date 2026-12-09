"use dough";
// From runtime/api/JSSourceMap.rs and sourcemap_jsc/internal_jsc.rs
import { latin1, validUtf8, withUtf8 } from "dough";
import { Vec8 } from "../../bun/rust/bytes.ts";
import { Err } from "../../bun/rust/core.ts";
import { fromVlq } from "../../bun/sourcemap/builder.ts";
import { errorMessage } from "../../bun/sourcemap/errors.ts";
import { InternalSourceMap } from "../../bun/sourcemap/internal.ts";
import type { Mappings } from "../../bun/sourcemap/list.ts";
import { Mapping, parse, ParseOptions } from "../../bun/sourcemap/mapping.ts";
import { hasColors, pretty } from "../../bun/text/colors.ts";
import { bytesOfBase64 } from "../builtins/base64.ts";
import { parseJSON } from "../builtins/json-quick.ts";
import * as E from "../index.ts";
import { Args, JSObject, Loose, P } from "../index.ts";
import type { JS } from "../index.ts";
import { carried } from "./carried.ts";
import { copyOf, given, Native, newUint8Array, refuse } from "./net/shared.ts";
import { readText } from "./resolve.ts";
import { bytesOf, dirname, expose, invalidArgument, join, newError, optionOf } from "./system.ts";
import { askTranslated } from "./translated.ts";

function objectOf(names: Atom[], values: JS[]): JSObject {
  const o = E.newObject();
  for (let i = 0; i < names.length; i++) o.append(names[i], values[i], P.All);
  return o;
}

class SourceMap extends Loose {
  constructor(
    shape: E.Shape,
    readonly mappings: Mappings,
    readonly sources: string[],
    readonly names: string[],
    readonly payload: JS,
    readonly lineLengths: JS,
  ) {
    super(shape);
  }

  find(args: Args): Mapping | null {
    const line = E.toInt32(args.at(0));
    const column = E.toInt32(args.at(1));
    return line < 0 || column < 0 ? null : this.mappings.find(line, column);
  }

  nameOf(mapping: Mapping): JS {
    return mapping.nameIndex < 0 ? undefined : this.names.at(mapping.nameIndex);
  }
}

function textsIn(payload: JSObject, name: Atom): string[] {
  const list = given(payload, name);
  if (list !== undefined && !E.isArray(list)) refuse(name + " must be an array");
  return list === undefined ? [] : E.listFrom(list).map(E.toStr);
}

function newSourceMap(args: Args, shape: E.Shape): JSObject {
  const payload = args.at(0);
  if (!(payload instanceof JSObject) || E.isArray(payload)) invalidArgument("payload", "of type object", payload);
  const options = args.at(1);
  const lengths = optionOf(options, "lineLengths");
  const text = optionOf(payload, "mappings");
  if (text == null || text === false) refuse("payload 'mappings' must be a string");
  const mappings = E.toStr(text);
  const sources = textsIn(payload, "sources");
  const names = textsIn(payload, "names");
  const parsed = withUtf8(mappings, bytes => parse(bytes, null, sources.length, new ParseOptions(true, true)));
  if (parsed instanceof Err) E.throwSyntax(errorMessage(parsed.error.err) + " at " + parsed.error.loc);
  return new SourceMap(shape, parsed, sources, names, payload, E.isArray(lengths) ? lengths : undefined);
}

// ── of files that are bundled already ──

class Bundled extends E.Original {
  constructor(
    private readonly mappings: Mappings,
    private readonly paths: string[],
    private readonly texts: JS[],
  ) {
    super();
  }

  placeFor(line: int, column: int): E.Location | null {
    const found = this.mappings.find((line - 1) | 0, (column - 1) | 0);
    const path = found === null ? undefined : this.paths.at(found.sourceIndex);
    return path === undefined ? null : new E.Location(path, found!.original.lines + 1, found!.original.columns + 1);
  }

  textOf(path: string): string | null {
    const at = this.paths.indexOf(path);
    if (at < 0) return null;
    const text = this.texts[at];
    return typeof text === "string" && text !== "" ? text : readText(path);
  }
}

/** Bun's own code keeps the map. */
export class Remapped extends E.Original {
  private readonly texts = new Map<string, string>();
  private readonly places = new Map<int, E.Location | null>();

  constructor(
    private readonly path: string,
    given: string | null = null,
  ) {
    super();
    if (given !== null) this.texts.set(path, given);
  }

  placeFor(line: int, column: int): E.Location | null {
    if (line > 0xfffff || column > 0xfffffff) return this.lookUp(line, column);
    const key = line * 0x10000000 + column;
    let place = this.places.get(key);
    if (place !== undefined) return place;
    if (this.places.size > 4096) this.places.clear();
    this.places.set(key, (place = this.lookUp(line, column)));
    return place;
  }

  private lookUp(line: int, column: int): E.Location | null {
    const found = askTranslated("remap", [this.path, line - 1, column - 1]);
    if (!(found instanceof E.JSArray)) return null;
    const url = E.getIndex(found, 2);
    const text = E.getIndex(found, 3);
    const path = typeof url === "string" ? url || "unknown" : this.path;
    if (typeof text === "string") this.texts.set(path, text);
    return new E.Location(path, E.toInt32(E.getIndex(found, 0)) + 1, E.toInt32(E.getIndex(found, 1)) + 1);
  }

  textOf(path: string): string | null {
    return this.texts.get(path) ?? readText(path);
  }
}

const FAILURES = [
  "MissingGeneratedColumnValue InvalidGeneratedColumnValue InvalidSourceIndexDelta InvalidSourceIndexValue MissingOriginalLine",
  "InvalidOriginalLineValue MissingOriginalColumnValue InvalidOriginalColumnValue InvalidNameIndexDelta",
].join(" ");

/** Or the name of what is wrong with it */
function parseMap(json: string, path: string): Bundled | string {
  const map = E.attempt<JS>(
    () => parseJSON(json),
    () => undefined,
  );
  if (map === undefined) return "InvalidJSON";
  const get = (name: Atom): JS => optionOf(map, name);
  const mappings = get("mappings");
  if ((get("version") ?? 3) !== 3 || mappings === undefined) return "UnsupportedVersion";
  if (typeof mappings !== "string" || !E.isArray(get("sources")) || !E.isArray(get("sourcesContent"))) return "InvalidSourceMap";
  const sources = E.listFrom(get("sources"));
  const texts = E.listFrom(get("sourcesContent"));
  if (sources.length !== texts.length || sources.some(s => typeof s !== "string")) return "InvalidSourceMap";
  const parsed = withUtf8(mappings, bytes => parse(bytes, null, 0x7fffffff, new ParseOptions(false, true)));
  if (parsed instanceof Err) return FAILURES.split(" ").at(parsed.error.err) ?? "InvalidSourceMap";
  const portable = (s: string): string => (s.startsWith("/") ? s : s.replaceAll("\\", "/"));
  const paths = sources.map(s => (path.startsWith("/") ? join(dirname(path), portable(s as string)) : (s as string)));
  return new Bundled(parsed, paths, texts);
}

function parseURL(url: string, path: string): Bundled | string {
  "use gate";
  if (url.startsWith("data:application/json,")) return parseMap(url.slice(22), path);
  if (!url.startsWith("data:application/json;base64,")) return "UnsupportedFormat";
  const bytes = bytesOfBase64(url.slice(29));
  return bytes === null ? "InvalidBase64" : parseMap(validUtf8(bytes) ?? "", path);
}

const missing = { path: "", sawInvalid: false };

export function noteOfMissingMaps(): string {
  if (missing.sawInvalid || missing.path === "") return "";
  const note = pretty("<blue>note<r><d>:<r> ", hasColors(2));
  return note + "missing sourcemaps for " + missing.path + "\n" + note + "consider bundling with '--sourcemap' to get unminified traces\n";
}

export function originalOf(source: E.Source): E.Original | null {
  const path = source.path;
  if (carried.has(path)) return new Remapped(path);
  const first = source.slice(0, 2) === "#!" ? source.plain.indexOf("\n") + 1 : 0;
  if (source.slice(first, first + 7) !== "// @bun") return null;
  const text = source.plain;
  const at = text.lastIndexOf("\n//# sourceMappingURL=");
  const end = text.indexOf("\n", at + 1);
  const inline = at < 0 ? null : parseURL(source.slice(at + 22, end < 0 ? text.length : end).trimEnd(), path);
  if (inline instanceof Bundled) return inline;
  const beside = readText(path + ".map");
  const found = beside === null ? inline : parseMap(beside, path);
  if (found instanceof Bundled) return found;
  missing.path = path;
  if (found === null) return null;
  missing.sawInvalid = true;
  process.stderr.write(pretty("<yellow>warn<r><d>:<r> ", hasColors(2)) + "Could not decode sourcemap in '" + path + "': " + found + "\n");
  return null;
}

function internalOf(blob: JS, caller: string): InternalSourceMap {
  const map = InternalSourceMap.create(copyOf(bytesOf(blob, "blob")));
  if (map === null) throw newError("InternalSourceMap." + caller + ": invalid blob");
  return map;
}

function newInternals(): JSObject {
  const internals = E.newObject();
  expose(internals, "fromVLQ", 1, (self, args) => {
    const blob = withUtf8(E.toStr(args.at(0)), bytes => fromVlq(bytes));
    if (blob === null) throw newError("InternalSourceMap.fromVLQ: invalid VLQ input");
    return newUint8Array(blob);
  });
  expose(internals, "toVLQ", 1, (self, args) => {
    const out = new Vec8();
    internalOf(args.at(0), "toVLQ").appendVlqTo(out);
    return latin1(out.view());
  });
  expose(internals, "find", 3, (self, args) => {
    const map = internalOf(args.at(0), "find");
    const line = E.toInt32(args.at(1));
    const column = E.toInt32(args.at(2));
    const m = line < 0 || column < 0 ? null : map.find(line, column);
    if (m === null) return null;
    const values: JS[] = [m.generated.lines, m.generated.columns, m.original.lines, m.original.columns, m.sourceIndex];
    return objectOf(["generatedLine", "generatedColumn", "originalLine", "originalColumn", "sourceIndex"], values);
  });
  return internals;
}

function newClass(): JSObject {
  const c = new Native<SourceMap>("SourceMap", v => (v instanceof SourceMap ? v : null));
  let entry = E.realm.objectShape;
  const names: Atom[] = ["generatedLine", "generatedColumn", "originalLine", "originalColumn", "originalSource", "name"];
  for (const name of names) entry = entry.with(name, P.All);
  const origin = E.realm.objectShape.with("name", P.All).with("line", P.All).with("column", P.All).with("fileName", P.All);
  c.method("findEntry", 2, (self, args) => {
    const m = self.find(args);
    if (m === null) return E.newObject();
    const made = new E.PlainObject(entry, 6);
    made.slots[0] = m.generated.lines;
    made.slots[1] = m.generated.columns;
    made.slots[2] = m.original.lines;
    made.slots[3] = m.original.columns;
    made.slots[4] = self.sources[m.sourceIndex];
    made.slots[5] = self.nameOf(m);
    return made;
  });
  c.method("findOrigin", 2, (self, args) => {
    const m = self.find(args);
    if (m === null) return E.newObject();
    const made = new E.PlainObject(origin, 4);
    made.slots[0] = self.nameOf(m);
    made.slots[1] = m.original.lines;
    made.slots[2] = m.original.columns;
    made.slots[3] = self.sources[m.sourceIndex];
    return made;
  });
  c.getter("lineLengths", self => self.lineLengths);
  c.getter("payload", self => self.payload);
  return c.finish(0, newSourceMap);
}

export function exposeSourceMaps(binding: JSObject): void {
  expose(binding, "newSourceMapClass", 0, newClass);
  expose(binding, "newSourceMapInternals", 0, newInternals);
}
