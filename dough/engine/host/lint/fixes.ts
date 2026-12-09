"use dough";
// From jsc/bindings/LintReport.cpp: what the `fix` of a rule comes to
// Ported from ESLint's lib/linter/file-report.js and rule-fixer.js (MIT License, see LICENSE.md of Bun).
import { stringify } from "../../builtins/json.ts";
import * as E from "../../index.ts";
import { Args, Cache, JSObject, JSSymbol, method, P, PlainObject, realm, symIterator, toBoolean } from "../../index.ts";
import type { JS } from "../../index.ts";
import { newError } from "../system.ts";
import { at, get, Host, needsNew, newClass, push, shapeOf, two } from "./host.ts";

export function shown(v: JS): string {
  return E.toStr(stringify(v, undefined, 2));
}

export class Fix {
  constructor(
    readonly start: number,
    readonly end: number,
    /** Null: the rule has given something else, and nobody can apply it. */
    readonly text: string | null,
  ) {}
}

class Edit {
  constructor(
    readonly start: number,
    readonly end: number,
    readonly fix: JS,
  ) {}
}

const enum Kind {
  InsertAfter,
  InsertBefore,
  Replace,
  Remove,
}

function itemsOf(list: JSObject): E.JSArray {
  const items = E.newArray([]), iterate = list.getProp(symIterator);
  if (iterate != null) return E.forEachOf(E.iterFrom(list, iterate), item => push(items, item)), items;
  const length = E.lengthOf(list);
  if (length > 4294967295) E.throwRange("Array size is not a small enough positive integer.");
  for (let i = 0; i < length; i++) push(items, E.getIndex(list, i));
  return items;
}

function part(text: string, from: number, to: number): string {
  return text.slice(E.relativeIndex(from, text.length, 0), E.relativeIndex(to, text.length, 0));
}

export class Fixes {
  private readonly text = new Cache("text");
  private readonly shape: E.Shape = shapeOf(realm.objectProto, "range text");
  private readonly brand = new JSSymbol("sourceCode");
  private proto: JSObject | null = null;
  private fixer: JSObject | null = null;

  constructor(private readonly host: Host) {
    this.brand.isPrivate = true;
    host.forgets.push(() => void (this.fixer = null));
  }

  private editOf(fix: JS): Edit {
    const range = get(fix, this.host.range), start = toBoolean(range) ? at(range, 0) : undefined, end = typeof start === "number" ? at(range, 1) : undefined;
    if (typeof start !== "number" || typeof end !== "number") throw newError(E.concat("Fix has invalid range: ", shown(fix)));
    return new Edit(start, end, fix);
  }

  private cloned(edit: Edit): Fix {
    const text = get(edit.fix, this.text);
    return new Fix(edit.start, edit.end, typeof text === "string" ? text : null);
  }

  private merged(list: JSObject): Fix | null {
    const fixes = E.listFrom(itemsOf(list)), edits = fixes.filter(toBoolean).map(fix => this.editOf(fix));
    if (fixes.length <= 1) return edits.length === 0 ? null : this.cloned(edits[0]);
    if (edits.length < fixes.length) E.notAnObject(fixes.find(fix => !toBoolean(fix)) === null ? null : undefined);
    edits.sort((a, b) => a.start - b.start || a.end - b.end);
    const original = this.host.text, start = edits[0].start, end = edits[edits.length - 1].end;
    let last = Number.MIN_SAFE_INTEGER, all = "";
    for (const edit of edits) {
      if (!(edit.start >= last)) throw newError("Fix objects must not be overlapped in a report.");
      if (edit.start >= 0) all = E.concat(all, part(original, Math.max(0, start, last), edit.start));
      all = E.concat(all, E.toText(get(edit.fix, this.text)));
      last = edit.end;
    }
    return new Fix(start, end, E.concat(all, part(original, Math.max(0, start, last), end)));
  }

  /** ESLint's `normalizeFixes` */
  ask(owner: JS, fix: JS): Fix | null {
    if (!E.isCallable(fix)) return null;
    const made = E.call1(fix, owner, (this.fixer ??= this.newFixer(E.rootShape((this.proto ??= this.newProto())))));
    if (!toBoolean(made)) return null;
    if (!(made instanceof JSObject)) E.rightSideIsNot("an Object", made);
    return made.has(symIterator) ? this.merged(made) : this.cloned(this.editOf(made));
  }

  private newFixer(shape: E.Shape): JSObject {
    const fixer = new PlainObject(shape, 1);
    fixer.append(this.brand, null, P.Hidden);
    return fixer;
  }

  private ofRange(kind: Kind, range: JS, text: JS): JS {
    if (kind === Kind.Remove) return two(this.shape, range, "");
    if (typeof text !== "string") E.throwType("'text' must be a string");
    if (kind === Kind.Replace) return two(this.shape, range, text);
    const index = at(range, kind === Kind.InsertAfter ? 1 : 0);
    return two(this.shape, E.newPair(index, index), text);
  }

  private ofNode(kind: Kind, ofRange: Cache, self: JS, args: Args): JS {
    const text = args.at(1);
    if (kind !== Kind.Remove && typeof text !== "string") E.throwType("'text' must be a string");
    if (!(self instanceof JSObject) || self.shape.find(this.brand) < 0) E.throwType("Cannot access invalid private field");
    const range = get(args.at(0), this.host.range), f = E.callee(get(self, ofRange));
    return kind === Kind.Remove ? E.call1(f, self, range) : E.call2(f, self, range, text);
  }

  private newProto(): JSObject {
    const proto = E.newObject();
    newClass("RuleFixer", 1, proto, 0, (self, args, newTarget) => {
      if (newTarget === undefined) needsNew("RuleFixer");
      E.getV(args.at(0), "sourceCode");
      return this.newFixer(E.shapeFor(newTarget, () => E.rootShape(proto)));
    });
    const add = (kind: Kind, name: Atom, ofRange: Atom): void => {
      const cache = new Cache(ofRange), arity = kind === Kind.Remove ? 1 : 2;
      method(proto, name, arity, (self, args) => this.ofNode(kind, cache, self, args));
      method(proto, ofRange, arity, (self, args) => this.ofRange(kind, args.at(0), args.at(1)));
    };
    add(Kind.InsertAfter, "insertTextAfter", "insertTextAfterRange");
    add(Kind.InsertBefore, "insertTextBefore", "insertTextBeforeRange");
    add(Kind.Replace, "replaceText", "replaceTextRange");
    add(Kind.Remove, "remove", "removeRange");
    return proto;
  }
}
