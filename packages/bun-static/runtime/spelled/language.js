// Built-ins of the language that few programs use.
// Spelled: \b(f16round|sumPrecise|SharedArrayBuffer|AggregateError|isError|deleteProperty|isExtensible|toLocaleString|species)\b|RegExp\.escape|\.(anchor|big|bold|blink|fixed|fontcolor|fontsize|italics|link|small|strike|sub|sup)\(

implement(Math, {
  f16round: x => $c_num_half(+x),
  sumPrecise(items) {
    if (items == null) throwTypeError("Math.sumPrecise requires first argument not be null or undefined");
    const numbers = [];
    const numberOrThrow = x => (typeof x === "number" ? x : throwTypeError("Math.sumPrecise was passed a non-number"));
    for (const steps = iterate(items); steps.$$step();)
      $push(numbers, guarded(steps, numberOrThrow, steps.$$current()));
    return nativeNumber(Native.preciseSum, bytesOf(new Float64Array(numbers)));
  },
});

// In a closed program, a call of one of these on what may be a string would otherwise expose its arguments.
for (const entry of "anchor:a:name big bold:b blink fixed:tt fontcolor:font:color fontsize:font:size italics:i link:a:href small strike sub sup".split(
  " ",
)) {
  const [name, tag = name, attribute = ""] = entry.split(":");
  implement(String.prototype, {
    [name](value) {
      "use rare";
      const text =
        this == null
          ? throwTypeError(`String.prototype.${name} requires that |this| not be null or undefined`)
          : `${this}`;
      return `<${tag}${attribute && ` ${attribute}="${`${value}`.split('"').join("&quot;")}"`}>${text}</${tag}>`;
    },
  });
}

implement(RegExp, {
  escape(text) {
    "use shared";
    if (typeof text !== "string") return throwTypeError("RegExp.escape requires a string");
    needRoomToRead(text);
    const start = $c_text_begin();
    let end = start;
    for (let at = 0; at < text.length;) {
      const [from, code] = [at, text.codePointAt(at) | 0];
      const isPlain = at > 0 && digitValue(code) < 36;
      at = (at + (code > 65535 ? 2 : 1)) | 0;
      while (isPlain && at < text.length && digitValue(text.charCodeAt(at)) < 36) at++;
      const c = at - from > 1 ? text.slice(from, at) : text.charAt(from);
      if (isPlain || code > 65535) end = $c_text_add(end, c);
      else if ("^$\\.*+?()[]{}|/".includes(c)) end = $c_text_unit($c_text_unit(end, 92), code);
      else if (code > 8 && code < 14) end = $c_text_unit($c_text_unit(end, 92), "tnvfr".charCodeAt(code - 9) | 0);
      else if (digitValue(code) < 36 || ",-=<>#&!%:;@~'`\"".includes(c) || code >> 11 === 0x1b || isSpace(code)) {
        end = $c_text_unit($c_text_unit(end, 92), code < 256 ? 120 : 117);
        for (let shift = code < 256 ? 4 : 12; shift >= 0; shift -= 4)
          end = $c_text_unit(end, "0123456789abcdef".charCodeAt((code >> shift) & 15) | 0);
      } else end = $c_text_add(end, c);
    }
    return $c_text_end(start, end) ?? throwTooLong();
  },
});

// Packages call it to find out what an object is.
const { get: sharedLength } = Object.getOwnPropertyDescriptor(SharedArrayBuffer.prototype, "byteLength");
__native(sharedLength, function () {
  if ($is(this, "host")) return numberOnly(forward(sharedLength, this));
  return this instanceof SharedArrayBuffer && this.$$bytes
    ? this.$$bytes.length
    : throwTypeError("Receiver must be SharedArrayBuffer");
});

if (!__open) {
  for (const C of [Array, ArrayBuffer, Map, Set, RegExp, TypedArray])
    __native(Object.getOwnPropertyDescriptor(C, Symbol.species).get, function () {
      return this;
    });
  const startError = __implementation(Error);
  __native(AggregateError, function (errors, message, options) {
    "use no receiver";
    if (!(this instanceof AggregateError)) return new AggregateError(errors, message, options);
    $call(startError, this, message, options);
    this.errors = [...errors];
    $attributes(this, "errors", UNLISTED);
  });
  implement(Error, {
    isError: x =>
      $is(x, "host") ? !!forward(Error.isError, undefined, x) : x instanceof Error && $hasOwn(x, "$$error"),
  });
  implement(Object.prototype, {
    toLocaleString() {
      return this.toString();
    },
  });
  const { deleteProperty, isExtensible } = Reflect;
  const target = (o, name) =>
    $is(o, "object") ? o : throwTypeError(`Reflect.${name} requires the first argument be an object`);
  implement(Reflect, {
    isExtensible: o =>
      $is(o, "host") ? !!forward(isExtensible, undefined, o) : Object.isExtensible(target(o, "isExtensible")),
    deleteProperty(given, name) {
      const [o, key] = [target(given, "deleteProperty"), toKey(name, "string")];
      if ($is(o, "host") || $is(o, "shared") || $is(o, "typed")) return !!forward(deleteProperty, undefined, o, key);
      return !(hasOwn(o, key) && flagsOf(o, key) & PERMANENT) && delete o[key];
    },
  });
}
