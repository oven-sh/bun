// Whether a small program is worth the system library. See "Small programs" in DESIGN.md.

import { isCompiledWithProgram, isMostlyStatic } from "./library";
import { Snapshot } from "./snapshot";
import type { SystemLibrary } from "./system";
import { ProgramText } from "./text";

const LOADS_MODULE = /(?:__module|equire\d*|import|getBuiltinModule)\("(?:node:)?([\w/:]+)"/g;
/** What comes before an expression, other than a test of its type. So this is no key, method or word of a sentence. */
const OPERAND = String.raw`(?:[=(,?:|&;{}[>]|\b(?:new|extends|await|return|void|else))\s*(?:global(?:This)?\.)?`;

/** A pattern for a use of "fetch", "Bun.spawn" or "node:fs.open". */
function useOf(path: string) {
  const [key, holder] = path.split(/\W/).reverse();
  if (!holder) return String.raw`\b${key}\b(?<=${OPERAND}${key})(?!:)`;
  // Only a name like "open" or "version" is likely to be another object's.
  if (path.includes(":") && /[A-Z]/.test(key)) return String.raw`\b${key}\b`;
  const name = holder === "promises" ? String.raw`(?:[pP]romises|fs)` : holder;
  const read = String.raw`\.${key}\b(?<=(?<!this\.\w*)${name}[\w$]*(?:"\)|\.default|\?)?\.${key})`;
  return String.raw`${read}|\b${key}\b[^{}]{0,400}\} = [^;\n]{0,40}${name}`;
}

/** Whether it seems to use something that only the library has. If this is wrong, the engine does that. */
export function needsSystemLibrary(source: string, { modules, members }: SystemLibrary) {
  const [text, words] = [new ProgramText(source), new Set(source.match(/[\w$]+/g))];
  const loaded = new Set(text.all(LOADS_MODULE).map(name => (name.includes(":") ? name : `node:${name}`)));
  if (modules.some(id => loaded.has(id) && !isMostlyStatic(id) && !isCompiledWithProgram(id))) return true;
  if (loaded.has("node:fs") && words.has("promises")) loaded.add("node:fs/promises");

  const exported = modules
    .filter(id => loaded.has(id) && isMostlyStatic(id))
    .flatMap(id => Object.keys(require(id)).map(key => `${id}.${key}`));
  const used = [...members, ...exported].filter(
    path => path.split(".").every(step => loaded.has(step) || words.has(step)) && text.has(new RegExp(useOf(path))),
  );
  if (!used.length) return false;

  const parts = { words, text, hasSystem: false, isShort: true };
  const snapshot = new Snapshot("", { mixed: true, open: true, runsNothing: true, parts });
  function isLeftToEngine(path: string) {
    let o = snapshot.realm;
    for (const step of path.split(".")) {
      const found = step.includes(":") ? { value: o.__module(step) } : snapshot.findProperty(o, step);
      if (!found || snapshot.stubs.has(found.get ?? found.value)) return true;
      if (found.get) break;
      o = found.value;
    }
    return false;
  }
  return used.some(isLeftToEngine);
}
