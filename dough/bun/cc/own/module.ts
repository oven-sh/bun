// A file for `import "./x.c"` and `bun x.c`: a library that can also be run. Behind it is what engine/host/c-files.ts has to know.
import { allowStack, getenv, latin1, roomOnStack } from "dough";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import type { Stats } from "node:fs";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import {
  compilerCompile,
  defines,
  diagnosticFrom,
  Export,
  finalAddress,
  Library,
  linkGlobal,
  linkName,
  newOptions,
  Options,
  optionsDefine,
} from "../all.ts";
import { Link, optionsTakeFlags, Source } from "../all.ts";
import { Arch, G_IMPORT, G_THREAD, Signature, ThrownDiagnostic, ValueType } from "../all.ts";
import { Settings } from "../opt/pipeline.ts";
import { NAME_OF_QUESTION } from "../opt/wide.ts";
import { Buf } from "./buf.ts";
import { optimizerFor } from "./driver.ts";
import { Both, elfOf } from "./elf.ts";
import { Host, OF_ADDONS, textOf, utf8Of, Witness } from "./host.ts";
import { HERE, Places } from "./machine.ts";
import { digestOf, stampOf, sumOf } from "./stamps.ts";
import { support } from "./support.ts";

export const OF_ENGINE = ["napi_", "node_api_", "node_module_register", "uv_", "_ZN2v8", "_ZNK2v8", "_ZN4node"];
const ENTRANCES = ["__bun_c_import", "__bun_c_run", "__bun_c_main", "_start"];
/** What objects of other compilers call */
const ofCompilers = (): string => new Places(HERE).libraries[0] + "/libgcc_s.so.1";
/** So many milliseconds after a change, the next one cannot have the same time. */
const SETTLED = 2000;
/** The loader has little room for thread-local variables of libraries that come late, if they are to lie beside those of the program. */
const MOST_FOR_THREADS = 128;
const STACK = 16 << 20;
/** The name follows from all else. */
const UNNAMED = "0".repeat(32);

const inLine = (path: string): string => path.replaceAll("\n", "\0");

/** A line for each file: `read digest stamp path`, `found stamp path`, `missed path`, or `once` if it cannot be read again. */
export class Notes extends Witness {
  readonly lines = new Set<string>();
  private readonly since: number = Date.now();

  /** `isBrief`: `seen sum path` in place of `read`, for as long as the process lasts */
  constructor(private readonly isBrief = false) {
    super();
  }

  read(path: string, was: Stats, contents: Bytes): void {
    if (this.isBrief && was.isFile()) return void this.lines.add(`seen ${sumOf(contents)} ${inLine(path)}`);
    const stamp = was.ctimeMs + SETTLED < this.since ? stampOf(was) : "-";
    this.lines.add(was.isFile() ? `read ${digestOf(contents)} ${stamp} ${inLine(path)}` : "once");
  }

  found(path: string, was: Stats): void {
    this.lines.add(`found ${stampOf(was)} ${inLine(path)}`);
  }

  missed(path: string): void {
    this.lines.add(`missed ${inLine(path)}`);
  }
}

export class Wish {
  constructor(
    readonly path: string,
    readonly contents: Bytes | null,
    /** All else that it depends on */
    readonly key: string,
    /** What nothing defines is left to the loader. */
    readonly leavesOpen: boolean,
    readonly level: string,
    /** It goes into a bundle. */
    readonly isForElsewhere: boolean,
    /** What `cc` of bun:ffi has been given: see ffi.js */
    readonly request: string,
  ) {}
}

export class Made {
  constructor(
    readonly file: Bytes | null,
    /** The notes, and `wrong line column path`, the line and the message if there is no file */
    readonly about: string,
  ) {}
}

const listIn = (variable: string): string[] => (getenv(variable) ?? "").split(":").filter(it => it !== "");
const letters = (types: ValueType[]): string => types.map(it => String.fromCharCode(97 + it)).join("");
export const isMain = (it: Export): boolean => latin1(it.name.bytes()) === "main";

export function lineOf({ name, signature }: Export, place: int): string {
  return `${place} ${letters([signature.result, ...signature.parameters])}${signature.isVariadic ? "." : ""} ${latin1(name.bytes())}`;
}

