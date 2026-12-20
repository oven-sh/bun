const unknown = globalThis.missing ?? (value => value);
console.log(Array.prototype.toLocaleString.call([new Uint8Array(2)]));
console.log(Array.prototype.toLocaleString.call([unknown(new Float64Array([1.5]))]));
console.log(Array.prototype.toLocaleString.call({ length: 1, 0: structuredClone(new Uint8Array(1)) }));
for (const item of [Buffer.from("a"), unknown(Buffer.from("b"))]) {
  try {
    Temporal.ZonedDateTime.from(item);
  } catch (error) {
    console.log(error.name);
  }
}
