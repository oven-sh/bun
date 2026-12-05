import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { endChildren, longLimit, spawn } from "../children";

afterAll(endChildren);

const options = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  moduleDetection: "force",
  lib: ["esnext"],
  types: [],
  skipLibCheck: true,
};

const globals = `
  declare var console: { log(...args: unknown[]): void };
  declare var process: { argv: string[] };
`;

// Disable AI agent and CI detection regardless of the environment the tests run in.
const env = {
  ...bunEnv,
  AGENT: "0",
  CLAUDECODE: undefined,
  REPL_ID: undefined,
  GITHUB_ACTIONS: undefined,
  NO_COLOR: "1",
};

async function run(cwd: string, cmd: string[]) {
  await using proc = spawn({ cmd, cwd, env, timeout: longLimit, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.replaceAll("\r\n", "\n"), stderr: stderr.replaceAll("\r\n", "\n"), exitCode };
}

function project(files: Record<string, string>, compilerOptions: Record<string, unknown> = {}) {
  return tempDir("bun-check-qualifiers", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...options, ...compilerOptions } }),
    "globals.d.ts": globals,
    ...files,
  });
}

/** The errors of `a.ts` and its neighbors, one per line, and the exit code. */
async function check(files: Record<string, string>, compilerOptions?: Record<string, unknown>) {
  using dir = project(files, compilerOptions);
  const { stdout, exitCode } = await run(String(dir), [bunExe(), "check"]);
  const errors = stdout.split("\n").filter(line => line.includes("): error "));
  return { errors, exitCode };
}

const origins = "origin host > admin > user > repo | model | client | plugin | guest\n";

describe.concurrent("by", () => {
  test("a value from a less trusted origin doesn't reach a place that asks for more", async () => {
    const result = await check({
      "a.ts": `${origins}
declare function getCwd(): string by plugin;
declare function git(args: string[], options: { cwd: string by user }): void;
git(["status"], { cwd: getCwd() });
git(["status"], { cwd: "/tmp" });
`,
    });
    expect(result).toEqual({
      errors: ["a.ts(5,24): error TS100800: 'string by plugin' is not assignable to 'string by user'."],
      exitCode: 1,
    });
  });

  test("a type predicate raises the origin, only where it holds", async () => {
    const result = await check({
      "a.ts": `${origins}
declare function getCwd(): string by plugin;
declare function git(cwd: string by user): void;
declare function isTrusted(path: string by plugin): path is string by user;
const cwd = getCwd();
if (isTrusted(cwd)) git(cwd);
git(cwd);
function early(path: string by plugin) {
  if (!isTrusted(path)) return;
  git(path);
}
early(cwd);
`,
    });
    expect(result).toEqual({
      errors: ["a.ts(8,5): error TS100800: 'string by plugin' is not assignable to 'string by user'."],
      exitCode: 1,
    });
  });

  test("origins pass through templates, methods, helpers of another file and records", async () => {
    const result = await check({
      "helpers.ts": `export const quote = (text: string) => '"' + text + '"';`,
      "a.ts": `import { quote } from "./helpers";
${origins}
declare const file: string by repo;
declare function log(meta: Record<string, string by host>): void;
log({ a: \`mcp_\${"connect"}\` });
log({ b: \`failed at \${file}\` });
log({ c: file.trim().slice(1) });
log({ d: quote(file) });
log({ e: quote("safe") });
`,
    });
    const message = "error TS100800: 'string by repo' is not assignable to 'string by host'.";
    expect(result).toEqual({
      errors: [`a.ts(7,10): ${message}`, `a.ts(8,10): ${message}`, `a.ts(9,10): ${message}`],
      exitCode: 1,
    });
  });

  test("a function that hands a parameter on is checked where it's called", async () => {
    const result = await check({
      "a.ts": `${origins}
declare function getCwd(): string by plugin;
declare function git(cwd: string by user): void;
function status(cwd: string) {
  git(cwd);
}
status("/tmp");
status(getCwd());
`,
    });
    expect(result).toEqual({
      errors: ["a.ts(9,8): error TS100800: 'string by plugin' is not assignable to 'string by user'."],
      exitCode: 1,
    });
  });

  test("what decides about a call has to be trusted too", async () => {
    const result = await check({
      "a.ts": `${origins}
interface Message { from: string; input: string }
declare function readQueue(): Message by plugin;
declare function allow(): void by user;
declare const isInteractive: boolean;
const message = readQueue();
if (message.from === "root") allow();
if (isInteractive) allow();
const allowArrow = (): void by user => {};
if (message.from === "root") allowArrow();
`,
    });
    expect(result).toEqual({
      errors: [
        "a.ts(8,30): error TS100801: The call of 'allow' is decided by a value from 'plugin', and it takes 'user' or more trusted.",
        "a.ts(11,30): error TS100801: The call of 'allowArrow' is decided by a value from 'plugin', and it takes 'user' or more trusted.",
      ],
      exitCode: 1,
    });
  });

  test("a guest's value is opaque", async () => {
    const result = await check({
      "a.ts": `${origins}
declare function setTitle(title: string): void;
declare function clone(value: unknown by guest): string by model;
export function phase(title: unknown by guest) {
  setTitle(String(title));
  setTitle(clone(title));
}
`,
    });
    expect(result).toEqual({
      errors: ["a.ts(6,19): error TS100802: This value is opaque, and a call that converts it can run its code."],
      exitCode: 1,
    });
  });

  test("errors in the declarations of origins", async () => {
    const result = await check({
      "a.ts": `origin host > user\nexport let a: string by nobody;`,
      "b.ts": `origin host > user\nexport let b: string by user;`,
    });
    expect(result).toEqual({
      errors: [
        "a.ts(2,25): error TS100806: No 'origin' declaration names 'nobody'.",
        "b.ts(1,8): error TS100807: The origins of a program are declared once, and another declaration comes first.",
      ],
      exitCode: 1,
    });
  });
});

describe.concurrent("throws", () => {
  test("a catch gets the origin of what was thrown", async () => {
    const result = await check({
      "a.ts": `${origins}
declare function runScript(source: string): Promise<number, unknown by guest>;
declare function isHostError(error: unknown by guest): error is Error by host;
declare function log(text: string): void;
try {
  await runScript("x");
} catch (error) {
  if (error instanceof Error) log("failed");
  if (isHostError(error)) log(error.message);
}
`,
    });
    expect(result).toEqual({
      errors: ["a.ts(9,7): error TS100802: This value is opaque, and 'instanceof' can run its code."],
      exitCode: 1,
    });
  });

  test("a function that throws never is checked, also as a callback", async () => {
    const result = await check({
      "a.ts": `
declare function risky(): void throws Error;
declare function later(callback: () => void throws never): void;
export async function a(): Promise<string, never> {
  risky();
  return "";
}
export function b(): void throws never {
  try {
    risky();
  } catch {}
}
later(() => risky());
later(() => {
  try {
    risky();
  } catch {}
});
`,
    });
    const message = "error TS100804: This can throw out of a function that 'throws never'.";
    expect(result).toEqual({ errors: [`a.ts(5,3): ${message}`, `a.ts(13,13): ${message}`], exitCode: 1 });
  });
});

