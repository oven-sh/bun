// The host APIs that programs call in their loops, where a trip to the engine would cost more than the call itself.
// Only ordinary input is handled here. The engine does the rest, and words the errors. prelude.js explains the notation.

const askModule = (module, name, ...args) => ask("this input to a host API", module, name, ...args);
/** For arguments that the function is known to reject. */
const refuse = (module, name, ...args) => throwTypeError(askModule(module, name, ...args));
const isUpTo = (x, limit) => typeof x === "number" && x === (x | 0) && x >= 0 && x <= limit;
/** The same for a position in a view. */
const isOffset = MAX_BYTES < 2 ** 31 ? isUpTo : (x, limit) => typeof x === "number" && x === x >>> 0 && x <= limit;
/** The engine's version of a function, for arguments that the static one does not take. */
const fallBack = (f, self, ...args) =>
  __mixed ? forward(f, self, ...args) : $c_sys_trap("these arguments of a host API");
/** Each function keeps the name, the length and the other members of the one that it stands for. */
function provide(path, functions) {
  for (const name in functions) HOST[path ? `${path}.${name}` : name] = functions[name];
}
/** Tells util.promisify that the callback gets no more than an error and a value. */
const takesCallback = f => Object.defineProperty(f, "$$takesCallback", { value: true });
const addMembers = (path, members) =>
  Object.defineProperties((HOST[path] ??= {}), Object.getOwnPropertyDescriptors(members));
const addUnlisted = (path, key, value) => Object.defineProperty((HOST[path] ??= {}), key, hidden(value));
function provideClass(path, constructor, members) {
  HOST[path] = constructor;
  addMembers(`${path}.prototype`, members);
  addUnlisted(`${path}.prototype`, Symbol.toStringTag, path.replace(/^node:\w+\./, ""));
}
const numberOnly = x => (typeof x === "number" ? x : NaN);

/** The numbers of the functions in static_tier/natives. */
const Native = __data.natives;
const isTooLongForNatives = bytes => MAX_BYTES >= 2 ** 31 && bytes.length >= 2 ** 31;
/** Takes primitives and bytes. Returns how many results there are for `$c_native_take_number` and its like. */
function callNative(number, ...args) {
  for (let n = 0; n < args.length; n++) {
    const x = $at(args, n);
    if (typeof x === "string") $c_native_text(n, x);
    else if ($is(x, "typed")) isTooLongForNatives(x) ? throwTooLong() : $c_native_bytes(n, x);
    else $c_native_number(n, typeof x === "number" ? x : +(x === true));
  }
  return $c_native_call(number | 0, args.length);
}
const nativeText = (...call) => (callNative(...call), $c_native_take_text(0));
const nativeNumber = (...call) => (callNative(...call), $c_native_take_number(0));
function nativeBytes(...call) {
  const bytes = callNative(...call) ? $typed("Buffer", $c_native_take_number(0) >>> 0) : undefined;
  return (bytes && $c_native_take_bytes(0, bytes), bytes);
}
/** For a codec, which reads its input where that is. Undefined also if the output finds no room. */
function takeOutput(count) {
  if (count && $c_native_has_room()) {
    const bytes = $typed("Buffer", 0);
    return ($c_native_take_room(bytes), bytes);
  }
  const size = count ? $c_native_take_number(0) : Infinity;
  const fits = size <= HUGE || (size <= mostOutput(size) && $c_has_room_for_bytes(size >>> 0));
  const bytes = $typed("Buffer", fits ? size >>> 0 : 0);
  return ($c_native_take_bytes(0, bytes), fits ? bytes : undefined);
}
const mostOutput = most => $min(most, __leavesBytes ? 2 ** 29 : MAX_BYTES);
function wholeOutput(codec, data, most) {
  const prepare = () => ($c_native_number(0, codec), $c_native_number(2, mostOutput(most)));
  if (typeof data === "string") {
    const count = (prepare(), $c_native_call_on_text(Native.codecWhole | 0, 3, 1, data));
    if (count !== 1) return takeOutput(count);
  }
  const input = bytesOf(data);
  return (prepare(), takeOutput($c_native_call_on(Native.codecWhole | 0, 3, 1, input, 1, input)));
}

// Buffer. "Binary" is a string with one character for each byte.

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_URL = `${BASE64.slice(0, 62)}-_`;
const SEXTETS = Int8Array.from({ length: 128 }, (_, c) =>
  Math.max(...[BASE64, BASE64_URL].map(digits => digits.indexOf(String.fromCharCode(c)))),
);
const isUTF8 = encoding => encoding === "utf8" || encoding === "utf-8";
const isLatin1 = encoding => encoding === "latin1" || encoding === "binary";
const isUTF16 = encoding =>
  encoding === "utf16le" || encoding === "ucs2" || encoding === "utf-16le" || encoding === "ucs-2";
