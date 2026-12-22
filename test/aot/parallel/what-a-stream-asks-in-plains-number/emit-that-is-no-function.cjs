const { Readable } = require("node:stream");
for (const deed of ["pause", "data"]) {
  const r = new Readable({ read() {} });
  if (deed === "data") {
    r.on("data", () => {});
    r.push("a");
  }
  let reads = 0;
  Object.defineProperty(r, "emit", {
    configurable: true,
    get() {
      reads++;
      return undefined;
    },
  });
  try {
    deed === "pause" ? r.pause() : r.read();
    console.log(deed, "nothing");
  } catch (e) {
    console.log(deed, e.constructor.name, reads);
  }
  r.on = () => r;
  if (deed === "data") process.exit(0);
}
