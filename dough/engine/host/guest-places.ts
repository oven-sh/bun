"use dough";
import { excused, getenv, Path, readCarried, sleep, sys } from "dough";
import { closeSync, existsSync, fsyncSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { Lines } from "../../bun/net/lines.ts";
import { makeAll, removeAll } from "../../bun/sys/disk.ts";
import { identityOf } from "../../compiler/identity.ts";
import * as E from "../index.ts";
import { safePlace } from "../tier-places.ts";
import { run, self } from "./rehearsals.ts";
import { readText, realPath } from "./resolve.ts";
import { dirname } from "./system.ts";
import { compilers } from "./translated.ts";

// Where the library and what has been compiled are kept. See guests.ts.

export const RESULTS = [".so", ".exe", ".sketch", ".about"];
const IN_IMAGE = "lib nucleus engine/guest.ts dough.ts dough.d.ts dough-foreign.ts dough-isolate.ts dough-system.c dough-system.ts dough-worker.ts simd.ts".split(" ");

/** An image of an executable with the compilers needs nothing beside it. */
export const packed = { description: "" as string, names: [] as string[], ends: [] as int[], bytes: new Uint8Array(0) };

function rootIn(description: string | null): string | null {
  return description?.split("\n").find(each => each.startsWith("root="))?.slice(5) ?? null;
}

/** The library stands in for the index of the engine. */
function importsOf(name: string, text: string): string[] {
  const resolved = (to: string): string => [...name.split("/").slice(0, -1 - (to.split("../").length - 1)), to.replaceAll("../", "").replace("./", "")].join("/");
  return text.split(' from "').slice(1).map(rest => rest.slice(0, rest.indexOf('"'))).filter(to => to.startsWith(".")).map(resolved).filter(path => path !== "engine/index.ts");
}

function pack(): void {
  const path = self() + ".abi", description = compilers.has("dough") && existsSync(path) ? readFileSync(path, "utf8") : null, from = rootIn(description);
  if (description === null || from === null) return;
  const left = IN_IMAGE.slice(), all: Uint8Array[] = [];
  for (let name = left.pop(); name !== undefined; name = left.pop()) {
    if (packed.names.includes(name) || !existsSync(from + "/" + name)) continue;
    if (statSync(from + "/" + name, { throwIfNoEntry: true })!.isDirectory()) {
      for (const e of readdirSync(from + "/" + name, { withFileTypes: true })) left.push(name + "/" + e.name);
      continue;
    }
    all.push(readFileSync(from + "/" + name));
    if (name.includes("/") && name !== "engine/guest.ts") left.push(...importsOf(name, readFileSync(from + "/" + name, "utf8")));
    packed.names.push(name);
    packed.ends.push((packed.ends.at(-1) ?? 0) + all.at(-1)!.length);
  }
  packed.bytes = new Uint8Array(packed.ends.at(-1)!);
  all.forEach((bytes, i) => packed.bytes.set(bytes, packed.ends[i] - bytes.length));
  packed.description = description.replace("root=" + from, "root=");
}
if (E.isForAll) E.beforeImage(() => void (excused(pack), (described = root = undefined)));

function unpack(into: string): boolean {
  if (packed.description === "") return false;
  const work = unlike(into);
  try {
    packed.names.forEach((name, i) => {
      makeAll(dirname(work + "/" + name), 0o700);
      writeFileSync(work + "/" + name, packed.bytes.subarray(i === 0 ? 0 : packed.ends[i - 1], packed.ends[i]));
    });
    for (const name of packed.names) settle(work + "/" + name);
    writeFileSync(work + "/abi", packed.description.replace("root=", "root=" + into));
    renameSync(work, into);
  } catch {
    removeAll(work);
  }
  return existsSync(into);
}

const UNPACK = "unpack-dough";
compilers.set(UNPACK, args => (unpack(args[0]) ? 0 : 1));

export function pathOfGuests(): string | null {
  const home = getenv("HOME"), caches = getenv("XDG_CACHE_HOME") ?? (home === undefined ? null : home + "/.cache");
  return getenv("DOUGH_CACHE") ?? (caches === null ? null : caches + "/dough");
}

/** What is there is executed, so nobody else may write to it. */
export function placeOfGuests(): string | null {
  const path = pathOfGuests();
  if (path === null || makeAll(path, 0o700) < 0) return null;
  return safePlace(path) || null;
}

let described: string | null | undefined;

export function descriptionOfHost(): string | null {
  if (described !== undefined) return described;
  if (packed.description === "" && existsSync(self() + ".abi")) return (described = self() + ".abi");
  const place = placeOfGuests(), into = place + "/" + E.digest(E.stampOf(self()));
  if (place === null || !compilers.has("dough") || isCompiledProgram()) return (described = null);
  // This process has not started from the image.
  if (packed.description === "" && !existsSync(into)) run([self(), UNPACK, into], "/dev/null", []);
  return (described = existsSync(into) || unpack(into) ? into + "/abi" : null);
}

let root: string | null | undefined;

/** Where the library is. */
export function rootOfDough(): string | null {
  if (root !== undefined) return root;
  const path = getenv("DOUGH_ROOT") === undefined ? descriptionOfHost() : null;
  return (root = getenv("DOUGH_ROOT") ?? (path === null ? null : rootIn(readText(path))));
}

/** To start it again does not start a compiler. */
export function isCompiledProgram(): boolean {
  return readCarried(0, new Uint8Array(0)) > 0 && getenv("BUN_BE_BUN") !== "1";
}

/** `name` says where the result is, which nobody changes. It begins with a line for each file that has been read and each link, with the digest of what was found. */
export function lastMade(name: string): string | null {
  const it = dirname(name) + "/" + readText(name), lines = readText(it + ".about")?.split("\n");
  if (lines === undefined) return null;
  const unpacked = dirname(name) + "/" + E.digest(E.stampOf(self())) + "/";
  for (const line of lines) {
    const isRead = line.startsWith("read "), space = line.indexOf(" ", 5), path = line.slice(space + 1);
    if (!isRead && !line.startsWith("real ")) break;
    if (!path.startsWith(unpacked) && identityOf(isRead ? (readText(path) ?? "") : realPath(path)) !== line.slice(5, space)) return null;
  }
  return it;
}

export function unlike(name: string): string {
  return name + "." + E.digest(sys.processNumber() + " " + Date.now() + " " + Math.random());
}

export function settle(path: string): void {
  const fd = openSync(path, 0o2000000);
  fsyncSync(fd);
  closeSync(fd);
}

export function discard(it: string, ends: string[]): void {
  for (const end of ends) if (existsSync(it + end)) unlinkSync(it + end);
}

/** One of `count`, which is taken while it is open */
export function placeAmong(kind: string, count: int, looks: int): Lines {
  for (let look = 0; look < looks * count; look++) {
    const opened = sys.open(-100, Path.of(kind + (look % count))!, 0o2000102, 0o600);
    if (typeof opened === "number") break;
    if (sys.lockWhole(opened, 6) === 0) return new Lines(opened);
    opened[Symbol.dispose]();
    if (looks > 1) sleep(100);
  }
  return new Lines(null);
}

export function isForsaken(path: string): boolean {
  const opened = sys.open(-100, Path.of(path)!, 0o2000000, 0);
  if (typeof opened === "number") return false;
  using file = opened;
  return sys.lockWhole(file, 6) === 0;
}

/** What has not been used for a month */
export function sweep(place: string): void {
  for (const { name } of getenv("DOUGH_CACHE") === undefined ? readdirSync(place, { withFileTypes: true }) : []) {
    const path = place + "/" + name, used = [path + "/abi", path.endsWith(".sketch") ? path.slice(0, -6) + "so" : path, path].map(each => statSync(each, { throwIfNoEntry: false })).find(it => it !== undefined);
    if (used !== undefined && Date.now() - Math.max(used.atimeMs, used.mtimeMs) > 30 * 86400e3) removeAll(path);
  }
}