const isBytes = x => $is(x, "typed") && (__open ? x.$$format === 1 : x instanceof Uint8Array);
/** An ArrayBuffer or a SharedArrayBuffer. */
const isAnyBuffer = x => $is(x, "object") && $hasOwn(x, "$$bytes");
const NIBBLES = Int8Array.from({ length: 128 }, (_, c) => digitValue(c));
function unpackDigits(text, bits) {
  if (text.length > HUGE) needRoom(32 + (text.length >> 3) * bits);
  return $c_str_undigits(text, bits === 6 ? SEXTETS : NIBBLES, bits);
}
/** As BufferEncodingType, or negative. */
// prettier-ignore
const codeOfEncoding = name => isUTF8(name) ? 0 : isLatin1(name) ? 3 : name === "hex" ? 7 : name === "base64" ? 5 : name === "ascii" ? 4 : name === "base64url" ? 6 : isUTF16(name) ? 2 : -1;
function encodingOf(name) {
  const code = codeOfEncoding(name);
  return code < 0 && typeof name === "string" ? codeOfEncoding($c_str_case(name, 0)) : code;
}
function toBinarySlowly(text, encoding) {
  "use shared";
  "use rare";
  const code = encodingOf(encoding);
  if (code < 0) return ask("encoding text", text, encoding, "latin1");
  if (code < 5) return code === 0 ? utf8Of(text) : code === 2 ? utf16Of(text) : text;
  if (text.length > HUGE) (needRoom(text.length), needBuffer(text.length));
  const bytes = $typed("Buffer", text.length);
  return $c_bytes_text(bytes, 0, $c_bytes_encode(bytes, 0, bytes.length, text, code), 0);
}
function fromBinarySlowly(binary, encoding) {
  "use shared";
  "use rare";
  if (binary.length > HUGE) needBuffer(binary.length);
  const [code, bytes] = [encodingOf(encoding), filledWith($typed("Buffer", binary.length), binary)];
  if (code < 0) return ask("encoding text", binary, "latin1", encoding);
  for (let i = 0; code === 4 && i < bytes.length; i++) bytes[i] &= 127;
  return textOfBytes(bytes, 0, bytes.length, code === 4 ? "latin1" : textOnly($c_str_case(encoding, 0)));
}
function isTooLongToEncode(text, encoding) {
  "use shared";
  "use rare";
  const code = encodingOf(encoding);
  return (code < 1 ? $c_str_utf8_size(text) : code === 2 ? 2 * text.length : text.length) > MAX_BYTES;
}
function toBinary(text, encoding) {
  if (isUTF8(encoding) || encoding === "UTF-8") return utf8Of(text);
  if (isUTF16(encoding)) return utf16Of(text);
  if (isLatin1(encoding) || encoding === "ascii") return text;
  const binary =
    encoding === "hex"
      ? unpackDigits(text, 4)
      : encoding === "base64" || encoding === "base64url"
        ? unpackDigits(text, 6)
        : undefined;
  return binary ?? toBinarySlowly(text, encoding);
}
function textOfBytes(bytes, from, to, encoding) {
  if (to - from > HUGE) needRoomToDecode(bytes, from, to, encoding);
  if (isUTF8(encoding) || encoding === "UTF-8") return $c_bytes_text(bytes, from, to, 1);
  if (isUTF16(encoding)) return $c_bytes_utf16(bytes, from, to);
  if (encoding === "hex") return $c_bytes_digits(bytes, from, to, "0123456789abcdef", 0);
  if (encoding === "base64") return $c_bytes_digits(bytes, from, to, BASE64, 1);
  if (encoding === "base64url") return $c_bytes_digits(bytes, from, to, BASE64_URL, 0);
  const binary = $c_bytes_text(bytes, from, to, 0);
  if (!binary && bytes.length && encodingOf(encoding) < 0) ask("encoding text", " ", "latin1", encoding);
  return isLatin1(encoding) || (encoding === "ascii" && $c_str_utf8_size(binary) === binary.length)
    ? binary
    : fromBinarySlowly(binary, textOnly(encoding));
}
const storageOf = view => view;
const filledWith = (bytes, binary) => ($c_bytes_write(bytes, 0, binary), bytes);
/** A copy if it is a Uint8Array of the engine, or with `anyView` any view of the engine. */
function localBytes(x, anyView, anySize) {
  const size = $is(x, "host") ? $c_host_view_size(idOf(x) | 0, anySize ? 3 : +!anyView) : -1;
  if (!$is(x, "host") || size < 0 || (__leavesBytes && size > 2 ** 29)) return x;
  if (size > HUGE) needRoomForBytes(size);
  const copy = $typed("Buffer", size);
  return ($c_host_view_copy(idOf(x) | 0, copy), copy);
}
const isWorthLending = x => $is(x, "host") && $c_host_view_size(idOf(x) | 0, 3) > HUGE;
/** As bytesOf, for a caller that is done with them before the engine or the program's own code runs. */
function borrowedBytes(data) {
  const lent = $is(data, "host") && isWorthLending(data) ? $typed("Buffer", 0) : undefined;
  return lent && $c_host_view_lend(idOf(data) | 0, lent) ? lent : bytesOf(data);
}
/** A long text is encoded straight into so many bytes. */
function roomForUTF8(text) {
  "use shared";
  "use rare";
  const size = $c_str_utf8_size(text);
  return (needBuffer(size), size);
}
const encodedInto = (bytes, text) => ($c_str_utf8_into(text, bytes), bytes);
/** Of a string or a view, to be read. */
function bytesOf(data, encoding) {
  if (typeof data === "string") {
    if (data.length > HUGE && isUTF8(textOnly(encoding) || "utf8"))
      return encodedInto($typed("Buffer", roomForUTF8(data)), data);
    const binary = toBinary(data, textOnly(encoding) || "utf8");
    if (binary.length > HUGE) needBuffer(binary.length);
    return filledWith($typed("Buffer", binary.length), binary);
  }
  const view = localBytes(__open ? storageOf(data) : data, true, true);
  if ($is(view, "typed") && (__open ? isBytes(view) : view instanceof Uint8Array)) return view;
  if ($is(view, "typed"))
    return attach(
      $typed("Buffer", 0),
      bufferOf(view),
      $c_bytes_offset(view, bufferOf(view).$$bytes),
      view.length * view.$$size,
    );
  return (
    ((__open ? ArrayBuffer.isView(view) : view instanceof DataView) ? view.$$view : undefined) ??
    throwTypeError("Type error")
  );
}
/** The engine shares the bytes, so it can write them although it is only shown them. */
function onBytes(method, self, ...args) {
  "use rare";
  return __mixed ? showTo(method, self, ...args) : $c_sys_trap("these arguments of a Buffer method");
}
const isTooLarge = (size, limit) => typeof size === "number" && size > limit;
function allocator(name) {
  const { [name]: allocate } = {
    [name]: function (size) {
      "use factory";
      if ($fold(isTooLarge, size, MAX_BYTES)) $unsupported("a typed array this long");
      if (typeof size === "number" && size > MAX_BYTES && size <= 2 ** 32) return unusualView(Buffer, size);
      if (typeof size === "number" && size > HUGE && size <= MAX_BYTES) needRoomForBytes(size);
      return $typed(
        "Buffer",
        typeof size === "number" && size >= 0 && size < 2 ** 32 ? size >>> 0 : refuse("Buffer", name, size),
      );
    },
  };
  return allocate;
}
const [allocUnsafe, allocZeroed] = [allocator("allocUnsafe"), allocator("alloc")];
/** An error describes the object itself. */
function encodingNamedBy(o) {
  const name = `${o}`;
  return encodingOf(name) < 0 ? o : name;
}
const compareBytes = (a, b) => ($is(a, "typed") && $is(b, "typed") ? $c_bytes_compare(a, b) : 0);
Object.assign(HOST.Buffer, {
  allocUnsafe,
  allocUnsafeSlow: allocator("allocUnsafeSlow"),
  alloc: function (size, fill, encoding) {
    "use factory";
    const out = allocZeroed(size);
    if (fill !== undefined && out.length)
      typeof fill === "string"
        ? out.fill(fill, 0, out.length, $is(encoding, "object") && fill ? encodingNamedBy(encoding) : encoding)
        : out.fill(fill);
    return out;
  },
  byteLength: function byteLength(x, encoding) {
    "use method";
    if (typeof x === "string") {
      const code = encodingOf(encoding);
      if (code < 5) return code < 1 ? $c_str_utf8_size(x) : code === 2 ? 2 * x.length : x.length;
      if (code === 7) return x.length >> 1;
      const digits = x.length - x.endsWith("=") - x.endsWith("==");
      return (digits - ((digits + 3) >>> 2)) | 0;
    }
    if ((__open ? isAnyBuffer(x) : x instanceof ArrayBuffer) && x.$$bytes) return x.$$bytes.length;
    return $is(x, "typed") ? x.length * x.$$size : numberOnly(onBytes(byteLength, Buffer, x));
  },
  isEncoding: name => encodingOf(name) >= 0,
  concat: function concat(list, length) {
    "use factory";
    if (!$is(list, "array"))
      return __open && !arguments.length ? allocUnsafe(0) : hostOnly(onBytes(concat, Buffer, list, length));
    if ($isSparse(list)) SPARSE.limit(list);
    if (__open && !$isRegular(list)) list = itemsOnce(list);
    let total = 0;
    for (let i = 0; i < list.length; i++) {
      const part = list[i];
      const size = $is(part, "host") ? $c_host_view_size(idOf(part) | 0, 1) : isBytes(part) ? part.length : -1;
      if ($is(part, "host") && (size < 0 || size > 2 ** 29)) return hostOnly(onBytes(concat, Buffer, list, length));
      if (size <= 0 && isEmptied(part)) throwTypeError("ArrayBufferView is detached");
      total += size < 0 ? throwTypeError(ask("joining buffers", i, part)) : size;
    }
    const out = allocUnsafe(
      length === undefined || !list.length
        ? total
        : isOffset(length, MAX_BUFFER)
          ? length
          : +ask("joining buffers", -1, length),
    );
    if (!$is(out, "typed")) return hostOnly(onBytes(concat, Buffer, list, length));
    let at = 0;
    for (const part of list)
      if ($is(part, "typed")) at = (at + $c_bytes_move(out, at, part, 0, part.length)) >>> 0;
      else if ($is(part, "host")) at = (at + $c_host_view_write(out, at, idOf(part) | 0)) >>> 0;
    return out;
  },
});
/** A getter may change the size of an earlier item. */
function itemsOnce(list) {
  "use rare";
  const items = [];
  for (let i = 0, length = lengthOfAny(list); i < length; i++) {
    const item = list[i];
    $push(items, item);
    // It is an error, and billions may follow.
    if (item === undefined) break;
  }
  return items;
}
const isPosition = (x, limit) => x === null || (typeof x === "number" && x >= 0 && x <= limit);
/** False for unusual arguments. */
function repeatInto(bytes, value, a, b, c) {
  "use shared";
  "use rare";
  const isText = typeof value === "string";
  const isWhole = a === undefined || (isText && typeof a === "string");
  const isToEnd = isWhole || b === undefined || (isText && typeof b === "string");
  const [from, to] = [isWhole ? 0 : a, isToEnd ? bytes.length : b];
  const encoding = (isWhole ? a : typeof b === "string" ? b : c) ?? "utf8";
  if (!$is(bytes, "typed") || !isBytes(bytes) || !isOffset(from, bytes.length) || !isOffset(to, bytes.length))
    return false;
  if (typeof encoding !== "string" || encodingOf(encoding) < 0 || (isWhole && (b ?? c) !== undefined)) return false;
  const part = isText
    ? value
      ? toBinary(textOnly(value), textOnly(encoding))
      : "\0"
    : $is(value, "typed") && isBytes(value)
      ? $c_bytes_text(value, 0, value.length, 0)
      : "";
  const [start, count] = [numberOnly(from) >>> 0, (numberOnly(to) >>> 0) - (numberOnly(from) >>> 0)];
  if (part && count > 0) $c_bytes_write(bytes, start, part.slice(0, count));
  for (let done = part.length; part && done < count; done = $min(2 * done, count) >>> 0)
    $c_bytes_move(bytes, (start + done) >>> 0, bytes, start, (start + $min(done, count - done)) >>> 0);
  return !!part;
}
/** Undefined for unusual arguments. */
function compareRanges(a, b, start = 0, end = b.length, from = 0, to = a.length) {
  if (!$is(a, "typed") || !$is(b, "typed")) return;
  if (!isOffset(start, b.length) || !isOffset(end, b.length) || !isOffset(from, a.length) || !isOffset(to, a.length))
    return;
  let [i, j] = [numberOnly(from) >>> 0, numberOnly(start) >>> 0];
  for (; i < to && j < end; i++, j++) if (a[i] !== b[j]) return a[i] < b[j] ? -1 : 1;
  return (i < to) - (j < end);
}
Object.assign(HOST["Buffer.prototype"], {
  write: function write(text, ...rest) {
    const [a, b, c] = rest;
    const at = (typeof a === "string" && rest.length === 1) || (a === undefined && b === undefined) ? 0 : a;
    const most = typeof b === "string" || b === undefined ? this.length : b;
    const encoding =
      (typeof a === "string" ? a : typeof b === "string" ? b : b === undefined ? undefined : c) ?? "utf8";
    if (
      $is(this, "typed") &&
      typeof text === "string" &&
      isBytes(this) &&
      encodingOf(encoding) >= 0 &&
      isOffset(at, this.length) &&
      isOffset(most, this.length) &&
      (c === undefined || typeof b === "number" || (b === undefined && typeof a === "number" && isUTF8(c)))
    )
      return $c_bytes_encode(this, numberOnly(at) >>> 0, numberOnly(most) >>> 0, text, encodingOf(encoding));
    return numberOnly(onBytes(write, this, text, ...rest));
  },
  copy: function copy(target, at = 0, from = 0, to = this.length) {
    return $is(this, "typed") &&
      $is(target, "typed") &&
      isBytes(this) &&
      isBytes(target) &&
      isPosition(at, MAX_BUFFER) &&
      isPosition(from, this.length) &&
      isPosition(to, 2 ** 32)
      ? $c_bytes_move(
          target,
          numberOnly(at) >>> 0,
          this,
          numberOnly(from) >>> 0,
          $min(numberOnly(to) || 0, this.length) >>> 0,
        )
      : numberOnly(onBytes(copy, this, target, at, from, to));
  },
  fill: function fill(value, ...rest) {
    const [from = 0, to = this.length] = rest;
    if (
      isBytes(this) &&
      typeof value === "number" &&
      isOffset(from, this.length) &&
      isOffset(to, this.length) &&
      (rest[0] !== undefined || rest[1] === undefined)
    )
      $is(this, "typed") && $c_bytes_fill(this, numberOnly(from) >>> 0, numberOnly(to) >>> 0, value & 255);
    else if (typeof value !== "number" && repeatInto(this, value, ...rest)) return this;
    else if (__mixed) forward(fill, this, value, ...rest);
    else if (typeof value !== "number") $unsupported("filling a Buffer with this");
    else $c_sys_trap("these arguments of a Buffer method");
    return this;
  },
  equals: function equals(other) {
    return isBytes(this) && isBytes(other) ? !compareBytes(this, other) : !!onBytes(equals, this, other);
  },
  compare: function compare(other, ...rest) {
    const areBytes = isBytes(this) && isBytes(other);
    if (areBytes && !rest.length) return compareBytes(this, other);
    return (
      (areBytes ? compareRanges(this, other, ...rest) : undefined) ?? numberOnly(onBytes(compare, this, other, ...rest))
    );
  },
});
function accessBytes(access, method, handle, a, b) {
  "use single";
  const result = $is(handle, "host") ? $c_host_access_as(access, idOf(handle) | 0, orNaN(a), orNaN(b), 0) : NaN;
  return result === result ? result : numberOnly(onBytes(method, handle, a, b));
}
for (const [kind, size] of [
  ["Int8", 1],
  ["UInt8", 1],
  ["Int16", 2],
  ["UInt16", 2],
  ["Int32", 4],
  ["UInt32", 4],
  ["Float", 4],
  ["Double", 8],
])
  for (const order of size > 1 ? ["LE", "BE"] : [""]) {
    const [reader, writer] = ["read", "write"].map(verb => verb + kind + order);
    const [big, isFloat, isSigned, spare] = [+(order === "BE"), !kind.includes("Int"), kind[0] === "I", 32 - 8 * size];
    const least = isFloat ? -Infinity : isSigned ? -(2 ** (8 * size - 1)) : 0;
    const most = isFloat ? Infinity : least + 2 ** (8 * size) - 1;
    const access =
      Math.log2(size) + Access.BUFFER + Access.BIG * big + Access.FLOAT * isFloat + Access.SIGNED * isSigned;
    const methods = {
      [reader](at = 0) {
        if (!$is(this, "typed"))
          return __open || $is(this, "host") ? accessBytes(access, read, this, at, 0) : badReceiver();
        if (!isOffset(at, this.length - size)) throwTypeError(ask("this access to a Buffer", this.length, reader, at));
        if (isFloat) return $c_bytes_get_float(this, numberOnly(at) >>> 0, size, big);
        const bits = $c_bytes_get(this, numberOnly(at) >>> 0, size, big);
        return isSigned ? (bits << spare) >> spare : bits;
      },
      [writer](given, at = 0) {
        if (!$is(this, "typed"))
          return __open || $is(this, "host")
            ? accessBytes(access + Access.WRITING, write, this, +given, at)
            : badReceiver();
        const value = +given;
        if (!isOffset(at, this.length - size) || value < least || value > most)
          throwTypeError(ask("this access to a Buffer", this.length, writer, value, at));
        const position = numberOnly(at) >>> 0;
        isFloat
          ? $c_bytes_set_float(this, position, size, big, value)
          : $c_bytes_set(this, position, size, big, value | 0);
        return position + size;
      },
    };
    const { [reader]: read, [writer]: write } = methods;
    for (const name of [reader, writer])
      HOST["Buffer.prototype"][name] = HOST["Buffer.prototype"][name.replace("UInt", "Uint")] = methods[name];
  }

