// From Bun's src/js/node/trace_events by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_TRACE_EVENTS_CATEGORY_REQUIRED, $ERR_TRACE_EVENTS_UNAVAILABLE, $isArray } = require("internal/node-natives");
if (!Bun.isMainThread)
  throw $ERR_TRACE_EVENTS_UNAVAILABLE("Trace events are unavailable");
var agent = require("internal/bun/trace_events"), ObjectDefineProperty = Object.defineProperty, kMaxTracingCount = 10, enabledTracingObjects = /* @__PURE__ */ new Set;

class Tracing {
  #categories;
  #enabled = !1;
  constructor(categories) {
    this.#categories = categories, setOwnProperty(this, "enabled", !1), setOwnProperty(this, "categories", categories.join(","));
  }
  enable() {
    if (this.#enabled)
      return;
    if (this.#enabled = !0, setOwnProperty(this, "enabled", !0), agent.enableCategories(this.#categories), enabledTracingObjects.add(this), enabledTracingObjects.size > kMaxTracingCount)
      process.emitWarning(`Possible trace_events memory leak detected. There are more than ${kMaxTracingCount} enabled Tracing objects.`);
  }
  disable() {
    if (!this.#enabled)
      return;
    this.#enabled = !1, setOwnProperty(this, "enabled", !1), agent.disableCategories(this.#categories), enabledTracingObjects.delete(this);
  }
}
function setOwnProperty(tracing, name, value) {
  ObjectDefineProperty(tracing, name, {
    value,
    writable: !1,
    enumerable: !0,
    configurable: !0
  });
}
function createTracing(options) {
  if (typeof options !== "object" || options === null)
    throw $ERR_INVALID_ARG_TYPE("options", "object", options);
  let categories = options.categories;
  if (!$isArray(categories))
    throw $ERR_INVALID_ARG_TYPE("options.categories", "string[]", categories);
  if (categories.length === 0)
    throw $ERR_TRACE_EVENTS_CATEGORY_REQUIRED("At least one category is required");
  for (let category of categories)
    if (typeof category !== "string")
      throw $ERR_INVALID_ARG_TYPE("options.categories", "string[]", category);
  return new Tracing(categories.slice());
}
function getEnabledCategories() {
  return agent.getEnabledCategories();
}
var in_default = {
  createTracing,
  getEnabledCategories
};
module.exports = in_default;
