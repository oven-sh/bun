// The kinds of values that a profile has found in an operand. "part_noting_value" of parts.h counts them.

const [nullish, boolean, number, atom, text, record, list, other] = [1, 2, 4, 8, 16, 32, 64, 128];
/** An atom is a string of the image. */
export const SEEN = {
  ...{ nullish, boolean, number, atom, text, record, list, other },
  small: nullish | boolean,
  string: atom | text,
  object: record | list | other,
  reference: atom | text | record | list | other,
};

/** Each kind has four bits for the logarithm of its count. Leaves out those that are rare. */
export function commonKinds(counts: number, range = 5) {
  const logarithms = Array.from({ length: 8 }, (_, n) => (counts >>> (4 * n)) & 15);
  const least = Math.max(1, Math.max(...logarithms) - range);
  return logarithms.reduce((all, logarithm, n) => all | (+(logarithm >= least) << n), 0);
}
