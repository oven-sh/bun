// Ported from Node.js v26.12.1 lib/internal/test_runner/reporter/v8-serializer.js
const { TypedArrayPrototypeGetLength } = require("internal/test_runner/primordials");
const { DefaultSerializer } = require("internal/v8/serdes");
const { serializeError } = require("internal/error_serdes");

export default async function* v8Reporter(source) {
  const headerSerializer = new DefaultSerializer();
  headerSerializer.writeHeader();
  const headerLength = TypedArrayPrototypeGetLength(headerSerializer.releaseBuffer());

  for await (const item of source) {
    const serializer = new DefaultSerializer();
    const originalError = item.data.details?.error;
    if (originalError) {
      // Error is overridden with a serialized version, so that it can be
      // deserialized in the parent process.
      // Error is restored after serialization.
      item.data.details.error = serializeError(originalError);
    }
    serializer.writeHeader();
    // Add 4 bytes, to later populate with message length
    serializer.writeRawBytes(Buffer.allocUnsafe(4));
    serializer.writeHeader();
    serializer.writeValue(item);

    if (originalError) {
      item.data.details.error = originalError;
    }

    const serializedMessage = serializer.releaseBuffer();
    const serializedMessageLength = serializedMessage.length - (4 + headerLength);

    serializedMessage.set(
      [
        (serializedMessageLength >> 24) & 0xff,
        (serializedMessageLength >> 16) & 0xff,
        (serializedMessageLength >> 8) & 0xff,
        serializedMessageLength & 0xff,
      ],
      headerLength,
    );
    yield serializedMessage;
  }
}
