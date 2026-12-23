// The program does not name the global function, so the executable lacks the module that talks to a dispatcher.
using server = Bun.serve({ port: 0, hostname: "127.0.0.1", routes: { "/": new Response("native") } });
using session = new Bun.FetchSession();
const dispatcher = { isMockActive: true, dispatch: () => console.log("dispatched") };
console.log(await (await session.fetch(server.url.href, { dispatcher } as RequestInit)).text());

/* Output:
native
*/
