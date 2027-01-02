// What the bunfig.toml of the working directory says about the program's files. Bun.build and Bun.Transpiler do not read it.

import { existsSync, readFileSync } from "node:fs";

export const BUNFIG: Record<string, any> = existsSync("bunfig.toml")
  ? Bun.TOML.parse(readFileSync("bunfig.toml", "utf8"))
  : {};
/** Bun passes over a value that is no string, and takes an empty one for an empty file of JSON. */
const definesIn = (table = {}) =>
  Object.fromEntries(
    Object.entries(table).flatMap(([name, value]) => (typeof value === "string" ? [[name, value || "{}"]] : [])),
  );
export const GIVEN_DEFINES = definesIn(BUNFIG.define);
const { define: forPages, ...otherwiseForPages } = BUNFIG.serve?.static ?? {};
/** As HTMLBundle.rs has them for production. The others may be secrets of the server. */
export const PAGE_DEFINES: Record<string, string> = {
  // A browser has no "import.meta.env" to read from.
  ...Object.fromEntries(
    Object.keys(GIVEN_DEFINES).flatMap(name => (/^import\.meta\.env\.\w+$/.test(name) ? [[name, "undefined"]] : [])),
  ),
  "import.meta.env.DEV": "false",
  "import.meta.env.PROD": "true",
  "import.meta.env.MODE": '"production"',
  "import.meta.env.SSR": "false",
  "import.meta.env.STATIC": "false",
  "process.env.BUN_ENV": '"production"',
  "process.browser": "true",
  ...definesIn(forPages),
  "process.env.NODE_ENV": '"production"',
};
/** By the extension, with its dot. Bun also accepts ".MTS" for "ts". */
export const GIVEN_LOADERS = Object.fromEntries(
  Object.entries<string>(BUNFIG.loader ?? {}).map(([extension, name]) => [
    extension,
    name.toLowerCase().replace(/^\.?([cm](?=[jt]s$))?/, "") as Bun.Loader,
  ]),
);
/** The same for `bun compile`. */
export const GIVEN_FLAGS = [
  ...Object.entries(GIVEN_DEFINES).map(([name, value]) => `--define=${name}=${value}`),
  ...Object.entries(GIVEN_LOADERS).map(([extension, loader]) => `--loader=${extension}:${loader}`),
];
/** `bun compile` would follow these too, or plain Bun. */
export const IGNORED_SETTINGS = Object.keys(BUNFIG)
  .filter(name => /^(jsx\w*|macros|external)$/.test(name))
  .concat(Object.keys(otherwiseForPages).map(name => `serve.static.${name}`));
