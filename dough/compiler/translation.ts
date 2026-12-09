"use dough";
import { CALLS, CHANGES, GLANCES } from "./drawing.ts";
import { B, Op } from "./ir.ts";

// What compiler/drawing.ts has drawn, as JavaScript. An instance is the number of its place, and null is 0 where there can be one.

const SYMBOLS = ["+", "-", "*", "/", "%", "**", "&", "|", "^", "<<", ">>", ">>>", "", "", "", "", "", "<", "<=", ">", ">=", "===", "!=="];
const KNOWN = "sqrt trunc floor ceil clz32 $exp $expm1 $cosh $sinh $tanh $log $log2 $log10 $log1p $asinh $acosh $atanh $cbrt $sin $cos $tan $atan $asin $acos $atan2".split(" ");
/** These do what JavaScript does, which may be to run a getter. The compiler has left in the checks that this takes. */
const SEES = new Map<string, string>([
  ["dataOf", "@[#]"], ["putData", "(@[#] = %, true)"], ["lengthIn", "@.length < 2 ** 31 ? @.length : -1"], ["isPlainList", "$$isPlainList(@)"], ["isPlainNumbers", "$$isPlainList(@)"],
  ["itemAt", "@[#]"], ["replaceItem", "# >= 0 && # < @.length && (@[#] = %, true)"], ["pushTo", "(@.push(#), true)"], ["popFrom", "@.pop()"], ["shorten", "# >= 0 && # <= @.length && (@.length = #, true)"], ["newList", "[]"], ["$itemFarOff", "$$itemFarOff(@, #, %)"],
]);

/** What a translation refers to, with `$$` in front. */
export const FOR_SCRIPTS = "is isPlainList itemFarOff notReplaced refused trapped unfit".split(" ");

export class Access {
  constructor(
    readonly read: string,
    /** With `%` for the value. Empty if it cannot be written. */
    readonly write: string,
    /** Of the array, if it is an item. */
    readonly length: string,
  ) {}
}

function rangeOf(type: string): number[] {
  return type.slice(1).split(":").map(n => Number(n));
}

function within(lo: number, hi: number, least: number, most: number, v: string): string[] {
  return [lo > least ? v + " >= " + lo : "", hi < most ? v + " <= " + hi : ""].filter(test => test !== "");
}

function isWhole(type: string): boolean {
  return type[0] === "i" && !type.includes("|");
}

/** Empty if it is no number or the like. */
export function fits(type: string, v: string): string {
  if (!isWhole(type)) return type === "f" ? "typeof " + v + ' === "number"' : type === "b" ? "typeof " + v + ' === "boolean"' : "";
  const [lo, hi] = rangeOf(type), isSigned = lo >= -2147483648 && hi <= 2147483647, isUnsigned = lo >= 0 && hi <= 4294967295;
  const whole = isSigned ? v + " | 0" : isUnsigned ? v + " >>> 0" : "Math.trunc(" + v + ") + 0";
  return ["typeof " + v + ' === "number"', "$$is(" + whole + ", " + v + ")", ...within(lo, hi, isSigned ? -2147483648 : isUnsigned ? 0 : -Infinity, isSigned ? 2147483647 : isUnsigned ? 4294967295 : Infinity, v)].join(" && ");
}

function isOf(type: string, v: string): string {
  const one = (each: string): string => {
    if (each[0] === "q") return v + " === " + JSON.stringify(each === "q" ? "" : each.slice(1).split(".").map(n => String.fromCharCode(Number(n) | 0)).join(""));
    if (each === "O") return "typeof " + v + ' === "object" && ' + v + " !== null || typeof " + v + ' === "function"';
    const at = "Nuyn".indexOf(each);
    return at >= 0 ? v + " === " + ["null", "undefined", "true", "false"][at] : each === "s" ? "typeof " + v + ' === "string"' : each === "a" ? "true" : fits(each, v);
  };
  const all = type.split("|").map(one);
  return all.includes("") ? "" : "(" + all.join(" || ") + ")";
}