/** How many numbers so many bytes can hold, up to six. */
const valuesIn = size => (1 << (4 * size)) * (1 << (4 * size));
for (const kind of ["Int", "UInt"])
  for (const order of ["LE", "BE"]) {
    const [isBig, isSigned] = [order === "BE", kind === "Int"];
    const fits = (bytes, at, size) =>
      isBytes(bytes) && isUpTo(size, 8) && size > 0 && isOffset(at, bytes.length - size);
    const methods = {
      [`read${kind}${order}`]: function read(at, size) {
        if (!$is(this, "typed") || !fits(this, at, size) || numberOnly(size) > 6)
          return numberOnly(onBytes(read, this, at, size));
        const [from, count] = [at >>> 0, size | 0];
        let x = 0;
        for (let i = 0; i < count; i++)
          x = 256 * x + $c_bytes_get(this, (from + (isBig ? i : count - 1 - i)) >>> 0, 1, 0);
        return isSigned && x >= valuesIn(count) / 2 ? x - valuesIn(count) : x;
      },
      [`write${kind}${order}`]: function write(value, at, size) {
        const [from, count, x] = [numberOnly(at) >>> 0, numberOnly(size) | 0, numberOnly(value)];
        const least = isSigned ? valuesIn(count) / -2 : 0;
        const isInRange = Math.floor(x) === x && x >= least && x < least + valuesIn(count);
        if (!$is(this, "typed") || !fits(this, at, size) || count > 6 || !isInRange)
          return numberOnly(onBytes(write, this, value, at, size));
        const [low, high] = [x | 0, Math.floor(x / 2 ** 32) | 0];
        for (let i = 0; i < count; i++)
          $c_bytes_set(this, (from + (isBig ? count - 1 - i : i)) >>> 0, 1, 0, (i < 4 ? low : high) >> (8 * i));
        return from + count;
      },
      [`readBig${kind}64${order}`]: function read(at = 0) {
        return $is(this, "typed") && fits(this, at, 8)
          ? readBigInt(this, at >>> 0, isBig, isSigned)
          : toBigInt(onBytes(read, this, at));
      },
      [`writeBig${kind}64${order}`]: function write(x, at = 0) {
        return $is(this, "typed") &&
          fits(this, at, 8) &&
          typeof x === "bigint" &&
          $c_big_truncate(x.$$value, 64, +isSigned) === x.$$value
          ? (writeBigInt(this, at >>> 0, isBig, x), +at + 8)
          : numberOnly(onBytes(write, this, x, at));
      },
    };
    for (const name in methods)
      HOST["Buffer.prototype"][name] = HOST["Buffer.prototype"][name.replace("UInt", "Uint")] = methods[name];
  }
