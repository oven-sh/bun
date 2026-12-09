"use on demand";
import type { Any, JSObject } from "../../../../../../bun/rust/script.ts";
import { type Bytes, isSame, kept } from "../../../../../rust/bytes.ts";
import { u16OfFloat } from "../../../../../rust/formatting.ts";
import { callInternal, isTrue, isVerySame, itemsOf, numberOf, stringified } from "../../../../../rust/script.ts";
import { Searcher } from "../../../../../rust/texts.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { utf8BytesSlice } from "../../../../bun-core/string/index.ts";
import { cloneUtf8, ofText } from "../../../core/string.ts";
import { LocalKey2 } from "../../../std/thread/local.ts";
import { ownedRegularExpressionLeak, regularExpressionMatches, regularExpressionWithFlags } from "../../../yarr.ts";
import type { Path } from "../../../../paths/index.ts";
import { GuardedBy } from "../../../../threading/guarded.ts";

let PATTERNS_HERE: PerThread<Pinned<LocalKey2<Pinned<Vec<[Any, u16, Searcher]>>>> | null> = null;
function PATTERNS(): Pinned<LocalKey2<Pinned<Vec<[Any, u16, Searcher]>>>> {
  return (PATTERNS_HERE ??= pinned(new LocalKey2<Pinned<Vec<[Any, u16, Searcher]>>>(atFirst())));
}

function atFirst(): Vec<[Any, u16, Searcher]> {
  return new Vec<[Any, u16, Searcher]>();
}

class Filter implements Value {
  constructor(
    readonly isOnLoad: boolean,
    readonly namespace: Bytes,
    readonly pattern: Searcher,
  ) {}
}

export class Frozen implements Value {
  constructor(
    readonly of: JSObject,
    public builds: u32,
    readonly hasNative: boolean,
    readonly filters: Inline<Pinned<Vec<Filter>>>,
  ) {}

  hasMatch(this: Pinned<Frozen>, path: Pinned<Path>, isOnLoad: boolean): boolean {
    const namespace = path.isFile() ? letters("file") : path.namespace;
    const isAsked = (it: Filter): boolean => it.isOnLoad === isOnLoad && isSame(it.namespace, namespace);
    if (!this.filters.all().some(x => isAsked(x))) return false;
    const text = cloneUtf8(path.text);
    return this.filters.all().some(x => isAsked(x) && regularExpressionMatches(x.pattern, text));
  }
}

export const FROZEN: Pinned<GuardedBy<Pinned<Vec<Pinned<Frozen>>>, never>> = GuardedBy.new<Pinned<Vec<Pinned<Frozen>>>, never>(
  pinned(new Vec<Pinned<Frozen>>()),
);

function patternOf(source: Any, flags: u16): Searcher | null {
  const localkey = PATTERNS();
  const f = (all: Pinned<Vec<[Any, u16, Searcher]>>): Searcher | null => {
    const known = all.all().find(item => item[1] === flags && isVerySame(item[0], source)) ?? null;
    if (known !== null) return known[2];
    const ownedRegularExpression = regularExpressionWithFlags(stringified(source), flags);
    if (ownedRegularExpression === null) return null;
    const made = ownedRegularExpressionLeak(ownedRegularExpression);
    if (all.length === 64) all.length = 0;
    all.push([source, flags, made]);
    return made;
  };
  return f(localkey.value);
}

export function forget(it: Any): void {
  using all = FROZEN.lock();
  const frozens = all.unsynchronizedValue.all();
  const vec = pinned(new Vec<Pinned<Frozen>>());
  for (const frozen of frozens) {
    if (!!isVerySame(frozen.of, it)) continue;
    vec.push(frozen);
  }
  all.unsynchronizedValue.become(vec);
}

/** A build is over. */
export function release(it: JSObject): void {
  const made = FROZEN.lock();
  let frozen: Pinned<Frozen> | null;
  try {
    frozen = made.unsynchronizedValue.all().find(item => item.of === it) ?? null;
  } finally {
    made.drop();
  }
  if (frozen !== null) {
    const old = frozen.builds;
    frozen.builds = (frozen.builds - 1) >>> 0;
    if (old === 1) forget(it);
  }
}

export function freezeFilters(it: JSObject): void {
  const made = FROZEN.lock();
  let frozen: Pinned<Frozen> | null;
  try {
    frozen = made.unsynchronizedValue.all().find(item => item.of === it) ?? null;
  } finally {
    made.drop();
  }
  if (frozen !== null) {
    frozen.builds = (frozen.builds + 1) >>> 0;
    return;
  }
  const items = itemsOf(callInternal("JSBundlerPlugin__freezeFilters", [it]));
  if (items.length === 0) return;
  const hasNative = items[0];
  const filters = subarray(items, 1);
  const filter = (it: Lasting<Any[]>): Filter | null => {
    const namespace = kept(utf8BytesSlice(ofText(stringified(it[1])).toUtf8()));
    const isOnLoad = isTrue(it[0]);
    const pattern = patternOf(it[2], u16OfFloat(numberOf(it[3])));
    if (pattern === null) return null;
    return new Filter(isOnLoad, namespace, pattern);
  };
  const count = Math.trunc(filters.length / 4);
  const filters2 = pinned(new Vec<Filter>());
  for (let i = 0; i < count; i++) {
    const filter2 = filter(subarray(filters, i * 4, i * 4 + 4));
    if (filter2 === null) continue;
    filters2.push(filter2);
  }
  using made2 = FROZEN.lock();
  made2.unsynchronizedValue.push(new Frozen(/* of */ it, /* builds */ 1, isTrue(hasNative), filters2.moved()));
}
