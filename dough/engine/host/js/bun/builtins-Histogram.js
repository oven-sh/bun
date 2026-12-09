// From Bun's src/js/builtins/Histogram by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
function inspectCustom(depth, options) {
  if (!$natives.isHistogram(this))
    return this;
  if (depth < 0)
    return options.stylize(`[${this.constructor.name}]`, "special");
  let { inspect } = require("util"), fields = {
    min: this.min,
    max: this.max,
    mean: this.mean,
    exceeds: this.exceeds,
    stddev: this.stddev,
    count: this.count,
    percentiles: this.percentiles
  }, opts = { ...options, depth: options.depth == null ? null : options.depth - 1 };
  return `Histogram ${inspect(fields, opts)}`;
}
module.exports = {
  inspectCustom
};

// From src/js/builtins/Histogram.ts:
// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/histogram.js#L65
