// Hardcoded module "node:stream/web" / "readable-stream/web"
const readableStreamTee = $newCppFunction("streams/JSReadableStream.cpp", "jsFunctionReadableStreamTee", 2);

function ReadableStreamTee(stream: ReadableStream, cloneForBranch2 = false) {
  return readableStreamTee(stream, cloneForBranch2);
}

export default {
  ReadableStream,
  ReadableStreamTee,
  ReadableStreamDefaultReader,
  ReadableStreamBYOBReader,
  ReadableStreamBYOBRequest,
  ReadableByteStreamController,
  ReadableStreamDefaultController,
  TransformStream,
  TransformStreamDefaultController,
  WritableStream,
  WritableStreamDefaultWriter,
  WritableStreamDefaultController,
  ByteLengthQueuingStrategy,
  CountQueuingStrategy,
  TextEncoderStream,
  TextDecoderStream,
  CompressionStream,
  DecompressionStream,
};
