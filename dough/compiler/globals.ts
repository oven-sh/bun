"use dough";
// A program without types can take what is global for a value, and change it.
import { readFileSync } from "node:fs";
import { F, K, Node, SURELY, T } from "./ast.ts";
import { parseModule } from "./parser.ts";
import { each } from "./plainer.ts";
import { isStandard } from "./standard.ts";
import { needsOwner } from "./subset.ts";
import { ABSENT, allDeclared, asNative, named, namesIn, statement } from "./sugar.ts";
import { declaredNames } from "./names.ts";

const ROOT = "globalThis", ROOTS = [ROOT, "global", "self"], MADE = "global_";
const OF_FUNCTIONS = ["prototype", "name", "length", "call", "apply", "bind"], KEPT = ["process.argv", "process.execArgv", "process.versions", "process.release", "process.features"];
/** All that these have is known. */
const OPEN = ["Math", "JSON", "Reflect", "console"];
/** What reified.ts gives to the classes */
const STATICS = "Array.from Array.of Promise.resolve Promise.reject Promise.all Promise.allSettled Promise.race Promise.any Promise.withResolvers Promise.try Iterator.from Iterator.concat Error.captureStackTrace".split(" ");
const CHANGING = "push pop shift unshift splice sort reverse fill copyWithin".split(" ");
const ALWAYS = "Object Function Array String Number Boolean RegExp Error TypeError RangeError SyntaxError ReferenceError".split(" ");
const OF_MODULES = "require module exports __dirname __filename arguments toString toLocaleString valueOf hasOwnProperty propertyIsEnumerable isPrototypeOf constructor __proto__ __defineGetter__ __defineSetter__ __lookupGetter__ __lookupSetter__".split(" ");
const LENGTHS = ["Response.json Response.redirect console.assert process.hrtime", "String.fromCharCode String.fromCodePoint process.cwd process.emitWarning process.umask process.uptime", "Math.hypot Math.max Math.min Object.assign structuredClone", "", "", "", "", "Date.UTC"].map(line => line.split(" "));
const WHOLE = ["Math", "JSON", "Reflect"], LEVELS = ["log", "info", "warn", "error", "debug"];

function bare(n: Node): Node {
  return n.kind === K.As || n.kind === K.NonNull ? bare(n.a!) : n;
}

function enters(n: Node): boolean {
  return n.kind < K.TypeAlias || n.kind === K.Namespace || n.kind === K.ExportDecl || n.kind === K.ExportDefault;
}

/** Names of one letter and those made here are out of reach of the program, those with `$` are the library's. */
function parsed(text: string, at: Node): Node {
  const place = (n: Node): Node => {
    [n.pos, n.end] = [at.pos, at.end];
    if (n.kind === K.Ident && (n.str.length === 1 || n.str.startsWith("$") || n.str.startsWith(MADE))) n.str = "%" + n.str;
    const key = n.kind === K.Prop && !n.has(F.Computed) ? n.a : null;
    each(n, part => (part === key ? part : place(part)));
    return n;
  };
  return place(parseModule(text, true).list[0]);
}

const CALLING = ["map", "flatMap", "filter", "some", "every", "find", "findIndex", "from", "groupBy"];
const CALLED = ["Math", "Number", "String", "Boolean", "BigInt", "parseFloat", "isNaN", "isFinite"];

/**
 * `globals.txt` begins with all that is global in Bun, and the objects among it that are no functions. The other lines have a path and then:
 * how many arguments a function wants and takes, the same after `new` for a class, a function after `=`, `is` for a value, `changes` for one that does.
 */
export class Globals {
  private readonly real: Set<string>;
  private readonly objects: Set<string>;
  private readonly known = new Map<string, string>();
  private readonly owners = new Set<string>();
  /** Of the modules so far: what they get at by its path, what they take for a value, and what they store into by a key that is computed */
  private readonly used = new Set<string>();
  private readonly taken = new Set<string>();
  private readonly indexed = new Set<string>();
  /** The names under which they may store into what they have taken */
  private readonly assigned = new Set<string>();
  private readonly texts = new Set<string>();
  private readonly keys = new Set<string>();
  private computesKeys = false;
  private copiesKeys = false;

