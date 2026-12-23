// Checks what this package takes from the rest of Bun by its spelling. It compiles no program, and prints one line for each fault.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { withCompiledModules } from "../src/library";
import { parse } from "../src/parse";
import { chunksOf, useChunks } from "../src/parts/chunks";
import { HELPERS } from "../src/parts/scan";
import { helpersIn } from "../src/parts/solver";
import { children, type Node } from "../src/scope";
import { resolveAlone } from "../src/sloppy";
import { systemLibrary } from "../src/system";

const faults = new Set<string>();
const all = (text: string, pattern: RegExp) => new Set(Array.from(text.matchAll(pattern), match => match[1]));
const runtime = (...path: string[]) => join(import.meta.dir, "../runtime", ...path);
function checkNames(what: string, source: string) {
  const visit = (n: Node, p?: Node) => {
    const isKey = p && !p.computed && [p.property, p.key, p.label, p.meta, p.id].includes(n) && p.value !== n;
    if (n.type === "Identifier" && !isKey && !n.v && !(n.name in globalThis))
      if (!/^(\$prelude|\$sys|__module|__annotations|arguments)$/.test(n.name)) faults.add(what + " lacks " + n.name);
    for (const child of children(n)) visit(child, n);
  };
  visit(resolveAlone(parse(source)));
}

// The system library.
const { source } = systemLibrary();
checkNames("the system library", source);
const own = readdirSync(runtime("system")).map(name => readFileSync(runtime("system", name), "utf8"));
const used = all(source, /__system_provided\("([^"]+)"/g);
for (const key of all(own.join("\n"), /^\$provide\w*\("([\w.]+\.(?:ts|cpp):\w+)"/gm).difference(used))
  faults.add("src/js no longer asks for " + key);
const LEFT_TO_ENGINE =
  /:(dgram\w+|createSocketPair|ChannelWrap|getnameinfo|globalChannel|hotReloadGeneration|windowsHandleToFd|moduleToForkInExecutable|createStreamIterEnabledFlag|binding|printSource|cc)$/;
/** For the members of "node:util" and "node:assert" that are the prelude's or the engine's. */
const UNUSED_HELPERS =
  /:(myersDiff|diffNumbers|MIMEParams|MIMEType|jsFunctionPartialDeepStrictEqual|internalErrorName|internalErrorEntries|parseEnv|parseArgs|jsFunctionIsError)$/;
for (const key of all(source, /__system_engine(?:Function|Native)\("([^"]+)"/g).difference(used))
  if (!LEFT_TO_ENGINE.test(key) && !UNUSED_HELPERS.test(key)) faults.add(key + " would start the engine");

// The modules of an open program.
const loads = ["stream", "stream/promises", "querystring", "url", "zlib"].map(id => '__module("' + id + '");');
const open = withCompiledModules(loads.join("") + '"_processChunk";');
checkNames("an open program", open);
const support = ["modules.cjs", "zlib.cjs"].map(name => readFileSync(runtime(name), "utf8")).join("");
const BEHIND_A_FLAG = /^(createBatchedAsyncIterator|normalizeBatch|kValidatedSource)$/;
const members = all(support, /^ +(?:get )?([\w$]+)[:(,]/gm);
for (const list of all(open, /\{([^{}]*)\} = (?:support|\$internal)\b/g).union(all(open, /\$internal\.(\w+)/g)))
  for (const name of all(list, /(?:^|,)\s*([\w$]+)/g).difference(members))
    if (!BEHIND_A_FLAG.test(name)) faults.add("runtime/modules.cjs lacks " + name);

// The helpers of the bundler.
const files = {
  "/main.js": 'import c from "/c.cjs"; import * as d from "/d.cjs"; globalThis.all = [c, d, require("/m.mjs")];',
  "/c.cjs": "module.exports = function () {};",
  "/d.cjs": '"use strict"; exports.x = 1;',
  "/m.mjs": "export const now = Date.now();",
};
for (const syntax of [false, true]) {
  const { outputs } = await Bun.build({ entrypoints: ["/main.js"], files, target: "bun", minify: { syntax } });
  const text = await outputs[0].text();
  useChunks(chunksOf(text, [0]));
  const declared: Node[] = parse(text).body.flatMap((s: Node) => s.declarations ?? []);
  for (const name of ["__esm", "__commonJS", "__export", "__exportCjs", "__toESM", "__toCommonJS"]) {
    const { init } = declared.find(d => d.id.name === name);
    const [code, how] = [text.slice(init.start, init.end), syntax ? " with --minify-syntax" : ""];
    if (helpersIn(name + " = " + code, 0).next().done) faults.add("parts/solver.ts does not know " + name + how);
    if (HELPERS.some(([named, body]) => named.test(name) && !body.test(code.replace(/\s|\B\d+/g, ""))))
      faults.add("parts/scan.ts does not know " + name + how);
  }
}

for (const fault of faults) console.log(fault);
process.exit(+!!faults.size);
