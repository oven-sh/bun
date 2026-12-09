"use dough";
// `bun test`
import { getenv } from "dough";
import { keepLocalZone, setLocalZone } from "../../engine/builtins/date-zone.ts";
import * as E from "../../engine/index.ts";
import { JSArray, JSObject, JSPromise, State } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { builtin, installHost, setMainPath } from "../../engine/host/builtins.ts";
import { printThrown } from "../../engine/host/console.ts";
import { isTakenByGraph } from "../../engine/host/graphs.ts";
import { resolveImport } from "../../engine/host/resolving.ts";
import { writeProfiles } from "../../engine/host/profiler.ts";
import { hasWorkLeft, runImmediates, runUntil, settle } from "../../engine/host/loop.ts";
import { isRelative, readText } from "../../engine/host/resolve.ts";
import { join } from "../../engine/host/system.ts";
import { translated } from "../../engine/host/translated.ts";
import { envFiles, presetVariable } from "../../engine/host/variables.ts";
import { hangBell } from "../net/bell.ts";
import { forgetAllTesters, forgetTestersOfFile } from "./custom.ts";
import { current, newError, NOWHERE, Phase, TestFile } from "./file.ts";
import { closeWhatFileOpened, enterFile, importEntry, isolation, leaveFile, prepareGlobal, renewArguments } from "./isolation.ts";
import { writeSnapshots } from "./matchers-snapshots.ts";
import { undoMocksOfFile } from "./mock.ts";
import { forgetPendingPatches, hasModulesToEvict, hasPendingPatches, replaceModuleOfFile, undoModuleMocksOfFile } from "./module-api.ts";
import { evictUnfinishedModules } from "./module-eviction.ts";
import { Result } from "./order.ts";
import { BLUE, bold, dim, isAgent, lookAtOutput, MAGENTA, red, RESET, say, YELLOW } from "./output.ts";
import { beginFile, countFailure, elapsedSinceStart, markOf, printSummary, repeatWhatMatters, summary } from "./reporter.ts";
import { defineGlobalsOfVitest, flavor } from "./rewriting.ts";
import { runner } from "./runner.ts";
import { Scanner } from "./scanner.ts";
import { outermost, settings } from "./tree.ts";
import { forgetImports, stubWhatPreloadStubbed, unstubAllEnvs, unstubAllGlobals } from "./vi-utils.ts";

const WITH_VALUE =
  "--timeout --rerun-each --retry --seed --coverage-reporter --coverage-dir -t --test-name-pattern --grep --reporter --reporter-outfile --max-concurrency " +
  "--path-ignore-patterns --files-from --preload --require --import -r --cwd --env-file --conditions --tsconfig-override --shard --define -d --loader -l --globals";
let here = "";

class Options {
  readonly filters: string[] = [];
  readonly flags: string[] = [];
  readonly passed: string[] = [];
  private readonly names: string[] = [];
  private readonly values: string[] = [];
  private config: JS = undefined;

  constructor(args: string[]) {
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--") {
        for (const rest of args.slice(i + 1)) this.passed.push(rest);
        break;
      }
      if (!arg.startsWith("-")) {
        this.filters.push(arg);
        continue;
      }
      const equals = arg.indexOf("=");
      this.flags.push(arg);
      this.names.push(equals < 0 ? arg : arg.slice(0, equals));
      this.values.push(equals >= 0 ? arg.slice(equals + 1) : WITH_VALUE.split(" ").includes(arg) && i + 1 < args.length ? args[++i] : "");
    }
  }

  readConfig(): void {
    const text = readText(join(here, this.all("--config -c").at(-1) || "bunfig.toml"));
    if (text !== null) this.config = E.call1(E.getV(E.getV(builtin("bun"), "TOML"), "parse"), undefined, text);
  }

  all(names: string): string[] {
    return this.values.filter((value, i) => names.split(" ").includes(this.names[i]));
  }

  configured(name: Atom): JS {
    const section = this.config instanceof JSObject ? this.config.getProp("test") : undefined;
    return section instanceof JSObject ? section.getProp(name) : undefined;
  }

  list(names: string, key: Atom): string[] {
    const v = this.configured(key);
    return (v instanceof JSArray ? E.listFrom(v) : v === undefined ? [] : [v]).map(E.toStr).concat(this.all(names));
  }

  has(names: string, key: Atom = ""): boolean {
    return this.all(names).length > 0 || this.configured(key) === true;
  }

  number(name: string, key: Atom, otherwise: int): int {
    const given = this.all(name).at(-1) ?? this.configured(key);
    if (given === undefined) return otherwise;
    const n = E.toNumber(given);
    if (given !== "" && Number.isInteger(n) && n >= 0 && n <= 4294967295) return 0 + (n as int);
    say(red("error") + dim(":") + " " + name + " expects a number\n");
    process.exit(1);
  }
}

