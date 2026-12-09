"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { type Bytes, endsWithText, isText } from "../../../rust/bytes.ts";
import { caught, failureOf } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf } from "dough";
import { secureZero } from "../../bun-alloc/index.ts";
import { type JsError, ThrownJsError } from "../../bun-core/global.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { type CoreString, Utf8BytesKind, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { ERROR_CODE_INVALID_ARG_VALUE, ERROR_CODE_TLS_INVALID_PROTOCOL_VERSION } from "../../codegen/error-code.generated.ts";
import {
  ALPNProtocolsKind,
  TLSOptions,
  type TLSOptionsFile,
  TLSOptionsFileKind,
  type TLSOptionsSingleFile,
  TLSOptionsSingleFileKind,
  type TLSVersion,
  TLSVersionKind,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { Builder, type SSLConfig } from "../../http/ssl-config.ts";
import { jsGlobalObjectErr, jsGlobalObjectThrowInvalidArguments } from "../../jsc/jsglobal-object.ts";
import type { VirtualMachine } from "../../jsc/virtual-machine.ts";
import type { Blob } from "../../jsc/webcore-types.ts";
import { newSensitiveCString } from "../../model/core/util.ts";
import { asArrayBuffer } from "../../model/jsc/array-buffer.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { readFromBlob } from "../../model/runtime/socket/ssl-config.ts";
import { isAbsolute } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { F_OK, access } from "../../sys/index.ts";

export const enum ReadFromBlobErrorKind {
  Js,
  NullStore,
  NotAFile,
  EmptyFile,
}
export type ReadFromBlobError =
  | { readonly kind: ReadFromBlobErrorKind.Js; readonly value: JsError }
  | { readonly kind: ReadFromBlobErrorKind.NullStore }
  | { readonly kind: ReadFromBlobErrorKind.NotAFile }
  | { readonly kind: ReadFromBlobErrorKind.EmptyFile };

export function readFromBlobErrorFrom(e: JsError): ReadFromBlobError {
  return { kind: ReadFromBlobErrorKind.Js, value: e };
}

function fromString(string_: CoreString): Bytes {
  const utf82 = string_.toUtf8();
  const copy_ = newSensitiveCString(utf8BytesSlice(utf82));
  if (utf82.kind === Utf8BytesKind.Owned) {
    const transcoded = utf82.value;
    secureZero(transcoded.bytes());
  }
  return copy_;
}

/** The protocol code for a `minVersion` / `maxVersion` option, 0 if it isn't set. */
function protocolVersion(bound: string, version: TLSVersion): i32 {
  let name: CoreString;
  switch (version.kind) {
    case TLSVersionKind.None:
      return 0;
    case TLSVersionKind.Code:
      return version.value;
    case TLSVersionKind.Name:
      name = version.value;
      break;
  }
  const code = protocolVersionCode(utf8BytesSlice(name.toUtf8()));
  if (code === 0) {
    const formatter = new Formatter();
    name.fmt2(formatter);
    throw new ThrownJsError(
      jsGlobalObjectErr(
        ERROR_CODE_TLS_INVALID_PROTOCOL_VERSION,
        `"${formatter.text}" is not a valid ${bound} TLS protocol version`,
      ).throw(),
    );
  }
  return code;
}

export function protocolVersionCode(name: Bytes): i32 {
  "use inline";
  if (isText(name, "TLSv1")) return 769;
  if (isText(name, "TLSv1.1")) return 770;
  if (isText(name, "TLSv1.2")) return 771;
  if (isText(name, "TLSv1.3")) return 772;
  return 0;
}

/** For a client, where `tls: {}` means `tls: true`. */
export function parsedTlsOrDefaults(self: Pinned<SSLConfig> | null, vm: VirtualMachine): Pinned<SSLConfig> {
  return self ?? vm.tlsConfig(Builder.default(), false);
}

export function parsedTlsFromJs(vm: VirtualMachine, value: JSValue, isServer: boolean): Pinned<SSLConfig> | null {
  "use inline";
  const generated = TLSOptions.fromJs(value);
  return parsedTlsFromGenerated(vm, generated, isServer);
}

function parsedTlsFromGenerated(vm: VirtualMachine, generated: Pinned<TLSOptions>, isServer: boolean): Pinned<SSLConfig> | null {
  const given = parsedTlsGiven(generated, isServer);
  return given !== null ? vm.tlsConfig(given, isServer) : null;
}

/** The options without the defaults, for an owner that outlives a change of them. */
function parsedTlsGiven(generated: Pinned<TLSOptions>, isServer: boolean): Pinned<Builder> | null {
  const path = (field: string, path2: CoreString | null): Bytes | null => (path2 !== null ? handlePath(field, path2) : null);
  const result = Builder.default();
  const string_ = generated.passphrase;
  result.config.passphrase = string_ !== null ? fromString(string_) : null;
  result.config.dhParamsFileName = path("dhParamsFile", generated.dhParamsFile);
  const serverName = generated.serverName;
  if (serverName !== null) {
    const serverName2 = serverName.toUtf8();
    // `serverName` is a C string: SNI and the certificate check would see the name up to the NUL.
    if (containsChar(utf8BytesSlice(serverName2), 0))
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments('"serverName" must not contain null bytes'));
    result.config.serverName = newSensitiveCString(utf8BytesSlice(serverName2));
  }
  result.config.lowMemoryMode = generated.lowMemoryMode;
  result.rejectUnauthorized = generated.rejectUnauthorized;
  result.config.requestCert = bitOf(generated.requestCert);
  result.config.secureOptions = generated.secureOptions;
  result.config.sslMinVersion = protocolVersion("minimum", generated.sslMinVersion);
  result.config.sslMaxVersion = protocolVersion("maximum", generated.sslMaxVersion);
  result.config.sessionTimeout = generated.sessionTimeout;
  result.config.allowPartialTrustChain = generated.allowPartialTrustChain;
  const sigalgs = generated.sigalgs;
  result.config.sigalgs = sigalgs !== null ? fromString(sigalgs) : null;
  // `ecdhCurve: 'auto'`, Node's default, means the library's default group list.
  const ecdhCurve = generated.ecdhCurve;
  let bytes: Bytes | null;
  if (ecdhCurve !== null) {
    const ecdhCurveBytes = ecdhCurve.toUtf8();
    bytes = !isText(utf8BytesSlice(ecdhCurveBytes), "auto") ? newSensitiveCString(utf8BytesSlice(ecdhCurveBytes)) : null;
  } else {
    bytes = null;
  }
  result.config.ecdhCurve = bytes;
  result.config.ca = handleFileForField("ca", generated.ca);
  result.config.cert = handleFileForField("cert", generated.cert);
  result.config.key = handleFileForField("key", generated.key);
  result.config.crl = handleFileForField("crl", generated.crl);
  result.config.keyFileName = path("keyFile", generated.keyFile);
  result.config.certFileName = path("certFile", generated.certFile);
  result.config.caFileName = path("caFile", generated.caFile);
  const alpnProtocols = generated.alpnProtocols;
  let protos: Bytes | null;
  switch (alpnProtocols.kind) {
    case ALPNProtocolsKind.None:
      protos = null;
      break;
    case ALPNProtocolsKind.String: {
      const val = alpnProtocols.value;
      protos = fromString(val);
      break;
    }
    case ALPNProtocolsKind.Buffer: {
      const val = alpnProtocols.value;
      protos = newSensitiveCString(asArrayBuffer(val.ptr).byteSlice());
      break;
    }
  }
  result.config.protos = protos;
  const ciphers = generated.ciphers;
  result.config.sslCiphers = ciphers !== null ? fromString(ciphers) : null;
  result.config.clientRenegotiationLimit = generated.clientRenegotiationLimit;
  result.config.clientRenegotiationWindow = generated.clientRenegotiationWindow;
  result.config.requiresCustomRequestCtx =
    result.config.serverName !== null ||
    result.config.ca !== null ||
    result.config.cert !== null ||
    result.config.key !== null ||
    result.config.crl !== null ||
    result.config.secureOptions !== 0 ||
    result.config.sslMinVersion !== 0 ||
    result.config.sslMaxVersion !== 0 ||
    result.config.sigalgs !== null ||
    result.config.ecdhCurve !== null ||
    result.config.sessionTimeout !== 0 ||
    result.config.allowPartialTrustChain ||
    result.config.keyFileName !== null ||
    result.config.certFileName !== null ||
    result.config.caFileName !== null ||
    result.config.protos !== null ||
    result.config.sslCiphers !== null;
  const any_ =
    result.config.requiresCustomRequestCtx ||
    result.config.passphrase !== null ||
    result.config.dhParamsFileName !== null ||
    result.config.lowMemoryMode ||
    result.rejectUnauthorized !== null ||
    generated.requestCert ||
    result.config.clientRenegotiationLimit !== 0 ||
    result.config.clientRenegotiationWindow !== 0;
  // `ca: []` trusts nothing. By itself it doesn't turn a server's TLS on.
  const list = generated.ca;
  if (list.kind === TLSOptionsFileKind.Array && list.value.length === 0 && (any_ || !isServer)) {
    result.config.ca = [];
    result.config.requiresCustomRequestCtx = true;
    return result;
  }
  return any_ ? result : null;
}

