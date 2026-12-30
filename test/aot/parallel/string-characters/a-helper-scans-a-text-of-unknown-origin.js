// A small scanning loop is copied into the loop that calls it, and what is handed to it is guessed to be a string.
// Flags: --compile-exec-argv=--useJSThreads
const isLetter = c => c >= 97 && c <= 122;
function endOfWord(text, i) {
  while (i < text.length && isLetter(text.charCodeAt(i))) i++;
  return i;
}
function wordsOf(text, from) {
  const words = [];
  for (let i = from; i < text.length; i++) {
    const end = endOfWord(text, i);
    if (end > i) words.push(text.slice(i, end));
    i = end;
  }
  return words;
}
const calls = [];
const queue = JSON.parse('["one two  three", "", "\\u20ac wide text", 5, true, [1, 2], null]');
queue.push(new String("a wrapper"), { length: 4, charCodeAt: i => (calls.push(i), i === 2 ? 0 : "98"), slice: (a, b) => `${a}-${b}` });
for (let text; (text = queue.shift()) !== undefined; ) {
  for (const from of [0, -2, 1.5, 2 ** 31]) {
    try {
      console.log(wordsOf(text, from).join("|"));
    } catch (error) {
      console.log(error.name);
    }
  }
}
console.log(calls.join());
