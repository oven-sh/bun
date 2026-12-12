// This is marked as a constructor because Node.js allows `new Buffer.from`,
// Some legacy dependencies depend on this, see #3638
$constructor;
$overriddenName = "from";
export function from(value, encodingOrOffset, length) {
  if (typeof value === "string") return new $Buffer(value, encodingOrOffset);

  if (typeof value === "number") {
    throw $ERR_INVALID_ARG_TYPE(
      "first argument",
      ["string", "Buffer", "ArrayBuffer", "Array", "Array-like Object"],
      value,
    );
  }

  // The constructor takes any other value as Buffer.from() does.
  return new $Buffer(value, encodingOrOffset, length);
}

export function isBuffer(bufferlike) {
  return bufferlike instanceof $Buffer;
}
