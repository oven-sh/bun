// What the runtime in this build of Bun says about itself. See static_tier/layout.h.

import { HOME, TARGET } from "./home";

const { stdout } = Bun.spawnSync([TARGET, "--static-tier", "--describe"]);
const lines = `${stdout}`.split("\n").map(line => line.split(" "));
const rows = (kind: string) => lines.filter(words => words[0] === kind);

export const RUNTIME: Record<string, number> = Object.fromEntries(rows("constant").map(([, name, n]) => [name, +n]));
/** The program is for stress.h, so it leaves each free to the runtime. */
export const IS_FOR_STRESS = TARGET !== HOME.bun;
/** Moves the base of a load or a store to 0xffffff00... if the sanitizer forbids the access. "line" adds an operation. */
export const sanitized =
  IS_FOR_STRESS &&
  !!RUNTIME.SHADOW &&
  (<T>(base: T, offset: string | number, line: (...words: (T | string | number)[]) => T) => {
    const index = line("ZShr", line("Add", base, line("Const", "i", offset)), line("Const", "w", 3));
    const shadow = line("Load8Z", line("Add", index, line("Const", "i", RUNTIME.SHADOW)), 0, 0);
    const isForbidden = line("ZExt32", line("ZShr", shadow, line("Const", "w", 7)));
    return line("Sub", base, line("Shl", isForbidden, line("Const", "w", 40)));
  });
/** See checkout.ts. */
export const HASH_OF_SOURCES = rows("sources")[0]?.[1];
export const PROGRAM_FIELDS = rows("field").map(([, name]) => name);
export const FUNCTIONS = new Map(
  rows("function").map(([, name, [result, ...params], effects, ...addresses], index) => [
    name,
    { index, result, params, effects, addresses: addresses.map(Number) },
  ]),
);
/** The numbers of the functions in static_tier/natives. */
export const SYSTEM_NATIVES = new Map(rows("native").map(([, name, n]) => [name, +n]));
export const NATIVE_RESULTS = new Map(rows("native").map(([, , n, kind]) => [+n, kind]));
if (SYSTEM_NATIVES.size < rows("native").length) throw new Error("two native functions have the same name");
const spelled = (code: string) => code.replace("#", ".prototype.");
/** By the function of the prelude. */
export const SHORTCUTS = new Map(
  rows("shortcut").flatMap(([, name, ...codes]) => codes.map(code => [spelled(code), name])),
);
export const PART_LINKS = rows("link").map(([, ...words]) => spelled(words.join(" ")));
if (!FUNCTIONS.size) {
  console.error(
    `error: ${TARGET} has no static tier. That takes a recent Bun for Linux with glibc, not a hardened one.`,
  );
  process.exit(1);
}
