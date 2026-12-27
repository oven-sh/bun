// Each round leaves the address of an object at another depth of the stack, where the frames of the server's natives are next.

let [held, weak, kept, sum] = [undefined, undefined, 0, 0];
const spread = (object, depth) => (depth ? spread(object, depth - 1) + object.depth : 0);
const bury = depth => (depth ? bury(depth - 1) ^ depth : spread(held, 4));
function leaveAddress(depth) {
  weak = new WeakRef((held = { depth }));
  sum += bury(depth);
}
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch() {
    held = undefined;
    Bun.gc(true);
    if (weak.deref()) kept++;
    return new Response();
  },
});
for (let n = 0; n < 100; n++) {
  const response = fetch(server.url);
  leaveAddress(100 + 3 * n);
  await (await response).text();
}
console.log(kept);
server.stop(true);
