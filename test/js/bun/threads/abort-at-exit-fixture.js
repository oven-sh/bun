import assert from "node:assert";
import { spawn } from "node:child_process";
import { getEventListeners } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { isMainThread, Worker } from "node:worker_threads";

const ignore = () => {};
const exit = () => process.exit(0);
const onThread = (fn, ...args) => new Thread(fn, ...args).asyncJoin();
const ofRequest = signal => new Request("data:,", { signal }).signal;
// No task runs on this thread meanwhile.
const abortElsewhere = controller => new Thread(() => controller.abort()).join();

/** It prints every signal that it gets, and makes a file of its own name. It ends after its parent. */
const script = `
  report() { echo "$0 $1"; : > "$0"; }
  trap "report TERM" TERM; trap "report USR1" USR1
  exec 3<&0; cat <&3 & : > "$0.ready"
  while kill -0 $! 2>/dev/null; do sleep 0.01; done
  [ -e "$0" ] || report nothing`;

function waitForFile(name) {
  for (const end = Date.now() + 60_000; !existsSync(name); Bun.sleepSync(1)) assert(Date.now() < end, name);
}

function startChildren(signal, killSignal, signalOfBunSpawn = signal) {
  const options = { signal, killSignal, stdio: ["pipe", "inherit", "ignore"] };
  const subprocess = Bun.spawn(["sh", "-c", script, "Bun.spawn"], { ...options, signal: signalOfBunSpawn });
  const child = spawn("sh", ["-c", script, "child_process"], options).on("error", ignore);
  waitForFile("Bun.spawn.ready");
  waitForFile("child_process.ready");
  return [child, subprocess];
}

function exitWithListener(listener) {
  const controller = new AbortController();
  const [child] = startChildren(controller.signal);
  abortElsewhere(controller);
  process.on("exit", () => listener(child, controller));
  exit();
}

/** So that a second one would be counted too. */
const waitForSignal = () => waitForFile("child_process");

function exitInListener(controller, listener = exit, killSignal) {
  startChildren(ofRequest(controller.signal), killSignal);
  controller.signal.onabort = listener;
  abortElsewhere(controller);
}

const startWorker = () => new Worker(import.meta.filename, { argv: process.argv.slice(2) });
const ofAnotherThread = () => onThread(() => new AbortController());

const cases = {
  "a listener of the signal that its Request was given exits": () => onThread(exitInListener, new AbortController()),
  "that listener is on the main thread": async () => exitInListener(await ofAnotherThread()),
  "that listener is in a Worker": async () => (isMainThread ? startWorker() : exitInListener(await ofAnotherThread())),
  "that listener throws": () =>
    onThread(exitInListener, new AbortController(), () => {
      throw new Error("fatal");
    }),
  "it has a killSignal": () => onThread(exitInListener, new AbortController(), exit, "SIGUSR1"),

  async "a listener of another Request on the same any() exits"() {
    const controller = new AbortController();
    await onThread(
      given => {
        const sibling = ofRequest(given);
        startChildren(ofRequest(given));
        sibling.onabort = exit;
        abortElsewhere(controller);
      },
      AbortSignal.any([controller.signal]),
    );
  },

  "its thread exits before it hears of the abort": () =>
    onThread(controller => {
      startChildren(controller.signal);
      abortElsewhere(controller);
      exit();
    }, new AbortController()),

  "an exit listener delivers the abort": () =>
    exitWithListener((_, controller) => (controller.abort(), waitForSignal())),
  "an exit listener kills it": () => exitWithListener(child => (child.killed || child.kill(), waitForSignal())),
  "an exit listener checks that it is alive": () => exitWithListener(child => child.kill(0)),
  "an exit listener sends it another signal": () => exitWithListener(child => child.kill("SIGCONT")),

  // Once a Worker has run out of work, process.exit() returns.
  "the abort is delivered after the exit has killed it"() {
    if (isMainThread) return startWorker().on("exit", () => assert(existsSync("delivered")));
    const controller = new AbortController();
    controller.signal.onabort = () => writeFileSync("delivered", "");
    startChildren(controller.signal).forEach(it => it.unref());
    process.on("exit", () => (abortElsewhere(controller), exit()));
    process.on("exit", () => (waitForFile("Bun.spawn"), waitForSignal(), controller.abort()));
  },

  async "another Thread exits"() {
    const [controller, state] = [new AbortController(), { go: 0 }];
    onThread(() => (startChildren(controller.signal), Atomics.wait(state, "go", 0)));
    waitForFile("Bun.spawn.ready");
    waitForFile("child_process.ready");
    await onThread(() => (controller.abort(), exit()));
  },

  "its listener has been removed"() {
    const controller = new AbortController();
    const { signal } = controller;
    startChildren(signal, undefined, null);
    signal.removeEventListener("abort", getEventListeners(signal, "abort")[0]);
    signal.onabort = ignore;
    abortElsewhere(controller);
    exit();
  },

  "a replaced kill() has spared it"() {
    startChildren(AbortSignal.abort(), undefined, null)[0].kill = () => setImmediate(exit);
  },

  "an exit listener starts it with an aborted signal": () =>
    process.on("exit", () => startChildren(AbortSignal.abort(), undefined, null)),

  "nothing is aborted": () =>
    onThread(signal => (startChildren(ofRequest(signal)), exit()), new AbortController().signal),
};

await cases[process.argv[2]]();
