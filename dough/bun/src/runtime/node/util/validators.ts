"use on demand";
import { formatted } from "../../../../rust/formatting.ts";
import type { JsError } from "../../../bun-core/global.ts";
import { ERROR_CODE_INVALID_ARG_TYPE } from "../../../codegen/error-code.generated.ts";
import { jsGlobalObjectErr } from "../../../jsc/jsglobal-object.ts";
import { jsValueTypeName } from "../../../jsc/jsvalue.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";

function throwErrInvalidArgTypeWithMessage(args: string): JsError {
  "use cold";
  return jsGlobalObjectErr(ERROR_CODE_INVALID_ARG_TYPE, args).throw();
}

export function throwErrInvalidArgType(name: string, expectedType: string, value: JSValue): JsError {
  "use cold";
  const actualType = jsValueTypeName(value);
  return throwErrInvalidArgTypeWithMessage(
    `The "${name}" property must be of type ${expectedType}, got ${formatted(f => actualType.fmt2(f))}`,
  );
}
