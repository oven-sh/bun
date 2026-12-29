// With threads, a loop that only reads code units does not resolve a short substring.
// Flags: --compile-exec-argv=--useJSThreads
// COUNT: operation:operationAOTFlatten <= 600
function hashOf(text) {
  let hash = text.length;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return hash;
}
function backwards(text) {
  let hash = 0;
  for (let i = text.length; i >= -1; i--) hash = (hash * 31 + (text.charCodeAt(i) || 7)) | 0;
  return hash;
}
for (const first of [33, 0x3b1]) {
  const base = String.fromCharCode(...Array.from({ length: 200 }, (_, i) => first + i));
  let hash = 0;
  for (let start = 0; start < 100; start++)
    for (let length = 0; length <= 48; length++) hash = (hash * 7 + hashOf(base.slice(start, start + length))) | 0;
  for (let length = 0; length < 100; length++) hash = (hash * 7 + hashOf(base.slice(3, length)) + backwards(base.slice(5, length))) | 0;
  console.log(hash, hashOf(base), hashOf(base.slice(1, 20) + base.slice(40, 60)));
}
