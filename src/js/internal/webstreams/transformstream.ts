const { TransferredTransformStream } = require("internal/worker/transfer_streams");

export default {
  TransformStream,
  TransferredTransformStream,
  isTransformStream: (value: unknown) => $inheritsTransformStream(value),
};
