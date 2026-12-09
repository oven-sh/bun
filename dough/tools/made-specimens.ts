// Specimens for rehearsals.ts that are shorter to make than to keep
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { crc32, deflateRawSync, deflateSync, gzipSync } from "node:zlib";

/** Libraries come in many small files. */
function writeParts(project: string): void {
  const names = Array.from({ length: 60 }, (_, i) => "part" + i);
  mkdirSync(project + "/parts");
  names.forEach((name, i) => {
    const uses = [...new Set([i >> 1, i >> 2])].filter(other => other < i).map(other => names[other]);
    const imports = uses.map((other, k) => (k === 0 ? `import ${other} from "./${other}.mjs";\n` : `import { ${other} } from "./${other}.mjs";\n`)).join("");
    const body = `  if (a == null) throw new TypeError("${name}");\n  return [${["a.length", ...uses.map(other => other + "(a, options)")].join(", ")}].concat(options?.more ?? ${i});\n`;
    const made = [`export function ${name}(a, options) {\n${body}}\n`, `export const ${name} = /*#__PURE__*/ (() => function (a, options) {\n${body}})();\n`, `var ${name} = function (a, options) {\n${body}};\nexport { ${name} };\n`][i % 3];
    writeFileSync(`${project}/parts/${name}.mjs`, `${imports}\n/**\n * Part ${i}.\n * @param {unknown[]} a\n */\n${made}export default ${name};\n`);
  });
  writeFileSync(project + "/parts.mjs", names.map((name, i) => (i % 2 === 0 ? `export * from "./parts/${name}.mjs";\n` : `export { default as ${name} } from "./parts/${name}.mjs";\n`)).join(""));
}

function picture(width: number, height: number): Buffer {
  const chunk = (kind: string, data: Buffer): Buffer => {
    const all = Buffer.concat([Buffer.alloc(4), Buffer.from(kind), data, Buffer.alloc(4)]);
    all.writeUInt32BE(data.length, 0);
    all.writeUInt32BE(crc32(all.subarray(4, -4)), all.length - 4);
    return all;
  };
  const head = Buffer.from([0, 0, 0, width, 0, 0, 0, height, 8, 6, 0, 0, 0]), row = 1 + 4 * width;
  const rows = Buffer.from(Array.from({ length: row * height }, (_, i) => (i % row === 0 ? (i / row) % 5 : (i * i) >> (i & 7))));
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("tEXt", Buffer.from("Title\0Noise")), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

function archive(project: string, names: string[]): Buffer {
  const parts: Buffer[] = [], list: Buffer[] = [], end = Buffer.from("PK\x05\x06".padEnd(22, "\0"));
  let at = 0;
  names.forEach((name, i) => {
    const plain = readFileSync(project + "/" + name), kept = i === 0 ? plain : deflateRawSync(plain), about = Buffer.from([20, 0, 0, 0, i === 0 ? 0 : 8, 0, 0, 0, 0x43, 0x2a, ...Buffer.alloc(16)]);
    [crc32(plain), kept.length, plain.length, name.length].forEach((n, k) => about.writeUInt32LE(n, 10 + 4 * k));
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    parts.push(Buffer.from("PK\x03\x04"), about, Buffer.from(name), kept);
    list.push(Buffer.from("PK\x01\x02\x14\x03"), about, place, Buffer.from(name));
    at += 30 + name.length + kept.length;
  });
  end.writeUInt32LE(names.length * 0x10001, 8);
  end.writeUInt32LE(Buffer.concat(list).length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...list, end]);
}

function sourceMap(project: string, sources: string[]): string {
  const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", names = ["convert", "plural", "table"];
  const spell = (n: number, left = n < 0 ? 1 - 2 * n : 2 * n): string => (left < 32 ? digits[left] : digits[32 | (left & 31)] + spell(0, left >> 5));
  const before = [0, 0, 0, 0];
  const segment = (line: number, i: number): string => {
    const now = [(line >> 4) % sources.length, line % 40, (i * 37) % 50, (line + i) % names.length].slice(0, i % 3 === 0 ? 4 : 3);
    return spell(i === 0 ? 0 : 3 + ((line * i) % 90)) + now.map((n, k) => spell(n - before.splice(k, 1, n)[0])).join("");
  };
  const mappings = Array.from({ length: 200 }, (_, line) => Array.from({ length: line % 9 }, (_, i) => segment(line, i)).join()).join(";");
  return JSON.stringify({ version: 3, file: "bundle.min.js", sourceRoot: "", sources, sourcesContent: sources.map(name => readFileSync(project + "/" + name, "utf8")), names, mappings });
}

export function makeSpecimens(project: string): void {
  writeParts(project);
  const text = (name: string): string => readFileSync(project + "/" + name, "utf8");
  writeFileSync(project + "/alone.html", text("page.html").replace("</head>", () => `<style>\n${text("site.css")}</style>\n<script>\n${text("library.js")}</script>\n</head>`));
  writeFileSync(project + "/noise.png", picture(96, 64));
  writeFileSync(project + "/texts.gz", gzipSync(readFileSync(project + "/long.txt")));
  writeFileSync(project + "/some.zip", archive(project, ["words.txt", "manual.md", "records.json", "library.js"]));
  writeFileSync(project + "/bundle.min.js.map", sourceMap(project, ["format.mjs", "units.mjs", "vdom.mjs"]));
}
