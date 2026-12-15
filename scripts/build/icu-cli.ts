/** The steps of deps/icu.ts: `icu-cli.ts <step> <output> <args…>`. It imports nothing of ours: the engine's key has only this file. */

import { exec } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";

const [step, absoluteOutput, ...args] = process.argv.slice(2) as [string, string, string, ...string[]];
const { CC, AR } = process.env;
// Relative, so that no output has the place of the build directory in it.
const output = relative(".", absoluteOutput).replaceAll("\\", "/");
const work = `${output}.work`;
const coff = output.endsWith(".lib");
const sh = promisify(exec);
const linesOf = (file: string) =>
  readFileSync(file, "utf8")
    .split("\n")
    .map(line => line.replace(/#.*/, "").trim())
    .filter(Boolean);

/** Each source with its flags, to an object. */
async function compile(sources: string[]): Promise<string[]> {
  const objects = sources.map((_, i) => `${work}/${i}.o`);
  const queue = sources.entries();
  const worker = async () => {
    for (const [i, source] of queue) await sh(`${CC} -c ${source} ${coff ? "/Fo" : "-o "}${objects[i]}`);
  };
  await Promise.all(Array.from({ length: Math.ceil(availableParallelism() / 4) }, worker));
  return objects;
}

async function archive(objects: string[]): Promise<void> {
  writeFileSync(`${work}/objects`, objects.join("\n"));
  rmSync(output, { force: true });
  await sh(`${AR} ${coff ? "/nologo /out:" : "rcsD "}${output} @${work}/objects`);
}

type Item = { name: string; body: Buffer };

/** A header, then UDataOffsetTOC of ICU's ucmndata.h: a count, the offsets of each name and body, the names, the bodies. */
function readPackage(bytes: Buffer): { header: Buffer; items: Item[] } {
  const header = bytes.subarray(0, bytes.readUInt16LE(0));
  const toc = bytes.subarray(header.length);
  const count = toc.readUInt32LE(0);
  const bodyAt = (i: number) => (i < count ? toc.readUInt32LE(8 + i * 8) : toc.length);
  const items = Array.from({ length: count }, (_, i) => {
    const nameAt = toc.readUInt32LE(4 + i * 8);
    return {
      name: toc.toString("latin1", nameAt, toc.indexOf(0, nameAt)),
      body: toc.subarray(bodyAt(i), bodyAt(i + 1)),
    };
  });
  return { header, items };
}

function writePackage(header: Buffer, items: Item[]): Buffer {
  const toc = Buffer.alloc(4 + items.length * 8);
  toc.writeUInt32LE(items.length);
  const parts = [header, toc];
  let end = toc.length;
  const append = (part: Buffer) => {
    parts.push(part);
    end += part.length;
    return end - part.length;
  };
  items.forEach(({ name }, i) => toc.writeUInt32LE(append(Buffer.from(`${name}\0`, "latin1")), 4 + i * 8));
  items.forEach(({ body }, i) => {
    append(Buffer.alloc(-(header.length + end) & 15, 0xaa));
    toc.writeUInt32LE(append(body), 8 + i * 8);
  });
  return Buffer.concat(parts);
}

async function data(dat: string, keepRawList: string, zstd: string): Promise<void> {
  const original = readFileSync(dat);
  const { header, items: all } = readPackage(original);
  if (!writePackage(header, all).equals(original)) throw new Error(`${dat} has a layout that this cannot write`);
  const bare = (item: Item) => item.name.slice(item.name.indexOf("/") + 1);

  // Dates in the Japanese and Chinese calendars use the algorithmic numbering systems, whose rules are in rbnf/.
  const systems = all.find(item => bare(item) === "numberingSystems.res")!.body.toString("utf16le");
  const locales = ["root", "res_index", ...Array.from(systems.matchAll(/([A-Za-z_]+)\/SpelloutRules/g), m => m[1])];
  const unused = /\.(cnv|spp|cfu)$|^(cnvalias|unames)\.icu$|^(translit|rbnf)\//;
  const items = all.filter(item => !unused.test(bare(item)) || locales.some(l => bare(item) === `rbnf/${l}.res`));

  const keepRaw = new RegExp(`^(${linesOf(keepRawList).join("|").replaceAll(".", "\\.").replaceAll("*", "[^/]*")})$`);
  const packed = items.filter(item => !keepRaw.test(bare(item)));
  packed.forEach((item, i) => writeFileSync(`${work}/${i}`, item.body));
  // A list, not the directory: the dictionary depends on the order of the samples.
  writeFileSync(`${work}/list`, packed.map((_, i) => `${work}/${i}\n`).join(""));
  await sh(`"${zstd}" -q --train --train-cover --maxdict=${128 * 1024} --filelist ${work}/list -o ${work}/dict`);
  await sh(`"${zstd}" -q -19 --no-check --no-dictID -D ${work}/dict --filelist ${work}/list`);
  packed.forEach((item, i) => {
    const frame = readFileSync(`${work}/${i}.zst`);
    if (item.body.length >= 64 && frame.length + 4 < item.body.length) item.body = frame;
  });
  writeFileSync(`${work}/dat`, writePackage(header, items));

  const symbol = (name: string, align: number, body: string) =>
    `.balign ${align}\n.global ${name}\n${coff ? "" : `.type ${name}, @object\n`}${name}:\n${body}\n`;
  writeFileSync(
    `${work}/data.S`,
    `.section ${coff ? ".rdata" : ".rodata"}\n` +
      symbol(items[0]!.name.replace(/l\/.*/, "_dat"), 16, `.incbin "${work}/dat"`) +
      symbol("bun_icu_zstd_dict", 16, `.incbin "${work}/dict"`) +
      symbol("bun_icu_zstd_dict_size", 4, `.long ${readFileSync(`${work}/dict`).length}`),
  );
  await archive(await compile([`${work}/data.S`]));
}

const zstdSources = (...dirs: string[]) =>
  dirs.flatMap(dir =>
    readdirSync(join(args[0], "lib", dir))
      .filter(name => name.endsWith(".c"))
      .sort()
      .map(name => relative(".", join(args[0], "lib", dir, name))),
  );

const libraries = ["common", "i18n"];
rmSync(step === "headers" ? dirname(output) : work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
if (step === "headers") {
  for (const lib of libraries) cpSync(join(args[0], "source", lib, "unicode"), dirname(output), { recursive: true });
} else if (step === "compressor") {
  const sources = [
    ...zstdSources("common", "compress", "dictBuilder"),
    ...["zstdcli", "util", "timefn", "fileio", "fileio_asyncio", "dibio"].map(name =>
      join(args[0], "programs", `${name}.c`),
    ),
  ];
  const objects = await compile(
    sources.map(path => `-O2 -w -DZSTD_NOBENCH -DZSTD_NODECOMPRESS -DZSTD_NOTRACE "${path}"`),
  );
  await sh(`${CC} ${objects.join(" ")} -o ${output}`);
} else if (step === "decoder") {
  await archive(await compile(zstdSources("common", "decompress").map(path => `-DZSTD_DISABLE_ASM=1 "${path}"`)));
} else if (step === "data") {
  await data(args[0], args[1]!, args[2]!);
} else if (step === "code") {
  for (const lib of libraries) cpSync(join(args[0], "source", lib), `${work}/source/${lib}`, { recursive: true });
  // Inside a repository, git would take the paths of a patch from its root.
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: dirname(absoluteOutput) };
  for (const patch of args.slice(1)) await sh(`git apply "${patch}"`, { cwd: work, env });
  const sources = libraries.flatMap(lib =>
    linesOf(`${work}/source/${lib}/sources.txt`).map(
      name =>
        `-DU_${lib.toUpperCase()}_IMPLEMENTATION -I${work}/source/common -I${work}/source/${lib} ${work}/source/${lib}/${name}`,
    ),
  );
  await archive(await compile(sources));
} else {
  throw new Error(`Unknown step: ${step}`);
}
rmSync(work, { recursive: true });
