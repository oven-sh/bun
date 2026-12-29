// A UTF-8 file name beyond Latin-1 keeps its bytes, also when a proxy agent renders the queued head again.
const http = require("node:http");
const { Duplex } = require("node:stream");

const value = Buffer.from('attachment; filename="\xe9\u6f22.txt"').toString("latin1");
let kept = 0;
process.on("exit", () => {
  if (kept !== 12) process.exitCode = 1;
});
for (const [body, encoding, defaultEncoding] of [
  ["ok"],
  ["ok", undefined, "latin1"],
  ["ok", "latin1"],
  [Buffer.from("ok")],
]) {
  for (const head of ["queued", "written at once", "rendered again"]) {
    let wire = "";
    const socket = new Duplex({
      defaultEncoding,
      read() {},
      write(chunk, _, callback) {
        wire += chunk.toString("latin1");
        callback();
      },
    });
    const request = http.request({ method: "POST", createConnection: () => socket });
    request.on("finish", () => {
      console.log(head, JSON.stringify(wire));
      if (wire.includes(`\r\nContent-Disposition: ${value}\r\n`)) kept++;
    });
    const values = head === "rendered again" ? [] : [value];
    request.setHeader("Content-Disposition", values);
    if (head === "written at once") request.on("socket", () => request.end(body, encoding));
    else request.end(body, encoding);
    if (head === "rendered again") {
      values.push(value, "b\u5b57c");
      request._header = null;
      request._implicitHeader();
      const [first] = request.outputData;
      first.data = request._header + first.data.slice(first.data.indexOf("\r\n\r\n") + 4);
    }
  }
}
