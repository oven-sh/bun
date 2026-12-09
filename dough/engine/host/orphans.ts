"use dough";
// `--no-orphans`: this process ends with its parent, and what it has started ends with it
import { Launch, setenv, sys } from "dough";
import { addedVariables } from "../../bun/sys/exact.ts";
import { isSwitchedOn } from "../../bun/sys/switches.ts";
import { readdirSync, readFileSync } from "node:fs";
import { presetVariable } from "./variables.ts";

const NAME = "BUN_FEATURE_FLAG_NO_ORPHANS";
const KILL = 9;
const CONTINUE = 18;
const STOP = 19;
const MOST = 4096;
let areForbidden = false;
let parent: i32 = 0;

function numberOf(word: string | undefined): i32 {
  return Number(word) | 0;
}

function childrenOf(parent: i32): i32[] {
  const all: i32[] = [];
  try {
    for (const task of readdirSync("/proc/" + parent + "/task", { withFileTypes: true }))
      all.push(...readFileSync("/proc/" + parent + "/task/" + task.name + "/children", "utf8").split(" ").map(numberOf));
  } catch {}
  return all.filter(child => child > 1);
}

function parentOf(child: i32): i32 {
  try {
    const stat = readFileSync("/proc/" + child + "/stat", "utf8");
    return numberOf(stat.slice(stat.lastIndexOf(")") + 2).split(" ").at(1));
  } catch {
    return 0;
  }
}

/** Each is stopped first, so that it starts no other meanwhile. */
function killDescendants(): void {
  const found = [sys.processNumber() | 0];
  for (let i = 0; i < found.length && found.length <= MOST; i++) {
    for (const child of childrenOf(found[i])) {
      if (sys.kill(child, STOP) !== 0) continue;
      if (parentOf(child) === found[i]) found.push(child);
      else sys.kill(child, CONTINUE);
    }
  }
  for (const each of found.slice(1).reverse()) sys.kill(each, KILL);
}

export function forbidOrphans(): void {
  if (areForbidden) return;
  areForbidden = true;
  Launch.useLastSignal(KILL);
  setenv(NAME, "1");
  addedVariables.push(NAME + "=1");
  presetVariable(NAME, "1");
  parent = sys.parentNumber() | 0;
  if (parent <= 1 || sys.endWithParent(1, KILL) !== 0 || sys.parentNumber() === parent) return;
  killDescendants();
  process.exit(129);
}

export function forbidOrphansIfWanted(): void {
  if (isSwitchedOn(NAME)) forbidOrphans();
}

/** 0 if orphans are allowed */
export const parentToEndWith = (): i32 => (areForbidden ? Math.max(parent, 1) : 0);

export function leaveNoOrphans(): void {
  if (areForbidden) killDescendants();
}
