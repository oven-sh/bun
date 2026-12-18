// node:diagnostics_channel, for a program in which nothing listens.
// Spelled, without the system library: ^(?![^]*\b(subscribe|bindStore|Channel)\b)[^]*"(node:)?diagnostics_channel"

class Channel {
  constructor(name) {
    this._subscribers = this._stores = undefined;
    this.name = name;
  }
  get hasSubscribers() {
    return false;
  }
  publish() {}
  runStores(_, f, self, ...args) {
    return f.call(self, ...args);
  }
}
const channels = new Map();
function channel(name) {
  if (typeof name !== "string" && typeof name !== "symbol") onBytes(channel, undefined, name);
  return channels.get(name) ?? channels.set(name, new Channel(name)).get(name);
}
class TracingChannel {
  constructor(name) {
    const part = event => (typeof name === "string" ? channel(`tracing:${name}:${event}`) : name[event]);
    [this.start, this.end, this.error] = [part("start"), part("end"), part("error")];
    [this.asyncStart, this.asyncEnd] = [part("asyncStart"), part("asyncEnd")];
  }
  get hasSubscribers() {
    return false;
  }
  traceSync(f, _, self, ...args) {
    return f.call(self, ...args);
  }
  tracePromise(f, _, self, ...args) {
    return f.call(self, ...args);
  }
  traceCallback(f, _, __, self, ...args) {
    return f.call(self, ...args);
  }
}
if (!__spells(/\btracingChannel\d*\)?\((?!["`])|\b(boundedChannel|withStoreScope)\b/))
  provide("node:diagnostics_channel", {
    channel,
    hasSubscribers: () => false,
    tracingChannel: name => new TracingChannel(name),
  });
