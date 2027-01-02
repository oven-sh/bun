// The first list is in the image, and still has its block when it dies.
let blocks = [];
function answer(step) {
  if (step === "/fill") {
    const made = { bytes: new Uint8Array(184 << 20).fill(1), self: null };
    blocks.push((made.self = made));
  }
  if (step === "/drop") blocks = [];
  // Or the next collection would be too soon.
  for (const end = Date.now() + 40; Date.now() < end;);
  return blocks.length && blocks[0].self.bytes[9];
}
const fetch = request => new Response(String(answer(new URL(request.url).pathname)));
console.log(Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch }).port);