/** Undefined for unusual arguments. */
function findBytes(bytes, step, value, start, given, fourth) {
  if (fourth !== undefined || (typeof start === "string" && given !== undefined)) return;
  const [from, encoding] =
    typeof start === "string" ? [undefined, start] : [start, given === undefined ? "utf8" : given];
  if (!$is(bytes, "typed") || !isBytes(bytes) || encodingOf(encoding) < 0 || encodingOf(encoding) === 2) return;
  if (from !== undefined && !Number.isInteger(from)) return;
  const part =
    typeof value === "number"
      ? $c_str_unit(value & 255)
      : typeof value === "string"
        ? toBinary(value, textOnly(encoding))
        : $is(value, "typed") && isBytes(value)
          ? $c_bytes_text(value, 0, value.length, 0)
          : undefined;
  if (part === undefined || (!isUTF8(encoding) && $c_str_is_wide(part))) return;
  const at = from === undefined ? (step < 0 ? bytes.length : 0) : relative(numberOnly(from), bytes.length, 0);
  if (!part) return isEmptied(bytes) ? -1 : at;
  return step < 0 && numberOnly(from) < -bytes.length ? -1 : $c_bytes_find(bytes, part, at, +(step < 0));
}
HOST.Buffer.compare = function compare(a, b) {
  return ($runtimeOnly(), isBytes(a) && isBytes(b) ? compareBytes(a, b) : numberOnly(onBytes(compare, Buffer, a, b)));
};
provide("", {
  btoa(given) {
    if (!arguments.length) throwTypeError("btoa requires 1 argument (a string)");
    const text = ($runtimeOnly(), `${given}`);
    const bytes = bytesOf(text, "latin1");
    return latin1Of(bytes) === text
      ? textOfBytes(bytes, 0, bytes.length, "base64")
      : textOnly(onBytes(btoa, undefined, text));
  },
  atob(given) {
    if (!arguments.length) throwTypeError("atob requires 1 argument (a string)");
    const text = ($runtimeOnly(), `${given}`);
    const isWhole = !(text.length & 3) || ((text.length & 3) > 1 && !text.endsWith("="));
    const isRegular = isWhole && !text.endsWith("===") && !text.includes("-") && !text.includes("_");
    return (isRegular ? unpackDigits(text, 6) : undefined) ?? textOnly(onBytes(atob, undefined, text));
  },
});

