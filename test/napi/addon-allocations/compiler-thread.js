// BUN_JSC_logPhaseTimes=1 BUN_JSC_reportFTLCompileTimes=1 bun compiler-thread.js <rounds> <reads> [worker]
// with stderr in the file $COMPILER_LOG.
// A compiler thread reads the constant strings of the code that it compiles, and keeps them until it is done with the
// function. If the thread of the string lets go meanwhile, the compiler thread is the last one to drop the string.
// A round lends a string to such a compilation: on the main thread, or with "worker" on a Worker that ends at once,
// so that the compiler thread drops the string when the thread that lent it is gone. Prints how many rounds got that
// far, and what is on loan in the end.
const addon = require(process.env.ADDON);
const jsc = require("bun:jsc");
const fs = require("fs");
const { once } = require("events");
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");

const [rounds, reads] = process.argv.slice(2, 4).map(Number);
const onAWorker = process.argv[4] === "worker";

// The compiler threads write to stderr when a compilation begins, after each of its phases and when the last tier is
// done with a function. That is how a thread knows where a compilation is.
const log = fs.openSync(process.env.COMPILER_LOG, "r");
const chunk = Buffer.alloc(1 << 16);
let logged = "";
function readLog() {
  for (let read; (read = fs.readSync(log, chunk, 0, chunk.length, logged.length)) > 0;)
    logged += chunk.toString("latin1", 0, read);
  return logged;
}

// What the function does before it searches. A read of the table can leave the compiled code, and for each one the
// compiler keeps track of every variable. That keeps the last tier in B3, after it has read the string, for much
// longer than a collection takes or a thread takes to end. A fast build needs more reads for that. The statements
// make no strings.
const table = Array.from({ length: 256 }, (_, i) => (i * 37 + 11) & 255);
const variables = reads / 10;
let statements = "";
for (let i = 0; i < variables; i++) statements += `let v${i} = (a + ${i}) & 255;\n`;
for (let i = 0; i < reads; i++)
  statements += `v${i % variables} = table[(v${i % variables} + v${(i * 7 + 3) % variables}) & 255];\n`;
for (let i = 0; i < variables; i++) statements += `b = (b + v${i}) | 0;\n`;
const text = Buffer.alloc(200, "0123456789").toString();
const names = {};

// Lends a string and calls a function that searches for it, until the last tier is compiling the function and lets
// the collector run: it does that in B3, after it has read the string. Then the string becomes a property name.
// There is a name with that text already, so the string gets the characters of the name, and the engine keeps the
// lent ones, for threads that may still read them, until the next collection. Returns where the log says that this
// compilation began, or -1.
function compileASearchFor(lend, round) {
  const lent = lend();
  const source = `/* ${round} */ return function f(s, a, b) { ${statements} return s.replace(lent, "x").length + a + b; }`;
  const f = new Function("lent", "table", source)(lent, table);
  const from = readLog().length;
  const startOfLastTier = /compiling f#[^\n]* with FTL,/g;
  const deadline = performance.now() + 60_000;
  let started = -1;
  for (let calls = 0; performance.now() < deadline; calls += 20) {
    for (let i = 0; i < 20; i++) f(text, calls, i);
    const before = logged.length;
    if (readLog().length === before) continue;
    if (started < 0) {
      startOfLastTier.lastIndex = from;
      started = startOfLastTier.exec(logged)?.index ?? -1;
    }
    if (started < 0 || !logged.includes("[B3] ", started)) continue;
    names[Buffer.from(lent, "latin1").toString("latin1")] = round;
    if (names[lent] !== round) throw new Error("the lent string does not name the property of its text");
    // The engine also keeps the last string that was used as a name.
    names[Buffer.from("not lent").toString("latin1")] = round;
    return started;
  }
  return -1;
}

// Reads the log until the last tier is done with the function whose compilation began at `started`. The compiler
// thread writes that when it has let go of everything that it read.
function waitForTheEndOfLastTier(started) {
  const end = /Optimized f#[^\n]* using FTL with \w+ into /g;
  const deadline = performance.now() + 30_000;
  for (;;) {
    end.lastIndex = started;
    if (end.test(readLog()) || performance.now() >= deadline) return;
  }
}

// So that the last tier compiles nothing but `f`.
for (const busy of [compileASearchFor, waitForTheEndOfLastTier, readLog, fs.readSync]) jsc.noFTL(busy);

// The second string is long enough that the runtime keeps track of its characters.
const kinds = [() => addon.createExternalLatin1String(64), () => addon.createExternalUTF16String(200)];

// Lends on this thread and lets go. Not Bun.gc(true), which waits for the compilations first: this thread is done
// collecting long before the compiler thread is done compiling.
function lendToACompilation(round) {
  const started = compileASearchFor(kinds[round % kinds.length], round);
  jsc.gcAndSweep();
  return started;
}

if (!isMainThread) {
  // The script returns after this, and the thread ends while the compiler thread is still at work.
  parentPort.postMessage(lendToACompilation(workerData));
} else {
  let insideB3 = 0;
  for (let round = 0; round < rounds; round++) {
    let started;
    if (onAWorker) {
      const worker = new Worker(__filename, { argv: process.argv.slice(2, 4), workerData: round });
      [[started]] = await Promise.all([once(worker, "message"), once(worker, "exit")]);
    } else started = lendToACompilation(round);
    if (started >= 0) {
      insideB3++;
      waitForTheEndOfLastTier(started);
    }
    // Nothing takes back the string of a thread that has ended.
    if (onAWorker) continue;
    // The string goes back in a turn of the event loop, or after a collection if this thread still has it.
    for (let i = 0; i < 100 && addon.countBlocksOnLoan() > 0; i++) {
      if (i) Bun.gc(true);
      await new Promise(resolve => setImmediate(resolve));
    }
  }
  console.log(JSON.stringify({ insideB3, onLoan: addon.countBlocksOnLoan() }));
}
