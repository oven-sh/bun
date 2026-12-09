"use dough";
// From jsc/bindings/LintTokens.cpp: ESLint's `TokenStore`
// Ported from lib/languages/js/source-code/token-store in ESLint, which is under the MIT License. See LICENSE.md of Bun.
import * as E from "../../index.ts";
import { Args, Cache, JSArray, JSObject, method, PlainObject } from "../../index.ts";
import type { JS } from "../../index.ts";
import { newError } from "../system.ts";
import { get, needsNew, newClass, push } from "./host.ts";
import { Cursor, elementOf, Kind, notAnObject, numberIn, rangeOf, search, Tables } from "./token-lists.ts";

export const enum Where {
  Inside,
  Before,
  After,
  Between,
}

/** ESLint reads the options before it computes with these. */
class Span implements Value {
  constructor(
    readonly start: JS,
    readonly end: JS,
  ) {}
}

class Options implements Value {
  constructor(
    readonly includesComments: boolean,
    /** How many to skip, or to return at most. -1: all. */
    readonly number: i32,
    readonly filter: JS,
  ) {}

  passes(token: JSObject): boolean {
    return this.filter === undefined || E.toBoolean(E.call1(this.filter, undefined, token));
  }
}

function reversed(list: JSArray, yes: boolean): JSArray {
  if (yes) list.elems.reverse();
  return list;
}

export class Tokens extends Tables {
  private readonly includeComments = new Cache("includeComments");
  private readonly skip = new Cache("skip");
  private readonly count = new Cache("count");
  private readonly filter = new Cache("filter");

  private spanOf(first: JS, second: JS, where: Where, parameter: string = "node"): Span {
    const name = where === Where.Between ? "left" : parameter, range = rangeOf(this.host, first, name);
    if (where === Where.Before) return new Span(-1, elementOf(range, 0, name));
    const start = elementOf(range, where === Where.Inside ? 0 : 1, name);
    if (where === Where.After) return new Span(start, -1);
    return new Span(start, where === Where.Inside ? elementOf(range, 1, name) : elementOf(rangeOf(this.host, second, "right"), 0, "right"));
  }

  private optionsOf(value: JS, key: Cache): Options {
    const otherwise = key === this.skip ? 0 : -1;
    if (value === undefined) return new Options(false, otherwise, undefined);
    if (E.isCallable(value)) return new Options(false, otherwise, value);
    const isObject = typeof value !== "number" && E.toBoolean(value);
    const includesComments = isObject && E.toBoolean(get(value, this.includeComments)), given = isObject ? get(value, key) : value;
    const number = isObject || typeof value === "number" ? E.toInt32(given) : 0, filter = isObject ? get(value, this.filter) : undefined;
    if (number < 0) throw newError("options." + (key === this.skip ? "skip" : "count") + " should be zero or a positive integer.");
    if (E.toBoolean(filter) && !E.isCallable(filter)) throw newError("options.filter should be a function.");
    return new Options(includesComments, key === this.skip || typeof given === "number" ? number : -1, E.toBoolean(filter) ? filter : undefined);
  }

  private cursor(isForward: boolean, span: Span, includesComments: boolean): Cursor {
    const start = E.toNumber(span.start), end = E.toNumber(span.end);
    this.loadTokens();
    return new Cursor(this, isForward, start, end, includesComments);
  }

  private one(isForward: boolean, span: Span, options: Options): JS {
    const cursor = this.cursor(isForward, span, options.includesComments);
    for (let skip = options.number; cursor.next(); ) {
      if (options.filter !== undefined && !options.passes(cursor.found())) continue;
      if (skip-- === 0) return cursor.found();
    }
    return null;
  }

  private some(isForward: boolean, span: Span, options: Options, onlyComments: boolean = false): JSArray {
    const found = E.newArray([]);
    if (options.number === 0) return found;
    const cursor = this.cursor(isForward, span, options.includesComments);
    while (found.elems.length !== options.number && cursor.next()) {
      if (onlyComments && !cursor.isComment) continue;
      const token = cursor.found();
      if (options.passes(token)) push(found, token);
    }
    return reversed(found, !isForward);
  }

  private padded(span: Span, before: JS, after: JS): JSArray {
    if (typeof before !== "number" && before !== undefined) return this.some(true, span, this.optionsOf(before, this.count));
    const start = E.toNumber(span.start), end = E.toNumber(span.end), more = E.toInt32(after);
    this.loadTokens();
    const count = this.tokens.count, to = Math.min(count - 1, this.lastIndex(end) + more) + 1;
    return this.arrayOf(this.tokens, this.firstIndex(start) - E.toInt32(before), to < 0 ? to + count : to);
  }

  private byRangeStart(offset: JS, options: JS): JS {
    const includesComments = E.toBoolean(options) && E.toBoolean(get(options, this.includeComments));
    this.loadTokens();
    if (typeof offset !== "number") return E.toNumber(offset), null;
    const cursor = new Cursor(this, true, offset, -1, includesComments);
    return cursor.next() && cursor.list.starts[cursor.index] === offset ? cursor.found() : null;
  }

  private commentsExistBetween(left: JS, right: JS): boolean {
    const start = numberIn(rangeOf(this.host, left, "left"), 1, "left");
    this.loadComments();
    const index = search(this.comments, start);
    if (index >= this.comments.count) return false;
    const end = numberIn(rangeOf(this.host, right, "right"), 0, "right"), comments = this.comments;
    return index < comments.count && comments.ends[index] <= end;
  }

