// Runs the top-level statements that come before the program's first contact with the outside world.
// What they leave behind is the constant heap that the rest is compiled against.

import { parse } from "acorn";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { types } from "node:util";
import vm from "node:vm";
import { children, functions, HIDDEN, isClass, isFunction, resolve, type Fn, type Node, type Var } from "./scope";

/** A direct `eval` in the scope where a function was created. */
export type Env = (code: string, value?: unknown) => any;
export interface Closure {
  fn: Fn;
  env: Env;
  home?: object;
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
export const isHidden = (key: Key) => typeof key === "string" && key.startsWith(HIDDEN);

const ENV = "(__code,__value)=>eval(__code)";
const BUILD_TIME_LIMIT_MS = 5000;

const registerAll = (declared: Node[]) =>
  declared.map(f => (f.id.v.value === f ? `__fn(${f.id.name},${f.fn.id},${ENV});` : "")).join("");

function instrument(n: Node, source: string): string {
  // A private method cannot be reached without an instance, so it becomes a member of the prototype.
  if (n.isMethod) {
    const key = `Symbol.for(${JSON.stringify(n.slot)})`;
    return n.parent.type === "BinaryExpression" ? key : `[${key}]`;
  }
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
  const texts = new Map<Node, string>();
  for (const s of program.body) {
    const text = instrument(s, source).replaceAll("import.meta", m => (hasImportMeta(s) ? "__outside()" : m));
    texts.set(s, awaits(s) ? `__outside();${text}` : text);
  }
  const script = (run: Node[]) => {
    const rest = program.body.filter((s: Node) => !run.includes(s));
    return `(${program.async ? "async " : ""}function(){"use strict";try{__env(${ENV});${registerAll(main.scope.functions)}
      ${run.map((s, i) => `__at(${i});${texts.get(s)}`).join("\n;")}
      ;__at(${run.length});return;${rest.map((s: Node) => texts.get(s)).join("\n;")}
    }catch(e){__threw(e)}})()`;
  };
  return { main, script, statements: program.body as Node[] };
}

const hasImportMeta = (n: Node): boolean => n.meta?.name === "import" || children(n).some(hasImportMeta);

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
  /** Stand-ins such as `process`, where a missing member is unsupported rather than `undefined`. */
  hosts!: Set<unknown>;
  /** The members of built-in objects before the program ran. The prelude relies on them. */
  library!: Map<unknown, any>;
  missingGlobals!: Set<string>;
  prototypes = new Set<unknown>();
  #globals = new Map<Var, Global[]>();
  #nextGlobal = 0;
  #privateFields: Function[] = [];
  #properties = new Map<unknown, Map<Key, PropertyDescriptor>>();

  constructor(source: string) {
    const text = ["prelude.js", "regexp.js"].map(f => readFileSync(join(import.meta.dir, "../runtime", f), "utf8"));
    const preludeSource = text.join("\n").replace(/\$\$(?=[a-z])/g, HIDDEN);
    const prelude = load(preludeSource, true);
    const intrinsics = new Set(preludeSource.match(/\$[a-z]\w+(?=\()/g));
    const program = load(source, false);
    const run = (statements: Node[], timeout?: number) =>
      this.#run(intrinsics, prelude.script(prelude.statements), program.script(statements), timeout);

    // A statement that stops halfway has already changed the heap, so the prefix runs again in a new realm.
    const count = run(program.statements, BUILD_TIME_LIMIT_MS);
    this.done = program.statements.slice(0, count);
    this.rest = [];
    for (const s of program.statements.slice(count)) (isInert(s, this.done) ? this.done : this.rest).push(s);
    if (run(this.done) !== this.done.length) {
      this.done = program.statements.slice(0, count);
      this.rest = program.statements.slice(count);
      if (run(this.done) !== count) throw new Error("module initialization is not deterministic");
    }
    for (const [o, members] of this.library) {
      for (const key of Reflect.ownKeys(members)) {
        const now = Object.getOwnPropertyDescriptor(o, key);
        if (!now || !Object.is(now.value, members[key].value) || now.get !== members[key].get)
          throw new Error(`unsupported: replacing the built-in ${String(key)}`);
      }
    }
    this.main = program.main;
    for (const f of this.closures.keys()) this.prototypes.add(Object.getOwnPropertyDescriptor(f, "prototype")?.value);
  }

  #run(intrinsics: Set<string>, prelude: string, program: string, timeout?: number): number {
    const context = vm.createContext(vm.constants.DONT_CONTEXTIFY);
    const realm = (this.realm = vm.runInContext("globalThis", context));
    const closures = (this.closures = new Map());
    const privateFields: Function[] = (this.#privateFields = []);
    this.natives = new Map();
    this.hosts = new Set();
    this.builtins = new Set();
    for (const name of Object.getOwnPropertyNames(realm)) {
      for (let o = realm[name]?.prototype; o; o = Object.getPrototypeOf(o)) this.builtins.add(o);
    }
    let reached = 0;
    let stopped = false;
    let thrown: unknown;
    const outside = () => {
      stopped = true;
      throw new Error("unsupported: looking into a host API");
    };
    const methods = (home: object, env: Env) => {
      for (const key of Reflect.ownKeys(home)) {
        const { value, get, set } = Object.getOwnPropertyDescriptor(home, key)!;
        for (const f of [value, get, set]) {
          if (typeof f !== "function" || closures.has(f)) continue;
          const id = /\/\*@(\d+)\*\/\}$/.exec(Function.prototype.toString.call(f));
          if (id) closures.set(f, { fn: functions[+id[1]], env, home });
        }
      }
      return home;
    };
    for (const name of intrinsics) realm[name] = outside;
    Object.assign(realm, {
      __outside: outside,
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
      __native: (native: unknown, replacement: unknown) => this.natives.set(native, replacement),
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

    const absent = Object.getOwnPropertyNames(globalThis).filter(name => !(name in realm));
    const impure = ["Intl", "Temporal", "WeakRef", "FinalizationRegistry", "WebAssembly", "Atomics", "Proxy"];
    this.missingGlobals = new Set([...absent, ...impure, "require", "module", "exports", "__dirname", "__filename"]);
    for (const name of this.missingGlobals) Object.defineProperty(realm, name, { get: outside, set: outside });
    this.missingGlobals.add("globalThis");
    const iterators = vm.runInContext(
      `[[], "", new Map(), new Set()].map(o => o[Symbol.iterator]().__proto__)`,
      context,
    );
    const generator = vm.runInContext("(function* () {}).prototype.__proto__", context);
    const library = [
      realm,
      realm.Math,
      realm.Number,
      realm.Object,
      realm.String,
      generator,
      ...iterators,
      ...this.builtins,
    ];
    this.library = new Map(library.map(o => [o, Object.getOwnPropertyDescriptors(o)]));
    delete this.library.get(realm.Math).random;
    reached = 0;
    try {
      vm.runInContext(program, context, { timeout });
    } catch (error: any) {
      if (error.code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw error;
    }
    return reached;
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
      ...this.#privateFields.map(read => read(Object(o))),
    ];
    if (types.isBoxedPrimitive(o) && !this.builtins.has(o)) throw new Error("unsupported: wrapper objects");
    if (types.isGeneratorObject(o)) throw new Error("unsupported: a generator object made during the build");
    for (const source of [...hidden.filter(Boolean), Object(o)]) {
      for (const key of Reflect.ownKeys(source)) {
        if (indexed && typeof key === "string" && /^(\d+|length)$/.test(key)) {
          if (Object.getOwnPropertyDescriptor(o, key)!.writable || Object.isFrozen(o)) continue;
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
