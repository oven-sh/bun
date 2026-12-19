// What a build with `--sealed` relies on. Changing one of these throws, and lint/no-changed-builtins.js finds that earlier.

import { SHORTCUTS } from "../runtime";

/** These variables, and the members that they and their prototypes have. As in runtime/open/parts.js. */
const SEALED = `Object Array String Number Boolean Symbol Math JSON Reflect Map Set WeakMap WeakSet RegExp
  Date Promise BigInt Int8Array Uint8Array Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array
  parseInt parseFloat isNaN isFinite encodeURI encodeURIComponent decodeURI decodeURIComponent`.split(/\s+/);

export const isSealed = (name: string, key?: string) =>
  SEALED.includes(name) && (!key || (key in (globalThis as any)[name] && key !== "now"));

/** Built-ins call these on objects of any kind, and proofs take a number to name an element. */
const HOOKS = /^(then|next|return|throw|exec|join|has|keys|get|set|add|toISOString|\d.*|NaN|Infinity)$/;
/**
 * The members that a program may set after all, since its text is seen to: "Date.now", and new ones such as "Array.prototype.last".
 * No proof knows anything about those, so one too many does no harm.
 */
export function unsealedIn(source: string) {
  const found = new Set(/Date\.now\s*=[^=]/.test(source) ? ["Date.now"] : []);
  for (const match of source.matchAll(/\.prototype(?:\.(\w+)\s*[?|]*=[^=]|,\s*["'](\w+)["'])/g)) {
    const [name, key] = [/\w*$/.exec(source.substring(match.index - 16, match.index))![0], match[1] ?? match[2]];
    const holder = name !== "Object" && (name === "Function" || isSealed(name)) && (globalThis as any)[name].prototype;
    if (holder && !(key in holder) && !HOOKS.test(key) && !(key in Reflect)) found.add(`${name}.prototype.${key}`);
  }
  return [...found];
}
/** Each thread is told before it lowers or proves anything. */
export let unsealed: string[];
export const unseal = (codes: string[]) => (unsealed = codes);

const STATELESS =
  /^(node:)?(async_hooks|buffer|child_process|crypto|events|fs|os|path|querystring|stream|string_decoder|url|util|zlib)\b/;
/** Whether an import leads to members that the program may replace, or to variables of the system library, which no digest covers. */
export const mayChange = (module: string, member: string) =>
  !STATELESS.test(module) ||
  /^(|__namespace|default|promises|inspect|format\w*|createHook|[gs]et[A-Z]\w*)$/.test(member);

/** What `sealedMember` gives besides shortcuts. */
export const SEALED_VALUES = [...SEALED, "Symbol.asyncIterator", "Array.prototype"];
/** Both are code of the prelude. */
export function sealedMember(holder: string, key: string) {
  if (holder === "globalThis") return SEALED.includes(key) ? key : undefined;
  const code = `${holder}.${key}`;
  if (!SEALED.includes(holder.replace(/\.prototype$/, "")) || unsealed.includes(code)) return;
  const isFixed =
    holder === "Symbol" ? /^(iterator|asyncIterator)$/.test(key) : /^(Object|Array)\.prototype$/.test(code);
  return isFixed || SHORTCUTS.has(code) ? code : undefined;
}

/** The methods of an array that only call their argument, in the order of SHORTCUT_FRAMES. */
export const WALKS = "forEach some every find findIndex findLast findLastIndex map filter flatMap".split(" ");

/** What the program has mentioned for this code of the prelude. */
export const wordsOfBuiltin = (code: string) => (SEALED.includes(code.split(".")[0]) ? code.split(".") : code);
