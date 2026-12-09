"use dough";
import { economize, getenv, hasTools, inAHurry, inOneGo, isolate, isWithThreads, makePattern } from "dough";
import { statSync } from "node:fs";
import { workers } from "../../engine/host/lines.ts";
import { runOnce, runUntil, turnUntil, withoutScripts } from "../../engine/host/loop.ts";
import { handleSignal, lookForSignals, numberOfSignals, restartBy } from "../../engine/host/signals.ts";
import { Program, translated, Untranslated } from "../../engine/host/translated.ts";
import { toObject } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { carryFiles, flushOutput, prepareLibraries, runCommand, runRepl, runTests, runWatched, watchFile } from "../src/all.ts";
import { scriptBegin, scriptExports, scriptMatches, scriptResolve, testExports } from "../src/all.ts";
import described from "../src/bindings.txt" with { type: "text" };
import { unreachable } from "./core.ts";
import { countBuilds } from "../sys/depth.ts";
import { type Errand, preloaded, Solitude } from "../sys/preloaded.ts";
import { sharing } from "../sys/sharing.ts";
import { signals } from "./calls.ts";
import "./holding.ts";
import { unseen } from "./polling.ts";
import { withQuickWays } from "./quick.ts";
import { begin, bindings, first, guarded, hasScripts, later, matching, value } from "./script.ts";
import { events } from "./system.ts";
import { aloneIfPossible, shareItems } from "./threads.ts";
import { turnAmongThreads, turnAmongThreadsUntil } from "./turning.ts";
import "./runner.ts";
import { unshelved } from "./shelves.ts";
import "./values.ts";
import worker from "./worker.ts" with { type: "file" };
import { forgetDecoders } from "./zlib.ts";

class WithoutThreads extends Solitude {
  seek(run: Errand): void {
    try {
      aloneIfPossible(() => run(this));
    } catch {
      unreachable();
    }
  }
}

preloaded.solitude = new WithoutThreads();
workers.start = () => isolate(worker);
workers.makePattern = () => makePattern(worker);
events.runOnce = () => unseen(() => (isWithThreads() ? turnAmongThreads(0) : hasScripts() ? runOnce() : withoutScripts(runOnce)));
events.runSoon = later;
sharing.each = shareItems;
events.runUntil = isDone => unseen(() => (isWithThreads() ? turnAmongThreadsUntil(isDone) : hasScripts() ? runUntil(isDone) : withoutScripts(() => turnUntil(isDone))));
bindings.described = described;
signals.number = numberOfSignals;
signals.look = lookForSignals;
signals.restartBy = run => restartBy(run);
signals.handle = (signal, handler) => handleSignal(signal, handler);
first.call = () => scriptBegin();
translated.exports = () => withQuickWays(toObject(scriptExports() as JS));
translated.resolve = (name, from, asker) => (translated.owed !== undefined && begin(), value(guarded(() => scriptResolve(name, from, asker))));
translated.runTests = () => runTests();
translated.runRepl = () => runRepl();
translated.runWatched = () => runWatched();
translated.watch = path => watchFile(path);
translated.flush = () => flushOutput();
translated.carry = () => carryFiles();
translated.prepare = () => (unshelved(prepareLibraries), forgetDecoders());
matching.holds = (it, other) => (translated.owed !== undefined && begin(), guarded(() => scriptMatches(it, other))) === true;
translated.forTests = () => testExports() as JS;
const MANAGE = ["why", "outdated", "audit", "dedupe", "prune", "patch", "patch-commit", "link", "list"];
const READ_LOCKFILE = ["ls", "list", "licenses", "untrusted", "trust", "hash", "hash-string", "hash-print", "why", "scan"];

function sizeOf(path: string): number {
  try {
    return statSync(path, { throwIfNoEntry: false })?.size ?? 0;
  } catch {
    return 0;
  }
}

translated.command = () => {
  "use alone";
  if (!hasTools() && (getenv("BUN_BE_BUN") ?? "") !== "" && !["-v", "--version", "--revision"].includes(process.argv.at(2) ?? "")) {
    console.error("error: BUN_BE_BUN is set, but this executable doesn't include the Bun command line. Run bun instead.");
    process.exit(70);
  }
  try {
    const words = process.argv.slice(2).filter(it => !it.startsWith("-")), command = words.at(0) ?? "", next = words.at(1) ?? "";
    const installs = ["install", "i", "add", "a", "remove", "rm", "update", "ci"].includes(command);
    if (command === "build") countBuilds(1);
    const atFirst: u32 = command === "build" ? 1 << 30 : installs ? 1 << 23 : command === "check" ? 1 << 26 : 0;
    if (["check", "lint", "fmt"].includes(command)) economize(6);
    const run = (): void => inOneGo(atFirst, () => runCommand());
    if (installs) inAHurry(sizeOf("bun.lock") > 32768 || sizeOf("package.json") > 1500, run);
    else if (command === "pm" && ["diff", "pack", "migrate"].includes(next)) inAHurry(true, run);
    else if (command === "pm" ? READ_LOCKFILE.includes(next) : MANAGE.includes(command)) inAHurry(sizeOf("bun.lock") > 32768, run);
    else if (["pm", "info", "publish", "unlink"].includes(command)) inAHurry(false, run);
    else run();
    return null;
  } catch (e) {
    if (e instanceof Program) return e;
    if (e instanceof Untranslated) return null;
    flushOutput();
    console.error("error: " + (e instanceof Error ? e.message : "The command has failed"));
    process.exit(1);
  }
};
