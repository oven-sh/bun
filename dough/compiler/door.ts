"use dough";
import { K, Node } from "./ast.ts";
import { Border, DOOR, isName, quoted, TYPED } from "./border.ts";
import { Guest } from "./guest.ts";
import { ClassInfo, Field, TK, Type } from "./types.ts";

export class Parameter {
  isRest = false;
  decl: Node | null = null;
  /** See `touches`. */
  isTouched = false;
  isOrdinary = false;
  /** See `Guesses.notLent`. */
  key = "";
  constructor(
    /** As it is passed. */
    readonly type: Type,
    readonly own: boolean,
    readonly name: string,
  ) {}
}

/** It seems to assign to a member of `name`, or to return it. */
export function touches(n: Node, name: string): boolean {
  const isIt = (e: Node | null): boolean => e?.kind === K.Ident && e.str === name;
  if (n.kind === K.Return ? isIt(n.a) : (n.kind === K.Assign || n.kind === K.Update) && n.a!.kind === K.Dot && isIt(n.a!.a)) return true;
  return [n.a, n.b, n.c, n.d, ...n.list].some(each => each !== null && touches(each, name));
}

/** A way past a door, for compiled JavaScript that knows what it passes. See `Sketch`. */
export class Direct {
  /** The function that is the door, in the text that has been written for it. */
  door = "";
  makes: ClassInfo | null = null;
  /** The class of which the prototype has it, and its name. */
  of: ClassInfo | null = null;
  key = "";
  /** There is another, which takes arrays as they are. */
  looks = false;
  /** What a translation to JavaScript is called, if it can have one. */
  title = "";
  /** The way to take if one of these arguments is a face */
  forFaces: Direct | null = null;
  faces: int[] = [];
  constructor(
    readonly number: int,
    /** The first is for `this`, if it takes that. */
    readonly takesThis: boolean,
    /** By argument: the kind of typed array of which it takes the bytes, -1 for a function, -3 for an array of which it takes the numbers, -4 for an interface, or -2. */
    readonly kinds: int[],
    /** By argument: the fields that it takes one by one. */
    readonly fields: string[][],
  ) {}
}

/** What becomes of an argument that has an original. */
const enum How {
  Seen = -2,
  Read = -1,
  Copied = 0,
  Lent = 4,
}

/** The function that JavaScript calls. `subject` declares what is called or what it is called on, and `finds` defines it. */
export class Door {
  direct: Direct | null = null;
  private readonly b: Border;
  private readonly all: int[];
  private readonly views: int[];
  private readonly copies: int[];
  private readonly words: int[];
  private readonly named: string;
  /** Why it cannot work on copies. */
  private readonly why: string;
  private readonly canSee: boolean;
  /** It is meant to work on the originals. */
  private readonly sees: boolean;
  private readonly looks: boolean;
  private isDrawn = false;

  private readonly params: Parameter[];

  constructor(
    private readonly g: Guest,
    private readonly n: int,
    private readonly what: string,
    private readonly subject: string,
    private readonly finds: string,
    params: Parameter[],
    private readonly result: Type,
  ) {
    const b = (this.b = g.border), ts = g.p.types, all: int[] = params.map<int>((_, i) => i);
    const copies = all.filter(i => b.hasOriginals(params[i].type) && (ts.isCopy(params[i].type) || ts.holdsView(params[i].type)));
    const words = copies.filter(i => !params[i].isRest && ts.owned(params[i].type).kind === TK.Array && b.isWord(ts.owned(params[i].type).elem!));
    const why = params.map(a => b.whyNotLent(a.type, [])).find(each => each !== "") ?? b.whyNot(result, true);
    const canSee = copies.length > 0 && copies.every(i => !params[i].isRest && b.sights.canSee(ts.owned(params[i].type))) && !subject.startsWith("target:");
    const mustSeeChanges = params.some(a => a.isOrdinary) && params.some(a => a.type.kind === TK.Fn);
    this.sees = canSee && (why !== "" || mustSeeChanges || copies.some(i => !words.includes(i) && (params[i].isTouched || scalarsIn(g, ts.owned(params[i].type)).length === 0)));
    this.looks = !g.isInBun && words.length > 0 && !this.sees;
    this.views = all.filter(i => params[i].type.has(TK.Slice));
    this.named = subject.split(", ").map(part => part.slice(0, part.indexOf(":"))).join();
    this.params = params.slice();
    this.all = all;
    this.copies = copies;
    this.words = words;
    this.why = why;
    this.canSee = canSee;
  }

