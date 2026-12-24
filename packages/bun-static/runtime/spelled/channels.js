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
/** Of ever new names. The list is the only owner of those that the program has lost. */
const [passingChannels, placesOfChannels] = [[], new Map()];
let channelLimit = 4096;
function passingChannel(name) {
  "use shared";
  "use rare";
  const place = ($runtimeOnly(), placesOfChannels.get(name));
  if (place !== undefined) return $at(passingChannels, place);
  if (passingChannels.length > channelLimit) {
    let count = 0;
    (placesOfChannels.clear(), $c_settle_all());
    for (let n = 0; n < passingChannels.length; n++)
      if (!$c_has_one_owner($at(passingChannels, n))) $put(passingChannels, count++, $at(passingChannels, n));
    $truncate(passingChannels, count);
    for (let n = 0; n < count; n++) placesOfChannels.set($at(passingChannels, n).name, n);
    channelLimit = 2 * count + 4096 + 16 * $c_dyn_used_pages();
  }
  const made = new Channel(name);
  return (placesOfChannels.set(name, passingChannels.length), $push(passingChannels, made), made);
}
function channel(name) {
  if (typeof name !== "string" && typeof name !== "symbol") onBytes(channel, undefined, name);
  return (
    channels.get(name) ??
    (channels.size < 4096 ? channels.set(name, new Channel(name)).get(name) : passingChannel(name))
  );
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