// node:path

function addPathParts(parts, path, keepsParents) {
  "use shared";
  for (const part of path.split("/"))
    if (part !== "..") part && part !== "." && parts.push(part);
    else if (parts.length && parts.at(-1) !== "..") parts.pop();
    else if (keepsParents) parts.push(part);
}
/** A list of all of its parts could take many times its size. */
function addPartsOfLongPath(parts, path, keepsParents) {
  "use shared";
  "use rare";
  for (let from = 0, end = 0; end >= 0; from = (end + 1) | 0) {
    end = path.indexOf("/", from + 65536);
    needRoomToGrow(16 * parts.length);
    addPathParts(parts, path.slice(from, end < 0 ? path.length : end), keepsParents);
  }
}
function normalizedParts(path, keepsParents) {
  "use shared";
  const parts = [];
  if (path.length > 65536) addPartsOfLongPath(parts, path, keepsParents);
  else addPathParts(parts, path, keepsParents);
  return parts;
}
// Undefined during the build, and for a path that is not Latin-1.
const tidiedPath = (path, resolves) => undefined;
__native(tidiedPath, (path, resolves) => $c_path_tidied(path, resolves));
const pathBetween = (from, to) => undefined;
__native(pathBetween, (from, to) => $c_path_between(from, to));
function normalizePath(path) {
  "use shared";
  const tidied = tidiedPath(path, 0);
  if (tidied) return tidied;
  const root = path.startsWith("/") ? "/" : "";
  const rest = normalizedParts(path, !root).join("/");
  return root && !rest ? root : root + (rest || ".") + (path.endsWith("/") ? "/" : "");
}
/** Where the last name ends. */
function beforeSlashes(path) {
  let end = path.length;
  while (end > 0 && path.charCodeAt(end - 1) === 47) end--;
  return end;
}
function lastName(path) {
  "use shared";
  const end = beforeSlashes(path);
  return end ? path.slice(path.lastIndexOf("/", end - 1) + 1, end) : "";
}
const fromRoot = path => (path.startsWith("/") ? path : `${process.cwd()}/${path}`);
const absoluteParts = path => normalizedParts(fromRoot(path), false);
/** Bun takes a String object for a path. */
const plainPath = x => (__open && typeof x === "object" && typeof primitiveIn(x) === "string" ? `${x}` : x);
function withPlainPaths(list) {
  for (let i = 0; i < list.length; i++) if (typeof list[i] === "object") return list.map(plainPath);
  return list;
}
const onPath = (name, f) => ({
  [name]: path => ((path = plainPath(path)), typeof path === "string" ? f(path) : refuse("node:path", name, path)),
});
Object.assign(
  HOST["node:path"],
  onPath("normalize", normalizePath),
  onPath("parse", path => {
    const [root, base] = [path.startsWith("/") ? "/" : "", lastName(path)];
    const start = beforeSlashes(path) - base.length;
    // Node takes the dots of "/.." for a name and an extension.
    const dot = base === ".." && !(root && start === 1) ? 0 : base.lastIndexOf(".");
    const name = dot > 0 ? base.slice(0, dot) : base;
    return { root, dir: start > 1 ? path.slice(0, start - 1) : root, base, ext: base.slice(name.length), name };
  }),
  onPath("isAbsolute", path => path.startsWith("/")),
  onPath("dirname", path => {
    const at = path.lastIndexOf("/", beforeSlashes(path) - 1);
    return at < 0 ? "." : path.slice(0, at < 2 && path.startsWith("/") ? at + 1 : at);
  }),
  onPath("extname", path => {
    const end = beforeSlashes(path);
    let at = end - 1;
    while (at > 0 && path.charCodeAt(at) !== 46 && path.charCodeAt(at) !== 47) at--;
    return at > 0 &&
      path.charCodeAt(at) === 46 &&
      path.charCodeAt(at - 1) !== 47 &&
      (at < end - 1 || lastName(path) !== "..")
      ? path.slice(at, end)
      : "";
  }),
  {
    basename(path, suffix) {
      ((path = plainPath(path)), (suffix = plainPath(suffix)));
      if (typeof path === "string") {
        const name = lastName(path);
        if (suffix === undefined) return name;
        if (suffix === path) return "";
        if (
          typeof suffix === "string" &&
          name &&
          !suffix.includes("/") &&
          name.length <= suffix.length &&
          !path.endsWith("/")
        )
          return name;
        if (typeof suffix === "string" && suffix.length < name.length)
          return name.endsWith(suffix) ? name.slice(0, name.length - suffix.length) : name;
      }
      return askModule("node:path", "basename", path, suffix);
    },
    join(...given) {
      const paths = __open ? withPlainPaths(given) : given;
      let joined = "";
      for (const path of paths) {
        if (typeof path !== "string") refuse("node:path", "join", ...paths);
        else if (path) joined = joined ? `${joined}/${path}` : path;
      }
      return normalizePath(joined);
    },
    resolve(...given) {
      const paths = __open ? withPlainPaths(given) : given;
      let joined = "";
      for (let i = paths.length - 1; i >= 0 && !joined.startsWith("/"); i--) {
        const path = paths[i];
        if (typeof path !== "string") refuse("node:path", "resolve", ...paths);
        else if (path) joined = `${path}/${joined}`;
      }
      joined = fromRoot(joined);
      return (joined.startsWith("/") && tidiedPath(joined, 1)) || `/${normalizedParts(joined, false).join("/")}`;
    },
    relative(from, to) {
      [from, to] = [plainPath(from), plainPath(to)];
      if (typeof from !== "string" || typeof to !== "string") return refuse("node:path", "relative", from, to);
      const [start, end] = [fromRoot(from), fromRoot(to)];
      const between = pathBetween(start, end);
      if (between !== undefined) return between;
      const [a, b] = [normalizedParts(start, false), normalizedParts(end, false)];
      let common = 0;
      while (common < a.length && a[common] === b[common]) common++;
      return a.slice(common).fill("..").concat(b.slice(common)).join("/");
    },
  },
);