function configure(o: Options): void {
  settings.isOn = runner.isOn = true;
  const isolates = o.has("--no-isolate") ? undefined : o.all("--isolate").at(-1);
  isolation.isOn = isolates !== undefined;
  isolation.sharesGlobal = isolates === "modules";
  if (!["", "global", "modules"].includes(isolates ?? "")) {
    say(red("error") + ': --isolate expects "global" or "modules", received "' + isolates + '"\n');
    process.exit(1);
  }
  settings.only = o.has("--only");
  settings.runsTodo = o.has("--todo");
  settings.isConcurrent = o.has("--concurrent");
  settings.bail = o.all("--bail").at(-1) === "" ? 1 : o.number("--bail", "bail", 0);
  settings.mostAtOnce = o.number("--max-concurrency", "maxConcurrency", settings.mostAtOnce);
  settings.retry = o.number("--retry", "retry", 0);
  settings.repeat = Math.max(o.number("--rerun-each", "rerunEach", 1), 1);
  settings.timeout = o.number("--timeout", "timeout", settings.timeout);
  settings.updatesSnapshots = o.has("-u --update-snapshots");
  settings.printsDots = o.has("--dots") || o.all("--reporter").includes("dots");
  settings.onlyFailures = o.has("--only-failures", "onlyFailures") || (isAgent && !settings.printsDots);
  const pattern = o.all("-t --test-name-pattern --grep").at(-1);
  if (pattern !== undefined) settings.filter = E.newRegExp(E.patternOf(pattern, "")) as E.RegExpObject;
}

function findFiles(o: Options): Scanner {
  const Glob = E.getV(builtin("bun"), "Glob") as JSObject;
  const ignored: Gc<JS[]> = o.list("--path-ignore-patterns", "pathIgnorePatterns").map<JS>(p => E.constructWith(Glob, [p], Glob));
  const isIgnored = (path: string): boolean =>
    ignored.some(glob => [relative(path), relative(path) + "/"].some(p => E.call1(E.getV(glob, "match"), glob, p) === true));
  const arePaths = o.filters.some(f => isRelative(f) && f !== "." && f !== "..");
  const scanner = new Scanner(arePaths ? [] : o.filters.slice(), isIgnored);
  const where = isAgent ? ' in --cwd="' + here + '"' : "";
  const root = join(here, E.toStr(o.configured("root") ?? "."));
  for (const path of arePaths ? o.filters : [root]) {
    if (scanner.scan(join(here, path)) || (arePaths && o.filters.length > 1)) continue;
    if (arePaths) say("Test filter " + bold('"' + path + '"') + " had no matches" + where + "\n");
    else say(red("error") + dim(":") + ' the test root directory "' + root + '" does not exist' + where + "\n");
    process.exit(1);
  }
  return scanner;
}

function sayNothingWasFound(o: Options, searched: int): void {
  const needed = 'Tests need ".test", "_test_", ".spec" or "_spec_" in the filename ' + dim('(ex: "MyApp.test.ts")') + "\n";
  const where = ' in --cwd="' + here + '"';
  const note = BLUE + "note" + RESET + dim(":") + " ";
  if (o.filters.length === 0 && isAgent) {
    say(red("error") + dim(":") + " 0 test files matching **{.test,.spec,_test_,_spec_}.{js,ts,jsx,tsx}" + where + "\n");
  } else if (o.filters.length === 0) {
    say(YELLOW + "No tests found!" + RESET + "\n\n" + needed + "\n");
  } else {
    say(YELLOW + "The following filters did not match any test files" + (isAgent ? where : "") + ":" + RESET + "\n " + o.filters.join(" "));
    if (searched > 0) say("\n" + searched + " files were searched " + elapsedSinceStart());
    say("\n\n" + note + needed);
    const file = o.filters.find(f => [".ts", ".tsx", ".js", ".jsx"].some(e => f.endsWith(e)));
    if (file !== undefined) say(note + 'To treat the "' + file + '" filter as a path, run "bun test ./' + file + '"' + RESET + "\n");
  }
  if (!isAgent) say("\nLearn more about bun test: " + MAGENTA + "https://bun.com/docs/cli/test" + RESET);
}

