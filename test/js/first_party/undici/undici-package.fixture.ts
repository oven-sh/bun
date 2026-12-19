// A program can have the package too, in a bundle or under another name. undici.test.ts runs this.
import { afterEach, expect, it, jest, spyOn } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import builtin from "undici";
import real from "undici8";
import { version } from "undici8/package.json";

// The types in test/node_modules are those of undici 5.
const undici: any = builtin;
const [found, ours] = [real.getGlobalDispatcher(), undici.getGlobalDispatcher()];
afterEach(() => {
  jest.restoreAllMocks();
  undici.setGlobalDispatcher(ours);
});

const textOf = (response: any) => (response.text ? response : response.body).text();

it("scripts/update-undici.ts has run for this version", () => {
  const bundle = readFileSync(join(import.meta.dir, "../../../../src/js/internal/undici/upstream.js"), "utf8");
  expect([process.versions.undici, bundle.split(" ", 3)[2]]).toEqual([version, version]);
});

// `caches` is not implemented.
const objects = Object.keys(real).filter(name => typeof real[name] === "object" && name !== "caches");
it.each(["default", ...objects])("nothing of %s is missing", key => {
  const theirs = key === "default" ? real : real[key];
  const types = (from: any) => Object.fromEntries(Object.keys(theirs).map(name => [name, typeof from[name]]));
  expect(types(undici[key])).toEqual(types(theirs));
});

it("the package finds Bun's Agent, and does not store its own", () => {
  expect(found).toBeInstanceOf(undici.Agent);
  expect(found).toBe(ours);
});

it.each([
  ["fetch() of the package", "Bun", real.fetch, () => undefined],
  ["request() of the package", "Bun", real.request, () => undefined],
  ["Bun's fetch()", "the package", fetch, () => new real.Agent()],
  ["Bun's request()", "the package", undici.request, () => new real.Agent()],
])("%s calls an Agent of %s", async (_sender, _owner, send, make) => {
  await using server = Bun.serve({ port: 0, fetch: () => new Response("served") });
  const dispatcher = make();
  const dispatch = spyOn(dispatcher ?? ours, "dispatch");
  const text = await textOf(await send(server.url.href, { dispatcher }));
  await dispatcher?.close();
  expect([text, dispatch.mock.calls.length]).toEqual(["served", 1]);
});

it.each([
  ["fetch() of the package", "Bun", real.fetch, undici],
  ["request() of the package", "Bun", real.request, undici],
  ["Bun's fetch()", "the package", fetch, real],
  ["Bun's request()", "the package", undici.request, real],
])("%s follows a MockAgent of %s", async (_sender, _owner, send, { MockAgent, setGlobalDispatcher }) => {
  const origin = "http://mock.invalid";
  const dispatcher = new MockAgent();
  dispatcher.disableNetConnect();
  dispatcher.get(origin).intercept({ path: "/" }).reply(200, "mocked").times(2);
  const named = await textOf(await send(origin, { dispatcher }));
  setGlobalDispatcher(dispatcher);
  expect([named, await textOf(await send(origin))]).toEqual(["mocked", "mocked"]);
});