/** What there is to know of instances. This one knows nothing. */
export class Heap {
  /** `i` is empty for a field, or for the length of the array that it has. */
  access(owner: string, index: string, object: string, isList: boolean, i: string): Access | null {
    return null;
  }

  /** Whether `v`, which is a `from`, is a `to`. Empty if that cannot be told. */
  test(from: string, to: string, v: string): string {
    if (isWhole(from) && isWhole(to)) return within(rangeOf(to)[0], rangeOf(to)[1], rangeOf(from)[0], rangeOf(from)[1], v).join(" && ") || "true";
    return from === "a" || from === "s" || from.includes("|") ? isOf(to, v) : from === "f" ? fits(to, v) : "";
  }

  change(from: string, to: string, v: string): string {
    return from === "N" && to !== "N" && !to.includes("D") ? "null" : v;
  }

  canHold(type: string): boolean {
    const part = type[0] === "L" || type[0] === "A" ? type.slice(1) : type;
    return part === type ? !type.includes("D") && type !== "B" : part === "f" || part === "b" || part === "s" || isWhole(part);
  }
}

function calledIn(line: string): string {
  const parts = line.split(" ");
  return parts[0] === "do" && Number(parts[1]) === Op.Call ? parts[7] : "";
}

function canRun(line: string): boolean {
  const name = calledIn(line);
  return CALLS.includes(name) || GLANCES.includes(name) || SEES.has(name) || name === "piece";
}

export function callsBack(lines: string[]): boolean {
  return lines.some(canRun);
}

class Untranslatable extends Error {}

export class Translation {
  private readonly types: string[];
  private readonly texts: string[];
  private readonly blocks: Gc<string[]>[] = [];
  private readonly ends: int[] = [];
  private readonly nothing = new Set<string>();
  private readonly items = new Set<string>();
  private hasActed = false;
  private why = "";

  /** Unless it `canLeave` the block `call` without having done anything, it has to throw. */
  constructor(
    private readonly lines: string[],
    private readonly heap: Heap,
    private readonly canLeave: boolean,
  ) {
    this.types = this.lines[0].trimEnd().split(" ").slice(1);
    this.texts = this.lines.filter(line => line.startsWith("text ")).map(line => JSON.stringify(line.slice(5)));
  }

  /** The collector does not see numbers. So nothing but the arguments, which the caller keeps, may outlast a call. */
  private outlastsCall(given: int): boolean {
    const part = new Map<string, int>();
    let now = 0;
    const isOld = (v: string): boolean => (this.types.at(Number(v) >= given ? Number(v) | 0 : this.types.length) ?? "").includes("D") && part.get(v) !== now;
    for (const line of this.lines) {
      const parts = line.split(" "), op = Number(parts.at(1));
      if (parts[0] === "block" || canRun(line)) now++;
      if (parts[0] !== "do") continue;
      if ([parts[5], parts[6], ...(op === Op.Load || op === Op.Store || op === Op.Len ? [parts[7]] : [])].some(isOld)) return true;
      part.set(parts[4], now);
    }
    return false;
  }

  private typeOf(v: string): string {
    return v[0] === "$" ? "s" : v[0] === "#" ? v.slice(v.lastIndexOf("#") + 1) : this.types[Number(v) | 0];
  }

  private use(v: string): string {
    if (v[0] !== "#") return v[0] === "$" ? this.texts[Number(v.slice(1)) | 0] : "v" + v;
    const at = "ynNu".indexOf(this.typeOf(v));
    return at >= 0 ? ["true", "false", "0", "undefined"][at] : "(" + v.slice(1, v.lastIndexOf("#")) + ")";
  }

  private uses(all: string[]): string {
    return all.map(v => this.use(v)).join();
  }

  private say(text: string): void {
    this.blocks[this.blocks.length - 1].push(text);
  }

