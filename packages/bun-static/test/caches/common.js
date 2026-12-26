let seed = process.argv.length;
export const random = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0), (seed >>> 8) % n);
export const pick = list => list[random(list.length)];
let hash = 0;
export function note(f) {
  let text;
  try {
    const x = f();
    text = Object(x) === x ? typeof x : Object.is(x, -0) ? "-0" : typeof x + String(x);
  } catch (error) {
    text = error.name;
  }
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
}
export const report = name => console.log(name, hash);
