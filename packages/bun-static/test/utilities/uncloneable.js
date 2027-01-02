// Also with inference.
import { checkpoint, log } from "../system/common.js";

const segments = (granularity, text) => new Intl.Segmenter("en", { granularity }).segment(text);
const makers = {
  url: () => new URL("http://a"),
  query: () => new URLSearchParams("a"),
  headers: () => new Headers(),
  response: () => new Response(),
  signal: () => new AbortController().signal,
  event: () => new Event("a"),
  decoder: () => new TextDecoder(),
  timer: () => setTimeout(() => {}, 1e6).unref(),
  segmenter: () => new Intl.Segmenter(),
  graphemes: () => segments("grapheme", "ab"),
  words: () => segments("word", "a b"),
  segmentIterator: () => segments("grapheme", "ab".repeat(9999))[Symbol.iterator](),
  queryIterator: () => new URLSearchParams("a").keys(),
  arrayIterator: () => [1].values(),
  textIterator: () => "a"[Symbol.iterator](),
  matches: () => "a".matchAll(/a/g),
  helper: () => [1].values().take(1),
  // These can be cloned.
  segment: () => segments("word", "a b").containing(0),
  blob: () => new Blob(["a"]),
  heirOfIterator: () => Object.create(Object.getPrototypeOf([].values())),
  instance: () =>
    new (class {
      #hidden;
      shown = 1;
    })(),
};
class Other {}
function outcome(x) {
  try {
    const [copy] = structuredClone([x]);
    return `${copy}${Object.keys(copy)}`;
  } catch (error) {
    return error.name;
  }
}
checkpoint();
for (const [name, make] of Object.entries(makers)) {
  const others = [null, Object.prototype, Other.prototype].map(prototype => Object.setPrototypeOf(make(), prototype));
  log(name, [make(), ...others].map(outcome).join(" "));
}
