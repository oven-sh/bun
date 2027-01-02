const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch({ url }) {
    const options = { status: 201, headers: { "x-length": "" + url.slice(url.lastIndexOf("/")).length } };
    return url.endsWith("json") ? Response.json([options], options) : new Response("text", options);
  },
});
async function main() {
  for (const path of ["json", "plain"]) {
    const response = await fetch(server.url + path);
    console.log(response.status, response.headers.get("x-length"), await response.text());
  }
  server.stop(true);
}
main();