  private go(to: string): string {
    return (Number(to) < this.blocks.length ? "continue c" : "break b") + to + ";";
  }

  private require(test: string, otherwise: string = "$$trapped(" + this.why + ")"): void {
    if (test === "") throw new Untranslatable();
    this.say("if (!(" + test + ")) " + (this.hasActed ? "throw " + otherwise + ";" : "break call;"));
  }

  private arithmetic(sub: B, dst: string, a: string, b: string, isChecked: boolean): void {
    const x = this.use(a), y = this.use(b), divides = sub === B.IDiv || sub === B.FloorDiv || sub === B.Mod, at = [B.IMul, B.Min, B.Max].indexOf(sub);
    if (this.typeOf(a) === "a" || this.typeOf(b) === "a") throw new Untranslatable();
    if (isChecked && divides) this.require(y + " !== 0");
    const quotient = (sub === B.IDiv ? "Math.trunc(" : "Math.floor(") + x + " / " + y + ")", call = at < 0 ? "" : "Math." + ["imul", "min", "max"][at] + "(" + x + ", " + y + ")";
    const e = sub === B.Inside ? x + " >= 0 && " + x + " < " + y : sub === B.IDiv || sub === B.FloorDiv ? quotient : call || x + " " + SYMBOLS[sub] + " " + y;
    this.say("v" + dst + " = " + e + (this.typeOf(dst)[0] === "i" && (divides || sub === B.Mul) ? " + 0;" : ";"));
    if (isChecked && !divides) this.require("Math.abs(v" + dst + ") < 2 ** 53");
  }

  private glance(dst: string, more: string[]): void {
    const how = more[0], o = this.use(more[1]), type = this.typeOf(dst);
    this.say("item = " + o + (how[0] === "c" ? ".length;" : "[" + this.use(more[2]) + "];"));
    if (how[0] === "a" && (this.hasActed || type.split("|").some(t => t === "u" || t === "a"))) this.say("if (item === undefined) $$itemFarOff(" + this.uses(more.slice(1, 4)) + ");");
    if (how[0] === "c") this.require("item < 2 ** 31", '$$refused(item, "The length of an array", "less")');
    else this.require(how.length > 3 ? "$$isPlainList(item)" : this.heap.test("a", type, "item"), "$$refused(item, " + this.uses(more.slice(-2)) + ")");
    this.say("v" + dst + " = " + this.heap.change("a", type, "item") + ";");
  }

  private call(dst: string, more: string[]): string {
    const name = more[0], form = SEES.get(name);
    if (form !== undefined) {
      if (name === "itemAt") this.items.add(dst);
      this.hasActed ||= CHANGES.includes(name);
      return form.split("").map(c => ("@#%".includes(c) ? this.use(more[1 + "@#%".indexOf(c)]) : c)).join("");
    }
    if (name === "piece") return (this.hasActed = true), "$$piece" + more[1] + "(" + this.uses(more.slice(2)) + ")";
    if (name.startsWith("record")) return "{ " + this.lines.filter(line => line.startsWith("text "))[Number(more[1].slice(1)) | 0].slice(12).split(",").map((each, i) => each + ": " + this.use(more[2 + i])).join() + " }";
    if (name === "vecPush") return this.use(more[1]) + ".push(" + this.heap.change(this.typeOf(more[2]), "a", this.use(more[2])) + ")";
    if (name === "vecPop") return this.heap.change("a", this.typeOf(dst), this.use(more[1]) + ".pop()");
    if (CALLS.includes(name)) {
      if (name[0] === "c" && !this.nothing.has(more[2])) throw new Untranslatable();
      const title = this.use(more[2]);
      return (this.hasActed = true), this.use(more[1]) + (name[0] === "c" ? "" : '["' + title.slice(title.indexOf(" ") + 1) + "]") + "(" + this.uses(more.slice(3)) + ")";
    }
    const at = ["$hypotOfTwo", "$power", "toFloat"].indexOf(name);
    if (at < 0 && !KNOWN.includes(name)) throw new Untranslatable();
    return (at < 0 ? "Math." + name.replace("$", "") : ["Math.hypot", "Math.pow", ""][at]) + "(" + this.uses(more.slice(1)) + ")";
  }

