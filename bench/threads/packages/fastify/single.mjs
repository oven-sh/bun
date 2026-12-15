import Fastify from "fastify";

function serve() {
  let n = 0,
    start;
  Fastify()
    .post("/", async r => {
      if (++n === 10000) start = performance.now();
      else if (n === 110000) {
        console.log(performance.now() - start);
        process.exit(0);
      }
      return r.body.length;
    })
    .listen({ port: 0, host: "127.0.0.1" })
    .then(url => console.log(url));
}
