import { below, digest, opaque, rounds, see, textOf } from "./common.js";

const pieces = [
  ..."aB1.,'\"_:?)@   \r\u0301\u200d\u{1f468}\u{1f1ef}\u05d0\u30ab",
  "\u65e5\u672c\u8a9e",
  "\u0e44\u0e17\u0e22",
  "Mr. ",
];
for (const granularity of ["word", "sentence"]) {
  const segmenter = new Intl.Segmenter("en", { granularity });
  for (let n = 0; n < 40 * rounds(); n++) {
    const text = textOf(n & 1 ? pieces : [...pieces, "\n"], below(n & 6 ? 30 : 9000));
    const segments = segmenter.segment(text);
    const steps = segments[Symbol.iterator]();
    const [first] = steps;
    let sum = 0;
    for (const { segment, index, isWordLike } of steps) sum = digest(segment + index + isWordLike, sum);
    const other = below(2) ? segments : segmenter.segment(text);
    const some = Array.from({ length: 8 }, () => other.containing(below(text.length + 2) - 1));
    console.log(first?.index, sum, some.map(one => one && [one.index, one.segment.length]).join(" "));
  }
}
see(() => Buffer.from({ valueOf: () => new WebAssembly.Memory({ initial: opaque("a").length }).buffer }).length);
