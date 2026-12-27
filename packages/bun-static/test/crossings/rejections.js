// Without a listener for them, a closed program reports its rejections in another way.
async function fail(turns) {
  while (turns--) await new Promise(resolve => process.nextTick(resolve));
  throw new Error("failed");
}
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: request => fail(+request.url.at(-1)),
  error: error => new Response(error.message),
});
for (const turns of [0, 1, 2]) console.log(await (await fetch(server.url.href + turns)).text());
await server.stop();
