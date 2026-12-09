"use dough";
"use on demand";
// What runtime/defer_require.js gets from jsc/bindings/LintNodes.cpp, and `read_ahead::enable` but for its threads
import { EMPTY } from "dough";
import { isSwitchedOn } from "../../../bun/sys/switches.ts";
import * as E from "../../index.ts";
import { Closure, JSObject, O, P } from "../../index.ts";
import type { JS, Key } from "../../index.ts";
import { BuiltinLoader, changed } from "../commonjs.ts";
import type { CommonModule } from "../commonjs.ts";
import { readText } from "../resolve.ts";
import { Deferring, deferring, moreExtensions } from "../resolving.ts";
import { askTranslated, exportsOfTranslated } from "../translated.ts";
import program from "./defer-require.js" with { type: "text" };
import { LAZY, Lazy, Pending } from "./lazy.ts";

const NAME = "bun-lint-plugins.js";
/** Not just any object can have properties that wait. */
const COPIES = "asLazy => { const it = $Bun_lazy; $Bun_lazy = Object.assign((object, ...keys) => it(asLazy(object), ...keys), it); }";

const isOfBun = ({ isInternal, path }: E.Source): boolean => isInternal || path === "" || path.endsWith("[eval]") || path === NAME;
const isKnown = (path: string): boolean => E.isInPackage(path) && askTranslated("isInKnownPackage", [path]) === true;

const USUAL = ".js .json .node .ts .cts .mjs .mts".split(" ");

function hasChangedExtensions(): boolean {
  for (const [name, loader] of moreExtensions) if (!(loader instanceof BuiltinLoader) || !USUAL.includes(name)) return true;
  return false;
}

function someFrame(test: (fn: Closure, pc: u32) => boolean): boolean {
  let found = false;
  E.eachFrame((fn, pc) => !(found = test(fn, pc)));
  return found;
}

function textsOfCallees(last: JS): JS {
  const callees: E.Code[] = [], texts = E.newArray([]);
  someFrame(({ code }) => {
    const isLast = last instanceof Closure && code === last.code;
    if (!isLast && !isOfBun(code.source)) callees.push(code);
    return isLast;
  });
  for (const code of callees) texts.elems.push(E.shownText(code, E.host.functionText(code, true)));
  return texts;
}

function asLazy(o: JS): JS {
  if (!E.isOrdinary(o) || o.shape.hasIndices) return o;
  const made = new Lazy(E.rootShape(o.shape.proto), o.shape.count);
  for (const key of o.ownKeys()) {
    const { value, flags } = o.getOwn(key);
    made.append(key, value as JS, flags & (P.All | P.Accessor));
  }
  return made;
}

const native = (body: Own<(first: JS, second: JS) => JS>): JS => E.newNative("", 0, (self, args) => body(args.at(0), args.at(1)));

class Hooks extends Deferring {
  private isOn = true;
  private hasImported = false;
  private wantsWhole = false;
  private readonly allLazy = new Set<JS>();
  private readonly loading = new Set<string>();
  private readonly waiting = new Map<Atom, Pending>();
  /** `valueOfLazy`, `ifLoaded` and what is told that a module has been loaded */
  private made: JS[] = [];

  constructor() {
    super();
    const given = [
      native(() => changed.wrapper !== null || hasChangedExtensions()),
      native(() => this.hasImported || someFrame(({ code }, pc) => E.handlerFor(code, pc) >= 0 && !isOfBun(code.source))),
      native(path => this.loading.has(E.toStr(path))),
      native(f => f instanceof Closure && isKnown(f.code.source.path)),
      native(textsOfCallees),
      native((o, key) => this.makeLazy(o, E.toKey(key))),
      native((o, key) => this.allLazy.has(o) || (o instanceof Lazy && o.waitsAt(E.toKey(key)) >= 0)),
      native(o => o instanceof Lazy),
      native(o => void this.allLazy.add(o)),
      native(yes => void (this.wantsWhole = yes === true)),
    ];
    this.made = E.listFrom(E.callWith(E.evaluateScript(program, NAME), undefined, given));
    E.call1(E.evaluateScript(COPIES, NAME), undefined, native(asLazy));
  }

  private makeLazy(o: JS, key: Key): boolean {
    if (!(o instanceof Lazy) || typeof key !== "string" || (o.flags & (O.Extensible | O.IsProto)) !== O.Extensible) return false;
    const slot = o.ownShape.find(key);
    if (slot < 0 || (o.ownShape.flagsAt(slot) & ~P.Watched) !== P.All) return false;
    let pending = this.waiting.get(key);
    if (pending === undefined) this.waiting.set(key, (pending = new Pending(key, holder => this.valueOf(holder, key), false)));
    o.overrule(slot, o.ownShape.flagsAt(slot), pending);
    o.setFlags(slot, LAZY);
    return true;
  }

  private valueOf(holder: Lazy, key: Atom): JS {
    const [value, isForGood] = E.listFrom(E.call2(this.made[0], undefined, holder, key));
    if (isForGood !== true) return value;
    if (holder.waitsAt(key) < 0) return holder.getProp(key);
    holder.replace(key, value);
    return value;
  }

  /** A hook gets to see the code, and can save what it makes of it for other runtimes. */
  private isStillOn(): boolean {
    if (!this.isOn || !hasChangedExtensions()) return this.isOn;
    askTranslated("deferRequires", [false]);
    return (this.isOn = false);
  }

  frontOf(path: string): string | null {
    const wantsWhole = this.wantsWhole;
    this.wantsWhole = false;
    if (wantsWhole || !path.endsWith("/node_modules/typescript/lib/typescript.js") || !this.isStillOn()) return null;
    const front = E.attempt<JS>(() => askTranslated("frontOfTypeScript", [path]), () => undefined);
    return typeof front === "string" ? front : null;
  }

  defersIn(path: string): boolean {
    return this.isStillOn() && isKnown(path) && readText(path)?.includes("require") === true;
  }

  run(m: CommonModule, filename: string, run: () => void): void {
    const exports = m.exports;
    if (E.isOrdinary(exports) && exports.shape.count === 0 && isKnown(filename)) m.exports = asLazy(exports);
    this.loading.add(filename);
    try {
      run();
    } finally {
      this.loading.delete(filename);
    }
    E.call2(this.made[2], undefined, filename, m);
  }

  imports(from: E.Source): void {
    this.hasImported ||= !isOfBun(from);
  }

  unlessLazy(exports: JSObject, key: Key): JS | Empty {
    const ifLoaded = this.made[1], value = E.callWith(ifLoaded, undefined, [exports, E.keyToValue(key), ifLoaded]);
    return value === ifLoaded ? EMPTY : value;
  }
}

export function deferRequires(): void {
  if (isSwitchedOn("BUN_FEATURE_FLAG_DISABLE_DEFERRED_REQUIRE") || E.getV(exportsOfTranslated(), "deferRequires") === undefined) return;
  deferring.hooks = new Hooks();
  askTranslated("deferRequires", [true]);
}