  tokenOrCommentNextTo(node: JS, isAfter: boolean, skipped: JS = 0): JS {
    const span = this.spanOf(node, undefined, isAfter ? Where.After : Where.Before), skip = E.toInt32(skipped);
    if (skip < 0) throw newError("options.skip should be zero or a positive integer.");
    return this.one(isAfter, span, new Options(true, skip, undefined));
  }

  commentsNextTo(node: JS, isAfter: boolean): JSArray {
    const cursor = this.cursor(isAfter, this.spanOf(node, undefined, isAfter ? Where.After : Where.Before, "nodeOrToken"), true), found = E.newArray([]);
    while (cursor.next() && cursor.isComment) found.elems.push(cursor.found());
    return reversed(found, !isAfter);
  }

  commentsInside(node: JS): JSArray {
    return this.some(true, this.spanOf(node, undefined, Where.Inside), new Options(true, -1, undefined), true);
  }

  everything(): JS {
    return (this.tokensAndComments ??= this.some(true, new Span(-1, -1), new Options(true, -1, undefined)));
  }

  private hasBlank(index: int): boolean {
    const value = this.decoded.get(index) ?? this.host.slice(this.tokens.starts[index], this.tokens.ends[index]);
    for (let i = 0; i < value.length; i++) if (value[i].trim() === "") return true;
    return false;
  }

  /** `looksIntoText`: a blank in the text between two JSX elements counts too, as until ESLint 9. */
  isSpaceBetween(first: JS, second: JS, looksIntoText: boolean): boolean {
    const a = rangeOf(this.host, first, "first"), aStart = numberIn(a, 0, "first");
    const b = rangeOf(this.host, second, "second"), bStart = numberIn(b, 0, "second");
    let aEnd = -1 as number, bEnd = -1 as number;
    if (aStart <= bStart && (aEnd = numberIn(a, 1, "first")) >= bStart) return false;
    if (bStart <= aStart && (bEnd = numberIn(b, 1, "second")) >= aStart) return false;
    if (!(aStart <= bStart)) aEnd = numberIn(a, 1, "first");
    if (!(bStart <= aStart)) bEnd = numberIn(b, 1, "second");
    this.loadTokens();
    const isInOrder = aEnd <= bStart, last = isInOrder ? second : first;
    const final = new Cursor(this, true, isInOrder ? bStart : aStart, isInOrder ? bEnd : aEnd, false), hasFinal = final.next();
    const isFinal = (c: Cursor): boolean => (hasFinal ? !c.isComment && c.index === final.index : c.list.objects[c.index] === last);
    let end = isInOrder ? aEnd : bEnd;
    const current = new Cursor(this, false, isInOrder ? aStart : bStart, end, false);
    if (current.next()) {
      if (isFinal(current)) return false;
      end = current.list.ends[current.index];
    } else if (first === second && !hasFinal) {
      return false;
    }
    for (;;) {
      const next = new Cursor(this, true, end, -1, true);
      if (!next.next()) notAnObject(null, "nextToken.range");
      if (end !== next.list.starts[next.index]) return true;
      if (isFinal(next)) return false;
      if (looksIntoText && !next.isComment && next.list.kinds[next.index] === Kind.JSXText && this.hasBlank(next.index)) return true;
      end = next.list.ends[next.index];
    }
  }

  newStore(): JSObject {
    const proto = E.newObject();
    const store = newClass("TokenStore", 2, proto, 0, (self, args, newTarget) =>
      newTarget === undefined ? needsNew("TokenStore") : new PlainObject(E.shapeFor(newTarget, () => E.rootShape(proto)), 0),
    );
    const add = (name: Atom, where: Where, isForward: boolean, isOne: boolean): void => {
      const options = where === Where.Between ? 2 : 1;
      method(proto, name, options + 1, (self, args) => {
        const span = this.spanOf(args.at(0), args.at(1), where);
        return isOne
          ? this.one(isForward, span, this.optionsOf(args.at(options), this.skip))
          : this.some(isForward, span, this.optionsOf(args.at(options), this.count));
      });
    };
    method(proto, "getTokenByRangeStart", 2, (self, args) => this.byRangeStart(args.at(0), args.at(1)));
    add("getFirstToken", Where.Inside, true, true);
    add("getLastToken", Where.Inside, false, true);
    add("getTokenBefore", Where.Before, false, true);
    add("getTokenAfter", Where.After, true, true);
    add("getFirstTokenBetween", Where.Between, true, true);
    add("getLastTokenBetween", Where.Between, false, true);
    add("getFirstTokens", Where.Inside, true, false);
    add("getLastTokens", Where.Inside, false, false);
    add("getTokensBefore", Where.Before, false, false);
    add("getTokensAfter", Where.After, true, false);
    add("getFirstTokensBetween", Where.Between, true, false);
    add("getLastTokensBetween", Where.Between, false, false);
    method(proto, "getTokens", 3, (self, args) => this.padded(this.spanOf(args.at(0), undefined, Where.Inside), args.at(1), args.at(2)));
    method(proto, "getTokensBetween", 3, (self, args) => this.padded(this.spanOf(args.at(0), args.at(1), Where.Between), args.at(2), args.at(2)));
    method(proto, "commentsExistBetween", 2, (self, args) => this.commentsExistBetween(args.at(0), args.at(1)));
    method(proto, "getCommentsBefore", 1, (self, args) => this.commentsNextTo(args.at(0), false));
    method(proto, "getCommentsAfter", 1, (self, args) => this.commentsNextTo(args.at(0), true));
    method(proto, "getCommentsInside", 1, (self, args) => this.commentsInside(args.at(0)));
    return store;
  }
}
