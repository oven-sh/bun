// The arguments are "narrow" or "wide", a length, and perhaps the names of some checks.

export const isWide = process.argv[2] === "wide";
export const n = Number(process.argv[3]);
const [head, tail] = [" Head,1\n", (isWide ? "\u{1f600}\u3042" : "\xe9") + ',"q" %41 42\nTail '];
export const made = length => head + "x".repeat(length - head.length - tail.length) + tail;
export const show = s => s.length + JSON.stringify(s.slice(0, 12) + "|" + s.slice(-24));
export const isWanted = name => process.argv.length < 5 || process.argv.includes(name);
export function check(name, f) {
  if (!isWanted(name)) return;
  let result = "";
  try {
    result = "" + f();
  } catch (error) {
    result = error.name;
  }
  console.log(name, result);
}