  whyNot(): string {
    const b = this.b, isSight = (t: Type): boolean => b.sights.isSight(t);
    const still = (a: Parameter, i: int): string => (this.isCallback(i) ? b.whyNotFunction(a.type.params.filter(t => !isSight(t)), a.type.ret!, false, []) : b.whyNotLent(a.type, []));
    return this.canSee && this.params.every((a, i) => still(a, i) === "") && (isSight(this.result) || b.whyNot(this.result, true) === "") ? "" : this.why;
  }

  private name(t: Type): string {
    return this.g.nameOfType(t);
  }

  private type(i: int): Type {
    return this.params[i].type;
  }

  private owned(i: int): Type {
    return this.g.p.types.owned(this.type(i));
  }

  private isCallback(i: int): boolean {
    return this.type(i).kind === TK.Fn && !this.params[i].own && this.params[i].decl !== null;
  }

  private isAdapted(i: int): boolean {
    return this.type(i).kind === TK.Iface && !this.params[i].own && !this.params[i].isRest;
  }

  private isBytes(i: int): boolean {
    return this.type(i).kind === TK.Slice;
  }

  private label(i: int): string {
    return quoted(this.what + ": " + this.params[i].name);
  }

  private asks(question: string, i: int): string {
    return "$" + question + "(plain" + this.n + ", " + i + ")";
  }

  private any(question: string, among: int[]): string {
    return ["false", ...among.map(i => this.asks(question, i))].join(" || ");
  }

  /** For what only looks at it. */
  private show(i: int): string {
    const copy = "$inWords<" + this.name(this.owned(i).elem!) + ">(v" + i + ", " + this.label(i) + ")", isThere = "n" + i + ".length > 0 ? ";
    if (this.owned(i).elem !== this.g.p.types.f64 || this.g.isInBun) return "const a" + i + " = " + copy + ";";
    return "const n" + i + " = $H.steadyNumbersOf(v" + i + "), c" + i + ": number[] = " + isThere + "[] : " + copy + ", a" + i + " = " + isThere + "n" + i + " : c" + i + ";";
  }

  private take(i: int, how: How): string {
    const isCopy = this.copies.includes(i), isView = this.views.includes(i);
    if (how === How.Seen && isCopy) return "const a" + i + " = " + this.b.sights.seer(this.owned(i)) + "(v" + i + ", " + this.label(i) + ");";
    if (how === How.Read && this.words.includes(i)) return this.looks ? "" : this.show(i);
    if (this.isCallback(i)) return "const a" + i + " = $mustBeFunction(v" + i + ", " + this.label(i) + ");" + this.b.mustSuit(this.type(i), "a" + i, this.label(i));
    const t = this.name(isView ? this.type(i) : this.owned(i)), noted = Math.max(how, 0);
    return "const a" + i + ": " + t + " = " + (isView ? "$inSteady<" : "$in<") + t + ">(v" + i + ", " + this.label(i) + ", " + (isCopy ? this.asks("keeps", i) + " ? " + (noted + 1) + " : " + noted : "3") + ");";
  }

  private start(how: How): string {
    const given = this.all.map(i => "const v" + i + ": unknown = " + (this.params[i].isRest ? "$H.rest(args, " : "args.at(") + i + ");").join("");
    return this.finds + given + [...this.inTurn().filter(i => !this.views.includes(i)), ...this.views].map(i => this.take(i, how)).join("");
  }

  /** What is adopted cannot be lent any more. */
  private inTurn(): int[] {
    return [...this.all.filter(i => this.adopts(i)), ...this.all.filter(i => !this.adopts(i))];
  }

