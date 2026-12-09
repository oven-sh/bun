"use dough";
import { readBackScripts } from "./aot-books.ts";
// usage: test262 <root of test262> <file with one job a line: path|mode|includes|phase|error>
import { alsoShared, collectGarbage, getenv, isolate, isolated, sharedBytes } from "dough";
import type { Port } from "dough";
import { readFileSync } from "node:fs";
import * as E from "./index.ts";
import { JSObject, realm } from "./index.ts";
import type { JS } from "./index.ts";
import { installShell, runTimers, show } from "./shell.ts";
import agentModule from "./test262-agent.ts" with { type: "file" };
import { newAgent } from "./test262-agent.ts";
import type { FromAgent, ToAgent } from "./test262-agent.ts";

if (getenv("DOUGH_READ_BACK") !== undefined) readBackScripts();

const printed: string[] = [];

function inRealm(r: E.Realm, body: () => JS): JS {
  const before = realm;
  E.setRealm(r);
  try {
    return body();
  } finally {
    E.setRealm(before);
  }
}

const reports = new Map<int, string>();
let reported = 0;
let turns: Uint8Array = new Uint8Array(0);

class Agent {
  private readonly port: Port<ToAgent, FromAgent> = isolate(agentModule);

  send(script: string, bytes: Own<Uint8Array>, most: E.SizeOrAll, id: number): void {
    this.port.send({ script, bytes, most, id });
  }

  /** Until it says that something has arrived. */
  listen(waits: boolean): void {
    for (let m = waits ? this.port.receive() : this.port.poll(); m !== null; m = waits ? this.port.receive() : this.port.poll()) {
      if (m.turn < 0) return;
      reports.set(m.turn, m.text);
    }
  }
}
const agents: Agent[] = [];

function installAgent(host: JSObject): void {
  const agent = newAgent(host);
  E.method(agent, "start", 1, (self, args) => {
    if (agents.length === 0) turns = sharedBytes(4);
    const started = new Agent();
    agents.push(started);
    started.send(E.toStr(args.at(0)), alsoShared(turns), -1, 0);
    started.listen(true);
    return undefined;
  });
  E.method(agent, "broadcast", 2, (self, args) => {
    const block = (args.at(0) as E.BufferObject).block;
    for (const a of agents) a.send("", block.share(), block.maxByteLength, E.toInt32(args.at(1)));
    for (const a of agents) a.listen(true);
    return undefined;
  });
  E.method(agent, "getReport", 0, () => {
    for (const a of agents) a.listen(false);
    return reports.has(reported) ? reports.get(reported++) : null;
  });
}

function installHost(): JSObject {
  const home = realm;
  const host = E.namespace("$262");
  host.append("global", home.global, E.P.All);
  E.method(host, "createRealm", 0, () => {
    const made = new E.Realm();
    E.installBuiltins(made);
    return inRealm(made, installHost);
  });
  E.method(host, "evalScript", 1, (self, args) => E.evaluateScript(E.toStr(args.at(0)), "evalScript"));
  E.method(host, "gc", 0, () => void collectGarbage());
  E.method(host, "detachArrayBuffer", 1, (self, args) => {
    E.detachBuffer(args.at(0));
    return null;
  });
  const dda = E.newNative("", 0, () => null);
  E.makeDocumentAll(dda);
  host.append("IsHTMLDDA", dda, E.P.All);
  installAgent(host);
  return host;
}

function fail(why: string): never {
  console.log("FAILED " + why.replaceAll("\n", " ").slice(0, 300));
  process.exit(1);
}

function nameOfError(thrown: JS): string {
  return E.attempt(
    () => E.toStr(E.getV(E.getV(thrown, "constructor"), "name")),
    () => "",
  );
}

function runJob(root: string, path: string, mode: string, includes: string, phase: string, error: string): void {
  let reached = "parse";
  let thrown: JS = undefined;
  let threw = false;
  const failed = (reason: JS): void => {
    thrown = reason;
    threw = true;
  };
  for (const name of includes.split(",")) {
    if (name === "") continue;
    E.attempt(
      () => void E.evaluateScript(readFileSync(root + "/harness/" + name, "utf8"), root + "/harness/" + name),
      reason => fail("in " + name + ": " + show(reason)),
    );
  }
  E.attempt(() => {
    if (!mode.startsWith("module")) {
      const text = (mode.startsWith("strict") ? '"use strict";\n' : "") + readFileSync(path, "utf8");
      E.checkScript(text, path);
      reached = "runtime";
      E.evaluateScript(text, path);
      return;
    }
    const m = E.moduleAt(path, "");
    reached = "resolution";
    m.load();
    m.link();
    reached = "runtime";
    m.evaluate().whenSettled(() => {}, failed);
  }, failed);
  E.attempt(() => runTimers(() => printed.length > 0), failed);
  if (phase !== "") {
    if (!threw) fail("expected " + error + " at " + phase);
    if (reached !== phase || nameOfError(thrown) !== error) fail("expected " + error + " at " + phase + ", got at " + reached + ": " + show(thrown));
  } else if (threw) {
    fail(show(thrown));
  } else if (mode.endsWith("async") && !printed.includes("Test262:AsyncTestComplete")) {
    fail(printed.length === 0 ? "did not complete" : printed.join(" "));
  }
}

const root = process.argv[2];
const patience = Number(getenv("PATIENCE") ?? 10) & 255;
E.installBuiltins(realm);
installShell();
installHost();
realm.global.setProp(
  "print",
  E.newNative("print", 1, (self, args) => void printed.push(show(args.at(0)))),
);
for (const name of ["assert.js", "sta.js"]) {
  E.attempt(
    () => void E.evaluateScript(readFileSync(root + "/harness/" + name, "utf8"), root + "/harness/" + name),
    reason => fail("in " + name + ": " + show(reason)),
  );
}
let count = 0;
for (const line of readFileSync(process.argv[3], "utf8").split("\n")) {
  if (line === "") continue;
  const [path, mode, includes, phase, error] = line.split("|");
  const status = isolated(patience, () => {
    E.helping.isAllowed = true;
    E.loadPreparedAfter(1 + (count % 23));
    runJob(root, root + "/test/" + path, mode, includes, phase, error);
    E.writeProfile("." + count);
  });
  count++;
  console.log("DONE " + status + " " + path + " " + mode);
}
