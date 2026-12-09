"use dough";
// `bun test --isolate`
import { isSwitchedOn } from "../sys/switches.ts";
import { resetLocalZone } from "../../engine/builtins/date-zone.ts";
import { clock } from "../../engine/builtins/date.ts";
import { binding, builtin, noteTests, renewGlobal } from "../../engine/host/builtins.ts";
import { cacheOf, changed } from "../../engine/host/commonjs.ts";
import { changeDirectory } from "../../engine/host/files.ts";
import { importInto, testFile } from "../../engine/host/graphs.ts";
import { program } from "../../engine/host/loader.ts";
import { cancelTimers, haste, settle } from "../../engine/host/loop.ts";
import { aliases } from "../../engine/host/resolve.ts";
import { plugins, resolveByPlugins } from "../../engine/host/resolving.ts";
import { resetLimit } from "../../engine/host/limits.ts";
import * as E from "../../engine/index.ts";
import { JSPromise, P, realm } from "../../engine/index.ts";
import { putDirect } from "./direct.ts";
import { Snapshot } from "./globals.ts";
import { ImportMetaEnv } from "./import-meta-env.ts";
import { forgetEvicted } from "./module-eviction.ts";
import { forgetMocks } from "./module-mock.ts";
import { forgetAllAboutLoads } from "./module-turns.ts";
import { flavor, keeping, rewriteFiles } from "./rewriting.ts";
import { ownEnvironment } from "./vi-utils.ts";

export const isolation = { isOn: false, sharesGlobal: false };
let directory = "";
let snapshot: Snapshot | null = null;

/** What differs in tests, also in their workers */
export function prepareForTests(): void {
  "use gate";
  program.newEnv = () => new ImportMetaEnv(E.toObject(builtin("process")), ownEnvironment());
  aliases.set("@jest/globals", "bun:test").set("vitest", "bun:test/vitest");
  E.toObject(realm.global.getProp("console")).delete("timeStamp");
  noteTests();
}

/** What tests need of each global object */
export function prepareGlobal(): void {
  prepareForTests();
  haste.isOn = true;
  builtin("bun:test");
  rewriteFiles();
}

export function enterFile(): void {
  if (!isolation.isOn) return;
  keeping.isOn = !isSwitchedOn("BUN_FEATURE_FLAG_DISABLE_ISOLATION_SOURCE_CACHE");
  directory = process.cwd();
  if (!isolation.sharesGlobal) return testFile.moveIn();
  if (testFile.graph !== null) return;
  E.staying.realm = realm;
  if (snapshot === null) snapshot = new Snapshot();
  else snapshot.restore();
  testFile.enterGraph();
  if (changed.module !== null) putDirect(changed.module, "_cache", cacheOf(testFile.space), P.All);
}

export function renewArguments(): void {
  const all = E.listFrom(binding().getProp("argv"));
  all[1] = program.path;
  const argv = E.arrayOf(all);
  putDirect(E.toObject(builtin("process")), "argv", argv, P.All);
  putDirect(E.toObject(builtin("bun")), "argv", argv, P.Writable | P.Enumerable);
}

export function importEntry(path: string, isPreload: boolean): JSPromise {
  flavor.willLoad(path);
  if (testFile.graph !== null) return importInto(testFile.graph, path, !isPreload);
  const promise = E.newPromise();
  const begin = (key: string): void => E.importInto(testFile.space, key, "", E.Phase.Evaluation, promise, null);
  E.attempt(
    () => begin(isPreload ? path : resolveByPlugins(path)),
    reason => promise.reject(reason),
  );
  return promise;
}

/** Handlers hear of it. */
export function closeWhatFileOpened(): void {
  settle();
  testFile.clearOut();
  E.attempt(
    () => changeDirectory(directory),
    () => {},
  );
  settle();
}

let realmsSeen = 1;

function leaveSharedGlobal(): void {
  if (plugins.hooks !== null) E.invoke0(plugins.hooks, "forgetAll");
  if (realmsSeen === E.realms.count) return;
  realmsSeen = E.realms.count;
  E.letGoOfPassing();
  E.forgetWhatIsCached();
}

export function leaveFile(): void {
  const era = E.beginEra(!isolation.sharesGlobal);
  if (isolation.sharesGlobal) realm.era = era;
  testFile.moveOut();
  cancelTimers();
  resetLocalZone();
  resetLimit();
  forgetMocks();
  forgetAllAboutLoads();
  forgetEvicted();
  program.shown.length = 0;
  if (isolation.sharesGlobal) return leaveSharedGlobal();
  clock.fixed = NaN;
  clock.of = null;
  clock.skipped = 0;
  renewGlobal();
  prepareGlobal();
}
