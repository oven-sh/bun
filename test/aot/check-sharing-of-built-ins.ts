// Holds the rows of the table of built-ins, and the models of the sharing analysis, against what the built-ins really do on threads.
//
//   <bun with assertions> test/aot/check-sharing-of-built-ins.ts --table <aot_builtin_table.json> [--only <regex of paths>] [--jobs 4]
//
// The rows of node: modules, timers and fetch count on a thread only with --tell-library-apart.
// Each built-in gets programs of its own, because one call that the analysis gives up on would hide the others. They are compiled
// with --aot-testing=CheckSharingAtRunTime. Built-ins are called with arbitrary operands, so only harmless ones are listed here.
//
// With --publication the programs are run under BUN_JSC_verifyPublication instead, and with --interpret they are not compiled.
// --keep leaves their folders.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({
  options: {
    table: { type: "string" },
    only: { type: "string", default: "" },
    jobs: { type: "string", default: "4" },
    "tell-library-apart": { type: "boolean" },
    publication: { type: "boolean" },
    interpret: { type: "boolean" },
    keep: { type: "boolean" },
  },
});
const table = await Bun.file(options.table!).json();
const folder = mkdtempSync(join(tmpdir(), "sharing-of-built-ins-"));
process.chdir(folder);

const harmless = new RegExp(
  `^(${String.raw`
    AbortController AbortSignal Blob Buffer \w*Event EventTarget \w*Stream Crypto DOMException File FormData Headers MessageChannel
    Performance(Mark|Observer)? performance Request Response Text(De|En)coder URL(Pattern|SearchParams)? atob btoa console navigator
    (set|clear)(Timeout|Immediate) %(Timeout|Immediate|Stats)%. queueMicrotask structuredClone JSON Intl
    Bun.(ArrayBufferSink|CSRF|Cookie\w*|CryptoHasher|Glob|JSON\w+|SHA256|TOML|XML|YAML|allocUnsafe|color|concatArrayBuffers|deep\w+)
    Bun.(\w+flateSync|escapeHTML|file\w*|g\w*zipSync|hash|inspect|markdown|nanoseconds|pathToFileURL|peek|random\w+|readableStream\w+)
    Bun.(semver|sha|sleep\w*|\w+Ansi|stringWidth|stripANSI|write|zstd\w+)
    process.(\w+Usage|cwd|emitWarning|get[ug]id|hrtime|nextTick|(un)?ref|uptime)
    node:(assert|buffer|events|path|querystring|string_decoder|url|util|zlib) node:timers(/promises)?.set(Timeout|Immediate)
    node:fs(/promises)?.(access|appendFile|exists|l?stat|read(dir|File)|realpath|writeFile)(Sync)?
    node:crypto.(createH\w+|hash|random\w+|timingSafeEqual) node:os.(?!setPriority)\w+`
    .trim()
    .replace(/\s+/g, "|")})\\b`,
);

// The first is the call, and the others are its operands, which it has as $0, $1 and so on.
type Call = string[];
const callback = "(...values) => (seen.push(values), seen)";
const spy = (extra = "") =>
  `{ list: [], get encoding() { seen.push(1); }, get type() { seen.push(1); }, toString() { seen.push(1); return "a"; }, toJSON: () => seen, ${extra} }`;

