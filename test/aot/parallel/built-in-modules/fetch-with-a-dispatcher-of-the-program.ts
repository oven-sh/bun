// fetch() warns of a dispatcher that it does not call, in a program that never loads undici.
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("sent") });
class Dispatcher {
  dispatch() {}
}
const request = new Request(server.url, { dispatcher: new Dispatcher() } as any);
console.log(await (await fetch(request)).text());
server.stop(true);
