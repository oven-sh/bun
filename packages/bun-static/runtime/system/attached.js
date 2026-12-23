// As in Bun, a transfer only copies a buffer while a call has it. A call has a "place", and one or an array of "views".

/** The unfinished calls with views, each at its place. Only a transfer moves them to the counts by buffer, which cost more. */
const uncounted = [];
const users = $prelude.newPrivateMap();
/** The engine is told of a buffer that it has. It learns of any other when it gets that. */
function countUser(call, change, tellsEngine = true) {
  const views = Array.isArray(call.views) ? call.views : [call.views];
  for (let n = 0; n < views.length; n++) {
    const buffer = $prelude.isHost(views[n]) ? (views[n].buffer ?? views[n]) : $prelude.bufferOfBytes(views[n]);
    const count = (users.get(buffer) ?? 0) + change;
    count ? users.set(buffer, count) : users.delete(buffer);
    if (tellsEngine && count === +(change > 0) && $prelude.engineHas(buffer)) $prelude.engine("pin", buffer, !!count);
  }
}
$prelude.hooks.staysAttached = buffer => {
  while (uncounted.length) countUser(uncounted.pop(), 1, false);
  return users.size > 0 && users.get(buffer) > 0;
};
const isInEngine = view => $prelude.engineHas($prelude.knownBufferOf(view) ?? view);
function holdViews(call) {
  const { views } = call;
  // Code in the engine would not ask before a transfer.
  if (Array.isArray(views) ? views.some(isInEngine) : isInEngine(views)) countUser(call, 1);
  else uncounted[(call.place = uncounted.length)] = call;
  return call;
}
function releaseViews(call) {
  if (uncounted[call.place] !== call) return countUser(call, -1);
  const last = uncounted.pop();
  if (last !== call) uncounted[(last.place = call.place)] = last;
}

module.exports = { holdViews, releaseViews };
