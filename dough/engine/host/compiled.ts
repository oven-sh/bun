"use dough";
// The modules that `bun compile` has put into an executable. tools/from-rust/configs/bun/compiling.rs writes the table.
import { brief, excused, getenv, latin1, load32, readCarried } from "dough";
import { textOfUtf8 } from "../../bun/rust/texts.ts";
import { readRegular } from "../../bun/sys/disk.ts";
import { Decoder } from "../../bun/zstd/decoder.ts";
import type { JsxOptions } from "../../compiler/text.ts";
import { countOn, imaging, Keeper, runningSite } from "../index.ts";
import type { Source } from "../index.ts";

const MARK = "Dough\0\0\x01";
/** The mark, the sizes of the index and of all, two numbers for `own-addition.ts`, options, and a note with the name of the build */
const HEAD = 64, NOTE = 32;
/** Of what an executable carries */
const START = 8;

let given: Lasting<Uint8Array> | null = null;
/** In the place of the executable */
const file = { fd: -1 as i32, offset: 0 as usize };
let index: Lasting<Uint8Array> = new Uint8Array(0);

function bytesAt(from: usize, count: usize): Lasting<Uint8Array> {
  if (given !== null) return given.subarray(from, from + count);
  if (file.fd >= 0) {
    const read = readRegular("/proc/self/fd/" + file.fd, file.offset + START + from, count, true);
    return typeof read === "number" ? new Uint8Array(0) : read;
  }
  const bytes = new Uint8Array(count);
  return excused(() => readCarried(START + from, bytes)) >= count ? bytes : new Uint8Array(0);
}

function giveUp(): never {
  brief(() => console.error("error: the compiled program in this executable is damaged"));
  process.exit(1);
}

class Reader {
  constructor(
    private readonly bytes: Lasting<Uint8Array>,
    public at: usize,
  ) {}

  number(): u32 {
    const at = this.at;
    if (at + 4 > this.bytes.length) giveUp();
    this.at = at + 4;
    return load32(this.bytes, at);
  }

  text(): string {
    const size = this.number();
    return textOfUtf8(this.bytes.subarray(this.at, (this.at += size)));
  }
}

const withoutMark = (text: string): string => (text.startsWith("\ufeff") ? text.slice(1) : text);

export class Unit extends Keeper {
  /** In stack traces */
  readonly shown: string;
  /** `__filename` */
  readonly origin: string;
  readonly loader: string;
  readonly packageType: string;
  readonly isModule: boolean;
  /** To `require`, always or until it has been imported */
  readonly givesDefault: boolean;
  readonly givesDefaultAtFirst: boolean;
  /** `loader` has made it of a file. */
  readonly isData: boolean;
  /** Nothing of it runs. */
  readonly isLeftOut: boolean;
  /** Its text says what to throw at who loads it. */
  readonly isRefused: boolean;
  /** The program itself walks from `module` to `module`. */
  readonly showsObject: boolean;
  /** It says "use dough", and the file that it has been made of means the same. */
  readonly isAsWritten: boolean;
  readonly syntax: u16;
  private readonly jsx: string[];
  private readonly from: usize;
  private readonly size: usize;
  private readonly sizeOfCuts: usize;
  private cuts: Lasting<Uint8Array> | null = null;
  private readonly isAscii: boolean;
  /** By tools/finish.ts: the number of blocks, where each ends in the text and among them, and the blocks. The first is as it is. */
  private readonly isPacked: boolean;
  private ends: Reader | null = null;
  private readonly blocks = new Map<usize, string>();
  /** By a letter for who asks and the name */
  readonly answers = new Map<string, string>();

  constructor(r: Reader) {
    super();
    this.from = HEAD + index.length + r.number();
    this.size = r.number();
    this.sizeOfCuts = r.number();
    this.shown = r.text();
    this.origin = r.text();
    this.loader = r.text();
    this.packageType = r.text();
    const is = r.number();
    this.isModule = (is & 1) !== 0;
    this.givesDefault = (is & 2) !== 0;
    this.isLeftOut = (is & 4) !== 0;
    this.isAscii = (is & 8) !== 0;
    this.givesDefaultAtFirst = (is & 16) !== 0;
    this.isData = (is & 32) !== 0;
    this.isRefused = (is & 64) !== 0;
    this.showsObject = (is & 128) !== 0;
    this.isAsWritten = (is & 256) !== 0;
    this.isPacked = (is & 512) !== 0;
    this.syntax = r.number() & 0xffff;
    this.jsx = r.text().split("\n");
    for (let left = r.number(); left > 0; left--) this.answers.set(r.text(), r.text());
  }

