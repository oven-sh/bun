"use dough";
// In the place of engine/host/js/types.js
import { isAnyArrayBuffer, isProxy, isSharedArrayBuffer, isStringObject } from "node:util/types";

export const exports = { isAnyArrayBuffer: v => isAnyArrayBuffer(v), isProxy: v => isProxy(v), isStringObject: v => isStringObject(v), isSharedArrayBuffer: v => isSharedArrayBuffer(v) };
