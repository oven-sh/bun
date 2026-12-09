"use on demand";
import { concat, stripPrefix, twoBytes } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { carryFile, handOver, runC } from "../../../../rust/script.ts";
import { setConsoleDepth, setStrictness, willDeferRequires, willStartWith, willTranspile, willWatch } from "../../../../rust/testing.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import {
  AUTO_PARAMS,
  BootMainKind,
  IS_DISABLED,
  NODE_SHORT_ALIASES,
  UNCHECKED,
  directsTranspiler,
  dumpBuildError,
  isRequested,
  runCommandBootMain,
  runCommandDefaultLoaderFor,
  runsCompiledCode,
} from "../../../ahead.ts";
import { Level } from "../../../ast/index.ts";
import { FromFrom, Loader } from "../../../ast/loader.ts";
import { codeGenerationFromStrings } from "../../../bun-core/code-generation.ts";
import { BUN_INSPECT, BUN_INSPECT_CONNECT_TO, BUN_OPTIONS } from "../../../bun-core/env-var.ts";
import { isNonEmptyField, splitAny } from "../../../bun-core/string/immutable.ts";
import { ZSTR_EMPTY, appendOptionsEnv, argv, argvIter, bunOptionsArgc } from "../../../bun-core/util.ts";
import { type Names, Values } from "../../../clap/index.ts";
import { OfBytes2 } from "../../../common/manuals.ts";
import type { HashTableValue } from "../../../dotenv/env-loader.ts";
import { MainEntryPoint, type VirtualMachine } from "../../../jsc/virtual-machine.ts";
import { cowDeref_U8s } from "../../alloc/borrow.ts";
import { flush } from "../../core/output.ts";
import { type ContextData, DebuggerKind, HotReload, MacroOptionsKind } from "../../../options-types/context.ts";
import { globalCacheCanUse } from "../../../options-types/global-cache.ts";
import type { RunCommandRun } from "../../../runtime/cli/run-command.ts";
import { StandaloneModuleGraph } from "../../../standalone-graph/compiled-program.ts";
import { Encoding, type File } from "../../../standalone-graph/standalone-module-graph.ts";

/** C needs no engine. */
export function boot(ctx: ContextData, path: Bytes, loader: Loader | null): void {
  const isC = (loader ?? runCommandDefaultLoaderFor(path)) === Loader.C;
  const isAllowed = ctx.args.allowAddons !== false && ctx.args.allowFfiCc !== false;
  const isAlone = ctx.debug.loadedBunfig && ctx.debug.hotReload === HotReload.None && ctx.preloads.length === 0;
  const isRead = !isRequested(ctx) && StandaloneModuleGraph.getRef() === null;
  if (isC && isAllowed && isAlone && isRead) runC(path, ctx.passthrough.all());
  runCommandBootMain(ctx, { kind: BootMainKind.File, path, loader });
}

export function takesValue(flag: Bytes): boolean {
  let found: [Bytes, Bytes] | null = null;
  for (const item of NODE_SHORT_ALIASES) {
    if (isSame(item[0], flag)) {
      found = item;
      break;
    }
  }
  const flag2 = found !== null ? found[1] : flag;
  const isNamed = (names: Names): boolean => {
    const long = names.long;
    if (long !== null) {
      const rest = stripPrefix(flag2, "--");
      if (rest !== null && isSame(rest, long)) return true;
    }
    const short = names.short;
    return short !== null && isSame(flag2, twoBytes(ch("-"), short));
  };
  return AUTO_PARAMS.some(x => {
    const takesValue2 = x.takesValue;
    return (takesValue2 === Values.One || takesValue2 === Values.Many) && isNamed(x.names);
  });
}

export function RunFlags(): Vec<Bytes> {
  const all = pinned(new Vec<Bytes>());
  let hasSeenRun: boolean = false;
  let isValue: boolean = false;
  const iterator = argvIter(argv());
  let count = 0;
  for (let word = iterator.next(); word !== null; word = iterator.next()) {
    if (!(count++ >= 1)) continue;
    if (startsWithText(word, "-") || isValue) {
      all.push(word);
      isValue = takesValue(word);
    } else {
      if (hasSeenRun || !isText(word, "run")) break;
      hasSeenRun = true;
    }
  }
  return all.moved();
}

/** The host obeys them, and scripts do not see them. */
export function addUnseen(flags: Pinned<Vec<Bytes>>, ctx: ContextData, more: Bytes[]): void {
  const { port, origin } = ctx.args;
  const isVerbose = ctx.getLog().level <= Level.Debug;
  const depth = ctx.runtimeOptions.consoleDepth;
  if (more.length === 0 && port === null && origin === null && depth === null && !isVerbose) return;
  flags.push(letters("--unseen"));
  for (const it of more) flags.push(it);
  if (port !== null) flags.push(bytesOf(`--usual-port=${port}`));
  if (origin !== null) flags.push(pinned(concat(letters("--usual-origin="), origin)).bytes());
  if (depth !== null) flags.push(bytesOf(`--console-depth=${depth}`));
  if (isVerbose) flags.push(letters("--verbose-fetch"));
}

