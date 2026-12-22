const { Readable, Writable } = require("node:stream");
const w = new Writable({
    write(c, e, cb) {
      cb();
    },
  }),
  own = w.write;
let reads = 0,
  off = false;
Object.defineProperty(w, "write", {
  configurable: true,
  get() {
    if (!off) return own;
    reads++;
    return undefined;
  },
});
w.on("error", e => console.log(e.constructor.name, reads));
const r = new Readable({ read() {} });
r.pipe(w);
off = true;
r.push("a");
