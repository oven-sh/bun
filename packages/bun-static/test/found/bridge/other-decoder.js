// The engine does the work of such a decoder, and cannot be asked about it in the middle of a message.
const holder = new Bun.Transpiler();
for (const label of ["sjis", "utf-16be", "utf-16", "latin1"]) {
  const decoder = new TextDecoder(label, { fatal: true });
  holder.decoder = decoder;
  console.log(decoder.encoding, holder.decoder.encoding, holder.decoder.decode(Uint8Array.of(0x82, 0xa0)));
}