  private inList(op: Op, dst: string, a: string, more: string[]): void {
    const list = this.use(more[0]), type = this.typeOf(more[0]), item = op === Op.Len ? "" : list + "[" + this.use(more[3]) + "]";
    if (op === Op.Len) return this.say("v" + dst + " = " + (type[0] === "L" ? "n" + more[0] : list + ".length") + ";");
    this.say("item = " + item + ";");
    this.require(this.heap.test("a", type.slice(1), "item"));
    this.say(op === Op.Load ? "v" + dst + " = " + this.heap.change("a", this.typeOf(dst), "item") + ";" : item + " = " + this.heap.change(this.typeOf(a), "a", this.use(a)) + ";");
    this.hasActed ||= op === Op.Store && type[0] === "L";
  }

  private inInstance(op: Op, dst: string, a: string, more: string[]): void {
    const i = more[3] === "-" ? "" : this.use(more[3]), it = this.heap.access(more[1], more[2], this.use(more[0]), op === Op.Len || i !== "", i);
    if (it === null || this.typeOf(more[0])[0] !== "D" || (op === Op.Store && it.write === "")) throw new Untranslatable();
    if (i !== "") this.require(i + " >= 0 && " + i + " < " + it.length);
    this.say(op === Op.Store ? it.write.replaceAll("%", this.use(a)) + ";" : "v" + dst + " = " + (op === Op.Len ? it.length : it.read) + ";");
    this.hasActed ||= op === Op.Store;
  }

  private step(parts: string[]): void {
    const op = (Number(parts[1]) | 0) as Op, sub = (Number(parts[2]) | 0) as B, flags = Number(parts[3]) | 0, dst = parts[4], a = parts[5], more = parts.slice(7), isChecked = (flags & 1) !== 0;
    const set = (e: string): void => this.say((dst === "-" ? "" : "v" + dst + " = ") + e + ";");
    if ((flags & 2) !== 0 || (isChecked && op !== Op.Mov && op !== Op.Conv && op !== Op.Bin && op !== Op.Require)) throw new Untranslatable();
    if (op === Op.Mov || op === Op.Conv) {
      if (isChecked) this.require(this.heap.test(this.typeOf(a), this.typeOf(dst), this.use(a)));
      set(this.heap.change(this.typeOf(a), this.typeOf(dst), this.use(a)));
      if (this.typeOf(a) === "u") this.nothing.add(dst);
      if (this.items.has(a)) this.items.add(dst);
    } else if (op === Op.Bin) {
      this.arithmetic(sub, dst, a, parts[6], isChecked);
    } else if (op === Op.Un) {
      set([this.typeOf(dst)[0] === "i" ? "0 - @" : "-@", "!@", "~@", "Math.abs(@)", "@ | 0"][sub - B.Neg].replace("@", this.use(a)));
    } else if (op === Op.Is) {
      const test = more[0] === "E" ? (this.items.has(a) ? this.use(a) + " === undefined" : "false") : this.heap.test(this.typeOf(a), more[0], this.use(a));
      if (test === "") throw new Untranslatable();
      set(test);
    } else if (op === Op.Call && GLANCES.includes(more[0]) && more[0][0] !== "i") {
      this.glance(dst, more);
    } else if (op === Op.Call || op === Op.Prim) {
      set(this.call(dst, more));
      for (let i = 0; i < this.types.length; i++) if (this.types[i][0] === "L" && CALLS.includes(more[0])) this.require("v" + i + ".length === n" + i);
    } else if (op === Op.Zero) {
      set("[]");
    } else if (op === Op.Load || op === Op.Store || op === Op.Len) {
      if (more[1] === "s") set(this.use(more[0]) + ".length");
      else if (more[1] === "-") this.inList(op, dst, a, more);
      else this.inInstance(op, dst, a, more);
    } else if (op === Op.Require) {
      this.require(this.use(a));
    } else if (op === Op.Jmp || op === Op.Br) {
      this.say(op === Op.Jmp ? this.go(more[0]) : "if (" + this.use(a) + ") " + this.go(more[0]) + " " + this.go(more[1]));
    } else if (op === Op.Switch) {
      if (this.typeOf(a)[0] !== "i") throw new Untranslatable();
      this.say("switch (" + this.use(a) + ") { " + more[more.length - 1].split(",").map((n, i) => "case " + n + ": " + this.go(more[2 + i])).join(" ") + " } " + this.go(more[1]));
    } else {
      this.say(a === "-" ? "break done;" : "r = " + this.heap.change(this.typeOf(a), this.typeOf(a) === "N" ? "a" : this.typeOf(a), this.use(a)) + "; break done;");
    }
  }

