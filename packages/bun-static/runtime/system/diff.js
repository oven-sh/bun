// Bun.diff. static_tier_utilities.rs finds the ranges.

const isLimit = x => x === Infinity || (Number.isInteger(x) && x >= 0);
function changesOf(found, before, after) {
  const changes = [];
  for (let at = 0; at < found.length; at += 3) {
    const [removed, added, count] = [at % 9 === 3, at % 9 === 6, found[at + 2]];
    if (count)
      changes.push({ value: (removed ? before : after).slice(found[at], found[at + 1]), added, removed, count });
  }
  return changes;
}
function hunksOf(found, before, after) {
  const hunks = [];
  for (let at = 0; at < found.length;) {
    const lines = [];
    hunks.push({ oldStart: found[at++], oldLines: found[at++], newStart: found[at++], newLines: found[at++], lines });
    for (let count = found[at++]; count > 0; count--) {
      const sign = found[at++];
      lines.push(
        typeof sign === "string"
          ? sign
          : String.fromCharCode(sign) + (sign === 45 ? before : after).slice(found[at++], found[at++]),
      );
    }
  }
  return hunks;
}
const diff = {};
for (const [kind, name] of ["lines", "words", "chars", "hunks"].entries())
  diff[name] = (before, after, options = {}) => {
    const isPlain = typeof before === "string" && typeof after === "string" && options?.constructor === Object;
    const {
      maxEditLength = Infinity,
      context = 3,
      ignoreCase = false,
      ignoreWhitespace = false,
      ...others
    } = isPlain && options;
    if (
      !isPlain ||
      !isLimit(maxEditLength) ||
      !isLimit(context) ||
      typeof ignoreCase !== "boolean" ||
      typeof ignoreWhitespace !== "boolean" ||
      Object.keys(others).length
    )
      return $leaveToEngine(`Bun.diff.${name}`, before, after, options);
    const found = $sys.textDiff(
      kind,
      before,
      after,
      ignoreCase,
      ignoreWhitespace && kind % 3 === 0,
      maxEditLength,
      context,
    );
    return found && (name === "hunks" ? hunksOf : changesOf)(found, before, after);
  };
$provide("Bun.diff", $completeFromEngine(diff, "Bun.diff", $data.diffNames));
