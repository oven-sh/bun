// process.binding("stream_wrap"), for the packages that give a net.Socket a handle of their own (handle-thing, so spdy).
class ShutdownWrap {}
class WriteWrap {}

export default {
  ShutdownWrap,
  WriteWrap,
  kReadBytesOrError: 0,
  kArrayBufferOffset: 1,
  kBytesWritten: 2,
  kLastWriteWasAsync: 3,
  kLastWriteErr: 4,
  streamBaseState: new Int32Array(5),
};
