// Ways from one thread to another through modules. harness/sharing.ts says how the programs are checked.
import { expect } from "bun:test";
import { analyze, inBothModes, lose, passed, withLog, type HeadsAndBodies } from "./harness/sharing";
import { test } from "./supported";

inBothModes("the library on a thread", flags => {
  const wide: HeadsAndBodies = {
    "a module that is patched under a computed name": [
      `import fs from "node:fs"; ((object, name) => (object[name] = note))(fs, "statSync".trim());`,
      `fs.statSync("none");`,
    ],
    "a module that untracked code is given": [
      `import fs from "node:fs"; ${lose} lose(fs).statSync = note;`,
      `fs.statSync("none");`,
    ],
    "a module that is found by name": [
      `import path from "node:path"; process.getBuiltinModule("path".trim()).join = note;`,
      `path.join();`,
    ],
    "a module that is imported later": [
      `import path from "node:path"; (await import("node:path")).default.join = note;`,
      `path.join();`,
    ],
    "an accessor on a module": [
      `import path from "node:path"; Object.defineProperty(path, "sep", { get: note });`,
      `own.push(path.sep);`,
    ],
    "an object on a module": [`import path from "node:path"; path.kept = log;`, `path.kept.push(1); // shared`],
    "a constructor that is called as a method of its module": [
      `import http from "node:http"; try { http.IncomingMessage(note); } catch {}`,
      `http.socket();`,
    ],
    "an import from a module without marks": [
      `import { create } from "node:domain"; const box = { run() {} }; create().bind(it => (it.run = note))(box);`,
      `box.run();`,
    ],
    "an import from a module that reaches other threads": [
      `import { MessageChannel } from "node:worker_threads"; const box = { run() {} };
      Object.assign(new MessageChannel(), { box }).box.run = note;`,
      `box.run();`,
    ],
    "a class that a module exports": [
      `import fs from "node:fs"; fs.Stats.prototype.isFile = note;`,
      `fs.statSync(".").isFile();`,
    ],
    "a global that is patched as an export": [
      `import { performance as same } from "node:perf_hooks"; same.now = note;`,
      `performance.now();`,
    ],
    "a global function that is changed as an export": [
      `import timers from "node:timers"; timers.setTimeout.kept = note;`,
      `setTimeout.kept();`,
    ],
    "a module that is patched as an export": [
      `import util from "node:util"; import types from "node:util/types"; util.types.isDate = note;`,
      `types.isDate();`,
    ],
    "an export that is changed as a global": [
      `import { webcrypto } from "node:crypto"; crypto.kept = log;`,
      `webcrypto.kept.push(1); // shared`,
    ],
    "the prototype of an export": [
      `import { webcrypto } from "node:crypto"; Object.getPrototypeOf(webcrypto).randomUUID = note;`,
      `crypto.randomUUID();`,
    ],
    "the value of a module": [`import path from "node:path"; path.valueOf().join = note;`, `path.join();`],
    "a patch that the library makes": [
      `import util from "node:util"; class Base { note() { note(); } } util.inherits(EventEmitter, Base);`,
      `new EventEmitter().note();`,
    ],
    "a method that is borrowed for an export": [
      `import { ok } from "node:assert"; EventEmitter.prototype.on.call(ok, "note", note);`,
      `EventEmitter.prototype.emit.call(ok, "note");`,
    ],
    "a warning of an export that has a row": [
      `import { hash } from "node:crypto"; process.removeAllListeners("warning"); process.on("warning", note);`,
      `hash("shake128", "a"); while (!log.length) await Bun.sleep(1);`,
    ],
  };
  test.each(Object.keys(wide))("shares what goes through %s", async name => {
    expect(await analyze(withLog(wide[name]), ...flags)).toMatchObject({ missed: [], run: passed });
  });
});
