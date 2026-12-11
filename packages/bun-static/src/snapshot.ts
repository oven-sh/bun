// Runs the top-level statements that come before the program's first contact with the outside world.
// What they leave behind is the constant heap that the rest is compiled against.

import { inputsOf, isModuleLevel, postpone, resultsOf } from "./postpone";
import { parse } from "acorn";
import { readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join } from "node:path";
import { types } from "node:util";
import vm from "node:vm";
import type { Unit } from "./engine";
import { EARLY_CLOCK, rulesOf, Signatures } from "./signatures";
import {
  boundNames,
  children,
  functions,
  HIDDEN,
  isClass,
  isFunction,
  resolve,
  type Fn,
  type Node,
  type Var,
} from "./scope";

/** A direct `eval` in the scope where a function was created. */
export type Env = (code: string, value?: unknown) => any;
export interface Closure {
  fn: Fn;
  env: Env;
  home?: object;
  /** For a method of a run-time class, the build-time closure that makes the class. */
  within?: Closure;
  receiver?: string | Function;
  /** The built-in that it replaces, and the arguments that make the engine run that instead if they are the engine's. */
  native?: unknown;
  inspects?: number[];
}
export interface Global {
  id: number;
  v: Var;
  env: Env;
  value: unknown;
  initialized: boolean;
  constant: boolean;
}
export type Key = string | symbol;
/** Runs no getter. */
export function functionName(f: unknown): string | undefined {
  const name = Object.getOwnPropertyDescriptor(Object(f), "name")?.value;
  return typeof name === "string" ? name : undefined;
}
/** What a program does not spell, it hardly uses, and inference need not allow for. */
const SPELLINGS = {
  spreadable: /isConcatSpreadable/,
  patternProtocol: /Symbol\.(match|replace|search|split)/,
  indices: /\bindices\b/,
  lastMatch: /RegExp(\.(\$|last|left|right|input)|\[)/,
  defining: /definePropert|__define[GS]etter__/,
  closing: /preventExtensions|\.seal\b/,
  uncaught: /uncaughtException/i,
  emitterOptions: /captureRejections|defaultMaxListeners|errorMonitor|prototype\.(setM|_m)axListeners|"warning"/,
  timeZone: /\bTZ\b|setTimeZone/,
  groups: /\bconsole\.group/,
};
/** The closure that made an object. It is only stored if something asks for `.constructor`. */
export const MAKER = HIDDEN + "maker";
export const isHidden = (key: Key) => typeof key === "string" && key.startsWith(HIDDEN);

/** Data of the host that is the same in every process. */
const CONSTANTS = /^node:(buffer\.k\w+Length|http\.METHODS|zlib\.Z_(?!MAX_CHUNK)\w+)$/;
const ENV = "(__code,__value)=>eval(__code)";
const BUILD_TIME_LIMIT_MS = 5000;
const MAX_POSTPONED = 40;

const registerAll = (declared: Node[]) =>
  declared.map(f => (f.id.v.value === f ? `__fn(${f.id.name},${f.fn.id},${ENV});` : "")).join("");

function instrument(n: Node, source: string): string {
  const text = instrumentParts(n, source);
  if (n.ordinal !== undefined && n.parent.block === n)
    return `{__enter(${n.ordinal});try${text}finally{__leave(${n.ordinal})}}`;
  if (n.ordinal !== undefined) return `__enter(${n.ordinal});${text}\n;__leave(${n.ordinal});`;
  const target =
    n.type === "AssignmentExpression"
      ? n.left
      : n.type === "UpdateExpression"
        ? n.argument
        : /^For(In|Of)/.test(n.parent.type) && n.parent.right === n && n.parent.left;
  const isRead = n.v?.postponed && !n.written && n.v.refs.some((r: Var["refs"][0]) => r.node === n);
  const used = [...(target ? boundNames(target) : []), ...(isRead ? [n] : [])].filter(id => id.v?.postponed);
  return used.length
    ? `${n.parent.shorthand ? `${n.name}:` : ""}(${used.map(id => `__use(${id.v.id})`)},${text})`
    : text;
}
function instrumentParts(n: Node, source: string): string {
  // A private method cannot be reached without an instance, so it becomes a member of the prototype.
  if (n.isMethod) {
    const key = `Symbol.for(${JSON.stringify(n.slot)})`;
    return n.parent.type === "BinaryExpression" ? key : `[${key}]`;
  }
  if (n.object?.meta?.name === "import" && n.property.name === "require") return "__module";
  if (n.meta?.name === "import") return "__outside()";
  let text = "";
  let at = n.start;
  for (const c of n.shorthand ? [n.value] : children(n).sort((a, b) => a.start - b.start)) {
    let gap = source.slice(at, c.start);
    if (c.isMethod && n.type === "MemberExpression" && !n.optional) gap = gap.replace(/\.\s*$/, "");
    text += gap + instrument(c, source);
    at = c.end;
  }
  text += source.slice(at, n.end);

  const isBody = isFunction(n.parent) && n.parent.body === n;
  const stop = isBody && (n.parent.async ? "__never()" : n.parent.generator && "__outside()");
  if (n.type === "BlockStatement") {
    const marker = isBody ? `/*@${n.parent.fn.id}*/` : "";
    return `{${stop ? `return ${stop};` : ""}${registerAll(n.scope.functions)}${text.slice(1, -1)}${marker}}`;
  }
  if (n.type === "ClassBody") return `{static{__class(this,${n.parent.ctor.id},${ENV})}${text.slice(1)}`;
  const isMethod = (p: Node) => p.type === "MethodDefinition" || p.method || p.kind === "get" || p.kind === "set";
  if (n.type === "ObjectExpression" && n.properties.some(isMethod)) text = `__methods(${text},${ENV})`;
  else if (isFunction(n) && n.type !== "FunctionDeclaration" && !isMethod(n.parent))
    text = `(__fn(${text},${n.fn.id},${ENV}))`;
  return stop || text;
}

function load(source: string, prelude: boolean) {
  const program: Node = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true });
  const main = resolve(program, prelude);
  const awaits = (n: Node): boolean =>
    n.type === "AwaitExpression" || n.await || (!isFunction(n) && children(n).some(awaits));
  program.async = awaits(program);
  const tracked: Node[] = [];
  const track = (n: Node) => {
    if ((isModuleLevel(n) && !n.directive) || n.parent?.block === n) n.ordinal = tracked.push(n) - 1;
    if (n.callee?.name === "__later") for (const v of resultsOf(n.arguments[0])) v.postponed = true;
    children(n).forEach(track);
  };
  if (!prelude) track(program);
  const texts = new Map<Node, string>();
  for (const s of program.body) {
    const text = instrument(s, source);
    texts.set(s, awaits(s) ? `__outside();${text}` : text);
  }
  const script = (run: Node[]) => {
    const rest = program.body.filter((s: Node) => !run.includes(s));
    return `(${program.async ? "async " : ""}function(){"use strict";try{__env(${ENV});${registerAll(main.scope.functions)}
      ${run.map((s, i) => `__at(${i});${texts.get(s)}`).join("\n;")}
      ;__at(${run.length});return;${rest.map((s: Node) => texts.get(s)).join("\n;")}
    }catch(e){__threw(e)}})()`;
  };
  return { main, script, tracked, statements: program.body as Node[] };
}

