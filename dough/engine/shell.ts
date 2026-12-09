"use dough";
import { sleep } from "dough";
import { readFileSync } from "node:fs";
import { settleWaiters } from "./builtins/atomics.ts";
import * as E from "./index.ts";
import { realm } from "./index.ts";
import type { JS } from "./index.ts";

export function show(v: JS): string {
  return E.attempt(
    () => (v instanceof E.ErrorObject ? E.toStr(v) + (v.trace?.toString() ?? "") : v instanceof E.JSSymbol ? E.keyText(v) : E.toStr(v)),
    () => E.describe(v),
  );
}

export function resolvePath(specifier: string, from: string): string {
  const parts = specifier.startsWith("/") ? [""] : from.split("/").slice(0, -1);
  for (const p of specifier.split("/")) {
    if (p === "..") parts.pop();
    else if (p !== "." && p !== "") parts.push(p);
  }
  return parts.join("/");
}

function readSource(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    E.throwType("Cannot find module '" + path + "'");
  }
}

function loadModule(path: string, type: string): E.Module {
  const text = readSource(path);
  if (type === "") return E.Module.parse(new E.Source(path, text));
  if (type === "text") return E.Module.of(path, ["default"], [text]);
  if (type !== "json") E.throwType("Unsupported type of module");
  const json = realm.global.getProp("JSON");
  return E.Module.of(path, ["default"], [E.call1(E.getV(json, "parse"), json, text)]);
}

type Timer = { readonly due: number; readonly f: JS };
const timers: Timer[] = [];

export function runTimers(isDone: () => boolean): void {
  for (E.runJobs(); !isDone(); E.runJobs()) {
    const isWaiting = settleWaiters();
    const i = timers.findIndex(t => t.due <= performance.now());
    if (i >= 0) E.call0(timers.splice(i, 1)[0].f, undefined);
    else if (isWaiting || timers.length > 0) sleep(1);
    else return E.runJobs();
  }
}

export function installShell(): void {
  E.method(realm.global, "setTimeout", 2, (self, args) => void timers.push({ due: performance.now() + E.toNumber(args.at(1)), f: args.at(0) }));
  const print: E.Native = (self, args) => {
    console.log(args.toArray().map(show).join(" "));
    return undefined;
  };
  E.method(realm.global, "print", 1, print);
  E.method(E.namespace("console"), "log", 1, print);
  E.method(E.namespace("performance"), "now", 0, () => performance.now());
  E.host.resolve = resolvePath;
  E.host.load = loadModule;
}
