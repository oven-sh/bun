"use dough";
// usage: main [flags] file [arguments]   |   main -e code   |   main -p expression   |   main --script file...   (classic scripts, one after the other)
import { allowShadows } from "./host/shadow.ts";
import { bringInPages, excused, forbidContact, getenv, hasTools, makeConstants, pathOfProgram, readCarried, sparePages, startAfresh, whenResumed, wipeNativeStack } from "dough";
import { isSwitchedOn } from "../bun/sys/switches.ts";
import { buildWithoutBundling } from "../bun/js/transpiler-command.ts";
import { runTestCommand, runTranslatedTests } from "../bun/test/command.ts";
import { openPollFirst } from "../bun/net/poller.ts";
import * as E from "./index.ts";
import { failToRun, finish, furnish, installHost, preloadForAll, prepareFor, REVISION, runIfC, runProgram, VERSION } from "./host/builtins.ts";
import { carried, isStandalone } from "./host/carried.ts";
import { compiled, useTable } from "./host/compiled.ts";
import { consoles, logValue } from "./host/console.ts";
import { expectCommand, lookAtCommand, tellProgram } from "./host/image.ts";
import { installOwnGuest, plain, takeShortcut } from "./host/guests.ts";
import { workers } from "./host/lines.ts";
import { deferRequires } from "./host/lint/deferring.ts";
import { expectMain, resultOfProgram, runMain } from "./host/loader.ts";
import { settle } from "./host/loop.ts";
import { noteTerminals } from "./host/own-process.ts";
import { conditions, joinAsWritten } from "./host/package-maps.ts";
import { embedded, readText, resolveFile } from "./host/resolve.ts";
import { runShellScript } from "./host/shell.ts";
import { join } from "./host/system.ts";
import { compilers, translated } from "./host/translated.ts";
import { envFiles } from "./host/variables.ts";
import { loadOwnGuest } from "./own-addition.ts";

function guarded(run: () => void): void {
  E.attempt(run, failToRun);
}

function compileIfWanted(): void {
  const compiler = embedded.length === 0 && compilers.size > 0 ? compilers.get(excused(() => process.argv.at(2) ?? "")) : undefined;
  if (compiler === undefined || !hasTools() || excused(() => readCarried(0, new Uint8Array(0)) > 0 && !isSwitchedOn("BUN_BE_BUN"))) return;
  forbidContact(0);
  process.exit(compiler(process.argv.slice(3)));
}

/** None for a file with a program */
function nameOfCommand(): string {
  const first = process.argv.at(2) || "-", file = first === "run" ? (process.argv.at(3) ?? "") : first;
  return file.endsWith("js") || file.endsWith("ts") || file.endsWith("sx") ? "" : first;
}

function prepareForAll(): void {
  "use noinline";
  furnish();
  preloadForAll();
  makeConstants();
}

if (!E.imaging.isOn && getenv("DOUGH_ON_TRIAL") !== undefined) process.exit(1);
compileIfWanted();
excused(loadOwnGuest);
if (E.foresight.isWanted) E.beginRehearsal();
const isAsked = E.imaging.isOn && getenv("DOUGH_PROGRAM") === "?";
if (E.imaging.isOn && !isAsked) E.beginImage();
if (E.isForAll) E.beforeImage(() => excused(() => translated.prepare()));
if (E.isForAll) E.beforeImage(() => void workers.makePattern());
E.conventions.errorsOwnStacks = E.conventions.ignoresAttributes = E.conventions.goesByBun = true;
E.installBuiltins(E.realm);
if (isAsked) tellProgram();
if (E.isForAll) {
  prepareForAll();
  wipeNativeStack();
  E.stopBeforeProgram();
  loadOwnGuest();
}
sparePages(10);
whenResumed(() => sparePages(4));
if (!E.imaging.isOn && !E.foresight.isWanted && embedded.length === 0) takeShortcut();
if (E.isForAll) {
  if (readCarried(0, new Uint8Array(0)) === 0) bringInPages(nameOfCommand());
  if (compilers.has("aot") && process.argv.at(2) === "aot") startAfresh();
  if (readCarried(0, new Uint8Array(0)) === 0 && !E.beginsPlainly(process.argv.slice(2))) startAfresh();
  compileIfWanted();
}
allowShadows();
E.helping.isAllowed = true;
E.trainIfTold();
E.rehearseIfTold();
if (E.imaging.isOn) E.renew(noteTerminals);
else if (!E.foresight.isWanted) noteTerminals(), openPollFirst();
const isScript = excused(() => process.argv.at(2) === "--script" && readCarried(0, new Uint8Array(0)) === 0);
useTable(null);
installOwnGuest();
if (compiled.main !== "" && !E.watching.isOn) [E.plaiting.goesWithTiers, E.leftovers.areExpected] = [true, E.generations.current !== 0];
const program = embedded.length === 0 && !isScript ? lookAtCommand() : null;
const here = excused(() => process.cwd());
const self = excused(() => pathOfProgram());
const args = program === null ? embedded.slice(0, 1).concat(process.argv.slice(2)) : [];
const EXEC_USAGE = `Usage: bun exec <script>

Execute a shell script directly from Bun.

Note: If executing this from a shell, make sure to escape the string!

Examples:
  bun exec "echo hi"
  bun exec "echo \\"hey friends\\"!"`;
