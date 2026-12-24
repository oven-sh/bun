// The shapes that a profile has seen get their addresses before the program runs, so that code can compare with a constant.
//
// A shape's name is a hash of how it came about. What code expects of one is a "claim". The linker checks the claims about a literal's
// shape. Any other has an empty place among the shapes, which `place_for` of dynamic.h gives to the first shape that lives up to them.

import { ACCESSOR, EXOTIC, LAZY, LIST_OF_SHAPE, type ShapedImage } from "../open/image";
import { RUNTIME } from "../runtime";
import { children, HIDDEN, privateMembers, type Fn, type Node } from "../scope";
import { fieldsOf } from "./literals";
import { hidesThis } from "./packing";

const { CLAIMS_WRITES, CLAIMS_INSIDE, CLAIMS_ANSWER, CLAIMS_ABOVE } = RUNTIME;

/**
 * A position is ABSENT for a key that the shape lacks, and "callee" the id of what it inherits instead.
 * With CLAIMS_ANSWER, it is the link of a word that is -1 until the shape has been made.
 */
export const claimOf = (shape: number, position: number, kind: number, key: string, callee = 0) =>
  `S${shape} ${position} ${kind} ${callee} ${key}`;

/** What a constructor declares: a hash of its name, HIDES_THIS, and in the low byte the number of keys that it gives an instance. */
export function structOf(fn: Fn) {
  const { node, classNode, name } = fn;
  const nameOf = (key?: Node) => (key?.type === "PrivateIdentifier" ? "#" : "") + (key?.name ?? key?.value);
  const keys = new Set(fieldsOf(classNode).map(m => nameOf(m.key)));
  if (classNode && privateMembers(classNode, false).length) keys.add("#");
  const visit = (n: Node) => {
    if (n.type === "AssignmentExpression" && n.left.object?.type === "ThisExpression")
      keys.add(nameOf(n.left.property));
    if (/^(Assignment|Sequence|Logical)Expression$|^(Block|Expression|If)Statement$/.test(n.type))
      children(n).forEach(visit);
  };
  if (node.body) visit(node.body);
  const [first] = keys;
  const flags = RUNTIME.INHERITS_ROOM | (keys.size > 1 && hidesThis(fn) ? RUNTIME.HIDES_THIS : 0);
  return (Bun.hash.crc32(`${name} ${first}`) << 10) | flags | Math.min(keys.size + (classNode?.moreFields ?? 0), 240);
}

/** The same where the room counts the keys of its base classes too. No other constructor is likely to have this name. */
export const wholeStruct = (id: number, room: number, flags: number) =>
  ((Bun.hash.crc32(`${id}`) || 1) << 10) | flags | room;

/** The address that each claim stands for, and the table of empty places. */
export function placeShapes(image: ShapedImage, claims: string[], addressOf: (link: string) => number) {
  const addresses = new Map<string, number>();
  const places: { name: number; at: number; words: number[] }[] = [];
  const blank = (name: number) => image.addShape([0, 0, 0, 0, 0, -1, 0, 0, name]);
  const never = blank(0);
  for (const [name, group] of Map.groupBy(claims, claim => parseInt(claim.slice(1)))) {
    const known = image.shapeNamed(name);
    const place = known ?? places[places.push({ name, at: blank(name), words: [] }) - 1];
    let address = place.at;
    for (const claim of group) {
      if (!claim.includes(" ")) continue;
      const [, position, kind, callee, text] = /^\w+ (\d+) (\d+) (\d+) (.*)/s.exec(claim)!;
      const [key, writes] = [image.dynamicKey(text), +kind & CLAIMS_WRITES];
      if (+kind & CLAIMS_ANSWER) addresses.set(claim, image.array([-1, 0]));
      const where = addresses.get(claim) ?? (+callee && addressOf(`f${callee}`));
      const n = known?.words.indexOf(key) ?? place.words.push(key, +position | (+kind << 16), where);
      const holds =
        !known ||
        ((n < 0 ? RUNTIME.ABSENT : n / 2) === +position &&
          (+kind === writes || (known.isOfLiteral && +kind === (writes | CLAIMS_INSIDE))) &&
          !(known.flags & (writes ? -1 : EXOTIC)) &&
          (n < 0 || !(known.words[n + 1] & (writes ? -1 : ACCESSOR | LAZY))));
      if (!holds || (+kind & CLAIMS_ABOVE && text.startsWith(HIDDEN))) address = never;
    }
    for (const claim of group) addresses.getOrInsert(claim, address);
  }
  const mask = -1 >>> Math.clz32(2 * places.length + 1);
  const table = Array<number>(mask + 1).fill(0);
  const filter = new Uint32Array((mask >> 4) + 1);
  for (let { name, at, words } of places) {
    filter[~name & (mask >> 4)] |= (1 << (name >>> 27)) | (1 << (name >>> 22));
    image.shapeAt(at)[LIST_OF_SHAPE] = image.array([...words, 0]);
    while (table[name & mask]) name++;
    table[name & mask] = at;
  }
  image.numbers(filter);
  return { addresses, table: image.array([mask, ...table]) };
}
