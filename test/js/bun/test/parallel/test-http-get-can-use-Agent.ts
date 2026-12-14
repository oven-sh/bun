import { createTest } from "node-harness";
import http from "node:http";
const { expect } = createTest(import.meta.path);

using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });

const agent = new http.Agent();
// The request names no port, so it asks for the default one.
let asked: unknown;
const { createConnection } = agent as any;
(agent as any).createConnection = function (options: any, callback: any) {
  asked = options.port;
  return createConnection.call(this, { ...options, port: server.port }, callback);
};
const { promise, resolve, reject } = Promise.withResolvers();
http.get({ agent, hostname: "127.0.0.1" }, resolve).on("error", reject);
const response: any = await promise;
response.resume();
expect(response.statusCode).toBe(200);
expect(asked).toBe(80);
expect(response.req.agent.defaultPort).toBe(80);
expect(response.req.protocol).toBe("http:");
