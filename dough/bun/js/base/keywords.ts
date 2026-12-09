// The keywords, by their first eight bytes
import { fixed, load64, u64, wrapU64 } from "dough";
import { bytesOf, isText } from "../../rust/bytes.ts";
import { NoT, T, keyword } from "../ast-lexer-tables.ts";
import { KEYWORDS } from "./names.ts";

export class Keyword implements Value {
  constructor(
    readonly word: u64,
    readonly token: T,
  ) {}
}

/** No two of them have the same. */
const placeOf = (word: u64): u8 => Number(wrapU64(word * 0xf3327d1ac99ec347n) >> 57n) & 127;

function wordOf(name: Uint8Array): u64 {
  "use noinline";
  let word: u64 = 0n;
  for (let at = name.length - 1; at >= 0; at--) word = wrapU64(word << 8n) | u64(name[at]);
  return word;
}

export function makeKeywords(): Fixed<Keyword> {
  const table = fixed<Keyword>(128, new Keyword(0n, T.TIdentifier));
  for (const name of KEYWORDS.split(" ")) {
    const token = keyword(bytesOf(name));
    const word = wordOf(bytesOf(name));
    if (name.length <= 8 && token !== NoT.None) table[placeOf(word)] = new Keyword(word, token);
  }
  return table;
}

/** `name` is in `contents` from `from` on. */
export function tokenOfName(table: Fixed<Keyword>, contents: Uint8Array, from: usize, name: Uint8Array): T {
  "use inline";
  const length = name.length;
  if (length > 8 || length === 0) return isText(name, "instanceof") ? T.TInstanceof : T.TIdentifier;
  const word = from + 8 <= contents.length ? load64(contents, from) & (0xffffffffffffffffn >> u64(64 - 8 * length)) : wordOf(name);
  const known = table[placeOf(word)];
  return known.word === word ? known.token : T.TIdentifier;
}
