class Results {
  fromJSON = 0.5;
  fromBytes = 0;
  fromBuffer = 0;
}
class Answer {
  answered = Math.sqrt(process.argv.length);
}
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const results = new Results();
    if (request.url.endsWith("json")) {
      const { x } = await request.json();
      results.fromJSON = x * x;
    } else if (request.url.endsWith("bytes")) for (const byte of await request.bytes()) results.fromBytes = byte;
    else for (const byte of new Uint8Array(await request.arrayBuffer())) results.fromBuffer = byte;
    return Response.json([results, new Answer()]);
  },
});
async function main() {
  for (const path of ["json", "bytes", "buffer"])
    console.log(await (await fetch(server.url + path, { method: "POST", body: '{"x":1.5}' })).text());
  server.stop(true);
}
main();
