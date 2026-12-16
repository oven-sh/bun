// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/blocklist.js

$overriddenName = "[nodejs.util.inspect.custom]";
export function inspectCustom(this: any, depth: number, options) {
  // What inherits from a block list: `Object.create(list)`, or a prototype, which `console.log()` calls this for.
  if (!$bindgen("BlockList.bind.ts", "BlockList").isBlockList(this)) return this;
  // Node returns `this`, which is then printed like this because it has own properties.
  if (depth < 0) return options.stylize(`[${this.constructor.name}]`, "special");

  const inspect = $argument(2) ?? require("internal/shared").loaded.inspect;
  const remainingDepth = options.depth == null ? null : options.depth - 1;
  return `BlockList ${inspect({ rules: this.rules }, { ...options, depth: remainingDepth })}`;
}