  private spell(bytes: Uint8Array): string {
    return this.isAscii ? latin1(bytes) : textOfUtf8(bytes);
  }

  /** The number of blocks comes first. */
  private noted(at: usize): u32 {
    const ends = (this.ends ??= new Reader(bytesAt(this.from, 4 + 8 * new Reader(bytesAt(this.from, 4), 0).number()), 0));
    ends.at = 4 * at;
    return ends.number();
  }

  private unpack(i: usize): string {
    const begins = i === 0 ? 0 : this.noted(2 * i), bytes = bytesAt(this.from + 4 + 8 * this.noted(0) + begins, Math.max(this.noted(2 * i + 2) - begins, 0));
    if (i === 0) return this.spell(bytes);
    const decoder = new Decoder(), all = decoder.all(bytes, 1 << 20) ?? giveUp();
    decoder.reset();
    return this.spell(all);
  }

  get text(): string {
    if (!this.isPacked) return this.spell(bytesAt(this.from, this.size));
    const all: string[] = [];
    for (let i = 0; i < this.noted(0); i++) all.push(this.unpack(i));
    return all.join("");
  }

  private block(i: usize): string {
    if (!this.blocks.has(i)) this.blocks.set(i, this.isPacked ? this.unpack(i) : withoutMark(this.text));
    return this.blocks.get(i)!;
  }

  between(from: int, to: int): string {
    try {
      return this.find(from, to);
    } catch {
      giveUp();
    }
  }

  private find(from: int, to: int): string {
    if (!this.isPacked) return this.isAscii ? latin1(bytesAt(this.from + from, to - from)) : this.block(0).slice(from, to);
    const count = this.noted(0);
    if (from === 0 && to === this.noted(2 * count - 1)) return this.text;
    let i = 0, text = "";
    for (let high = count; i < high; ) {
      const middle = (i + high) >>> 1;
      if (this.noted(2 * middle + 1) <= from) i = middle + 1;
      else high = middle;
    }
    for (let done = from; done < to && i < count; done = this.noted(2 * i++ + 1)) {
      const begins = i === 0 ? 0 : this.noted(2 * i - 1);
      text += this.block(i).slice(done - begins, to - begins);
    }
    return text;
  }

  /** Of the function that is there: without its types, for one thing */
  shownBetween(start: u32, end: u32, source: Source): string {
    if (this.sizeOfCuts === 0) return source.slice(start, end);
    const cuts = (this.cuts ??= bytesAt(this.from + this.size, this.sizeOfCuts)), r = new Reader(cuts, 0), count = r.number(), texts = 4 + 12 * count;
    const number = (cut: usize, which: usize): u32 => ((r.at = 12 * cut + 4 * which), r.number());
    let at = 0, done = start, text = "";
    for (let high = count; at < high; ) {
      const middle = (at + high) >>> 1;
      if (number(middle, 2) <= start) at = middle + 1;
      else high = middle;
    }
    for (; at < count && (number(at, 1) < end || number(at, 2) === end); at++) {
      text += source.slice(done, number(at, 1)) + textOfUtf8(cuts.subarray(texts + (at === 0 ? 0 : number(at, 0)), texts + number(at, 3)));
      done = Math.min(number(at, 2), end);
    }
    return text + source.slice(done, end);
  }

  configure(jsx: JsxOptions): void {
    const [mode, factory, fragment, importSource] = this.jsx;
    jsx.isClassic = mode === "react";
    jsx.isDevelopment = mode === "react-jsxdev";
    jsx.factory = factory;
    jsx.fragment = fragment;
    jsx.importSource = importSource;
  }
}

