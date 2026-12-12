// In a program with threads, `map.set(key, map.get(key) + 1)` finds the place of a substring by its characters.
// The keys of 49 characters are too long for the stub that does it. Without the stub, 1833 lookups call the operation.
// Flags: --compile-exec-argv=--useJSThreads
// COUNT: operation:operationAOTSharedMapGet >= 100
// COUNT: operation:operationAOTSharedMapGet <= 600
function count(words, rounds, first) {
  const counts = new Map();
  counts.set(first, 0);
  for (let round = 0; round < rounds; round++) for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts].join(" ");
}
const cut = text => Array.from({ length: 600 }, (_, i) => text.slice(i % 3, (i % 3) + [3, 4, 9, 17, 49][i % 5]));
const text = JSON.parse(JSON.stringify("abcdefg".repeat(20)));
console.log(count(cut(text), 1, "abc"));
console.log(count(cut(text), 5, "€abcdefgabcdefgabc".slice(1)));
console.log(count(cut(text + "€"), 3, null));
console.log(count([...cut(text).slice(0, 30), 1, 1n, null, text + text], 2, 0.5));
