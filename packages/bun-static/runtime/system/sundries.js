// Small functions of Bun.
// Spelled: \b(escapeHTML|concatArrayBuffers)\b|\bBun\.allocUnsafe\b

$provide("Bun.escapeHTML", function escapeHTML(given, _) {
  const text = `${given}`;
  // The result could be too long for a string.
  const escaped = text.length > 2 ** 28 ? undefined : $sys.escapedHTML(text);
  return escaped === false ? text : (escaped ?? $leaveToEngine("Bun.escapeHTML", text));
});

const isSize = x => Number.isInteger(x) && x >= 0 && x < 2 ** 31;
$provide("Bun.allocUnsafe", function allocUnsafe(size) {
  return isSize(size) ? new Uint8Array(size) : $leaveToEngine("Bun.allocUnsafe", size);
});
$provide("Bun.concatArrayBuffers", function concatArrayBuffers(...args) {
  const [list, limit = Infinity, asBytes] = args;
  const views = Array.isArray(list) && Array.from(list, $typedArrayOf);
  // One that is empty may be detached.
  const size = views && views.reduce((sum, view) => sum + (view?.byteLength || NaN), 0);
  if (!isSize(size) || !(limit === Infinity || isSize(limit)))
    return $prelude.engine("read", $inEngine("Bun.concatArrayBuffers"), undefined, ...args);
  const bytes = new Uint8Array(Math.min(size, limit));
  for (let n = 0, at = 0; at < bytes.length; at += views[n++].byteLength) {
    const { buffer, byteOffset, byteLength } = views[n];
    bytes.set(new Uint8Array(buffer, byteOffset, Math.min(byteLength, bytes.length - at)), at);
  }
  return asBytes ? bytes : bytes.buffer;
});