/** Whether evaluating a declaration earlier than written can only remove a TDZ error. */
function isInert(s: Node, done: Node[]): boolean {
  if (s.type === "FunctionDeclaration") return true;
  const inert = (n: Node): boolean => {
    if (isFunction(n) || (n.type === "Literal" && !n.regex)) return true;
    if (n.type === "MemberExpression") return n.object.name === "Symbol" && !n.object.v && !n.computed;
    if (!isClass(n)) return false;
    const base = n.superClass;
    if (base && base.type !== "Identifier") return false;
    if (base?.v && (base.v.reassigned || !declaredIn(base.v, done))) return false;
    return n.body.body.every(
      (m: Node) =>
        m.type !== "StaticBlock" && (!m.computed || inert(m.key)) && (!m.static || !m.value || inert(m.value)),
    );
  };
  if (s.type !== "VariableDeclaration") return isClass(s) && inert(s);
  return s.declarations.every(
    (d: Node) =>
      d.id.v && !d.id.v.reassigned && (isClass(d.init) ? inert(d.init) : s.kind !== "var" && isFunction(d.init)),
  );
}

const declaredIn = (v: Var, statements: Node[]) =>
  v.kind === "function" || statements.some(s => s.start < v.ready && v.ready <= s.end);

export class Snapshot {
  main: Fn;
  signatures: Signatures;
  /** Top-level statements that ran during the build, and those that are left. */
  done: Node[];
  rest: Node[];
  env!: Env;
  prelude!: Env;
  realm: any;
  closures!: Map<unknown, Closure>;
  /** Built-in function to the prelude function that replaces it. */
  natives!: Map<unknown, unknown>;
  builtins!: Set<unknown>;
  /** Stand-ins such as `process.stdout`, where a missing member is unsupported rather than `undefined`. */
  hosts!: Set<unknown>;
  /** The members of built-in objects before the program ran. The prelude relies on them. */
  library!: Map<unknown, any>;
  missingGlobals!: Set<string>;
  /** How the engine finds its own version of a built-in: a global or a module, then steps. */
  paths!: Map<unknown, unknown[]>;
  /** Functions of stand-ins that only the engine can run. */
  stubs = new Set<unknown>();
  /** What inference has spent, over all of its runs. */
  work = 0;
  units = new Map<Node, Unit>();
  standIns = new Set<unknown>();
  prototypes = new Set<unknown>();
  #globals = new Map<Var, Global[]>();
  /** The functions that the program starts with, and what each could see when it was due. */
  postponed = new Map<unknown, unknown[] | undefined>();
  #pending = new Set<Var>();
  /** The module-level statements and `try` blocks that were running when the outside world was touched, from the outermost. */
  #running: number[] = [];
  #buildTime?: number;
  #nextGlobal = 0;
  #privateFields: Function[] = [];
  #properties = new Map<unknown, Map<Key, PropertyDescriptor>>();

