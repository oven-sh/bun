// From Bun's src/js/internal/trace_event_recorder by tools/port-node.ts
"use strict";
var categoryRefs = /* @__PURE__ */ new Map, events = [], tid = 1;
function now() {
  return Math.round(performance.now() * 1000);
}
function setTid(value) {
  tid = value;
}
function getTid() {
  return tid;
}
function isCategoryGroupEnabled(cat) {
  if (categoryRefs.size === 0)
    return !1;
  if (categoryRefs.has(cat))
    return !0;
  if (!cat.includes(","))
    return !1;
  for (let part of cat.split(","))
    if (categoryRefs.has(part))
      return !0;
  return !1;
}
function emitEvent(ph, cat, name, id, data) {
  emitEventWithArgs(ph, cat, name, id, data === void 0 ? {} : { data });
}
function emitEventWithArgs(ph, cat, name, id, args) {
  let event = {
    pid: process.pid,
    tid,
    ts: now(),
    ph,
    cat,
    name
  };
  if (id !== void 0)
    event.id = "0x" + id.toString(16);
  event.args = args === void 0 ? {} : args, events.push(event);
}
var in_default = {
  categoryRefs,
  events,
  now,
  setTid,
  getTid,
  isCategoryGroupEnabled,
  emitEvent,
  emitEventWithArgs
};
module.exports = in_default;
