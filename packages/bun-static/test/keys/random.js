// Each program here takes a seed. With a second argument, it prints every step instead of a digest.

let seed = Number(process.argv[2] ?? 1) * 7919 + 1;
let digest = 0;
const traces = process.argv.length > 3;

export const random = count => (seed = (seed * 48271) % 2147483647) % count;
export const pick = list => list[random(list.length)];

/** Now and then often enough for a memo, a shared shape or a watched dictionary. */
export function repeat(action) {
  let result;
  for (let left = pick([1, 1, 2, 3, 40, 300]); left--;) result = action();
  return result;
}

/** The same text as another string: a slice, a wide one, a rope or a copy. */
export function respell(text) {
  if (typeof text !== "string") return text;
  switch (random(6)) {
    case 0:
      return `<<${text}>>`.slice(2, -2);
    case 1:
      return `雪${text}`.slice(1);
    case 2:
      return text.slice(0, text.length >> 1) + text.slice(text.length >> 1);
    case 3:
      return [...text].join("");
  }
  return text;
}

export function step(name, action) {
  let text;
  try {
    text = `${name} ${action()}`;
  } catch (error) {
    text = `${name} ${error.name}`;
  }
  if (traces) console.log(text);
  for (let n = 0; n < text.length; n++) digest = (digest * 31 + text.charCodeAt(n)) | 0;
}

export const report = () => console.log(digest);
