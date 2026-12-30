// Without threads, a loop that reads the code units of a substring resolves it.
// COUNT: operation:operationAOTStringsAreEqual <= 1000
function hashOf(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return hash;
}
const text = String.fromCharCode(...Array.from({ length: 300 }, (_, i) => 0x3b1 + i));
for (const length of [17, 48]) {
  const tokens = Array.from({ length: 200 }, (_, i) => text.slice(i, i + length));
  let hash = 0, equal = 0;
  for (const token of tokens) hash ^= hashOf(token);
  for (const a of tokens) for (const b of tokens) if (a === b) equal++;
  console.log(hash, equal);
}
