// A function of the host names a value that it refuses in the message of its error, and says there whether the object has properties of its own: fields that nobody reads count.
// The output is stored: plain Bun has the same function, so it would agree with a fault.
import { Readable } from "node:stream";
function told(run: () => unknown): string {
  try { return "answered " + String(run()); } catch (error: any) { return `${error.code}: ${error.message}`; }
}
const values: any[] = [
  new (Object.defineProperty(class { x = 1; y = 2; }, "name", { get() { return "Computed"; } }))(),
  new (Object.defineProperty(class {}, "name", { get() { return "Computed"; } }))(),
  { __proto__: null, a: 1 },
  { __proto__: null },
  { get constructor() { return Object; }, b: 2 },
];
for (const value of values) console.log(told(() => Buffer.prototype.compare.call(value, Buffer.alloc(1))));
for (const value of values) console.log(told(() => Buffer.prototype.toString.call(value)));
for (const value of values) console.log(told(() => Buffer.prototype.write.call(value, "x")));
for (const value of values) console.log(told(() => (Response.prototype as any).text.call(value)));
for (const value of values) console.log(told(() => (URL.prototype as any).toString.call(value)));
for (const value of values) console.log(told(() => (TextDecoder.prototype as any).decode.call(value)));
for (const value of values) console.log(told(() => (Bun.Glob.prototype as any).match.call(value)));
for (const value of values) console.log(told(() => (Request.prototype as any).clone.call(value)));
for (const value of values) console.log(told(() => (Bun.file("x") as any).slice.call(value)));
const Unnamed: any = Object.defineProperty(class { a = 1; }, "name", { get() { return "Computed"; } });
Unnamed.prototype.text = Response.prototype.text;
console.log(told(() => new Unnamed().text()));
const bare: any = { __proto__: { __proto__: null, text: Response.prototype.text }, a: 1 };
console.log(told(() => bare.text()));
const bound = Response.prototype.text.bind({ __proto__: null, c: 3 } as any);
console.log(told(() => bound()));
console.log(told(() => Reflect.apply(Response.prototype.text, { __proto__: null, d: 4 }, [])));
/* Output:
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Value of "this" must be of type Buffer
ERR_INVALID_THIS: Expected this to be instanceof Response, but received an instance of Computed
ERR_INVALID_THIS: Expected this to be instanceof Response, but received an instance of Computed
ERR_INVALID_THIS: Expected this to be instanceof Response, but received [Object: null prototype]
ERR_INVALID_THIS: Expected this to be instanceof Response, but received [Object: null prototype] {}
ERR_INVALID_THIS: Expected this to be instanceof Response, but received an instance of Object
undefined: Receiver must be an instance of class URL
undefined: Receiver must be an instance of class URL
undefined: Receiver must be an instance of class URL
undefined: Receiver must be an instance of class URL
undefined: Receiver must be an instance of class URL
ERR_INVALID_THIS: Value of "this" must be of type TextDecoder
ERR_INVALID_THIS: Value of "this" must be of type TextDecoder
ERR_INVALID_THIS: Value of "this" must be of type TextDecoder
ERR_INVALID_THIS: Value of "this" must be of type TextDecoder
ERR_INVALID_THIS: Value of "this" must be of type TextDecoder
ERR_INVALID_THIS: Expected this to be instanceof Glob, but received an instance of Computed
ERR_INVALID_THIS: Expected this to be instanceof Glob, but received an instance of Computed
ERR_INVALID_THIS: Expected this to be instanceof Glob, but received [Object: null prototype]
ERR_INVALID_THIS: Expected this to be instanceof Glob, but received [Object: null prototype] {}
ERR_INVALID_THIS: Expected this to be instanceof Glob, but received an instance of Object
ERR_INVALID_THIS: Expected this to be instanceof Request, but received an instance of Computed
ERR_INVALID_THIS: Expected this to be instanceof Request, but received an instance of Computed
ERR_INVALID_THIS: Expected this to be instanceof Request, but received [Object: null prototype]
ERR_INVALID_THIS: Expected this to be instanceof Request, but received [Object: null prototype] {}
ERR_INVALID_THIS: Expected this to be instanceof Request, but received an instance of Object
ERR_INVALID_THIS: Value of "this" must be of type Blob
ERR_INVALID_THIS: Value of "this" must be of type Blob
ERR_INVALID_THIS: Value of "this" must be of type Blob
ERR_INVALID_THIS: Value of "this" must be of type Blob
ERR_INVALID_THIS: Value of "this" must be of type Blob
ERR_INVALID_THIS: Expected this to be instanceof Response, but received an instance of Computed
ERR_INVALID_THIS: Expected this to be instanceof Response, but received [Object]
ERR_INVALID_THIS: Expected this to be instanceof Response, but received [Object: null prototype]
ERR_INVALID_THIS: Expected this to be instanceof Response, but received [Object: null prototype]
*/