function mentionsMain(wish: Wish): boolean {
  const text = new Buf();
  if (wish.contents === null && statSync(wish.path, { throwIfNoEntry: false })?.isFile() === true)
    new Host().readFile(utf8Of(wish.path), text);
  return latin1(wish.contents ?? text.bytes()).includes("main");
}

export function prepare(options: Options, host: Host, words: string[]): void {
  optionsTakeFlags(options, bytesOf(words.join(" ")));
  const root = options.sysroot === null ? "" : textOf(options.sysroot.bytes());
  const headers = [...listIn("C_INCLUDE_PATH"), ...host.libraries.places.headers.map(it => root + it)];
  for (const it of [OF_ADDONS, ...headers]) options.systemIncludeDirs.push(Buf.of(utf8Of(it)));
  for (const it of listIn("LIBRARY_PATH")) options.libraryDirs.push(Buf.of(utf8Of(it)));
  for (const it of headers)
    for (const name of it.includes("/include") ? ["/lib", "/lib64"] : [])
      options.systemLibraryDirs.push(Buf.of(utf8Of(it.replace("/include", name))));
  host.libraries.isForHere = true;
}

const partsOf = (request: string, kind: string): string[] =>
  request
    .split("\x1f")
    .filter(it => it.startsWith(kind))
    .map(it => it.slice(1));

/** It returns the files that follow the first. */
export function heed(request: string, options: Options): Source[] {
  const those = (kind: string): Bytes[] => partsOf(request, kind).map(utf8Of);
  const files = [...those("S"), ...those("F").flatMap(it => optionsTakeFlags(options, it).map(file => file.bytes()))];
  for (const it of those("I")) options.includeDirs.push(Buf.of(it));
  const values = those("V");
  those("D").forEach((name, i) => optionsDefine(options, name, values.at(i)!));
  for (const it of those("L")) options.libraries.push(new Library(Buf.of(it), true));
  for (const it of those("N")) options.askedFor.push(Buf.of(it));
  return files.map(it => new Source(it, null));
}

/** What has been asked for by name, with no signature */
export function askedOf(all: Link, path: string, request: string): Export[] {
  return partsOf(request, "N").map(name => {
    const g = linkGlobal(all, utf8Of(name), false);
    if (defines(all, g)) return new Export(Buf.of(utf8Of(":" + name)), finalAddress(all, g), new Signature(ValueType.Void, [], false));
    throw new ThrownDiagnostic(diagnosticFrom(latin1(utf8Of(`"${name}" is missing from ${path}. Was it included in the source code?`))));
  });
}

