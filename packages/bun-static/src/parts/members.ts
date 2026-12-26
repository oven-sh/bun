// What the whole program does with each key. It stands in for a profile, so nothing here has to be true.

import type { Flow } from "./flow";
import { Link } from "./lower";

/** The link of a function or of the description of a closure. It is "" for none so far, and SEVERAL for anything else. */
type Given = string;
export const SEVERAL = "?";
/** How many places read it without a call, and what it is given. */
export type Member = [reads: number, value: Given];
export type Members = Map<string, Member>;

const either = (a: Given, b: Given) => (a && b && a !== b ? SEVERAL : a || b);
export function addMember(members: Members, key: unknown, reads: number, value = "") {
  if (typeof key !== "string") return;
  const known = members.get(key) ?? members.getOrInsert(key, [0, ""]);
  known[0] += reads;
  known[1] = either(known[1], value);
}
/** The key under which the methods of one class are noted too. */
export const keyInClass = (constructor: number, key: string) => `${constructor} ${key}`;
/** A profile cannot tell the members of a class, since it has the same facts for all classes that get to one place. */
export function noteMembers(members: Members, { blocks, constants }: Flow, isForAllKeys: boolean) {
  const note = (key: unknown, reads: number, value?: Given) => isForAllKeys && addMember(members, key, reads, value);
  const closures = new Map<number, Given>();
  const given = (r: number, x = constants[r]?.x) =>
    x instanceof Link && x.name[0] === "f" ? x.name : (closures.get(r) ?? SEVERAL);
  /** The constructors of the registers that have prototypes. */
  const owners = new Map<number, Given>();
  for (const b of blocks)
    for (const { op, dst, args, x, node } of b.instrs) {
      if (op === "call" && constants[args[0]]?.x?.name === "plinkClass") owners.set(args[3], given(args[2]));
      if (op === "get" && constants[args[1]]?.x === "prototype") owners.set(dst, given(args[0]));
      if (op === "closure") closures.set(dst, `i${x}`);
      else if (op === "get" && node?.type !== "CallExpression") note(constants[args[1]]?.x, 1);
      else if (op === "set" || op === "member") {
        const [key, kind] = [constants[args[1]]?.x, op === "member" && constants[args[3]]?.x];
        note(key, 0, kind ? "" : given(args[2]));
        const owner = Number(owners.get(args[0])?.slice(1));
        if (owner && (!kind || kind === 1) && typeof key === "string")
          addMember(members, keyInClass(owner, kind ? `get ${key}` : key), 0, given(args[2]));
      } else if (op === "object" || op === "fields")
        x.keys.forEach((key: unknown, n: number) => note(key, 0, given(args[n + +(op === "fields")])));
    }
}
/** By the last name in the expression. */
export const mayBeBuiltin = (name = "") => /^([A-Z][a-z]|URL|prototype$)/.test(name);
