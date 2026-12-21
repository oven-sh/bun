// A roster lists the shapes that live up to some claims, for code that does not know their names. See static_tier/rosters.h.
//
// Like a column, it has an entry for the low bits of a shape's address, and that is the address once the shape has been enrolled.

import type { ShapedImage } from "../open/image";
import { RUNTIME } from "../runtime";

const { ABSENT, CLAIMS_ANSWER, COLUMN } = RUNTIME;

/** As JSON. Its link "Q" has the entries, and "R" the claims. */
export type Roster = string;
export type Claim = [key: string, position: number, kind: number, user?: string];
type Claims = [callee: number, ...Claim[]];

/** Of shapes that have these keys in these slots. The kind of one that is stored to is CLAIMS_WRITES. */
export const rosterOfKeys = (claims: Claim[]): Roster => JSON.stringify([0, ...claims] satisfies Claims);
/** Of shapes that inherit that method or getter. With CLAIMS_ANSWER it is a closure, and the first word of "R". */
export const rosterOfMember = (key: string, kind: number, callee: number): Roster =>
  JSON.stringify([callee, [key, ABSENT, kind]] satisfies Claims);
/** The same, if the runtime has to find the slots. No other "user" has it, whose objects may differ. */
export const learningRoster = (keys: Map<string, number>, user: string) =>
  rosterOfKeys(Array.from(keys, ([key, kind]) => [key, 0, kind | CLAIMS_ANSWER, user]));
/** Where "R" then has the position of a key. */
export const offsetOfPosition = (roster: Roster, key: string) => 24 + 8 * linksOf(roster).keys.indexOf(key);
export const claimsOf = (roster: Roster): Claims => JSON.parse(roster);
/** The links that its claims have the addresses of. */
export function linksOf(roster: Roster) {
  const [callee, ...claims] = claimsOf(roster);
  const [, , kind] = claims[0];
  return { keys: claims.map(([key]) => key), code: callee ? (kind & CLAIMS_ANSWER ? "i" : "f") + callee : undefined };
}

/** The entries of all rosters overlap. Since they start at different places, no two have the same one for a shape. */
const STRIDE = 4;
/**
 * Shapes take 9 words and are made in blocks of 56. With this stride, no two shapes of a block evict each other.
 * Only so many rosters get it, or it would take a large program more than a megabyte.
 */
const [WIDE_STRIDE, MAX_WIDE] = [59, 512];
export function rosterPlacers(image: ShapedImage, addressOf: (link: string) => number) {
  function overlapping(stride: number, wide = 0) {
    let end = 0;
    return () => {
      image.array(Array(image.reserve(0) !== end ? COLUMN : wide-- > 0 ? WIDE_STRIDE : stride).fill(-1));
      return (end = image.reserve(0)) - 4 * COLUMN;
    };
  }
  return {
    // The menu of a key has pairs of a shape and the method that it inherits.
    M: overlapping(2 * STRIDE + 2),
    Q: overlapping(STRIDE, MAX_WIDE),
    R(roster: Roster) {
      const [[, ...claims], { code }] = [claimsOf(roster), linksOf(roster)];
      const keys = claims.flatMap(([key, position, kind]) => [image.dynamicKey(key), position | (kind << 16)]);
      return image.array([0, 0, code ? addressOf(code) : 0, addressOf(`Q${roster}`), claims.length, ...keys]);
    },
  };
}