function relative(path: string): string {
  return E.toStr(E.call2(E.getV(builtin("path"), "relative"), undefined, here, path));
}

const NOTHING_LEFT = "\nnote: nothing is left in the event loop that could settle it";

function neverSettled(what: string, path: string): JS {
  return newError(what + ' never settled in "' + path + '"' + NOTHING_LEFT);
}

function rejected(reason: JS): JSPromise {
  const promise = E.newPromise();
  promise.handled = true;
  promise.reject(reason);
  return promise;
}

function load(path: string): JSPromise {
  const promise = importEntry(path, runner.isLoadingPreload);
  promise.handled = true;
  runUntil(() => promise.state !== State.Pending);
  if (promise.state !== State.Pending) return promise;
  const what = runner.isLoadingPreload ? "A preload" : '"' + path + '"';
  return rejected(newError(what + " never finished loading" + NOTHING_LEFT + evictUnfinishedModules()));
}

function loadAndPatch(path: string): JSPromise {
  const loaded = load(path);
  if (loaded.state === State.Rejected) return loaded;
  settle();
  runUntil(() => !hasPendingPatches());
  if (hasPendingPatches()) forgetPendingPatches(true);
  return hasPendingPatches() ? rejected(neverSettled("A mock.module() factory", path)) : loaded;
}

function undoModuleMocks(path: string, nextSharesGlobal: boolean): void {
  forgetPendingPatches(false);
  undoModuleMocksOfFile(nextSharesGlobal);
  if (!nextSharesGlobal) return;
  const deadline = settings.timeout === 0 ? Infinity : performance.now() + settings.timeout;
  runUntil(() => !hasModulesToEvict() || !hasWorkLeft(), deadline);
  if (hasModulesToEvict()) evictUnfinishedModules();
  replaceModuleOfFile(path);
}

function helper(name: Atom): void {
  E.attempt(
    () => void E.invoke0(builtin("internal/test"), name),
    thrown => E.host.uncaught(thrown),
  );
}

function runTests(file: TestFile): void {
  if (!file.hasResults) file.add(NOWHERE);
  for (file.run(); file.phase !== Phase.Done; file.run()) {
    runUntil(() => file.hasResults, file.wakeAt);
    if (file.hasResults) continue;
    if (file.wakeAt <= performance.now()) {
      file.timeIsUp();
    } else if (file.wakeAt === Infinity && !hasWorkLeft()) {
      const place = file.here();
      file.reportStray(neverSettled(file.phase === Phase.Collection ? "A describe() callback" : "A test or hook with no timeout", file.path));
      if (place.scope === null && place.step === null) return;
    }
  }
}

function runFile(path: string, isFirst: boolean, isLast: boolean, preloads: string[]): void {
  summary.files++;
  enterFile();
  for (let run = 0; run < settings.repeat; run++) {
    const nextSharesGlobal = !isolation.isOn || isolation.sharesGlobal || run + 1 < settings.repeat;
    if (run > 0) E.call1(E.getV(builtin("internal/test"), "forgetModule"), undefined, path);
    const file = new TestFile(path, isFirst, isLast);
    current.file = file;
    beginFile(relative(path), run);
    setMainPath(path);
    if (isolation.sharesGlobal) renewArguments();
    runner.isLoadingPreload = true;
    if (flavor.isVitest) defineGlobalsOfVitest();
    const failed = (isolation.isOn ? preloads.slice() : preloads.splice(0)).map(load).find(p => p.state === State.Rejected);
    runner.isLoadingPreload = false;
    flavor.didPreload();
    const loaded = failed ?? loadAndPatch(path);
    const hasFailed = loaded.state === State.Rejected;
    if (hasFailed) file.reportStray(loaded.value);
    file.root.hasFailed = hasFailed;
    runTests(file);
    runImmediates();
    if (hasFailed) countFailure(markOf(Result.Fail) + " " + relative(path) + "\n");
    if (nextSharesGlobal) {
      for (const step of [undoMocksOfFile, unstubAllEnvs, unstubAllGlobals, stubWhatPreloadStubbed]) E.attempt(step, thrown => file.reportStray(thrown));
      forgetImports();
      helper("endFile");
    }
    undoModuleMocks(path, nextSharesGlobal);
    forgetTestersOfFile();
    settle();
    forgetPendingPatches(false);
    undoModuleMocksOfFile(nextSharesGlobal);
    current.file = null;
    if (hasFailed) break;
  }
  settings.timeoutOfFile = -1;
}