function handlePath(field: string, string_: CoreString): Bytes {
  const name = string_.toUtf8();
  const name2 = utf8BytesSlice(name);
  if (containsChar(name2, 0)) {
    throw new ThrownJsError(
      jsGlobalObjectErr(ERROR_CODE_INVALID_ARG_VALUE, `TLSOptions.${field} must be a path without null bytes`).throw(),
    );
  }
  // Opened later (for fetch, on the HTTP thread), and the SSL_CTX caches key on this string.
  const path = !isAbsolute(name2) ? pinned(GenericPath.fromTopLevelDir()) : pinned(GenericPath.new());
  // The kernel resolves `..` through symlinks, so it is left in. Win32 resolves it as `resolve` does, which also knows `C:foo` and `\foo`.
  path.push(name2);
  // `push` drops a trailing slash, with which no file opens.
  if (
    name2.length === 0 ||
    endsWithText(name2, "/") ||
    failureOf(() => access(path.asSlice(), F_OK), ThrownSysErrorError) instanceof ThrownSysErrorError
  ) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`Unable to access ${field} path`));
  }
  // BoringSSL's fopen is narrow on Windows: a non-ASCII cwd must not be baked into the path.
  return newSensitiveCString(path.asSlice());
}

function handleFileForField(field: string, file: TLSOptionsFile): Lasting<Bytes[]> | null {
  const result = caught(() => handleFile(file), ThrownReadFromBlobError);
  if (!(result instanceof ThrownReadFromBlobError)) return result;
  if (result instanceof ThrownReadFromBlobError && result.error.kind === ReadFromBlobErrorKind.Js) {
    throw new ThrownJsError(result.error.value);
  }
  if (result instanceof ThrownReadFromBlobError && result.error.kind === ReadFromBlobErrorKind.EmptyFile) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`TLSOptions.${field} is an empty file`));
  }
  throw new ThrownJsError(
    jsGlobalObjectThrowInvalidArguments(`TLSOptions.${field} is not a valid BunFile (non-BunFile \`Blob\`s are not supported)`),
  );
}