/** By path: where its record is */
export const records = new Map<string, usize>();
const units = new Map<string, Unit>();
export const compiled = {
  main: "",
  admitsInspector: false,
  loadsOtherCode: true,
  showsText: true,
  runsInPlace: false,
  namesPlugin: false,
  runsTests: false,
  hasLoadedOtherCode: false,
  /** If the program is in a file that is no executable: its path, and what has been typed for it */
  executable: "",
  typed: "",
};

export const pathsOfUnits = (): string[] => [...records.keys()];

/** Those that a statement imports, wherever it stands. They are looked for where the program is started. */
export function databasesAtStart(): string[] {
  const all = pathsOfUnits(), isStated = (unit: Unit, name: string): boolean => unit.text.includes('from "' + name + '"') || unit.text.includes("from '" + name + "'");
  const isImported = (path: string): boolean => all.some(each => [...unitAt(each)!.answers].some(([name, to]) => to === path && isStated(unitAt(each)!, name.slice(1))));
  return all.filter(path => path.startsWith("database:") && isImported(path));
}

export function unitAt(path: string): Unit | null {
  if (records.size === 0) return null;
  const known = units.get(path), at = records.get(path);
  if (known !== undefined || at === undefined) return known ?? null;
  const made = new Unit(new Reader(index, at));
  units.set(path, made);
  return made;
}

/** As if it had not been compiled */
export function withoutUnit(path: string, todo: () => void): void {
  const at = records.get(path)!;
  records.delete(path), units.delete(path);
  try {
    todo();
  } finally {
    records.set(path, at);
  }
}

const linked = new Set<string>();

/** What the build has found under that name */
let byOrigin: Map<string, string> | null = null;

/** `createRequire(__filename)` asks from where it has been. */
function unitThatAsks(from: string): Unit | null {
  if (!isOutside(from) || from.endsWith("/.") || isOutsideRunning()) return unitAt(from);
  byOrigin ??= new Map<string, string>(pathsOfUnits().map<[string, string]>(path => [unitAt(path)!.origin, path]));
  return unitAt(byOrigin.get(from) ?? from);
}

export function answerTo(name: string, from: string, isRequire: boolean): string {
  const path = unitThatAsks(from)?.answers.get((isRequire ? "r" : "i") + name) ?? "";
  if (path !== "") linked.add(path);
  return path;
}

export const isLinked = (path: string): boolean => linked.has(path);

/** In the call that is running */
function isWrittenOut(name: string): boolean {
  const site = runningSite(), text = site === null ? "" : site.fn.code.source.slice(site.position, site.position + name.length + 80);
  const given = text.slice(text.indexOf("(") + 1).trimStart(), quote = given.charAt(0);
  return "\"'`".includes(quote) && given.startsWith(name + quote, 1) && [")", ","].includes(given.slice(name.length + 2).trimStart().charAt(0));
}

const bound = new Set<string>();

/** No hook is asked about a name that is written out. */
export function isBeyondHooks(name: string, from: string, isRequire: boolean, isStatement: boolean): boolean {
  const path = compiled.runsInPlace ? "" : answerTo(name, from, isRequire), is = path !== "" && (isStatement || isWrittenOut(name));
  if (is) bound.add(path);
  else bound.delete(path);
  return is;
}

/** Nor about what such a name has led to */
export const isBound = (path: string): boolean => bound.has(path) || (path.includes("?") && isHidden(path));

const isVerbose = (): boolean => ["1", "true"].includes(getenv("BUN_AOT_VERBOSE") ?? "");

/** Of those that are only found now */
export function tellOfLoading(path: string): void {
  if (linked.has(path)) return;
  if (imaging.isOn) countOn("", () => !isVerbose());
  else if (isVerbose()) console.error("[aot] module: " + path);
}

/** `require.cache` knows nothing of it. */
export const isHidden = (path: string): boolean => !compiled.runsInPlace && records.has(path);

/** Of `--external` */
let packagesOutside: string[] = [];
const admitted = new Set<string>();

export const isLeftOutside = (name: string, from: string, isRequire: boolean): boolean => unitAt(from)?.answers.has((isRequire ? "r" : "i") + name) === true;

