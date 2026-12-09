"use dough";
import { ch } from "dough";

export interface Handler {
  open(name: string, depth: int): void;
  attribute(name: string, value: string): void;
  text(from: int, to: int): void;
  close(name: string): void;
}

function isName(c: u16): boolean {
  return c > ch(" ") && c !== ch(">") && c !== ch("/") && c !== ch("=");
}

/** Tells `handler` what it finds. */
export function scan(source: string, handler: Handler): int {
  const open: string[] = [];
  let at = 0, count = 0;
  const name = (): string => {
    const from = at;
    while (at < source.length && isName(source.charCodeAt(at))) at++;
    return source.slice(from, at);
  };
  while (at < source.length) {
    const next = source.indexOf("<", at), end = next < 0 ? source.length : next;
    if (end > at) handler.text(at, end);
    if (end + 1 >= source.length) break;
    at = end + 1;
    if (source.charCodeAt(at) === ch("/")) {
      at++;
      const closed = name();
      if (open.pop() !== closed) throw new SyntaxError(`</${closed}> at ${at} closes nothing`);
      handler.close(closed);
    } else {
      const opened = name();
      handler.open(opened, open.push(opened));
      count++;
      while (at < source.length && source.charCodeAt(at) === ch(" ")) {
        at++;
        const key = name(), quote = source.indexOf('"', at + 2);
        if (quote < 0) throw new SyntaxError(`The value of ${key} does not end`);
        handler.attribute(key, source.slice(at + 2, quote));
        at = quote + 1;
      }
    }
    at++;
  }
  return count;
}

/** The places of the `count` best of `0 .. length - 1`. */
export function best(length: int, count: int, isBetter: (a: int, b: int) => boolean): int[] {
  "use script";
  const heap: int[] = [];
  for (let i = 0; i < length; i++) {
    if (heap.length === count && !isBetter(i, heap[count - 1])) continue;
    if (heap.length < count) heap.push(i);
    let at = heap.length - 1;
    for (; at > 0 && isBetter(i, heap[at - 1]); at--) heap[at] = heap[at - 1];
    heap[at] = i;
  }
  return heap;
}

export async function each<T>(sources: AsyncSource<T>, visit: (item: T) => Promise<void>): Promise<int> {
  let count = 0;
  for (let item = await sources.next(); item !== null; item = await sources.next(), count++) await visit(item);
  return count;
}

export interface AsyncSource<T> {
  next(): Promise<T | null>;
}
