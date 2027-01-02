// The tables of the prelude that the compiler fills for each program in parts.

import { isBuiltin } from "node:module";
import { propertiesIn } from "../library";
import { statedModules, type ProgramText } from "../text";
import { isOfPrelude } from "./outline";
import type { Needs, Order } from "./prelude";

/** The linker has use for these values of the prelude, whatever the parts need. */
export const PROTOTYPES = [
  ...["Object", "Function", "Array", "String"].map(name => `${name}.prototype`),
  ...[0, 1, 2, 3].map(n => `FUNCTION_PROTOTYPES[${n}]`),
  ...[2, 3].map(n => `FUNCTION_PROTOTYPES[${n}].prototype`),
];

const NAMESPACES = [/__module\("([^"]+)"\)\.__namespace/g, /import\("(?<!\wimport..)([\w:/-]+)"/g];
/** The modules that a program imports as a whole. */
export function namespacesIn(text: ProgramText, system: Order["system"]) {
  const imported = new Set(text.hasSystem ? NAMESPACES.flatMap(pattern => text.all(pattern)) : []);
  // Here "bun:main" is the compiler, which would wait for itself.
  return [...imported]
    .filter(
      name =>
        (isBuiltin(name) || system!.modules.includes(`thirdparty:${name}`)) && name !== "bun" && name !== "bun:main",
    )
    .sort();
}
/** That also makes the lazy members of the module. */
export async function exportsOf(module: string) {
  const names = Object.getOwnPropertyNames(await import(module));
  const isFunction = (name: string) =>
    typeof Object.getOwnPropertyDescriptor(require(module), name)?.value === "function";
  return { names, functions: names.filter(isFunction) };
}
export type Exports = Awaited<ReturnType<typeof exportsOf>>;

export const TABLES = [
  "MODULES",
  "IMPORTS",
  "SYSTEM_MODULES",
  "EXPORTS",
  "IS_IMPORTED",
  "PROGRAM",
  "MENTIONED",
  "PROPERTY_RANGES",
] as const;
interface Sources {
  mentions: Record<string, boolean>;
  standInOf(module: string): unknown;
  exportsOf(module: string): Exports;
  rangesOf(property: string): number[] | undefined;
  listOf(values: unknown[]): unknown;
}
/** Later entries replace earlier ones. */
export function* entriesOfTables(
  text: ProgramText,
  { script, system }: Order,
  needs: Needs,
  sources: Sources,
): Generator<[table: (typeof TABLES)[number], key: string, value: unknown]> {
  const [modules, members] = [new Set(needs.modules), [...needs.members]];
  for (const id of system?.modules ?? [])
    for (const name of [id.replace("thirdparty:", ""), id.replace(/node:|thirdparty:/, "")]) {
      yield ["SYSTEM_MODULES", name, id];
      modules.delete(name);
    }
  // See isLoadedLate in library.js.
  const isLoadedLate = (name: string) =>
    name.endsWith("_tls_wrap") && !text.own.has(/[=(]__module\("(node:)?_tls_wrap"/);
  for (const name of modules) if (!isLoadedLate(name)) yield ["MODULES", name, sources.standInOf(name)];
  const stated = new Set(system && text.own.all(/=__module\("([^"]+)"/g));
  // Some have several names, as node:path.
  const objects = [...stated.intersection(modules)].map(name => sources.standInOf(name));
  for (const name of [...stated, ...[...modules].filter(name => objects.includes(sources.standInOf(name)))])
    yield ["IS_IMPORTED", name.replace("node:", ""), true];
  for (const module of namespacesIn(text, system)) {
    const { names, functions } = sources.exportsOf(module);
    yield ["EXPORTS", module.replace("node:", ""), names.join(" ")];
    for (const name of (modules.has(module) || isOfPrelude(module)) && !module.endsWith("process") ? functions : [])
      members.push([module, name]);
  }
  for (const [name, all] of Map.groupBy(members, ([, name]) => name))
    yield ["IMPORTS", name, sources.listOf(all.map(([module]) => sources.standInOf(module)))];
  yield ["PROGRAM", "script", script];
  yield ["PROGRAM", "encodedScript", encodeURI(script)];
  if (!system) yield ["PROGRAM", "statedModules", ` ${statedModules(text)} `];
  for (const what in sources.mentions) if (sources.mentions[what]) yield ["MENTIONED", what, true];
  for (const property of propertiesIn(text)) {
    const ranges = sources.rangesOf(property);
    if (ranges) yield ["PROPERTY_RANGES", property, String.fromCharCode(...ranges.flatMap(c => [c, c >> 16]))];
  }
}