// For what needs fitting operands, or has no row.
const server = "Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json([1]) })";
const recipes: Call[] = [
  ["(await fetch($0)).json()", `${server}.url.href`],
  [
    "(await fetch($0, $1)).text()",
    `${server}.url.href`,
    `{ method: "POST", headers: { a: "b" }, get body() { seen.push(1); return "a"; } }`,
  ],
  ["fetch($0, { signal: $1 })", `${server}.url.href`, "AbortSignal.abort(seen)"],
  ["(await fetch($0)).body.getReader().read()", `${server}.url.href`],
  ["new Promise(done => setTimeout(done, 1, $0))", "[]"],
  ["setTimeout($0, -1)", callback],
  ["setTimeout($0, 2 ** 32)", callback],
  ["setInterval(function () { $0(); clearInterval(this); }, NaN)", callback],
  ["new Promise(done => (AbortSignal.timeout(1).onabort = $0, setTimeout(done, 5)))", callback],
  ["crypto.subtle.digest($0, $1)", `{ name: "SHA-256" }`, "new Uint8Array(1)"],
  ["new Buffer(1)"],
  ["process.stdout.write('a', $0)", callback],
  ["process.env[$0]", '"PATH"'],
  ["node:timers/promises.setTimeout(1, $0)", "[]"],
  ["node:path.format($0)", `{ dir: "a", get base() { seen.push(1); return "b"; } }`],
  ["node:path.join($0, node:path.parse('a/b').dir)", '"a"'],
  ["node:path.join($0)", spy()],
  ["node:fs.readFileSync('a', $0)", spy()],
  ["node:fs.readFileSync('missing')"],
  ["node:fs.readFile('a', $0)", callback],
  ["node:fs.readdirSync('.', $0)", "{ withFileTypes: true }"],
  ["node:fs.statSync('a').mtime"],
  ["node:fs.existsSync($0)", spy()],
  ["node:fs/promises.readFile('a', $0)", spy()],
  ["node:fs/promises.writeFile('b', $0)", '["a"]'],
  ["node:os.cpus()"],
  ["node:util.inspect($0)", spy(`[Symbol.for("nodejs.util.inspect.custom")]: () => seen`)],
  ["node:util.format('%s %j', $0, $0)", spy()],
  ["node:util.isDeepStrictEqual($0, $1)", spy(), spy()],
  ["node:util.promisify((value, done) => done(null, value))($0)", "[]"],
  ["node:crypto.createHash('sha1').update($0).digest()", "Buffer.from('a')"],
  ["node:crypto.randomBytes(1, $0)", callback],
  ["node:zlib.gzipSync('a', $0)", spy()],
  ["node:url.parse('http://a/?b=c', true)"],
  ["node:assert.deepStrictEqual($0, [1])", "[2]"],
  ...`appendFileSync('b',$0) writeFileSync('b',$0) writeSync(1,$0) readSync(node:fs.openSync('a'),$0)`
    .split(" ")
    .map(call => [`node:fs.${call}`, "new Uint8Array(1)"]),
  ...`access('a') chmod('a',0o644) copyFile('a','b') link('a','c') lstat('a',$0) lutimes('a',1,1) mkdir('d',$0) mkdtemp('d',$0)
    readFile('a',$0) readdir('.',$0) readlink('a',$0) realpath('a',$0) rename('a','b') stat('a',$0) symlink('a','c') truncate('a')
    unlink('a') utimes('a',1,1)`
    .split(/\s+/)
    .flatMap(call => [`node:fs/promises.${call}`, `node:fs.${call.replace("(", "Sync(")}`])
    .map(call => [call, spy()]),
  ...`closeSync fdatasyncSync fstatSync fsyncSync ftruncateSync`
    .split(" ")
    .map(name => [`node:fs.${name}(node:fs.openSync($0, 'r+'))`, "Buffer.from('a')"]),
  ...`path.basename path.dirname path.extname path.isAbsolute path.normalize path.parse path.resolve url.domainToASCII
    url.fileURLToPath util.stripVTControlCharacters util.toUSVString zlib.crc32`
    .split(/\s+/)
    .flatMap(name => [spy(), '"file:///a"'].map(operand => [`node:${name}($0)`, operand])),
  ...`os.availableParallelism os.homedir os.loadavg os.networkInterfaces os.tmpdir crypto.getCiphers crypto.getCurves
    crypto.getHashes crypto.randomUUID`
    .split(/\s+/)
    .map(name => [`node:${name}()`]),
  ["node:crypto.hash('sha1', $0, $1)", "new Uint8Array(1)", spy()],
  ["node:crypto.pbkdf2Sync($0, $0, 1, 1, 'sha1')", "new Uint8Array(1)"],
  ["node:crypto.randomInt(2, $0)", callback],
  ["node:stream.Readable.from($0).map($1).toArray()", "[[]]", callback],
  ["node:fs.createReadStream('a', $0).toArray()", spy()],
  ["new Promise(done => node:http.get($0, it => it.on('data', $1).on('end', done)))", `${server}.url.href`, callback],
  ["new node:events.EventEmitter().on('a', $0).emit('a', $1)", callback, "[]"],
];

