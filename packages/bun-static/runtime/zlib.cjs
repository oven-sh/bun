// What node:zlib expects of Bun, besides modules.cjs.

const { codecs } = __annotations;

class Handle {
  #token = { id: 0 };
  #state;
  #callback;
  #fullSteps = 0;
  constructor(mode) {
    this.mode = mode;
  }
  open(parameters, size, state, callback, dictionary) {
    codecs.close(this.#token);
    [this.#state, this.#callback] = [state, callback];
    return !!(this.#token = codecs.open(this.mode, parameters, size, dictionary)).id;
  }
  close() {
    codecs.close(this.#token);
  }
  #succeeded(result) {
    if (!result.length) throw $ERR_INVALID_STATE(this.#token.id ? "a range is out of bounds" : "zlib binding closed");
    return result.length === 2 || void this.onerror?.(...result);
  }
  #record(result) {
    // As in system/zlib.js.
    if (result[0] === 0 && ++this.#fullSteps > 8 && codecs.isHeapNearlyFull())
      result = ["Out of memory", -4, "Z_MEM_ERROR"];
    return this.#succeeded(result) && (this.#state.set(result), true);
  }
  writeSync(...args) {
    this.#record(codecs.step(this.#token.id, ...args));
  }
  write(flush, input, ...rest) {
    const bytes = codecs.readable(input);
    // The next step need not copy them again.
    if (this.buffer === input) this.buffer = bytes;
    const result = codecs.step(this.#token.id, flush, bytes, ...rest);
    codecs.soon(() => void (this.#record(result) && this.#callback()));
  }
  writeAllSync(input, most) {
    const output = codecs.whole(this.#token.id, input, most);
    return (this.close(), output?.length <= most ? output : undefined);
  }
  reset() {
    if (this.#token.id) this.#succeeded(codecs.reset(this.#token.id));
  }
  params(level, strategy) {
    this.#succeeded(codecs.change(this.#token.id, level, strategy));
  }
}
const BINDINGS = {
  crc32: __module("zlib").crc32,
  NativeZlib: class extends Handle {
    init(...args) {
      if (!this.open(new Int32Array(args.slice(0, 4)), -1, ...args.slice(4))) throw $ERR_ZLIB_INITIALIZATION_FAILED();
    }
  },
  NativeBrotli: class extends Handle {
    init(parameters, ...rest) {
      return this.open(parameters, -1, ...rest);
    }
  },
  NativeZstd: class extends Handle {
    init(parameters, size, ...rest) {
      if (!this.open(parameters, size ?? -1, ...rest)) throw $ERR_ZLIB_INITIALIZATION_FAILED();
    }
  },
};
function validateFiniteNumber(x, name) {
  if (x === undefined || Number.isNaN(x)) return false;
  if (Number.isFinite(x)) return true;
  throw typeof x === "number"
    ? $ERR_OUT_OF_RANGE(name, "a finite number", x)
    : $ERR_INVALID_ARG_TYPE(name, "number", x);
}

const otherBinding = module.exports.$bindgen;
Object.assign(module.exports, {
  $bindgen: (file, name) => BINDINGS[name] ?? otherBinding(file, name),
  $requireMap: { get() {} },
  $isTypedArrayView: x => ArrayBuffer.isView(x) && !(x instanceof DataView),
});
Object.assign(module.exports.$internal, {
  validateFiniteNumber,
  clampZlibChunkSize: size => size,
  checkRangesOrGetDefault(x, name, least, most, usual) {
    if (!validateFiniteNumber(x, name)) return usual;
    if (x < least || x > most) throw $ERR_OUT_OF_RANGE(name, `>= ${least} and <= ${most}`, x);
    return x;
  },
});
