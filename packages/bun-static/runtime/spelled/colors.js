// How many colors the terminal has.
// Spelled, without the system library: \b(hasColors|getColorDepth)\b
// Includes: internal/tty

function colorDepth(env = process.env) {
  return getColorDepth(env);
}
function hasColors(count, env) {
  if (env === undefined && (count === undefined || (typeof count === "object" && count)))
    return this.getColorDepth(count) >= 4;
  return isUpTo(count, 2 ** 31) && count > 1
    ? count <= 2 ** this.getColorDepth(env)
    : !!onBytes(hasColors, this, count, env);
}
addMembers("node:tty.WriteStream.prototype", { getColorDepth: colorDepth, hasColors });
