import { mkdirSync, symlinkSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createTestBuilder } from "./test_builder";

export { createTestBuilder };

declare module "bun" {
  // Define the additional methods
  interface Shell {
    parse: (strings: TemplateStringsArray, ...expressions: any[]) => string; // Define the return type for parse
    lex: (strings: TemplateStringsArray, ...expressions: any[]) => string; // Define the return type for lex
  }
}

const defaultRedirect = {
  __unused: 0,
  append: false,
  stderr: false,
  stdin: false,
  stdout: false,
  duplicate_out: false,
};

export const redirect = (opts?: Partial<typeof defaultRedirect>): typeof defaultRedirect =>
  opts === undefined
    ? defaultRedirect
    : {
        ...defaultRedirect,
        ...opts,
      };

export const sortedShellOutput = (output: string | string[]): string[] =>
  (Array.isArray(output) ? output : output.split("\n").filter(s => s.length > 0)).sort();

/**
 * Makes a tree like an installed node_modules folder in `root`: 164 packages, 504 folders, 4118 files and 13 links
 * in `.bin`, 8 levels deep. The shell's `ls -R` and `rm -r` run a pool task for each folder.
 * Returns the path of each entry, relative to `root` with `/` separators, and the folders among them.
 */
export async function makeNodeModules(root: string): Promise<{ entries: string[]; folders: string[] }> {
  const folders: string[] = [];
  const files = ["package.json", "bun.lock"];
  const folder = (path: string, names: string[] = []) => {
    folders.push(path);
    for (const name of names) files.push(`${path}/${name}`);
  };
  const numbered = (count: number, name: string) => Array.from({ length: count }, (_, i) => `${name}-${i}.js`);
  const addPackage = (path: string, nested = 0) => {
    folder(path, ["package.json", "index.js", "README.md", "LICENSE", ".npmignore"]);
    folder(`${path}/lib`, numbered(12, "module"));
    folder(`${path}/dist`, numbered(6, "chunk"));
    if (nested > 0) {
      folder(`${path}/node_modules`);
      addPackage(`${path}/node_modules/dependency`, nested - 1);
    }
  };
  folder("node_modules");
  folder("node_modules/.bin");
  folder("node_modules/@scope");
  for (let i = 0; i < 140; i++) addPackage(`node_modules/package-${i}`, i < 4 ? 2 : 0);
  for (let i = 0; i < 16; i++) addPackage(`node_modules/@scope/package-${i}`);
  // `bun_sys::dir_iterator` reads 8192 bytes at a time and an entry takes 32 or more: more than one read here.
  folder("node_modules/package-0/lib/rules", numbered(344, "rule"));
  const programs = Array.from({ length: 13 }, (_, i) => `node_modules/.bin/package-${i}`);
  const entries = [...folders, ...files, ...programs];

  for (const path of folders) mkdirSync(join(root, path));
  // `bun install` links programs in `.bin`. On Windows it writes files there, and a file symlink needs a privilege.
  if (process.platform === "win32") files.push(...programs);
  else for (const [i, path] of programs.entries()) symlinkSync(`../package-${i}/index.js`, join(root, path));
  await Promise.all(files.map(path => writeFile(join(root, path), "")));
  return { entries, folders };
}
