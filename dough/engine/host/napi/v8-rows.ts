"use dough";
// The table of the functions of V8's API
import { u64 } from "dough";
import * as E from "../../index.ts";
import { JSObject } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Name } from "./shared.ts";
import { abort, Bar, Env, latestEnv } from "./env.ts";
import { peek, Word } from "./memory.ts";
import { valueIn } from "./v8-handles.ts";

export type Handler = (a: u64, b: u64, c: u64, d: u64, registers: u64) => u64;

class Row {
  constructor(
    readonly name: string,
    readonly run: Handler,
    readonly mayRunScripts: boolean,
  ) {}
}

const rows: Row[] = [];
let own: Env | null = null;
/** The addon has been called by way of this API. */
export const calls = { areOwn: false };

export function ownEnv(): Env {
  return (own ??= new Env(8));
}

/** Where an exception waits for the addon to return */
export function thrower(): Env {
  return (calls.areOwn ? null : latestEnv()) ?? ownEnv();
}

/** `names` has those that do the same. */
export function plain(names: string, run: Own<Handler>): void {
  for (const name of names.split(" ")) rows.push(new Row(name, run, false));
}

/** It answers with nothing if there is an exception. */
export function fallible(names: string, run: Own<Handler>): void {
  for (const name of names.split(" ")) rows.push(new Row(name, run, true));
}

export function namesOfV8(): string[] {
  return rows.map(row => row.name);
}

export function answerAsV8(who: u32, registers: u64): u64 {
  const row = rows[who - Name.OfV8];
  const areOwn = calls.areOwn;
  const result = E.attempt<u64>(
    () => {
      if (row.mayRunScripts && thrower().refusal(Bar.Pending | Bar.Ending) !== 0) return 0n;
      calls.areOwn &&= !row.mayRunScripts;
      return row.run(peek(registers), peek(registers, Word.Second), peek(registers, Word.Third), peek(registers, Word.Fourth), registers);
    },
    thrown => ((calls.areOwn = areOwn), thrower().caught(thrown), 0n),
  );
  calls.areOwn = areOwn;
  return result;
}

export function misuse(message: string): never {
  abort(message);
  throw null;
}

export const truth = (yes: boolean): u64 => (yes ? 1n : 0n);
export const just = (yes: boolean): u64 => (yes ? 0x101n : 1n);
export const integer = (n: i32): u64 => u64(n >>> 0);

export function objectIn(slot: u64): JSObject {
  const v = valueIn(slot);
  return v instanceof JSObject ? v : misuse("v8::Object is not an object");
}

export function textIn(slot: u64): string {
  const v = valueIn(slot);
  return typeof v === "string" ? v : misuse("v8::String is not a string");
}

export function listAt(slots: u64, count: u32): JS[] {
  const all: JS[] = [];
  for (let i = 0; i < count; i++) all.push(valueIn(peek(slots, i * 8)));
  return all;
}