__native(unescape, text => $c_str_unescape(`${text}`) ?? throwTooLong());

// node:net. No pattern, since that would change `RegExp.lastMatch`.

function isNumeral(text, radix, most) {
  if (!text || text.length > most) return false;
  for (let i = 0; i < text.length; i++) if (!(digitValue($c_str_code(text, i)) < radix)) return false;
  return true;
}
function isIPv4(text) {
  "use shared";
  const parts = text.split(".", 5);
  return parts.length === 4 && parts.every(part => isNumeral(part, 10, 3) && +part < 256 && `${+part}` === part);
}
function isIPv6(text) {
  "use shared";
  const zone = text.indexOf("%") + 1;
  if (zone)
    return (
      zone < text.length &&
      [...text.slice(zone)].every(c => isNumeral(c, 36, 1) || "-.:".includes(c)) &&
      isIPv6(text.slice(0, zone - 1))
    );
  const last = text.lastIndexOf(":") + 1;
  if (!last) return false;
  const halves = (isIPv4(text.slice(last)) ? `${text.slice(0, last)}0:0` : text).split("::");
  const groups = halves.flatMap(half => (half ? half.split(":") : []));
  return (
    (halves.length === 1 ? groups.length === 8 : halves.length === 2 && groups.length < 8) &&
    groups.every(group => isNumeral(group, 16, 4))
  );
}
provide("node:net", {
  isIPv4: x => isIPv4(`${x}`),
  isIPv6: x => isIPv6(`${x}`),
  isIP: x => (isIPv4(`${x}`) ? 4 : isIPv6(`${x}`) ? 6 : 0),
});

