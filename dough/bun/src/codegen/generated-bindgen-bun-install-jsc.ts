"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import type { CoreString } from "../bun-core/string/index.ts";
import { ThrownBindgenError } from "../common/records.ts";
import { fromUrl, parseUrl } from "../install-jsc/hosted-git-info-jsc.ts";
import { loadNpmrc, parse } from "../install-jsc/ini-jsc.ts";
import { parseLockfile } from "../install-jsc/install-binding.ts";
import { architectureIsMatch, operatingSystemIsMatch, parseManifest } from "../install-jsc/npm-jsc.ts";
import { JS_LOCAL_NULL, array, bool, hostFnReturn, hostFnReturn2, hostFnReturn3, toJsString, utf8_VecU8 } from "../jsc/bindgen.ts";
import { adoptString } from "../jsc/bindgen/extern-types.ts";
import type { WTFStringImplStruct } from "../model/alloc.ts";
import { JsScopeWith } from "../model/jsc/bindgen.ts";
import { externBytesGet, externVectorIntoVecWith2 } from "../model/jsc/bindgen/extern-types.ts";
import { toJsObject } from "../model/jsc/bindgen/to-js.ts";
import type { JSValue } from "../model/jsc/js-value.ts";

export class HostedGitInfoJscHostedGitInfo implements Value {
  constructor(
    readonly type: CoreString,
    readonly domain: CoreString,
    readonly project: CoreString,
    readonly user: CoreString | null,
    readonly committish: CoreString | null,
    readonly defaultRepresentation: CoreString,
  ) {}

  intoJs(): JSValue {
    const string2 = toJsString(this.type);
    const string3 = toJsString(this.domain);
    const string4 = toJsString(this.project);
    const value = this.user;
    const x = value !== null ? toJsString(value) : JS_LOCAL_NULL;
    const committish = this.committish;
    const values: Lasting<JSValue[]> = [
      string2,
      string3,
      string4,
      x,
      committish !== null ? toJsString(committish) : JS_LOCAL_NULL,
      toJsString(this.defaultRepresentation),
    ];
    return toJsObject(22, 3, true, values);
  }
}

export function Bun__Bindgen__HostedGitInfoJsc__fromUrl(global: true | null, url: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const url2 = externBytesGet(url);
    const result = caught(() => fromUrl(url2), ThrownBindgenError);
    return hostFnReturn<HostedGitInfoJscHostedGitInfo | null | ThrownBindgenError, HostedGitInfoJscHostedGitInfo | null>(result, value => {
      if (value !== null) return value.intoJs();
      return JS_LOCAL_NULL;
    });
  });
}

export function Bun__Bindgen__HostedGitInfoJsc__parseUrl(global: true | null, url: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const url2 = externBytesGet(url);
    const result = caught(() => parseUrl(url2), ThrownBindgenError);
    return hostFnReturn<CoreString | ThrownBindgenError, CoreString>(result, value => toJsString(value));
  });
}

export function Bun__Bindgen__IniJsc__loadNpmrc(global: true | null, contents: Bytes | null, env: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const contents2 = externBytesGet(contents);
    const result = caught(() => loadNpmrc(contents2, env), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__IniJsc__parse(global: true | null, source: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const source2 = externBytesGet(source);
    const result = caught(() => parse(source2), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__InstallBinding__parseLockfile(global: true | null, cwd: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const cwd2 = externBytesGet(cwd);
    const result = caught(() => parseLockfile(cwd2), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export class PackageManifest implements Value {
  constructor(
    readonly name: Pinned<Buf>,
    readonly versions: Pinned<Vec<Pinned<Buf>>>,
  ) {}

  intoJs(): JSValue {
    const values = utf8_VecU8(this.name);
    const values2 = array(this.versions, value => utf8_VecU8(value));
    return toJsObject(28, 4, true, [values, values2]);
  }
}

export function Bun__Bindgen__NpmJsc__architectureIsMatch(
  global: true | null,
  names: Pinned<Vec<Pinned<WTFStringImplStruct> | null>>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const names2 = pinned(externVectorIntoVecWith2(names, value => adoptString(value).intoUtf8()));
    return hostFnReturn2<boolean>(architectureIsMatch(names2), value => bool(value));
  });
}

export function Bun__Bindgen__NpmJsc__parseManifest(global: true | null, manifestFilename: Bytes | null, registry: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const manifestFilename2 = externBytesGet(manifestFilename);
    const registry2 = externBytesGet(registry);
    const result = caught(() => parseManifest(manifestFilename2, registry2), ThrownBindgenError);
    return hostFnReturn<PackageManifest | ThrownBindgenError, PackageManifest>(result, value => value.intoJs());
  });
}

export function Bun__Bindgen__NpmJsc__operatingSystemIsMatch(
  global: true | null,
  names: Pinned<Vec<Pinned<WTFStringImplStruct> | null>>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const names2 = pinned(externVectorIntoVecWith2(names, value => adoptString(value).intoUtf8()));
    return hostFnReturn2<boolean>(operatingSystemIsMatch(names2), value => bool(value));
  });
}
