// The bytes of a long text are counted before it is encoded, which must not take several times as long as that.
const encoder = new TextEncoder();
function fastest(texts) {
  let best = Infinity;
  for (let run = 0; run < 200; run++) {
    const start = performance.now();
    for (const text of texts) if (encoder.encode(text).length < text.length) throw new Error("too short");
    best = Math.min(best, performance.now() - start);
  }
  return best;
}
for (const piece of ["voilà un café très serré, ", "un café pour 2 €, très 😀", "a half \ud83d of a pair, €"]) {
  const text = piece.repeat(2 ** 20 / piece.length + process.argv.length);
  const bytes = encoder.encode(text);
  console.log(bytes.length, new TextDecoder().decode(bytes) === text.toWellFormed());
  if (piece.includes("à")) console.log(fastest([text]) < 1.5 * fastest([text.slice(0, 2 ** 20)]));
}