  private nested(from: int, to: int, isWithin: boolean): string {
    let text = "";
    for (let i = from, loops = false; i < to; i = loops ? this.ends[i] : i + 1) {
      loops = this.ends[i] > i && !(isWithin && i === from);
      text = (i === from ? "" : "b" + i + ": { " + text + " } ") + (loops ? "c" + i + ": for (;;) { " + this.nested(i, this.ends[i], true) + " }" : this.blocks[i].join(" "));
    }
    return text;
  }

  private all(): void {
    for (const parts of this.lines.slice(1).map(line => line.split(" "))) {
      if (parts[0] === "block") this.blocks.push([]), this.ends.push(Number(parts[3]) | 0), (this.hasActed = parts[2] === "1" || !this.canLeave);
      if (parts[0] === "why") this.why = this.use(parts[parts.length - 1]);
      if (parts[0] === "call" && !this.canLeave) throw new Untranslatable();
      if (parts[0] === "call" || (parts[0] === "leave" && !this.hasActed)) this.say("break call;");
      else if (parts[0] === "leave") this.say("throw $$" + parts[1] + "(" + this.uses(parts.slice(2)) + ");");
      if (parts[0] === "do") this.step(parts);
    }
  }

  /** Statements that set `r` and leave the block `done`. Empty if that cannot be. */
  text(args: string[]): string {
    if (!this.types.every(t => this.heap.canHold(t)) || (callsBack(this.lines) && this.outlastsCall(args.length))) return "";
    try {
      this.all();
    } catch (e) {
      if (e instanceof Untranslatable) return "";
      throw e;
    }
    const lengths = this.types.flatMap<string>((t, i) => (t[0] === "L" ? ["n" + i + " = v" + i + ".length"] : []));
    return "let " + ["item", ...this.types.map((_, i) => "v" + i + (i < args.length ? " = " + args[i] : "")), ...lengths].join() + "; " + this.nested(0, this.blocks.length, false);
  }
}

/** Where the pieces begin, each with a line that has its number. */
export function endOfBody(lines: string[]): int {
  const at = lines.findIndex(line => line.startsWith("piece "));
  return at < 0 ? lines.length : at;
}

export function asFunction(head: string, lines: string[], count: int, heap: Heap): string {
  const args: string[] = [];
  while (args.length < count) args.push("a" + args.length);
  const text = new Translation(lines.slice(), heap, false).text(args);
  return text === "" ? "" : head + "(" + args.join() + ") { let r; done: { " + text + " } return r; }";
}

/** Null if one of them cannot be translated. */
export function piecesIn(lines: string[], heap: Heap): string[] | null {
  const all: string[] = [];
  for (let at = endOfBody(lines), end = at; at < lines.length; at = end) {
    end = at + 1 + endOfBody(lines.slice(at + 1));
    const [, number, count] = lines[at].split(" ");
    all.push(asFunction("function $$piece" + number, lines.slice(at + 1, end), Number(count) | 0, heap));
  }
  return all.includes("") ? null : all;
}