export function takeFilesOf(graph: Pinned<StandaloneModuleGraph>): void {
  const compiledProgram = graph.compiledProgram;
  const runsInPlace = compiledProgram !== null && compiledProgram.preservesSourcePaths;
  for (const file of graph.files.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()) {
    if (!(!runsInPlace || !graph.isFileOfCompiledEntryPoint(file))) continue;
    const isLatin1 = file.encoding === Encoding.Latin1;
    const isListed = file.appearsInEmbeddedFilesArray() && !graph.isFileForFileSystemAlone(file);
    const listedAs = isListed ? graph.displayNameOf(file) : null;
    carryFile(
      file.name,
      file.utf8Contents(),
      isLatin1,
      FromFrom(file.loader),
      listedAs !== null ? cowDeref_U8s(listedAs) : null,
      file.bytecode!,
    );
  }
}

/** It gives the flags. */
function carry(graph: Pinned<StandaloneModuleGraph>): Vec<Bytes> {
  takeFilesOf(graph);
  if (runsCompiledCode()) return RunFlags();
  const given = pinned(vecOf([ZSTR_EMPTY]));
  const options = BUN_OPTIONS.get();
  if (options !== null && bunOptionsArgc() > 0) appendOptionsEnv(options, given, OfBytes2);
  const iterator = splitAny(graph.compileExecArgv, letters(" \t\n\r"));
  const all = pinned(new Vec<Bytes>());
  for (let i = 1; i < given.length; i++) all.push(given.room[i]);
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!isNonEmptyField(next)) continue;
    all.push(next);
  }
  return all.moved();
}

export function variablesOf(vm: VirtualMachine): Vec<Bytes> {
  const all = vm.envLoader().map.map;
  const keys = all.inner.getKeys();
  const values = all.inner.getValues<Pinned<HashTableValue>, Vec<Pinned<HashTableValue>>, Pinned<HashTableValue>>();
  const count = Math.min(keys.length, values.length);
  const vec = pinned(new Vec<Bytes>());
  for (let i = 0; i < count; i++) {
    const buffer = pinned(concat(keys[i], letters("="), values[i].value));
    const line = buffer.bytes();
    if (isText(line, "BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING=launcher")) continue;
    vec.push(buffer.bytes());
  }
  return vec.moved();
}

export function start(given: Pinned<RunCommandRun>): never {
  const { ctx, vm, entryPath, unchecked } = given;
  const bytes = entryPath !== null && !isText(entryPath, ".") ? entryPath : null;
  const topLevelDir = vm.topLevelDir();
  const path = bytes ?? topLevelDir;
  const mainEntryPoint = vm.mainEntryPoint;
  if (mainEntryPoint === MainEntryPoint.Html) willStartWith("internal/bun/html");
  else if (mainEntryPoint === MainEntryPoint.Bake) willStartWith("internal/bun/bake");
  const eval_ = ctx.runtimeOptions.eval_;
  const args = ctx.args;
  const all = mappedList<Bytes, Bytes>(vm.argv, item => item);
  const list = mappedList<Bytes, Bytes>(vm.preload.all(), item => item);
  const mappedList2 = mappedList<Bytes, Bytes>(args.conditions.all(), item => item);
  const mappedList3 = mappedList<Bytes, Bytes>(args.envFiles.all(), item => item);
  const graph = vm.standaloneModuleGraph;
  const flags = graph !== null ? pinned(carry(graph)) : pinned(RunFlags());
  addUnseen(flags, ctx, []);
  if (ctx.debug.hotReload !== HotReload.None) {
    willWatch((ctx.debug.hotReload as HotReload) === HotReload.Hot);
    const localkey = UNCHECKED();
    localkey.value = unchecked;
  }
  const installs = globalCacheCanUse(ctx.debug.globalCache, true);
  if (directsTranspiler(args) || installs || ctx.debug.macros.kind !== MacroOptionsKind.Unspecified) willTranspile();
  const isSet = (it: Bytes | null): boolean => it !== null && it.length !== 0;
  const listens = ctx.runtimeOptions.debugger_.kind !== DebuggerKind.Unspecified || isSet(BUN_INSPECT.get());
  if (listens || isSet(BUN_INSPECT_CONNECT_TO.get())) IS_DISABLED[0] = true;
  if (listens) {
    const it = vm.transpiler;
    it.options.minifySyntax = false;
    it.options.debugger_ = true;
  }
  if (eval_.readsConfiguration && !listens) willDeferRequires();
  setStrictness(codeGenerationFromStrings());
  const depth = ctx.runtimeOptions.consoleDepth;
  if (depth !== null) setConsoleDepth(depth);
  dumpBuildError(vm);
  const log = vm.logMut();
  if (log !== null) log.reset();
  flush();
  const evalSource = vm.moduleLoader.evalSource;
  const script = evalSource !== null ? evalSource.getContents() : eval_.script;
  handOver(
    path,
    script,
    eval_.evalAndPrint,
    args.disableDefaultEnvFiles,
    flags.all(),
    all.all(),
    list.all(),
    mappedList2.all(),
    mappedList3.all(),
    variablesOf(vm).all(),
  );
}
