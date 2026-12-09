"use dough";
// N-API. It is outside of the guarantee: nucleus/README.md, "Foreign code".
import { contact, getenv, rawOf, u64 } from "dough";
import { callForeignWith, callLeaf, expectNames, foreignView, mayBeForeign } from "dough/foreign";
import { isMainThread } from "node:worker_threads";
import { soon, Task } from "../../../bun/net/poller.ts";
import * as E from "../../index.ts";
import { JSObject, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { openWayBack } from "../../plait/natives.ts";
import { builtin } from "../builtins.ts";
import { tellOfTerminal } from "../own-process.ts";
import { withGlobal } from "../renewal.ts";
import { forwardSignalsWith } from "../signals.ts";
import { expose, newError } from "../system.ts";
import { anywhere } from "./anywhere.ts";
import { Box, Name, Outer, Status } from "./shared.ts";
import { defineBuffers } from "./buffers.ts";
import { direct, FREQUENT } from "./direct.ts";
import { allEnvs, Bar, copied, define, Env, finalizeLiving, giveWord, latestEnv, local, namesOfRows, nodeError, renumber, textOf, whileDoing } from "./env.ts";
import { backTo, begin, handleOf, isInUse, openTable, valueOf } from "./handles.ts";
import { addressOfText, isLibraryLoaded, loadLibrary, symbolIn } from "./library.ts";
import { allocate, at, C, Common, latest, libc, lock, low, peek, peek32, poke, poke32, stubAt, swap, unlock, Word } from "./memory.ts";
import { AddonFunction, defineObjectsAndFunctions } from "./objects.ts";
import { answerPlugin, exposePlugins, noteLibrary } from "./plugins.ts";
export { heedPreloaded } from "./preloaded.ts";
import { cancelWork, closeBox, defineThreadSafeFunctions, defineWork, deleteWork, openBox, reference } from "./threads.ts";
import { ON_LOOP, onLoop } from "./uv-loop.ts";
import { PLAIN, UNSUPPORTED } from "./uv.ts";
import { openIsolate } from "./v8-handles.ts";
import { answerAsV8, namesOfV8 } from "./v8-rows.ts";
import { defineV8, executeForV8, isForOneIsolate } from "./v8.ts";
import { defineValues, getLastError, removeAsyncHook, runPosted } from "./values.ts";

/** `napi_module` */
const enum Module {
  Version = 0,
  Register = 16,
  Name = 24,
  Size = 72,
}

/** In the list of all modules that have registered themselves */
const enum Known {
  Next = 0,
  Library = 8,
  /** 1 is added if it is for V8's API. */
  Module = 16,
  /** The box of the only isolate that it may serve */
  Owner = 24,
  Size = 32,
}

/** `struct sigaction` */
const enum Action {
  Flags = 136,
  Size = 152,
}

const SIGABRT = 6;

let registered: u64[] = [];
const isForV8 = (module: u64): boolean => (module & 1n) !== 0n;
const isExclusive = (module: u64): boolean => isForV8(module) && isForOneIsolate(module - 1n);

function register(module: u64): u64 {
  const copy = allocate(local.common, u64(Module.Size));
  if (module !== 0n) foreignView(copy, Module.Size).set(foreignView(module, Module.Size));
  registered.push(copy);
  return 0n;
}

function plainly(who: u32, registers: u64): u64 {
  "use noinline";
  const [a, b] = [peek(registers), peek(registers, Word.Second)];
  if (who >= Name.OfLoop) return onLoop(local.common, local.box, who, registers);
  if (who === Name.GetLastError) return u64(getLastError(a, b));
  if (who === Name.Register) return register(a);
  if (who === Name.RegisterForV8) return registered.push(a | 1n), 0n;
  if (who >= Name.FetchSource) return answerPlugin(who, a, b);
  if (who === Name.RemoveAsyncHook) return u64(removeAsyncHook(a));
  return reference(b, who === Name.Ref) ? 0n : anywhere(u64(who), registers, local.common);
}

export function named(number: u64, registers: u64): u64 {
  "use no throw";
  const who = low(number);
  return who < Name.OfIsolate ? plainly(who, registers) : answerAsV8(who, registers);
}

function allNames(): string[] {
  const names = new Array<string>(Name.OfV8).fill("");
  const put = (first: u32, prefix: string, all: string): void => all.split(" ").forEach((name, i) => void (names[first + i] = prefix + name));
  put(Name.FatalError, "napi_", "fatal_error get_threadsafe_function_context call_threadsafe_function acquire_threadsafe_function");
  put(Name.Release, "napi_", "release_threadsafe_function open_callback_scope close_callback_scope");
  put(Name.DataOfStore, "", "_ZNK2v812BackingStore4DataEv");
  put(Name.CurrentIsolate, "_ZN2v8", "7Isolate10GetCurrentEv 7Isolate13TryGetCurrentEv 8internal9Internals17GetCurrentIsolateEv 7Isolate7IsInUseEv");
  put(Name.Now, "_ZN2v8", "4base9TimeTicks3NowEv 11CpuProfiler13CollectSampleEPNS_7IsolateESt8optionalImE");
  put(Name.RegisterForV8, "", "node_module_register");
  put(Name.Plain, "uv_", PLAIN);
  put(Name.Unsupported, "uv_", UNSUPPORTED);
  put(Name.OfLoop, "uv_", ON_LOOP);
  put(Name.Ref, "napi_", "ref_threadsafe_function unref_threadsafe_function module_register remove_async_cleanup_hook get_last_error_info");
  namesOfRows().forEach((name, i) => void (names[Name.OfIsolate + i] = name));
  return names.concat(namesOfV8());
}

function countOfThreads(): int {
  for (const name of ["UV_THREADPOOL_SIZE", "GOMAXPROCS"]) {
    const n = Number(getenv(name));
    if (Number.isInteger(n) && n >= 2 && n < 65536) return (0 + Math.min(n, 1024)) as int;
  }
  return Math.min(Math.max(E.toInt32(E.invoke0(builtin("os"), "availableParallelism")), 2), 1024);
}

function noteVersion(): void {
  const parts = E.toStr(E.getV(builtin("process"), "version")).slice(1).split(".");
  parts.forEach((part, i) => poke32(local.common, Common.NodeVersion + i * 4, Number(part) >>> 0));
  if (peek(local.common, Common.NodeVersion + 16) === 0n) poke(local.common, Common.NodeVersion + 16, copied("node"));
}

const displaced = new Map<int, u64>();

/** The action that it replaces */
function handle(signal: int, by: Name, flags: u32): u64 {
  const action = allocate(local.common, u64(Action.Size));
  poke(action, 0, stubAt(local.common, by));
  poke32(action, Action.Flags, flags);
  callLeaf(symbolIn(0n, "sigaction"), u64(signal), action, action, 0n);
  return action;
}

function forward(signal: int, yes: boolean): void {
  const old = displaced.get(signal);
  if (yes === (old !== undefined)) return;
  loadNames();
  if (old === undefined) return void displaced.set(signal, handle(signal, Name.Forward, 0x18000004));
  callLeaf(symbolIn(0n, "sigaction"), u64(signal), old, 0n, 0n);
  libc(local.common, C.Free, old);
  displaced.delete(signal);
}

class Loading extends Task {
  run(): void {
    E.attempt(loadNames, thrown => E.host.report(thrown));
  }
}

function noteTerminal(fd: i32, settings: Uint8Array): void {
  if (local.common === 0n) return soon(new Loading(), null);
  if (peek(local.common, Common.Terminal) !== 0n) return;
  foreignView(at(local.common, Common.Settings), settings.length).set(settings);
  swap(local.common, Common.Terminal, u64(fd + 1));
}

let runsForeignCode = false;

function expectForeignCode(): void {
  if (runsForeignCode) return;
  runsForeignCode = E.shadowing.hasLoadedCode = true;
  for (const name of ["stdout", "stderr"]) callLeaf(symbolIn(0n, "setvbuf"), peek(symbolIn(0n, name)), 0n, 2n, 0n);
  if (local.common === 0n) tellOfTerminal(noteTerminal);
  forwardSignalsWith(forward);
}

/** Until they, or the handlers of signals that come with them, are needed */
export function putOffNames(): void {
  if (!isMainThread || isLibraryLoaded()) offerNames();
  else expectForeignCode();
}

/** After that, what is loaded finds the names. */
export function offerNames(): void {
  openWayBack();
  loadNames();
}

function loadNames(): void {
  if (local.common !== 0n) return;
  define("napi_delete_async_work", 0, deleteWork);
  define("napi_cancel_async_work", 0, cancelWork);
  define("napi_get_instance_data", 0, (env, result) => (result === 0n ? Status.InvalidArg : giveWord(result, peek(env.address, Outer.InstanceData))));
  define("napi_get_version", 0, (env, result) => (result === 0n ? Status.InvalidArg : (poke32(result, 0, 10), Status.Ok)));
  defineValues();
  defineObjectsAndFunctions();
  defineBuffers();
  defineWork();
  defineThreadSafeFunctions();
  renumber(FREQUENT.split(" ").map(name => "napi_" + name), Name.Frequent);
  defineV8();
  expectNames(word => void (named(word, word), direct(word, word, word, word, word, word, rawOf(word), rawOf(word))));
  openTable();
  const isFirst = !isLibraryLoaded();
  local.common = loadLibrary(allNames(), new Map<string, u32>([["_ZN2v88Function19kLineOffsetNotFoundE", Common.MinusOne]]), countOfThreads());
  noteVersion();
  if (isMainThread) poke(local.common, Common.MainThread, libc(local.common, C.Thread));
  if (isFirst) libc(local.common, C.Free, handle(SIGABRT, Name.Aborted, 0x88000000));
  tellOfTerminal(noteTerminal);
  expectForeignCode();
  openIsolate();
  openBox(!isMainThread);
}

withGlobal(() => allEnvs().forEach(env => void (env.direct === null || (env.direct = env.realm = realm))));

function takeRegistered(): u64[] {
  const all = registered;
  registered = [];
  return all;
}

function initialize(env: Env, f: u64, given: JS): u64 {
  const result = callForeignWith(f, env.address, handleOf(given), 0n, 0n);
  env.surface();
  return result;
}

function execute(description: u64, module: JSObject, library: u64): void {
  if (isForV8(description)) return executeForV8(description - 1n, module);
  const f = peek(description, Module.Register);
  if (f === 0n) throw newError("Module has no declared entry point.");
  const env = new Env(peek32(description, Module.Version) | 0);
  const name = peek(description, Module.Name) === 0n ? "" : textOf(peek(description, Module.Name));
  const exports = E.toObject(module.getProp("exports"));
  env.fileName = copied("");
  const handle = initialize(env, f, module);
  if (handle === 0n) throw newError('Node-API module "' + name + '" returned an error');
  const result = valueOf(handle);
  if (!(result instanceof JSObject)) throw newError('Expected Node-API module "' + name + '" to return an exports object');
  noteLibrary(result, library);
  if (result !== exports) module.set("exports", result, module);
}

function remember(library: u64, modules: u64[]): void {
  lock(local.common, local.common, Common.Lock);
  for (const module of modules) {
    const entry = allocate(local.common, u64(Known.Size));
    poke(entry, Known.Next, peek(local.common, Common.Modules));
    poke(entry, Known.Library, library);
    poke(entry, Known.Module, module);
    if (isExclusive(module)) poke(entry, Known.Owner, local.box);
    poke(local.common, Common.Modules, entry);
  }
  unlock(local.common, local.common, Common.Lock);
}

function isOfAnother(entry: u64): boolean {
  const owner = peek(entry, Known.Owner);
  return owner !== 0n && owner !== local.box && latest(owner, Box.IsClosed) === 0n;
}

/** Null if they serve another isolate */
function recall(library: u64): u64[] | null {
  const found: u64[] = [];
  lock(local.common, local.common, Common.Lock);
  for (let e = peek(local.common, Common.Modules); e !== 0n; e = peek(e, Known.Next)) if (peek(e, Known.Library) === library) found.push(e);
  const isFree = !found.some(isOfAnother);
  for (const e of found) if (isFree && isExclusive(peek(e, Known.Module))) poke(e, Known.Owner, local.box);
  unlock(local.common, local.common, Common.Lock);
  return isFree ? found.toReversed().map(e => peek(e, Known.Module)) : null;
}

const UNESCAPED = "abcdefghijklmnopqrstuvwxyz0123456789_-.!~*'()/:";

function fileURI(path: string): string {
  let uri = "file://";
  for (const byte of new TextEncoder().encode(path)) {
    const c = String.fromCharCode(byte);
    uri += byte < 128 && UNESCAPED.includes(c.toLowerCase()) ? c : "%" + byte.toString(16).padStart(2, "0");
  }
  return uri;
}

function load(module: JSObject, exports: JS, path: string): JS {
  const [open, close, explain] = [symbolIn(0n, "dlopen"), symbolIn(0n, "dlclose"), symbolIn(0n, "dlerror")];
  const library = callForeignWith(open, addressOfText(path), 1n, 0n, 0n);
  if (library === 0n) throw nodeError("ERR_DLOPEN_FAILED", textOf(callLeaf(explain, 0n, 0n, 0n, 0n)));
  const fresh = takeRegistered();
  remember(library, fresh);
  const first = fresh.length > 0 ? fresh : recall(library);
  if (first === null) callForeignWith(close, library, 0n, 0n, 0n);
  if (first === null) throw nodeError("ERR_DLOPEN_FAILED", "Module did not self-register: '" + path + "'.");
  for (const each of first) if (isForV8(each)) execute(each, module, library);
  for (let all = first.filter(each => !isForV8(each)); all.length > 0; all = takeRegistered()) for (const each of all) execute(each, module, library);
  if (first.length > 0) return undefined;
  const [f, version] = [symbolIn(library, "napi_register_module_v1"), symbolIn(library, "node_api_module_get_api_version_v1")];
  if (f === 0n) callForeignWith(close, library, 0n, 0n, 0n);
  if (f === 0n) E.throwType("symbol 'napi_register_module_v1' not found in native module. Is this a Node API (napi) module?");
  const env = new Env(version === 0n ? 8 : low(callForeignWith(version, 0n, 0n, 0n, 0n)) | 0);
  env.fileName = copied(fileURI(path));
  const handle = initialize(env, f, exports);
  const result = handle === 0n ? exports : valueOf(handle);
  if (result instanceof JSObject && symbolIn(library, "BUN_PLUGIN_NAME") !== 0n) noteLibrary(result, library);
  if (result !== exports || !(exports instanceof JSObject)) module.set("exports", result, module);
  return result;
}

export function loadAddon(module: JSObject, exports: JS, path: string): JS {
  contact();
  if (!mayBeForeign() || E.foresight.isWanted) throw nodeError("ERR_DLOPEN_FAILED", path + ": native addons are not supported");
  offerNames();
  const [outer, mark] = [takeRegistered(), begin()];
  try {
    return whileDoing<JS>("Crashed while loading native module: " + path + "\n", () => load(module, exports, path));
  } finally {
    registered = outer;
    backTo(mark);
  }
}

/** For what `cc` of bun:ffi has compiled, and for the bundler */
export function exposeAddons(all: JSObject): void {
  exposePlugins(all);
  expose(all, "newNapiEnv", 0, () => {
    offerNames();
    const made = new Env(9);
    made.fileName = copied("ffi://");
    return E.bigFromU64(made.address);
  });
  expose(all, "openScope", 0, () => begin());
  expose(all, "napiValue", 1, (self, args) => E.bigFromU64(handleOf(args.at(0))));
  expose(all, "closeScope", 2, (self, args) => {
    const handle = args.at(1);
    const result = handle instanceof E.JSBigInt && handle.low64() !== 0n ? valueOf(handle.low64()) : undefined;
    backTo(E.toInt32(args.at(0)) >>> 0);
    latestEnv()?.surface();
    return result;
  });
}

/** The functions of a C file share it. */
export class EnvOfFile {
  private readonly env: Env;

  constructor(path: string, version: u64) {
    offerNames();
    this.env = new Env(version === 0n ? 10 : low(callForeignWith(version, 0n, 0n, 0n, 0n)) | 0);
    this.env.fileName = copied(fileURI(path));
  }

  get address(): u64 {
    return this.env.address;
  }

  /** `call` is given what makes handles, and gives one back if `isHandle`. */
  inScope(call: (handleOf: (v: JS) => u64) => u64, convert: ((result: u64) => JS) | null): JS {
    const mark = begin();
    try {
      const result = call(handleOf);
      this.env.surface();
      return convert !== null ? convert(result) : result === 0n ? undefined : valueOf(result);
    } finally {
      backTo(mark);
    }
  }

  callback(name: string, code: u64): JS {
    return new AddonFunction(this.env, name, code, 0n);
  }

  initialize(f: u64): JS {
    const exports = E.newObject();
    return this.inScope(() => initialize(this.env, f, exports) || handleOf(exports), null);
  }
}

/** By the constructors of a C file, whichever thread has run them */
export function registeredBy(library: u64, start: () => void): u64[] {
  const outer = takeRegistered();
  start();
  remember(library, takeRegistered());
  registered = outer;
  return recall(library) ?? [];
}

export function executeAll(modules: u64[], library: u64): JS {
  const [module, mark] = [E.objectWith("exports", E.newObject()), begin()];
  try {
    for (const each of modules) execute(each, module, library);
    return module.getProp("exports");
  } finally {
    backTo(mark);
  }
}

/** See bun/cc/own/support.c.txt. */
const OF_EXIT = 0xb0cn;
export const filesOfC = { areLoaded: false };

export const isInAddon = (): boolean => isInUse();
export const countOfSharedFunctions = (): JS => (contact(), local.common === 0n ? 0 : low(peek(local.common, Common.Living)));

/** So that `at_quick_exit` is heeded */
export function isExitOfAddons(hadWorkers: boolean): boolean {
  return isMainThread && (runsForeignCode || filesOfC.areLoaded || (hadWorkers && mayBeForeign() && !E.foresight.isWanted && isLibraryLoaded()));
}

export function exitAsAddonsExpect(code: u8, hadWorkers: boolean): void {
  if (!isExitOfAddons(hadWorkers)) return;
  callForeignWith(symbolIn(0n, "__cxa_finalize"), OF_EXIT, 0n, 0n, 0n);
  callForeignWith(symbolIn(0n, "fflush"), 0n, 0n, 0n, 0n);
  callForeignWith(symbolIn(0n, "quick_exit"), u64(code), 0n, 0n, 0n);
}

/** No script runs any more. */
export function unloadAddons(isHeapEnding: boolean): void {
  if (local.common === 0n || local.isStopped) return;
  local.isStopped = true;
  swap(local.box, Box.IsStopped, 1n);
  for (const env of allEnvs()) env.barred |= Bar.Stopped;
  const late = allEnvs().filter(env => !env.cleanUp());
  runPosted();
  closeBox();
  for (const env of late) env.finalizeAll();
  runPosted();
  if (isHeapEnding) finalizeLiving();
  local.hasCleanedUp = true;
}
