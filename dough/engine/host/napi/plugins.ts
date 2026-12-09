"use dough";
// Native plugins of the bundler, from bundler_plugin.h, JSBundlerPlugin.cpp and ParseTask.rs
import { u64 } from "dough";
import { callForeignWith, foreignView } from "dough/foreign";
import * as E from "../../index.ts";
import { JSObject, Loose } from "../../index.ts";
import type { JS } from "../../index.ts";
import { privateName } from "../diagnostics.ts";
import { bytesOf, expose } from "../system.ts";
import { local, nodeError, textOf, whileDoing } from "./env.ts";
import { symbolIn } from "./library.ts";
import { allocate, at, C, libc, peek, peek32, peek8, poke, poke8, size, stubAt } from "./memory.ts";
import { Name } from "./shared.ts";
import { External } from "./values.ts";

/** `OnBeforeParseArguments` */
const enum Given {
  Path = 16,
  Namespace = 32,
  Loader = 48,
  External = 56,
  Size = 64,
}

/** `OnBeforeParseResult` */
const enum Result {
  Source = 8,
  Length = 16,
  Loader = 24,
  Fetch = 32,
  Context = 40,
  Free = 48,
  Log = 56,
  Size = 64,
}

/** `BunLogOptions` */
const enum Entry {
  Message = 8,
  Path = 24,
  Line = 40,
  Level = 56,
  Places = 60,
}

class Plugin extends Loose {
  constructor(
    readonly run: u64,
    readonly name: string,
    readonly external: External | null,
  ) {
    super(E.rootShape(null));
  }
}

class Round {
  original: u64 = 0n;
  length: u64 = 0n;
  hasErrors = false;
  isUnreadable = false;
  private readonly owned: u64[] = [];

  constructor(readonly ask: JS) {}

  /** The address goes to `to`, and the length behind it. */
  lend(bytes: Uint8Array, to: u64): void {
    const made = allocate(local.common, u64(bytes.length + 1));
    foreignView(made, bytes.length).set(bytes);
    this.owned.push(made);
    poke(to, 0, made);
    poke(to, 8, u64(bytes.length));
  }

  end(): void {
    for (const each of this.owned) libc(local.common, C.Free, each);
  }
}

let round: Round | null = null;

function bytesAt(address: u64, length: u64): JS {
  return E.newBytes(E.blockOf(address === 0n ? new Uint8Array(0) : foreignView(address, size(length)).slice()));
}

function fetchSource(result: u64): u64 {
  if (round === null || round.hasErrors || round.isUnreadable) return 1n;
  if (peek(result, Result.Source) !== 0n) return 0n;
  const [it, read] = [round, E.call0(round.ask, undefined)];
  it.isUnreadable = !(read instanceof E.TypedArray);
  if (it.isUnreadable) return 1n;
  it.lend(bytesOf(read, "source"), at(result, Result.Source));
  it.original = peek(result, Result.Source);
  it.length = peek(result, Result.Length);
  poke(result, Result.Context, 0n);
  poke(result, Result.Free, 0n);
  return 0n;
}

function log(given: u64, entry: u64): u64 {
  if (round === null || given === 0n || entry === 0n) return 0n;
  const texts = [Entry.Message, Entry.Path, Entry.Line].map<JS>(each => bytesAt(peek(entry, each), peek(entry, each + 8)));
  const places = [0, 8, 12].map<JS>(each => peek32(entry, Entry.Places + each) | 0);
  round.hasErrors = E.callWith(round.ask, undefined, [...texts, peek8(entry, Entry.Level), ...places]) === true;
  return 0n;
}

export function answerPlugin(who: u32, given: u64, other: u64): u64 {
  return E.attempt<u64>(
    () => (who === Name.Log ? log(given, other) : fetchSource(other)),
    () => 1n,
  );
}

/** Whether one has been called */
function consult(all: readonly JS[], it: Round, given: u64, result: u64): boolean {
  let isCalled = false;
  for (const each of all) {
    poke8(result, Result.Loader, peek8(given, Given.Loader));
    poke(result, Result.Source, it.original);
    poke(result, Result.Length, it.length);
    if (!(each instanceof Plugin)) continue;
    isCalled = true;
    poke(given, Given.External, each.external?.data ?? 0n);
    const said = '\nBun has encountered a crash while running the \x1b[31m\x1b[2m"' + each.name + '"\x1b[0m native plugin.\n';
    whileDoing(said, () => callForeignWith(each.run, given, result, 0n, 0n));
    if (it.isUnreadable || (peek(result, Result.Source) !== 0n && peek(result, Result.Source) !== it.original)) break;
  }
  return isCalled;
}

/** The source and its loader, false if the plugin has broken the rules, or nothing */
function outcome(it: Round, result: u64): JS {
  const [source, context, free] = [peek(result, Result.Source), peek(result, Result.Context), peek(result, Result.Free)];
  if (free !== 0n && context === 0n) return false;
  const length = source === it.original ? it.length : peek(result, Result.Length);
  const made = source === 0n ? undefined : E.arrayOf([bytesAt(source, length), peek8(result, Result.Loader)]);
  if (free !== 0n) callForeignWith(free, context, 0n, 0n, 0n);
  return made;
}

function beforeParse(all: readonly JS[], namespace: JS, path: JS, loader: u8, ask: JS): JS {
  const [outer, it, given] = [round, new Round(ask), allocate(local.common, u64(Given.Size + Result.Size))];
  const result = at(given, Given.Size);
  poke(given, 0, u64(Given.Size));
  it.lend(bytesOf(path, "path"), at(given, Given.Path));
  it.lend(bytesOf(namespace, "namespace"), at(given, Given.Namespace));
  poke8(given, Given.Loader, loader);
  poke(result, 0, u64(Result.Size));
  poke(result, Result.Fetch, stubAt(local.common, Name.FetchSource));
  poke(result, Result.Log, stubAt(local.common, Name.Log));
  round = it;
  const made = consult(all, it, given, result) ? outcome(it, result) : undefined;
  round = outer;
  it.end();
  libc(local.common, C.Free, given);
  return made;
}

const invalid = (message: string): JS => nodeError("ERR_INVALID_ARG_TYPE", message);

function pluginIn(addon: JSObject, symbol: string, external: JS): Plugin {
  const library = addon.getProp(privateName("napiDlopenHandle"));
  if (!(library instanceof External)) throw invalid("Expected node_addon (2nd argument) to have a napiDlopenHandle property");
  const [run, name] = [symbolIn(library.data, symbol), symbolIn(library.data, "BUN_PLUGIN_NAME")];
  if (run === 0n) throw invalid('Could not find the symbol "' + symbol + '" in the given napi module.');
  if (external != null && !(external instanceof External)) throw invalid("Expected external (3rd argument) to be a NAPI external");
  return new Plugin(run, name === 0n || peek(name) === 0n ? "<unknown>" : textOf(peek(name)), external ?? null);
}

export function noteLibrary(exports: JSObject, library: u64): void {
  const key = privateName("napiDlopenHandle");
  if (exports.shape.find(key) < 0) exports.append(key, new External(library), 0);
}

export function exposePlugins(all: JSObject): void {
  expose(all, "pluginIn", 3, (self, args) => pluginIn(E.toObject(args.at(0)), E.toStr(args.at(1)), args.at(2)));
  expose(all, "beforeParse", 5, (self, args) =>
    beforeParse(E.listFrom(args.at(0)), args.at(1), args.at(2), E.toInt32(args.at(3)) & 255, args.at(4)),
  );
}
