"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { letters } from "dough";

export function jsTypeFmt(self: JSType, f: Formatter): true | null {
  "use inline";
  f.add(`JSType(${String(self)})`);
  return true;
}

export type JSType = u8;

/**
 * Base type for all JavaScript values that are heap-allocated.
 * Every object, function, string, etc. in JavaScript inherits from JSCell.
 */
export const JSTYPE_Cell: JSType = 0;

/**
 * JavaScript string primitive.
 * ```js
 * "hello"
 * 'world'
 * `template ${string}`
 * ```
 */
export const JSTYPE_String: JSType = 2;

/**
 * Arbitrary precision integer type for JavaScript BigInt values.
 * ```js
 * 123n
 * BigInt(456)
 * 0x1ffffffffffffffffn
 * ```
 */
export const JSTYPE_HeapBigInt: JSType = 3;

/**
 * JavaScript Symbol primitive - unique identifiers.
 * ```js
 * Symbol()
 * Symbol('description')
 * Symbol.for('key')
 * ```
 */
export const JSTYPE_Symbol: JSType = 4;

/**
 * Accessor property descriptor containing getter and/or setter functions.
 * ```js
 * Object.defineProperty(obj, 'prop', {
 *   get() { return this._value; },
 *   set(v) { this._value = v; }
 * })
 * ```
 */
export const JSTYPE_GetterSetter: JSType = 5;

/**
 * Custom native getter/setter implementation for built-in properties.
 * ```js
 * // Built-in properties like Array.prototype.length
 * const arr = [1, 2, 3];
 * arr.length; // uses CustomGetterSetter
 * ```
 */
export const JSTYPE_CustomGetterSetter: JSType = 6;

/** Wrapper for native API values exposed to JavaScript. */
export const JSTYPE_APIValueWrapper: JSType = 7;

/**
 * Compiled native code executable for built-in functions.
 * ```js
 * // Built-in functions like:
 * parseInt("42")
 * Array.from([1, 2, 3])
 * ```
 */
export const JSTYPE_NativeExecutable: JSType = 8;

/** Compiled executable for top-level program code. */
export const JSTYPE_ProgramExecutable: JSType = 9;

/** Compiled executable for ES6 module code. */
export const JSTYPE_ModuleProgramExecutable: JSType = 10;

/**
 * Compiled executable for eval() expressions.
 * ```js
 * eval('var x = 42; console.log(x);')
 * ```
 */
export const JSTYPE_EvalExecutable: JSType = 11;

/**
 * Compiled executable for function bodies.
 * ```js
 * function foo() { return 42; }
 * const bar = () => 123
 * ```
 */
export const JSTYPE_FunctionExecutable: JSType = 12;

export const JSTYPE_UnlinkedFunctionExecutable: JSType = 13;
export const JSTYPE_UnlinkedProgramCodeBlock: JSType = 14;
export const JSTYPE_UnlinkedModuleProgramCodeBlock: JSType = 15;
export const JSTYPE_UnlinkedEvalCodeBlock: JSType = 16;
export const JSTYPE_UnlinkedFunctionCodeBlock: JSType = 17;

/** Compiled bytecode block ready for execution. */
export const JSTYPE_CodeBlock: JSType = 18;

export const JSTYPE_JSCellButterfly: JSType = 19;
export const JSTYPE_JSSourceCode: JSType = 20;

/**
 * Slim promise reaction (no rejection handler / context payload).
 * Internal object used in the promise resolution mechanism.
 */
const JSTYPE_SlimPromiseReaction: JSType = 21;

/**
 * Full promise reaction (carries onFulfilled/onRejected and async context).
 * Internal object used in the promise resolution mechanism.
 */
const JSTYPE_FullPromiseReaction: JSType = 22;

/**
 * Context object for Promise.all() operations.
 * Internal object used to track the state of Promise.all() resolution.
 * Note: Moved before ObjectType in recent WebKit.
 */
const JSTYPE_PromiseAllContext: JSType = 23;

/** Global context for Promise.all() (new in recent WebKit). */
const JSTYPE_PromiseAllGlobalContext: JSType = 24;

