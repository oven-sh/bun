// What is made of text that is not quite a URL
const texts = [
  "/a", "/a?b#c", "//a/b", "///a", "/", "a", "a/b", "1", " a", "?a", "#a", ".", "é", "]", "[", "[::1]", "[::1]:0/a", "::1", ":1", "@a", "@", "u:p@a", "//u:p@a", "//:@a", "//@a",
  "http://", "http:///a", "http://a", "HTTP://a\\b", "x://a\\b@c", "http://a\\b@c", "http://u@a", "1a://b", "a%://b", "://a", "a:0", "a:0/b//", "http://a:0/b", "http://a:00/b", "//a:0//b?c",
];
const fetch = request => new Response(request.url);
const shown = (server, text) => text.replaceAll(":" + server.port, ":P");
(async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch });
  for (const text of texts) {
    let base;
    try {
      const other = Bun.serve({ port: 0, hostname: "127.0.0.1", baseURI: text, fetch });
      base = shown(other, await (await other.fetch("/z")).text());
      other.stop(true);
    } catch (e) {
      base = e.message;
    }
    console.log(JSON.stringify(text), "|", shown(server, await (await server.fetch(text)).text()), "|", base);
  }
  server.stop(true);
  for (const port of ["", ":", ":1", ":+1", ":-0", ":-1", ":1_0", ":_1", ":65535", ":65536", ":0x1", ":1/a", ":1?a", ":1:2", ": 1"]) {
    try {
      console.log(JSON.stringify(port), await Bun.connect({ hostname: "-" + port, socket: { data() {} } }).catch(e => e.code));
    } catch (e) {
      console.log(JSON.stringify(port), e.message);
    }
  }
  for (const hostname of ["[::1]", "-1"]) {
    try {
      Bun.listen({ hostname, port: 0, socket: { data() {} } }).stop();
      console.log(hostname, "taken");
    } catch (e) {
      console.log(hostname, e.code);
    }
  }
})();
