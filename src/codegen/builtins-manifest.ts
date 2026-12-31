import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { constants, zstdCompress, type ZstdOptions } from "node:zlib";
import base from "../../tsconfig.base.json";
import own from "../js/tsconfig.json";
import {
  type EngineFunctions,
  findModuleHeldInPart,
  functionFiles,
  functionIds,
  helperModules,
  locate,
  locateFirstText,
  moduleList,
  nativeStartIndex,
  sourceFiles,
  specifierOf,
} from "./builtins-manifest-model.ts";
import { readOptions, writeOutputs } from "./generator.ts";
import { rangesSeenByEveryFile } from "./part-seen-by-every-file.ts";
import { definesFor, globalsToPrefix, nativeFunctions, nativeGlobals } from "./replacements.ts";

const options = readOptions({
  manifest: "path",
  archive: "path",
  platform: "text",
  arch: "text",
  /** aot_engine_functions.json */
  engineFunctions: "path",
  /** InternalModuleRegistryConstants.bin */
  evaluatedModules: "path",
  /** runtime.out.js */
  bundledHelpers: "path",
  /** engine-directory.ts reads it. */
  engineDirectory: "path?",
});
const { engineFunctions } = options;

const lines = ["bun-builtins-manifest\t6"];

function canonicalJSON(name: string, text: string): string {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    throw new Error(`runtime define ${name} is not valid JSON: ${text}`);
  }
}

for (const [key, value] of Object.entries(definesFor({ ...options, debug: false }))) {
  if (globalsToPrefix.includes(key) || value.startsWith("__intrinsic__natives.")) continue;
  const name = key.startsWith("__intrinsic__") ? "$" + key.slice("__intrinsic__".length) : key;
  lines.push(`define\t${name}\t${canonicalJSON(name, value)}`);
}
for (const name of nativeFunctions) lines.push(`native\t${name}\tname`);
for (const name of nativeGlobals) lines.push(`native\t${name}\tname-or-member`);

for (let id = 0; id < moduleList.length; id++) {
  const file = moduleList[id];
  lines.push(
    id < nativeStartIndex ? `module\t${id}\t${file}\t${specifierOf(file) ?? "-"}` : `module\t${id}\t-\t${file}`,
  );
}
for (const helper of helperModules) {
  lines.push(`module\t${helper.id}\t${helper.path}\t${helper.specifier}`);
}

const engine: EngineFunctions = JSON.parse(fs.readFileSync(engineFunctions, "utf8"));
const engineTexts = new Map(
  engine.files
    .filter(file => file.name.endsWith(".js") || file.name.endsWith(".ts"))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((file): [string, string] => ["engine/" + file.name, file.text]),
);

for (const file of [...functionFiles, ...engineTexts.keys()]) {
  lines.push(`functions\t${file}`);
}
for (const [key, id] of functionIds) {
  lines.push(`function\t${id}\tbuiltins/${key}`);
}
for (const { id, file, name, exportName } of engine.functions) {
  if (!engineTexts.has(`engine/${file}`)) {
    throw new Error(`${engineFunctions} has the function ${name} of ${file}, which is not one of its files`);
  }
  lines.push(`function\t${id}\tengine/${file}\t${exportName}`);
}

function mergeTsconfig(): string {
  if (own.extends !== "../../tsconfig.base.json" || "extends" in base) {
    throw new Error(
      'src/js/tsconfig.json must extend "../../tsconfig.base.json", which must extend nothing: the archive merges these two files only',
    );
  }
  return JSON.stringify({ compilerOptions: { ...base.compilerOptions, ...own.compilerOptions } });
}

// `$BunModules` says what `require` answers for every module of the directory. A build reads the line of a module with the module:
// a file that names them all would make every build read them all. A file that writes `$BunModules["name"]` as a type brings the
// line of that module too.
function splitListOfModules(text: string): { rest: string; listings: Map<string, string> } {
  const listingOf = (source: string) => source.replace(/\.[jt]s$/, ".listed.d.ts");
  const sources = [...sourceFiles, ...functionFiles];
  const linesOfModule = new Map<string, string[]>();
  const moduleOfName = new Map<string, string>();
  const rest: string[] = [];
  let isInList = false;
  let hasList = false;
  for (const line of text.split("\n")) {
    if (line === "interface $BunModules {") isInList = hasList = true;
    else if (isInList && line === "}") isInList = false;
    const [, name, imported] =
      (isInList && /^  "([^"]+)": \$ModuleValue<typeof import\("\.\/([^"]+)"\)>;$/.exec(line)) || [];
    const source = imported && [".ts", ".js"].map(extension => imported + extension).find(it => sources.includes(it));
    if (!source) {
      rest.push(line);
      continue;
    }
    moduleOfName.set(name, source);
    const own = line.replace(`"./${imported}"`, `"./${path.posix.basename(imported)}"`);
    linesOfModule.set(source, [...(linesOfModule.get(source) ?? []), own]);
  }
  if (!hasList || isInList || linesOfModule.size === 0) {
    throw new Error("src/js/private.d.ts must declare `interface $BunModules {`, a line a module, up to a line `}`");
  }
  const listings = new Map<string, string>();
  for (const source of sources) {
    const named = fs.readFileSync(locate(source), "utf8").matchAll(/\$BunModules\["([^"]+)"\]/g);
    const others = new Set([...named].map(([, name]) => moduleOfName.get(name)).filter(it => it && it !== source));
    const references = [...others]
      .sort()
      .map(other => `/// <reference path="${path.posix.relative(path.posix.dirname(source), listingOf(other!))}" />`);
    const own = linesOfModule.get(source);
    if (references.length === 0 && !own) continue;
    listings.set(
      listingOf(source),
      [...references, ...(own ? ["interface $BunModules {", ...own, "}"] : []), ""].join("\n"),
    );
  }
  return { rest: rest.join("\n"), listings };
}