const JSTYPE_CompiledEnvironment: JSType = 33;

/**
 * Base JavaScript object type.
 * ```js
 * {}
 * new Object()
 * ```
 */
export const JSTYPE_Object: JSType = 34;

/**
 * Optimized object type for object literals with fixed properties.
 * ```js
 * { a: 1, b: 2 }
 * ```
 */
export const JSTYPE_FinalObject: JSType = 35;

export const JSTYPE_JSCallee: JSType = 36;

/**
 * JavaScript function object created from JavaScript source code.
 * ```js
 * function foo() {}
 * const bar = () => {}
 * class MyClass {
 *   method() {}
 * }
 * ```
 */
export const JSTYPE_JSFunction: JSType = 37;

export const JSTYPE_CompiledClosure: JSType = 38;

/**
 * Built-in function implemented in native code.
 * ```js
 * Array.prototype.push
 * Object.keys
 * parseInt
 * console.log
 * ```
 */
export const JSTYPE_InternalFunction: JSType = 39;

/**
 * Boxed Boolean object.
 * ```js
 * new Boolean(true)
 * new Boolean(false)
 * ```
 */
export const JSTYPE_BooleanObject: JSType = 41;

/**
 * Boxed Number object.
 * ```js
 * new Number(42)
 * new Number(3.14)
 * ```
 */
export const JSTYPE_NumberObject: JSType = 42;

/**
 * JavaScript Error object and its subclasses.
 * ```js
 * new Error('message')
 * new TypeError()
 * throw new RangeError()
 * ```
 */
export const JSTYPE_ErrorInstance: JSType = 43;

export const JSTYPE_GlobalProxy: JSType = 44;

/**
 * Arguments object for function parameters.
 * ```js
 * function foo() {
 *   console.log(arguments[0]);
 *   console.log(arguments.length);
 * }
 * ```
 */
export const JSTYPE_DirectArguments: JSType = 45;

export const JSTYPE_ScopedArguments: JSType = 46;
export const JSTYPE_ClonedArguments: JSType = 47;

/**
 * JavaScript Array object.
 * ```js
 * []
 * [1, 2, 3]
 * new Array(10)
 * Array.from(iterable)
 * ```
 */
export const JSTYPE_Array: JSType = 48;

/**
 * Array subclass created through class extension.
 * ```js
 * class MyArray extends Array {}
 * const arr = new MyArray();
 * ```
 */
export const JSTYPE_DerivedArray: JSType = 49;

/**
 * ArrayBuffer for binary data storage.
 * ```js
 * new ArrayBuffer(1024)
 * ```
 */
export const JSTYPE_ArrayBuffer: JSType = 50;

/**
 * Typed array for 8-bit signed integers.
 * ```js
 * new Int8Array(buffer)
 * new Int8Array([1, -1, 127])
 * ```
 */
export const JSTYPE_Int8Array: JSType = 51;

/**
 * Typed array for 8-bit unsigned integers.
 * ```js
 * new Uint8Array(buffer)
 * new Uint8Array([0, 255])
 * ```
 */
export const JSTYPE_Uint8Array: JSType = 52;

/**
 * Typed array for 8-bit unsigned integers with clamping.
 * ```js
 * new Uint8ClampedArray([0, 300]) // 300 becomes 255
 * ```
 */
export const JSTYPE_Uint8ClampedArray: JSType = 53;

/**
 * Typed array for 16-bit signed integers.
 * ```js
 * new Int16Array(buffer)
 * ```
 */
export const JSTYPE_Int16Array: JSType = 54;

/**
 * Typed array for 16-bit unsigned integers.
 * ```js
 * new Uint16Array(buffer)
 * ```
 */
export const JSTYPE_Uint16Array: JSType = 55;

/**
 * Typed array for 32-bit signed integers.
 * ```js
 * new Int32Array(buffer)
 * ```
 */
export const JSTYPE_Int32Array: JSType = 56;

/**
 * Typed array for 32-bit unsigned integers.
 * ```js
 * new Uint32Array(buffer)
 * ```
 */
export const JSTYPE_Uint32Array: JSType = 57;

