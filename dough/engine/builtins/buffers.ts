"use dough";
import { installArrayBuffer, installSharedArrayBuffer } from "./array-buffer.ts";
import { installAtomics } from "./atomics.ts";
import { installBase64 } from "./base64.ts";
import { installDataView } from "./data-view.ts";
import { installTypedArrays } from "./typed-array.ts";

export function installBuffers(): void {
  installArrayBuffer();
  installSharedArrayBuffer();
  installTypedArrays();
  installBase64();
  installDataView();
  installAtomics();
}
