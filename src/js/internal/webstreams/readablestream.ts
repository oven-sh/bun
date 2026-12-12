const { TransferredReadableStream } = require("internal/worker/transfer_streams");

export default {
  ReadableStream,
  TransferredReadableStream,
  isReadableStream: (value: unknown) => $inheritsReadableStream(value),
  isReadableByteStreamController: (value: unknown) => value instanceof ReadableByteStreamController,
};
