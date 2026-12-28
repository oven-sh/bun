// Whether a program could tell its bundle from what Bun's loader does. Packages are written to be bundled, so only its own files count.

import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import type { Bundle, Lessons } from "../bundle";
import { contentsOf, type Contents } from "../computed";
import { nearest } from "../loader";
import { mentions, statementsOf } from "../parse";
import { awaits } from "../scope";
import { findInCode } from "../skim";
import { RESERVED } from "./bindings";
import { isMistakenForScript } from "./file";
import { PLUGIN, reach } from "./graph";
import { REFLECTS } from "./link";
import { mayExtend, missingExports } from "./missing";
import { importOrder, postorder } from "./order";
import { importsPatched, unseenPatches } from "./patches";
import { sectionsOf } from "./sections";

/** A larger program may be compiled in parts, whose outline knows the bundler's modules. Linked, it takes a tenth more memory, so only the strong signs count. */
const MAX_SMALL_BUNDLE = 1_000_000;
const MAX_LINKED_BUNDLE = 16_000_000;
/** In a large program, a larger file is taken for a bundle, which spells everything. */
const MAX_WRITTEN_FILE = 300_000;

const LOOKS_AT_LOADER =
  /\bmodule(\??\.(?!exports\b)[a-z]|\[| *[,;)\]}])|\b(mainModule|_extensions|_resolveFilename|Module\._cache)\b|\brequire\.main\b(?! *[=!]=)/;
