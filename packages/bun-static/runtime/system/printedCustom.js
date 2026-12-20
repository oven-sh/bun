// Calls the method with which an object inspects itself, as JSC__JSValue__callCustomInspectFunction.

let inColor;

function callCustom(custom, object, depth, { hasColors, maxDepth }) {
  if (custom === Buffer.prototype.inspect && $prelude.pathOf(custom))
    return $prelude.apply(custom, object, [depth, {}]);
  const { inspect } = require("internal/util/inspect");
  const styles = require("builtins/UtilInspect");
  const stylize = hasColors ? (inColor ??= styles.getStylizeWithColor(inspect)) : styles.stylizeWithNoColor;
  return $prelude.apply(custom, object, [depth, { stylize, depth: maxDepth, colors: hasColors }, inspect]);
}

module.exports = { callCustom };