  private adopts(i: int): boolean {
    return this.b.faces.holdsCells(this.type(i));
  }

  /** It would be better off in the heap. */
  private blame(i: int): string {
    return "if ($blames<" + this.name(this.owned(i)) + ">(plain" + this.n + ", " + (this.g.loans.push(this.params[i].key) - 1) + ")) $notThisWay();";
  }

  /** The arguments of the call. */
  passed(): string {
    const callback = (i: int): string => "$callback<" + this.name(this.type(i)) + ">(" + (this.g.parameters.push(this.params[i].decl!) - 1) + ", a" + i + ", " + this.b.caller(this.type(i), "a" + i) + ")";
    return this.all.map(i => (this.isCallback(i) ? callback(i) : (this.params[i].isRest ? "...a" : "a") + i)).join();
  }

  private returning(e: string): string {
    return this.result.kind === TK.Undef && this.g.p.usual === null ? e + "; return undefined;" : "return " + e + ";";
  }

  private leaving(e: string): string {
    return this.result.kind === TK.Undef && this.g.p.usual === null ? e + "; return;" : "return " + e + ";";
  }

  private gives(): string {
    return this.result.kind === TK.Undef ? "void" : this.g.sketch.isSimple(this.result) ? this.name(this.result) : "unknown";
  }

  private declare(i: int): string {
    return "a" + i + ": " + (this.isCallback(i) ? "JSObject" : this.params[i].own ? "Own<" + this.name(this.type(i)) + ">" : this.name(this.type(i)));
  }

  private listed(first: string, special: int[], one: (i: int) => string, other: (i: int) => string): string {
    return "(" + [...(this.subject === "" ? [] : [first]), ...this.all.map(i => (special.includes(i) ? one(i) : other(i)))].join() + ")";
  }

  private passing(special: int[], one: (i: int) => string): string {
    return this.listed(this.named, special, one, i => "a" + i);
  }

  private declaring(special: int[], one: (i: int) => string): string {
    return this.listed(this.subject, special, one, i => this.declare(i));
  }

  private onOriginals(): string {
    return this.b.sights.original(this.result, "plain" + this.n + this.passing(this.copies, i => "$asTree<" + this.name(this.owned(i)) + ">(a" + i + ")"));
  }

  private title(): string {
    const isPassed = (i: int): boolean => this.copies.includes(i) || this.isCallback(i) || this.g.sketch.isSimple(this.type(i));
    return this.sees && !this.g.isInBun && this.subject === "" && this.all.length <= 4 && this.all.every(isPassed) && isName(this.what) ? this.what + " " + this.n + " " + this.g.from.join() : "";
  }

  /** It is better where JavaScript is compiled. See `Sketch`. */
  private byScript(): string {
    if (this.title() === "") return "";
    const call = "$H.call" + this.all.length + "(" + ["f", "undefined", ...this.all.map(i => "a" + i)].join() + ")", isSimple = this.gives() !== "void" && this.gives() !== "unknown";
    const result = isSimple ? "$in<" + this.gives() + ">(" + call + ', "The result", 0)' : call;
    return "if ($canScript(seeing" + this.n + ")) { const f = $H.scriptFor($key(" + quoted("script " + this.title()) + ")); if (f !== null) {" + this.leaving(result) + "} }";
  }

  // ── past it ──

