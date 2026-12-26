// A namespace gets its mark through a key that is only a string.
import * as namespace from "./marks.mjs";

export const key = "__esModule";
console.log(Reflect.set(namespace, key, true), namespace[key]);
namespace[key] = false;
console.log(namespace[key], typeof Object.getOwnPropertyDescriptor(Object.getPrototypeOf(namespace), key).set);
