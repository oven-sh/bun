// An object that is a constant in code never dies, and a node of a linked queue keeps all later ones. See mortal.h.
// So what may lead to such a node does not become a constant just because it is the only object that some place ever has.

import { types } from "node:util";
import { PRIVATE } from "./scope";
import type { Snapshot } from "./snapshot";

/** As in "head = head.rest". */
const LINKS = /\b(\w+) ?= ?(?:[\w.]{1,40}\.#?)?\1\.#?(\w+)|\.#?(_?next) ?=[^=]/g;
const MOST_VISITS = 256;
export const SEES_DEATHS = /(?<![\w$])(WeakRef|FinalizationRegistry|FFI)(?![\w$])|\bbun:ffi\b|require\("[^"]*\.node"\)/;

export class Queues {
  #links: Set<string>;
  #constants?: Set<unknown>;
  #answers = new Map<unknown, boolean>();
  constructor(private snapshot: Snapshot) {
    // "keepUnread" in image.ts does not find all that may keep such an object.
    const names = snapshot.parts || snapshot.text.has(SEES_DEATHS) ? [] : snapshot.text.own.all(LINKS);
    this.#links = new Set(names.filter(name => snapshot.text.own.has(new RegExp(`\\.#?${name} ?=[^=]`))));
  }

  /** Any engine keeps the others. */
  #mayDie(o: unknown) {
    const { snapshot } = this;
    if (typeof o !== "object" || !o || types.isProxy(o) || snapshot.paths.has(o) || snapshot.isOfHost(o)) return false;
    this.#constants ??= new Set(
      snapshot.main.scope.vars
        .values()
        .filter(v => v.captured && !v.reassigned)
        .map(v => snapshot.global(v, snapshot.env).value),
    );
    return !this.#constants.has(o);
  }
  #search(start: unknown) {
    const found = new Set([start]);
    for (const o of found) {
      const isLong = Array.isArray(o) && o.length > MOST_VISITS;
      const sample = isLong ? [0, o.length - 1].map(n => Object.getOwnPropertyDescriptor(o, n)?.value) : o;
      for (const [key, value] of this.snapshot.entriesIn(sample).take(MOST_VISITS)) {
        const isLink =
          typeof key === "string" && this.#links.has(key.startsWith(PRIVATE) ? key.replace(/^.*?\d_| \d+$/g, "") : key);
        if (isLink && typeof (value ?? null) === "object") return true;
        if (found.size < MOST_VISITS && this.#mayDie(value)) found.add(value);
      }
    }
    return false;
  }
  mayStartAt(o: unknown) {
    return this.#links.size > 0 && this.#mayDie(o) && this.#answers.getOrInsertComputed(o, () => this.#search(o));
  }
}