  constructor(
    private readonly file: string,
    /** What any module assigns to */
    private readonly changed: Gc<Set<string>>,
  ) {
    const lines = readFileSync(file, "utf8").trim().split("\n");
    this.real = new Set<string>(lines[0].split(" "));
    this.objects = new Set<string>(lines[1].split(" "));
    for (const line of lines.slice(2)) {
      const path = line.slice(0, line.indexOf(" "));
      this.known.set(path, line.slice(path.length + 1));
      this.owners.add(path.slice(0, Math.max(path.lastIndexOf("."), 0)));
    }
  }

  /** What `length` says, or -1 */
  lengthOf(path: string): int {
    const how = this.known.get(path) ?? "", told = LENGTHS.findIndex(all => all.includes(path));
    if (!this.isFunction(path) || path.startsWith("Buffer") || path === "console.write" || told >= 0) return told;
    if (!how.startsWith("=")) return Number(how.split(" ")[0]) | 0;
    const all = how.slice(how.indexOf("(") + 1, how.indexOf(")")).split(",").filter(it => it !== ""), first = all.findIndex(it => it.includes("=") || it.includes("..."));
    return first < 0 ? all.length : first;
  }

  /** The owner is a global or `node:` and a module. */
  change(owner: string, name: string): void {
    const path = owner === ROOT ? name : owner + "." + name;
    if (owner === ROOT || owner.startsWith("node:") || OPEN.includes(owner) || STATICS.includes(path) || (this.known.has(path) && this.known.get(path) !== "changes")) this.changed.add(path);
    if (path === "Promise.resolve") for (const it of ["all", "allSettled", "race", "any"]) this.changed.add("Promise." + it);
  }

  use(path: string): void {
    this.used.add(path);
  }

  take(owner: string, isIndexed: boolean): void {
    (isIndexed ? this.indexed : this.taken).add(owner);
  }

  isChanged(path: string): boolean {
    return this.changed.has(path);
  }

  changesIn(owner: string): boolean {
    return [...this.changed].some(path => path.startsWith(owner + "."));
  }

  /** It takes no notice of what is stored in their place. */
  bypassed(): string[] {
    const isAdded = (path: string, cut: int): boolean => cut > 0 && !this.known.has(path) && (!isStandard(path.slice(0, cut + 1), path.slice(cut + 1)) || path === "Error.stackTraceLimit" || path === "Error.prepareStackTrace");
    return [...this.used].filter(path => !isAdded(path, path.lastIndexOf(".")) && !this.changed.has(path) && !this.changed.has(path.slice(0, Math.max(path.lastIndexOf("."), 0))));
  }

  private conclude(): void {
    for (const path of this.used) {
      const cut = path.lastIndexOf("."), owner = cut < 0 ? ROOT : path.slice(0, cut), name = path.slice(cut + 1), isIndexed = this.indexed.has(owner);
      const mayBe = this.assigned.has(name) || (this.computesKeys && this.texts.has(name)) || (this.copiesKeys && this.keys.has(name));
      if ((isIndexed && owner !== ROOT) || ((isIndexed || this.taken.has(owner)) && mayBe)) this.change(owner, name);
    }
  }

  private isFunction(path: string): boolean {
    const how = this.known.get(path) ?? "is";
    return how !== "is" && how !== "changes" && !how.startsWith("new");
  }

  private calling(callee: string, counts: string[], first: string = ""): string {
    const names = "abc".slice(0, Number(counts.at(-1)!) | 0).split("").filter(it => it !== ""), call = callee + "(" + names.join() + ")";
    const taken = "(" + names.map((name, i) => name + (i < Number(counts[0]) ? "" : " = void 0")).join() + ")";
    return first === "" ? taken + " => " + call : "function " + taken + " { " + first + "return " + call + "; }";
  }

