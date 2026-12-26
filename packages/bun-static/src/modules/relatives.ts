// What a program asks of its module objects. Most have nothing but their exports, so that the types of files do not mix.

import { basename, dirname, join, relative } from "node:path";
import { homeOf, READS_PATHS } from "../loader";
import { children, isFunction, type Node, type Var } from "../scope";
import { hasInCode, testForCode } from "../skim";
import type { Edit } from "../sloppy";
import { constantOf, isTarget, keyOf } from "./file";
import { isOfBun, reach, resolveName } from "./graph";

export interface Family {
  entry: string;
  /** Whether the entry is CommonJS. Otherwise there is no main module. */
  hasMain: boolean;
  hasAssets: boolean;
  forwarding: Map<string, string[]>;
  requests: Map<string, { name: string; file: string; isRequired: boolean }[]>;
  textOf(path: string): string;
}
interface Value {
  /** "load" is the member `require` of a module object, and "require" is the variable. */
  type: "module" | "children" | "load" | "require";
  path: string;
  /** The steps from that file: "p" to a parent, "c" to a child, and a capital for any number of them. */
  route: string;
}

/** Where a module object may come from. */
export const SOURCES = /\bmodule\d*\b(?!\.exports\b)|\bmainModule\b|\.main\b|require(Value\(|\b(?!\())|\beval\(/g;
export const SHOW_MAIN = `Object.defineProperty(process, "mainModule", { get: () => __processMain, configurable: true });`;
const MEMBERS = /^(id|filename|paths?|loaded|parent|children|require)$/;
/** The variable that has the main module under each name, and the function that gives a stand-in for what should have it. */
const WAYS_TO_MAIN: Record<string, string[]> = {
  main: ["__mainModule", "__withMain"],
  mainModule: ["__processMain", "__withMainModule"],
};
const IS_TEST = /^(Unary|Binary|If|While|DoWhile|For|Switch|Expression)(Expression|Statement)$/;
const TAKES_KEY = /(\bdefineProperty|\b__defProp\d*|\.hasOwn|[hH]asOwn\w*\.call|\.getOwnPropertyDescriptor)$/;
const PASSES_REQUIRE = /(?<!factory|function ?\w*)\((?:[^()\n]*, )?_*require(Value\d*\(\))?[,)](?! =>)/;
/** As in AOT, code from a string only finds the main module if the program names it or an evaluator. */
const SHOWS_MAIN = /\b(eval|Function|runIn\w+|mainModule|_*require\.main)\b/g;
/** Not a string that is only the name, as in a list of words. */
const USES_MAIN =
  /process\.mainModule\b(?<!["'`]process\.mainModule(?=["'`]))|(?<=(eval\)?|Script|runIn\w+)\(.)process\.mainModule\b/g;
/** It prints a module object, or lists its keys. */
export const LISTS_MEMBERS =
  /(\bconsole\.\w+\((.{0,200}, )?|\bBun\.inspect\(|\bfor \(.{0,100} in )(module\d*(\.parent)?|_*require\.main|process\.mainModule)[,)]/;
const PROCESS = /^(global(This)?\??\.)?process$/;
const CALLS_LOAD = /\.require(?:(?:\?\.)?\((?:"([^"\\]*)"\))?|\.(?:call|apply|bind)\(|")/g;
/** Packages have many other methods of that name. */
const SEEMS_MODULE = /(?:[mM]od(?:ule)?\d*|[pP]arent|[mM]ain|[cC]aller|(?<![\w$.])[\w$]{1,2})\??$/;
const NAMES_MODULE = /(?:[mM]od(?:ule)?\d*|[cC]aller)\??\.(?!exports\b)[\w.?]+(?:\((?:"[^"\\]*"\))?)?/g;
const DEFINES_LOAD = /^ +(static |async )*require\(.{0,200}\) \{$/m;
/** After a dot, as a string, or in a pattern. */
const spelling = (key: string) =>
  RegExp(`\\.${key}\\b|(?<!require\\(|from )"${key}"|\\b${key}\\b[^{}\n]{0,200}\\}( =|\\))`);
const SPELLS_MEMBER = spelling(MEMBERS.source.slice(1, -1));
const MEETS_SCRIPT = /\bfilename\)? [=!]==? process\.argv\[1\]|argv\[1\] [=!]==? [\w$.?()]*\bfilename\b/;
/** Not what computed.ts adds to a `require` that is passed on. */
const HAS_REAL_PATHS =
  /\b__(dir|file)name\b|[rR]equire\w*\.(resolve|cache)\b(?<!__requireValue\d*\(\) \{[^}]{0,300})|__resolveOwn/;
const SEES_PATHS = /(?<!\bmeta)\.filename\b|(\bmodule\d*|\bparent|\bmain|mainModule)\)?\??\.(id|paths?)\b/;
const OPENS_FILES =
  /"(node:)?(fs(\/promises)?|child_process|module)"|"(bun|bun:ffi|\w+:sqlite)"|\bBun\.(?!inspect|main|argv|env|gc|sleep)|\b(cwd|chdir|dlopen|loadEnvFile|fetch)\(/;
/** One of the program's files that is larger is taken for a bundle of packages, whose words say little. */
export const MAX_WRITTEN = 200_000;
const quote = JSON.stringify;
const isOwn = (path: string) => !homeOf(path);
const keyIn = ({ computed, property, key = property }: Node): string | undefined =>
  key && (computed ? constantOf(key) : key.type === "PrivateIdentifier" ? "#" : (key.name ?? key.value));
const mayStopShort = (n?: Node): boolean =>
  !!n && n.type !== "NewExpression" && (n.optional || mayStopShort(n.object ?? n.callee));
const further = (route: string, step: string) =>
  route.length < 2 ? route + step : route.includes(step.toUpperCase()) ? route : route + step.toUpperCase();

export const isTested = (n: Node, p: Node) =>
  p.test === n || (p.operator === "&&" ? p.left === n : IS_TEST.test(p.type) && !/^in/.test(p.operator));
const callOf = (n: Node, p = n.parent) =>
  p.callee === n ? p : p.object === n && keyIn(p) === "call" && p.parent.callee === p ? p.parent : undefined;
const argumentsOf = (call: Node): Node[] => call.arguments.slice(+(keyIn(call.callee) === "call"));
/** The function that an expression surely is. The factory of UMD is a parameter. */
function functionOf(n?: Node): Node | undefined {
  if (!n || isFunction(n)) return n;
  const v: Var | undefined = n.v;
  if (!v || v.reassigned) return;
  if (v.kind !== "param") return v.kind === "self" ? v.fn.node : v.value && isFunction(v.value) ? v.value : undefined;
  const [outer, call] = [v.fn.node, callOf(v.fn.node)];
  return call && functionOf(argumentsOf(call)[outer.params.findIndex((param: Node) => param.v === v)]);
}

export class Relatives {
  /** The members that may be used. */
  keys = new Set<string>();
  /** Whether code from a string may ask `process` for the main module. */
  showsMain = false;
  listsMembers = false;
  #asked: Value[] = [];
  /** A name that is missing is computed. */
  #loads: (Value & { name?: string })[] = [];
  /** Whether the program may see the path of a module object. */
  #readsPaths = false;
  /** The files that use the `require` of one. */
  #lenders = new Set<string>();
  #parents?: Map<string, string[]>;
  /** The bundler passes over a file that only exports what it requires. This leads from it to that file. */
  #forwards = new Map<string, string>();
  constructor(private family: Family) {
    const { requests, forwarding } = family;
    const seen = new Set<string>();
    const isKnown = (path: string): boolean => {
      for (const name of requests.has(path) || seen.has(path) ? [] : (seen.add(path), forwarding.get(path) ?? [])) {
        const file = resolveName(name, path, true);
        if (!file || !isKnown(file)) continue;
        requests.set(path, [{ name, file, isRequired: true }]);
        return !!this.#forwards.set(path, file);
      }
      return requests.has(path);
    };
    forwarding.keys().forEach(isKnown);
  }
  #chainFrom = (path: string) => [
    ...reach([path], from => (this.#forwards.has(from) ? [this.#forwards.get(from)!] : [])),
  ];
  /** The function that puts those files back among the parents, if any could be missed. */
  forwarders(filenameOf: (path: string) => string) {
    if (!this.keys.has("parent")) return "";
    const targets = this.described.intersection(new Set(this.#forwards.values()));
    const found = new Map<string, string | undefined>();
    for (const [from, list] of this.family.requests)
      for (const { name, file, isRequired } of list.filter(({ file }) => targets.has(file))) {
        const chain = this.#chainFrom(resolveName(name, from, isRequired) ?? file);
        for (let at = chain.indexOf(file); at >= 0; at--)
          found.getOrInsert(`${filenameOf(chain[at])} ${isRequired ? filenameOf(from) : ""}`, chain[at - 1]);
      }
    const cases = Array.from(found, ([key, path]) =>
      path ? `    case ${quote(key)}: return new __Module(${quote(filenameOf(path))}, parent, true);\n` : "",
    ).join("");
    const key = 'filename + " " + (parent?.filename ?? "")';
    return cases && `function __parentFor(filename, parent) {\n  switch (${key}) {\n${cases}  }\n  return parent;\n}\n`;
  }

  #childrenOf = (path: string) => this.family.requests.get(path)?.flatMap(r => (r.isRequired ? r.file : [])) ?? [];
  #parentsOf = (path: string) => {
    for (const from of this.#parents ? [] : ((this.#parents = new Map()), this.family.requests.keys()))
      for (const file of this.#childrenOf(from)) this.#parents!.getOrInsert(file, []).push(from);
    return this.#parents!.get(path) ?? [];
  };
  /** The files that those values may stand for. They all have the same route. */
  #filesOf(values: Value[]) {
    const [{ route }] = values;
    const next = (steps: string) => (from: string) => [
      ...(/p/i.test(steps) ? this.#parentsOf(from) : []),
      ...(/c/i.test(steps) ? this.#childrenOf(from) : []),
    ];
    let files = new Set(values.map(value => value.path));
    for (const step of route.match(/[pc]/g) ?? []) files = new Set(files.values().flatMap(next(step)));
    return reach(files, next(route.replace(/[pc]/g, "")));
  }
  #homes?: Map<string | undefined, string[]>;
  #spellings = new Map<string, ReturnType<typeof spellingsIn>>();
  /**
   * Of the files that may get what that one hands out: its parents, the program's own, and the packages next to it.
   * Unless a package exports or returns it, the words of its users have to be clearer.
   */
  #spellingsNear(path: string, isHandedUp: boolean) {
    const { requests, textOf } = this.family;
    const homes = (this.#homes ??= Map.groupBy(requests.keys(), homeOf));
    const isReal = (file: string) => requests.has(file) && (isOwn(path) || !isOwn(file));
    const below = (from: string) => requests.get(from)?.flatMap(({ file }) => (isReal(file) ? file : [])) ?? [];
    const near = new Set([path, ...below(path), ...below(path).flatMap(below)].map(homeOf));
    return Array.from(new Set([undefined, ...near, ...this.#parentsOf(path)]), place => {
      const isFar = !isOwn(path) && !isHandedUp && !near.has(place);
      return this.#spellings.getOrInsertComputed(`${isFar} ${place}`, () =>
        spellingsIn(homes.get(place) ?? (place ? [place] : []), textOf, isFar),
      );
    });
  }
  #listing = new Map<string, boolean>();
  /** From here on, only the spelling tells what is done with it. */
  #lose(from: string, { type, path, route }: Value, isHandedUp = false) {
    if (type === "require") return;
    if (type === "load") return void this.#loads.push({ type, path, route });
    const [names, steps, near] = [
      new Set<string | undefined>(),
      new Set<string>(),
      this.#spellingsNear(from, isHandedUp),
    ];
    const lists = this.#listing.getOrInsertComputed(from, () => LISTS_MEMBERS.test(this.family.textOf(from)));
    // The many forms of UMD only want the exports.
    const isPlain = path === from && !route && !isOwn(from) && !isHandedUp && !lists;
    if (isPlain && !near.some(found => found.asks)) return;
    for (const found of near) {
      this.#readsPaths ||= found.readsPaths;
      for (const key of found.keys) (this.keys.add(key), steps.add(key[0].toUpperCase()));
      for (const name of found.names) names.add(name);
    }
    route += [...steps].sort().join("");
    this.keys.add("require").add("exports");
    this.listsMembers ||= lists;
    this.#asked.push({ type, path, route });
    for (const name of names) this.#loads.push({ type, path, route, name });
  }
  /** Notes the use of a member, and gives what it leads to. */
  #read(from: string, value: Value, key?: string): Value | void {
    const { type, path, route } = value;
    if (type === "require") return key === "main" ? this.#main : undefined;
    if (type === "load") return key === "main" ? undefined : this.#lose(from, value);
    if (type === "children" && key === undefined) return { type: "module", path, route };
    if (type === "children" ? key !== "length" : key === undefined) return this.#lose(from, value);
    if (key === "constructor" || (key === "exports" && (route || path !== from))) this.keys.add(key);
    if (!MEMBERS.test(key!)) return;
    (this.keys.add(key!), this.#asked.push(value));
    if (/^(id|filename|paths?)$/.test(key!)) this.#readsPaths = true;
    if (key === "require") return (this.#lenders.add(from), { type: "load", path, route });
    if (key !== "parent" && key !== "children") return;
    const next = { type: key === "parent" ? "module" : key, path, route: further(route, key[0]) } as const;
    return (this.#asked.push(next), next);
  }
  /** Notes a member of the file's own `module`, and tells whether that is all: its value needs no following. */
  glance(path: string, member: Node, parent: Node) {
    const key = keyIn(member);
    if (key === undefined || key === "require") return false;
    if (/^(parent|children)$/.test(key) && !isTested(member, parent)) return false;
    return (this.#read(path, { type: "module", path, route: "" }, key), true);
  }
  #hasSetter?: boolean;
  get #setsMain() {
    const { requests, textOf } = this.family;
    return (this.#hasSetter ??= requests
      .keys()
      .some(path => /\.mainModule (\?\?|\|\|)?= |"mainModule",/.test(textOf(path))));
  }
  #borrowers?: Set<string | undefined>;
  /** Whether it takes any `mainModule`, or the `main` of what seems to be the `require` of another file. */
  namesMain(n: Node, parent: Node, path: string) {
    const [key, { requests, textOf, hasMain }] = [n.type === "MemberExpression" && keyIn(n), this.family];
    if (key !== "main") return key === "mainModule";
    if (/(?<!webpack_|ncc\w*)require(?!d$|d[A-Z_]|s$|ment)/i.test((n.object.property ?? n.object).name)) return true;
    if (!hasMain || !n.object.name || parent.object !== n || !MEMBERS.test(keyIn(parent)!)) return false;
    this.#borrowers ??= new Set(
      requests
        .entries()
        .flatMap(([from, list]) => (PASSES_REQUIRE.test(textOf(from)) ? list.map(r => homeOf(r.file)) : [])),
    );
    return this.#borrowers.has(homeOf(path));
  }
  get #main(): Value {
    const main = { type: "module", path: this.family.entry, route: "" } as const;
    return (this.#asked.push(main), main);
  }

  /**
   * Follows the module objects through resolved code of a file, and gives the edits that lead it to the main one.
   * `kindOf` knows the file's `module` and `require`, and `isShared` the variables that other code sees.
   */
  follow(
    path: string,
    source: string,
    roots: Node[],
    matters: (n: Node) => boolean,
    kindOf: (n: Node) => "module" | "require" | undefined,
    isShared: (v: Var) => boolean,
    hidesProcess: () => boolean,
  ) {
    const { hasMain } = this.family;
    const text = (n: Node) => source.slice(n.start, n.end);
    const [seen, edits] = [new Map<unknown, Set<string>>(), new Map<Node, Edit[]>()];
    const work: [Node, Value][] = [];
    /** Those that are called `module`. */
    const parameters: { param: Node; at: number }[] = [];
    const isNew = (at: Node | Var | boolean, value: Value) => {
      const [known, key] = [seen.getOrInsert(at, new Set()), Object.values(value).join()];
      return !known.has(key) && known.add(key);
    };
    const flow = (n: Node, value: Value | void) => void (value && isNew(n, value) && work.push([n, value]));
    /** The one whose use is being looked at. */
    let current: Node | undefined;
    const isHandedUp = (n?: Node): boolean => {
      const p = n?.parent;
      if (!p || p.type === "ReturnStatement" || p.body === n) return !!p;
      if (p.operator === "=") return /\b(exports|this|global)/.test(text(p.left));
      return /^(Property|ObjectExpression|ArrayExpression)/.test(p.type) && isHandedUp(p);
    };
    const lose = (value: Value, isUp = isHandedUp(current)) =>
      void (isNew(isUp, value) && this.#lose(path, value, isUp));
    const isProcess = (n: Node) => PROCESS.test(text(n)) && !(n.object ?? n).v && !(n.name && hidesProcess());
    const isHolder = (n: Node, key: string) => (key === "main" ? kindOf(n) === "require" : isProcess(n));
    const mayBeProcess = (n: Node) => (n.name && !n.v) || /process/i.test(text(n) + text(n.v?.initializer ?? n));
    const takeMain = (n: Node) => {
      const [{ object, parent: p }, key] = [n, keyIn(n)!];
      const [variable, finder] = WAYS_TO_MAIN[key];
      if (isTarget(n)) {
        // That of `require` cannot be changed.
        if (!isHolder(object, key)) return;
        if (key === "main") return void edits.set(n, [[n.start, n.end, "({ get main() {} }).main"]]);
        const deletion: Edit = [p.start, p.end, `!(${variable} = void 0)`];
        if (hasMain) edits.set(n, [p.operator === "delete" ? deletion : [n.start, n.end, variable]]);
        return void (hasMain && this.#main);
      }
      if (isHolder(object, key) && (hasMain || key === "main" || !this.#setsMain))
        edits.set(n, [[n.start, n.end, hasMain ? variable : "(void 0)"]]);
      else if (!hasMain || p.callee === n || object.type === "Super" || (key === "mainModule" && !mayBeProcess(object)))
        return;
      else {
        // The rest of a chain is skipped as before.
        const link = n.optional || !mayStopShort(object) ? "" : n.computed ? "?." : "?";
        edits.set(n, [
          [object.start, object.start, `(${finder}((`],
          [object.end, object.end, `)))${/^[.[]/.test(source[object.end]) ? link : ""}`],
        ]);
      }
      if (hasMain) flow(n, this.#main);
    };
    /** `const { main } = require` */
    const takeApart = ({ id, init, end }: Node, key: string) => {
      const at = hasMain && init ? id.properties.findIndex((p: Node) => keyIn(p) === key) : -1;
      if (at < 0 || (key === "mainModule" && !mayBeProcess(init))) return;
      const [p, [variable, finder]] = [id.properties[at], WAYS_TO_MAIN[key]];
      const found = isHolder(init, key) ? variable : `${finder}(holder).${key}`;
      const members = id.properties
        .map(keyIn)
        .map((name?: string) => name && `${keyOf(name)}: ${name === key ? found : `holder[${quote(name)}]`}`);
      if (!members.every(Boolean) || !source.startsWith(" = ", id.end)) return;
      edits.set(p, [
        [id.end, id.end + " = ".length, ` = ((holder) => ({ ${members} }))(`],
        [end, end, ")"],
      ]);
      bind(p.value, this.#main);
    };
    const bind = (target: Node, value: Value | void): void => {
      if (!value) return;
      if (target.type === "AssignmentPattern") return bind(target.left, value);
      if (target.properties) {
        if (value.type === "require") return takeApart(target.parent, "main");
        for (const p of target.properties) bind(p.value ?? p, this.#read(path, value, keyIn(p)));
        return;
      }
      if (!target.v || isShared(target.v)) lose(value);
      if (target.v && isNew(target.v, value)) for (const { node } of target.v.refs) node.written || flow(node, value);
    };
    const giveBack = (fn: Node, value: Value) => {
      while (fn && !isFunction(fn)) fn = fn.parent;
      const v: Var | undefined = fn && (fn.type === "FunctionDeclaration" ? fn.id?.v : fn.parent.id?.v);
      if (!fn || fn.async || fn.generator || (v && isShared(v))) return lose(value);
      for (const { node } of [...(v?.refs ?? [{ node: fn }]), ...(fn.fn.self?.refs ?? [])])
        callOf(node) ? flow(callOf(node), value) : lose(value);
    };
    const pass = (call: Node, n: Node, value: Value) => {
      const { callee } = call;
      if (callee.name === "Object") return flow(call, value);
      const [first, key] = [call.arguments[0] === n, constantOf(call.arguments[1])];
      if (first && key && TAKES_KEY.test(text(callee).slice(-40))) return void this.#read(path, value, key);
      if (first && keyIn(callee) === "call" && !isFunction(callee.object) && /require/i.test(text(callee))) return;
      // computed.ts has seen to that one.
      if (/^__withRequire\d*$/.test(callee.name)) return;
      const [fn, given] = [functionOf(keyIn(callee) === "call" ? callee.object : callee), argumentsOf(call)];
      const [at, vars] = [given.indexOf(n), fn && [...fn.fn.scope.vars.values()]];
      // Among the forms of UMD, `factory(require, exports, module)` calls a function of the same file.
      const isFactory = !fn && callee.v?.kind === "param" && /^exports\d*$/.test(given[at - 1]?.name);
      const takers = isFactory ? parameters.filter(found => found.at === at) : [];
      if (takers.length) return takers.forEach(({ param }) => bind(param, value));
      if (!fn || at < 0 || [...given, ...fn.params].some(other => /^(Spread|Rest)/.test(other.type))) lose(value);
      else if (vars.some((v: Var) => v.kind === "arguments" && v.refs.length)) lose(value);
      if (fn?.params[at]) bind(fn.params[at], value);
    };
    const use = (n: Node, value: Value) => {
      const [{ parent: p }, call] = [n, callOf(n)];
      if (call) value.type === "load" && this.#loads.push({ ...value, name: constantOf(argumentsOf(call)[0]) });
      else if (p.object === n && p.property) {
        if (value.type === "require") return keyIn(p) === "main" && takeMain(p);
        if (value.type === "children" && callOf(p) && /^(at|find|findLast|pop|shift)$/.test(keyIn(p)!))
          flow(p.parent, { ...value, type: "module" });
        if (hasFallback(p, path, this.family)) return;
        const next = this.#read(path, value, keyIn(p));
        if (!isTarget(p)) flow(p, next);
      } else if (p.operator === "in" && p.right === n) this.#read(path, value, constantOf(p.left));
      else if (p.operator === "instanceof") lose(value);
      else if (p.test === n || IS_TEST.test(p.type) || (p.operator === "&&" && p.left === n)) return;
      else if (/^(Chain|Logical|Conditional|Await)/.test(p.type)) flow(p, value);
      else if (p.type === "SequenceExpression") p.expressions.at(-1) === n && flow(p, value);
      else if (p.init === n) bind(p.id, value);
      else if (p.type.startsWith("Assignment")) (bind(p.left, value), p.operator && flow(p, value));
      else if (p.arguments) pass(p, n, value);
      else if (p.type === "ReturnStatement" || p.body === n) giveBack(p, value);
      else lose(value);
    };
    const visit = (n: Node) => {
      if (!matters(n)) return;
      n.params?.forEach((param: Node, at: number) => /^module\d*$/.test(param.name) && parameters.push({ param, at }));
      const type = n.written ? undefined : kindOf(n);
      if (type) flow(n, { type, path, route: "" });
      else if (this.namesMain(n, n.parent, path)) takeMain(n);
      else if (n.id?.properties && n.init) takeApart(n, "mainModule");
      else if (evaluatesModule(n, source)) lose({ type: "module", path, route: "" });
      (n.shorthand ? [n.value] : children(n)).forEach(visit);
    };
    roots.forEach(visit);
    const earlier = this.#loads.length;
    for (const [n, value] of work) use((current = n), value);

    // A package may have another way, as in `module.parent.require || require`. These edits are around the others.
    const outer: Edit[] = [];
    const plain = work.find(([, { type }]) => type === "require")?.[0];
    const misses = () => !isOwn(path) && this.#loads.slice(earlier).some(load => this.#isLeftOut(load));
    for (const n of new Set(work.flatMap(([n, { type }]) => (type === "load" ? n : [])))) {
      const { parent: p, property } = n;
      const isChecked = isTested(n, p) || p.type === "LogicalExpression";
      if (isChecked && property?.name === "require" && misses()) outer.push([property.start, property.end, "__absent"]);
      if (p.object === n && /^(resolve|cache|extensions)$/.test(keyIn(p)!) && seen.get(n)!.has(`require,${path},`))
        outer.push(
          [n.start, n.start, `((__load) => __load && !__load.resolve ? ${text(plain)} : __load)((`],
          [n.end, n.end, "))"],
        );
    }
    return [outer, ...edits.values()].flat();
  }
  /** Whether Bun would find a file for it, but the program has none. */
  #isLeftOut({ name, ...value }: Value & { name?: string }) {
    if (name === undefined || isOfBun(name)) return false;
    const files = [...this.#filesOf([value])].flatMap(from => resolveName(name, from, true) ?? []);
    return files.length > 0 && !files.some(file => this.family.requests.has(file));
  }
  /** For the text of one of the program's own files. */
  noteStrings(path: string, text: string) {
    if (!this.family.hasMain || !text.includes("process.mainModule")) return;
    if (this.family.textOf(path).length > MAX_WRITTEN) return;
    const isCode = testForCode(text);
    if (text.matchAll(USES_MAIN).every(({ index }) => isCode(index))) return;
    const { requests, textOf } = this.family;
    if (!requests.keys().some(other => isOwn(other) && hasInCode(textOf(other), SHOWS_MAIN))) return;
    this.showsMain = true;
    this.#lose(path, this.#main);
  }

  get isAsked() {
    return this.#asked.length > 0;
  }
  /** The files whose module objects need more than their exports. */
  get described() {
    const groups = Map.groupBy(this.#asked, value => value.route);
    return new Set(groups.values().flatMap(values => this.#filesOf(values)));
  }
  /**
   * As in AOT, the paths are those in the executable. But they are Bun's where they may meet `__filename`,
   * or may be opened although there are no assets.
   */
  get needsRealPaths() {
    const { textOf, requests, hasAssets } = this.family;
    if (!this.#readsPaths) return false;
    const texts = Array.from(requests.keys(), path => textOf(path));
    const spells = (pattern: RegExp) => texts.some(text => pattern.test(text));
    if (!hasAssets && !spells(MEETS_SCRIPT)) return spells(HAS_REAL_PATHS) || spells(OPENS_FILES);
    return texts.some(text => HAS_REAL_PATHS.test(text) && SEES_PATHS.test(text));
  }
  get loads() {
    return this.#loads.length > 0;
  }
  /** Whether the `require` of a module object may be given something that the table lacks. */
  get computes() {
    return this.#loads.some(({ name }) => name === undefined);
  }
  /**
   * The function behind the `require` of module objects. It only knows the modules that the program has anyway:
   * `loadOf` gives the expression for one of those, in which `parent` is the module object.
   */
  table(filenameOf: (path: string) => string, loadOf: (path: string) => string | undefined, otherwise = "") {
    const { requests, entry } = this.family;
    const [byName, byPlace, ofProgram] = Array.from({ length: 3 }, () => new Map<string, string>());
    const [wanted, found] = [new Map<string, Set<string | undefined>>(), new Map<string, string | undefined>()];
    for (const loads of Map.groupBy(this.#loads, ({ route, name }) => quote([route, name])).values())
      for (const from of this.#filesOf(loads)) wanted.getOrInsert(from, new Set()).add(loads[0].name);
    const find = (name: string, from: string) =>
      found.getOrInsertComputed(name[0] === "/" ? name : `${dirname(from)} ${name}`, () =>
        resolveName(name, from, true),
      );
    const namesOf = (file: string) =>
      [file, file.replace(/\.\w+$/, ""), file.replace(/ts$/, "js"), dirname(file), dirname(file) + "/"].filter(
        name => find(name, file) === file,
      );
    const expressions = new Map<string, string | undefined>();
    const add = (key: string, file?: string, table = byPlace) => {
      const load = file && !table.has(key) && expressions.getOrInsertComputed(this.#chainFrom(file).at(-1)!, loadOf);
      return load ? table.set(key, load) : table.has(key);
    };
    const packagesOf = (path: string) =>
      requests.get(path)?.flatMap(({ name }) => (/^[^./]/.test(name) && !isOfBun(name) ? name : [])) ?? [];
    const own = this.computes ? [...requests.keys().filter(isOwn)] : [];
    const hasRealPaths =
      this.computes && [...own, ...this.#lenders].some(path => /\b__(dir|file)name\b/.test(this.family.textOf(path)));
    // The engine has another one than the program.
    if (this.computes && requests.values().some(list => list.some(({ name }) => /^(node:)?stream$/.test(name))))
      for (const name of ["stream", "node:stream"]) byName.set(name, '__module("node:stream")');
    const done = new Set<string>();
    let misses = false;
    for (const [from, names] of wanted) {
      const here = dirname(filenameOf(from));
      const keyFor = (name: string) => (name[0] === "." ? "." + placeOf(here, name) : `${here} ${name}`);
      const isWide = names.delete(undefined);
      for (const name of names as Set<string>)
        if (isOfBun(name)) byName.set(name, `__module(${quote(name)})`);
        else if (!add(name[0] === "/" ? name : keyFor(name), find(name, from)) && name[0] !== ".") misses = true;
      if (!isWide) continue;
      for (const name of packagesOf(from)) add(keyFor(name), find(name, from));
      // The program's own files may ask for each other, and for each other's packages. Most see them in the same places.
      const view = isOwn(from) ? join(here, relative(dirname(from), entry)) : from;
      if (done.has(view)) continue;
      done.add(view);
      // A package may fall back to its own `require`, for the same name.
      const askers = [
        ...(isOwn(from) ? own : [from]),
        ...(isOwn(from) ? this.#lenders : this.#lenders.intersection(new Set(this.#childrenOf(from)))),
      ];
      const asked = askers.flatMap(path => requests.get(path) ?? []);
      for (const name of askers.flatMap(packagesOf))
        isOwn(from) ? add(name, find(name, entry), ofProgram) : add(keyFor(name), find(name, from));
      for (const file of new Set([...askers, ...asked.map(r => r.file)]))
        for (const name of requests.has(file) ? namesOf(file) : []) {
          const place = placeOf(here, relative(dirname(from), name) + (name.endsWith("/") ? "/." : ""));
          add("." + place, file);
          // Data under a full path on the disk is the program's input.
          const isCode = /\.[cm]?[jt]sx?$/.test(file) || basename(file) === "package.json";
          for (const key of [place, ...(name === file ? [filenameOf(file)] : []), ...(hasRealPaths ? [name] : [])])
            if (isCode || key !== name) add(key, file);
        }
    }
    const cases = (table: Map<string, string>) =>
      Array.from(
        Map.groupBy(table.keys(), key => table.get(key)),
        ([load, keys]) => `    ${keys.map(key => `case ${quote(key)}: `).join("")}return ${load};\n`,
      ).join("");
    const last =
      otherwise ||
      (this.computes || misses ? "__loadOutside(name, parent)" : "__throw(__notFound(name, parent.filename, false))");
    return [
      "function __loadFor(name, parent, options) {\n",
      byName.size ? `  switch (name) {\n${cases(byName)}  }\n` : "",
      byPlace.size ? `  switch (__placeOf(name, parent)) {\n${cases(byPlace)}  }\n` : "",
      ofProgram.size
        ? `  if (!parent?.filename.includes("/node_modules/")) switch (name) {\n${cases(ofProgram)}  }\n`
        : "",
      `  return ${last};\n}\n`,
    ].join("");
  }
}

/** As `__placeOf` of runtime/loader.js. */
const placeOf = (directory: string, name: string) => join(directory, name.replace(/(^|\/)\.\.?$/, "$&/"));
export const evaluatesModule = (n: Node, source: string) =>
  n.callee?.name === "eval" && /\bmodule\b(?!\.exports)/.test(source.slice(n.start, n.end));

function spellingsIn(paths: string[], textOf: Family["textOf"], isFar: boolean) {
  const [keys, names, texts] = [new Set<string>(), new Set<string | undefined>(), paths.map(path => textOf(path))];
  const hasMethod = texts.some(text => DEFINES_LOAD.test(text));
  let [asks, readsPaths] = [false, false];
  for (const [n, whole] of texts.entries()) {
    const text = isFar ? (whole.match(NAMES_MODULE) ?? []).join("\n") : whole;
    const takesAny = isOwn(paths[n]) && text.length <= MAX_WRITTEN && !hasMethod;
    const isOfModule = (before: string) => (takesAny ? !/(meta|prototype)$/.test(before) : SEEMS_MODULE.test(before));
    asks ||= SPELLS_MEMBER.test(text) || /\.(keys|values|entries|ownKeys)\(module\d*\)/.test(text);
    readsPaths ||= READS_PATHS.test(text);
    for (const key of ["parent", "children"]) if (!keys.has(key) && spelling(key).test(text)) keys.add(key);
    for (const { 1: name, index } of text.matchAll(CALLS_LOAD))
      if (isOfModule(text.substring(index - 20, index))) names.add(name);
  }
  return { asks, readsPaths, keys, names };
}
/** Without a `require` there, lodash has another way to util.types, and React's act() to a task. */
function hasFallback(member: Node, path: string, { textOf }: Family) {
  if (isOwn(path)) return false;
  if (member.computed) return member.property.name === "requireString";
  return keyIn(member) === "require" && /\.require\("util"\)\.types[^]{0,200}\.binding\("util"\)/.test(textOf(path));
}