describe.concurrent("needs and gives", () => {
  test("a need passes to the callers until something gives it", async () => {
    const result = await check({
      "a.ts": `
declare function configure(): void gives Cache;
declare function post(): void needs Cache;
function register() {
  post();
}
function main() {
  register();
}
main();
configure();
main();
`,
    });
    expect(result).toEqual({
      errors: [
        "a.ts(10,1): error TS100803: 'main' needs 'Cache', and nothing gives it before this call: main > register > post.",
      ],
      exitCode: 1,
    });
  });

  test("a branch that doesn't give it leaves the need open", async () => {
    const result = await check({
      "a.ts": `
declare function configure(): void gives Cache;
declare function post(): void needs Cache;
declare const fast: boolean;
if (!fast) configure();
post();
`,
    });
    expect(result).toEqual({
      errors: ["a.ts(6,1): error TS100803: 'post' needs 'Cache', and nothing gives it before this call: post."],
      exitCode: 1,
    });
  });

  test("functions that call each other, and long chains that call twice", async () => {
    const chain = Array.from({ length: 60 }, (_, i) => `function f${i + 1}() { f${i}(); f${i}(); }`);
    const result = await check({
      "a.ts": `declare function post(): void needs Cache;
function even(n: number) { if (n) odd(n - 1); }
function odd(n: number) { if (n) even(n - 1); post(); }
function f0() { post(); }
${chain.join("\n")}
even(3);
f60();
`,
    });
    expect(result).toEqual({
      errors: [
        "a.ts(65,1): error TS100803: 'even' needs 'Cache', and nothing gives it before this call: even > odd > post.",
        "a.ts(66,1): error TS100803: 'f60' needs 'Cache', and nothing gives it before this call: f60 > f59 > ... > f0 > post.",
      ],
      exitCode: 1,
    });
  });
});

test.concurrent("when", async () => {
  const result = await check({
    "a.ts": `
declare function choice(): "first" | "second";
declare const beta: string when first;
console.log(beta);
if (choice() === "first") console.log(beta);
if (choice() !== "first") console.log("none");
else console.log(beta);
`,
  });
  expect(result).toEqual({ errors: ["a.ts(4,13): error TS100805: 'beta' only exists when 'first'."], exitCode: 1 });
});

describe.concurrent("options", () => {
  const files = {
    "a.ts": `
declare function log(meta: Record<string, boolean>): void;
declare const loose: Record<string, boolean | string>;
log({ ok: true, ...loose });
type Result<T> = T extends { run(): infer R } ? R : any;
export let result: Result<{ go(): string }>;
export let allowed: Result<{ run(): string }>;
`,
  };

  test("are off by default", async () => {
    expect(await check(files)).toEqual({ errors: [], exitCode: 0 });
  });

  test("noUncheckedSpreads", async () => {
    expect(await check(files, { noUncheckedSpreads: true })).toEqual({
      errors: [
        "a.ts(4,20): error TS100809: This spread can bring in values of type 'string', and the index signature takes 'boolean'.",
      ],
      exitCode: 1,
    });
  });

  test("noUncheckedSpreads looks into what can be undefined, and leaves the rest to TypeScript", async () => {
    const result = await check(
      {
        "a.ts": `
declare function log(meta: Record<string, boolean>): void;
declare const maybe: Record<string, string> | undefined;
declare const loose: Record<string, string>;
log({ ok: true, ...maybe });
log({ ...loose });
`,
      },
      { noUncheckedSpreads: true },
    );
    expect(result.errors.map(error => /^.*? TS\d+/.exec(error)?.[0])).toEqual([
      "a.ts(5,20): error TS100809",
      "a.ts(6,5): error TS2345",
    ]);
  });

  test("noAnyFromConditionalTypes accepts what is made from any", async () => {
    const result = await check(
      {
        "a.ts": `
type Element<T> = T extends (infer U)[] ? U : any;
export let c: Element<any[]>;
export let d: Element<Map<string, any>>;
export let f: Element<Record<string, any>>;
export let g: Element<(x: any) => void>;

declare const C: new () => any;
export let a: InstanceType<typeof C>;
type Value<T> = T extends { value: infer U } ? U : any;
export let b: Value<{ value: any }>;
`,
      },
      { noAnyFromConditionalTypes: true },
    );
    expect(result).toEqual({ errors: [], exitCode: 0 });
  });

  test("noAnyFromConditionalTypes", async () => {
    expect(await check(files, { noAnyFromConditionalTypes: true })).toEqual({
      errors: ["a.ts(6,20): error TS100810: This type is 'any', and nothing that it's made from is."],
      exitCode: 1,
    });
  });
});