  /** `isTyped`: whether a statement of the program keeps its types */
  private ofBrowsers: Set<string> | null = null;

  knows(path: string): boolean {
    return this.known.has(path);
  }

  isOfBun(name: string): boolean {
    return this.real.has(name);
  }

  /** TypeScript knows the name, Bun does not. */
  lacks(name: string): boolean {
    this.ofBrowsers ??= new Set<string>(readFileSync(this.file.replace("globals.txt", "browser.txt"), "utf8").replaceAll("\n", " ").split(" "));
    return this.ofBrowsers!.has(name) || ABSENT.includes(name);
  }

  open(program: Node, seesChanges: boolean, isTyped: (s: Node) => boolean, isUnchecked: boolean, isLaxAt: (pos: i32) => boolean): void {
    const declared = new Set<string>(), spelled = new Set<string>(), mentioned = new Set<string>(), assigned = new Set<string>(), spaces = new Set<string>(), made = new Map<string, Node | null>();
    let isRootTaken = false;
    const brought = new Set<string>(program.list.flatMap<string>(s => (s.kind === K.Import && s.str.includes("/usual/plain/") ? s.list.filter(spec => spec.raw === spec.str).map(spec => spec.raw) : [])));
    const written = new Set<Node>(), changedIfThere = new Set<Node>();
    const targetsIn = (n: Node | null): Node[] => (n === null ? [] : n.kind === K.Ident ? [n] : n.kind === K.ArrayPat || n.kind === K.ObjectPat ? n.list.flatMap<Node>(targetsIn) : n.kind === K.Prop ? targetsIn(n.b) : n.kind === K.AssignPat || n.kind === K.Rest ? targetsIn(n.a) : []);
    const isPromise = (s: Node): boolean => s.has(F.Declare) && (s.kind === K.Var || s.kind === K.FuncDecl || s.kind === K.ClassDecl);
    const promised = new Set<string>(program.list.filter(isPromise).flatMap<string>(s => (s.kind === K.Var ? s.list.map(d => d.a!.str) : [s.a!.str])));
    for (const s of program.list) if (!isPromise(s)) allDeclared(s, declared);
    const pathOf = (written: Node): string => {
      const n = bare(written);
      if (n.kind === K.Ident) return declared.has(n.str) || n.str.startsWith("%") ? "" : ROOTS.includes(n.str) ? ROOT : n.str;
      const head = n.kind === K.Dot && !n.has(F.Private) ? pathOf(n.a!) : "";
      return head === "" ? "" : head === ROOT ? (ROOTS.includes(n.str) ? ROOT : n.str) : head + "." + n.str;
    };
    const change = (owner: string, name: string): void => this.change(owner, name);
    const note = (n: Node, target: Node | null, above: Node): void => {
      const path = n.kind === K.Ident || n.kind === K.Dot ? pathOf(n) : "", owner = path.slice(0, Math.max(path.lastIndexOf("."), 0));
      const isFirst = above.a !== null && bare(above.a) === n, isRead = above.kind === K.Binary || (isFirst && [K.Dot, K.Index, K.Call, K.New, K.Tagged, K.Prop, K.Member].includes(above.kind));
      const isAsked = isRead || above.kind === K.Class || (above.kind === K.Unary && above.op === T.Typeof);
      if (n.kind === K.Str) this.texts.add(n.str);
      if (n.kind === K.Prop && n.a!.kind === K.Ident) this.keys.add(n.a!.str);
      if (target?.kind === K.Dot && bare(target!.a!).kind !== K.This) this.assigned.add(target!.str);
      if (target?.kind === K.Index) this.take(pathOf(target!.a!), true);
      if (target !== null && (target.kind === K.Dot || target.kind === K.Index) && KEPT.includes(pathOf(target.a!))) this.changed.add(pathOf(target.a!));
      this.computesKeys ||= target?.kind === K.Index || (n.kind === K.Dot && ["defineProperty", "set", "deleteProperty"].includes(n.str) && ["Object", "Reflect"].includes(owner));
      this.copiesKeys ||= path === "Object.assign" || path === "Object.defineProperties";
      if (path !== "" && !isAsked) this.take(path, false);
      if (owner === "" ? this.real.has(path) : this.objects.has(owner) || (this.real.has(owner) && !OF_FUNCTIONS.includes(n.str))) this.use(path);
      const isPassed = above.kind === K.Spread || above.kind === K.ForOf || (above.kind === K.Decl && above.a!.kind === K.ArrayPat);
      const isLooked = isFirst && (above.kind === K.Index || (above.kind === K.Dot && !CHANGING.includes(above.str)));
      if ((KEPT.includes(path) || path === "Bun.argv") && !isPassed && !isLooked) this.changed.add(path.replace("Bun", "process"));
    };
    const look = (n: Node, isHead: boolean, above: Node): Node => {
      if (!enters(n)) return n;
      const target = n.kind === K.Assign || n.kind === K.Update || (n.kind === K.Unary && n.op === T.Delete) ? bare(n.a!) : null;
      if (seesChanges) note(n, target, above);
      if (n.kind === K.Dot || n.kind === K.Str) spelled.add(n.str);
      if (n.kind === K.Ident) mentioned.add(n.str);
      if (n.kind === K.Namespace) spaces.add(n.str);
      if (n.kind === K.Try && n.b !== null) declaredNames(n.b, spaces);
      for (const word of namesIn(n)) spelled.add(word);
      if (n.kind === K.Prop && n.a!.kind === K.Ident) spelled.add(n.a!.str);
      if (target?.kind === K.Dot) assigned.add(target!.str), change(pathOf(target!.a!), target!.str);
      for (const set of seesChanges && (isUnchecked || isLaxAt(n.pos)) ? targetsIn(n.kind !== K.ForIn && n.kind !== K.ForOf ? target : n.a) : []) {
        if (pathOf(set) !== set.str || OF_MODULES.includes(set.str)) continue;
        change(ROOT, set.str);
        if (set === target && n.b?.kind === K.Func && n.b!.str === "") n.b!.raw ||= SURELY + set.str;
        (isLaxAt(n.pos) && n.kind !== K.Update && (n.kind !== K.Assign || n.op === T.Assign) ? written : changedIfThere).add(set);
      }
      for (const [i, arg] of n.kind === K.Call ? n.list.slice(1).entries() : n.list.slice(0, 0).entries()) {
        if (arg.kind === K.Str) change(pathOf(n.list[i]), arg.str);
        for (const p of arg.kind === K.Object && n.a!.str !== "defineProperty" ? arg.list : []) if (p.kind === K.Prop) change(pathOf(n.list[0]), p.a!.str);
      }
      isRootTaken ||= n.kind === K.Ident && !isHead && pathOf(n) === ROOT;
      each(n, part => look(part, n.kind === K.Dot || (isHead && part === n.a && n !== bare(n)) || (n.kind === K.Unary && n.op === T.Typeof) || (n.kind === K.Prop && part === n.a), n === bare(n) ? n : above));
      return n;
    };
    look(program, false, program);
    this.conclude();
    if (isRootTaken) for (const name of assigned) if (this.real.has(name)) this.changed.add(name);

    const member = (owner: string, name: string): string => {
      const path = owner === ROOT ? name : owner + "." + name, how = this.known.get(path);
      if (how === "changes") return "get " + name + "() { return " + path + "; }, set " + name + "(a) { " + path + " = a; }";
      if (owner === ROOT && brought.has(name)) return name + ": " + name;
      if (how === undefined && !this.owners.has(path) && path !== "Intl") return "get " + name + "() { return $$lacked(); }";
      if (KEPT.slice(2).includes(path)) return name + ": { ..." + path + " }";
      return name + ": " + (how === "is" && !this.owners.has(path) ? path : hoisted(path));
    };
    const hoisted = (path: string): string => {
      const name = MADE + path.replaceAll(".", "_"), how = this.known.get(path) ?? "", text = JSON.stringify(path), last = path.slice(path.lastIndexOf(".") + 1);
      if (path.startsWith("Number.parse")) return hoisted(last);
      if (made.has(name)) return name;
      made.set(name, null);
      const owner = path.slice(0, -last.length - 1), first = needsOwner(owner, last) ? '$$mustBeGlobal(this, "' + owner + '"); ' : "";
      let value = "$$global(" + text + ", () => ({ " + last + ": " + (how.startsWith("=") ? how.slice(2).split(") { ").join(") { " + first) : this.calling(path, how.split(" "), first)) + " })." + last + ")";
      if (!this.isFunction(path)) {
        const counts = how.split(" ").slice(1), isWanted = (it: string): boolean => WHOLE.includes(path) || (path === "console" && LEVELS.includes(it)) || (path === ROOT && isRootTaken && (mentioned.has(it) || ALWAYS.includes(it))) || spelled.has(it) || this.changed.has(path === ROOT ? it : path + "." + it);
        const inside = [...this.known.keys(), ...this.objects].filter(it => it.slice(0, Math.max(it.lastIndexOf("."), 0)) === path).map(it => it.slice(path.length + 1));
        const library = "$$library(" + text + ", " + (counts.at(0) ?? (path === "Buffer" ? "2" : "0")) + ", " + (counts.length === 0 ? "void 0" : this.calling("new " + path, counts)) + ", void 0, (x) => x instanceof " + path + ", {})";
        const base = path === ROOT || this.objects.has(path) ? "$$globalObject(" + text + ")" : how.startsWith("new") ? library : path;
        value = "$$filled(" + base + ", " + text + ", { " + (path === ROOT ? [...this.real] : inside).filter(isWanted).map(it => member(path, it)).join() + " }" + (path === ROOT && isRootTaken ? ", " + JSON.stringify([...this.real].join(" ")) : "") + ")";
      }
      made.delete(name);
      made.set(name, parsed("const " + name + ": any = " + value + ";", program));
      if (!path.startsWith("Buffer")) asNative(made.get(name)!, LENGTHS.findIndex(all => all.includes(path)));
      return name;
    };
    const memberOf = (owner: string, name: string, at: Node): Node => {
      const dot = new Node(K.Dot, at.pos);
      [dot.end, dot.str, dot.a, dot.flags] = [at.end, name, named("%" + hoisted(owner), at), at.kind === K.Dot ? at.flags : 0];
      return dot;
    };
    const isNowhere = (n: Node, isAsked: boolean): boolean => n.kind === K.Ident && pathOf(n) === n.str && n.str !== ROOT && !this.real.has(n.str) && !this.changed.has(n.str) && !OF_MODULES.includes(n.str) && !spaces.has(n.str) && (isUnchecked ? !n.str.startsWith("$$") : !n.str.includes("$")) && (isAsked || isUnchecked || promised.has(n.str) || ABSENT.includes(n.str));
    let keepsTypes = false;
    /** `isNamed` is for what the compiler finds by its name. */
    const visit = (n: Node, isNamed: boolean, isTest: boolean): Node => {
      if (!enters(n) || isPromise(n)) return n;
      const path = n.kind === K.Ident || n.kind === K.Dot ? pathOf(n) : "", cut = path.lastIndexOf("."), isBelowRoot = n.kind === K.Dot && pathOf(n.a!) === ROOT;
      if (path === "Bun.argv" && seesChanges && this.changed.has(KEPT[0]) && !this.assigned.has("argv")) return memberOf("process", "argv", n);
      if (path === ROOT) return isTest && !isRootTaken ? n : named("%" + hoisted(ROOT), n);
      if (n.kind === K.Assign && n.op === T.Assign && changedIfThere.has(n.a!) && !this.real.has(n.a!.str)) return statement("$$setFree(_0, " + JSON.stringify(n.a!.str) + ", _1);", [named("%" + hoisted(ROOT), n), visit(n.b!, false, false)], n).a!;
      if (changedIfThere.has(n) && !this.real.has(path)) {
        const there = memberOf(ROOT, path, n);
        there.a = statement("$$having(_0, " + JSON.stringify(path) + ");", [there.a!], n).a;
        return there;
      }
      const mayLack = seesChanges && isUnchecked && n.kind === K.Ident && this.changed.has(path) && !this.real.has(path) && !written.has(n);
      if (mayLack && !(isTest && isNamed)) return statement("$$freeIn(_0, " + JSON.stringify(path) + ");", [named("%" + hoisted(ROOT), n)], n).a!;
      if (seesChanges && this.changed.has(path) && !(cut > 0 && this.changed.has(path.slice(0, cut)))) return memberOf(cut < 0 ? ROOT : path.slice(0, cut), path.slice(cut + 1), n);
      if (isBelowRoot && !this.real.has(path)) return memberOf(ROOT, path, n);
      if (isUnchecked && cut > 0 && (this.owners.has(path.slice(0, cut)) || this.known.has(path.slice(0, cut))) && !this.known.has(path) && !OF_FUNCTIONS.includes(n.str) && !isStandard(path.slice(0, cut + 1), n.str)) return memberOf(path.slice(0, cut), n.str, n);
      if (path !== "" && !isNamed && (this.isFunction(path) || this.objects.has(path) || (this.known.get(path) ?? "").startsWith("new") || (this.owners.has(path) && !isTest))) {
        if (!(seesChanges && this.changed.has(path.slice(0, Math.max(cut, 0))))) return named("%" + hoisted(path), n);
      }
      if (isBelowRoot) return named(path, n);
      if (seesChanges && n.kind === K.Unary && n.op === T.Typeof && isNowhere(bare(n.a!), true)) return parsed("typeof $$lookedFor(" + JSON.stringify(bare(n.a!).str) + ");", n).a!;
      if (seesChanges && isNowhere(n, false)) return parsed("$$free(" + JSON.stringify(n.str) + ");", n).a!;
      const key = (n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed) ? n.a : null, isAsked = n.kind === K.Unary && n.op === T.Typeof;
      const isHead = n.kind === K.Dot && !this.isFunction(pathOf(n.a!)), isPassed = isNamed && n !== bare(n);
      const head = isHead || isPassed || isAsked || n.kind === K.Call || n.kind === K.New || n.kind === K.Class || n.kind === K.Tagged ? n.a : n.kind === K.Binary && n.op === T.Instanceof ? n.b : null;
      const isKnown = path === "process.hrtime.bigint" && isNamed && !isTest;
      if (program.list.includes(n)) keepsTypes = isTyped(n);
      const called = keepsTypes && n.kind === K.Call && n.a!.kind === K.Dot && CALLING.includes(n.a!.str) && CALLED.includes(pathOf(n.list.at(-1) ?? n).split(".")[0]) && this.known.get(pathOf(n.list.at(-1)!))?.startsWith("= (...") !== true ? n.list.at(-1) : null;
      if (!isKnown) each(n, part => (part === key ? part : visit(part, part === head || part === called, n.kind === K.Binary || isAsked)));
      if (n.kind === K.Prop && n.has(F.Shorthand) && (n.b?.kind === K.AssignPat ? n.b!.a!.kind !== K.Ident : n.b?.kind !== K.Ident || n.b!.str !== n.a!.str)) n.flags &= ~F.Shorthand;
      return n;
    };
    visit(program, false, false);
    const at = program.list.findIndex(s => s.kind !== K.Import && !(s.kind === K.Expr && s.a!.kind === K.Str));
    for (const s of [...made.values()].reverse()) program.list.splice(at, 0, s!);
  }
}