const WITH_VALUE = ["-e", "--eval", "-p", "--print", "-r", "--require", "--import", "--preload", "--conditions", "--title", "--env-file"].concat(
  "--trace-event-categories --trace-event-file-pattern --redirect-warnings --disable-warning --unhandled-rejections --console-depth --fetch-preconnect".split(" "),
);
for (const kind of ["cpu", "heap"]) for (const what of ["name", "dir", "interval"]) WITH_VALUE.push("--" + kind + "-prof-" + what);
const flags: string[] = [];
while (args.length > 0 && args[0].startsWith("-")) flags.push(...args.splice(0, WITH_VALUE.includes(args[0]) ? 2 : 1));
if (args.at(0) === "test" && embedded.length === 0) runTestCommand(self, flags.concat(args.slice(1)));
if (args.at(0) === "build" && args.includes("--no-bundle") && embedded.length === 0) process.exit(buildWithoutBundling(args.slice(1)));
if (args.length > 1 && args[0] === "run") args.shift();
while (args.length > 0 && args[0].startsWith("-")) flags.push(...args.splice(0, WITH_VALUE.includes(args[0]) ? 2 : 1));

function valuesOf(names: string[]): string[] {
  const all = flags.flatMap(flag =>
    flag.startsWith("--") && flag.includes("=") ? [flag.slice(0, flag.indexOf("=")), flag.slice(flag.indexOf("=") + 1)] : [flag],
  );
  return all.filter((value, i) => i > 0 && names.includes(all[i - 1]));
}

function start(argv: string[], path: string, code: string | null): void {
  installHost([self].concat(argv), flags);
  conditions.push(...valuesOf(["--conditions"]));
  if (code !== null) prepareFor(code);
  else if (flags.length + embedded.length === 0) plain.words = argv.slice(1);
  guarded(() => runMain(path, code, valuesOf(["-r", "--require", "--import", "--preload"]), undefined, printed.length > 0));
}

if (!(program?.flags ?? flags).includes("--no-addons")) conditions.push("node-addons");
envFiles.named = valuesOf(["--env-file"]);
envFiles.areWanted = !flags.includes("--no-env-file") && embedded.length === 0;
const printed = valuesOf(["-p", "--print"]);
const evaluated = valuesOf(["-e", "--eval"]);
if (program !== null) {
  const { path } = program;
  const code = path.endsWith("/[eval]") || path.endsWith("/[stdin]") ? program.code : null;
  envFiles.named = program.envFiles.slice();
  envFiles.areWanted = !program.skipsEnvFiles;
  envFiles.loaded = program.variables.slice();
  conditions.push(...program.conditions);
  if (translated.isPrompting) installHost([self].concat(program.words), program.flags);
  if (translated.isPrompting) translated.runRepl!();
  if (path === "") runTranslatedTests(self, program.words, program.flags);
  if (code === null && !translated.isWatching && program.preloads.length + carried.size === 0) runIfC(path, program.words, program.flags);
  if (code === null) E.startTiers(path);
  const first = isStandalone() ? "bun" : self;
  if (E.imaging.isOn) expectCommand(first, path, program.words.length, program.spelled());
  const isNamed = code === null && translated.entry !== "internal/bun/bake";
  installHost((isNamed ? [first, path] : [self]).concat(program.words), program.flags);
  if (program.code !== null) prepareFor(program.code);
  if (translated.readsConfiguration) deferRequires();
  if (translated.isWatching) expectMain(path, code, false), translated.runWatched!();
  if (isNamed && carried.size + program.preloads.length + program.flags.length === 0 && consoles.depth === 2) {
    plain.words = program.words.slice();
    plain.variables = program.variables.slice();
  }
  guarded(() => runMain(path, code, program.preloads, undefined, program.prints));
} else if (flags.includes("--version") || flags.includes("-v")) {
  console.log(VERSION);
} else if (flags.includes("--revision")) {
  console.log(VERSION + "+" + REVISION);
} else if (args.length === 1 && args[0] === "exec") {
  console.log(EXEC_USAGE);
} else if (args.at(0) === "exec") {
  installHost([self]);
  runShellScript(args[1], "script " + join(here, "[eval]"), args.slice(1));
} else if (args.at(0)?.endsWith(".sh") === true) {
  installHost([self]);
  guarded(() =>
    runShellScript(readText(args[0]) ?? E.throwType("Cannot read " + args[0]), args[0].slice(args[0].lastIndexOf("/") + 1), args.slice()),
  );
} else if (flags.includes("--script")) {
  installHost([self]);
  E.global("print", E.getV(E.realm.global.getProp("console"), "log"));
  for (const name of args) {
    guarded(() => void E.evaluateScript(readText(name) ?? E.throwType("Cannot read " + name), join(here, name)));
    settle();
  }
} else if (args.length === 0 && (flags.includes("--version") || flags.includes("-v"))) {
  start(args, join(here, "[eval]"), "console.log(Bun.version)");
} else if (printed.length > 0) {
  start(args, join(here, "[eval]"), printed[0]);
} else if (evaluated.length > 0) {
  start(args, join(here, "[eval]"), evaluated[0]);
} else if (args.length > 0) {
  const path = resolveFile(joinAsWritten(here, args[0]), here + "/.", false) ?? join(here, args[0]);
  if (valuesOf(["-r", "--require", "--import", "--preload"]).length === 0) runIfC(path, args.slice(1), flags);
  E.startTiers(path);
  if (E.imaging.isOn) expectCommand(self, path, args.length - 1, null);
  start([path].concat(args.slice(1)), path, null);
} else {
  console.error("usage: main [flags] file [arguments]");
  process.exit(1);
}
if (program?.prints ?? printed.length > 0) {
  runProgram();
  guarded(() => logValue(resultOfProgram()));
}
finish();
