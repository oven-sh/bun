// Which requests go to the proxy that the environment names, and what it gets.
import { int, log, main, pick, rarely, steps, times, wait } from "./kit.js";
import { listen, secured } from "./wire.js";

const answering = name => socket =>
  socket.once("data", head => {
    log(
      name,
      `${head}`.split("\r\n").filter(line => /HTTP|^(host|proxy-|auth)/i.test(line)),
    );
    const moved = /^GET \S*\/moved/.test(head);
    socket.end(
      `HTTP/1.1 ${moved ? 302 : 407} X\r\nLocation: http://localhost:${port}/\r\nConnection: close\r\nContent-Length: 1\r\n\r\nx`,
    );
  });
const [port, one, two] = [
  await listen(answering("origin"), "PORT"),
  await listen(answering("one"), "ONE"),
  await listen(answering("two"), "TWO"),
];
const securePort = await secured(port);
const NAMES = ["http_proxy", "https_proxy", "all_proxy", "no_proxy"].flatMap(name => [name, name.toUpperCase()]);
const proxy = () =>
  rarely(
    `${rarely("http://", "", "HTTP://", "socks5://")}${rarely("", "u:p@", "u@", ":p@", "u%40:p%3A%zz@", "é:@")}${pick("127.0.0.1", "localhost")}:${pick(one, two)}${rarely("", "/", "/a?b")}`,
    "",
    '""',
    "''",
  );
const exception = () =>
  rarely("", ".", "*.", "*", " ", "http://") +
  pick(
    "localhost",
    "LOCALHOST",
    "host",
    "localhost.",
    "127.0.0.1",
    "0.0.1",
    "127.0.0.0/8",
    "127.0.0.2/31",
    "0.0.0.0/0",
    "127.0.0.1/33",
    "127.0.0.0-127.0.0.9",
    "::1",
    "[::1]",
    "::ffff:127.0.0.1",
    "127.1",
    "*",
    "",
    "a",
  ) +
  rarely("", `:${port}`, ":1", ":", " ");
main(async () => {
  for (const name of NAMES) ((process.env[name] = ""), delete process.env[name]);
  for (const _ of steps(8)) {
    const name = pick(...NAMES);
    if (int(3))
      log(
        ">set",
        name,
        (process.env[name] = /^no/i.test(name)
          ? times(1 + int(2), exception).join(pick(",", ", ", " ", ";"))
          : proxy()),
      );
    else if (!int(6)) log(">delete", name, delete process.env[name]);
    else {
      const [host, path] = [pick("127.0.0.1", "localhost", "LocalHost", "u:p@127.1"), pick("/", "/moved", "//a")];
      const url = int(3) ? `http://${host}:${port}${path}` : `https://${host}:${securePort}${path}`;
      await wait(
        "fetch",
        (url, proxy) =>
          fetch(url, { proxy, tls: { rejectUnauthorized: false } }).then(
            r => r.text(),
            error => error.code,
          ),
        url,
        rarely(undefined, proxy(), { url: proxy(), headers: { "Proxy-A": "1" } }, null, false),
      );
    }
  }
});
