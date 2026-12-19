import { afterAll, beforeAll, expect, test } from "bun:test";
import dgram from "node:dgram";
import dns from "node:dns";
import { once } from "node:events";

const servers = dns.getServers();
const server = dgram.createSocket("udp4").on("message", (query, { port, address }) => {
  const question = query.subarray(12, query.indexOf(0, 12) + 5);
  const type = question.at(-3)!;
  const data = type === 1 ? [10, 0, 0, 1] : [0xfd, ...Array(14).fill(0), 1];
  const header = [query[0], query[1], 0x81, 0x80, 0, 1, 0, 1, 0, 0, 0, 0];
  const answer = [0xc0, 0x0c, 0, type, 0, 1, 0, 0, 0, 60, 0, data.length, ...data];
  server.send(Buffer.from([...header, ...question, ...answer]), port, address);
});

beforeAll(async () => {
  await once(server.bind(0, "127.0.0.1"), "listening");
  dns.setServers(["127.0.0.1:" + server.address().port]);
});

afterAll(() => {
  dns.setServers(servers);
  server.close();
});

test("dns.resolve callback parameters match Node.js", done => {
  dns.resolve("example.test", (...args) => {
    expect(args).toStrictEqual([null, ["10.0.0.1"]]);
    done();
  });
});

test("dns.resolve with A record type callback parameters", done => {
  dns.resolve("example.test", "A", (...args) => {
    expect(args).toStrictEqual([null, ["10.0.0.1"]]);
    done();
  });
});

test("dns.resolve with AAAA record type callback parameters", done => {
  dns.resolve("example.test", "AAAA", (...args) => {
    expect(args).toStrictEqual([null, ["fd00::1"]]);
    done();
  });
});

test("dns.promises.resolve returns array of strings", async () => {
  const result = await dns.promises.resolve("example.test");
  expect(result).toStrictEqual(["10.0.0.1"]);
});

test("dns.promises.resolve with A record returns array of strings", async () => {
  const result = await dns.promises.resolve("example.test", "A");
  expect(result).toStrictEqual(["10.0.0.1"]);
});

test("dns.promises.resolve with AAAA record returns array of strings", async () => {
  const result = await dns.promises.resolve("example.test", "AAAA");
  expect(result).toStrictEqual(["fd00::1"]);
});
