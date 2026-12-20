// A roster lists the shapes that live up to some claims, for code that does not know their names. See static_tier/rosters.h.
//
// Like a column, it has an entry for the low bits of a shape's address, and that is the address once the shape has been enrolled.

import type { ShapedImage } from "../open/image";
import { RUNTIME } from "../runtime";

const { ABSENT, CLAIMS_ANSWER, COLUMN } = RUNTIME;

/** As JSON. Its link "Q" has the entries, and "R" the claims. */
export type Roster = string;
export type Claim = [key: string, position: number, kind: number];
type Claims = [callee: number, ...Claim[]];

/** Of shapes that have these keys in these slots. The kind of one that is stored to is CLAIMS_WRITES. */
export const rosterOfKeys = (claims: Claim[]): Roster => JSON.stringify([0, ...claims] satisfies Claims);
/** Of shapes that inherit that method or getter. With CLAIMS_ANSWER it is a closure, and the first word of "R". */
export const rosterOfMember = (key: string, kind: number, callee: number): Roster =>
  JSON.stringify([callee, [key, ABSENT, kind]] satisfies Claims);
export const claimsOf = (roster: Roster): Claims => JSON.parse(roster);
/** The links that its claims have the addresses of. */
export function linksOf(roster: Roster) {
  const [callee, ...claims] = claimsOf(roster);
  const [, , kind] = claims[0];
  return { keys: claims.map(([key]) => key), code: callee ? (kind & CLAIMS_ANSWER ? "i" : "f") + callee : undefined };
}

/** The entries of all rosters overlap. Since they start at different places, no two have the same one for a shape. */
const STRIDE = 4;
export function rosterPlacers(image: ShapedImage, addressOf: (link: string) => number) {
  let end = 0;
  return {
    Q() {
      image.array(Array(image.reserve(0) === end ? STRIDE : COLUMN).fill(-1));
      return (end = image.reserve(0)) - 4 * COLUMN;
    },
    R(roster: Roster) {
      const [[, ...claims], { code }] = [claimsOf(roster), linksOf(roster)];
      const keys = claims.flatMap(([key, position, kind]) => [image.dynamicKey(key), position | (kind << 16)]);
      return image.array([0, 0, code ? addressOf(code) : 0, addressOf(`Q${roster}`), claims.length, ...keys]);
    },
  };
}
