// Bun joins the values of a header that a request repeats, so its name takes room only once.

/** The names of a usual request take less. */
const USUAL_NAMES_SIZE = 768;
/** What "firstField" of an Exchange is asked for. */
const NEED_FIRST_VALUE = ["range", "if-range", "sec-fetch-dest"];
function mergeRepetitions(text) {
  let size = 0;
  for (let at = 0, end; (end = text.indexOf("\n", at)) >= 0; at = text.indexOf("\n", end + 1) + 1) size += end - at;
  if (size <= USUAL_NAMES_SIZE) return text;
  const [lines, out, positions] = [text.split("\n"), [], new Map()];
  let saved = 0;
  for (let n = 0; n + 1 < lines.length; n += 2) {
    const key = lines[n].toLowerCase();
    const at = positions.get(key);
    if (at) ((out[at] += (key === "cookie" ? "; " : ", ") + lines[n + 1]), (saved += key.length));
    else {
      const staysApart = key === "set-cookie" || (at === undefined && NEED_FIRST_VALUE.includes(key));
      (out.push(lines[n], lines[n + 1]), positions.set(key, staysApart ? 0 : out.length - 1));
    }
  }
  return saved > USUAL_NAMES_SIZE / 4 ? (out.push(""), out.join("\n")) : text;
}
/** Until then, only a sample of the requests is searched, at irregular distances. */
let [hasSeenRepetitions, skips] = [false, 0];
/** Equivalent lines of a request, in which a repeated name may no longer take room each time. */
function withFewRepetitions(lines) {
  if (lines.length <= USUAL_NAMES_SIZE || (!hasSeenRepetitions && skips-- > 0)) return lines;
  skips = (($prelude.clock(1) * 1e6) % 61) | 0;
  if (!$sys.usesFifthOfMemory()) return lines;
  const merged = mergeRepetitions(lines);
  return ((hasSeenRepetitions ||= merged.length < lines.length), merged);
}

module.exports = { withFewRepetitions };