function link(wish: Wish, notes: Notes, host: Host, expands: boolean, isProgram: boolean, isLarge = wish.request !== ""): Bytes {
  const [options, settings] = [newOptions(HERE), new Settings()];
  options.expandsWhatIsSkipped = expands;
  const more = heed(wish.request, options);
  const words = [wish.level, "-fno-strict-aliasing"];
  prepare(options, host, words);
  const entrances = ENTRANCES.slice(0, isProgram ? 4 : 1);
  for (const it of entrances) options.askedFor.push(Buf.ofText(it));
  options.offers = true;
  options.asksForThreadLocals = isLarge;
  host.witness = notes;
  host.leavesOpen = wish.leavesOpen;
  host.open = OF_ENGINE.slice();
  host.libraries.addUsual();
  if (wish.leavesOpen) host.libraries.open(ofCompilers());
  const sources = [
    new Source(utf8Of(wish.path), wish.contents),
    ...more,
    new Source(bytesOf("<support>.c"), bytesOf("#define __FOR_BUN\n" + (isProgram ? "" : "#define __IN_LIBRARY\n") + support(HERE))),
  ];
  const compiler = compilerCompile(host, options, optimizerFor(words, options, null, settings), sources, false);
  const { constructors } = compiler.interface_;
  const all = compiler.tu.g.link;
  const exports = wish.request === "" ? compiler.interface_.exports.slice() : askedOf(all, wish.path, wish.request);
  const main = exports.find(isMain);
  if (main !== undefined && !isProgram) return link(wish, notes, new Host(), expands, true);
  let ofThreads = 0;
  for (let g = 1; g < all.syms.length; g++) if ((all.syms[g].fl & G_THREAD) !== 0) ofThreads += all.syms[g].size + all.syms[g].align;
  if (ofThreads > MOST_FOR_THREADS && !isLarge) return link(wish, notes, new Host(), expands, isProgram, true);
  const addressOf = (name: string): u64 => finalAddress(all, linkGlobal(all, bytesOf(name), true));
  if (settings.isAsked) constructors.unshift(addressOf(NAME_OF_QUESTION));
  const addresses = [...entrances.map(addressOf), ...exports.map(it => it.address)];
  const entry = isProgram ? addresses[3] : 0n;
  for (const it of host.libraries.missing) notes.missed(it);
  for (const it of host.libraries.all) notes.found(it.path, statSync(it.path, { throwIfNoEntry: true })!);
  const names = all.syms.map((it, g) => ((it.fl & G_IMPORT) === 0 ? "" : latin1(linkName(all, g))));
  const mayReachOut = host.libraries.hasMore || names.some(it => it.startsWith("dl") || it.startsWith("_Z"));
  const beside = [...(wish.isForElsewhere ? host.libraries.leaveOwn() : []), ...(wish.leavesOpen ? host.libraries.lacking.slice() : [])];
  const both = new Both("/$bun/c/" + UNNAMED, main?.signature.result === ValueType.Void, addresses);
  const file = Buf.of(elfOf(all, options, compiler.interface_, host.libraries, entry, all.target === Arch.X64 ? 4096 : 65536, both));
  const lines = exports.map((it, i) => lineOf(it, both.places[entrances.length + i]));
  const head = `${UNNAMED} ${host.hasLeftOpen ? 1 : mayReachOut ? 2 : 0} ${both.places[0]} ${isProgram ? both.places[1] : 0}`;
  const start = file.length;
  file.addText([head, beside.join(":"), ...lines].join("\n"));
  file.add32(file.length - start);
  file.addText("bun c 0");
  const name = bytesOf(digestOf(utf8Of(wish.key + digestOf(file.bytes()))));
  for (const at of [start, both.endOfName - name.length]) file.room.set(name, at);
  return file.bytes();
}

export function compileForBun(wish: Wish, isRun: boolean): Made {
  const made = attempt(wish, isRun);
  // What reads the text in one go knows better what is wrong with it.
  if (made.file !== null || wish.level === "-O0") return made;
  const plain = attempt(new Wish(wish.path, wish.contents, "", wish.leavesOpen, "-O0", false, wish.request), isRun);
  return plain.file === null ? plain : made;
}

/** `cc --for-bun path key level [open][elsewhere] out request [contents]` */
export function writeForBun([path, key, level, how, out, request, ...contents]: string[]): int {
  const text: Bytes | null = contents.length > 0 ? readFileSync(contents[0]) : null;
  const made = compileForBun(new Wish(path, text, key, how.includes("open"), level, how.includes("elsewhere"), request), false);
  if (made.file !== null) writeFileSync(out, made.file);
  writeFileSync(out + ".about", made.about);
  return 0;
}

export function complaintOf(e: ThrownDiagnostic): string[] {
  const { message, path, line, column, lineText } = e.error;
  return [`wrong ${line} ${column} ${textOf(path.bytes())}`, textOf(lineText.bytes()), textOf(bytesOf(message))];
}

export function withStack<T>(action: () => T): T {
  const room = roomOnStack();
  allowStack(4 * STACK);
  const depth = 4 * STACK - roomOnStack();
  allowStack(depth + STACK);
  try {
    return action();
  } finally {
    allowStack(depth + room);
  }
}

function attempt(wish: Wish, isRun: boolean, expands = false): Made {
  const [notes, host] = [new Notes(), new Host()];
  try {
    const file = withStack(() => link(wish, notes, host, expands, isRun || (wish.request === "" && mentionsMain(wish))));
    return new Made(file, [...notes.lines].join("\n"));
  } catch (e) {
    if (!(e instanceof ThrownDiagnostic)) throw e;
    if (!expands && host.mayBeOfSkipping(e)) return attempt(wish, isRun, true);
    return new Made(null, [...notes.lines, ...complaintOf(e)].join("\n"));
  }
}