/**
 * Typed array for 16-bit floating point numbers.
 * ```js
 * new Float16Array(buffer)
 * ```
 */
export const JSTYPE_Float16Array: JSType = 58;

/**
 * Typed array for 32-bit floating point numbers.
 * ```js
 * new Float32Array(buffer)
 * ```
 */
export const JSTYPE_Float32Array: JSType = 59;

/**
 * Typed array for 64-bit floating point numbers.
 * ```js
 * new Float64Array(buffer)
 * ```
 */
export const JSTYPE_Float64Array: JSType = 60;

/**
 * Typed array for 64-bit signed BigInt values.
 * ```js
 * new BigInt64Array([123n, -456n])
 * ```
 */
export const JSTYPE_BigInt64Array: JSType = 61;

/**
 * Typed array for 64-bit unsigned BigInt values.
 * ```js
 * new BigUint64Array([123n, 456n])
 * ```
 */
export const JSTYPE_BigUint64Array: JSType = 62;

/**
 * DataView for flexible binary data access.
 * ```js
 * new DataView(buffer)
 * view.getInt32(0)
 * view.setFloat64(8, 3.14)
 * ```
 */
export const JSTYPE_DataView: JSType = 63;

/**
 * Global object containing all global variables and functions.
 * ```js
 * globalThis
 * window // in browsers
 * global // in Node.js
 * ```
 */
export const JSTYPE_GlobalObject: JSType = 64;

export const JSTYPE_GlobalLexicalEnvironment: JSType = 65;
export const JSTYPE_LexicalEnvironment: JSType = 66;
export const JSTYPE_ModuleEnvironment: JSType = 67;
export const JSTYPE_StrictEvalActivation: JSType = 68;

/**
 * Scope object for with statements.
 * ```js
 * with (obj) {
 *   prop; // looks up prop in obj first
 * }
 * ```
 */
export const JSTYPE_WithScope: JSType = 69;

/**
 * Namespace object for ES6 modules.
 * ```js
 * import * as ns from 'module';
 * ns.exportedFunction()
 * ```
 */
export const JSTYPE_ModuleNamespaceObject: JSType = 72;

const JSTYPE_ShadowRealm: JSType = 73;

/**
 * Regular expression object.
 * ```js
 * /pattern/flags
 * new RegExp('pattern', 'flags')
 * /abc/gi
 * ```
 */
export const JSTYPE_RegExpObject: JSType = 74;

/**
 * JavaScript Date object for date/time operations.
 * ```js
 * new Date()
 * new Date('2023-01-01')
 * Date.now()
 * ```
 */
export const JSTYPE_JSDate: JSType = 75;

/**
 * Proxy object that intercepts operations on another object.
 * ```js
 * new Proxy(target, {
 *   get(obj, prop) { return obj[prop]; }
 * })
 * ```
 */
export const JSTYPE_ProxyObject: JSType = 76;

/**
 * Generator object created by generator functions.
 * ```js
 * function* gen() { yield 1; yield 2; }
 * const g = gen();
 * g.next()
 * ```
 */
const JSTYPE_Generator: JSType = 77;

/**
 * Async generator object for asynchronous iteration.
 * ```js
 * async function* asyncGen() {
 *   yield await promise;
 * }
 * ```
 */
const JSTYPE_AsyncGenerator: JSType = 79;

/**
 * Iterator for Array objects.
 * ```js
 * [1,2,3][Symbol.iterator]()
 * for (const x of array) {}
 * ```
 */
export const JSTYPE_JSArrayIterator: JSType = 80;

export const JSTYPE_Iterator: JSType = 81;
export const JSTYPE_IteratorHelper: JSType = 82;

/**
 * Iterator for Map objects.
 * ```js
 * map.keys()
 * map.values()
 * map.entries()
 * for (const [k,v] of map) {}
 * ```
 */
export const JSTYPE_MapIterator: JSType = 83;

/**
 * Iterator for Set objects.
 * ```js
 * set.values()
 * for (const value of set) {}
 * ```
 */
export const JSTYPE_SetIterator: JSType = 84;

