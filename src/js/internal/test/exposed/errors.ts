// "internal/errors" under --expose-internals.
const { SystemError, kIsNodeError } = require("internal/system_error");

// The ERR_* hierarchy is native: these are the ones that vendored tests make.
const codes: Record<string, Function> = {
  ERR_INVALID_ARG_TYPE: function (name, expected, actual) {
    return $ERR_INVALID_ARG_TYPE(name, expected, actual);
  },
  ERR_IPC_CHANNEL_CLOSED: function () {
    return $ERR_IPC_CHANNEL_CLOSED();
  },
  ERR_OUT_OF_RANGE: function (name, range, value) {
    return $ERR_OUT_OF_RANGE(name, range, value);
  },
};

/** That of ErrorCode.cpp. */
function determineSpecificType(value: unknown) {
  const separator = ". Received ";
  const { message } = $ERR_INVALID_ARG_TYPE("value", "string", value);
  return message.slice(message.indexOf(separator) + separator.length);
}

export default {
  ...require("internal/errors"),
  determineSpecificType,
  DNSException: require("internal/dns").DNSException,
  AbortError: function (message, options) {
    return $makeAbortError(message, options);
  },
  SystemError,
  kIsNodeError,
  codes,
  E(code: string, prefix: string) {
    codes[code] = SystemError.bind(undefined, code, prefix);
  },
};