function handleFile(file: TLSOptionsFile): Lasting<Bytes[]> | null {
  let singleFile: SingleFile;
  switch (file.kind) {
    case TLSOptionsFileKind.None:
      return null;
    case TLSOptionsFileKind.String: {
      const val = file.value;
      singleFile = { kind: SingleFileKind.String, value: val };
      break;
    }
    case TLSOptionsFileKind.Buffer: {
      const val = file.value;
      singleFile = { kind: SingleFileKind.Buffer, value: val.ptr };
      break;
    }
    case TLSOptionsFileKind.File: {
      const val = file.value;
      singleFile = { kind: SingleFileKind.File, value: val.ptr };
      break;
    }
    case TLSOptionsFileKind.Array:
      return handleFileArray(file.value.all());
  }
  const single = handleSingleFile(singleFile);
  return vecOf([single]).all();
}

function handleFileArray(elements: Lasting<TLSOptionsSingleFile[]>): Lasting<Bytes[]> | null {
  if (elements.length === 0) return null;
  const result = pinned(roomy<Bytes>(elements.length));
  for (const elem of elements) {
    let file: SingleFile;
    switch (elem.kind) {
      case TLSOptionsSingleFileKind.String: {
        const val = elem.value;
        file = { kind: SingleFileKind.String, value: val };
        break;
      }
      case TLSOptionsSingleFileKind.Buffer: {
        const val = elem.value;
        file = { kind: SingleFileKind.Buffer, value: val.ptr };
        break;
      }
      case TLSOptionsSingleFileKind.File: {
        const val = elem.value;
        file = { kind: SingleFileKind.File, value: val.ptr };
        break;
      }
    }
    result.push(handleSingleFile(file));
  }
  return result.all();
}

const enum SingleFileKind {
  String,
  Buffer,
  File,
}
type SingleFile =
  | { readonly kind: SingleFileKind.String; readonly value: CoreString }
  | { readonly kind: SingleFileKind.Buffer; readonly value: JSObject }
  | { readonly kind: SingleFileKind.File; readonly value: Blob };

function handleSingleFile(file: SingleFile): Bytes {
  switch (file.kind) {
    case SingleFileKind.String: {
      const string_ = file.value;
      return fromString(string_);
    }
    case SingleFileKind.Buffer: {
      const jscBuffer = file.value;
      const buffer = pinned(asArrayBuffer(jscBuffer));
      return newSensitiveCString(buffer.byteSlice());
    }
    case SingleFileKind.File: {
      const blob = file.value;
      return readFromBlob(blob);
    }
  }
}

export class ThrownReadFromBlobError {
  constructor(readonly error: ReadFromBlobError) {}
}
