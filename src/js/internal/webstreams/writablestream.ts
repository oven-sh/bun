const { TransferredWritableStream } = require("internal/worker/transfer_streams");

export default {
  WritableStream,
  TransferredWritableStream,
  writableStreamDefaultWriterWriteWithRequest:
    require("internal/webstreams_adapters").writableStreamDefaultWriterWriteWithRequest,
  isWritableStream: (value: unknown) => $inheritsWritableStream(value),
};
