// The native half of node:zlib, where src/library.ts has compiled that with the program. Each step runs at once.
// Spelled, without the system library: \b__compiled_node_zlib\b

/** One for each codec that may be open. When only this list has it, its stream is gone. */
const tokens = [];
let tokenLimit = 64;
/** Whether the last full collection has left most of them, so that a lesser one would be in vain. */
let areLasting = false;
const closeCodec = token => void (token.id &&= (callNative(Native.codecClose, numberOnly(token.id)), 0));
function closeUnused(isForced) {
  "use shared";
  isForced ? $c_settle_all() : $c_settle();
  for (let n = tokens.length - 1; n >= 0; n--)
    if (!$at(tokens, n).id || $c_has_one_owner($at(tokens, n)))
      (closeCodec($at(tokens, n)), $put(tokens, n, $at(tokens, tokens.length - 1)), $pop(tokens));
}
const resultsOf = count => Array.from({ length: count }, (_, n) => $c_native_take_text(n) ?? $c_native_take_number(n));
__annotations.codecs = {
  soon: f => ($runtimeOnly(), soon(f)),
  open(mode, parameters, size, dictionary) {
    if (($runtimeOnly(), tokens.length >= tokenLimit)) {
      if (!areLasting) closeUnused(false);
      // Native memory does not bring the next collection any closer.
      const start = $c_sys_clock(1);
      if (2 * tokens.length > tokenLimit) closeUnused(true);
      areLasting = 2 * tokens.length > tokenLimit;
      tokenLimit = 2 * tokens.length + 64 + $min(64 * ($c_sys_clock(1) - start), 512);
    }
    const id = nativeNumber(Native.codecOpen, +mode, bytesOf(parameters), +size, bytesOf(dictionary ?? ""));
    const token = $any({ id });
    return ($push(tokens, token), token);
  },
  close: closeCodec,
  isHeapNearlyFull,
  reset: id => resultsOf(callNative(Native.codecReset, +id)),
  change: (id, level, strategy) => resultsOf(callNative(Native.codecChange, +id, +level, +strategy)),
  whole: (id, input, most) => nativeBytes(Native.codecWhole, +id, bytesOf(input), +most),
  readable: input => bytesOf(input ?? ""),
  step(id, flush, input, from, count, out, at, room) {
    const [numbers, source, target] = [
      [+id, +flush, 0, +from, +count, 0, +at, +room],
      bytesOf(input ?? ""),
      bytesOf(out),
    ];
    for (let n = 0; n < 8; n++) $c_native_number(n, numberOnly(numbers[n]));
    const results = resultsOf($c_native_call_on(Native.codecStep | 0, 8, 2, source, 5, target));
    return ($is(out, "host") && out.set(target), results);
  },
};