const receivers: Record<string, string> = {
  "%Immediate%": `setImmediate(() => {})`,
  "%Stats%": "await Bun.file('a').stat()",
  "%Timeout%": `setTimeout(() => {})`,
  AbortSignal: "new AbortController().signal",
  Blob: "new Blob(['[1]'])",
  Buffer: "Buffer.alloc(16)",
  "Bun.CryptoHasher": "new Bun.CryptoHasher('sha1')",
  Crypto: "crypto",
  Performance: "performance",
  Request: "new Request('http://localhost/', { method: 'POST', body: '[1]' })",
  Response: "new Response('[1]')",
};
const plain = [
  '"a"',
  '"a"',
  "1",
  "0",
  '"[1]"',
  '"gzip"',
  '"en"',
  '"file:///missing"',
  "new Uint8Array(8)",
  '["a"]',
  '[["a", "b"]]',
  "{ a: [1] }",
];
const watchful = [
  ...plain,
  callback,
  callback,
  spy(),
  spy(),
  `[${spy()}]`,
  "[new Uint8Array(1)]",
  "new Map([[[], []]])",
  "new Blob(['a']).stream()",
  "{ *[Symbol.iterator]() { seen.push(1); } }",
];

// What a native object can hold by its native part alone.
const natives = [
  '"a"',
  '"a"',
  '"http://localhost/"',
  callback,
  "new File(['a'], 'a')",
  "new ArrayBuffer(8)",
  "new URLSearchParams('a=b')",
  "[new Blob(['a'])]",
  "[new AbortController().signal]",
  "{ signal: new AbortController().signal, headers: new Headers(), detail: [], data: [], error: [], cause: [] }",
];