/**
 * Iterator for String objects.
 * ```js
 * 'hello'[Symbol.iterator]()
 * for (const char of string) {}
 * ```
 */
const JSTYPE_StringIterator: JSType = 85;

export const JSTYPE_WrapForValidIterator: JSType = 86;

/**
 * Iterator for RegExp string matching.
 * ```js
 * 'abc'.matchAll(/./g)
 * for (const match of string.matchAll(regex)) {}
 * ```
 */
export const JSTYPE_RegExpStringIterator: JSType = 87;

/**
 * JavaScript Promise object for asynchronous operations.
 * ```js
 * new Promise((resolve, reject) => {})
 * Promise.resolve(42)
 * async function foo() { await promise; }
 * ```
 */
export const JSTYPE_JSPromise: JSType = 89;

/**
 * JavaScript Map object for key-value storage.
 * ```js
 * new Map()
 * map.set(key, value)
 * map.get(key)
 * ```
 */
export const JSTYPE_Map: JSType = 90;

/**
 * JavaScript Set object for unique value storage.
 * ```js
 * new Set()
 * set.add(value)
 * set.has(value)
 * ```
 */
export const JSTYPE_Set: JSType = 91;

/**
 * WeakMap for weak key-value references.
 * ```js
 * new WeakMap()
 * weakMap.set(object, value)
 * ```
 */
export const JSTYPE_WeakMap: JSType = 92;

/**
 * WeakSet for weak value references.
 * ```js
 * new WeakSet()
 * weakSet.add(object)
 * ```
 */
export const JSTYPE_WeakSet: JSType = 93;

const JSTYPE_WebAssemblyModule: JSType = 94;
const JSTYPE_WebAssemblyInstance: JSType = 95;
const JSTYPE_WebAssemblyGCObject: JSType = 96;
export const JSTYPE_CompiledObject: JSType = 97;
export const JSTYPE_SlimClosure: JSType = 98;
export const JSTYPE_SlimClosureWithProperties: JSType = 99;

/**
 * Boxed String object.
 * ```js
 * new String("hello")
 * ```
 */
export const JSTYPE_StringObject: JSType = 100;

export const JSTYPE_DerivedStringObject: JSType = 101;
export const JSTYPE_Event: JSType = 239;
export const JSTYPE_DOMWrapper: JSType = 238;

/**
 * This means that we don't have bindings for the type yet, but it
 * implements .toJSON()
 */
export const JSTYPE_JSAsJSONType: JSType = 240 | 1;

/**
 * `JSType` is a
 * newtype-const (not a Rust `enum`), so there is no derived stringifier.
 * Covers every `is_typed_array_or_array_buffer()` variant + `DataView`.
 * The `_ => "TypedArray"` arm is unreachable for any real
 * `ArrayBuffer.typedArrayType` (always one of the 14).
 */
export function jsTypeTypedArrayName(self: JSType): Bytes {
  switch (self) {
    case JSTYPE_ArrayBuffer:
      return letters("ArrayBuffer");
    case JSTYPE_Int8Array:
      return letters("Int8Array");
    case JSTYPE_Uint8Array:
      return letters("Uint8Array");
    case JSTYPE_Uint8ClampedArray:
      return letters("Uint8ClampedArray");
    case JSTYPE_Int16Array:
      return letters("Int16Array");
    case JSTYPE_Uint16Array:
      return letters("Uint16Array");
    case JSTYPE_Int32Array:
      return letters("Int32Array");
    case JSTYPE_Uint32Array:
      return letters("Uint32Array");
    case JSTYPE_Float16Array:
      return letters("Float16Array");
    case JSTYPE_Float32Array:
      return letters("Float32Array");
    case JSTYPE_Float64Array:
      return letters("Float64Array");
    case JSTYPE_BigInt64Array:
      return letters("BigInt64Array");
    case JSTYPE_BigUint64Array:
      return letters("BigUint64Array");
    case JSTYPE_DataView:
      return letters("DataView");
  }
  return letters("TypedArray");
}

