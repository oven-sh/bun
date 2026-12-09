"use dough";
import { ascii, startsWith } from "./bytes.ts";
import { METHODS } from "./request-head.ts";

export const enum Priority {
  High,
  Medium,
  Low,
}

const MOST_SEGMENTS = 100;

const enum Kind {
  Fixed,
  Parameter,
  Rest,
}

class Entry<T extends object> implements Value {
  constructor(
    readonly priority: Priority,
    readonly route: T,
  ) {}
}

class Node<T extends object> {
  readonly children: Node<T>[] = [];
  readonly entries: Entry<T>[] = [];

  constructor(
    readonly kind: Kind,
    readonly name: Uint8Array,
    readonly isUrgent: boolean,
  ) {}

  child(segment: string, isUrgent: boolean): Node<T> {
    const kind = segment.startsWith(":") ? Kind.Parameter : segment.startsWith("*") ? Kind.Rest : Kind.Fixed;
    const name = ascii(kind === Kind.Parameter ? ":" : segment);
    const known = this.children.find(c => c.isUrgent === isUrgent && c.name.length === name.length && startsWith(c.name, 0, name));
    if (known !== undefined) return known;
    const made = new Node<T>(kind, name, isUrgent);
    const next = this.children.findIndex(c => (c.isUrgent === isUrgent ? c.kind > kind : isUrgent));
    this.children.splice(next < 0 ? this.children.length : next, 0, made);
    return made;
  }

  private pick(search: Search): T | null {
    for (const e of this.entries) if (search.skips-- === 0) return e.route;
    return null;
  }

  /** `at` is where the slash is that begins the next segment. */
  walk(path: Uint8Array, at: usize, depth: int, search: Search): T | null {
    if (at >= path.length || depth >= MOST_SEGMENTS) return this.pick(search);
    let end = at + 1;
    while (end < path.length && path[end] !== 47) end++;
    for (const c of this.children) {
      let found: T | null = null;
      if (c.kind === Kind.Rest) {
        found = c.pick(search);
      } else if (c.kind === Kind.Parameter && end > at + 1) {
        search.parameters.push(at + 1, end);
        found = c.walk(path, end, depth + 1, search);
        if (found === null) search.parameters.length -= 2;
      } else if (c.name.length === end - at - 1 && startsWith(path, at + 1, c.name)) {
        found = c.walk(path, end, depth + 1, search);
      }
      if (found !== null) return found;
    }
    return null;
  }
}

export class Search implements Value {
  /** The bounds of the segments that stand for parameters. */
  readonly parameters: usize[] = [];

  /** `skips`: how many of the best have declined. */
  constructor(public skips: int) {}
}

/** It is made once. Other routes are another router. */
export class Router<T extends object> {
  /** By the method */
  private readonly roots: Node<T>[] = METHODS.map(() => new Node<T>(Kind.Fixed, new Uint8Array(0), false));

  add(methods: int[], pattern: string, priority: Priority, route: T): void {
    const segments = pattern.split("/").slice(1, MOST_SEGMENTS + 1);
    for (const method of methods) {
      let node = this.roots[method];
      for (const segment of segments) node = node.child(segment, priority === Priority.High);
      const next = node.entries.findIndex(e => e.priority >= priority);
      const replaces = next >= 0 && node.entries[next].priority === priority;
      node.entries.splice(next < 0 ? node.entries.length : next, replaces ? 1 : 0, new Entry(priority, route));
    }
  }

  find(method: int, path: Uint8Array, search: Search): T | null {
    return method < 0 ? null : this.roots[method].walk(path, 0, 0, search);
  }
}