const listOfModules = splitListOfModules(fs.readFileSync(locate("private.d.ts"), "utf8"));
for (const listing of listOfModules.listings.keys()) {
  lines.push(`declarations\t${listing}`);
}

// What `declare global` and `declare module "name"` add is seen by files that do not name the file, so every build reads it:
// the part of the file that these declarations lead to, and the rest once a file that is read names the file.
for (const [file, text] of [
  ...[...sourceFiles, ...functionFiles].map((file): [string, string] => [file, fs.readFileSync(locate(file), "utf8")]),
  ...engineTexts,
]) {
  if (!/^\s*declare\s+(global\b|module\s*["'])/m.test(text)) continue;
  const { seen, asked } = rangesSeenByEveryFile(file, text);
  lines.push(`declares-for-every-file\t${file}\t${seen.join(" ")}\t${asked.join(" ") || "-"}`);
}

for (const file of sourceFiles) {
  const whole = findModuleHeldInPart(fs.readFileSync(locate(file), "utf8"));
  if (whole === undefined) continue;
  if (!sourceFiles.includes(whole)) throw new Error(`${file} holds a part of ${whole}: no such module`);
  lines.push(`part\t${file}\t${whole}`);
}

const manifest = lines.join("\n") + "\n";

// A check reads nothing of the comments of a declaration file but the directives behind three slashes and the ones like
// `@ts-ignore`, which count on the last line of a comment. A check without installed types names positions in the file, so
// every line and column is where an install has it, and a line that an error shows keeps the comment behind its code.
// Copyright notices stay.
function withoutComments(text: string): string {
  let out = "";
  const blank = (comment: string) => comment.replace(/[^\n]/g, " ");
  const isDirective = (comment: string) =>
    /^[\s/*]*@ts-(ignore|expect-error|nocheck|check)\b/i.test(comment.slice(comment.lastIndexOf("\n") + 1));
  const isReadOrShown = (comment: string) =>
    comment.startsWith("///") || isDirective(comment) || out.slice(out.lastIndexOf("\n") + 1).trim() !== "";
  let braces = 0;
  const substitutions: number[] = [];
  const copyTo = (from: number, end: number) => ((out += text.slice(from, end)), end);
  const endOfTemplateText = (from: number) => {
    for (let i = from; i < text.length; i++) {
      if (text[i] === "\\") i++;
      else if (text[i] === "`") return i + 1;
      else if (text[i] === "$" && text[i + 1] === "{") return (substitutions.push(braces), i + 2);
    }
    return text.length;
  };
  for (let i = 0; i < text.length;) {
    const [c, next] = [text[i], text[i + 1]];
    if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      const behind = end < 0 ? text.length : end + 2;
      const comment = text.slice(i, behind);
      out += /copyright/i.test(comment) || isDirective(comment) ? comment : blank(comment);
      i = behind;
    } else if (c === "/" && next === "/") {
      const end = text.indexOf("\n", i);
      const behind = end < 0 ? text.length : end;
      i = isReadOrShown(text.slice(i, behind)) ? copyTo(i, behind) : behind;
    } else if (c === '"' || c === "'") {
      let end = i + 1;
      while (end < text.length && text[end] !== c) end += text[end] === "\\" ? 2 : 1;
      i = copyTo(i, end + 1);
    } else if (c === "`") {
      i = copyTo(i, endOfTemplateText(i + 1));
    } else if (c === "}" && substitutions.at(-1) === braces) {
      substitutions.pop();
      i = copyTo(i, endOfTemplateText(i + 1));
    } else {
      braces += c === "{" ? 1 : c === "}" ? -1 : 0;
      i = copyTo(i, i + 1);
    }
  }
  return out.replace(/[ \t]+$/gm, "");
}

// What a build reads in place of `@types/bun` where a project has not installed it.
function declarationsOfRuntime(): [string, Buffer][] {
  const bunTypes = path.join(import.meta.dirname, "..", "..", "packages", "bun-types");
  const installed = (name: string) => path.dirname(Bun.resolveSync(`${name}/package.json`, bunTypes));
  const packages = {
    "bun-types": bunTypes,
    "@types/node": installed("@types/node"),
    "undici-types": installed("undici-types"),
  };
  const files: [string, Buffer][] = [
    ["types/@types/bun/package.json", Buffer.from(`{"name":"@types/bun","types":"./index.d.ts"}\n`)],
    ["types/@types/bun/index.d.ts", Buffer.from(`/// <reference types="bun-types" />\n`)],
  ];
  for (const [name, directory] of Object.entries(packages)) {
    const declarations = fs
      .readdirSync(directory, { recursive: true, encoding: "utf8" })
      .map(file => file.replaceAll("\\", "/"))
      .filter(file => file.endsWith(".d.ts") && !/(^|\/)\./.test(file));
    for (const file of name === "bun-types" ? ["package.json"] : ["package.json", "LICENSE"]) {
      files.push([`types/${name}/${file}`, fs.readFileSync(path.join(directory, file))]);
    }
    for (const file of declarations.filter(file => !file.includes("node_modules/"))) {
      files.push([
        `types/${name}/${file}`,
        Buffer.from(withoutComments(fs.readFileSync(path.join(directory, file), "utf8"))),
      ]);
    }
  }
  return files;
}

/** The texts that `bun run` evaluates, by the id of the module: the section that bundle-modules.ts writes. */
function readEvaluatedModules(file: string): Buffer[] {
  const section = fs.readFileSync(file);
  const [count, records, data] = [16, 20, 32].map(at => section.readUInt32LE(at));
  return Array.from({ length: count }, (_, id) => {
    const [start, length] = [16, 20].map(at => section.readUInt32LE(records + id * 24 + at));
    return section.subarray(data + start, data + start + length);
  });
}

async function makeArchive(): Promise<Buffer> {
  const nameLength = 63;
  const recordLength = 1 + nameLength + 4 + 4 + 4;
  // Every Bun holds the text of a module that `bun run` evaluates, and most of the module is found in it.
  const evaluated = readEvaluatedModules(options.evaluatedModules);
  const files = [...sourceFiles, ...functionFiles, "builtins.d.ts"].map((file): [string, Buffer] => [
    file,
    fs.readFileSync(locate(file)),
  ]);
  // For a testing word: what `bun run` evaluates, of each module that has a second text for the compiler.
  const firstTexts = "first-texts/";
  for (const file of [...sourceFiles, ...functionFiles]) {
    const first = locateFirstText(file);
    if (first !== undefined) files.push([firstTexts + file, fs.readFileSync(first)]);
  }
  const moduleOf = (name: string) =>
    sourceFiles.indexOf(name.startsWith(firstTexts) ? name.slice(firstTexts.length) : name);
  for (const helper of helperModules)
    files.push([helper.path, fs.readFileSync(helper.source ?? options.bundledHelpers)]);
  files.push(["private.d.ts", Buffer.from(listOfModules.rest)]);
  for (const [file, text] of listOfModules.listings) files.push([file, Buffer.from(text)]);
  for (const [file, text] of engineTexts) files.push([file, Buffer.from(text)]);
  files.push(["tsconfig.json", Buffer.from(mergeTsconfig())]);
  files.push(...declarationsOfRuntime());
  files.push(["manifest", Buffer.from(manifest)]);
  files.sort(([a], [b]) => (a < b ? -1 : 1));
  // The installed types of node:zlib do not list `pledgedSrcSize`, with which the frame says how long its text is.
  const compress = (text: Buffer, dictionary?: Buffer) => {
    const how: ZstdOptions & { pledgedSrcSize: number } = {
      pledgedSrcSize: text.length,
      params: { [constants.ZSTD_c_compressionLevel]: 19, [constants.ZSTD_c_contentSizeFlag]: 1 },
      dictionary,
    };
    return promisify<Buffer, ZstdOptions, Buffer>(zstdCompress)(text, how);
  };
  const frames = await Promise.all(files.map(([name, text]) => compress(text, evaluated[moduleOf(name)])));
  // The list of the files, compressed, stands behind its length. Its offsets count from where it ends.
  const records = Buffer.alloc(files.length * recordLength);
  let offset = 0;
  for (const [i, [name]] of files.entries()) {
    if (name.length > nameLength) throw new Error(`${name} is longer than ${nameLength} bytes`);
    const record = i * recordLength;
    records.writeUInt8(name.length, record);
    records.write(name, record + 1, "latin1");
    records.writeUInt32LE(offset, record + 1 + nameLength);
    records.writeUInt32LE(frames[i].length, record + 1 + nameLength + 4);
    // One more than the id of the module whose evaluated text the file follows on.
    records.writeUInt32LE(moduleOf(name) + 1, record + 1 + nameLength + 8);
    offset += frames[i].length;
  }
  const list = await compress(records);
  const header = Buffer.alloc(4);
  header.writeUInt32LE(list.length, 0);
  return Buffer.concat([header, list, ...frames]);
}

writeOutputs(
  new Map<string, string | Buffer>([
    [options.manifest, manifest],
    [options.archive, await makeArchive()],
  ]),
);
