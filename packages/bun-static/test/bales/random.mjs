// random.mjs <seed>: buffers of many kinds come, change and go. Each has a text with the same bytes.
let state = 7919 * process.argv[2] + 1;
const below = n => (state = (state * 48271) % 2147483647) % n;
const some = bits => below(2 << below(bits));

function scribble(bytes, at, end) {
  for (const longest = 2 + below(16); at < end;) {
    const [last, kind] = [Math.min(at + 1 + some(longest), end), below(8)];
    if (kind === 0) for (; at < last; at++) bytes[at] = below(256);
    else if (kind < 3) bytes.fill(below(2) * below(256), at, (at = last));
    else
      for (const distance = 1 + some(17), gap = 2 + some(10); at < last; at++)
        bytes[at] = at % gap ? bytes[at - distance] : below(9);
  }
}
const slots = [];
let sum = 0;
function check([bytes, text], from = 0, to = bytes.length) {
  if (bytes.latin1Slice(from, to) !== text.slice(from, to)) throw new Error("changed");
  sum += to - from;
}
for (let n = 0; n < 250; n++) {
  const [place, action] = [below(10), below(8)];
  let bytes = slots[place]?.[0];
  if (!bytes || action < 2) {
    bytes = Buffer.alloc(8000 + some(20) + below(3) * below(1e5));
    if (/[^\0]/.test(bytes.latin1Slice())) throw new Error("not blank");
    scribble(bytes, below(2) * below(bytes.length), bytes.length);
    slots[place] = [bytes, bytes.latin1Slice()];
  }
  const [from, text] = [below(bytes.length), slots[place][1]];
  const to = Math.min(from + some(19), bytes.length);
  if (action === 2) {
    scribble(bytes, from, to);
    slots[place][1] = text.slice(0, from) + bytes.latin1Slice(from, to) + text.slice(to);
  }
  if (action === 3) slots[place] = [Buffer.from(bytes.buffer.transfer(from + 1)), text.slice(0, from + 1)];
  else if (action === 4 && !below(3)) (bytes.buffer.transfer(0), (slots[place] = null));
  else check(slots[place], from, to);
  if (!below(3)) await new Promise(setImmediate);
  if (!below(30)) Bun.gc(true);
}
for (const slot of slots) if (slot) check(slot);
console.log(sum);