const HIDES_REQUESTS =
  /\bcreateRequire\b|\bimport\.meta\b(?!\.(url|dir|dirname|path|file|filename|main|env)\b)|\brequire\b(?!\(["'][^"']*["']\)|\.main)|\bimport\((?!["'][^"']*["']\))|\b(eval|with) ?\(/;
/** What a bundle gets wrong even if it has one file. */
const LOOKS_AT_ITSELF =
  /\b(require\.main|mainModule)\.require\b|\brequire\.cache\[__filename|^require = |\brequire\.(cache|extensions) = /m;
const CHANGES_LOADER =
  /\b(require\.(cache|extensions)|Module\.(_cache|_extensions|_resolveFilename|prototype\.require))\b|\bimport\(.\.[\w./-]+\?/;
const SETS_GLOBALS = /(^|;) ?(import ?["'][^.]|(process\.env|global(This)?)\.\w+ ?(\?\?|\|\|)?=(?!=))/m;
const DISPOSES = /^(await )?using \w+ ?[=:]/m;
const NAMES_FILE = /["'`]\.\.?\//;
const NAMES_ENTRY = /^(?=[^]*\bimport\((?!["']))(?=[^]*\bexport\b)[^]*(\bBun\.main\b|import\.meta\.(path|url))/;

function awaitsBeforeEntry(source: string) {
  const [end, mayAwait] = [source.lastIndexOf("\n// "), mentions(source, /\bawait\b/g)];
  return mayAwait({ start: 0, end }) && statementsOf(source, 0, end).some(s => mayAwait(s) && awaits(s));
}

const formatsOf = ({ inputs }: Bun.BuildMetafile) =>
  new Map(Object.entries(inputs).map(([name, { format }]) => [resolve(name), format]));

/** A CommonJS file that requires an ES module which leads back to it. */
function reenteredScript(contents: Contents, formats: Map<string, string | undefined>) {
  const next = (path: string) => contents.get(path)?.flatMap(i => (/statement|call/.test(i.kind) ? i.file : [])) ?? [];
  const modulesOf = (path: string) =>
    formats.get(path) === "cjs" ? next(path).filter(file => formats.get(file) === "esm") : [];
  const left = new Set(postorder(contents.keys().flatMap(modulesOf), next).reverse());
  const importers = new Map<string, string[]>();
  for (const path of left) for (const file of next(path)) importers.getOrInsert(file, []).push(path);
  for (const first of left) {
    const cycle = reach([first], path => importers.get(path)?.filter(other => left.has(other)) ?? []);
    for (const path of cycle) if (left.delete(path) && modulesOf(path).some(file => cycle.has(file))) return path;
  }
}

const HOOKS_LOADER =
  /\.(?:_extensions|(?<=require\.)extensions)\[[^\]\n]+\] = |\._resolveFilename = |\.prototype\.require = /g;
/** What the program does that will not have the effect that it has in Bun. */
export function caveatsOfModules({ source, metafile }: Bundle, lessons: Lessons, isLinked: boolean) {
  const [sections, caveats] = [sectionsOf(source, metafile!), new Set<string>()];
  const shown = (path: string) => JSON.stringify(relative("", path));
  for (const { 0: hook, index } of findInCode(source, HOOKS_LOADER)) {
    const extension = /\["(.*)"\]/.exec(hook)?.[1];
    if (extension && !Object.keys(metafile!.inputs).some(name => name.endsWith(extension))) continue;
    const { path, start, end } = sections.findLast(({ start }) => start < index) ?? {};
    if (
      !path ||
      !/"(node:)?module"|module\.constructor|require\.extensions|\bModule\d*\./.test(source.slice(start, end))
    )
      continue;
    if (path.includes("/node_modules/") || (!isLinked && new Set(sections.map(s => s.path)).size > 1))
      caveats.add(`${shown(path)} hooks require(), but its hooks will not see the modules that are compiled in`);
  }
  for (const { path, name, isLate } of unseenPatches(source, metafile!, contentsOf(metafile!), lessons.entries[0]))
    if (!isLinked || !isLate)
      caveats.add(`${shown(path)} may replace ${name}, but an import by name will keep the original`);
  if (isLinked) return [...caveats];
  const contents = contentsOf(metafile!);
  const own = sections.filter(({ path }) => !path.includes("/node_modules/") && path !== lessons.entries[0]);
  for (const [n, { path, start, end }] of own.slice(0, -1).entries()) {
    const text = source.slice(start, end);
    if (!/^(?!(async )?function)(\S.*)?\bawait\b/m.test(text) || !statementsOf(text).some(awaits)) continue;
    const other = own.slice(n + 1).find(later => !importOrder(later.path, contents).includes(path));
    if (other && caveats.add(`${shown(other.path)} will wait for the top-level await of ${shown(path)}`)) break;
  }
  const script = reenteredScript(contents, formatsOf(metafile!));
  if (script) caveats.add(`${shown(script)} is in a cycle with an ES module, so an import may get its later exports`);
  for (const { index } of source.includes("require.cache[") ? findInCode(source, /delete _*require\.cache\[/g) : []) {
    const path = sections.findLast(({ start }) => start < index)?.path;
    if (path && !path.includes("/node_modules/"))
      caveats.add(`${shown(path)} deletes from require.cache, but a module that is compiled in will not run again`);
  }
  if (lessons.deferring) caveats.add(`the deferred imports of ${shown(lessons.deferring)} will run at once`);
  for (const { index } of source.includes("using ") ? findInCode(source, RegExp(DISPOSES, "gm")) : []) {
    const path = sections.findLast(({ start }) => start < index)?.path;
    if (path && path !== lessons.entries[0])
      caveats.add(`a "using" at the top level of ${shown(path)} will last until the entry has run`);
  }
  return [...caveats];
}

/** The linker renames such a variable. */
export const declaresReserved = (source: string) =>
  source.length <= MAX_SMALL_BUNDLE &&
  source
    .matchAll(/^(?:export )?(?:var|let|const|class|(?:async )?function\*?) (__\w+)/gm)
    .some(([, name]) => RESERVED.test(name));

export function showsLoader({ source, metafile }: Bundle, lessons: Lessons) {
  if (source.length > MAX_LINKED_BUNDLE) return false;
  const contents = contentsOf(metafile!);
  if (lessons.deferring) return true;
  const formats = formatsOf(metafile!);
  const own = [...contents.keys().filter(path => !path.includes("/node_modules/"))];
  const texts = own
    .filter(path => /\.[cm]?[jt]sx?$/.test(path) && existsSync(path))
    .map(path => readFileSync(path, "utf8").replace(/^[ \t]*(\/\/|\/?\*+ ).*/gm, ""));
  const isLarge = source.length > MAX_SMALL_BUNDLE;
  if (isLarge && texts.some(text => text.length > MAX_WRITTEN_FILE)) return false;
  const spells = (pattern: RegExp) => texts.some(text => pattern.test(text));
  if (Object.values(metafile!.outputs)[0].exports.includes("then") || spells(NAMES_ENTRY)) return true;
  const isMistaken = (path: string) =>
    formats.get(path) === "cjs" && existsSync(path) && isMistakenForScript(path, readFileSync(path, "utf8"));
  if (source.includes('"module.exports": () =>') && source.includes("__toCommonJS(")) return true;
  if (spells(LOOKS_AT_ITSELF) || own.some(isMistaken)) return true;
  if (unseenPatches(source, metafile!, contents, lessons.entries[0]).some(({ isLate }) => isLate)) return true;
  if (isLarge) return spells(CHANGES_LOADER) || (own.length > 1 && (spells(DISPOSES) || awaitsBeforeEntry(source)));
  if (source.includes("\nvar init_") && missingExports(source).some(({ module }) => !mayExtend(source, module)))
    return true;
  if (spells(PLUGIN) || (contents.size > 2 && awaitsBeforeEntry(source))) return true;
  if (declaresReserved(source) || importsPatched(source, metafile!) || reenteredScript(contents, formats)) return true;
  if (source.includes("__export(") && texts.some(text => REFLECTS.test(text) && /\* as \w+ from|\bimport\(/.test(text)))
    return true;
  // Bun runs a package of CommonJS before the modules that are imported ahead of it.
  const order = importOrder(lessons.entries[0], contents);
  const firstOwn = order.findIndex(path => formats.get(path) === "esm" && !path.includes("/node_modules/"));
  if (firstOwn >= 0 && firstOwn < order.findLastIndex(path => formats.get(path) === "cjs") && spells(SETS_GLOBALS))
    return true;

  const requests = own
    .flatMap(path => contents.get(path)!)
    .filter(({ name, file }) => name[0] === "." || own.includes(file));
  const hasOthers = contents.size > 1 || (lessons.contents?.size ?? 0) > 1 || spells(NAMES_FILE);
  if (hasOthers && (spells(LOOKS_AT_LOADER) || spells(HIDES_REQUESTS))) return true;
  const isOrdinary = ({ name, file, kind, type }: (typeof requests)[0]) =>
    !name.includes("?") &&
    (!type || requests.every(other => other.file !== file || other.type === type)) &&
    (kind === "import-statement"
      ? !/\.c[jt]s$/.test(file) && formats.get(file) !== "cjs"
      : kind === "require-call" && /cjs|json/.test(formats.get(file)!));
  const next = (path: string) => contents.get(path)?.map(({ file }) => file) ?? [];
  const isDropped = (name: string) => !requests.some(request => request.name === name && contents.has(request.file));
  const isUnusual = (path: string) =>
    lessons.failing.has(path) ||
    /"sideEffects":/.test(nearest("package.json", path)) ||
    (formats.get(path) === "esm" && reach(next(path), next).has(path));
  return (
    (requests.length > 0 || spells(/\b(from|import) ["']\./)) &&
    (!requests.every(isOrdinary) ||
      own.some(isUnusual) ||
      texts.flatMap(text => text.match(/(?<=^import ["'])\.[^"']+/gm) ?? []).some(isDropped) ||
      spells(/\bexport ?\*|\bwith ?\{ ?type:/) ||
      spells(DISPOSES) ||
      (source.includes("__export(") && spells(/\* as \w+ from ["']\./)) ||
      awaitsBeforeEntry(source))
  );
}
