// What node:stream/iter and Web Locks use of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/webidl.js
const { kEmptyObject } = require("internal/shared");

const { MAX_SAFE_INTEGER } = Number;

interface ConversionOptions {
  __proto__?: null;
  context?: string;
}

type Converter = (value: any, options?: ConversionOptions) => any;

interface DictionaryMember {
  key: string;
  converter: Converter;
  defaultValue?: unknown;
}

export type { Converter };

function makeException(message: string, { context = "Value" }: ConversionOptions, code = "ERR_INVALID_ARG_TYPE") {
  return Object.defineProperty(new TypeError(`${context} ${message}`), "code", {
    __proto__: null,
    configurable: true,
    enumerable: true,
    value: code,
    writable: true,
  });
}

function toNumber(value: any, options: ConversionOptions): number {
  if (typeof value === "bigint") throw makeException("is a BigInt and cannot be converted to a number.", options);
  if (typeof value === "symbol") throw makeException("is a Symbol and cannot be converted to a number.", options);
  return +value;
}

function DOMString(value: any, options: ConversionOptions = kEmptyObject) {
  if (typeof value === "symbol") throw makeException("is a Symbol and cannot be converted to a string.", options);
  return String(value);
}

const converters = {
  __proto__: null,
  DOMString,
  boolean: (value: unknown) => !!value,
  object(value: unknown, options: ConversionOptions = kEmptyObject) {
    if (!$isObject(value)) throw makeException("is not an object.", options);
    return value;
  },
  unsignedLongLong(value: unknown, options: ConversionOptions = kEmptyObject) {
    const integer = Math.trunc(toNumber(value, options));
    if (!Number.isFinite(integer)) return 0;
    if (integer >= 0 && integer <= MAX_SAFE_INTEGER) return integer + 0;
    return Number(BigInt.asUintN(64, BigInt(integer)));
  },
  enforceRangeUnsignedLongLong(value: unknown, options: ConversionOptions = kEmptyObject) {
    const integer = Math.trunc(toNumber(value, options));
    if (!Number.isFinite(integer)) throw makeException("is not a finite number.", options);
    if (integer < 0 || integer > MAX_SAFE_INTEGER) {
      throw makeException(`is outside the expected range of 0 to ${MAX_SAFE_INTEGER}.`, options, "ERR_OUT_OF_RANGE");
    }
    return integer + 0;
  },
};

function createEnumConverter(name: string, values: string[]): Converter {
  return (value, options = kEmptyObject) => {
    const string = DOMString(value, options);
    for (let i = 0; i < values.length; i++) {
      if (values[i] === string) return string;
    }
    throw makeException(`'${string}' is not a valid enum value of type ${name}.`, options, "ERR_INVALID_ARG_VALUE");
  };
}

/** `members` are in the order in which Web IDL reads them: by key, those of the base dictionary first. */
function createDictionaryConverter(members: DictionaryMember[]): Converter {
  for (let i = 0; i < members.length; i++) members[i] = { defaultValue: undefined, ...members[i] };
  return (value, options = kEmptyObject) => {
    if (value != null && !$isObject(value)) throw makeException("cannot be converted to a dictionary", options);
    const dictionary = { __proto__: null };
    for (let i = 0; i < members.length; i++) {
      const { key, converter, defaultValue } = members[i];
      const member = value?.[key];
      if (member !== undefined) {
        const { context } = options;
        dictionary[key] = converter(member, { context: context ? `${key} in ${context}` : key });
      } else if (defaultValue !== undefined) {
        dictionary[key] = defaultValue;
      }
    }
    return dictionary;
  };
}

function createSequenceConverter(converter: Converter): Converter {
  return (value, options = kEmptyObject) => {
    const method = $isObject(value) ? value[Symbol.iterator] : undefined;
    const iterator = typeof method === "function" ? method.$call(value) : undefined;
    const next = $isObject(iterator) ? iterator.next : undefined;
    if (typeof next !== "function") throw makeException("cannot be converted to sequence.", options);
    const { context = "Value" } = options;
    const sequence: unknown[] = [];
    while (true) {
      const step = next.$call(iterator);
      if (!$isObject(step)) throw makeException("cannot be converted to sequence.", options);
      if (step.done) return sequence;
      $arrayPush(sequence, converter(step.value, { context: `${context}[${sequence.length}]` }));
    }
  };
}

function createInterfaceConverter(name: string, brandCheck: (value: unknown) => boolean): Converter {
  return (value, options = kEmptyObject) => {
    if (brandCheck(value)) return value;
    throw makeException(`is not of type ${name}.`, options);
  };
}

export default {
  converters,
  createDictionaryConverter,
  createEnumConverter,
  createInterfaceConverter,
  createSequenceConverter,
};
