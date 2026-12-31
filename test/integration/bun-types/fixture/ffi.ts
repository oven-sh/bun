import {
  CFunction,
  CString,
  dlopen,
  FFIType,
  JSCallback,
  read,
  suffix,
  toArrayBuffer,
  toBuffer,
  type Pointer,
} from "bun:ffi";
import * as tsd from "./utilities";

// `suffix` is either "dylib", "so", or "dll" depending on the platform
// you don't have to use "suffix", it's just there for convenience
const path = `libsqlite3.${suffix}`;

const lib = dlopen(
  path, // a library name or file path
  {
    sqlite3_libversion: {
      // no arguments, returns a string
      args: [],
      returns: FFIType.cstring,
    },
    add: {
      args: [FFIType.i32, FFIType.i32],
      returns: FFIType.i32,
    },
    ptr_type: {
      args: [FFIType.pointer],
      returns: FFIType.pointer,
    },
    fn_type: {
      args: [FFIType.function],
      returns: FFIType.function,
    },
    allArgs: {
      args: [
        FFIType.char, // string
        FFIType.int8_t,
        FFIType.i8,
        FFIType.uint8_t,
        FFIType.u8,
        FFIType.int16_t,
        FFIType.i16,
        FFIType.uint16_t,
        FFIType.u16,
        FFIType.int32_t,
        FFIType.i32,
        FFIType.int,
        FFIType.uint32_t,
        FFIType.u32,
        FFIType.int64_t,
        FFIType.i64,
        FFIType.uint64_t,
        FFIType.u64,
        FFIType.double,
        FFIType.f64,
        FFIType.float,
        FFIType.f32,
        FFIType.bool,
        FFIType.ptr,
        FFIType.pointer,
        FFIType.void,
        FFIType.cstring,
        FFIType.i64_fast,
        FFIType.u64_fast,
        FFIType.ptr_bigint,
      ],
      returns: FFIType.void,
    },
  },
);

declare const ptr: Pointer;

tsd.expectType<string | null>(lib.symbols.sqlite3_libversion());
tsd.expectType<number>(lib.symbols.add(1, 2));

tsd.expectType<Pointer | bigint | null>(lib.symbols.ptr_type(ptr));

tsd.expectType<Pointer | bigint | null>(lib.symbols.fn_type(new JSCallback(() => {}, {})));

function _arg(
  ...params: [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    boolean,
    Pointer,
    Pointer,
    // tslint:disable-next-line: void-return
    // eslint-disable-next-line @typescript-eslint/no-invalid-void-type
    void,
    CString,
    number | bigint,
    number | bigint,
    number | bigint,
  ]
) {
  console.log("asdf");
}
_arg;

type libParams = Parameters<(typeof lib)["symbols"]["allArgs"]>;
tsd.expectTypeEquals<libParams[0], number>(true);
tsd.expectTypeEquals<libParams[1], number>(true);
tsd.expectTypeEquals<libParams[2], number>(true);
tsd.expectTypeEquals<libParams[3], number>(true);
tsd.expectTypeEquals<libParams[4], number>(true);
tsd.expectTypeEquals<libParams[5], number>(true);
tsd.expectTypeEquals<libParams[6], number>(true);
tsd.expectTypeEquals<libParams[7], number>(true);
tsd.expectTypeEquals<libParams[8], number>(true);
tsd.expectTypeEquals<libParams[9], number>(true);
tsd.expectTypeEquals<libParams[10], number>(true);
tsd.expectTypeEquals<libParams[11], number>(true);
tsd.expectTypeEquals<libParams[12], number>(true);
tsd.expectTypeEquals<libParams[13], number>(true);
tsd.expectTypeEquals<libParams[14], number>(true);
tsd.expectTypeEquals<libParams[15], number>(true);
tsd.expectTypeEquals<libParams[16], number>(true);
tsd.expectTypeEquals<libParams[17], number>(true);
tsd.expectTypeEquals<libParams[18], number>(true);
tsd.expectTypeEquals<libParams[19], number>(true);
tsd.expectTypeEquals<libParams[20], number>(true);
tsd.expectTypeEquals<libParams[21], number>(true);
tsd.expectTypeEquals<libParams[22], boolean>(true);
tsd.expectTypeEquals<libParams[23], Pointer>(true);
tsd.expectTypeEquals<libParams[24], Pointer>(true);
tsd.expectTypeEquals<libParams[25], undefined>(true);
tsd.expectTypeEquals<libParams[26], CString>(true);
tsd.expectTypeEquals<libParams[27], number | bigint>(true);
tsd.expectTypeEquals<libParams[28], number | bigint>(true);