let seed = 1;
const below = (limit: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % limit;
const modulePath = /\bnode:[\w/]+/g;

async function succeeds([call, ...operands]: Call) {
  if (/^console|emitWarning/.test(call)) return true;
  const text = `const seen = [] ${operands.map((operand, i) => `, $${i} = ${operand}`).join("")}; await (${call});`;
  try {
    await Promise.race([
      new Function("require", `return (async () => { ${text.replace(modulePath, 'require("$&")')} })()`)(require),
      Bun.sleep(5),
    ]);
    return true;
  } catch {
    return false;
  }
}

// Calls that succeed come first.
async function callsOf(entry: any, pool: string[], count: number) {
  const [, holder, member] = /^(.*)\.prototype([.[].*)$/.exec(entry.path) ?? [];
  const most = Math.min(3, Math.max(1, ...entry.overloads.map((overload: any) => overload.parameters.length)));
  const good: Call[] = [],
    bad: Call[] = [];
  for (let tries = 0; tries < 60 && good.length < count; tries++) {
    const operands = Array.from(
      { length: entry.kind === "Accessor" ? 1 : tries < 30 ? most : below(most + 1) },
      () => pool[below(pool.length)],
    );
    const list = operands.map((_, i) => "$" + i).join(", ");
    const callee = holder ? "$" + operands.length + member : entry.path;
    if (holder) operands.push(receivers[holder] ?? `new ${holder}(${below(3) ? plain[below(plain.length)] : ""})`);
    const sets = holder && pool !== plain && below(2);
    const call =
      entry.kind === "Accessor"
        ? sets
          ? `${callee} = $0`
          : callee
        : `${entry.kind === "Constructor" ? "new " : ""}${callee}(${list})`;
    ((await succeeds([call, ...operands])) ? good : bad).push([call, ...operands]);
  }
  return [...good, ...bad.slice(0, count > 1 || !good.length ? 1 : 0)];
}

const each = (operands: string[], text: (name: string, operand: string) => string) =>
  operands.map((operand, i) => text("$" + i, operand)).join(" ");
const declare = (operands: string[]) => each(operands, (name, operand) => `const ${name} = ${operand};`);
const eachObject = (operands: string[], text: (name: string) => string) =>
  each(operands, (name, operand) => (/^[[{]|^new Map/.test(operand) ? text(name) : ""));
const attempt = (call: string) => `async () => { try { return await (${call}); } catch (error) { return error; } }`;
const write = (name: string) =>
  `try { ${name}.added = 1; (${name}.list ?? ${name}.a ?? ${name}[0]).added = 1; } catch {}`;

// A thread runs whatever is behind the built-in.
const onThread = ([call, ...operands]: Call) =>
  `await new Thread(async () => { const seen = []; try { ${declare(operands)} await (${call}); } catch {} }).asyncJoin();`;
// It reads or calls what the main thread writes.
const withOperandsOfMain = ([call, ...operands]: Call) => `try { const seen = []; ${declare(operands)}
  await new Thread(async () => { try { await (${call}); } catch {} }).asyncJoin();
  seen.push(1); ${eachObject(operands, write)} } catch {}`;
// On the main thread it writes, or hands back, what a thread reads. And both may get the same result.
const besideThread = ([call, ...operands]: Call) => `try { const seen = []; ${declare(operands)}
  new Thread(() => { ${eachObject(operands, name => `${name}.added; ${name}.list?.length;`)} return seen.length; }).join();
  const first = await (${attempt(call)})(); ${write("first")}
  } catch {}
  try { const seen = []; ${declare(operands)}
  const run = async () => { const result = await (${attempt(call)})(); ${write("result")} };
  await run(); await new Thread(run).asyncJoin(); } catch {}`;

// A thread makes the call and keeps all that it sees. Then the main thread gets what it can from the result, or from the last operand,
// which is its own. Storing a cell that has not been published makes the verifier report it.
const explore = `(value, met) => { const visit = (it, depth) => { met.push(it); if (typeof it !== "object" || !it || !depth) return;
  it.catch?.(() => {});
  for (let on = it; on && on !== Object.prototype; on = Object.getPrototypeOf(on))
    for (const key of Reflect.ownKeys(on).slice(0, 60)) try { visit(it[key], depth - 1); } catch {}
  try { for (const item of Iterator.from(it[Symbol.iterator]()).take(4)) visit(item, depth - 1); } catch {} }; try { visit(value, 3); } catch {} }`;
function handOver([call, ...operands]: Call) {
  const form = (ofMain: boolean) => `try { const seen = [], box = {}, explore = ${explore};
    ${ofMain ? `const $${operands.length - 1} = box.it = ${operands.at(-1)};` : ""}
    new Thread(async () => { const kept = [];
      try { ${declare(ofMain ? operands.slice(0, -1) : operands)} ${each(operands, name => `kept.push(${name});`)}
        let result; (${attempt(call)})().then(it => (result = [it]));
        for (let i = 0; i < 20 && !result; i++) await new Promise(done => setTimeout(done, 1));
        const given = ${ofMain ? "box.it" : "result"}; explore(given, kept); box.it = given; } catch {}
      box.isReady = true; while (!box.isDone) await new Promise(done => setTimeout(done, 1)); return kept.length; });
    while (!box.isReady) await Bun.sleep(1);
    Bun.gc(true); explore(box.it, (box.met = [])); box.isDone = true; } catch {}`;
  return form(false) + (operands.length ? form(true) : "");
}

function programOf(parts: string[]) {
  const imports = new Set<string>();
  const body = parts.join("\n").replace(modulePath, path => (imports.add(path), path.replace(/\W/g, "_")));
  return `${[...imports].map(path => `import ${path.replace(/\W/g, "_")} from "${path}";`).join(" ")}\n${body}\nprocess.exit(0);\n`;
}

process
  .on("unhandledRejection", () => {})
  .on("uncaughtException", () => {})
  .removeAllListeners("warning");
const only = new RegExp(options.only);
const programs: [string, string][] = [];
for (const recipe of recipes.filter(([call]) => only.test(call))) {
  // A server would keep its thread alive.
  if (!recipe.join().includes(server)) programs.push([recipe[0], programOf([onThread(recipe), onThread(recipe)])]);
  for (const form of [withOperandsOfMain, besideThread]) programs.push([recipe[0], programOf([form(recipe)])]);
  if (options.publication) programs.push([recipe[0], programOf([handOver(recipe)])]);
}
for (const entry of table.entries) {
  if (
    !harmless.test(entry.path) ||
    !only.test(entry.path) ||
    entry.sameObjectAs ||
    !/Constructor|Function|Method|Accessor/.test(entry.kind)
  )
    continue;
  if (
    entry.overloads.every((overload: any) => overload.isUndeclared) ||
    /@|\(|takeHeapSnapshot|asyncIterator/.test(entry.path)
  )
    continue;
  seed = Number(Bun.hash.crc32(entry.path));
  await Bun.write("a", "[1]");
  programs.push([entry.path, programOf((await callsOf(entry, plain, 1)).map(onThread))]);
  if (entry.overloads.some((overload: any) => overload.parameters.length)) {
    for (const operand of [spy(), callback])
      programs.push([entry.path, programOf((await callsOf(entry, [operand], 1)).map(withOperandsOfMain))]);
  }
  const calls = await callsOf(entry, watchful, 3);
  programs.push([entry.path, programOf([...calls.map(withOperandsOfMain), ...calls.map(besideThread)])]);
  if (options.publication)
    programs.push([entry.path, programOf([...calls, ...(await callsOf(entry, natives, 6))].map(handOver))]);
}

// Every module, with or without rows or marks. No operand is a string, so none names a file, a host or a command.
const harmful =
  /^node:(child_process\.|cluster\.fork|inspector.*\.(open|waitForDebugger)|os\.setPriority|process\.(?!on$|emit|nextTick)|test\.run|v8\..*Snapshot|worker_threads\.Worker)|takeHeapSnapshot/;
// The timer makes the analysis tell the library apart.
const besideTimer = (head: string, onMain: string, body: string) => `${head} const seen = [];
  ${onMain}
  await Promise.race([Bun.sleep(3000), new Thread(async () => {
    ${body}
    await new Promise(done => setTimeout(done, 1));
  }).asyncJoin().catch(() => {})]);
  seen.push(1); process.exit(0);`;
const modules = [...builtinModules, "sqlite", "test"].map(name => name.replace(/^(node:)?/, "node:"));
for (const path of new Set(modules.filter(path => !/^node:(bun|undici$|ws$)/.test(path)))) {
  const exports = await import(path).catch(() => ({}));
  const names = Object.keys(exports).filter(name => name !== "default" && Object(exports[name]) === exports[name]);
  const some = names.find(name => Object.isExtensible(exports[name])) ?? "default";
  const forms = {
    default: [`import it from "${path}";`, "it"],
    named: [`import { ${some} as it } from "${path}";`, "it"],
    namespace: [`import * as it from "${path}";`, `it.${some}`],
    later: [`const it = await import("${path}");`, "it.default"],
    require: ["", `require("${path}")`],
  };
  for (const [form, [head, it]] of Object.entries(forms)) {
    const text = besideTimer(head, `try { ${it}.kept = seen; } catch {}`, `${it}.kept.push(1);`);
    if (only.test(`import ${path} ${form}`)) programs.push([`import ${path} ${form}`, text]);
  }
  for (const name of names.filter(name => typeof exports[name] === "function" && !harmful.test(`${path}.${name}`))) {
    if (!only.test(`export ${path}.${name}`)) continue;
    const call = (list: string) =>
      `try { (async () => { const result = await ${/^[A-Z]/.test(name) ? "new " : ""}it(${list}); result.on?.("error", () => {}); result.unref?.(); result.added = 1; })().catch(() => {}); } catch {}`;
    const calls = (object: string, callee: string) => ["", object, callee, `${object}, ${callee}`].map(call).join("\n");
    // Neither thread may get at what the other has handed over.
    const head = `import { ${name} as it } from "${path}";`;
    const body = `{ const seen = []; ${calls(spy(), callback)} }`;
    programs.push([`export ${path}.${name}`, besideTimer(head, calls(spy(), callback), body)]);
  }
}

const env = {
  ...process.env,
  BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1",
  BUN_AOT_WRITES_PROGRAM_ALONE: process.platform === "linux" ? "1" : "0",
  BUN_ENABLE_CRASH_REPORTING: "0",
  ...(options.publication && { BUN_JSC_verifyPublication: "1" }),
};
async function run(cwd: string, timeout: number, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env, timeout, killSignal: "SIGKILL", stdio: ["ignore", "ignore", "pipe"] });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  return { stderr, exitCode, hasCrashed: !!proc.signalCode && proc.signalCode !== "SIGKILL" };
}

const counts = { "followed in full": 0, "with untracked code on a thread": 0, "not run to the end": 0, failed: 0 };
const queue = programs.entries();
await Promise.all(
  Array.from({ length: +options.jobs }, async () => {
    for (const [index, [name, text]] of queue) {
      const cwd = join(folder, String(index));
      mkdirSync(cwd);
      await Promise.all([
        Bun.write(
          join(cwd, "main.mjs"),
          options.publication ? text.replace("process.exit(0)", "Bun.gc(true); $&") : text,
        ),
        Bun.write(join(cwd, "a"), "[1]"),
      ]);
      const build = options.interpret
        ? { exitCode: 0, stderr: "", hasCrashed: false }
        : await run(
            cwd,
            300_000,
            process.execPath,
            "compile",
            "main.mjs",
            options.publication ? "--aot-testing=PublishCells" : "--aot-testing=CheckSharingAtRunTime",
            ...(options["tell-library-apart"] ? ["--aot-testing=TellLibraryApart"] : []),
            "--explain=sharing",
            "--aot-threads=1",
            "--outfile=main.exe",
          );
      const command = options.interpret ? [process.execPath, "--useJSThreads", "main.mjs"] : [join(cwd, "main.exe")];
      const result = build.exitCode ? build : await run(cwd, 10_000, ...command);
      const failure =
        /(sharing check failed|internal compiler error|Publication can only be tracked|PUBLICATION: (edge|root|weak|hint|use|late)[:,]).*/.exec(
          result.stderr,
        )?.[0] ??
        (result.hasCrashed && "crashed");
      if (failure) console.log(`${name}: ${failure}\n  ${join(cwd, "main.mjs")}`);
      else if (!options.keep) rmSync(cwd, { recursive: true });
      counts[
        failure
          ? "failed"
          : result.exitCode
            ? "not run to the end"
            : /may run untracked|not analyzed/.test(build.stderr)
              ? "with untracked code on a thread"
              : "followed in full"
      ]++;
    }
  }),
);
console.log(counts);
process.chdir(tmpdir());
if (!counts.failed && !options.keep) rmSync(folder, { recursive: true });
process.exit(counts.failed ? 1 : 0);
