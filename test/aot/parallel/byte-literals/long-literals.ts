// Long literals give the same bytes and buffers as in plain Bun, below and above the size limit of a typed array with inline storage.
// STATISTIC: ByteLiteralsEncoded = 28
function hashOf(bytes: Uint8Array) {
  let hash = 2166136261;
  for (let index = 0; index < bytes.length; index++) hash = Math.imul(hash ^ bytes[index], 16777619);
  return (hash >>> 0).toString(16);
}
function hexOf(bytes: Uint8Array) {
  let hex = "";
  const shown = Math.min(bytes.length, 40);
  for (let index = 0; index < shown; index++) hex += (bytes[index] < 16 ? "0" : "") + bytes[index].toString(16);
  return bytes.length > shown ? hex + ".." : hex;
}
function prototypeOf(value: object) {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Buffer.prototype
    ? "Buffer.prototype"
    : prototype === Uint8Array.prototype
      ? "Uint8Array.prototype"
      : "another prototype";
}
function describe(bytes: Uint8Array) {
  return [
    "[" + hexOf(bytes) + "]",
    hashOf(bytes),
    "offset " + bytes.byteOffset,
    "of " + bytes.buffer.byteLength,
    "length " + bytes.length,
    prototypeOf(bytes),
    bytes.constructor.name,
    Buffer.isBuffer(bytes) ? "is a Buffer" : "is no Buffer",
    Object.prototype.toString.call(bytes),
    "part: " + prototypeOf(bytes.subarray(0, 1)),
  ].join(" | ");
}
function show(label: string, make: () => Uint8Array) {
  try {
    const first = make();
    const described = describe(first);
    const second = make();
    for (let index = 0; index < first.length; index++) first[index] ^= 0xa5;
    const third = make();
    const areIndependent =
      first !== second &&
      first.buffer !== second.buffer &&
      describe(second) === described &&
      describe(third) === described;
    console.log(label, "|", described, "|", areIndependent ? "independent" : "SHARED");
  } catch (error: any) {
    console.log(label, "| throws", error.name, "|", error.code, "|", error.message);
  }
}
show("1000 ASCII, no encoding", () =>
  Buffer.from(
    "ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 e",
  ),
);
show("1000 ASCII, latin1", () =>
  Buffer.from(
    "ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 e",
    "latin1",
  ),
);
show("1000 ASCII, utf16le", () =>
  Buffer.from(
    "ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 e",
    "utf16le",
  ),
);
show("1000 ASCII, TextEncoder", () =>
  new TextEncoder().encode(
    "ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 e",
  ),
);
show("1000 Latin-1, utf8", () =>
  Buffer.from(
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿ",
    "utf8",
  ),
);
show("1000 Latin-1, latin1", () =>
  Buffer.from(
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿ",
    "latin1",
  ),
);
show("1000 Latin-1, ascii", () =>
  Buffer.from(
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿ",
    "ascii",
  ),
);
show("1000 Latin-1, TextEncoder", () =>
  new TextEncoder().encode(
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿ",
  ),
);
show("1000 wide, utf8", () =>
  Buffer.from(
    "a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€é",
  ),
);
show("1000 wide, latin1", () =>
  Buffer.from(
    "a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€é",
    "latin1",
  ),
);
show("1000 wide, ucs2", () =>
  Buffer.from(
    "a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€é",
    "ucs2",
  ),
);
show("1000 wide, TextEncoder", () =>
  new TextEncoder().encode(
    "a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€é",
  ),
);
show("1000 with astral, utf8", () =>
  Buffer.from(
    "a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀",
  ),
);
show("1000 with astral, TextEncoder", () =>
  new TextEncoder().encode(
    "a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀",
  ),
);
show("1000 bytes of hex, Buffer.from", () =>
  Buffer.from(
    "07eF6dE5cD4bC3aB29A18f07eF6dE5cD5cD4bC3aB29A18f07eF6dE5cD4bC3aB2aB29A18f07eF6dE5cD4bC3aB29A18f07f07eF6dE5cD4bC3aB29A18f07eF6dE5cE5cD4bC3aB29A18f07eF6dE5cD4bC3aB3aB29A18f07eF6dE5cD4bC3aB29A18f08f07eF6dE5cD4bC3aB29A18f07eF6dE5dE5cD4bC3aB29A18f07eF6dE5cD4bC3aC3aB29A18f07eF6dE5cD4bC3aB29A18f18f07eF6dE5cD4bC3aB29A18f07eF6dE6dE5cD4bC3aB29A18f07eF6dE5cD4bC3bC3aB29A18f07eF6dE5cD4bC3aB29A18A18f07eF6dE5cD4bC3aB29A18f07eF6dF6dE5cD4bC3aB29A18f07eF6dE5cD4bC4bC3aB29A18f07eF6dE5cD4bC3aB29A19A18f07eF6dE5cD4bC3aB29A18f07eF6eF6dE5cD4bC3aB29A18f07eF6dE5cD4bD4bC3aB29A18f07eF6dE5cD4bC3aB29A29A18f07eF6dE5cD4bC3aB29A18f07eF7eF6dE5cD4bC3aB29A18f07eF6dE5cD4cD4bC3aB29A18f07eF6dE5cD4bC3aB29B29A18f07eF6dE5cD4bC3aB29A18f07e07eF6dE5cD4bC3aB29A18f07eF6dE5cD5cD4bC3aB29A18f07eF6dE5cD4bC3aB2aB29A18f07eF6dE5cD4bC3aB29A18f07f07eF6dE5cD4bC3aB29A18f07eF6dE5cE5cD4bC3aB29A18f07eF6dE5cD4bC3aB3aB29A18f07eF6dE5cD4bC3aB29A18f08f07eF6dE5cD4bC3aB29A18f07eF6dE5dE5cD4bC3aB29A18f07eF6dE5cD4bC3aC3aB29A18f07eF6dE5cD4bC3aB29A18f18f07eF6dE5cD4bC3aB29A18f07eF6dE6dE5cD4bC3aB29A18f07eF6dE5cD4bC3bC3aB29A18f07eF6dE5cD4bC3aB29A18A18f07eF6dE5cD4bC3aB29A18f07eF6dF6dE5cD4bC3aB29A18f07eF6dE5cD4bC4bC3aB29A18f07eF6dE5cD4bC3aB29A19A18f07eF6dE5cD4bC3aB29A18f07eF6eF6dE5cD4bC3aB29A18f07eF6dE5cD4bD4bC3aB29A18f07eF6dE5cD4bC3aB29A29A18f07eF6dE5cD4bC3aB29A18f07eF7eF6dE5cD4bC3aB29A18f07eF6dE5cD4cD4bC3aB29A18f07eF6dE5cD4bC3aB29B29A18f07eF6dE5cD4bC3aB29A18f07e07eF6dE5cD4bC3aB29A18f07eF6dE5cD5cD4bC3aB29A18f07eF6dE5cD4bC3aB2aB29A18f07eF6dE5cD4bC3aB29A18f07f07eF6dE5cD4bC3aB29A18f07eF6dE5cE5cD4bC3aB29A18f07eF6dE5cD4bC3aB3aB29A18f07eF6dE5cD4bC3aB29A18f08f07eF6dE5cD4bC3aB29A18f07eF6dE5dE5cD4bC3aB29A18f07eF6dE5cD4bC3aC3aB29A18f07eF6dE5cD4bC3aB29A18f18f07eF6dE5cD4bC3aB29A18f07eF6dE6dE5cD4bC3aB29A18f07eF6dE5cD4bC3bC3aB29A18f07eF6dE5cD4bC3aB29A18A18f07eF6dE5cD4bC3aB29A18f07eF6dF6dE5cD4bC3aB29A18f07eF6dE5cD4bC4bC3aB29A18f07eF6dE5cD4bC3aB29A19A18f07eF6dE5cD4bC3aB29A18f07eF6eF6dE5cD4bC3aB29A18f07eF6dE5cD4bD4bC3aB29A18f07eF6dE5cD4bC3aB29A29A18f07eF6dE5cD",
    "hex",
  ),
);
show("1000 bytes of hex, Uint8Array.fromHex", () =>
  Uint8Array.fromHex(
    "07eF6dE5cD4bC3aB29A18f07eF6dE5cD5cD4bC3aB29A18f07eF6dE5cD4bC3aB2aB29A18f07eF6dE5cD4bC3aB29A18f07f07eF6dE5cD4bC3aB29A18f07eF6dE5cE5cD4bC3aB29A18f07eF6dE5cD4bC3aB3aB29A18f07eF6dE5cD4bC3aB29A18f08f07eF6dE5cD4bC3aB29A18f07eF6dE5dE5cD4bC3aB29A18f07eF6dE5cD4bC3aC3aB29A18f07eF6dE5cD4bC3aB29A18f18f07eF6dE5cD4bC3aB29A18f07eF6dE6dE5cD4bC3aB29A18f07eF6dE5cD4bC3bC3aB29A18f07eF6dE5cD4bC3aB29A18A18f07eF6dE5cD4bC3aB29A18f07eF6dF6dE5cD4bC3aB29A18f07eF6dE5cD4bC4bC3aB29A18f07eF6dE5cD4bC3aB29A19A18f07eF6dE5cD4bC3aB29A18f07eF6eF6dE5cD4bC3aB29A18f07eF6dE5cD4bD4bC3aB29A18f07eF6dE5cD4bC3aB29A29A18f07eF6dE5cD4bC3aB29A18f07eF7eF6dE5cD4bC3aB29A18f07eF6dE5cD4cD4bC3aB29A18f07eF6dE5cD4bC3aB29B29A18f07eF6dE5cD4bC3aB29A18f07e07eF6dE5cD4bC3aB29A18f07eF6dE5cD5cD4bC3aB29A18f07eF6dE5cD4bC3aB2aB29A18f07eF6dE5cD4bC3aB29A18f07f07eF6dE5cD4bC3aB29A18f07eF6dE5cE5cD4bC3aB29A18f07eF6dE5cD4bC3aB3aB29A18f07eF6dE5cD4bC3aB29A18f08f07eF6dE5cD4bC3aB29A18f07eF6dE5dE5cD4bC3aB29A18f07eF6dE5cD4bC3aC3aB29A18f07eF6dE5cD4bC3aB29A18f18f07eF6dE5cD4bC3aB29A18f07eF6dE6dE5cD4bC3aB29A18f07eF6dE5cD4bC3bC3aB29A18f07eF6dE5cD4bC3aB29A18A18f07eF6dE5cD4bC3aB29A18f07eF6dF6dE5cD4bC3aB29A18f07eF6dE5cD4bC4bC3aB29A18f07eF6dE5cD4bC3aB29A19A18f07eF6dE5cD4bC3aB29A18f07eF6eF6dE5cD4bC3aB29A18f07eF6dE5cD4bD4bC3aB29A18f07eF6dE5cD4bC3aB29A29A18f07eF6dE5cD4bC3aB29A18f07eF7eF6dE5cD4bC3aB29A18f07eF6dE5cD4cD4bC3aB29A18f07eF6dE5cD4bC3aB29B29A18f07eF6dE5cD4bC3aB29A18f07e07eF6dE5cD4bC3aB29A18f07eF6dE5cD5cD4bC3aB29A18f07eF6dE5cD4bC3aB2aB29A18f07eF6dE5cD4bC3aB29A18f07f07eF6dE5cD4bC3aB29A18f07eF6dE5cE5cD4bC3aB29A18f07eF6dE5cD4bC3aB3aB29A18f07eF6dE5cD4bC3aB29A18f08f07eF6dE5cD4bC3aB29A18f07eF6dE5dE5cD4bC3aB29A18f07eF6dE5cD4bC3aC3aB29A18f07eF6dE5cD4bC3aB29A18f18f07eF6dE5cD4bC3aB29A18f07eF6dE6dE5cD4bC3aB29A18f07eF6dE5cD4bC3bC3aB29A18f07eF6dE5cD4bC3aB29A18A18f07eF6dE5cD4bC3aB29A18f07eF6dF6dE5cD4bC3aB29A18f07eF6dE5cD4bC4bC3aB29A18f07eF6dE5cD4bC3aB29A19A18f07eF6dE5cD4bC3aB29A18f07eF6eF6dE5cD4bC3aB29A18f07eF6dE5cD4bD4bC3aB29A18f07eF6dE5cD4bC3aB29A29A18f07eF6dE5cD",
  ),
);
show("1000 bytes of base64, Buffer.from", () =>
  Buffer.from(
    "AHOVcjqx4/GNUbipw3+FMTahov29ELSZhov29ELSZgnu18DKRYfmt07CJQXelsz6CJQXelsz6BIPWdkry5AHOVcjqx4/GNUbjqx4/GNUbipw3+FMTahov29ELSZgnu18ELSZgnu18DKRYfmt07CJQXelsz6BIPWdlsz6BIPWdkry5AHOVcjqx4/GNUbipw3+GNUbipw3+FMTahov29ELSZgnu18DKRYfnu18DKRYfmt07CJQXelsz6BIPWdkry5AIPWdkry5AHOVcjqx4/GNUbipw3+FMTahpw3+FMTahov29ELSZgnu18DKRYfmt07CKRYfmt07CJQXelsz6BIPWdkry5AHOVcjry5AHOVcjqx4/GNUbipw3+FMTahov29EMTahov29ELSZgnu18DKRYfmt07CJQXelt07CJQXelsz6BIPWdkry5AHOVcjqx4/GOVcjqx4/GNUbipw3+FMTahov29ELSZgnv29ELSZgnu18DKRYfmt07CJQXelsz6BIQXelsz6BIPWdkry5AHOVcjqx4/GNUbipx4/GNUbipw3+FMTahov29ELSZgnu18DKSZgnu18DKRYfmt07CJQXelsz6BIPWdkrz6BIPWdkry5AHOVcjqx4/GNUbipw3+FMUbipw3+FMTahov29ELSZgnu18DKRYfmt18DKRYfmt07CJQXelsz6BIPWdkry5AHOWdkry5AHOVcjqx4/GNUbipw3+FMTahov3+FMTahov29ELSZgnu18DKRYfmt07CJQYfmt07CJQXelsz6BIPWdkry5AHOVcjqx5AHOVcjqx4/GNUbipw3+FMTahov29ELSahov29ELSZgnu18DKRYfmt07CJQXelsz7CJQXelsz6BIPWdkry5AHOVcjqx4/GNUcjqx4/GNUbipw3+FMTahov29ELSZgnu19ELSZgnu18DKRYfmt07CJQXelsz6BIPWelsz6BIPWdkry5AHOVcjqx4/GNUbipw3/GNUbipw3+FMTahov29ELSZgnu18DKRYgnu18DKRYfmt07CJQXelsz6BIPWdkry5BIPWdkry5AHOVcjqx4/GNUbipw3+FMTaipw3+FMTahov29ELSZgnu18DKRYfmt07DKRYfmt07CJQXelsz6BIPWdkry5AHOVckry5AHOVcjqx4/GNUbipw3+FMTahov29FMTahov29ELSZgnu18DKRYfmt07CJQXemt07CJQXelsz6BIPWdkry5AHOVcjqx4/HOVcjqx4/GNUbipw3+FMTahov29ELSZgov29ELSZgnu18DKRYfmt07CJQXelsz6BJQXelsz6BIPWdkry5AHOVc",
    "base64",
  ),
);
show("1000 bytes of base64, Uint8Array.fromBase64", () =>
  Uint8Array.fromBase64(
    "AHOVcjqx4/GNUbipw3+FMTahov29ELSZhov29ELSZgnu18DKRYfmt07CJQXelsz6CJQXelsz6BIPWdkry5AHOVcjqx4/GNUbjqx4/GNUbipw3+FMTahov29ELSZgnu18ELSZgnu18DKRYfmt07CJQXelsz6BIPWdlsz6BIPWdkry5AHOVcjqx4/GNUbipw3+GNUbipw3+FMTahov29ELSZgnu18DKRYfnu18DKRYfmt07CJQXelsz6BIPWdkry5AIPWdkry5AHOVcjqx4/GNUbipw3+FMTahpw3+FMTahov29ELSZgnu18DKRYfmt07CKRYfmt07CJQXelsz6BIPWdkry5AHOVcjry5AHOVcjqx4/GNUbipw3+FMTahov29EMTahov29ELSZgnu18DKRYfmt07CJQXelt07CJQXelsz6BIPWdkry5AHOVcjqx4/GOVcjqx4/GNUbipw3+FMTahov29ELSZgnv29ELSZgnu18DKRYfmt07CJQXelsz6BIQXelsz6BIPWdkry5AHOVcjqx4/GNUbipx4/GNUbipw3+FMTahov29ELSZgnu18DKSZgnu18DKRYfmt07CJQXelsz6BIPWdkrz6BIPWdkry5AHOVcjqx4/GNUbipw3+FMUbipw3+FMTahov29ELSZgnu18DKRYfmt18DKRYfmt07CJQXelsz6BIPWdkry5AHOWdkry5AHOVcjqx4/GNUbipw3+FMTahov3+FMTahov29ELSZgnu18DKRYfmt07CJQYfmt07CJQXelsz6BIPWdkry5AHOVcjqx5AHOVcjqx4/GNUbipw3+FMTahov29ELSahov29ELSZgnu18DKRYfmt07CJQXelsz7CJQXelsz6BIPWdkry5AHOVcjqx4/GNUcjqx4/GNUbipw3+FMTahov29ELSZgnu19ELSZgnu18DKRYfmt07CJQXelsz6BIPWelsz6BIPWdkry5AHOVcjqx4/GNUbipw3/GNUbipw3+FMTahov29ELSZgnu18DKRYgnu18DKRYfmt07CJQXelsz6BIPWdkry5BIPWdkry5AHOVcjqx4/GNUbipw3+FMTaipw3+FMTahov29ELSZgnu18DKRYfmt07DKRYfmt07CJQXelsz6BIPWdkry5AHOVckry5AHOVcjqx4/GNUbipw3+FMTahov29FMTahov29ELSZgnu18DKRYfmt07CJQXemt07CJQXelsz6BIPWdkry5AHOVcjqx4/HOVcjqx4/GNUbipw3+FMTahov29ELSZgov29ELSZgnu18DKRYfmt07CJQXelsz6BJQXelsz6BIPWdkry5AHOVc",
  ),
);
show("1001 ASCII, no encoding", () =>
  Buffer.from(
    "ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 el",
  ),
);
show("1001 ASCII, latin1", () =>
  Buffer.from(
    "ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 el",
    "latin1",
  ),
);
show("1001 ASCII, utf16le", () =>
  Buffer.from(
    "ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 el",
    "utf16le",
  ),
);
show("1001 ASCII, TextEncoder", () =>
  new TextEncoder().encode(
    "ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 elsz6ahov29dkry5.gnu18cjqy5.gnu18cjqx4,fmt07bipw3 elsz6ahpw3 elsz6ahov29dkry5.gnu18cjqx4,gnu18cjqx4,fmt07bipw3 elsz6ahov2 elsz6ahov29dkry5.gnu18cjqx4,fmt18cjqx4,fmt07bipw3 elsz6ahov29dksz6ahov29dkry5.gnu18cjqx4,fmt07bjqx4,fmt07bipw3 elsz6ahov29dkry5ahov29dkry5.gnu18cjqx4,fmt07bipw4,fmt07bipw3 elsz6ahov29dkry5.gnv29dkry5.gnu18cjqx4,fmt07bipw3 emt07bipw3 elsz6ahov29dkry5.gnu18dkry5.gnu18cjqx4,fmt07bipw3 elsz7bipw3 el",
  ),
);
show("1001 Latin-1, utf8", () =>
  Buffer.from(
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿ",
    "utf8",
  ),
);
show("1001 Latin-1, latin1", () =>
  Buffer.from(
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿ",
    "latin1",
  ),
);
show("1001 Latin-1, ascii", () =>
  Buffer.from(
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿ",
    "ascii",
  ),
);
show("1001 Latin-1, TextEncoder", () =>
  new TextEncoder().encode(
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿààààààààààààààààààààààààààààààààccccccccccccccccccccccccccccccccddddddddddddddddddddddddddddddddaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbééééééééééééééééééééééééééééééééÿÿÿÿÿÿÿÿÿ",
  ),
);
show("1001 wide, utf8", () =>
  Buffer.from(
    "a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb",
  ),
);
show("1001 wide, latin1", () =>
  Buffer.from(
    "a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb",
    "latin1",
  ),
);
show("1001 wide, ucs2", () =>
  Buffer.from(
    "a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb",
    "ucs2",
  ),
);
show("1001 wide, TextEncoder", () =>
  new TextEncoder().encode(
    "a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb中a€éb中a€éb中a€éb中a€éb中a€a€éb中a€éb",
  ),
);
show("1001 with astral, utf8", () =>
  Buffer.from(
    "a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€",
  ),
);
show("1001 with astral, TextEncoder", () =>
  new TextEncoder().encode(
    "a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀€a😀a😀€a😀€a😀€",
  ),
);
show("1001 bytes of hex, Buffer.from", () =>
  Buffer.from(
    "07eF6dE5cD4bC3aB29A18f07eF6dE5cD5cD4bC3aB29A18f07eF6dE5cD4bC3aB2aB29A18f07eF6dE5cD4bC3aB29A18f07f07eF6dE5cD4bC3aB29A18f07eF6dE5cE5cD4bC3aB29A18f07eF6dE5cD4bC3aB3aB29A18f07eF6dE5cD4bC3aB29A18f08f07eF6dE5cD4bC3aB29A18f07eF6dE5dE5cD4bC3aB29A18f07eF6dE5cD4bC3aC3aB29A18f07eF6dE5cD4bC3aB29A18f18f07eF6dE5cD4bC3aB29A18f07eF6dE6dE5cD4bC3aB29A18f07eF6dE5cD4bC3bC3aB29A18f07eF6dE5cD4bC3aB29A18A18f07eF6dE5cD4bC3aB29A18f07eF6dF6dE5cD4bC3aB29A18f07eF6dE5cD4bC4bC3aB29A18f07eF6dE5cD4bC3aB29A19A18f07eF6dE5cD4bC3aB29A18f07eF6eF6dE5cD4bC3aB29A18f07eF6dE5cD4bD4bC3aB29A18f07eF6dE5cD4bC3aB29A29A18f07eF6dE5cD4bC3aB29A18f07eF7eF6dE5cD4bC3aB29A18f07eF6dE5cD4cD4bC3aB29A18f07eF6dE5cD4bC3aB29B29A18f07eF6dE5cD4bC3aB29A18f07e07eF6dE5cD4bC3aB29A18f07eF6dE5cD5cD4bC3aB29A18f07eF6dE5cD4bC3aB2aB29A18f07eF6dE5cD4bC3aB29A18f07f07eF6dE5cD4bC3aB29A18f07eF6dE5cE5cD4bC3aB29A18f07eF6dE5cD4bC3aB3aB29A18f07eF6dE5cD4bC3aB29A18f08f07eF6dE5cD4bC3aB29A18f07eF6dE5dE5cD4bC3aB29A18f07eF6dE5cD4bC3aC3aB29A18f07eF6dE5cD4bC3aB29A18f18f07eF6dE5cD4bC3aB29A18f07eF6dE6dE5cD4bC3aB29A18f07eF6dE5cD4bC3bC3aB29A18f07eF6dE5cD4bC3aB29A18A18f07eF6dE5cD4bC3aB29A18f07eF6dF6dE5cD4bC3aB29A18f07eF6dE5cD4bC4bC3aB29A18f07eF6dE5cD4bC3aB29A19A18f07eF6dE5cD4bC3aB29A18f07eF6eF6dE5cD4bC3aB29A18f07eF6dE5cD4bD4bC3aB29A18f07eF6dE5cD4bC3aB29A29A18f07eF6dE5cD4bC3aB29A18f07eF7eF6dE5cD4bC3aB29A18f07eF6dE5cD4cD4bC3aB29A18f07eF6dE5cD4bC3aB29B29A18f07eF6dE5cD4bC3aB29A18f07e07eF6dE5cD4bC3aB29A18f07eF6dE5cD5cD4bC3aB29A18f07eF6dE5cD4bC3aB2aB29A18f07eF6dE5cD4bC3aB29A18f07f07eF6dE5cD4bC3aB29A18f07eF6dE5cE5cD4bC3aB29A18f07eF6dE5cD4bC3aB3aB29A18f07eF6dE5cD4bC3aB29A18f08f07eF6dE5cD4bC3aB29A18f07eF6dE5dE5cD4bC3aB29A18f07eF6dE5cD4bC3aC3aB29A18f07eF6dE5cD4bC3aB29A18f18f07eF6dE5cD4bC3aB29A18f07eF6dE6dE5cD4bC3aB29A18f07eF6dE5cD4bC3bC3aB29A18f07eF6dE5cD4bC3aB29A18A18f07eF6dE5cD4bC3aB29A18f07eF6dF6dE5cD4bC3aB29A18f07eF6dE5cD4bC4bC3aB29A18f07eF6dE5cD4bC3aB29A19A18f07eF6dE5cD4bC3aB29A18f07eF6eF6dE5cD4bC3aB29A18f07eF6dE5cD4bD4bC3aB29A18f07eF6dE5cD4bC3aB29A29A18f07eF6dE5cD4b",
    "hex",
  ),
);
show("1001 bytes of hex, Uint8Array.fromHex", () =>
  Uint8Array.fromHex(
    "07eF6dE5cD4bC3aB29A18f07eF6dE5cD5cD4bC3aB29A18f07eF6dE5cD4bC3aB2aB29A18f07eF6dE5cD4bC3aB29A18f07f07eF6dE5cD4bC3aB29A18f07eF6dE5cE5cD4bC3aB29A18f07eF6dE5cD4bC3aB3aB29A18f07eF6dE5cD4bC3aB29A18f08f07eF6dE5cD4bC3aB29A18f07eF6dE5dE5cD4bC3aB29A18f07eF6dE5cD4bC3aC3aB29A18f07eF6dE5cD4bC3aB29A18f18f07eF6dE5cD4bC3aB29A18f07eF6dE6dE5cD4bC3aB29A18f07eF6dE5cD4bC3bC3aB29A18f07eF6dE5cD4bC3aB29A18A18f07eF6dE5cD4bC3aB29A18f07eF6dF6dE5cD4bC3aB29A18f07eF6dE5cD4bC4bC3aB29A18f07eF6dE5cD4bC3aB29A19A18f07eF6dE5cD4bC3aB29A18f07eF6eF6dE5cD4bC3aB29A18f07eF6dE5cD4bD4bC3aB29A18f07eF6dE5cD4bC3aB29A29A18f07eF6dE5cD4bC3aB29A18f07eF7eF6dE5cD4bC3aB29A18f07eF6dE5cD4cD4bC3aB29A18f07eF6dE5cD4bC3aB29B29A18f07eF6dE5cD4bC3aB29A18f07e07eF6dE5cD4bC3aB29A18f07eF6dE5cD5cD4bC3aB29A18f07eF6dE5cD4bC3aB2aB29A18f07eF6dE5cD4bC3aB29A18f07f07eF6dE5cD4bC3aB29A18f07eF6dE5cE5cD4bC3aB29A18f07eF6dE5cD4bC3aB3aB29A18f07eF6dE5cD4bC3aB29A18f08f07eF6dE5cD4bC3aB29A18f07eF6dE5dE5cD4bC3aB29A18f07eF6dE5cD4bC3aC3aB29A18f07eF6dE5cD4bC3aB29A18f18f07eF6dE5cD4bC3aB29A18f07eF6dE6dE5cD4bC3aB29A18f07eF6dE5cD4bC3bC3aB29A18f07eF6dE5cD4bC3aB29A18A18f07eF6dE5cD4bC3aB29A18f07eF6dF6dE5cD4bC3aB29A18f07eF6dE5cD4bC4bC3aB29A18f07eF6dE5cD4bC3aB29A19A18f07eF6dE5cD4bC3aB29A18f07eF6eF6dE5cD4bC3aB29A18f07eF6dE5cD4bD4bC3aB29A18f07eF6dE5cD4bC3aB29A29A18f07eF6dE5cD4bC3aB29A18f07eF7eF6dE5cD4bC3aB29A18f07eF6dE5cD4cD4bC3aB29A18f07eF6dE5cD4bC3aB29B29A18f07eF6dE5cD4bC3aB29A18f07e07eF6dE5cD4bC3aB29A18f07eF6dE5cD5cD4bC3aB29A18f07eF6dE5cD4bC3aB2aB29A18f07eF6dE5cD4bC3aB29A18f07f07eF6dE5cD4bC3aB29A18f07eF6dE5cE5cD4bC3aB29A18f07eF6dE5cD4bC3aB3aB29A18f07eF6dE5cD4bC3aB29A18f08f07eF6dE5cD4bC3aB29A18f07eF6dE5dE5cD4bC3aB29A18f07eF6dE5cD4bC3aC3aB29A18f07eF6dE5cD4bC3aB29A18f18f07eF6dE5cD4bC3aB29A18f07eF6dE6dE5cD4bC3aB29A18f07eF6dE5cD4bC3bC3aB29A18f07eF6dE5cD4bC3aB29A18A18f07eF6dE5cD4bC3aB29A18f07eF6dF6dE5cD4bC3aB29A18f07eF6dE5cD4bC4bC3aB29A18f07eF6dE5cD4bC3aB29A19A18f07eF6dE5cD4bC3aB29A18f07eF6eF6dE5cD4bC3aB29A18f07eF6dE5cD4bD4bC3aB29A18f07eF6dE5cD4bC3aB29A29A18f07eF6dE5cD4b",
  ),
);
show("1001 bytes of base64, Buffer.from", () =>
  Buffer.from(
    "AHOVcjqx4/GNUbipw3+FMTahov29ELSZhov29ELSZgnu18DKRYfmt07CJQXelsz6CJQXelsz6BIPWdkry5AHOVcjqx4/GNUbjqx4/GNUbipw3+FMTahov29ELSZgnu18ELSZgnu18DKRYfmt07CJQXelsz6BIPWdlsz6BIPWdkry5AHOVcjqx4/GNUbipw3+GNUbipw3+FMTahov29ELSZgnu18DKRYfnu18DKRYfmt07CJQXelsz6BIPWdkry5AIPWdkry5AHOVcjqx4/GNUbipw3+FMTahpw3+FMTahov29ELSZgnu18DKRYfmt07CKRYfmt07CJQXelsz6BIPWdkry5AHOVcjry5AHOVcjqx4/GNUbipw3+FMTahov29EMTahov29ELSZgnu18DKRYfmt07CJQXelt07CJQXelsz6BIPWdkry5AHOVcjqx4/GOVcjqx4/GNUbipw3+FMTahov29ELSZgnv29ELSZgnu18DKRYfmt07CJQXelsz6BIQXelsz6BIPWdkry5AHOVcjqx4/GNUbipx4/GNUbipw3+FMTahov29ELSZgnu18DKSZgnu18DKRYfmt07CJQXelsz6BIPWdkrz6BIPWdkry5AHOVcjqx4/GNUbipw3+FMUbipw3+FMTahov29ELSZgnu18DKRYfmt18DKRYfmt07CJQXelsz6BIPWdkry5AHOWdkry5AHOVcjqx4/GNUbipw3+FMTahov3+FMTahov29ELSZgnu18DKRYfmt07CJQYfmt07CJQXelsz6BIPWdkry5AHOVcjqx5AHOVcjqx4/GNUbipw3+FMTahov29ELSahov29ELSZgnu18DKRYfmt07CJQXelsz7CJQXelsz6BIPWdkry5AHOVcjqx4/GNUcjqx4/GNUbipw3+FMTahov29ELSZgnu19ELSZgnu18DKRYfmt07CJQXelsz6BIPWelsz6BIPWdkry5AHOVcjqx4/GNUbipw3/GNUbipw3+FMTahov29ELSZgnu18DKRYgnu18DKRYfmt07CJQXelsz6BIPWdkry5BIPWdkry5AHOVcjqx4/GNUbipw3+FMTaipw3+FMTahov29ELSZgnu18DKRYfmt07DKRYfmt07CJQXelsz6BIPWdkry5AHOVckry5AHOVcjqx4/GNUbipw3+FMTahov29FMTahov29ELSZgnu18DKRYfmt07CJQXemt07CJQXelsz6BIPWdkry5AHOVcjqx4/HOVcjqx4/GNUbipw3+FMTahov29ELSZgov29ELSZgnu18DKRYfmt07CJQXelsz6BJQXelsz6BIPWdkry5AHOVcj",
    "base64",
  ),
);
show("1001 bytes of base64, Uint8Array.fromBase64", () =>
  Uint8Array.fromBase64(
    "AHOVcjqx4/GNUbipw3+FMTahov29ELSZhov29ELSZgnu18DKRYfmt07CJQXelsz6CJQXelsz6BIPWdkry5AHOVcjqx4/GNUbjqx4/GNUbipw3+FMTahov29ELSZgnu18ELSZgnu18DKRYfmt07CJQXelsz6BIPWdlsz6BIPWdkry5AHOVcjqx4/GNUbipw3+GNUbipw3+FMTahov29ELSZgnu18DKRYfnu18DKRYfmt07CJQXelsz6BIPWdkry5AIPWdkry5AHOVcjqx4/GNUbipw3+FMTahpw3+FMTahov29ELSZgnu18DKRYfmt07CKRYfmt07CJQXelsz6BIPWdkry5AHOVcjry5AHOVcjqx4/GNUbipw3+FMTahov29EMTahov29ELSZgnu18DKRYfmt07CJQXelt07CJQXelsz6BIPWdkry5AHOVcjqx4/GOVcjqx4/GNUbipw3+FMTahov29ELSZgnv29ELSZgnu18DKRYfmt07CJQXelsz6BIQXelsz6BIPWdkry5AHOVcjqx4/GNUbipx4/GNUbipw3+FMTahov29ELSZgnu18DKSZgnu18DKRYfmt07CJQXelsz6BIPWdkrz6BIPWdkry5AHOVcjqx4/GNUbipw3+FMUbipw3+FMTahov29ELSZgnu18DKRYfmt18DKRYfmt07CJQXelsz6BIPWdkry5AHOWdkry5AHOVcjqx4/GNUbipw3+FMTahov3+FMTahov29ELSZgnu18DKRYfmt07CJQYfmt07CJQXelsz6BIPWdkry5AHOVcjqx5AHOVcjqx4/GNUbipw3+FMTahov29ELSahov29ELSZgnu18DKRYfmt07CJQXelsz7CJQXelsz6BIPWdkry5AHOVcjqx4/GNUcjqx4/GNUbipw3+FMTahov29ELSZgnu19ELSZgnu18DKRYfmt07CJQXelsz6BIPWelsz6BIPWdkry5AHOVcjqx4/GNUbipw3/GNUbipw3+FMTahov29ELSZgnu18DKRYgnu18DKRYfmt07CJQXelsz6BIPWdkry5BIPWdkry5AHOVcjqx4/GNUbipw3+FMTaipw3+FMTahov29ELSZgnu18DKRYfmt07DKRYfmt07CJQXelsz6BIPWdkry5AHOVckry5AHOVcjqx4/GNUbipw3+FMTahov29FMTahov29ELSZgnu18DKRYfmt07CJQXemt07CJQXelsz6BIPWdkry5AHOVcjqx4/HOVcjqx4/GNUbipw3+FMTahov29ELSZgov29ELSZgnu18DKRYfmt07CJQXelsz6BJQXelsz6BIPWdkry5AHOVcj",
  ),
);
export {};