// tslint:disable-next-line:no-object-literal-type-assertion
const as_const_test = {
  sqlite3_libversion: {
    args: [],
    returns: FFIType.cstring,
  },
  multi_args: {
    args: [FFIType.i32, FFIType.f32],
    returns: FFIType.void,
  },
  no_returns: {
    args: [FFIType.i32],
  },
  no_args: {
    returns: FFIType.i32,
  },
} as const;

const lib2 = dlopen(path, as_const_test);

tsd.expectType<string | null>(lib2.symbols.sqlite3_libversion());
// tslint:disable-next-line:no-void-expression
// eslint-disable-next-line @typescript-eslint/no-invalid-void-type
tsd.expectType<void>(lib2.symbols.multi_args(1, 2));
tsd.expectTypeEquals<ReturnType<(typeof lib2)["symbols"]["no_returns"]>, undefined>(true);
tsd.expectTypeEquals<Parameters<(typeof lib2)["symbols"]["no_args"]>, []>(true);

tsd.expectType<number>(read.u8(ptr));
tsd.expectType<number>(read.u8(ptr, 0));
tsd.expectType<number>(read.i8(ptr, 0));
tsd.expectType<number>(read.u16(ptr, 0));
tsd.expectType<number>(read.i16(ptr, 0));
tsd.expectType<number>(read.u32(ptr, 0));
tsd.expectType<number>(read.i32(ptr, 0));
tsd.expectType<bigint>(read.u64(ptr, 0));
tsd.expectType<bigint>(read.i64(ptr, 0));
tsd.expectType<number>(read.f32(ptr, 0));
tsd.expectType<number>(read.f64(ptr, 0));
tsd.expectType<number>(read.ptr(ptr, 0));
tsd.expectType<number>(read.intptr(ptr, 0));

const bigintPtrLib = dlopen(path, {
  byEnum: { args: [FFIType.ptr_bigint], returns: FFIType.ptr_bigint },
  byLabel: { args: ["ptr_bigint"], returns: "ptr_bigint" },
  mixedArgs: { args: [FFIType.ptr_bigint, "ptr_bigint"], returns: FFIType.ptr_bigint },
} as const);

tsd.expectType<bigint>(bigintPtrLib.symbols.byEnum(1n)).is<bigint>();
tsd.expectType<bigint>(bigintPtrLib.symbols.byEnum(1)).is<bigint>();
tsd.expectType<bigint>(bigintPtrLib.symbols.byLabel(0xb40000755b86d000n)).is<bigint>();
tsd.expectType<bigint>(bigintPtrLib.symbols.mixedArgs(1n, 2n)).is<bigint>();

// @ts-expect-error - null is rejected by ptr_bigint arguments; pass 0n for NULL
bigintPtrLib.symbols.byEnum(null);
// @ts-expect-error - TypedArrays use FFIType.ptr, not FFIType.ptr_bigint
bigintPtrLib.symbols.byLabel(new Uint8Array(8));
// @ts-expect-error - ptr_bigint always returns bigint, never number
const bigintPtrNotNumber: number = bigintPtrLib.symbols.byEnum(1n);

const bigintPtrCf = CFunction({ ptr: 1n, args: [FFIType.ptr_bigint], returns: "ptr_bigint" });
bigintPtrCf;

tsd.expectType<number>(read.u8(0xb40000755b86d000n, 0)).is<number>();
tsd.expectType<bigint>(read.u64(0xb40000755b86d000n, 0)).is<bigint>();
tsd.expectType<string>(new CString(0xb40000755b86d000n)).is<string>();
tsd.expectType<Buffer>(toBuffer(1n, 0, 8, 2n)).is<Buffer>();
tsd.expectType<ArrayBuffer>(toArrayBuffer(1n, 0, 8, 3n, 4n)).is<ArrayBuffer>();
// @ts-expect-error - a sixth argument is not part of toBuffer
toBuffer(1n, 0, 8, 3n, 4n, 5n);
