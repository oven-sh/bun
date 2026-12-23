// A constructor can use a feature only where an operand meets a condition: `new DecompressionStream(format)` uses Brotli for the text "brotli" alone.
// Only a call of the constructor has that operand, so the prototype object of the class uses no such feature.
import { builtinFeatureUses } from "bun:internal-for-testing";
import { expect, test } from "bun:test";

test("the prototype objects of the codec streams use no codec", () => {
  const entries = builtinFeatureUses();
  const usesOf = (path: string) => entries.find(entry => entry.path === path)!.uses;
  const codecs = ["BrotliEncoder", "BrotliDecoder", "ZstdCompressor"];
  expect({
    CompressionStream: usesOf("CompressionStream").filter(use => codecs.includes(use.feature)),
    DecompressionStream: usesOf("DecompressionStream").filter(use => codecs.includes(use.feature)),
    prototypes: ["CompressionStream.prototype", "DecompressionStream.prototype"].map(path =>
      usesOf(path)
        .map(use => use.feature)
        .sort(),
    ),
  }).toEqual({
    CompressionStream: [
      { feature: "BrotliEncoder", isConditional: true },
      { feature: "ZstdCompressor", isConditional: true },
    ],
    DecompressionStream: [{ feature: "BrotliDecoder", isConditional: true }],
    prototypes: [
      ["CompressionStream", "CompressionStreams", "WebStreams"],
      ["CompressionStreams", "DecompressionStream", "WebStreams"],
    ],
  });
});
