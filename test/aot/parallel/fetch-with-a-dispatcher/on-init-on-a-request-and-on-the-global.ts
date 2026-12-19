// fetch() and Bun.fetch() hand each hop to the dispatcher of `init`, of a Request, or of the global object.
class Echo {
  #name: string;
  constructor(name: string) {
    this.#name = name;
  }
  async dispatch(opts: any, handler: any) {
    let body = "";
    for await (const chunk of opts.body ?? []) body += new TextDecoder().decode(chunk);
    handler.onConnect(() => console.log("aborted"));
    if (opts.path === "/from") handler.onHeaders(307, ["location", "/to"], () => {}, "");
    else if (opts.path === "/fails") return handler.onError(Object.assign(new Error("refused"), { code: "E" }));
    else handler.onHeaders(200, ["x-by", this.#name], () => {}, "OK");
    handler.onData(new TextEncoder().encode([opts.method, opts.origin + opts.path, body].join()));
    handler.onComplete([]);
  }
}

const url = "http://127.0.0.1:1";
const show = async (pending: Promise<Response>) => {
  const response = await pending;
  console.log(response.headers.get("x-by"), response.redirected, await response.text());
};

await show(fetch(url + "/from", { method: "POST", body: "text", dispatcher: new Echo("init") } as RequestInit));
await show(Bun.fetch(url, { dispatcher: new Echo("init of Bun.fetch") } as RequestInit));
await show(fetch(new Request(url, { dispatcher: new Echo("request") } as RequestInit).clone()));
(globalThis as any)[Symbol.for("undici.globalDispatcher.2")] = new Echo("global 2");
await show(fetch(url, { method: "PUT", body: new Response("stream").body }));
Object.defineProperty(globalThis, Symbol.for("undici.globalDispatcher.1"), { get: () => new Echo("global 1") });
await show(Bun.fetch(url));
const dispatcher = { isMockActive: true, dispatch: (opts: any, handler: any) => handler.onError(opts.body) };
console.log(await fetch(url, { method: "POST", body: "m\u00f6ck", dispatcher } as RequestInit).catch(e => e.cause));
const counter = {
  async dispatch(opts: any, handler: any) {
    let length = 0;
    for await (const chunk of opts.body) length += chunk.length;
    handler.onError(length);
  },
};
const body = Bun.file(process.execPath).slice(1, 40001);
console.log(await fetch(url, { method: "PUT", body, dispatcher: counter } as RequestInit).catch(e => e.cause));
console.log(await fetch(url + "/fails").catch(error => [error.message, error.code, error.cause.message].join()));

/* Output:
init true POST,http://127.0.0.1:1/to,text
init of Bun.fetch false GET,http://127.0.0.1:1/,
request false GET,http://127.0.0.1:1/,
global 2 false PUT,http://127.0.0.1:1/,stream
global 1 false GET,http://127.0.0.1:1/,
möck
40000
fetch failed,E,refused
*/