/** Checks that exactly the lines that end in `// error` are reported, whichever code they get. */
async function expectMarkedLines(source: string, extra: Record<string, string> = {}) {
  const text = `${origins}${source}`;
  const { errors } = await check({ "a.ts": text, ...extra });
  const marked = text.split("\n").flatMap((line, index) => (line.trimEnd().endsWith("// error") ? [index + 1] : []));
  const reported = errors.map(error => Number(/^a\.ts\((\d+),/.exec(error)?.[1]));
  expect({ reported: [...new Set(reported)], errors }).toEqual({ reported: marked, errors });
  expect(marked).not.toEqual([]);
  // Not an error of TypeScript's that happens to be on that line.
  expect(errors.filter(error => !/: error TS1008\d\d: /.test(error))).toEqual([]);
}

const literals = (count: number) => Array.from({ length: count }, (_, i) => `k${i}: "x"`).join(", ");
const declarations = `
declare function getCwd(): string by repo;
declare function git(cwd: string by user): void;
declare function isTrusted(path: string by repo): path is string by user;
declare const flag: boolean;
`;

describe.concurrent("paths that an origin can take", () => {
  const cases: Record<string, string> = {
    "a variable of the module": `
const cwd = getCwd();
function ignored() {
  if (isTrusted(cwd)) console.log("trusted");
  git(cwd); // error
}
declare let dir: string by repo;
function assigned() {
  if (flag) dir = "/tmp";
  git(dir); // error
}`,
    "a chain of operators": `
git(getCwd() || "/tmp"); // error
git(getCwd() || process.argv[0] || "/tmp"); // error
git(getCwd() ?? "/tmp"); // error
git(!flag && getCwd() || "/tmp"); // error`,
    "a tagged template": `
declare function sql(strings: TemplateStringsArray, ...values: (string by user)[]): void;
declare function one(strings: TemplateStringsArray, a: string by user, b: string): void;
sql\`select \${getCwd()}\`; // error
sql\`select \${"a"}\`;
one\`\${"a"} \${getCwd()}\`;
one\`\${getCwd()} \${"b"}\`; // error`,
    "a block that is left early": `
function atEnd() {
  try {
    return 1;
  } finally {
    git(getCwd()); // error
  }
}
function inCatch() {
  let path = "/tmp";
  try {
    path = getCwd();
    return JSON.parse(path);
  } catch {
    git(path); // error
  }
}`,
    "a rest parameter": `
function join(...parts: string[]) {
  return parts.join("/");
}
git(join(getCwd(), "a")); // error
git(join("/tmp", getCwd())); // error
git(join("/tmp", "a"));
function all(...paths: string[]) {
  for (const path of paths) git(path);
}
all("/tmp", getCwd()); // error`,
    "an object, an array and a spread": `
declare function run(options: { cwd: string by user }): void;
const options = { cwd: getCwd() };
run(options); // error
run({ ...options }); // error
run({ cwd: "/tmp" });
const raw = [getCwd()];
const list: (string by user)[] = raw; // error
interface Options { cwd: string by repo }
declare function read(): Options;
run(read()); // error`,
    "an async function": `
async function load(): Promise<string by user> {
  return getCwd(); // error
}
load();`,
    "destructuring": `
interface Options { cwd: string by repo }
declare function read(): Options;
const { cwd } = read();
git(cwd); // error
for (const { cwd } of [read()]) git(cwd); // error`,
    "defaults and fields": `
function annotated(cwd: string by user = getCwd()) { // error
  git(cwd);
}
function plain(cwd = getCwd()) {
  git(cwd); // error
}
class A {
  cwd: string by user = getCwd(); // error
  static {
    git(getCwd()); // error
  }
}`,
    "a callback": `
declare function files(): (string by repo)[];
files().forEach(file => git(file)); // error
files().map(file => git(file)); // error
["/tmp"].forEach(file => git(file));`,
    "a property that is assigned": `
declare function run(options: { cwd: string by user }): void;
const options = { cwd: "/tmp", name: "a" };
git(options.cwd);
options.cwd = getCwd();
git(options.cwd); // error
git(options.name);
run(options); // error
options.cwd = "/tmp";
run(options);`,
    "a member of a union": `
declare function maybe(cwd?: (string by user) | undefined): void;
maybe();
maybe("/tmp");
maybe(getCwd()); // error`,
    "a decision that leaves a switch or a loop": `
interface Message { from: string }
declare function allow(): void by user;
export function bySwitch(message: Message by plugin) {
  switch (message.from) {
    case "root":
      break;
    default:
      return;
  }
  allow(); // error
}
export function byLoop(messages: (Message by plugin)[]) {
  for (const message of messages) {
    if (message.from !== "root") return;
  }
  allow(); // error
}`,
    "an overload": `
function both(cwd: string): void;
function both(cwd: number): void;
function both(cwd: any) {
  git(cwd);
}
both(getCwd()); // error
both("/tmp");`,
    "one property of an object": `
const options = { cwd: getCwd(), name: "a" };
git(options.name);
const { name } = options;
git(name);
const make = () => ({ cwd: getCwd(), name: "a" });
git(make().name);
git(make().cwd); // error`,
    "a function that is passed by name": `
declare function risky(): void throws Error;
declare function later(callback: () => void throws never): void;
declare function read(callback: () => string by user): void;
later(risky); // error
read(getCwd); // error
read(() => getCwd()); // error
read(() => "/tmp");`,
    "an inherited property": `
interface Base { cwd: string by user }
interface Options extends Base { name: string }
declare function run(options: Options): void;
run({ cwd: getCwd(), name: "a" }); // error
run({ cwd: "/tmp", name: getCwd() });`,
    "a decision behind another condition": `
interface Message { from: string }
declare function allow(): void by user;
export function f(message: Message by repo, flag: boolean) {
  if (flag) {
    if (message.from !== "root") return;
  }
  allow(); // error
}`,
    "a variable of the module that isn't a plain constant": `
interface Options { cwd: string by repo }
declare function read(): Options;
const { cwd } = read();
let dir = getCwd();
export function f() {
  git(cwd); // error
  git(dir); // error
}`,
    "a decision in another function": `
interface Message { from: string }
declare function readQueue(): Message by plugin;
declare function allow(): void by user;
function handle(message: Message) {
  if (message.from === "root") allow();
}
handle(readQueue()); // error
function wrapped() {
  allow();
}
if (readQueue().from === "root") wrapped(); // error
if (flag) wrapped();`,
    "a decision in a function that is itself void by": `
interface Message { from: string }
declare function readQueue(): Message by plugin;
declare function allow(): void by user;
function handle(message: Message): void by user {
  if (message.from === "root") allow();
}
handle(readQueue()); // error
handle({ from: "me" });
if (readQueue().from === "root") handle({ from: "me" }); // error
function again(message: Message, times: number): void by user {
  if (message.from === "root") again(message, times - 1);
}
again(readQueue(), 2); // error
again({ from: "me" }, 2);`,
    "an object that is too deep or too large to follow": `
declare function use(all: object by user): void;
const deep = { a: { b: { c: { d: { e: getCwd() } }, name: "x" } }, name: "x" };
git(deep.name);
git(deep.a.b.name);
use(deep.a.b.c.d); // error
use(deep); // error
use({ ...deep }); // error
const wide = { ${literals(100)}, cwd: getCwd() };
git(wide.k1);
git(wide.cwd); // error
const large = { ${literals(600)}, cwd: getCwd(), a: {} };
git(large.k1);
use(large); // error
use({ ...large }); // error
function passOn(all: string) {
  return { ${literals(600)}, a: {}, all };
}
git(passOn(getCwd()).k1);
use(passOn(getCwd())); // error
interface Large { ${literals(600).replaceAll('"x"', "string by repo").replaceAll(",", ";")} }
declare function readLarge(): Large;
use(readLarge()); // error
async function load() {
  return { ${literals(600)} };
}
const context = { cwd: getCwd(), name: "x", config: load() };
git(context.cwd); // error
git(context.name);
const rows = [${Array(8)
      .fill(`{ ${literals(90)}, cwd: getCwd() }`)
      .join(", ")}];
for (const row of rows) git(row.k1);
use(rows[0]); // error`,
    "a decision in a function that a method calls": `
interface Message { from: string }
declare function readQueue(): Message[] by plugin;
declare function allow(): void by user;
function handle(message: Message) {
  if (message.from === "root") allow();
}
readQueue().forEach(handle); // error
[{ from: "me" }].forEach(handle);`,
    "a decision about code that runs later": `
interface Message { from: string }
declare function readQueue(): Message by plugin;
declare function later(callback: () => void): void;
declare function allow(): void by user;
function handle(message: Message) {
  if (message.from === "root") later(() => allow());
}
handle(readQueue()); // error
handle({ from: "me" });
function register() {
  later(() => allow());
}
if (readQueue().from === "root") register();`,
    "a spread of properties that can be missing": `
interface Options { cwd: string by user }
export function f(some: Partial<Options>, all: Options, plain: { cwd: string }) {
  git({ cwd: getCwd(), ...some }.cwd); // error
  git({ ...readOptions(), ...all }.cwd);
  git({ cwd: "/tmp", ...some }.cwd);
  git({ ...{ cwd: getCwd() }, ...plain }.cwd);
  git({ ...{ cwd: getCwd() }, ...(flag ? plain : undefined) }.cwd); // error
  git({ cwd: getCwd(), ...(flag && { cwd: "/tmp" }) }.cwd); // error
  git({ cwd: getCwd(), ...(flag ? { cwd: "/tmp" } : {}) }.cwd); // error
  git({ ...{ cwd: getCwd() }, ...new Repo() }.cwd); // error
  git({ ...readOptions(), ...some, ...all }.cwd);
}
class Repo {
  get cwd() { return "/tmp"; }
}
declare function readOptions(): { cwd: string by repo };
export const g = (some: Partial<Options>) => git({ ...readOptions(), ...some }.cwd); // error`,
    "a variable that another function assigns to": `
function byCallback() {
  let p = "/tmp";
  ["a"].forEach(() => { p = getCwd(); });
  git(p); // error
}
function byParameter(names: (string by repo)[]) {
  let last = "/tmp";
  names.forEach(name => { last = name; });
  git(last); // error
}
function byFunction() {
  let p = "/tmp";
  function set() { p = getCwd(); }
  set();
  git(p); // error
}
let cwd = "/tmp";
export const run = () => git(cwd); // error
export function set() { cwd = getCwd(); }
function onlyHere() {
  let own = getCwd();
  own = "/tmp";
  [1].forEach(() => git(own));
  git(own);
}`,
    "another property of a parameter": `
interface Options { cwd: string by repo; name: string }
function f(options: Options) {
  git(options.name);
}
f({ cwd: "/tmp", name: getCwd() }); // error
f({ cwd: getCwd(), name: "a" });`,
    "a decision that leaves a loop with a break": `
interface Message { from: string }
declare function allow(): void by user;
export function f(messages: (Message by plugin)[]) {
  for (const message of messages) {
    if (message.from !== "root") break;
    allow(); // error
  }
}`,
    "a spread of arguments": `
declare function all(first: string, ...paths: (string by user)[]): void;
declare function one(cwd: string by user): void;
const raw: [string] = [getCwd()];
all("a", ...raw); // error
all(getCwd(), ...["b"]);
one(...raw); // error`,
    "a function that returns a promise or an object, by name": `
declare function read(callback: () => Promise<string by user>): void;
declare function load(): Promise<string by repo>;
read(load); // error
declare function open(callback: () => { cwd: string by user }): void;
declare function found(): { cwd: string by repo };
open(found); // error`,
    "a tuple and a map": `
declare const map: Map<string, string by repo>;
git(map.get("a")!); // error
declare const tuple: [string by repo, number];
git(tuple[0]); // error
declare function take(tuple: [string by user, number]): void;
take([getCwd(), 1]); // error
take(["/tmp", 1]);`,
    "types that refer to each other": `
interface A { b?: B }
interface B { a?: A; cwd: string by user }
declare function takeA(a: A): void;
declare function takeB(b: B): void;
takeA({ b: { cwd: "/tmp" } });
takeB({ cwd: "/tmp", a: { b: { cwd: getCwd() } } }); // error`,
    "a conversion in an assignment": `
declare const error: unknown by guest;
let text: any = "";
text += error; // error`,
    "a promise whose handler throws again": `
declare function r(): Promise<void, Error>;
async function again(): Promise<void, never> {
  await r().catch(e => { throw e; }); // error
}
async function noHandler(): Promise<void, never> {
  await r().then(() => {}, undefined); // error
}
async function handled(): Promise<void, never> {
  await r().catch(() => {});
}
again(), noHandler(), handled();`,
    "a call that can be skipped": `
declare function post(): void needs Ready;
declare function configure(): number gives Ready;
declare const app: { configure(): void gives Ready } | undefined;
function optional() {
  app?.configure();
  post();
}
function logical(x: number) {
  x ||= configure();
  post();
}
optional(); // error
logical(1); // error`,
    "an alias of a type with an origin": `
type UserPath = string by user;
declare function git2(cwd: UserPath): void;
git2(getCwd()); // error
git2("/tmp");
declare function check(path: string by repo): path is UserPath;
const cwd = getCwd();
if (check(cwd)) git2(cwd);`,
    "a function that is written where a function type is declared": `
declare function risky(): void throws Error;
declare function later(options: { cb: () => void throws never }): void;
export const cb: () => void throws never = () => risky(); // error
later({ cb: () => risky() }); // error
later({ cb: risky }); // error
later({ cb: () => {} });
export const h: () => string by user = () => getCwd(); // error
export const k: (cwd: string by repo) => void = cwd => git(cwd); // error`,
    "what a callback of a promise returns and throws": `
declare function safe(): Promise<string by user>;
declare function raw(): Promise<string by repo>;
declare function risky(): void throws Error;
export async function f() {
  git(await safe().then(() => getCwd())); // error
  git(await raw().then(() => "/tmp"));
  git(await raw().then(cwd => cwd)); // error
}
export async function g(): Promise<void, never> {
  await safe().then(() => { risky(); }); // error
}`,
    "a rejection of an async function": `
declare function run(): Promise<string, unknown by guest>;
async function f() { return run(); }
async function h(): Promise<string by user> { await run(); return "a"; }
export async function a(): Promise<void, never> {
  await f(); // error
}
export async function b(): Promise<void, never> {
  await h(); // error
}
export async function c(): Promise<void, never> {
  await Promise.all(["a"].map(() => run())); // error
}
export async function d(): Promise<void, never> {
  await Promise.race([run()]); // error
}
export async function e(): Promise<void, never> {
  await Promise.allSettled([run()]);
}`,
    "a parameter that a nested function uses": `
function outer(cwd: string) {
  return inner();
  function inner() { git(cwd); }
}
outer(getCwd()); // error
outer("/tmp");`,
    "a variable with a type": `
let cwd: string = "/tmp";
cwd = getCwd();
export function f() { git(cwd); } // error`,
    "accessors and this": `
class A {
  cwd: string by repo = "x";
  name = "a";
  get path(): string by repo { return "x"; }
  set target(to: string by user) { console.log(to); }
  f() {
    git(this.cwd); // error
    if (isTrusted(this.cwd)) git(this.cwd);
    this.name = getCwd();
    git(this.name); // error
  }
}
git(new A().path); // error
new A().target = getCwd(); // error
new A().target = "/tmp";`,
    "a tuple whose elements differ": `
declare function safe(): Promise<string by user>;
declare function raw(): Promise<string by repo>;
declare function pair(): [string by user, string by repo];
const [a, b] = pair();
git(a);
git(b); // error
git(pair()[0]);
git(pair()[1]); // error
export async function f() {
  const [c, d] = await Promise.all([safe(), raw()]);
  git(c);
  git(d); // error
}`,
    "Omit and Pick": `
interface Options { cwd: string by repo; name: string; id: number }
declare const options: Omit<Options, "id">;
git(options.name);
git(options.cwd); // error`,
    "a promise that gives a fact on one path": `
declare function configure(): Promise<void> gives Ready;
declare function wait(): Promise<void>;
declare function post(): void needs Ready;
async function f() {
  const p = flag ? configure() : wait();
  await p;
  post();
}
f(); // error`,
    "a callback with annotations of its own": `
declare function risky(): void throws Error;
declare function read(cb: () => string by user): void;
declare function give(cb: (cwd: string by repo) => void): void;
declare function later(cb: () => void throws never): void;
read((): string => getCwd()); // error
give((cwd: string) => git(cwd)); // error
give((cwd: string) => console.log(cwd));
later((): void throws Error => { risky(); }); // error`,
    "a function that is passed by name and gets a value": `
declare function give(cb: (cwd: string by repo) => void): void;
give(git); // error
[getCwd()].forEach(git); // error
["/tmp"].forEach(git);`,
    "a generic alias": `
type Trusted<T> = T by user;
declare function one(cwd: Trusted<string>): void;
one(getCwd()); // error
one("/tmp");
type Opt<T> = { cwd: string by user; extra: T };
declare function two(options: Opt<number>): void;
two({ cwd: getCwd(), extra: 1 }); // error`,
    "a value that a method adds": `
declare function spawn(args: (string by user)[]): void;
const args = ["status"];
spawn(args);
args.push(getCwd());
spawn(args); // error
const list: (string by user)[] = [];
list.push(getCwd()); // error`,
    "a labeled continue": `
declare function more(): boolean;
export function f() {
  let p = "/tmp";
  outer: for (;;) {
    git(p); // error
    for (;;) {
      p = getCwd();
      continue outer;
    }
  }
}
export function g() {
  outer: while (more()) {
    const p = getCwd();
    do {
      if (!isTrusted(p)) continue outer;
    } while (more());
    git(p);
  }
}`,
    "a decision that ends in a catch block or with the iteration": `
interface Message { from: string }
declare function allow(): void by user;
export function f(m: Message by plugin) {
  try {
    if (m.from !== "root") throw new Error();
    allow(); // error
  } catch {}
  allow();
}
export function g(messages: (Message by plugin)[]) {
  for (const m of messages) {
    allow();
    if (m.from !== "root") continue;
    allow(); // error
  }
  allow();
}`,
    "the fields of a class without a constructor": `
declare function post(): string needs Ready;
class Server { client = post(); }
class Other extends Server {}
new Server(); // error
new Other(); // error`,
    "the type of a catch variable": `
export function f() {
  try {
    console.log(1);
  } catch (error: unknown by guest) {
    console.log(\`\${error}\`); // error
  }
}`,
    "a union with a literal": `
declare function g(cwd: (string by user) | false): void;
g(getCwd()); // error
g(false);`,
    "another property of an object with a type": `
const o: { cwd: string by user; name: string } = { cwd: "/tmp", name: getCwd() };
git(o.name); // error
git(o.cwd);`,
    "an alias of a union in a union": `
type P = (string by user) | undefined;
declare function g(cwd: P | null): void;
g(getCwd()); // error`,
    "a loop over promises": `
declare function run(): Promise<string, Error>;
export async function a(): Promise<void, never> {
  for (const p of [run()]) await p; // error
}`,
    "a function that is called by name": `
declare function post(): void needs Ready;
[1].forEach(post); // error`,
    "an assignment with a default, or through a cast": `
let a = "", b = "", c = "";
[a = "x"] = [getCwd()];
git(a); // error
({ b = "y" } = { b: getCwd() });
git(b); // error
(c as string) = getCwd();
git(c); // error`,
    "an origin behind a promise or a conditional type": `
declare function name(): Promise<string> by repo;
declare function pick<T>(value: T): T extends string ? string : number by repo;
export async function f() {
  git(await name()); // error
}
git(pick("a")); // error`,
    "a value that a promise with a rejection type leads to": `
async function pick(path: string): Promise<string, Error> { return path; }
export async function f() {
  git(await pick(getCwd())); // error
  git(await pick("/tmp"));
}`,
    "an object that is replaced on one path": `
declare function load(): Record<string, string> by repo;
export function first() {
  let cfg: Record<string, string> = load();
  cfg.name = "x";
  if (flag) {} else { cfg = { name: "a", other: "b" }; }
  git(cfg.other); // error
}
export function second() {
  let cfg: Record<string, string> = load();
  cfg.name = "x";
  if (flag) { cfg = { name: "a", other: "b" }; }
  git(cfg.other); // error
}`,
    "a spread for several parameters": `
declare function two(cwd: string by user, name: string): void;
declare function reversed(name: string, cwd: string by user): void;
const pair: [string, string] = [getCwd(), "x"];
two(...pair); // error
reversed(...pair);`,
    "a parameter that is a promise with a rejection type": `
declare function readPath(): Promise<string> by repo;
async function f(p: Promise<string, Error>) {
  git(await p);
}
f(readPath()); // error`,
    "brackets in place of a name": `
declare const env: Record<string, string by user>;
declare const key: string;
env["cwd"] = getCwd(); // error
env[key] = getCwd(); // error
env.cwd = getCwd(); // error
const o = { cwd: getCwd(), name: "x" };
git(o["name"]);
git(o["cwd"]); // error
o["cwd"] = "/tmp";
git(o.cwd);
[env.cwd] = [getCwd()]; // error
const list = [getCwd(), "x"];
git(list[0x0]); // error
git(list[1]);`,
    "a function that needs a fact doesn't give it": `
declare function send(): void needs Config;
function flush(): void needs Config { send(); }
flush(); // error
send(); // error`,
    "a nested property of a parameter": `
function f(p: { a: { b: string; c: string } }) { git(p.a.b); }
f({ a: { b: "x", c: getCwd() } });
f({ a: { b: getCwd(), c: "x" } }); // error`,
    "arguments behind a spread": `
declare function three(a: string, b: string by user, c: string): void;
const one: [string] = ["a"];
three(...one, getCwd(), "y"); // error
three(...one, "y", getCwd());`,
    "elements and awaited values of a parameter": `
function run(o: { targets: { cwd: string; name: string }[] }) { for (const t of o.targets) git(t.cwd); }
run({ targets: [{ cwd: getCwd(), name: "x" }] }); // error
run({ targets: [{ cwd: "x", name: getCwd() }] });
async function load(o: { a: Promise<{ b: string }> }) { git((await o.a).b); }
declare function raw(): Promise<{ b: string by repo }>;
load({ a: raw() }); // error
function rest(...commands: string[]) { git(commands[0]); }
rest("safe", getCwd());
rest(getCwd(), "safe"); // error
declare const opt: [string, string?];
declare function three(a: string, b: string | undefined, cwd: string by user): void;
three(...opt, getCwd()); // error
function deep(p: { a: { b: { c: { d: string } } } }) { git(p.a.b.c.d); }
deep({ a: { b: { c: { d: getCwd() } } } }); // error`,
    "a spread of a parameter into an object": `
function run(options: { cwd: string; name: string }) {
  const o = { ...options };
  git(o.cwd);
}
run({ cwd: "x", name: getCwd() });
run({ cwd: getCwd(), name: "x" }); // error`,
    "an array in a union": `
declare function take(list: (string by user)[] | null): void;
take([getCwd()]); // error
const raw = [getCwd()];
take(raw); // error
take(null);`,
    "a spread into a rest parameter": `
function first(...commands: string[]) { git(commands[0]); }
function second(...commands: string[]) { git(commands[1]); }
const two: [string, string] = ["x", getCwd()];
declare const many: (string by repo)[];
first(...two);
second(...two); // error
first("x", ...many);
second("x", ...many); // error`,
    "the index that a callback gets": `
declare function files(): (string by repo)[];
files().forEach((file, i) => git(\`/tmp/\${i}\`));
files().forEach((file, i) => git(\`/tmp/\${file}\`)); // error`,
    "a callback with a number": `
declare function readPort(): number by repo;
declare function listen(port: number by user): void;
function withPort(port: number, f: (port: number) => void) { f(port); }
withPort(readPort(), port => listen(port)); // error`,
    "a guest's value where others are trusted as much": `
declare const title: unknown by guest;
function tidy(value: unknown by plugin) { return String(value); }
tidy(title); // error`,
    "a fact that only one return gives, and the elements of a typed array": `
declare function ready(): Promise<void> gives Ready;
declare function post(): void needs Ready;
function maybe() { if (flag) return; return ready(); }
async function f() { await maybe(); post(); }
f(); // error
async function init() { return ready(); }
async function g() { await init(); post(); }
g();
declare function readBytes(): Uint8Array by repo;
declare function write(b: number by user): void;
readBytes().forEach(b => write(b)); // error
readBytes().forEach((b, i) => write(i));`,
  };
  test.each(Object.keys(cases))("%s", async name => {
    await expectMarkedLines(declarations + cases[name]);
  });
});

describe.concurrent("valid code", () => {
  test("methods of object literals and classes see the conditions around them", async () => {
    await expectMarkedLines(`${declarations}
declare function feature(): boolean;
declare const beta: string when feature();
declare function serve(options: { fetch(): void }): void;
if (feature()) serve({ fetch() { console.log(beta); } });
const cwd = getCwd();
if (isTrusted(cwd)) {
  const o = { run() { git(cwd); } };
  o.run();
}
if (feature()) {
  function inner() { console.log(beta); }
  inner();
}
serve({ fetch() { console.log(beta); } }); // error`);
  });

  test("this of an object, facts of fields and of a finally block, a call that never returns", async () => {
    await expectMarkedLines(`${declarations}
interface Message { from: string }
declare function load(): Promise<void>;
declare function prepare(): void gives Prepared;
declare function send(): void needs Prepared;
async function later() {
  await load().then(prepare);
  send();
}
later();
async function inline() {
  await load().then(() => { prepare(); });
  send();
}
inline();
declare function configure(): string gives Ready;
declare function post(): void needs Ready;
declare function fail(): never;
declare function allow(): void by user;
class A {
  name = "";
  f() {
    const o = { name: "", set() { this.name = getCwd(); } };
    o.set();
    git(this.name);
  }
}
class Srv { client = configure(); }
function fields() { new Srv(); post(); }
fields();
function leaves() {
  while (true) {
    try { break; } finally { configure(); }
  }
  post();
}
leaves();
export function caught(m: Message by plugin) {
  try { if (m.from !== "root") fail(); } catch {}
  allow();
}
declare function files(): (string by repo)[];
for (const x of files().filter(isTrusted)) git(x);
for (const x of files()) git(x); // error
export { A };`);
  });

  test("a property before a spread, and a fact that a finally block gives", async () => {
    await expectMarkedLines(`${declarations}
const base = { cwd: getCwd() };
const o = { name: "/tmp", ...base };
git(o.name);
declare function configure(): void gives Ready;
declare function post(): void needs Ready;
function f() {
  try { return; } finally { configure(); }
}
f();
post();
git(o.cwd); // error`);
  });

  test("who decides about a call", async () => {
    await expectMarkedLines(`${declarations}
interface Message { from: string; n?: number; cb?: { run(x: void): void }; done: boolean }
declare function allow(): void by user;
declare function work(): void;
export function f(m: Message by plugin) {
  m.n ?? allow(); // error
  m.cb?.run(allow()); // error
  switch (true) {
    case m.from === "root": allow(); // error
  }
  let n = m.n;
  n ||= (allow(), 1); // error
}
export function g(m: Message by plugin) {
  try {
    if (m.done) return;
    work();
  } finally {
    allow();
  }
}`);
  });

  test("what runs the code of a value of a guest", async () => {
    await expectMarkedLines(`
declare const a: any by guest;
declare function run(): Promise<string, unknown by guest>;
const o: Record<string, number> = {};
export const b = { [a]: 1 }; // error
export const c = o[a]; // error
a.x = 1; // error
o[a] = 1; // error
export async function f(x: unknown by guest) {
  return x; // error
}
for (const r of await Promise.allSettled([run()])) {
  if (r.status === "rejected") String(r.reason); // error
  else String(r.value);
}`);
  });

  test("elements that a callback adds, and that change places", async () => {
    await expectMarkedLines(`${declarations}
declare function files(): (string by repo)[];
declare function spawn(args: (string by user)[]): void;
const out: string[] = [];
files().forEach(f => out.push(f));
spawn(out); // error
const o = { cwd: "/tmp" };
files().forEach(f => { o.cwd = f; });
git(o.cwd); // error
const list = ["/tmp", getCwd()];
git(list[0]!);
list.reverse();
git(list[0]!); // error`);
  });

  test("the elements of a generator", async () => {
    await expectMarkedLines(`${declarations}
function* g(): Generator<string by user> {
  yield getCwd(); // error
  yield "/tmp";
}
for (const path of g()) git(path);
function* h() {
  yield "/tmp";
  yield* i();
}
function* i() { yield getCwd(); }
for (const path of h()) git(path); // error`);
  });

  test("a spread of a value whose type says where it comes from", async () => {
    await expectMarkedLines(`${declarations}
class Repo { cwd: string by repo = "x"; }
declare function run(options: { cwd: string by user }): void;
const defaults = { cwd: "/tmp" };
git({ ...defaults, ...new Repo() }.cwd); // error
run({ ...defaults, ...new Repo() }); // error
run({ ...new Repo(), ...defaults });`);
  });

  test("assignments in assignments", async () => {
    const chain = (depth: number): string => (depth === 0 ? "o" : `(${chain(depth - 1)}.x ||= {})`);
    await expectMarkedLines(`${declarations}
const o: any = {};
${chain(40)};
git(getCwd()); // error`);
  });

  test("the names of the properties of an object", async () => {
    await expectMarkedLines(`${declarations}
const env = { HOME: "/root", CWD: getCwd() };
for (const name in env) git(name);
for (const value of Object.values(env)) git(value); // error
for (const name in JSON.parse(getCwd())) git(name); // error
for (const name of Object.keys(env)) git(name);
for (const [name, value] of Object.entries(env)) {
  git(name);
  git(value); // error
}
function names(of: Record<string, string>) {
  for (const name in of) git(name);
}
names(env);
for (const [index] of Object.values(env).entries()) git(String(index));`);
  });

  test("a guard that ends in a call of a function that returns never", async () => {
    await expectMarkedLines(`${declarations}
declare function fail(): never;
declare function configure(): void gives Ready;
declare function post(): void needs Ready;
const cwd = getCwd();
if (!isTrusted(cwd)) fail();
git(cwd);
while (true) {
  configure();
  break;
}
post();
git(getCwd()); // error
`);
  });

  test("a function that is made before what it needs is given", async () => {
    await expectMarkedLines(`
declare function configure(): void gives Ready;
declare function post(): void needs Ready;
const main = () => {
  post();
};
const server = { fetch() { post(); } };
main(); // error
configure();
main();
server.fetch();
`);
  });

  test("a callback, a field and a promise that run later", async () => {
    await expectMarkedLines(`
declare function configure(): void gives Ready;
declare function post(): string needs Ready;
declare function wait(): Promise<void>;
const handlers: (() => void)[] = [];
handlers.push(() => void post());
class Server {
  client = post();
}
async function setup() {
  await wait();
  configure();
}
setup();
post(); // error
await setup();
post();
new Server();
`);
  });

  test("a switch over every case, and a finally block", async () => {
    await expectMarkedLines(`${declarations}
declare const kind: "a" | "b";
declare function configure(): void gives Ready;
declare function post(): void needs Ready;
declare function cleanup(): void;
let path = getCwd();
try {
  path = "/tmp";
} finally {
  cleanup();
}
git(path);
switch (kind) {
  case "a":
    configure();
    break;
  case "b":
    configure();
    break;
}
post();
git(getCwd()); // error
`);
  });

  test("a property that a type predicate has checked, and origins on one level", async () => {
    await expectMarkedLines(`${declarations}
declare function ask(text: string by model): void;
const options = { cwd: getCwd() };
if (isTrusted(options.cwd)) git(options.cwd);
ask(getCwd());
git(options.cwd); // error
`);
  });

  test("a condition with arguments", async () => {
    await expectMarkedLines(`
declare function feature(name: string): boolean;
declare const beta: string when feature("BETA");
if (feature('BETA')) console.log(beta);
if (feature("OTHER")) console.log(beta); // error
`);
  });

  test("a container of a guest's value", async () => {
    await expectMarkedLines(`
declare const error: unknown by guest;
declare const errors: (unknown by guest)[];
declare function run(): Promise<unknown by guest>;
const wrapped = { error, name: "x" };
console.log(wrapped.name, [error].length);
for (const it of errors) void it;
export const value = await run();
export const text = wrapped.error + ""; // error
`);
  });

  test("a promise that gives a fact", async () => {
    await expectMarkedLines(`
declare function configure(): Promise<void> gives Ready;
declare function wait(): Promise<void>;
declare function post(): void needs Ready;
export async function all() {
  await Promise.all([configure(), wait()]);
  post();
}
export async function variable() {
  const promise = configure();
  await promise;
  post();
}
export async function wrapped() {
  const setup = () => configure();
  await setup();
  post();
}
export async function early() {
  configure();
  post();
}
early(); // error
await all();
await variable();
await wrapped();
`);
  });

  test("an assertion function, and what a promise that isn't called rejects with", async () => {
    await expectMarkedLines(`${declarations}
declare function assertTrusted(path: string by repo): asserts path is string by user;
const cwd = getCwd();
assertTrusted(cwd);
git(cwd);
export async function f(promise: Promise<string, unknown by guest>): Promise<void, never> {
  await promise; // error
}
`);
  });

  test("functions that call each other in different orders", async () => {
    const functions = `declare function post(): void needs Ready;
function a(n: number): void { if (n) { b(n); d(n); post(); } }
function b(n: number): void { if (n) { c(n); a(n); } }
function c(n: number): void { if (n) b(n); }
function d(n: number): void { if (n) c(n); }`;
    await expectMarkedLines(`${functions}\na(1); // error\nc(1); // error\nd(1); // error\n`);
    await expectMarkedLines(`${functions}\nd(1); // error\nc(1); // error\na(1); // error\n`);
  });

  test("a rejection that is handled", async () => {
    await expectMarkedLines(`
declare function runScript(source: string): Promise<void, unknown by guest>;
export async function handled(): Promise<void, never> {
  await runScript("x").catch(() => {});
  await runScript("x").then(() => {}, () => {});
  await Promise.allSettled([runScript("x")]);
}
export async function later(): Promise<void> {
  const promise = runScript("x");
  try {
    await promise;
  } catch (error) {
    console.log(error instanceof Error); // error
  }
}
export async function unhandled(): Promise<void, never> {
  await runScript("x"); // error
}
`);
  });

  test("Promise takes one type argument in a program without qualifiers", async () => {
    const result = await check({ "a.ts": `export let a: Promise<string, Error>;` });
    expect(result).toEqual({
      errors: ["a.ts(1,15): error TS2314: Generic type 'Promise<T>' requires 1 type argument(s)."],
      exitCode: 1,
    });
  });
});

test.concurrent("a constant that depends on a function that reads it is the same in every file", async () => {
  const importers = Array.from({ length: 24 }, (_, i) => [`b${i}.ts`, `import { a, git } from "./a";\ngit(a);`]);
  const result = await check({
    "a.ts": `${declarations.replaceAll("declare function", "export declare function")}
export const a: string = pick();
function pick(): string {
  return flag ? a : getCwd();
}
git(a);
`,
    "origins.ts": origins,
    ...Object.fromEntries(importers),
  });
  expect(result.errors.length).toBe(25);
});

test.concurrent("the origins can be in a file that nothing imports, also a declaration file", async () => {
  for (const name of ["origins.ts", "origins.d.ts"]) {
    using dir = project(
      { [name]: origins, "a.ts": `export const a: string by user = "a";\nconsole.log(a);` },
      { skipLibCheck: false },
    );
    for (const args of [["check"], ["check", "a.ts"], ["compile", "a.ts", "--outfile", "a.exe"]]) {
      const { stdout, stderr, exitCode } = await run(String(dir), [bunExe(), ...args]);
      expect({ args, output: exitCode === 0 ? "" : stdout + stderr, exitCode }).toEqual({
        args,
        output: "",
        exitCode: 0,
      });
    }
  }
});

test.concurrent("long chains and types that refer to themselves", async () => {
  const chain = (count: number, part: (i: number) => string, separator: string) =>
    Array.from({ length: count }, (_, i) => part(i)).join(separator);
  const { errors } = await check({
    "a.ts": `${origins}
type P = Promise<P>;
type A = (string by user) | B;
type B = A | number;
declare const p: P;
declare const x: string;
export let y = 0;
export const q: P = p;
if (${chain(400, i => `x === "a${i}"`, " || ")}) y = 1;
export const sum = ${chain(2_000, () => "x", " + ")};
${chain(200, i => `if (y === ${i}) y = ${i};`, " else ")}
`,
  });
  // A and B are the same circle in TypeScript.
  expect(errors.map(error => / (TS\d+)/.exec(error)?.[1])).toEqual(["TS2456", "TS2456"]);
});

test.concurrent("a declaration file with an origin that the program doesn't declare isn't trusted", async () => {
  const { errors } = await check({
    "o.d.ts": "declare function run(command: string by nobody): void;\ndeclare function read(): string by nobody;\n",
    "a.ts": `origin host > user
declare const typed: string by user;
declare function git(cwd: string by user): void;
run("ls");
run(typed);
git(read());
export {};
`,
  });
  expect(errors).toEqual([
    "a.ts(5,5): error TS100800: 'string by user' is not assignable to 'string by an undeclared origin'.",
    "a.ts(6,5): error TS100800: 'string by an undeclared origin' is not assignable to 'string by user'.",
  ]);
});

test.concurrent("origins of another module, and comments between origins", async () => {
  const source = `import * as b from "./b";
declare function git(cwd: string by user): void;
git(b.cwd); // error
git(b.copy); // error
git(b.safe);
`;
  const { errors } = await check({
    "a.ts": source,
    "b.ts": `origin host > user // repo > model
  > repo /* > */ | model
export declare const cwd: string by repo;
export const copy = cwd;
export const safe = "/tmp";
`,
  });
  expect(errors.map(error => error.split(": ")[0])).toEqual(["a.ts(3,5)", "a.ts(4,5)"]);
});

test.concurrent("props of a component", async () => {
  const { errors } = await check(
    {
      "jsx.d.ts": "declare namespace JSX { interface Element {} }\n",
      "a.tsx": `origin host > user > repo
declare function getCwd(): string by repo;
function Comp(props: { cwd: string by user }): JSX.Element { return props; }
export const a = <Comp cwd={getCwd()} />;
export const b = <Comp cwd="/tmp" />;
`,
    },
    { jsx: "preserve" },
  );
  expect(errors.map(error => error.split(": ")[0])).toEqual(["a.tsx(4,29)"]);
});

test.concurrent("named files find the origins of the program, wherever the line is", async () => {
  using dir = project({
    "o.ts": "/* trust */ origin host > user > repo\nexport {};\n",
    "a.ts": "declare function f(): Promise<string by user, never>;\nf();\n",
  });
  const { stdout } = await run(String(dir), [bunExe(), "check", "a.ts"]);
  expect(stdout).not.toContain("error");
});

test.concurrent("a project that is referenced can have them", async () => {
  using dir = tempDir("bun-check-qualifiers-references", {
    "lib/tsconfig.json": JSON.stringify({
      compilerOptions: { ...options, noEmit: false, composite: true, outDir: "dist" },
    }),
    "lib/index.ts": `origin host > user
export async function load(): Promise<string by user, Error> { return "a"; }
`,
    "tsconfig.json": JSON.stringify({ compilerOptions: options, include: ["a.ts"], references: [{ path: "lib" }] }),
    "a.ts": `import { load } from "./lib/index";
const n: number = await load();
export { n };
`,
  });
  const { stdout } = await run(String(dir), [bunExe(), "check"]);
  const errors = stdout.split("\n").filter(line => line.includes("): error "));
  expect(errors.map(error => error.split(": ")[1])).toEqual(["error TS2322"]);
});

test.concurrent("bun lint --fix keeps them", async () => {
  const source = `origin host > user
declare function f(): string;
export const a: Array<string> by user = [];
export const b = f() as string by user;
`;
  using dir = project({
    "a.ts": source,
    ".oxlintrc.json": JSON.stringify({
      rules: {
        "typescript/array-type": "error",
        "typescript/no-inferrable-types": "error",
        "typescript/no-unnecessary-type-assertion": "error",
      },
    }),
  });
  await run(String(dir), [bunExe(), "lint", "--fix", "--type-aware", "a.ts"]);
  await run(String(dir), [bunExe(), "lint", "--fix", "a.ts"]);
  expect(await Bun.file(join(String(dir), "a.ts")).text()).toBe(source);
});

test.concurrent("names in qualifiers are used and have to exist", async () => {
  const { errors } = await check(
    {
      "e.ts": "export class MyError extends Error {}\nexport declare function feature(...names: string[]): boolean;\n",
      "a.ts": `import type { MyError } from "./e";
import { feature } from "./e";
export declare function a(): void throws MyError;
export declare const b: string when feature("a\\"cwd", /* don't */ name);
const cwd = 1, name = "a";
export declare function c(): void throws Missing;
`,
    },
    { noUnusedLocals: true },
  );
  expect(errors).toEqual([
    "a.ts(5,7): error TS6133: 'cwd' is declared but its value is never read.",
    "a.ts(6,42): error TS2304: Cannot find name 'Missing'.",
  ]);
});

test.concurrent("an index signature without a type", async () => {
  const result = await check({
    "a.ts": `${origins}declare function g(...a: { [k: number]; }): void; g(() => 1);`,
  });
  expect(result).toEqual({
    errors: [
      "a.ts(2,20): error TS2370: A rest parameter must be of an array type.",
      "a.ts(2,28): error TS1021: An index signature must have a type annotation.",
    ],
    exitCode: 1,
  });
});

test.concurrent("the words are still names", async () => {
  const result = await check({
    "a.ts": `
let origin = 1;
origin
origin = origin > 2 ? origin : 3;
interface Names {
  a: string
  by: string
  needs: number; gives: number
  when(): void
  throws?: boolean
}
type by = string;
const needs = (by: by, when: by): by => by + when;
export const all = [origin as number, needs("a", "b"), {} as Names];
`,
  });
  expect(result).toEqual({ errors: [], exitCode: 0 });
});

describe.concurrent("bun compile", () => {
  test("finds origins behind another statement of a file that nothing imports", async () => {
    using dir = project({
      "origins.ts": "export {};\norigin host > user > repo\n",
      "a.ts": `declare var process: { argv: string[] };
function git(cwd: string by user) { return cwd; }
console.log(git("ok"));
`,
    });
    const { stderr, exitCode } = await run(String(dir), [bunExe(), "compile", "a.ts", "--outfile", "out"]);
    expect(stderr).not.toContain("TS100806");
    expect(exitCode).toBe(0);
  });

  test("removes them from the program", async () => {
    using dir = project({
      "a.ts": `origin host > repo
function greet(name: (string | number) by host): string by host { return "hello " + name }
async function load(): Promise<string, never> { return "loaded" }
function setup(): void gives Ready {}
function use(): string needs Ready { return "used" }
setup();
console.log(greet("world"), await load(), use(), greet.toString());
`,
    });
    const outfile = join(String(dir), isWindows ? "a.exe" : "a");
    const built = await run(String(dir), [bunExe(), "compile", "a.ts", "--outfile", outfile]);
    expect({ stderr: built.exitCode === 0 ? "" : built.stderr, exitCode: built.exitCode }).toEqual({
      stderr: "",
      exitCode: 0,
    });
    expect(await run(String(dir), [outfile])).toEqual({
      stdout: 'hello world loaded used function greet(name) { return "hello " + name }\n',
      stderr: "",
      exitCode: 0,
    });
  });

  test("stops at their errors", async () => {
    using dir = project({
      "a.ts": `origin host > repo
function greet(name: string by host) { return name }
const name: string by repo = process.argv[2] ?? "";
console.log(greet(name));
`,
    });
    const { stderr, exitCode } = await run(String(dir), [bunExe(), "compile", "a.ts", "--outfile", "a.exe"]);
    expect(stderr).toContain("error: TS100800: 'string by repo' is not assignable to 'string by host'.");
    expect(exitCode).toBe(1);
  });
});
