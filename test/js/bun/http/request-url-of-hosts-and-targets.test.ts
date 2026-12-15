// request.url is what the URL parser makes of the Host header and the target, whether or not the server asks the parser.
import { expect, test } from "bun:test";

const hosts = [
  "localhost",
  "localhost:3000",
  "localhost:80",
  "localhost:443",
  "localhost:080",
  "localhost:",
  "localhost:65535",
  "localhost:65536",
  "localhost:0",
  "a",
  "a.b",
  "a.b.",
  "a..b",
  ".a",
  "a-b.c",
  "a-.b",
  "-a.b",
  "a--b.c",
  "xn--mnchen-3ya.de",
  "A.b",
  "a.B:81",
  "a_b.c",
  "a~b",
  "a%62",
  "a!b",
  "127.0.0.1",
  "127.0.0.1:8080",
  "127.1",
  "0x7f.0.0.1",
  "0x7f.1",
  "1.2.3.4.5",
  "1.2.3",
  "256.0.0.1",
  "01.2.3.4",
  "1.2.3.04",
  "0.0.0.0",
  "255.255.255.255",
  "1.2.3.255.",
  "a.1",
  "a.0x1",
  "a.09",
  "a.1b",
  "1a",
  "1.2.3.4a",
  "4294967295",
  "0",
  "[::1]",
  "[::1]:81",
  "[0:0::1]",
  "a:b",
  "a:1:2",
  "a:+1",
  "a:00001",
  "a:99999",
  "a:1a",
];
const targets = [
  "/",
  "/a",
  "/a/b.c",
  "/a/.b",
  "/.",
  "/..",
  "/a/..",
  "/a/../b",
  "/a/./b",
  "/%2e%2e/a",
  "/a%2Eb",
  "/a..b",
  "/a.",
  "/a./b",
  "//",
  "//a",
  "/a//b/../c",
  "/a?b",
  "/a?b=/../c",
  "/a?b=%2e",
  "/a?b=.",
  "/?",
  "/a?",
  "/a??",
  "/a?b?c",
  "/a?'",
  "/a'b",
  "/a?b|c",
  "/a|b",
  "/a^b",
  "/a`b",
  "/a{b}",
  "/a?b{c}",
  '/a"b',
  '/a?b"c',
  "/a<b>",
  "/a?b<c>",
  "/a\\b",
  "/a?b\\c",
  "/a[b]",
  "/a?b[c]",
  "/a:b@c",
  "/a;b=c,d",
  "/a!$&()*+~",
  "/a?!$&()*+,;:@~",
  "/A/B?C=D",
  "/a%20b",
  "/a%zzb",
  "/a#b",
  "/a?b#c",
  "/" + "a".repeat(150),
];

test("request.url of many Host headers and targets", async () => {
  using server = Bun.serve({
    port: 0,
    fetch: request => new Response(JSON.stringify(request.url)),
  });
  const pairs = hosts.flatMap(host => targets.map(target => [host, target] as const));
  const { promise, resolve, reject } = Promise.withResolvers<string[]>();
  const answers: string[] = [];
  let unread = "";
  const send = (socket: any) => {
    const part = pairs.slice(answers.length, answers.length + 20);
    if (part.length === 0) return resolve(answers);
    socket.write(part.map(([host, target]) => `GET ${target} HTTP/1.1\r\nHost: ${host}\r\n\r\n`).join(""));
  };
  using socket = await Bun.connect({
    hostname: "127.0.0.1",
    port: server.port!,
    socket: {
      open: send,
      data(socket, bytes) {
        unread += bytes.toString("latin1");
        while (true) {
          const head = unread.indexOf("\r\n\r\n");
          if (head < 0) return;
          const length = Number(/content-length: (\d+)/i.exec(unread.slice(0, head))![1]);
          const end = head + 4 + length;
          if (unread.length < end) return;
          answers.push(JSON.parse(unread.slice(head + 4, end)));
          unread = unread.slice(end);
          if (answers.length % 20 === 0 || answers.length === pairs.length) send(socket);
        }
      },
      close: () => reject(new Error(`closed after ${answers.length} answers: ${pairs[answers.length]?.join(" ")}`)),
      error: (_, error) => reject(error),
    },
  });
  const seen = await promise;
  const wrong = pairs.flatMap(([host, target], index) => {
    const url = `http://${host}${target}`;
    const expected = URL.parse(url)?.href ?? url;
    return seen[index] === expected ? [] : [{ host, target, expected, seen: seen[index] }];
  });
  expect(wrong).toEqual([]);
  expect(seen).toHaveLength(hosts.length * targets.length);
});
