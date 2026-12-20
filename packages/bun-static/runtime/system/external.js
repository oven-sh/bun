// Code that the engine loads from the disk has the engine's modules. Static code follows what it does to their state.
// Spelled: \b__readsDisk\b

/** For each name, pairs of a subscriber of the engine and the one that stands for it. */
const followers = new Map();
function onChannelChange(method, name, given, transform) {
  const channel = require("node:diagnostics_channel").channel(name);
  if (method.endsWith("Store")) return void channel[method](given, transform);
  const list = followers.getOrInsert(name, []);
  if (method === "subscribe") {
    const follower = message => require("./diagnostics").isFromEngine(message, name) || given(message, name);
    return (list.push([given, follower]), channel.subscribe(follower));
  }
  const at = list.findIndex(pair => pair[0] === given);
  if (at >= 0) channel.unsubscribe(list.splice(at, 1)[0][1]);
  if (!list.length) followers.delete(name);
}
$prelude.followChannels(onChannelChange);

/** The last that were seen. To set the ciphers makes a context. */
const seen = { __proto__: null };
function followDefaults(tls) {
  if (!$prelude.engineLeads()) return;
  for (const key of ["DEFAULT_MIN_VERSION", "DEFAULT_MAX_VERSION", "DEFAULT_ECDH_CURVE", "DEFAULT_CIPHERS"]) {
    const value = $inEngine(`node:tls.${key}`);
    if (value !== seen[key] && (seen[key] = value) !== tls[key]) tls[key] = value;
  }
}

module.exports = { followDefaults };
