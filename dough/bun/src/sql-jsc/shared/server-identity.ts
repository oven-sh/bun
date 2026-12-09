"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { letters } from "dough";
import { ThrownJsError } from "../../bun-core/global.ts";
import {
  ERROR_CODE_ERR_TLS_CERT_ALTNAME_INVALID,
  ERROR_CODE_INVALID_RETURN_VALUE,
  errorCodeFmt,
} from "../../codegen/error-code.generated.ts";
import { createUtf8ForJs } from "../../jsc/bun-string-jsc.ts";
import { fromJsHostCall } from "../../jsc/host-fn.ts";
import {
  jsGlobalObjectDetermineSpecificType,
  jsGlobalObjectTakeError,
  jsGlobalObjectThrowInvalidPropertyTypeValue,
} from "../../jsc/jsglobal-object.ts";
import { jsValueAsAnyPromise, jsValueGet2, jsValueIsCallable, jsValueIsObject, jsValueToBoolean } from "../../jsc/jsvalue.ts";
import type { SSL } from "../../model/boringssl-sys/boringssl.ts";
import { JSVALUE_UNDEFINED, type JSValue, ThrownJSValue } from "../../model/jsc/js-value.ts";
import { virtualMachineGet } from "../../model/jsc/virtual-machine.ts";
import { Bun__X509__toJSLegacyEncoding } from "../../model/sql-jsc/shared/server-identity.ts";
import { type AnySocket, anySocketReleaseHeldFlight } from "../../uws-sys/socket.ts";

export function callbackOf(tls: JSValue): JSValue | null {
  if (!jsValueIsObject(tls)) return null;
  const callback = jsValueGet2(tls, "checkServerIdentity");
  if (callback !== null && jsValueIsCallable(callback)) return callback;
  if (callback !== null && !callback.isNull())
    throw new ThrownJsError(jsGlobalObjectThrowInvalidPropertyTypeValue(letters("tls.checkServerIdentity"), letters("function"), callback));
  return null;
}

/** `Err` is what the connection fails with. Last uses `ssl`, which is `socket`'s, before it runs user code, which can close the connection. */
export function serverIdentityCheck(callback: JSValue, socket: AnySocket, ssl: SSL | null, hostname: Bytes): void {
  using entered = virtualMachineGet().enterEventLoopScope();
  const reason2 = caught(() => verdict(callback, ssl, hostname), ThrownJsError);
  if (!(reason2 instanceof ThrownJsError) && reason2 === null) return;
  let reason: JSValue;
  if (!(reason2 instanceof ThrownJsError) && reason2 !== null) {
    reason = reason2;
  } else {
    if (!(reason2 instanceof ThrownJsError)) unreachable();
    const thrown = reason2.error;
    reason = jsGlobalObjectTakeError(thrown);
  }
  // TLS 1.3 has not sent the client certificate yet.
  anySocketReleaseHeldFlight(socket);
  throw new ThrownJSValue(reason);
}

/** `null` approves. */
function verdict(callback: JSValue, ssl: SSL | null, hostname: Bytes): JSValue | null {
  const cert = ssl !== null ? ssl.peerLeafCertificate() : null;
  if (cert === null) return noVerdict();
  const cert2 = fromJsHostCall(() => Bun__X509__toJSLegacyEncoding(cert));
  const hostname2 = createUtf8ForJs(hostname);
  const jsValue = callback.withCall(JSVALUE_UNDEFINED, [hostname2, cert2]);
  // Any object counts: a DOMException or a util.inherits() error is not an ErrorInstance cell.
  if (jsValueIsObject(jsValue) && jsValueAsAnyPromise(jsValue) === null) return jsValue;
  // As in Node, every other truthy value refuses too, the Promise of an async callback included.
  if (jsValueToBoolean(jsValue)) {
    const received = jsGlobalObjectDetermineSpecificType(jsValue);
    return errorCodeFmt(
      ERROR_CODE_INVALID_RETURN_VALUE,
      `Expected undefined or an Error to be returned from the "tls.checkServerIdentity" function but got ${formatted(f => received.fmt2(f))}.`,
    );
  }
  return null;
}

function noVerdict(): JSValue {
  "use inline";
  return errorCodeFmt(ERROR_CODE_ERR_TLS_CERT_ALTNAME_INVALID, "tls.checkServerIdentity could not be asked about the server's certificate");
}
