import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::node::node_zlib_binding" });

export const crc32 = b.fn({
  args: {
    data: b.bytes({ from: ["string", "buffer"], refuse: ["stringObject"] }),
    value: b.u32.validateInteger().default(0),
  },
  expected: { data: ["Buffer", "TypedArray", "DataView", "string"] },
  returns: b.u32,
});

const method = { capability: "js", throws: true, passThis: true, length: 0 } as const;
const write = {
  ...method,
  args: {
    flush: b.any,
    in_: b.any,
    inOff: b.any,
    inLen: b.any,
    out: b.any,
    outOff: b.any,
    outLen: b.any,
  },
} as const;
const pinned = b.bytes({ from: ["buffer"], held: "pinned" });
const int32 = b.i32.validateInteger();

/** The native handle of a `node:zlib` stream: `kHandle` in `src/js/node/zlib.ts`. */
const compressionStream = <Init extends object, Params extends object>(
  rustPath: string,
  [firstMode, lastMode]: readonly [number, number],
  init: Init,
  params: Params,
) =>
  b.class({
    rustPath,
    rustTraits: ["crate::node::node_zlib_binding::CompressionStreamImpl"],
    estimatedSize: true,
    construct: { args: { mode: b.u8.validateInteger(firstMode, lastMode) }, length: 0 },
    internalFields: ["writeCallback", "errorCallback", "pendingInput", "pendingOutput", "writeResult"],
    proto: {
      close: {},
      init: { ...method, ...init },
      onerror: { getter: b.any, setter: { capability: "js" }, passThis: true },
      params,
      reset: method,
      write: { ...write, args: { ...write.args, nextOutLen: b.f64.default(0) } },
      writeSync: { ...write, returns: b.f64.optional },
      writeAll: { ...method, args: { in_: pinned, maxOutputLength: b.f64, callback: b.any }, returns: b.bool },
      writeAllSync: {
        ...method,
        capability: "heap",
        args: { in_: b.bytes({ from: ["string", "buffer"] }), maxOutputLength: b.f64 },
        returns: b.bufferSource.optional,
      },
    },
  });

export const NativeZlib = compressionStream(
  "crate::node::zlib::native_zlib::NativeZlib",
  [0, 7],
  {
    args: {
      windowBits: int32,
      level: int32,
      memLevel: int32,
      strategy: int32,
      writeState: b.any,
      processCallback: b.any.ifPassed,
      dictionary: b.any.orAbsent,
      rejectGarbageAfterEnd: b.bool.default(false),
    },
  },
  { ...method, args: { level: int32, strategy: int32 } },
);

export const NativeBrotli = compressionStream(
  "crate::node::zlib::native_brotli::NativeBrotli",
  [8, 9],
  { args: { initParamsArray: b.any, writeState: b.any, processCallback: b.any, dictionary: b.any }, returns: b.bool },
  {},
);

export const NativeZstd = compressionStream(
  "crate::node::zlib::native_zstd::NativeZstd",
  [10, 11],
  {
    args: {
      initParamsArray: b.any,
      pledgedSrcSize: b.any,
      writeState: b.any,
      processCallback: b.any,
      dictionary: b.any,
      rejectGarbageAfterEnd: b.bool.default(false),
    },
  },
  {},
);