export function jsTypeCanGet(self: JSType): boolean {
  if (
    self === JSTYPE_Array ||
    self === JSTYPE_ArrayBuffer ||
    self === JSTYPE_BigInt64Array ||
    self === JSTYPE_BigUint64Array ||
    self === JSTYPE_BooleanObject ||
    self === JSTYPE_DOMWrapper ||
    self === JSTYPE_DataView ||
    self === JSTYPE_DerivedArray ||
    self === JSTYPE_DerivedStringObject ||
    self === JSTYPE_ErrorInstance ||
    self === JSTYPE_Event ||
    self === JSTYPE_FinalObject ||
    self === JSTYPE_Float32Array ||
    self === JSTYPE_Float16Array ||
    self === JSTYPE_Float64Array ||
    self === JSTYPE_GlobalObject ||
    self === JSTYPE_Int16Array ||
    self === JSTYPE_Int32Array ||
    self === JSTYPE_Int8Array ||
    self === JSTYPE_InternalFunction ||
    self === JSTYPE_JSArrayIterator ||
    self === JSTYPE_AsyncGenerator ||
    self === JSTYPE_JSDate ||
    self === JSTYPE_JSFunction ||
    self === JSTYPE_CompiledClosure ||
    self === JSTYPE_CompiledObject ||
    self === JSTYPE_SlimClosure ||
    self === JSTYPE_SlimClosureWithProperties ||
    self === JSTYPE_Generator ||
    self === JSTYPE_Map ||
    self === JSTYPE_MapIterator ||
    self === JSTYPE_JSPromise ||
    self === JSTYPE_Set ||
    self === JSTYPE_SetIterator ||
    self === JSTYPE_IteratorHelper ||
    self === JSTYPE_Iterator ||
    self === JSTYPE_StringIterator ||
    self === JSTYPE_WeakMap ||
    self === JSTYPE_WeakSet ||
    self === JSTYPE_ModuleNamespaceObject ||
    self === JSTYPE_NumberObject ||
    self === JSTYPE_Object ||
    self === JSTYPE_ProxyObject ||
    self === JSTYPE_RegExpObject ||
    self === JSTYPE_ShadowRealm ||
    self === JSTYPE_StringObject ||
    self === JSTYPE_Uint16Array ||
    self === JSTYPE_Uint32Array ||
    self === JSTYPE_Uint8Array ||
    self === JSTYPE_Uint8ClampedArray ||
    self === JSTYPE_WebAssemblyModule ||
    self === JSTYPE_WebAssemblyInstance ||
    self === JSTYPE_WebAssemblyGCObject
  )
    return true;
  return false;
}

export function jsTypeIsObject(self: JSType): boolean {
  "use inline";
  // inline constexpr bool isObjectType(JSType type) { return type >= ObjectType; }
  return self >= JSTYPE_Object;
}

export function jsTypeIsFunction(self: JSType): boolean {
  "use inline";
  if (
    self === JSTYPE_JSFunction ||
    self === JSTYPE_CompiledClosure ||
    self === JSTYPE_SlimClosure ||
    self === JSTYPE_SlimClosureWithProperties ||
    self === JSTYPE_FunctionExecutable ||
    self === JSTYPE_InternalFunction
  )
    return true;
  return false;
}

export function jsTypeIsArrayBufferLike(self: JSType): boolean {
  if (
    self === JSTYPE_DataView ||
    self === JSTYPE_ArrayBuffer ||
    self === JSTYPE_BigInt64Array ||
    self === JSTYPE_BigUint64Array ||
    self === JSTYPE_Float32Array ||
    self === JSTYPE_Float16Array ||
    self === JSTYPE_Float64Array ||
    self === JSTYPE_Int16Array ||
    self === JSTYPE_Int32Array ||
    self === JSTYPE_Int8Array ||
    self === JSTYPE_Uint16Array ||
    self === JSTYPE_Uint32Array ||
    self === JSTYPE_Uint8Array ||
    self === JSTYPE_Uint8ClampedArray
  )
    return true;
  return false;
}

