// Packs Python's standard library for src/runtime/python/library.rs:
// a count, the entries sorted by name, the names, the contents, and a hash.
//
// usage: bun pack-python-library.ts <output> <cpython> <own modules> <arch> <darwin|freebsd14.3|linux-gnu|...>
import { spawnSync } from "child_process";
import { createHash } from "crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { basename, join, posix, relative } from "path";
import { promisify } from "util";
import { constants, zstdCompress } from "zlib";
import { writeIfNotChangedBinary } from "./helpers.ts";
import { configurationFiles } from "./python-configuration.ts";
import { adaptHeaders } from "./python-headers.ts";

const [output, cpython, ownModules, arch, system] = process.argv.slice(2);
const omitted = /^(test|idlelib\/idle_test|internal)\/|__pycache__/;
const filesIn = (root: string) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative(root, join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .filter(name => !omitted.test(name));

const library = "python/lib/python3.15";
const paths = new Map<string, string>([[`${library}/LICENSE.txt`, join(cpython, "LICENSE")]]);
for (const name of filesIn(join(cpython, "Lib"))) paths.set(`${library}/${name}`, join(cpython, "Lib", name));

for (const name of filesIn(ownModules)) paths.set(`${library}/lib-dynload/${name}`, join(ownModules, name));
mkdirSync(`${output}.generated`, { recursive: true });
for (const [name, text] of Object.entries(configurationFiles(cpython, "/$bunfs/python", arch, system))) {
  paths.set(`python/${name}`, join(`${output}.generated`, basename(name)));
  writeFileSync(paths.get(`python/${name}`)!, text);
}
const files = new Map([...paths].map(([name, path]) => [name, readFileSync(path)]));
const include = join(cpython, "Include");
const headers = new Map(filesIn(include).map(name => [name, readFileSync(join(include, name), "utf8")]));
for (const [name, text] of adaptHeaders(headers)) files.set(`python/include/python3.15/${name}`, Buffer.from(text));

// Any implementation of this version of Python will do. Without one, modules are compiled when they are imported.
const magicHeader = readFileSync(join(cpython, "Include/internal/pycore_magic_number.h"), "utf8");
const magicNumber = magicHeader.match(/^#define PYC_MAGIC_NUMBER (\d+)/m)![1];
const modules = [...paths].filter(([name]) => name.endsWith(".py"));
const input = modules.map(([name, path]) => `${path}\t/$bunfs/${name}\n`).join("");
const compiler = join(import.meta.dirname, "compile-python-library.py");
let compiled: Buffer | undefined;
for (const python of [process.env.BUN_BUILD_PYTHON, "python3.15", "bun"]) {
  if (compiled || !python) continue;
  const result = spawnSync(python, [compiler, magicNumber], { input, maxBuffer: 1 << 28 });
  if (result.status === 0) compiled = result.stdout;
}
if (!compiled) console.warn("warn: python3.15 not found: this build will be slow to start Python programs");
for (let i = 0, offset = 0; compiled && i < modules.length; i++) {
  const { dir, name } = posix.parse(modules[i][0]);
  const size = compiled.readUInt32LE(offset);
  files.set(`${dir}/__pycache__/${name}.bun-315.pyc`, compiled.subarray(offset + 4, (offset += 4 + size)));
}

const readAtEveryStart =
  /\/(_bootstrap|_bootstrap_external|zipimport|abc|codecs|os|site|stat|posixpath|genericpath|_collections_abc|_sitebuiltins|linecache)\.bun-315/;
const names = [...files.keys()].sort();
const contents = await Promise.all(
  names.map(async name => {
    const plain = files.get(name)!;
    const params = { [constants.ZSTD_c_compressionLevel]: 19 };
    const compressed = await promisify(zstdCompress)(plain, { params });
    return compressed.length < plain.length && !readAtEveryStart.test(name) ? compressed : plain;
  }),
);
const index = new Uint32Array(1 + names.length * 5);
index[0] = names.length;
let nameOffset = index.byteLength;
let offset = nameOffset + names.join("").length;
names.forEach((name, i) => {
  index.set([nameOffset, name.length, offset, contents[i].length, files.get(name)!.length], 1 + i * 5);
  nameOffset += name.length;
  offset += contents[i].length;
});
const archive = Buffer.concat([Buffer.from(index.buffer), Buffer.from(names.join("")), ...contents]);
writeIfNotChangedBinary(output, Buffer.concat([archive, createHash("sha256").update(archive).digest().subarray(0, 8)]));
