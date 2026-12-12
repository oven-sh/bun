// Hardcoded module "node:ffi"
// https://github.com/nodejs/node/blob/v26.12.1/lib/ffi.js
const vfs = require("internal/ffi/vfs");

if (require("internal/options").startedAsNode()) require("internal/shared").emitExperimentalWarning("FFI");

const binding = require("internal/ffi/binding");
const NativeDynamicLibrary = binding.DynamicLibrary;

const ObjectFreeze = Object.freeze;
const ReflectConstruct = Reflect.construct;
const SymbolDispose = Symbol.dispose;

function DynamicLibrary(path) {
  const newTarget = new.target;
  if (newTarget === undefined) {
    return NativeDynamicLibrary.$call(this, path);
  }
  const { loader } = vfs;
  if (loader === null || typeof path !== "string") {
    return ReflectConstruct(NativeDynamicLibrary, [path], newTarget);
  }
  return loader(path, pathOfCopy => ReflectConstruct(NativeDynamicLibrary, [path, pathOfCopy], newTarget));
}
Object.defineProperty(DynamicLibrary, "prototype", {
  __proto__: null,
  value: NativeDynamicLibrary.prototype,
  writable: true,
});
Object.defineProperty(DynamicLibrary.prototype, "constructor", {
  __proto__: null,
  configurable: true,
  value: DynamicLibrary,
  writable: true,
});

function dlopen(path, definitions) {
  const lib = new (DynamicLibrary as any)(path);
  try {
    const functions = definitions === undefined ? ObjectFreeze({ __proto__: null }) : lib.getFunctions(definitions);
    return {
      lib,
      functions,
      [SymbolDispose]() {
        lib.close();
      },
    };
  } catch (error) {
    lib.close();
    throw error;
  }
}

function dlclose(handle) {
  handle.close();
}

function dlsym(handle, symbol) {
  return handle.getSymbol(symbol);
}

const suffix = process.platform === "win32" ? "dll" : process.platform === "darwin" ? "dylib" : "so";

const types = ObjectFreeze({
  __proto__: null,
  VOID: "void",
  POINTER: "pointer",
  BUFFER: "buffer",
  ARRAY_BUFFER: "arraybuffer",
  FUNCTION: "function",
  BOOL: "bool",
  CHAR: "char",
  STRING: "string",
  FLOAT: "float",
  DOUBLE: "double",
  INT_8: "int8",
  UINT_8: "uint8",
  INT_16: "int16",
  UINT_16: "uint16",
  INT_32: "int32",
  UINT_32: "uint32",
  INT_64: "int64",
  UINT_64: "uint64",
  FLOAT_32: "float32",
  FLOAT_64: "float64",
});

export default {
  DynamicLibrary,
  dlopen,
  dlclose,
  dlsym,
  exportArrayBuffer: binding.exportArrayBuffer,
  exportArrayBufferView: binding.exportArrayBufferView,
  exportString: binding.exportString,
  exportBuffer: binding.exportBuffer,
  getInt8: binding.getInt8,
  getUint8: binding.getUint8,
  getInt16: binding.getInt16,
  getUint16: binding.getUint16,
  getInt32: binding.getInt32,
  getUint32: binding.getUint32,
  getInt64: binding.getInt64,
  getUint64: binding.getUint64,
  getFloat32: binding.getFloat32,
  getFloat64: binding.getFloat64,
  getCurrentEventLoop: binding.getCurrentEventLoop,
  getRawPointer: binding.getRawPointer,
  setInt8: binding.setInt8,
  setUint8: binding.setUint8,
  setInt16: binding.setInt16,
  setUint16: binding.setUint16,
  setInt32: binding.setInt32,
  setUint32: binding.setUint32,
  setInt64: binding.setInt64,
  setUint64: binding.setUint64,
  setFloat32: binding.setFloat32,
  setFloat64: binding.setFloat64,
  suffix,
  toString: binding.toString,
  toArrayBuffer: binding.toArrayBuffer,
  toBuffer: binding.toBuffer,
  types,
};