export function jsTypeIsHidden(self: JSType): boolean {
  if (
    self === JSTYPE_APIValueWrapper ||
    self === JSTYPE_NativeExecutable ||
    self === JSTYPE_ProgramExecutable ||
    self === JSTYPE_ModuleProgramExecutable ||
    self === JSTYPE_EvalExecutable ||
    self === JSTYPE_FunctionExecutable ||
    self === JSTYPE_UnlinkedFunctionExecutable ||
    self === JSTYPE_UnlinkedProgramCodeBlock ||
    self === JSTYPE_UnlinkedModuleProgramCodeBlock ||
    self === JSTYPE_UnlinkedEvalCodeBlock ||
    self === JSTYPE_UnlinkedFunctionCodeBlock ||
    self === JSTYPE_CodeBlock ||
    self === JSTYPE_JSCellButterfly ||
    self === JSTYPE_JSSourceCode ||
    self === JSTYPE_SlimPromiseReaction ||
    self === JSTYPE_FullPromiseReaction ||
    self === JSTYPE_PromiseAllContext ||
    self === JSTYPE_PromiseAllGlobalContext ||
    self === JSTYPE_CompiledEnvironment
  )
    return true;
  return false;
}

export function jsTypeIsString(self: JSType): boolean {
  return self === JSTYPE_String;
}

export function jsTypeIsStringObjectLike(self: JSType): boolean {
  "use inline";
  return self === JSTYPE_StringObject || self === JSTYPE_DerivedStringObject;
}

export function jsTypeIsStringLike(self: JSType): boolean {
  "use inline";
  if (self === JSTYPE_String || self === JSTYPE_StringObject || self === JSTYPE_DerivedStringObject) return true;
  return false;
}

export function jsTypeIsArray(self: JSType): boolean {
  "use inline";
  if (self === JSTYPE_Array || self === JSTYPE_DerivedArray) return true;
  return false;
}

export function jsTypeIsArrayLike(self: JSType): boolean {
  "use inline";
  if (
    self === JSTYPE_Array ||
    self === JSTYPE_DerivedArray ||
    self === JSTYPE_ArrayBuffer ||
    self === JSTYPE_BigInt64Array ||
    self === JSTYPE_BigUint64Array ||
    self === JSTYPE_Float32Array ||
    self === JSTYPE_Float16Array ||
    self === JSTYPE_Float64Array ||
    self === JSTYPE_Int16Array ||
    self === JSTYPE_Int32Array ||
    self === JSTYPE_Int8Array ||
    self === JSTYPE_Uint16Array ||
    self === JSTYPE_Uint32Array ||
    self === JSTYPE_Uint8Array ||
    self === JSTYPE_Uint8ClampedArray
  )
    return true;
  return false;
}

export function jsTypeIsSet(self: JSType): boolean {
  "use inline";
  if (self === JSTYPE_Set || self === JSTYPE_WeakSet) return true;
  return false;
}

export function jsTypeIsMap(self: JSType): boolean {
  "use inline";
  if (self === JSTYPE_Map || self === JSTYPE_WeakMap) return true;
  return false;
}

export function jsTypeIsIndexable(self: JSType): boolean {
  "use inline";
  if (
    self === JSTYPE_Object ||
    self === JSTYPE_FinalObject ||
    self === JSTYPE_Array ||
    self === JSTYPE_DerivedArray ||
    self === JSTYPE_ErrorInstance ||
    self === JSTYPE_JSFunction ||
    self === JSTYPE_CompiledClosure ||
    self === JSTYPE_CompiledObject ||
    self === JSTYPE_SlimClosure ||
    self === JSTYPE_SlimClosureWithProperties ||
    self === JSTYPE_InternalFunction ||
    self === JSTYPE_ArrayBuffer ||
    self === JSTYPE_BigInt64Array ||
    self === JSTYPE_BigUint64Array ||
    self === JSTYPE_Float32Array ||
    self === JSTYPE_Float16Array ||
    self === JSTYPE_Float64Array ||
    self === JSTYPE_Int16Array ||
    self === JSTYPE_Int32Array ||
    self === JSTYPE_Int8Array ||
    self === JSTYPE_Uint16Array ||
    self === JSTYPE_Uint32Array ||
    self === JSTYPE_Uint8Array ||
    self === JSTYPE_Uint8ClampedArray
  )
    return true;
  return false;
}
