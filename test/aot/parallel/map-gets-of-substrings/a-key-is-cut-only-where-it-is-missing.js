// A lookup goes by the range, so the substring is made on the side that stores it.
// Flags: --compile-exec-argv=--useJSThreads
// COUNT: operation:operationAOTSubstring <= 100
function count(counts, text) {
  for (let i = 0; i + 5 <= text.length; i++) {
    const gram = text.slice(i, i + 5);
    const known = counts.get(gram);
    if (known) known.count++;
    else counts.set(gram, { count: 1, upper: gram.toUpperCase() });
  }
  return counts;
}
console.log(count(new Map(), "abcdefg".repeat(50000)));
console.log(count(new Map(), "ab€defg".repeat(5)));
const spied = new Map();
spied.get = key => console.log("get", key);
console.log(count(spied, "abcdefg").size);
