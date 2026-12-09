"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import { ThrownBindgenError } from "../common/records.ts";
import { bool, hostFnReturn, hostFnReturn3, utf8_VecU8 } from "../jsc/bindgen.ts";
import { JsScopeWith } from "../model/jsc/bindgen.ts";
import { externBytesGet } from "../model/jsc/bindgen/extern-types.ts";
import type { JSValue } from "../model/jsc/js-value.ts";
import { apply, makeDiff, parse } from "../patch-jsc/testing.ts";

export function Bun__Bindgen__PatchTesting__apply(global: true | null, patchfile: Bytes | null, dir: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const patchfile2 = externBytesGet(patchfile);
    const result = caught(() => apply(patchfile2, dir), ThrownJsError);
    return hostFnReturn3<boolean | ThrownJsError, boolean>(result, value => bool(value));
  });
}

export function Bun__Bindgen__PatchTesting__makeDiff(global: true | null, oldFolder: Bytes | null, newFolder: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const oldFolder2 = externBytesGet(oldFolder);
    const newFolder2 = externBytesGet(newFolder);
    const result = caught((): Pinned<Buf> => makeDiff(oldFolder2, newFolder2), ThrownJsError);
    return hostFnReturn3<Pinned<Buf> | ThrownJsError, Pinned<Buf>>(result, (value: Pinned<Buf>): JSValue => utf8_VecU8(value));
  });
}

export function Bun__Bindgen__PatchTesting__parse(global: true | null, patchfile: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const patchfile2 = externBytesGet(patchfile);
    const result = caught((): Pinned<Buf> => parse(patchfile2), ThrownBindgenError);
    return hostFnReturn<Pinned<Buf> | ThrownBindgenError, Pinned<Buf>>(result, (value: Pinned<Buf>): JSValue => utf8_VecU8(value));
  });
}
