// As in Bun, a transfer only copies a buffer while a call has it. A call has a "place", and one or an array of "views".

/** The unfinished calls with views, each at its place. Only a transfer moves them to the counts by buffer, which cost more. */
const uncounted = [];
const users = $prelude.newPrivateMap();
function countUser(call, change) {
  const views = Array.isArray(call.views) ? call.views : [call.views];
  for (let n = 0; n < views.length; n++) {
    const buffer = $prelude.bufferOfBytes(views[n]);
    const count = (users.get(buffer) ?? 0) + change;
    count ? users.set(buffer, count) : users.delete(buffer);
  }
}
$prelude.hooks.staysAttached = buffer => {
  while (uncounted.length) countUser(uncounted.pop(), 1);
  return users.size > 0 && users.get(buffer) > 0;
};
const holdViews = call => (uncounted[(call.place = uncounted.length)] = call);
function releaseViews(call) {
  if (uncounted[call.place] !== call) return countUser(call, -1);
  const last = uncounted.pop();
  if (last !== call) uncounted[(last.place = call.place)] = last;
}

module.exports = { holdViews, releaseViews };