function takeOverErrors(): void {
  const stray = (name: Atom, thrown: JS, more: JS): void => {
    const file = current.file;
    if (file === null) return printThrown(thrown);
    const isTaken = E.attempt<JS>(
      () => E.call3(E.getV(builtin("internal/test"), "offer"), undefined, name, thrown, more),
      other => void file.reportStray(other),
    );
    if (isTaken === false) file.reportStray(thrown);
  };
  E.host.uncaught = thrown => (isTakenByGraph(thrown) ? undefined : stray("uncaughtException", thrown, "uncaughtException"));
  E.host.survived = thrown => (current.file === null ? printThrown(thrown) : current.file.reportStray(thrown));
  E.host.unhandled = rejected => {
    for (const promise of rejected) {
      if (promise.handled) continue;
      promise.wasReported = true;
      stray("unhandledRejection", promise.value, promise);
    }
  };
}

function run(o: Options): int {
  o.readConfig();
  configure(o);
  setLocalZone(getenv("TZ") ?? "Etc/UTC");
  keepLocalZone();
  const bun = builtin("bun");
  process.stdout.write(bold("bun test ") + dim("v" + E.toStr(E.getV(bun, "version_with_sha")).slice(1)) + "\n");
  const scanner = findFiles(o);
  const files = scanner.found.slice();
  flavor.isVitest = (o.all("--globals").at(-1) ?? o.configured("globals")) === "vitest";
  const preloads = o.list("--preload --require --import -r", "preload").map(name => resolveImport(name, here + "/."));
  takeOverErrors();
  for (let i = 0; i < files.length; i++) {
    runFile(files[i], isolation.isOn || i === 0, isolation.isOn || i === files.length - 1, preloads);
    if (!isolation.isOn || i === files.length - 1) continue;
    closeWhatFileOpened();
    leaveFile();
    for (const hooks of outermost.hooks) hooks.length = 0;
    forgetAllTesters();
  }
  writeSnapshots();
  repeatWhatMatters();
  if (files.length === 0) sayNothingWasFound(o, scanner.searched);
  else printSummary(o.all("-t --test-name-pattern --grep").at(-1) ?? "");
  say("\n");
  const ranNothing = (files.length === 0 || summary.wasAllFilteredOut) && !o.has("--pass-with-no-tests");
  return ranNothing || summary.fail > 0 || summary.errors > 0 ? 1 : 0;
}

function start(self: string, words: string[], flags: string[]): void {
  envFiles.isTest = true;
  if (getenv("DOUGH_TIER_TESTS") === "1") E.startTiers([process.cwd(), ...process.argv.slice(2)].join("\n"), true);
  installHost([self, ""].concat(words), flags);
  hangBell();
  if (E.getV(E.getV(builtin("process"), "env"), "NODE_ENV") === undefined) presetVariable("NODE_ENV", "test");
  prepareGlobal();
}

export function runTranslatedTests(self: string, words: string[], flags: string[]): void {
  runner.isOn = runner.transpiles = true;
  start(self, words, flags);
  translated.runTests!();
}

export function runTestCommand(self: string, args: string[]): never {
  "use gate";
  here = process.cwd();
  lookAtOutput();
  const o = new Options(args);
  envFiles.named = o.all("--env-file");
  envFiles.areWanted = !o.has("--no-env-file");
  start(self, o.passed, o.flags);
  const code = E.attempt(
    () => run(o),
    thrown => (printThrown(thrown), 1),
  );
  writeProfiles();
  E.writeProfile("", code & 255);
  process.exit(code);
}
