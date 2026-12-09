"use dough";
"use on demand";
// What the name of a tag says
import { int, latin1, load64, u64, wrapU64 } from "dough";
import { lowered } from "../net/ascii.ts";

export const enum Trait {
  Void = 1,
  Raw = 2,
  LeavesForeign = 4,
  HtmlInSvg = 8,
  HtmlInMath = 16,
  /** What follows is not read as usual. */
  Switches = 32,
}

const traits = new Map<string, u8>();

function note(trait: Trait, names: string): void {
  for (const name of names.split(" ")) traits.set(name, (traits.get(name) ?? 0) | trait);
}
note(Trait.Void, "area base basefont bgsound br col embed hr img input keygen link meta param source track wbr");
note(Trait.Raw, "textarea title style iframe xmp noembed noframes noscript");
note(Trait.LeavesForeign, "b big blockquote body br center code dd div dl dt em embed h1 h2 h3 h4 h5 h6 head hr i img li listing menu meta");
note(Trait.LeavesForeign, "nobr ol p pre ruby s small span strong strike sub sup table tt u ul var");
note(Trait.HtmlInSvg, "desc title foreignobject");
note(Trait.HtmlInMath, "mi mo mn ms mtext");
note(Trait.Switches, "textarea title style iframe xmp noembed noframes noscript script plaintext svg math");

export function small(c: u8): u8 {
  return c >= 65 && c <= 90 ? c | 32 : c;
}

export class Tag {
  private readonly traits: u8;
  /** How it has last been spelled, if that is short */
  spelling: u64 = 0n;

  /** In lower case */
  constructor(readonly name: string) {
    this.traits = traits.get(name) ?? 0;
  }

  is(trait: Trait): boolean {
    return (this.traits & trait) !== 0;
  }

  isSpelled(bytes: Uint8Array, from: usize, to: usize): boolean {
    if (to - from !== this.name.length) return false;
    for (let i = from; i < to && i < bytes.length; i++) if (small(bytes[i]) !== this.name.charCodeAt(i - from)) return false;
    return true;
  }
}

const recent: (Tag | null)[] = new Array<Tag | null>(256).fill(null);

const short: (Tag | null)[] = new Array<Tag | null>(256).fill(null);

export function tagAt(bytes: Uint8Array, from: usize, to: usize): Tag {
  if (to - from > 7 || to < from || from + 8 > bytes.length) return tagSpelled(bytes, from, to);
  const unused = u64(64 - 8 * (to - from)) & 63n, spelling = wrapU64(load64(bytes, from) << unused) | u64(to - from);
  const place = int(wrapU64(spelling * 0x9e3779b97f4a7c15n) >> 56n), known = short[place];
  if (known !== null && known.spelling === spelling) return known;
  const found = (short[place] = tagSpelled(bytes, from, to));
  found.spelling = spelling;
  return found;
}

function tagSpelled(bytes: Uint8Array, from: usize, to: usize): Tag {
  let hash: u32 = 0;
  for (let i = from; i < to && i < bytes.length; i++) hash = (Math.imul(hash, 31) + small(bytes[i])) >>> 0;
  const known = recent[hash & 255];
  if (known !== null && known.isSpelled(bytes, from, to)) return known;
  const made = new Tag(lowered(latin1(bytes.subarray(from, to))));
  if (to - from <= 32) recent[hash & 255] = made;
  return made;
}
