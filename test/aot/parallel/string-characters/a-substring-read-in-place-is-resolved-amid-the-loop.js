// The loop keeps the base alive: once the substring is resolved, nothing else does.
// Flags: --compile-exec-argv=--useJSThreads
const names = {};
let litter = [];
function disturb(text) {
  names[text] = 1;
  Bun.gc(true);
  litter = Array.from({ length: 50 }, () => "#".repeat(3000).toUpperCase());
}
function unitsOf(text) {
  const units = [];
  for (let i = 0; i < text.length; i++) {
    units.push(text.charCodeAt(i));
    disturb(text);
  }
  return units;
}
const parts = [65, 97, 0x3b1].map(first => String.fromCharCode(...Array.from({ length: 3000 }, (_, i) => first + (i % 23))).slice(1500, 1505));
setImmediate(() => {
  for (const part of parts) console.log(unitsOf(String(part)).join(), litter.length);
});
// It is only read in place while it is young.
for (const first of [65, 0x3b1]) {
  setImmediate(() => parts.unshift(String.fromCharCode(...Array.from({ length: 3000 }, (_, i) => first + (i % 23))).slice(1500, 1517)));
  setImmediate(() => console.log(unitsOf(String(parts[0])).join(), litter.length));
}
