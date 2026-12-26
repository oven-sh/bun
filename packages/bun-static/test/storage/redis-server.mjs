// As much of Redis as a client needs. It answers each command with its arguments, or with what "REPLY" asks for.
import { once } from "node:events";
import { createServer } from "node:net";

export const bulk = text => `$${text.length}\r\n${text}\r\n`;
export const push = (kind, channel, last) => `>3\r\n${bulk(kind)}${bulk(channel)}${last}`;
export const sockets = new Set();
function answer(socket, words) {
  const [name, ...rest] = words;
  if (name === "HELLO") return rest[3] === "wrong" ? "-WRONGPASS no\r\n" : `%1\r\n+said\r\n${bulk(rest.join(" "))}`;
  if (name === "REPLY") return rest[0];
  if (name === "SELECT") return "+OK\r\n";
  if (name === "DROP") return (socket.destroy(), "");
  if (/^P?(UN)?SUBSCRIBE$/.test(name))
    return (rest.length ? rest : [""]).map(channel => push(name.toLowerCase(), channel, ":1\r\n")).join("");
  return `*${words.length}\r\n${words.map(bulk).join("")}`;
}
export const server = createServer(socket => {
  let [input, words, count] = ["", [], 0];
  sockets.add(socket);
  socket.on("error", () => {}).on("close", () => sockets.delete(socket));
  socket.setNoDelay().on("data", bytes => {
    input += bytes.toString("latin1");
    for (let end; (end = input.indexOf("\r\n")) > 0;) {
      const size = +input.slice(1, end);
      if (input[0] === "*") [count, input] = [size, input.slice(end + 2)];
      else if (input.length < end + size + 4) return;
      else (words.push(input.substr(end + 2, size)), (input = input.slice(end + size + 4)));
      if (words.length === count) socket.write(answer(socket, words.splice(0)), "latin1");
    }
  });
});
await once(server.listen(0, "127.0.0.1"), "listening");
export const place = `127.0.0.1:${server.address().port}`;