/** The build has not named it. */
export function noteFound(name: string, from: string, isRequire: boolean, path: string): void {
  if (records.size === 0 || compiled.loadsOtherCode || records.has(path)) return;
  const isInPackage = packagesOutside.some(it => path.includes("/node_modules/" + (it === "*" ? "" : it + "/")));
  if (isLeftOutside(name, from, isRequire) || isInPackage || admitted.has(from) || isOutsideRunning()) admitted.add(path);
}

export function admits(path: string): boolean {
  const isOriginalOfMock = compiled.runsTests && path.endsWith("?actual") && records.has(path.slice(0, -7));
  const does = compiled.loadsOtherCode || admitted.has(path) || isOriginalOfMock;
  compiled.hasLoadedOtherCode ||= does;
  return does;
}

/** What an executable has loaded from the disk gets nothing of the program. */
export function isOutsideRunning(): boolean {
  if (!compiled.hasLoadedOtherCode) return false;
  const source = runningSite()?.fn.code.source;
  return source !== undefined && isOutside(source.path);
}

export const isOutside = (path: string): boolean => records.size > 0 && !compiled.runsInPlace && path.startsWith("/") && !path.startsWith("/$bunfs/");

/** There is no second instance of it. */
export const isSingle = (unit: Unit): boolean => !unit.isData && !(compiled.runsInPlace && (compiled.runsTests || compiled.loadsOtherCode));

/** Of a place in a stack trace: what lies on the disk under that name is not what runs. */
export const isOnlyCompiled = (url: string): boolean =>
  records.size > 0 && !compiled.runsInPlace && (records.has(url) || !["/", "data:", "blob:", "file:"].some(start => url.startsWith(start)));

const DATA = ["json", "jsonc", "json5", "toml", "yaml", "xml", "text", "file", "sqlite"];

/** Under which path the file is there as that type */
export function formOf(path: string, type: string, mayWait: boolean): string {
  if (records.size === 0) return path;
  const bare = type === "" ? unitAt(path) : null, asModule = bare === null || bare.isModule || !mayWait ? "" : path + "?" + bare.loader;
  if (bare !== null) return unitAt(asModule)?.isModule === true && !unitAt(asModule)!.isRefused ? asModule : path;
  const e = path.slice(path.lastIndexOf(".") + 1), form = path + "?" + (type || (e === "txt" ? "text" : e === "yml" ? "yaml" : e));
  return records.has(form) ? form : path;
}

/** Before anything runs that has been loaded with it */
export const hasValuesAtOnce = (unit: Unit): boolean => unit.isData && unit.loader !== "text" && !unit.loader.startsWith("sqlite") && unit.loader !== "napi";

/** The text of compiled code is not there to be read as data. */
export const isOtherwise = (unit: Unit, type: string): boolean => DATA.includes(type) && !(unit.isData && unit.loader === type);

export function useProgramFile(fd: i32, offset: usize): void {
  file.fd = fd;
  file.offset = offset;
  useTable(null);
}

/** For a worker that has nothing to do with the program */
export function forgetTable(): void {
  records.clear(), units.clear();
  compiled.main = "";
  compiled.loadsOtherCode = true;
}

/** Without bytes, it is the one that this executable carries, if it does. */
export function useTable(bytes: Lasting<Uint8Array> | null): void {
  if (records.size > 0 || (bytes === null && file.fd < 0 && excused(() => readCarried(0, new Uint8Array(0))) < START + HEAD)) return;
  given = bytes;
  const head = bytesAt(0, NOTE);
  if (head.length < NOTE || latin1(head.subarray(0, MARK.length)) !== MARK) return;
  compiled.admitsInspector = (head[24] & 1) !== 0;
  compiled.runsTests = (head[24] & 2) !== 0;
  compiled.loadsOtherCode = (head[24] & 4) !== 0;
  compiled.showsText = (head[24] & 8) === 0;
  compiled.runsInPlace = (head[24] & 16) !== 0;
  compiled.namesPlugin = (head[24] & 32) !== 0;
  index = bytesAt(HEAD, new Reader(head, MARK.length).number());
  if (index.length === 0) return;
  const r = new Reader(index, 0);
  compiled.main = r.text();
  packagesOutside = r.text().split("\n").filter(it => it !== "");
  for (let left = r.number(); left > 0; left--) {
    const path = r.text(), size = r.number();
    records.set(path, r.at);
    r.at += size;
  }
}