  /** `isBetter`: when to work on the originals. */
  private past(made: string, unless: string, unlessLooking: string, isBetter: string): string {
    const { all, n, g, subject } = this, ts = g.p.types;
    if (subject.startsWith("x:") || subject.startsWith("target:") || all.some(i => this.params[i].isRest || (this.views.includes(i) && !this.isBytes(i)))) return "";
    const flat = all.map(i => (this.copies.includes(i) && !this.sees ? scalarsIn(g, this.owned(i)) : []));
    const inRooms = this.words.filter(i => g.isInBun && !this.sees && this.owned(i).elem!.isNumber()).slice(0, 3);
    const isSimple = (i: int): boolean => g.sketch.isSimple(this.type(i)), isTested = (i: int): boolean => this.isCallback(i) && (this.isDrawn || !g.isInBun);
    const told = (i: int): string[] => {
      if (flat[i].length > 0 || inRooms.includes(i)) return flat[i].map((f, k) => "f" + i + "_" + k + ": " + this.name(f.type));
      if (this.isDrawn && this.isAdapted(i)) return ["o" + i + ": JSObject"];
      return [isSimple(i) ? "a" + i + ": " + this.name(this.type(i)) : this.isBytes(i) ? "b" + i + ": Uint8Array" : isTested(i) ? "a" + i + ": JSObject" : "v" + i + ": unknown"];
    };
    const ready = (i: int, how: How): string => {
      const type = this.name(this.owned(i)), numbers = "$H.steadyNumbersOf(" + (inRooms.indexOf(i) + 1) + ")";
      if (flat[i].length > 0) return "if ($isListed<" + type + ">()) $notThisWay(); const a" + i + ": " + type + " = {" + flat[i].map((f, k) => f.name + ": f" + i + "_" + k).join() + "};";
      if (inRooms.includes(i)) return "const a" + i + " = " + (this.owned(i).elem === ts.f64 ? numbers : "$inNumbers<" + this.name(this.owned(i).elem!) + ">(" + numbers + ", " + this.label(i) + ")") + ";";
      if (this.isDrawn && this.isAdapted(i)) return "const a" + i + " = $adapt" + this.b.taker(this.type(i), false, g.modules[0], 0).slice(5) + "(o" + i + ");";
      if (this.isBytes(i) && this.type(i).name === "Uint8Array") return "const a" + i + " = b" + i + ";";
      if (this.isBytes(i)) return "const a" + i + " = $viewAs<" + this.name(this.type(i).elem!) + ", " + type + ">(b" + i + ");";
      return isTested(i) ? this.b.mustSuit(this.type(i), "a" + i, this.label(i)) : isSimple(i) ? "" : this.take(i, how);
    };
    const kinds = all.map<int>(i => (this.isBytes(i) ? TYPED.indexOf(this.type(i).name) : isTested(i) ? -1 : inRooms.includes(i) ? -3 : this.isAdapted(i) ? -4 : -2));
    const direct = (this.direct = new Direct(n, subject !== "", kinds, flat.map(fields => fields.map(f => f.name))));
    const way = (lent: int[], how: How, to: string): string => this.inTurn().map(i => (lent.includes(i) ? "" : ready(i, how))).join("") + this.leaving(to);
    const write = (name: string, lent: int[], body: string): string => {
      const head = "export function " + name + n + "(" + [...(subject === "" ? [] : [subject]), ...all.flatMap(i => (lent.includes(i) ? [this.declare(i)] : told(i)))].join() + "): " + this.gives();
      return head + '{ "use door";' + (g.isInBun ? "" : '"use noinline";') + body + "}";
    };
    const seeing = this.sees ? "if (" + isBetter + ") {" + way([], How.Seen, "either" + n + this.passing([], i => "")) + "}" : "";
    direct.title = this.title();
    const first = write("$direct", [], seeing + (this.why !== "" ? "$notThisWay();" : "if (" + unless + ") $notThisWay();" + way([], How.Read, made)));
    this.isDrawn = direct.looks = this.sees || this.words.length > 0 || all.some(i => this.isAdapted(i) || (g.isInBun && this.isCallback(i)));
    if (this.sees) return first + write("$looks", [], "if (" + isBetter + ") {" + way([], How.Seen, this.onOriginals()) + "} $notThisWay();");
    return first + (!this.isDrawn ? "" : write("$looks", this.words, "if (" + unlessLooking + ") $notThisWay();" + way(this.words, How.Read, this.words.length > 0 ? "plain" + n + this.passing([], i => "") : made)));
  }

  // ── through it ──

