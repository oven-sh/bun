// The part of env_loader.rs that finds the files
import { Descriptor, latin1, Path, sys } from "dough";
import { Vec8 } from "../rust/bytes.ts";
import { parseDotEnv } from "./parser.ts";
import type { Variables } from "./parser.ts";

const NON_BLOCKING = 0o4000;

function isRegular(file: Descriptor): boolean {
  const status = new BigInt64Array(18);
  return sys.describe(file, status) === 0 && (status[3] & 0o170000n) === 0o100000n;
}

function load(path: string, isExplicit: boolean, map: Variables): void {
  const made = Path.of(path);
  const opened = made === null ? -22 : sys.open(-100, made, isExplicit ? 0 : NON_BLOCKING, 0);
  if (typeof opened === "number") return;
  using file = opened;
  if (!isExplicit && !isRegular(file)) return;
  const all = new Vec8();
  const chunk = new Uint8Array(16384);
  for (let n = sys.read(file, chunk); n > 0; n = sys.read(file, chunk)) all.add(chunk.subarray(0, n));
  parseDotEnv(all.finish(), map, false, true);
}

export function loadProcess(environment: string[], areBytes: boolean = false): Variables {
  const map = new Map<string, string>();
  for (const entry of environment) {
    const bytes = areBytes ? entry : latin1(new TextEncoder().encode(entry));
    const at = bytes.indexOf("=");
    if (at !== 0 && bytes !== "") map.set(at < 0 ? bytes : bytes.slice(0, at), at < 0 ? "" : bytes.slice(at + 1));
  }
  return map;
}

/** What comes last counts. */
export function loadExplicitFiles(lists: string[], map: Variables): void {
  const paths = lists.flatMap(list => list.trim().split(",")).reverse();
  for (const path of new Set(paths)) if (path !== "") load(path, true, map);
}

export function loadDefaultFiles(isTest: boolean, map: Variables): void {
  const mode = map.get("BUN_ENV") ?? map.get("NODE_ENV");
  const suffix = isTest || mode === "test" ? "test" : mode === "production" ? "production" : "development";
  load(".env." + suffix + ".local", false, map);
  if (suffix !== "test") load(".env.local", false, map);
  load(".env." + suffix, false, map);
  load(".env", false, map);
}
