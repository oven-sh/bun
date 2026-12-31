import { tls } from "harness";
import { createTest } from "node-harness";
import https from "node:https";
const { expect } = createTest(import.meta.path);

using server = Bun.serve({ port: 0, hostname: "127.0.0.1", tls, fetch: () => new Response("ok") });

const agent = new https.Agent();
// The request names no port, so it asks for the default one.
let asked: unknown;
const { createConnection } = agent as any;
(agent as any).createConnection = function (options: any, callback: any) {
  asked = options.port;
  return createConnection.call(this, { ...options, port: server.port }, callback);
};
const { promise, resolve, reject } = Promise.withResolvers();
https.get({ agent, hostname: "127.0.0.1", ca: tls.cert }, resolve).on("error", reject);
const response: any = await promise;
response.resume();
expect(response.statusCode).toBe(200);
expect(asked).toBe(443);
expect(response.req.agent.defaultPort).toBe(443);
expect(response.req.protocol).toBe("https:");
