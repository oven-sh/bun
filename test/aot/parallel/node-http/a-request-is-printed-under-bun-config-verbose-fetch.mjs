// BUN_CONFIG_VERBOSE_FETCH prints a request of node:http and its response on stderr: the curl command with the body, the head as it was sent with the credential redacted, and the head of the response.
// Env: BUN_CONFIG_VERBOSE_FETCH=curl
import http from "node:http";
import net from "node:net";
const server = net.createServer(socket => {
  socket.on("data", () => socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nX-Reply: yes\r\n\r\nok"));
});
server.listen(0, "127.0.0.1", () => {
  // What is printed has the host and the port of the options, and the port of the server differs from run to run.
  const createConnection = () => net.connect(server.address().port, "127.0.0.1");
  const headers = { "Content-Type": "text/plain", Authorization: "Bearer sekret-token" };
  const options = { host: "example.test", port: 8123, path: "/compiled?q=1", method: "POST", headers, createConnection };
  const req = http.request(options, res => {
    res.resume();
    res.on("end", () => {
      console.log(res.statusCode);
      server.close();
    });
  });
  req.end("payload");
});