  private looking(): string {
    const { n, words } = this, gives = ": " + this.name(this.result);
    const asIf = (i: int): string => "$asIf<" + this.name(this.owned(i).elem!) + ">(i" + i + ", " + this.label(i) + ")";
    const tries = words.map(i => "const i" + i + " = $H.steadyItemsOf(v" + i + ");").join("") + "if (" + words.map(i => "i" + i + ".length > 0").join(" && ") + ") {" + this.leaving("looking" + n + this.passing(words, i => "i" + i)) + "}";
    const looking = "function looking" + n + this.declaring(words, i => "i" + i + ": (unknown | Empty)[]") + gives + '{ "use noinline";' + this.leaving("plain" + n + this.passing(words, asIf)) + "}";
    const otherwise = words.map(i => this.show(i)).join("") + this.leaving("plain" + n + this.passing([], i => ""));
    return looking + "function lent" + n + this.declaring(words, i => "v" + i + ": unknown") + gives + '{ "use inline"; if ($canLook(looking' + n + ")) {" + tries + "}" + otherwise + "}";
  }

  private changing(unless: string): string {
    const { n, words } = this, apart = words.flatMap(i => words.filter(k => k < i).map(k => "!$H.areSame(v" + i + ", v" + k + ")"));
    const on = (name: string, how: string, callee: string): string =>
      words.map(i => "const " + name + i + " = $H." + how + "(v" + i + ");").join("") + "if (" + [...words.map(i => name + i + ".length > 0"), ...apart].join(" && ") + ") {" + this.returning(callee + n + this.passing(words, i => name + i)) + "}";
    const numbers = words.every(i => this.owned(i).elem === this.g.p.types.f64) ? on("n", "steadyNumbersOf", "plain") : "";
    return "if (!(" + unless + ") && $canLook(looking" + n + ")) {" + this.start(How.Read) + on("i", "steadyItemsOf", "looking") + numbers + "}";
  }

