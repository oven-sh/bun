// Whether a small program is worth the system library. See "Small programs" in DESIGN.md.

import { syncsExports } from "./bundle";
import { isCompiledWithProgram, isMostlyStatic } from "./library";
import { testForCode } from "./skim";
import { Snapshot } from "./snapshot";
import type { SystemLibrary } from "./system";
import { ProgramText } from "./text";

const LOADS = String.raw`(?:__module|equire\d*|import|getBuiltinModule)\("(?:node:)?`;
const LOADS_MODULE = new RegExp(String.raw`${LOADS}([\w/:]+)"`, "g");
/** Of the modules that are not mostly static, these are often loaded for a member that needs no library. */
const PARTLY_STATIC = ["node:http", "node:net", "node:timers/promises"];
/** What a program that mostly computes may well use once or never, with a listener or without. */
const OCCASIONAL = /^(node:child_process|Bun\.spawn|process\.(?!std|openStdin|send))/;
/** Without the library, the standard streams can only be written to. */
const WATCHES_OUTPUT =
  /std(?:out|err)\d*\.(?:on|once|addListener|end)\(|pipe(?:line\d*\(.{0,200}|\([\w$.]*)\bstd(?:out|err)/g;
/** Uses that the prelude leaves to the engine, of things that it has. */
const FALLS_BACK =
  /readdir(?:Sync)?\d*\([^;]{0,200}\brecursive: |(?:\bfile\d*\(.{0,200}\)|[fF]ile\d*|std(?:out|err))\.writer\(|console\.\w+\(["'`][^"'`\n]{0,200}%[joO]/g;

/** A pattern for where a class, a function, a variable or a parameter gets a name. */
const declarationOf = (name: string) =>
  String.raw`\b${name}(?![\w$])(?<=\b(?:(?:class|function\*?|var|let|const) |function[\w$ *]*\((?:[^()]{0,200}, )?)${name})`;
/** A pattern for a use of a global, other than a test of a type. The bundler renames a variable that would hide it. */
function useOfGlobal(name: string, isDeclared: boolean) {
  const prefix = String.raw`(?:global(?:This)?\.)${isDeclared ? "" : "?"}`;
  const isOperand = String.raw`(?<=(?<![\w$#]|(?<!\.\.)\.|(?:typeof|instanceof) )${prefix}${name})`;
  const isNoKey = String.raw`(?![\w$:]| = |\((?:[^()]|\([^()]{0,100}\)){0,400}\) \{)`;
  return name + isOperand + isNoKey;
}
/** A pattern for what the program may call "Bun" or "node:fs". */
function namesOf(holder: string, text: ProgramText) {
  const id = holder.replace("node:", "").replace(/^Bun$/, "bun");
  const value = String.raw`(?:${LOADS}${id}"\)|globalThis\.${holder}\b)`;
  const aliases = text.all(new RegExp(String.raw`${value}(?!\.)(?<=([\w$]+) ?= ?[\w$( ]*${value})`, "g"));
  const name = id.endsWith("promises") ? "(?:[pP]romises|fs)" : holder.split(/\W/).pop();
  const variables = aliases.map(alias => String.raw`(?<![\w$.])${RegExp.escape(alias)}`);
  return [String.raw`(?<!this\.\w*)${name}[\w$]*`, `"${id}`, ...variables].join("|");
}
/** A pattern for a use of "Bun.spawn" or "node:fs.open". To look at a prototype is none. */
function useOfMember(holder: string, key: string, text: ProgramText) {
  const word = String.raw`\b${RegExp.escape(key)}\b(?!\??\.prototype)`;
  // Only a name like "open" or "version", or that of a class of the program, is likely to be something else.
  if (holder.includes(":") && /[A-Z]/.test(key) && !text.has(`class ${key} `)) return word;
  const names = namesOf(holder, text);
  const read = String.raw`\.${word}(?<=(?:${names})(?:"\)|\.default|\?)?\.[\w$]+)`;
  return String.raw`${read}|${word}[^{}]{0,400}\} = [^;\n]{0,40}(?:${names})(?![\w$])`;
}

/** The prelude for a source, which a second question about that need not make again. */
export type Made = { snapshot?: Snapshot };

/** Whether it seems to use something that only the library has. If this is wrong, the engine does that. */
export function needsSystemLibrary(source: string, { modules, members }: SystemLibrary, made: Made = {}) {
  const [text, words, isCode] = [new ProgramText(source), new Set(source.match(/[\w$]+/g)), testForCode(source)];
  const has = (pattern: string | RegExp) =>
    source.matchAll(new RegExp(pattern, "g")).some(({ index }) => isCode(index));
  if (has(WATCHES_OUTPUT) || has(FALLS_BACK) || syncsExports(source)) return true;

  const loaded = new Set(text.all(LOADS_MODULE).map(name => (name.includes(":") ? name : `node:${name}`)));
  if (loaded.has("node:bun")) words.add("Bun");
  if (loaded.has("node:fs") && words.has("promises")) loaded.add("node:fs/promises");
  const replaced = modules.filter(id => loaded.has(id) && (isMostlyStatic(id) || !isCompiledWithProgram(id)));
  if (replaced.some(id => !isMostlyStatic(id) && !PARTLY_STATIC.includes(id))) return true;
  const exported = replaced.flatMap(id => Object.keys(require(id)).map(key => `${id}.${key}`));
  const used = [...members, ...exported].filter(path => {
    const steps = path.split(".");
    if (!steps.every(step => loaded.has(step) || words.has(step))) return false;
    const [key, holder] = steps.reverse();
    return has(holder ? useOfMember(holder, key, text) : useOfGlobal(key, has(declarationOf(key))));
  });
  // A module that seems unused is passed on.
  if (replaced.some(id => !isMostlyStatic(id) && !used.some(path => path.startsWith(`${id}.`)))) return true;
  if (!used.length) return false;

  const parts = { words, text, hasSystem: false, isShort: true };
  const snapshot = (made.snapshot ??= new Snapshot("", { mixed: true, open: true, runsNothing: true, parts }));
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

/** Whether it seems to need the library for more than child processes and signals. */
export function mayNeedItOften(source: string, library: SystemLibrary, made: Made) {
  const others = (paths: string[]) => paths.filter(path => !OCCASIONAL.test(path));
  return needsSystemLibrary(
    source,
    { ...library, modules: others(library.modules), members: others(library.members) },
    made,
  );
}