// node:assert

HOST["node:assert"] = function ok(...args) {
  const [value, message] = args;
  if (value) return;
  if (!__mixed) $c_sys_trap("a failed assertion");
  args.length > 1
    ? forward(ok, undefined, value, message)
    : args.length
      ? forward(ok, undefined, value)
      : forward(ok, undefined);
};
HOST["node:assert"].ok = HOST["node:assert"];
/** A `test` may be false for what passes, since the engine then decides. */
for (const [name, test] of Object.entries({
  strictEqual: (a, b) => Object.is(a, b),
  notStrictEqual: (a, b) => !Object.is(a, b),
  equal: (a, b) => a === b,
  notEqual: (a, b) => typeof a === typeof b && a !== b && a === a,
  deepEqual: (a, b) => isSameData(a, b, 0),
  deepStrictEqual: (a, b) => isSameData(a, b, 0),
}))
  HOST[`node:assert.${name}`] = function check(...args) {
    if (($runtimeOnly(), args.length < 2 || !test(args[0], args[1]))) fallBack(check, undefined, ...args);
  };
function isSameData(a, b, depth) {
  "use shared";
  if (Object.is(a, b)) return true;
  if (!$is(a, "object") || !$is(b, "object") || $is(a, "remote") || $is(b, "remote") || depth > 32) return false;
  const proto = $is(a, "array") && $is(b, "array") ? Array.prototype : Object.prototype;
  if (!isOrdinaryData(a) || !isOrdinaryData(b) || $prototypeOf(a) !== proto || $prototypeOf(b) !== proto) return false;
  const keys = namesOf(a, false);
  const others = namesOf(b, false);
  if (
    keys.length !== others.length ||
    ownSymbols(a).length ||
    ownSymbols(b).length ||
    ($is(a, "array") && a.length !== b.length)
  )
    return false;
  return keys.every((key, n) => key === others[n] && isSameData(ownValue(a, key), ownValue(b, key), depth + 1));
}

// node:events. The engine's methods work on these objects too, so `_events` is as in src/js/node/events.ts.

const [SHAPE_MODE, CAPTURE] = [symbolOfModule("events", "shapeMode"), symbolOfModule("events", "kCapture")];
/** Only an open program has the settings of the module. */
const applyOptions = () => {};
const defaultLimit = () => 10;
const monitorError = () => {};
function warnOfLeak(emitter, type, count, most) {
  process.emitWarning(leakMessage(emitter, type, count, most), "MaxListenersExceededWarning");
}
const leakMessage = (emitter, type, count, most) =>
  `Possible EventEmitter memory leak detected. ${count} ${String(type)} listeners added to [${emitter.constructor?.name}]. MaxListeners is ${most}. Use emitter.setMaxListeners() to increase limit`;
function EventEmitter(options) {
  const isPrepared =
    this._events !== undefined && this._events !== (__open ? this.__proto__ : Object.getPrototypeOf(this))._events;
  if (!isPrepared) forgetListeners(this);
  this[SHAPE_MODE] = isPrepared;
  this._maxListeners ??= undefined;
  this[CAPTURE] = false;
  applyOptions(this, options);
}
function forgetListeners(emitter) {
  const events = (emitter._events = Object.create(null));
  return ((emitter._eventsCount = 0), events);
}
const listenerOnly = f => (typeof f === "function" ? f : refuse("emitter", "on", "", f));
// The table of a stream inherits from Object.prototype, so what is found there need not be a list.
const listOfListeners = found =>
  typeof found === "function" ? [found] : found !== undefined && found.length ? [...found] : [];