  /** Environment variables that the build took to be unset. The executable checks that they are. */
  unset!: Set<string>;
  #prototypeFor = new Map<Fn, object>();

  constructor(
    public source: string,
    public assumeEnv = false,
    signatures = "",
    /** Whether there is an engine to fall back to. */
    public mixed = false,
    /** A static hash is no stream, so one that the engine may get has to be made there. */
    public sharesHashes = false,
  ) {
    const text = ["prelude.js", "library.js", "regexp.js", "protocol.js", "host.js", "node.js"].map(f =>
      readFileSync(join(import.meta.dir, "../runtime", f), "utf8"),
    );
    const preludeSource = text.join("\n").replace(/\$\$(?=[a-z])/g, HIDDEN);
    const prelude = load(preludeSource, true);
    const intrinsics = new Set(preludeSource.match(/\$[a-z]\w+(?=\()/g));
    let program = load(source, false);
    if (rulesOf(signatures).includes(EARLY_CLOCK)) this.#buildTime = Date.now();
    const run = (statements: Node[], timeout?: number) =>
      this.#run(intrinsics, prelude.script(prelude.statements), program.script(statements), timeout);

    // A statement that stops halfway has already changed the heap, so the prefix runs again in a new realm.
    let count = run(program.statements, BUILD_TIME_LIMIT_MS);
    const first = { source, program, count };
    const rejected = new Set<string>();
    for (let attempt = 0, running = this.#running; attempt < MAX_POSTPONED; attempt++) {
      const next = postpone(
        source,
        running.map(n => program.tracked[n]),
        rejected,
      );
      if (!next) break;
      const before = program;
      program = load(next.source, false);
      this.source = next.source;
      const reached = run(program.statements, BUILD_TIME_LIMIT_MS);
      if (this.#keepsOrder()) [source, count, running] = [next.source, reached, this.#running];
      else (rejected.add(next.statement), (program = before));
    }
    if (count === first.count) ({ source, program } = first);
    this.source = source;
    this.done = program.statements.slice(0, count);
    this.rest = [];
    for (const s of program.statements.slice(count)) (isInert(s, this.done) ? this.done : this.rest).push(s);
    if (run(this.done) !== this.done.length) {
      this.done = program.statements.slice(0, count);
      this.rest = program.statements.slice(count);
      if (run(this.done) !== count) throw new Error("unsupported: module initialization that is not deterministic");
    }
    for (const [o, members] of this.library) {
      for (const key of Reflect.ownKeys(members)) {
        const now = Object.getOwnPropertyDescriptor(o, key);
        if (!now || !Object.is(now.value, members[key].value) || now.get !== members[key].get)
          throw new Error(`unsupported: replacing the built-in ${String(key)}`);
      }
    }
    this.main = program.main;
    this.signatures = new Signatures(signatures, this.main, source, this.realm);
    for (const f of this.closures.keys()) this.prototypes.add(Object.getOwnPropertyDescriptor(f, "prototype")?.value);
  }

  #keepsOrder() {
    return this.postponed.entries().every(([f, before]) => {
      const now = inputsOf(this, f, this.#pending);
      return before && now?.length === before.length && now.every((x, n) => Object.is(x, before[n]));
    });
  }
  #run(intrinsics: Set<string>, prelude: string, program: string, timeout?: number): number {
    const context = vm.createContext(vm.constants.DONT_CONTEXTIFY);
    const realm = (this.realm = vm.runInContext("globalThis", context));
    const closures = (this.closures = new Map());
    const privateFields: Function[] = (this.#privateFields = []);
    this.natives = new Map();
    this.hosts = new Set();
    const paths = (this.paths = new Map());
    const step = (how: string, key: Key) => [how, typeof key === "symbol" ? { symbol: key.description } : key];
    const inherits = (path: any[]) => path.some(step => step[0] === "prototype");
    const locate = (...roots: [unknown, unknown[]][]) => {
      for (const [o, path] of roots) {
        // What a host object inherits from depends on the modules that are loaded.
        const isBetter = paths.has(o) && this.standIns.has(o as object) && inherits(paths.get(o)) && !inherits(path);
        if (Object(o) !== o || (paths.has(o) && !isBetter)) continue;
        paths.set(o, path);
        for (const key of o === realm ? [] : Reflect.ownKeys(o as object))
          for (const [how, member] of Object.entries(isHidden(key) ? {} : Object.getOwnPropertyDescriptor(o, key)!))
            if (Object(member) === member) roots.push([member, [...path, step(how, key)]]);
        roots.push([Object.getPrototypeOf(o), [...path, ["prototype"]]]);
      }
      return roots[0][0];
    };
    this.builtins = new Set();
    const counterparts = new Map<object, object>();
    for (const name of Object.getOwnPropertyNames(realm)) {
      counterparts.set((globalThis as any)[name]?.prototype, realm[name]?.prototype);
      for (let o = realm[name]?.prototype; o; o = Object.getPrototypeOf(o)) this.builtins.add(o);
    }
    let reached = 0;
    let stopped = false;
    let thrown: unknown;
    const running: number[] = [];
    this.#running = [];
    this.postponed.clear();
    this.#pending.clear();
    const outside = () => {
      if (!stopped) this.#running = [...running];
      stopped = true;
      throw new Error("unsupported: looking into a host API");
    };
    const methods = (home: object, env: Env) => {
      for (const key of Reflect.ownKeys(home)) {
        const { value, get, set } = Object.getOwnPropertyDescriptor(home, key)!;
        for (const f of [value, get, set]) {
          if (typeof f !== "function" || closures.has(f)) continue;
          const id = /\/\*@(\d+)\*\/\}$/.exec(Function.prototype.toString.call(f));
          if (!id) continue;
          const fn = functions[+id[1]];
          closures.set(f, { fn, env, home });
          if (fn.node.parent.key?.isMethod) Object.defineProperty(f, "name", { value: `#${fn.name}` });
        }
      }
      return home;
    };
    this.unset = new Set();
    this.prelude = code => this.env(code);
    let overrides: Record<string, object> = {};
    const standIns = new Map<unknown, object>();
    // Has the names of a host object's members, so that feature tests work, but none of its data.
    const mirror = (real: any, path: string, into?: object): object => {
      if (typeof overrides[path] === "function") into = overrides[path];
      const ours = Object.getOwnPropertyDescriptors((into !== overrides[path] && overrides[path]) || {});
      delete overrides[path];
      if (standIns.has(real)) return Object.defineProperties(standIns.get(real)!, ours);
      const unsupported = (name: string) => {
        // Making one of these has no effect, so the engine can do it when the object is first used.
        const defer = (args: unknown[]) => {
          const method = name === "TextEncoder" ? "encode" : "decode";
          const o = realm.__host(Object.create(stub.prototype, { [method]: { value: stub.prototype[method] } }));
          paths.set(o, [name, ["new", args, paths.size]]);
          this.standIns.add(o);
          return o;
        };
        const stub = this.prelude("unsupportedFunction")(
          `the host API ${name}`,
          this.mixed && /^Text(De|En)coder$/.test(name) && defer,
        );
        return (this.stubs.add(stub), stub);
      };
      const callable = typeof real === "function";
      const out = into ?? (callable ? unsupported(path) : new realm.Object());
      standIns.set(real, out);
      this.standIns.add(out);
      if (callable) Object.defineProperties(out, { name: { value: real.name }, length: { value: real.length } });
      if (callable && real.prototype) out.prototype = mirror(real.prototype, `${path}.prototype`, out.prototype);
      Object.defineProperties(out, ours);
      const parent = !callable && Object.getPrototypeOf(real);
      if (parent)
        Object.setPrototypeOf(
          out,
          counterparts.get(parent) ?? (this.builtins.has(parent) ? parent : mirror(parent, `${path}.__proto__`)),
        );
      for (
        let o = real;
        o &&
        o !== Uint8Array.prototype &&
        o !== Object.prototype &&
        o !== realm.Object.prototype &&
        o !== Function.prototype;
        o = Object.getPrototypeOf(o)
      ) {
        for (const key of Reflect.ownKeys(o)) {
          if (Object.hasOwn(out, key)) continue;
          const name = `${path}.${String(key)}`;
          // The members of these are expensive to create.
          let { value, enumerable } =
            real === Bun || real === process
              ? { value: undefined, enumerable: true }
              : Object.getOwnPropertyDescriptor(o, key)!;
          if (path === "node:util" || (real === process && /^(nextTick|hrtime|on)$/.test(String(key))))
            value = real[key];
          if (CONSTANTS.test(name)) {
            out[key] = realm.JSON.parse(JSON.stringify(real[key]));
            continue;
          }
          const member =
            typeof value === "function" || value === types || name === "node:path.posix"
              ? { value: mirror(value, name), writable: true }
              : { get: unsupported(name), set: unsupported(name) };
          Object.defineProperty(out, key, { ...member, enumerable: enumerable && o === real, configurable: true });
        }
      }
      return out;
    };
    const assume = (_: object, name: Key) => void (typeof name === "string" && this.unset.add(name));
    const environment = new Proxy(new realm.Object(), {
      get: (o, name) => (name in o ? o[name] : assume(o, name)),
      has: (o, name) => name in o || !!assume(o, name),
      getOwnPropertyDescriptor: assume,
      set: outside,
      ownKeys: outside,
      deleteProperty: outside,
      defineProperty: outside,
    });
    this.hosts.add(environment);
    this.#properties.set(environment, new Map());
    for (const name of intrinsics) realm[name] = outside;
    Object.assign(realm, {
      __mixed: this.mixed,
      __sharesHashes: this.sharesHashes,
      __mentions: Object.fromEntries(
        Object.entries(SPELLINGS).map(([what, pattern]) => [what, pattern.test(this.source)]),
      ),
      __inspects: (native: unknown, ...positions: number[]) => (this.closure(native)!.inspects = positions),
      __alias: (o: unknown, original: unknown) => paths.set(o, paths.get(original)),
      __mirror: mirror,
      __source: (f: unknown) => closures.get(f)?.fn.prelude === false && this.sourceOf(closures.get(f).fn, f),
      __isBuiltin: isBuiltin,
      __types: types,
      __now: () => this.#buildTime ?? outside(),
      __arch: process.arch,
      __versions: process.versions,
      __environment: () => (this.assumeEnv ? environment : outside()),
      __module: (name: string) =>
        isBuiltin(name)
          ? locate([
              mirror(require(name), name.replace(/^(node:)?/, "node:")),
              [name === "bun" ? "Bun" : name.includes(":") ? name : `node:${name}`],
            ])
          : outside(),
      __outside: outside,
      __enter: (n: number) => (stopped ? outside() : running.push(n)),
      __leave: (n: number) => (running.length = running.lastIndexOf(n)),
      __use: (id: number) => this.#pending.values().some(v => v.id === id) && outside(),
      __postpone: (f: unknown) => {
        for (const v of resultsOf(closures.get(f).fn.node)) this.#pending.add(v);
        this.postponed.set(f, inputsOf(this, f, this.#pending));
      },
      __never: () => ((stopped = true), new Promise(() => {})),
      __methods: methods,
      __env: (env: Env) => (this.env = env),
      __at: (index: number) => (stopped ? outside() : (reached = index)),
      __threw: (error: unknown) => (thrown = error),
      __fn(f: Function, id: number, env: Env) {
        closures.set(f, { fn: functions[id], env });
        return Object.defineProperty(f, "name", { value: functions[id].name });
      },
      __class(f: Function, id: number, env: Env) {
        closures.set(f, { fn: functions[id], env, home: f.prototype });
        for (const { key } of functions[id].classNode.body.body)
          if (key?.slot && !key.isMethod)
            privateFields.push(env(`o => #${key.name} in o && { ${key.slot}: o.#${key.name} }`));
        methods(f, env);
        methods(f.prototype, env);
      },
      __native: (native: unknown, replacement: unknown, receiver?: Closure["receiver"]) => {
        this.natives.set(native, replacement);
        Object.assign(closures.get(replacement), { native, receiver });
      },
      __host: (members: object) => {
        const get = (o: any, key: Key) => (Object.hasOwn(o, key) ? o[key] : outside());
        const host = new Proxy(members, { get, set: outside, has: outside });
        this.hosts.add(host);
        return host;
      },
    });
    vm.runInContext(prelude, context);
    if (thrown) throw thrown;
    this.prelude = this.env;

    overrides = this.prelude("HOST");
    this.builtins.add(this.prelude("ARGUMENTS")).add(this.prelude("Bytes").prototype);

    const absent = Object.getOwnPropertyNames(globalThis).filter(name => !(name in realm));
    const impure = [
      "console",
      "Intl",
      "Temporal",
      "WeakRef",
      "FinalizationRegistry",
      "WebAssembly",
      "Atomics",
      "Proxy",
    ];
    const own = Object.getOwnPropertyNames(realm).filter(name => name in globalThis && !impure.includes(name));
    locate(...own.map((name): [unknown, string[]] => [realm[name], [name]]));
    // Other modules lead to these, and would not find their overrides.
    for (const name of ["events", "assert"])
      if (new RegExp(`"(node:)?${name}"`).test(this.source)) realm.__module(name);
    this.missingGlobals = new Set(["require", "module", "exports", "__dirname", "__filename"]);
    for (const name of [...absent, ...impure, ...this.missingGlobals]) {
      const get = (real = (globalThis as any)[name]) =>
        this.missingGlobals.has(name) ? outside() : real && locate([mirror(real, name), [name]]);
      Object.defineProperty(realm, name, { get, set: outside, configurable: true });
    }
    // The modules of the same names lead to these objects too, and would not find their overrides.
    for (const name of ["process", "console", "Buffer"]) Object.defineProperty(realm, name, { value: realm[name] });
    this.builtins.add(realm.Buffer.prototype);
    const iterators = vm.runInContext(
      `[[], "", new Map(), new Set()].map(o => o[Symbol.iterator]().__proto__)`,
      context,
    );
    const generator = vm.runInContext("(function* () {}).prototype.__proto__", context);
    const library = [
      realm,
      realm.Math,
      realm.Date,
      realm.Date.prototype,
      realm.Promise,
      realm.Promise.prototype,
      realm.Number,
      realm.Object,
      realm.String,
      generator,
      ...iterators,
      ...this.builtins,
    ];
    this.library = new Map(library.map(o => [o, Object.getOwnPropertyDescriptors(o)]));
    delete this.library.get(realm.Math).random;
    delete this.library.get(realm.Date).now;
    reached = 0;
    try {
      vm.runInContext(`/^/.test("")`, context);
      vm.runInContext(program, context, { timeout });
      if (realm.__mentions.lastMatch) this.prelude("keepLastMatch")();
    } catch (error: any) {
      if (error.code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw error;
    }
    return reached;
  }

  /** For `new` on a closure, whose `.prototype` the program cannot get at. */
  prototypeFor(fn: Fn): object | undefined {
    if (fn.prelude || fn.node.async || fn.node.type === "ArrowFunctionExpression" || fn.node.parent.method) return;
    const get = this.prelude("slotGetter")(MAKER);
    if (!this.#prototypeFor.has(fn))
      this.#prototypeFor.set(fn, Object.create(this.realm.Object.prototype, { constructor: { get } }));
    return this.#prototypeFor.get(fn);
  }

  isPrototypeForClosures(o: unknown) {
    return this.#prototypeFor.values().some(prototype => prototype === o);
  }
  sourceOf(fn: Fn | undefined, f: unknown) {
    const node = fn?.parent && !fn.prelude && (fn.classNode ?? fn.node);
    if (!node) return `function ${functionName(f) ?? ""}() { [native code] }`;
    const whole = node.parent.type === "MethodDefinition" || node.parent.method ? node.parent : node;
    return this.source.slice(whole.start, whole.end).replace(/^static /, "");
  }

  closure(f: unknown): Closure | undefined {
    return this.closures.get(this.natives.get(f) ?? f);
  }

  global(v: Var, env: Env): Global {
    const topLevel = !v.fn.parent && v.scope === v.fn.scope;
    const known = this.#globals.get(v) ?? [];
    this.#globals.set(v, known);
    let value: unknown;
    let initialized = true;
    try {
      value = env(v.name);
    } catch {
      initialized = false;
    }
    let found = known.find(g => topLevel || g.env === env);
    if (!found && v.reassigned && initialized && v.kind !== "const") {
      // Two closures share a variable if a write through one shows through the other.
      const probe = {};
      env(`${v.name}=__value`, probe);
      found = known.find(g => g.initialized && g.env(v.name) === probe);
      env(`${v.name}=__value`, value);
    }
    if (found) return found;
    const constant = initialized && !v.reassigned && (v.scope !== this.main.scope || declaredIn(v, this.done));
    known.push({ id: this.#nextGlobal++, v, env, value, initialized, constant });
    return known.at(-1)!;
  }

  /** Own properties other than elements, with the internal slots of built-ins as the prelude lays them out. */
  properties(o: any): Map<Key, PropertyDescriptor> {
    let out = this.#properties.get(o);
    if (out) return out;
    this.#properties.set(o, (out = new Map()));
    const indexed = Array.isArray(o) || ArrayBuffer.isView(o);
    if (indexed && (o as any).length > 2 ** 24) throw new Error("unsupported: a build-time array this long");
    const hidden = [
      this.prelude("internalSlots")(o, types.isMap(o), types.isSet(o), types.isRegExp(o)),
      this.paths.has(o) && { [HIDDEN + "path"]: JSON.stringify(this.paths.get(o)) },
      ...this.#privateFields.map(read => read(Object(o))),
    ];
    if (types.isSharedArrayBuffer(o)) throw new Error("unsupported: a shared buffer made during the build");
    if (types.isArrayBuffer(o) && o.resizable) throw new Error("unsupported: resizable buffers");
    if (types.isGeneratorObject(o)) throw new Error("unsupported: a generator object made during the build");
    for (const source of [...hidden.filter(Boolean), Object(o)]) {
      for (const key of Reflect.ownKeys(source)) {
        if (indexed && typeof key === "string" && /^(\d+|length)$/.test(key)) {
          const d = Object.getOwnPropertyDescriptor(o, key)!;
          if (
            "value" in d &&
            (key === "length" || (d.enumerable && (d.configurable || Object.isSealed(o)))) &&
            (d.writable || Object.isFrozen(o))
          )
            continue;
          throw new Error("unsupported: an array element with attributes");
        }
        if (key === "lastIndex" && types.isRegExp(o)) continue;
        const name = typeof key === "symbol" && isHidden(key.description ?? "") ? key.description! : key;
        out.set(name, Object.getOwnPropertyDescriptor(source, key)!);
      }
    }
    return out;
  }
}
