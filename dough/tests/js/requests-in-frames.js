// What Bun.serve takes for a request over HTTP/2, and what it says to frames that are late
const net = require("net");
const four = n => Buffer.of(n >>> 24, n >>> 16, n >>> 8, n);
const join = (...parts) => Buffer.concat(parts.map(p => (typeof p === "number" ? Buffer.of(p) : Buffer.from(p, "latin1"))));
const frame = (type, flags, id, ...parts) => join(four(join(...parts).length).subarray(1), type, flags, four(id), ...parts);
const block = fields => join(...fields.map(([name, value]) => join(0, name.length, name, value.length, value)));
const request = (other = {}, ...more) => [...Object.entries({ ":method": "GET", ":scheme": "http", ":path": "/", ":authority": "a", ...other }).filter(f => f[1] !== null), ...more];
const shown = value => JSON.stringify(value).replace(/[^ -~]/g, c => "\\x" + c.charCodeAt(0).toString(16));
let events;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  http2: true,
  fetch(asked) {
    events.push(asked.method, asked.url, shown([...asked.headers]));
    return new Response("");
  },
});

function row(what, ...frames) {
  const { promise, resolve } = Promise.withResolvers(), socket = net.connect(server.port, "127.0.0.1");
  let held = join(), pings = 0;
  events = [];
  socket.on("error", () => {}).on("close", resolve);
  socket.on("data", bytes => {
    for (held = join(held, bytes); held.length >= 9 && held.length >= 9 + held.readUIntBE(0, 3); held = held.subarray(9 + held.readUIntBE(0, 3))) {
      if (held[3] === 1) events.push("fields");
      if (held[3] === 3) events.push("reset " + held.readUInt32BE(9));
      if (held[3] === 7) events.push("away " + held.readUInt32BE(9) + " " + held.readUInt32BE(13)), socket.destroy();
      if (held[3] === 6) ++pings < 2 ? socket.write(frame(6, 0, 0, "12345678")) : socket.destroy();
    }
  });
  socket.write(join("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n", frame(4, 0, 0), ...frames, frame(6, 0, 0, "12345678")));
  return promise.then(() => console.log(what, "=>", events.length > 9 ? events.length + " " + events.at(-1) : events.join(" ")));
}
const whole = (fields, id = 1) => frame(1, 5, id, block(fields)), begun = frame(1, 4, 1, block(request({ ":method": "POST" })));

(async () => {
  for (const value of ["", " a", "a ", "a b", "a\tb", "a\x01", "a\x7f", "\xe9", "a@b", "a/b", "/", "/\x7f", "*", "1"]) {
    for (const name of [":authority", ":scheme", ":path", ":method"]) await row(name + shown(value), whole(request({ [name]: value })));
    await row("host " + shown(value), whole(request({ ":authority": null }, ["host", value])));
    await row("host, too " + shown(value), whole(request({}, ["host", value], ["host", "a"])));
    await row("a field " + shown(value), whole(request({}, ["x", value])));
    await row("cookies " + shown(value), whole(request({}, ["cookie", value], ["cookie", "z=1"], ["cookie", value])));
  }
  for (const length of ["0", "+0", "", "0".repeat(18), "0".repeat(19), "1"]) await row("length " + length, whole(request({}, ["content-length", length])));
  for (const length of ["9007199254740993", "9".repeat(18)]) await row("length " + length, frame(1, 4, 1, block(request({ ":method": "POST" }, ["content-length", length]))));
  for (const said of [["100-Continue"], ["x", "100-continue"], ["100-continue", "x"]]) await row("expects " + said, whole(request({}, ...said.map(v => ["expect", v]))));
  await row("a window of nothing, late", whole([]), frame(8, 0, 1, four(0)));
  await row("too wide a window, late", whole([]), frame(8, 0, 1, four(2 ** 31 - 1)));
  await row("a short reset of what has not begun", frame(3, 0, 3, "abc"));
  await row("data for what has been skipped", whole(request(), 3), frame(0, 0, 1, "a"));
  await row("fields for what has ended", whole(request()), whole(request()));
  await row("fields for what has ended before", whole(request()), whole(request(), 3), whole(request()));
  await row("data after a late reset", whole(request()), frame(3, 0, 1, four(8)), frame(0, 0, 1, "a"));
  await row("fields that begin on an even stream", frame(1, 0, 2, block(request())));
  await row("many that are malformed", ...Array.from({ length: 1100 }, (_, i) => whole([], 2 * i + 1)), frame(3, 0, 9999, "abcd"));
  server.reload({ fetch: async asked => new Response(String(events.push(await asked.text().catch(() => "failed")))) });
  for (const field of [["a", "b"], ["a", " b"], ["a", "\x01"], ["a", "\x7f"], ["connection", "x"], ["te", "x"], ["content-length", "x"], ["host", ""], [":path", "/"], ["A", "b"]]) {
    await row("after the body " + shown(field), begun, frame(0, 0, 1, "body"), frame(1, 5, 1, block([field])));
  }
  server.stop(true);
})();