  /** What has to stand at the top level, and the body. */
  write(call: string): [string, string] {
    const { n, b, copies, views, words, what } = this, args = this.passing([], i => ""), signature = this.declaring([], i => "");
    if (views.length + copies.length === 0) return [this.past(call, "false", "false", ""), '"use door";' + this.start(How.Copied) + this.returning(call)];
    const runs = "$runsJs(plain" + n + ")", writes = this.any("writesTo", copies), keeps = this.any("keeps", copies), writesOthers = this.any("writesTo", copies.filter(i => !words.includes(i)));
    const alsoGives = String(copies.length > 0 && this.all.some(i => !copies.includes(i) && b.hasOriginals(this.type(i))));
    let helpers = "function plain" + n + signature + ": " + this.name(this.result) + " {" + this.leaving(call) + "}", onOriginals = "", isPossible = "false";
    if (this.canSee) {
      const seen = (i: int): string => "a" + i + ": " + this.name(b.sights.seenAs(this.owned(i))!), listed = copies.flatMap(i => b.sights.recordsIn(this.owned(i))).map(t => "$isListed<" + this.name(t) + ">()");
      helpers += "function seeing" + n + this.declaring(copies, seen) + ": " + this.gives() + '{ "use noinline";' + this.leaving(this.onOriginals()) + "}";
      helpers += "function either" + n + this.declaring(copies, seen) + ": " + this.gives() + '{ "use inline";' + this.byScript() + this.leaving("seeing" + n + args) + "}";
      onOriginals = this.start(How.Seen) + this.returning("either" + n + args);
      isPossible = "$canSee(seeing" + n + ") && !(" + runs + " && (" + [views.length > 0, ...new Set<string>(listed)].join(" || ") + "))";
    }
    const isBetter = isPossible + " && (" + [this.why !== "", "$canLook(seeing" + n + ")", runs, keeps, alsoGives, this.any("replacesIn", copies)].join(" || ") + ")";
    const first = '"use door";' + copies.map(i => "if (" + this.asks("keeps", i) + ") {" + this.blame(i) + "}").join("") + (this.sees ? "if (" + isBetter + ") {" + onOriginals + "}" : "");
    const closed = (why: string): string => "$closed(" + quoted(what + " is not for JavaScript: " + why) + ");";
    if (this.why !== "") return [helpers + this.past("", "", "", isBetter), first + closed(this.why)];
    const shutIf = (i: int, test: string, why: string): string => "if (" + test + ") {" + (this.canSee && !this.sees ? "if (" + isPossible + ") {" + onOriginals + "}" : "") + this.blame(i) + closed(why) + "}";
    const conflicts = (i: int): string =>
      shutIf(i, runs + " && " + this.asks("writesTo", i), "it changes its copy of " + this.params[i].name + " while it runs JavaScript, which would not see that") +
      shutIf(i, this.asks("replacesIn", i), "it changes which objects are in its copy of " + this.params[i].name) +
      shutIf(i, b.holds(this.type(i), part => b.isOf(part, "Map", "Set"), []) + " && " + runs, "it has a copy of " + this.params[i].name + " while it runs JavaScript");
    let careful = "return guarded" + n + args + ";";
    for (const i of views) careful = "$borrow(v" + i + ", " + this.label(i) + "); try {" + careful + "} finally { $H.giveBack(v" + i + "); }";
    for (const i of copies) careful = "try {" + careful + "} finally { if (" + this.asks("writesTo", i) + ") $putBack(v" + i + ", a" + i + "); }";
    helpers += "function guarded" + n + signature + ': unknown { "use door"; "use noinline"; $mayFail();' + this.returning("plain" + n + args) + "}";
    if (this.looks) helpers += this.looking();
    const lent = this.looks ? "lent" + n + this.passing(words, i => "v" + i) : "plain" + n + args;
    const changes = this.looks && !this.params.some(a => a.own) ? this.changing([runs, writesOthers, alsoGives, keeps].join(" || ")) : "";
    const reads = words.length > 0 ? "if (!(" + keeps + ")) {" + this.start(How.Read) + this.returning(lent) + "}" : "";
    const simply = "if (!(" + runs + " || " + writes + " || " + alsoGives + ")) {" + reads + this.start(How.Copied) + this.returning("plain" + n + args) + "}";
    if (copies.length === 0) return [helpers + this.past("plain" + n + args, "false", "false", ""), first + simply + this.start(How.Copied) + careful];
    const outer = this.subject.startsWith("x:") ? this.subject.split(", ")[0] + ", " : "";
    const lend = "if (" + runs + ") $watch(from, " + quoted(what) + "); else $lend(from, " + writes + " ? true : false, " + quoted(what) + ");";
    helpers += "function careful" + n + "(from: u32, " + outer + DOOR.slice(1) + '{ "use door"; "use noinline"; $mayFail();' + this.start(How.Lent) + lend + careful + "}";
    const lending = "const from = $H.loans(); try { return careful" + n + "(from, " + (outer === "" ? "" : "x, ") + "self, args, newTarget); } finally { $H.endLoans(from); }";
    const isOrdinary = this.params.some(a => a.isOrdinary), rather = isOrdinary ? (this.canSee && !this.sees ? "if (" + isPossible + ") {" + onOriginals + "}" : "") + copies.map(i => this.blame(i)).join("") : "";
    const unlessLooking = [copies.length === words.length && !isOrdinary ? "(" + runs + " && (" + writes + "))" : runs, writesOthers, alsoGives, keeps, this.all.some(i => this.adopts(i))].join(" || ");
    return [helpers + this.past(lent, [runs, writes, alsoGives, keeps].join(" || "), unlessLooking, isBetter), first + copies.map(conflicts).join("") + simply + changes + rather + lending];
  }
}

/** The fields of an object type, if there are few and all are numbers or the like. */
function scalarsIn(g: Guest, t: Type): Field[] {
  const fields = t.kind === TK.Struct && !t.cls!.isTuple ? g.border.fieldsInOrder(t.cls!) : [];
  return fields.length <= 6 && fields.every(f => !f.optional && isName(f.name) && f.type.kind !== TK.Union && f.type.kind !== TK.Any && g.sketch.isSimple(f.type)) ? fields : [];
}
