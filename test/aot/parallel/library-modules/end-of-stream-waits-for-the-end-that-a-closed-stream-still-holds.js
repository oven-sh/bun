// An Http2Stream is `closed`, and emits 'aborted', when the HTTP/2 stream closes, and the whole body and its end can still be in the readable buffer then. end-of-stream waits for 'end'
// there and reports no premature close: here for finished(), `for await`, text() and Readable.toWeb() over a request whose response has closed, and for streams of the program's own
// that say `closed` or emit 'aborted' before or after their end was pushed, that are destroyed unread, or whose writable side is open.
const http2 = require("node:http2");
const { once } = require("node:events");
const { Duplex, Readable, finished } = require("node:stream");
const { text } = require("node:stream/consumers");

function closable(Type = Readable) {
  const stream = new Type({ read() {}, write() {}, autoDestroy: false });
  stream.aborted = false;
  let closed = false;
  Object.defineProperty(stream, "closed", { get: () => closed, set: value => void (closed = value) });
  return stream;
}

function settled(label, stream, then) {
  return new Promise(resolve => {
    let body = "";
    finished(stream, error => {
      console.log(label, error ? error.code : "no error", JSON.stringify(body), stream.listenerCount("aborted"));
      resolve();
    });
    console.log(label, "listeners", stream.listenerCount("aborted"), stream.listenerCount("end"));
    then(() => stream.on("data", chunk => (body += chunk)));
  });
}

const readers = {
  "for await": async stream => {
    let body = "";
    for await (const chunk of stream) body += chunk;
    return body;
  },
  finished: stream =>
    new Promise((resolve, reject) => {
      let body = "";
      finished(stream, { writable: false }, error => (error ? reject(error) : resolve(body)));
      stream.on("data", chunk => (body += chunk));
    }),
  text,
  toWeb: stream => text(Readable.toWeb(stream)),
};

async function main() {
  {
    const stream = closable();
    stream.push("body");
    stream.push(null);
    stream.closed = true;
    await settled("closed with its body and end pushed", stream, read => setImmediate(read));
  }
  {
    const stream = closable();
    stream.push("body");
    await settled("aborted behind its end", stream, read => {
      stream.push(null);
      stream.aborted = true;
      stream.emit("aborted");
      setImmediate(read);
    });
  }
  {
    const stream = closable();
    stream.push("body");
    await settled("aborted ahead of its end", stream, () => {
      stream.aborted = true;
      stream.emit("aborted");
    });
  }
  {
    const stream = closable();
    stream.push("body");
    stream.closed = true;
    await settled("closed ahead of its end", stream, () => {});
  }
  {
    const stream = closable();
    stream.push("body");
    stream.push(null);
    stream.closed = true;
    await settled("destroyed unread", stream, () => setImmediate(() => stream.destroy()));
  }
  {
    const stream = closable(Duplex);
    stream.push("body");
    stream.push(null);
    stream.closed = true;
    await settled("closed with its writable side open", stream, () => {});
  }

  const server = http2.createServer();
  server.on("stream", stream => {
    stream.resume();
    stream.respond({ ":status": 200 });
    stream.end("whole response");
  });
  server.listen(0);
  await once(server, "listening");
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  for (const [name, read] of Object.entries(readers)) {
    const request = client.request({ ":method": "POST" });
    request.end("request");
    await once(request, "response");
    while (!request.closed) await new Promise(setImmediate);
    const state = [request.destroyed, request.readableLength, request.rstCode].join();
    console.log("request", name, state, await read(request).catch(error => error.code));
  }
  client.close();
  server.close();
}

main();