function insertListener(emitter, type, f, atFront) {
  let events = emitter._events;
  if (!events) events = forgetListeners(emitter);
  else if (events.newListener !== undefined)
    (emitter.emit("newListener", type, f.listener ?? f), (events = emitter._events));
  const found = events[type];
  if (found === undefined) return ((events[type] = f), emitter._eventsCount++, emitter);
  const list = (events[type] =
    typeof found === "function" ? (atFront ? [f, found] : [found, f]) : atFront ? [f, ...found] : [...found, f]);
  const most = emitter._maxListeners ?? defaultLimit();
  if (found.warned) list.warned = true;
  else if (__mixed && most > 0 && list.length > most) {
    list.warned = true;
    warnOfLeak(emitter, type, list.length, most);
  }
  return emitter;
}
function withoutListener(found, at) {
  const list = [...found];
  list.splice(at, 1);
  if (found.warned) list.warned = true;
  return list;
}
function onlyOnce(emitter, type, f) {
  const wrapper = function onceWrapper(...args) {
    const target = emitter;
    if (target === undefined) return;
    emitter = undefined;
    target.removeListener(type, onceWrapper);
    return f.call(target, ...args);
  };
  wrapper.listener = f;
  return wrapper;
}
delete EventEmitter.prototype.constructor;
Object.assign(EventEmitter.prototype, {
  setMaxListeners(n) {
    this._maxListeners = typeof n === "number" && n >= 0 ? n : refuse("emitter", "setMaxListeners", n);
    return this;
  },
  constructor: EventEmitter,
  getMaxListeners() {
    return this?._maxListeners ?? defaultLimit();
  },
  emit(type, ...args) {
    const events = this._events;
    if (__mentions.emitterOptions && type === "error") monitorError(this, events, ...args);
    const found = events === undefined ? undefined : events[type];
    if (typeof found === "function") found.call(this, ...args);
    else if (found !== undefined) for (let n = 0, count = found.length; n < count; n++) found[n].call(this, ...args);
    else if (type === "error") unhandledEvent(...args);
    return found !== undefined;
  },
  addListener(type, listener) {
    return insertListener(this, type, listenerOnly(listener), false);
  },
  on: undefined,
  prependListener(type, listener) {
    return insertListener(this, type, listenerOnly(listener), true);
  },
  once(type, listener) {
    const wrapper = onlyOnce(this, type, listenerOnly(listener));
    return (this.on(type, wrapper), this);
  },
  prependOnceListener(type, listener) {
    const wrapper = onlyOnce(this, type, listenerOnly(listener));
    return (this.prependListener(type, wrapper), this);
  },
  removeListener(type, listener) {
    listenerOnly(listener);
    const events = this._events;
    const found = events === undefined ? undefined : events[type];
    if (found === undefined) return this;
    if (typeof found === "function") {
      if (found !== listener && found.listener !== listener) return this;
      this._eventsCount--;
      if (this[SHAPE_MODE]) events[type] = undefined;
      else this._eventsCount === 0 ? (this._events = Object.create(null)) : delete events[type];
    } else {
      let at = found.length - 1;
      while (at >= 0 && found[at] !== listener && found[at].listener !== listener) at--;
      if (!(at >= 0)) return this;
      events[type] = found.length === 2 ? found[1 - at] : withoutListener(found, at);
    }
    if (events.removeListener !== undefined) this.emit("removeListener", type, listener.listener ?? listener);
    return this;
  },
  off: undefined,
  removeAllListeners(type) {
    const events = this._events;
    if (events === undefined) return this;
    if (events.removeListener !== undefined) {
      if (arguments.length) {
        for (const f of listOfListeners(events[type]).reverse()) this.removeListener(type, f);
        return this;
      }
      for (const key of Reflect.ownKeys(events)) if (key !== "removeListener") this.removeAllListeners(key);
      this.removeAllListeners("removeListener");
    }
    if (!arguments.length) forgetListeners(this);
    else if (events[type] !== undefined)
      --this._eventsCount === 0 ? (this._events = Object.create(null)) : delete events[type];
    return ((this[SHAPE_MODE] = false), this);
  },
  listeners(type) {
    return listOfListeners(this._events?.[type]).map(f => f.listener ?? f);
  },
  rawListeners(type) {
    return listOfListeners(this._events?.[type]);
  },
  listenerCount(type, listener) {
    const found = this._events?.[type];
    if (listener != null) return listOfListeners(found).filter(f => f === listener || f.listener === listener).length;
    return found === undefined ? 0 : typeof found === "function" ? 1 : found.length;
  },
  eventNames() {
    return this._eventsCount > 0 ? Reflect.ownKeys(this._events) : [];
  },
  [CAPTURE]: false,
  _eventsCount: 0,
});
Object.assign(EventEmitter.prototype, {
  on: EventEmitter.prototype.addListener,
  off: EventEmitter.prototype.removeListener,
});
const inspectedEvent = x => textOnly(showTo(__module("node:util").inspect, undefined, x));
function textOfEvent(x) {
  try {
    return inspectedEvent(x);
  } catch {
    return textOnly(showTo(String, undefined, x));
  }
}
function unhandledEvent(context) {
  "use rare";
  if ($is(context, "host") ? forward(Error.isError, undefined, context) : context instanceof Error) throw context;
  const text = $is(context, "object") && __mixed ? textOfEvent(context) : askModule("node:util", "inspect", context);
  const error = withCode(new Error(`Unhandled error. (${text})`), "ERR_UNHANDLED_ERROR");
  error.context = context;
  throw error;
}
EventEmitter.once = function once(emitter, type, options = undefined) {
  if (options !== undefined || $is(emitter, "remote") || !(emitter instanceof EventEmitter))
    return __mixed ? forward(once, undefined, emitter, type, options) : $c_sys_trap("this use of events.once");
  return nextEvent(emitter, type);
};
const nextEvent = async (emitter, type) => {
  return new Promise((resolve, reject) => {
    const fail = error => (emitter.removeListener(type, succeed), reject(error));
    const succeed = (...args) => (emitter.removeListener("error", fail), resolve(args));
    emitter.once(type, succeed);
    if (type !== "error") emitter.once("error", fail);
  });
};
EventEmitter.captureRejectionSymbol = Symbol.for("nodejs.rejection");
EventEmitter.errorMonitor = Symbol.for("events.errorMonitor");
if (__open || !__mentions.emitterOptions) HOST["node:events"] = EventEmitter;

// These are static in an open program, which is the faster way to run them.
if (!__open) {
  const streams = "Readable Readable.from Writable Duplex Transform PassThrough"
    .split(" ")
    .map(name => `node:stream.${name}`);
  for (const path of [...streams, "EventTarget", "AbortController", "structuredClone", "node:util.promisify"])
    HOST[path] = unsupportedFunction(`the host API ${path}`);
  if (!__mentions.emitterOptions)
    HOST["node:stream"] = function Stream(options) {
      EventEmitter.call(this, options);
    };
  // Packages call it to find out what an object is.
  HOST["FinalizationRegistry.prototype.register"] = function register(...args) {
    if (!$is(this, "host"))
      throwTypeError(
        `Called FinalizationRegistry function on ${$is(this, "object") ? "a non-FinalizationRegistry object" : "non-object"}`,
      );
    forward(register, hostOnly(this), ...args);
  };
  HOST["WeakRef.prototype"] = {
    deref: function deref() {
      return $is(this, "host")
        ? forward(deref, this)
        : throwTypeError("Called WeakRef function on a non-WeakRef object");
    },
  };
}
