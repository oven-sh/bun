// Many requests at once, which a thread sends, and the times and heads of connections that are used again.

import net from "node:net";

const HEADS = {
  spaces: "HTTP/1.1  200  Fine \r\nA:  b \r\nContent-Length:0\r\n\r\n",
  empty: "HTTP/1.1 200 \r\nA:\r\nB: \r\nContent-Length: 0\r\n\r\n",
  bare: "HTTP/1.1 200\nA.b:\tc\nContent-Length: 0\n\n",
  wide: "HTTP/1.1 200 \xc3\xa9\r\nA: \xe9\r\nContent-Length: 0\r\n\r\n",
  early: "HTTP/1.1 103 Early\r\n\r\nHTTP/1.1 999 Late\r\nA: 1\r\na: 2\r\nContent-Length: 0\r\n\r\n",
  zero: "HTTP/1.1 099 A\r\n\r\n",
  long: "HTTP/1.1 2000 A\r\n\r\n",
  folded: "HTTP/1.1 200 A\r\nA: b\r\n c\r\n\r\n",
  nameless: "HTTP/1.1 200 A\r\n: b\r\n\r\n",
  length: "HTTP/1.1 200 A\r\nContent-Length: -1\r\n\r\n",
};
/** Its server answers without reading, so the socket fills up. */
async function unreadLane(n) {
  let latest;
  const unix = `\0crowds-${process.pid}-${n}`;
  const server = net.createServer({ pauseOnConnect: true }, socket => (latest = socket.unref().on("error", () => {})));
  await new Promise(resolve => server.unref().listen(unix, resolve));
  return () => {
    const answers = setInterval(() => latest?.write("HTTP/1.1 204 No Content\r\n\r\n"), 5);
    return fetch("http://localhost/", { unix, method: "POST", body: "x".repeat(7000) })
      .then(
        response => response.status,
        error => error.code,
      )
      .finally(() => clearInterval(answers));
  };
}
async function main() {
  const server = net.createServer(socket => {
    let text = "";
    socket.unref().on("error", () => {});
    socket.on("data", bytes => {
      const end = (text += bytes).indexOf("\r\n\r\n");
      if (end < 0 || text.length < end + 4 + +(/Content-Length: (\d+)/.exec(text)?.[1] ?? 0)) return;
      const name = text.split(" ")[1].slice(1);
      const body = `${name} ${text.length - end - 4}`;
      const answer = HEADS[name] ?? `HTTP/1.1 200 OK\r\nContent-Length: ${body.length}\r\n\r\n${body}`;
      text = "";
      if (name === "slow") setTimeout(() => socket.write(answer), 1200);
      else if (name % 97 === 0) socket.end(answer.replace("OK", "OK\r\nConnection: close"));
      else if (name !== "never") socket.write(answer, "latin1");
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;

  let [next, right] = [0, 0];
  async function send() {
    const [n, aborter] = [next++, new AbortController()];
    const body = "x".repeat(n % 499 ? (n % 101 ? n % 50 : 9000) : 20000);
    const response = fetch(url + (n % 53 ? n : "never"), { method: "POST", body, signal: aborter.signal });
    if (n % 53 === 0) return (aborter.abort(), response.catch(error => (right += error.name === "AbortError")));
    if ((await (await response).text()) === `${n} ${body.length}`) right++;
  }
  while (next < 1200) await Promise.all(Array.from({ length: 24 }, send));
  console.log(next, right);

  const lanes = await Promise.all(Array.from({ length: 12 }, (_, n) => unreadLane(n)));
  const outcomes = new Set();
  for (let n = 0; n < 60; n++) await Promise.all(lanes.map(async post => outcomes.add(await post())));
  console.log(...outcomes);

  for (const name in HEADS)
    await fetch(url + name).then(
      ({ status, statusText, headers }) => console.log(name, JSON.stringify([status, statusText, ...headers])),
      error => console.log(name, error.code),
    );

  // The limit of one request is not that of the next.
  const session = new Bun.FetchSession();
  const get = (name, timeout) => session.fetch(url + name, { timeout }).then(response => response.text());
  console.log(await get("a", 500), await get("slow"), await get("never", 500).catch(error => error.name));
  server.close();
}
main();
