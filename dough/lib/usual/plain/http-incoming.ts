"use dough";
import { finished, Readable } from "node:stream";

const ONCE = new Set("age authorization content-length content-type etag expires from host if-modified-since if-unmodified-since last-modified location max-forwards proxy-authorization referer retry-after server user-agent".split(" "));
const kStop = Symbol("stop");

export const reset = message => Object.assign(new Error(message), { code: "ECONNRESET" });

export function IncomingMessage(socket) {
  Object.assign(this, { aborted: false, _consuming: false, _dumped: false, complete: false, _closed: false, rawTrailers: [] });
  Readable.call(this, socket ? { highWaterMark: socket.readableHighWaterMark } : undefined);
  Object.assign(this, { socket, httpVersionMajor: null, httpVersionMinor: null, httpVersion: null, rawHeaders: [], joinDuplicateHeaders: false, upgrade: null, url: "", method: null, statusCode: null, statusMessage: null, client: socket });
  this._readableState.readingMore = true;
}

Object.setPrototypeOf(IncomingMessage.prototype, Readable.prototype);
Object.setPrototypeOf(IncomingMessage, Readable);

for (const [name, from, isDistinct] of [["headers", "rawHeaders"], ["headersDistinct", "rawHeaders", true], ["trailers", "rawTrailers"], ["trailersDistinct", "rawTrailers", true]]) {
  const key = Symbol(name);
  Object.defineProperty(IncomingMessage.prototype, name, {
    get() {
      if (this[key]) return this[key];
      const all = (this[key] = isDistinct ? { __proto__: null } : {}), fields = this[from] ?? [];
      for (let i = 0; i < fields.length; i += 2) this[isDistinct ? "_addHeaderLineDistinct" : "_addHeaderLine"](fields[i], fields[i + 1], all);
      return all;
    },
    set(value) {
      this[key] = value;
    },
  });
}

Object.defineProperties(IncomingMessage.prototype, {
  connection: {
    get() {
      return this.socket;
    },
    set(socket) {
      this.socket = socket;
    },
  },
  signal: {
    configurable: true,
    get() {
      if (this[kStop]) return this[kStop].signal;
      const stop = (this[kStop] = new AbortController());
      if (this.destroyed) stop.abort();
      else this.once("close", () => stop.abort());
      return stop.signal;
    },
  },
});

function readOn(socket) {
  if (socket?.readable) socket.resume();
}

Object.assign(IncomingMessage.prototype, {
  setTimeout(ms, done) {
    if (done) this.on("timeout", done);
    this.socket?.setTimeout(ms);
    return this;
  },

  _read() {
    if (!this._consuming) (this._readableState.readingMore = false), (this._consuming = true);
    readOn(this.socket);
  },

  _destroy(e, done) {
    if (!this.readableEnded || !this.complete) (this.aborted = true), this.emit("aborted");
    const { socket } = this, tell = why => process.nextTick(() => (this.listenerCount("error") === 0 ? done() : done(why)));
    if (socket && !socket.destroyed && this.aborted) {
      socket.destroy(e);
      const stop = finished(socket, other => (stop(), tell((other?.code !== "ERR_STREAM_PREMATURE_CLOSE" && other) || e)));
    } else if (e == null && !this.aborted) {
      done();
    } else {
      if (!socket && !this.complete) readOn(this.client);
      tell(e);
    }
  },

  _addHeaderLine(field, value, all) {
    const name = field.toLowerCase();
    if (name === "set-cookie") all[name] !== undefined ? all[name].push(value) : (all[name] = [value]);
    else if (!ONCE.has(name)) all[name] = typeof all[name] === "string" ? all[name] + (name === "cookie" ? "; " : ", ") + value : value;
    else if (all[name] === undefined) all[name] = value;
    else if (this.joinDuplicateHeaders) all[name] += ", " + value;
  },

  _addHeaderLineDistinct(field, value, all) {
    (all[field.toLowerCase()] ||= []).push(value);
  },

  _dump() {
    if (this._dumped) return;
    this._dumped = true;
    this.removeAllListeners("data");
    if (this._readableState.ended && !this.destroyed && this.readableLength === 0) this.read(0);
    else this.resume();
  },
});

$$unlisted(IncomingMessage.prototype, "_addHeaderLines _dumpAndCloseReadable");

export function feeding(socket, now) {
  return {
    body: part => void (now()._dumped || now().push(part) || socket.pause()),
    end(trailers) {
      if (trailers.length > 0) Object.assign(now(), { rawTrailers: trailers, trailers: undefined, trailersDistinct: undefined });
      now().complete = true;
      now().push(null);
      readOn(socket);
    },
  };
}
