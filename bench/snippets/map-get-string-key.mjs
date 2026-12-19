// Map#get, Map#has and Set#has with a string key, by how the key relates to the stored key.
// https://github.com/oven-sh/bun/issues/51220
import { bench, run } from "../runner.mjs";

const count = 1024;

// Each lookup counts here, so that the engine cannot drop one whose result nothing reads.
let found = 0;

// A string with the same characters in a buffer of its own.
function copy(string) {
  const codes = [];
  for (let i = 0; i < string.length; i++) codes.push(string.charCodeAt(i));
  return String.fromCharCode.apply(null, codes);
}

// The same characters as a part of a 16-bit string. The read of the last character makes one string of the two
// parts, so that slice() takes a part of a 16-bit string.
function wide(string) {
  const longer = "\u0100" + string;
  if (longer.charCodeAt(longer.length - 1) !== string.charCodeAt(string.length - 1)) throw new Error("bad character");
  return longer.slice(1);
}

// `count` keys that differ in their second and third characters.
function keysOfLength(length, first = "k") {
  return Array.from({ length: count }, (_, i) => copy((first + i.toString(36).padStart(2, "0")).padEnd(length, "x")));
}

function add(name, stored, lookup) {
  const map = new Map(stored.map((key, i) => [key, i]));
  const set = new Set(stored);
  if (map.size !== count || set.size !== count) throw new Error(`${name}: two stored keys are equal`);
  let cursor = 0;
  bench(`Map#get ${name}`, () => {
    if (map.get(lookup[cursor++ & (count - 1)]) !== undefined) found++;
  });
  bench(`Map#has ${name}`, () => {
    if (map.has(lookup[cursor++ & (count - 1)])) found++;
  });
  bench(`Set#has ${name}`, () => {
    if (set.has(lookup[cursor++ & (count - 1)])) found++;
  });
}

const short = keysOfLength(7);
add("(the stored string)", short, short);
add("(equal string, 7 chars)", short, short.map(copy));
add("(absent string, 7 chars)", short, keysOfLength(7, "z"));
for (const length of [16, 64, 1024]) {
  const keys = keysOfLength(length);
  add(`(equal string, ${length} chars)`, keys, keys.map(copy));
}
const utf16 = keysOfLength(16, "\u3042");
add("(equal string, 16 chars, UTF-16)", utf16, utf16.map(copy));
const latin1 = keysOfLength(16);
add("(equal string, 16 chars, one Latin-1 and one UTF-16)", latin1, latin1.map(wide));

await run();

if (found === 0) throw new Error("no lookup found its key");
