"use on demand";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { BrotliErrorError, ThrownBrotliErrorError, errorName as brotliErrorErrorName } from "../brotli/error.ts";
import { type CoreError, equalsError as errorEqualsError, errorName as bunCoreErrorErrorName } from "../bun-core/error.ts";
import "../bun-core/output.ts";
import { type SystemErrno, errnoLinuxErrnoStrFromSystemErrno } from "../errno/linux-errno.ts";
import { Http1ErrorError } from "../http1/error.ts";
import { ErrorKind as ZlibErrorErrorKind, ThrownZlibErrorError, type ZlibErrorError } from "../zlib/error.ts";
import { FromFrom as ZstdFromFrom, ThrownZstdError, ZstdError } from "../zstd/index.ts";

export function equalsError(error: HttpErrorError, error2: HttpErrorError): boolean {
  switch (error.kind) {
    case ErrorKind.CompressionFailed:
      return error2.kind === ErrorKind.CompressionFailed;
    case ErrorKind.Aborted:
      return error2.kind === ErrorKind.Aborted;
    case ErrorKind.WriteFailed:
      return error2.kind === ErrorKind.WriteFailed;
    case ErrorKind.HTTP2RefusedStream:
      return error2.kind === ErrorKind.HTTP2RefusedStream;
    case ErrorKind.HTTP2ContentLengthMismatch:
      return error2.kind === ErrorKind.HTTP2ContentLengthMismatch;
    case ErrorKind.HTTP2FrameSizeError:
      return error2.kind === ErrorKind.HTTP2FrameSizeError;
    case ErrorKind.HTTP2ProtocolError:
      return error2.kind === ErrorKind.HTTP2ProtocolError;
    case ErrorKind.HTTP2FlowControlError:
      return error2.kind === ErrorKind.HTTP2FlowControlError;
    case ErrorKind.HTTP2EnhanceYourCalm:
      return error2.kind === ErrorKind.HTTP2EnhanceYourCalm;
    case ErrorKind.HTTP2HeaderListTooLarge:
      return error2.kind === ErrorKind.HTTP2HeaderListTooLarge;
    case ErrorKind.HTTP2StreamReset:
      return error2.kind === ErrorKind.HTTP2StreamReset;
    case ErrorKind.HTTP2GoAway:
      return error2.kind === ErrorKind.HTTP2GoAway;
    case ErrorKind.HTTP2CompressionError:
      return error2.kind === ErrorKind.HTTP2CompressionError;
    case ErrorKind.UnableToEncode:
      return error2.kind === ErrorKind.UnableToEncode;
    case ErrorKind.Timeout:
      return error2.kind === ErrorKind.Timeout;
    case ErrorKind.AbortedBeforeConnecting:
      return error2.kind === ErrorKind.AbortedBeforeConnecting;
    case ErrorKind.InvalidURL:
      return error2.kind === ErrorKind.InvalidURL;
    case ErrorKind.ERR_TLS_CERT_ALTNAME_INVALID:
      return error2.kind === ErrorKind.ERR_TLS_CERT_ALTNAME_INVALID;
    case ErrorKind.HTTP2Unsupported:
      return error2.kind === ErrorKind.HTTP2Unsupported;
    case ErrorKind.ConnectionClosed:
      return error2.kind === ErrorKind.ConnectionClosed;
    case ErrorKind.DNSResolveFailed:
      return error2.kind === ErrorKind.DNSResolveFailed;
    case ErrorKind.ConnectionRefused:
      return error2.kind === ErrorKind.ConnectionRefused;
    case ErrorKind.TooManyRedirects:
      return error2.kind === ErrorKind.TooManyRedirects;
    case ErrorKind.HTTP3Unsupported:
      return error2.kind === ErrorKind.HTTP3Unsupported;
    case ErrorKind.MalformedHTTPResponse:
      return error2.kind === ErrorKind.MalformedHTTPResponse;
    case ErrorKind.ResponseHeadersTooLarge:
      return error2.kind === ErrorKind.ResponseHeadersTooLarge;
    case ErrorKind.UnrequestedUpgrade:
      return error2.kind === ErrorKind.UnrequestedUpgrade;
    case ErrorKind.UnexpectedData:
      return error2.kind === ErrorKind.UnexpectedData;
    case ErrorKind.InvalidHTTPResponse:
      return error2.kind === ErrorKind.InvalidHTTPResponse;
    case ErrorKind.InvalidContentLength:
      return error2.kind === ErrorKind.InvalidContentLength;
    case ErrorKind.UnsupportedTransferEncoding:
      return error2.kind === ErrorKind.UnsupportedTransferEncoding;
    case ErrorKind.RequestBodyNotReusable:
      return error2.kind === ErrorKind.RequestBodyNotReusable;
    case ErrorKind.RequestBodyLengthMismatch:
      return error2.kind === ErrorKind.RequestBodyLengthMismatch;
    case ErrorKind.UnsupportedRedirectProtocol:
      return error2.kind === ErrorKind.UnsupportedRedirectProtocol;
    case ErrorKind.RedirectURLInvalid:
      return error2.kind === ErrorKind.RedirectURLInvalid;
    case ErrorKind.UnexpectedRedirect:
      return error2.kind === ErrorKind.UnexpectedRedirect;
    case ErrorKind.ShortRead:
      return error2.kind === ErrorKind.ShortRead;
    case ErrorKind.HTTP3HandshakeFailed:
      return error2.kind === ErrorKind.HTTP3HandshakeFailed;
    case ErrorKind.HTTP3ProtocolError:
      return error2.kind === ErrorKind.HTTP3ProtocolError;
    case ErrorKind.HTTP3HeaderEncodingError:
      return error2.kind === ErrorKind.HTTP3HeaderEncodingError;
    case ErrorKind.DNSResolutionFailed:
      return error2.kind === ErrorKind.DNSResolutionFailed;
    case ErrorKind.HTTP3StreamReset:
      return error2.kind === ErrorKind.HTTP3StreamReset;
    case ErrorKind.HTTP3ContentLengthMismatch:
      return error2.kind === ErrorKind.HTTP3ContentLengthMismatch;
    case ErrorKind.FailedToOpenSocket:
      return error2.kind === ErrorKind.FailedToOpenSocket;
    case ErrorKind.InvalidCRL:
      return error2.kind === ErrorKind.InvalidCRL;
    case ErrorKind.UnsupportedProxyProtocol:
      return error2.kind === ErrorKind.UnsupportedProxyProtocol;
    case ErrorKind.UnsupportedProtocol:
      return error2.kind === ErrorKind.UnsupportedProtocol;
    case ErrorKind.ProxyConnectFailed:
      return error2.kind === ErrorKind.ProxyConnectFailed;
    case ErrorKind.TLSHandshakeFailed:
      return error2.kind === ErrorKind.TLSHandshakeFailed;
    case ErrorKind.Cert:
      return error2.kind === ErrorKind.Cert && error.value === error2.value;
    case ErrorKind.Alloc:
      return error2.kind === ErrorKind.Alloc;
    case ErrorKind.Core:
      return error2.kind === ErrorKind.Core && errorEqualsError(error.value, error2.value);
    case ErrorKind.Sys:
      return error2.kind === ErrorKind.Sys && error.value === error2.value;
    case ErrorKind.Zlib:
      return error2.kind === ErrorKind.Zlib;
    case ErrorKind.Brotli:
      return error2.kind === ErrorKind.Brotli && error.value === error2.value;
    case ErrorKind.Zstd:
      return error2.kind === ErrorKind.Zstd && error.value === error2.value;
  }
}

export const enum ErrorKind {
  CompressionFailed,
  Aborted,
  WriteFailed,
  HTTP2RefusedStream,
  HTTP2ContentLengthMismatch,
  HTTP2FrameSizeError,
  HTTP2ProtocolError,
  HTTP2FlowControlError,
  HTTP2EnhanceYourCalm,
  HTTP2HeaderListTooLarge,
  HTTP2StreamReset,
  HTTP2GoAway,
  HTTP2CompressionError,
  UnableToEncode,
  Timeout,
  AbortedBeforeConnecting,
  InvalidURL,
  ERR_TLS_CERT_ALTNAME_INVALID,
  HTTP2Unsupported,
  ConnectionClosed,
  DNSResolveFailed,
  ConnectionRefused,
  TooManyRedirects,
  HTTP3Unsupported,
  MalformedHTTPResponse,
  ResponseHeadersTooLarge,
  UnrequestedUpgrade,
  UnexpectedData,
  InvalidHTTPResponse,
  InvalidContentLength,
  UnsupportedTransferEncoding,
  RequestBodyNotReusable,
  RequestBodyLengthMismatch,
  UnsupportedRedirectProtocol,
  RedirectURLInvalid,
  UnexpectedRedirect,
  ShortRead,
  HTTP3HandshakeFailed,
  HTTP3ProtocolError,
  HTTP3HeaderEncodingError,
  DNSResolutionFailed,
  HTTP3StreamReset,
  HTTP3ContentLengthMismatch,
  FailedToOpenSocket,
  InvalidCRL,
  UnsupportedProxyProtocol,
  UnsupportedProtocol,
  ProxyConnectFailed,
  TLSHandshakeFailed,
  Cert,
  Alloc,
  Core,
  Sys,
  Zlib,
  Brotli,
  Zstd,
}
export type HttpErrorError =
  | { readonly kind: ErrorKind.CompressionFailed }
  | { readonly kind: ErrorKind.Aborted }
  | { readonly kind: ErrorKind.WriteFailed }
  | { readonly kind: ErrorKind.HTTP2RefusedStream }
  | { readonly kind: ErrorKind.HTTP2ContentLengthMismatch }
  | { readonly kind: ErrorKind.HTTP2FrameSizeError }
  | { readonly kind: ErrorKind.HTTP2ProtocolError }
  | { readonly kind: ErrorKind.HTTP2FlowControlError }
  | { readonly kind: ErrorKind.HTTP2EnhanceYourCalm }
  | { readonly kind: ErrorKind.HTTP2HeaderListTooLarge }
  | { readonly kind: ErrorKind.HTTP2StreamReset }
  | { readonly kind: ErrorKind.HTTP2GoAway }
  | { readonly kind: ErrorKind.HTTP2CompressionError }
  | { readonly kind: ErrorKind.UnableToEncode }
  | { readonly kind: ErrorKind.Timeout }
  | { readonly kind: ErrorKind.AbortedBeforeConnecting }
  | { readonly kind: ErrorKind.InvalidURL }
  | { readonly kind: ErrorKind.ERR_TLS_CERT_ALTNAME_INVALID }
  | { readonly kind: ErrorKind.HTTP2Unsupported }
  | { readonly kind: ErrorKind.ConnectionClosed }
  | { readonly kind: ErrorKind.DNSResolveFailed }
  | { readonly kind: ErrorKind.ConnectionRefused }
  | { readonly kind: ErrorKind.TooManyRedirects }
  | { readonly kind: ErrorKind.HTTP3Unsupported }
  | { readonly kind: ErrorKind.MalformedHTTPResponse }
  | { readonly kind: ErrorKind.ResponseHeadersTooLarge }
  | { readonly kind: ErrorKind.UnrequestedUpgrade }
  | { readonly kind: ErrorKind.UnexpectedData }
  | { readonly kind: ErrorKind.InvalidHTTPResponse }
  | { readonly kind: ErrorKind.InvalidContentLength }
  | { readonly kind: ErrorKind.UnsupportedTransferEncoding }
  | { readonly kind: ErrorKind.RequestBodyNotReusable }
  | { readonly kind: ErrorKind.RequestBodyLengthMismatch }
  | { readonly kind: ErrorKind.UnsupportedRedirectProtocol }
  | { readonly kind: ErrorKind.RedirectURLInvalid }
  | { readonly kind: ErrorKind.UnexpectedRedirect }
  | { readonly kind: ErrorKind.ShortRead }
  | { readonly kind: ErrorKind.HTTP3HandshakeFailed }
  | { readonly kind: ErrorKind.HTTP3ProtocolError }
  | { readonly kind: ErrorKind.HTTP3HeaderEncodingError }
  | { readonly kind: ErrorKind.DNSResolutionFailed }
  | { readonly kind: ErrorKind.HTTP3StreamReset }
  | { readonly kind: ErrorKind.HTTP3ContentLengthMismatch }
  | { readonly kind: ErrorKind.FailedToOpenSocket }
  | { readonly kind: ErrorKind.InvalidCRL }
  | { readonly kind: ErrorKind.UnsupportedProxyProtocol }
  | { readonly kind: ErrorKind.UnsupportedProtocol }
  | { readonly kind: ErrorKind.ProxyConnectFailed }
  | { readonly kind: ErrorKind.TLSHandshakeFailed }
  | { readonly kind: ErrorKind.Cert; readonly value: CertError }
  | { readonly kind: ErrorKind.Alloc }
  | { readonly kind: ErrorKind.Core; readonly value: CoreError }
  | { readonly kind: ErrorKind.Sys; readonly value: SystemErrno }
  | { readonly kind: ErrorKind.Zlib }
  | { readonly kind: ErrorKind.Brotli; readonly value: BrotliErrorError }
  | { readonly kind: ErrorKind.Zstd; readonly value: ZstdError };

function FromFrom(certError: CertError): string {
  switch (certError) {
    case CertError.OK:
      return "OK";
    case CertError.UNABLE_TO_GET_ISSUER_CERT:
      return "UNABLE_TO_GET_ISSUER_CERT";
    case CertError.UNABLE_TO_GET_CRL:
      return "UNABLE_TO_GET_CRL";
    case CertError.UNABLE_TO_DECRYPT_CERT_SIGNATURE:
      return "UNABLE_TO_DECRYPT_CERT_SIGNATURE";
    case CertError.UNABLE_TO_DECRYPT_CRL_SIGNATURE:
      return "UNABLE_TO_DECRYPT_CRL_SIGNATURE";
    case CertError.UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY:
      return "UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY";
    case CertError.CERT_SIGNATURE_FAILURE:
      return "CERT_SIGNATURE_FAILURE";
    case CertError.CRL_SIGNATURE_FAILURE:
      return "CRL_SIGNATURE_FAILURE";
    case CertError.CERT_NOT_YET_VALID:
      return "CERT_NOT_YET_VALID";
    case CertError.CERT_HAS_EXPIRED:
      return "CERT_HAS_EXPIRED";
    case CertError.CRL_NOT_YET_VALID:
      return "CRL_NOT_YET_VALID";
    case CertError.CRL_HAS_EXPIRED:
      return "CRL_HAS_EXPIRED";
    case CertError.ERROR_IN_CERT_NOT_BEFORE_FIELD:
      return "ERROR_IN_CERT_NOT_BEFORE_FIELD";
    case CertError.ERROR_IN_CERT_NOT_AFTER_FIELD:
      return "ERROR_IN_CERT_NOT_AFTER_FIELD";
    case CertError.ERROR_IN_CRL_LAST_UPDATE_FIELD:
      return "ERROR_IN_CRL_LAST_UPDATE_FIELD";
    case CertError.ERROR_IN_CRL_NEXT_UPDATE_FIELD:
      return "ERROR_IN_CRL_NEXT_UPDATE_FIELD";
    case CertError.OUT_OF_MEM:
      return "OUT_OF_MEM";
    case CertError.DEPTH_ZERO_SELF_SIGNED_CERT:
      return "DEPTH_ZERO_SELF_SIGNED_CERT";
    case CertError.SELF_SIGNED_CERT_IN_CHAIN:
      return "SELF_SIGNED_CERT_IN_CHAIN";
    case CertError.UNABLE_TO_GET_ISSUER_CERT_LOCALLY:
      return "UNABLE_TO_GET_ISSUER_CERT_LOCALLY";
    case CertError.UNABLE_TO_VERIFY_LEAF_SIGNATURE:
      return "UNABLE_TO_VERIFY_LEAF_SIGNATURE";
    case CertError.CERT_CHAIN_TOO_LONG:
      return "CERT_CHAIN_TOO_LONG";
    case CertError.CERT_REVOKED:
      return "CERT_REVOKED";
    case CertError.INVALID_CA:
      return "INVALID_CA";
    case CertError.PATH_LENGTH_EXCEEDED:
      return "PATH_LENGTH_EXCEEDED";
    case CertError.INVALID_PURPOSE:
      return "INVALID_PURPOSE";
    case CertError.CERT_UNTRUSTED:
      return "CERT_UNTRUSTED";
    case CertError.CERT_REJECTED:
      return "CERT_REJECTED";
    case CertError.SUBJECT_ISSUER_MISMATCH:
      return "SUBJECT_ISSUER_MISMATCH";
    case CertError.AKID_SKID_MISMATCH:
      return "AKID_SKID_MISMATCH";
    case CertError.AKID_ISSUER_SERIAL_MISMATCH:
      return "AKID_ISSUER_SERIAL_MISMATCH";
    case CertError.KEYUSAGE_NO_CERTSIGN:
      return "KEYUSAGE_NO_CERTSIGN";
    case CertError.UNABLE_TO_GET_CRL_ISSUER:
      return "UNABLE_TO_GET_CRL_ISSUER";
    case CertError.UNHANDLED_CRITICAL_EXTENSION:
      return "UNHANDLED_CRITICAL_EXTENSION";
    case CertError.KEYUSAGE_NO_CRL_SIGN:
      return "KEYUSAGE_NO_CRL_SIGN";
    case CertError.UNHANDLED_CRITICAL_CRL_EXTENSION:
      return "UNHANDLED_CRITICAL_CRL_EXTENSION";
    case CertError.INVALID_NON_CA:
      return "INVALID_NON_CA";
    case CertError.PROXY_PATH_LENGTH_EXCEEDED:
      return "PROXY_PATH_LENGTH_EXCEEDED";
    case CertError.KEYUSAGE_NO_DIGITAL_SIGNATURE:
      return "KEYUSAGE_NO_DIGITAL_SIGNATURE";
    case CertError.PROXY_CERTIFICATES_NOT_ALLOWED:
      return "PROXY_CERTIFICATES_NOT_ALLOWED";
    case CertError.INVALID_EXTENSION:
      return "INVALID_EXTENSION";
    case CertError.INVALID_POLICY_EXTENSION:
      return "INVALID_POLICY_EXTENSION";
    case CertError.NO_EXPLICIT_POLICY:
      return "NO_EXPLICIT_POLICY";
    case CertError.DIFFERENT_CRL_SCOPE:
      return "DIFFERENT_CRL_SCOPE";
    case CertError.UNSUPPORTED_EXTENSION_FEATURE:
      return "UNSUPPORTED_EXTENSION_FEATURE";
    case CertError.UNNESTED_RESOURCE:
      return "UNNESTED_RESOURCE";
    case CertError.PERMITTED_VIOLATION:
      return "PERMITTED_VIOLATION";
    case CertError.EXCLUDED_VIOLATION:
      return "EXCLUDED_VIOLATION";
    case CertError.SUBTREE_MINMAX:
      return "SUBTREE_MINMAX";
    case CertError.APPLICATION_VERIFICATION:
      return "APPLICATION_VERIFICATION";
    case CertError.UNSUPPORTED_CONSTRAINT_TYPE:
      return "UNSUPPORTED_CONSTRAINT_TYPE";
    case CertError.UNSUPPORTED_CONSTRAINT_SYNTAX:
      return "UNSUPPORTED_CONSTRAINT_SYNTAX";
    case CertError.UNSUPPORTED_NAME_SYNTAX:
      return "UNSUPPORTED_NAME_SYNTAX";
    case CertError.CRL_PATH_VALIDATION_ERROR:
      return "CRL_PATH_VALIDATION_ERROR";
    case CertError.SUITE_B_INVALID_VERSION:
      return "SUITE_B_INVALID_VERSION";
    case CertError.SUITE_B_INVALID_ALGORITHM:
      return "SUITE_B_INVALID_ALGORITHM";
    case CertError.SUITE_B_INVALID_CURVE:
      return "SUITE_B_INVALID_CURVE";
    case CertError.SUITE_B_INVALID_SIGNATURE_ALGORITHM:
      return "SUITE_B_INVALID_SIGNATURE_ALGORITHM";
    case CertError.SUITE_B_LOS_NOT_ALLOWED:
      return "SUITE_B_LOS_NOT_ALLOWED";
    case CertError.SUITE_B_CANNOT_SIGN_P_384_WITH_P_256:
      return "SUITE_B_CANNOT_SIGN_P_384_WITH_P_256";
    case CertError.EMAIL_MISMATCH:
      return "EMAIL_MISMATCH";
    case CertError.IP_ADDRESS_MISMATCH:
      return "IP_ADDRESS_MISMATCH";
    case CertError.INVALID_CALL:
      return "INVALID_CALL";
    case CertError.STORE_LOOKUP:
      return "STORE_LOOKUP";
    case CertError.NAME_CONSTRAINTS_WITHOUT_SANS:
      return "NAME_CONSTRAINTS_WITHOUT_SANS";
    default:
      return "UNKNOWN_CERTIFICATE_VERIFICATION_ERROR";
  }
}

export const enum CertError {
  OK,
  UNABLE_TO_GET_ISSUER_CERT,
  UNABLE_TO_GET_CRL,
  UNABLE_TO_DECRYPT_CERT_SIGNATURE,
  UNABLE_TO_DECRYPT_CRL_SIGNATURE,
  UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY,
  CERT_SIGNATURE_FAILURE,
  CRL_SIGNATURE_FAILURE,
  CERT_NOT_YET_VALID,
  CERT_HAS_EXPIRED,
  CRL_NOT_YET_VALID,
  CRL_HAS_EXPIRED,
  ERROR_IN_CERT_NOT_BEFORE_FIELD,
  ERROR_IN_CERT_NOT_AFTER_FIELD,
  ERROR_IN_CRL_LAST_UPDATE_FIELD,
  ERROR_IN_CRL_NEXT_UPDATE_FIELD,
  OUT_OF_MEM,
  DEPTH_ZERO_SELF_SIGNED_CERT,
  SELF_SIGNED_CERT_IN_CHAIN,
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY,
  UNABLE_TO_VERIFY_LEAF_SIGNATURE,
  CERT_CHAIN_TOO_LONG,
  CERT_REVOKED,
  INVALID_CA,
  PATH_LENGTH_EXCEEDED,
  INVALID_PURPOSE,
  CERT_UNTRUSTED,
  CERT_REJECTED,
  SUBJECT_ISSUER_MISMATCH,
  AKID_SKID_MISMATCH,
  AKID_ISSUER_SERIAL_MISMATCH,
  KEYUSAGE_NO_CERTSIGN,
  UNABLE_TO_GET_CRL_ISSUER,
  UNHANDLED_CRITICAL_EXTENSION,
  KEYUSAGE_NO_CRL_SIGN,
  UNHANDLED_CRITICAL_CRL_EXTENSION,
  INVALID_NON_CA,
  PROXY_PATH_LENGTH_EXCEEDED,
  KEYUSAGE_NO_DIGITAL_SIGNATURE,
  PROXY_CERTIFICATES_NOT_ALLOWED,
  INVALID_EXTENSION,
  INVALID_POLICY_EXTENSION,
  NO_EXPLICIT_POLICY,
  DIFFERENT_CRL_SCOPE,
  UNSUPPORTED_EXTENSION_FEATURE,
  UNNESTED_RESOURCE,
  PERMITTED_VIOLATION,
  EXCLUDED_VIOLATION,
  SUBTREE_MINMAX,
  APPLICATION_VERIFICATION,
  UNSUPPORTED_CONSTRAINT_TYPE,
  UNSUPPORTED_CONSTRAINT_SYNTAX,
  UNSUPPORTED_NAME_SYNTAX,
  CRL_PATH_VALIDATION_ERROR,
  SUITE_B_INVALID_VERSION,
  SUITE_B_INVALID_ALGORITHM,
  SUITE_B_INVALID_CURVE,
  SUITE_B_INVALID_SIGNATURE_ALGORITHM,
  SUITE_B_LOS_NOT_ALLOWED,
  SUITE_B_CANNOT_SIGN_P_384_WITH_P_256,
  EMAIL_MISMATCH,
  IP_ADDRESS_MISMATCH,
  INVALID_CALL,
  STORE_LOOKUP,
  NAME_CONSTRAINTS_WITHOUT_SANS,
  UNKNOWN_CERTIFICATE_VERIFICATION_ERROR,
}

export function errorName(self: HttpErrorError): string {
  switch (self.kind) {
    case ErrorKind.CompressionFailed:
      return "CompressionFailed";
    case ErrorKind.Aborted:
      return "Aborted";
    case ErrorKind.WriteFailed:
      return "WriteFailed";
    case ErrorKind.HTTP2RefusedStream:
      return "HTTP2RefusedStream";
    case ErrorKind.HTTP2ContentLengthMismatch:
      return "HTTP2ContentLengthMismatch";
    case ErrorKind.HTTP2FrameSizeError:
      return "HTTP2FrameSizeError";
    case ErrorKind.HTTP2ProtocolError:
      return "HTTP2ProtocolError";
    case ErrorKind.HTTP2FlowControlError:
      return "HTTP2FlowControlError";
    case ErrorKind.HTTP2EnhanceYourCalm:
      return "HTTP2EnhanceYourCalm";
    case ErrorKind.HTTP2HeaderListTooLarge:
      return "HTTP2HeaderListTooLarge";
    case ErrorKind.HTTP2StreamReset:
      return "HTTP2StreamReset";
    case ErrorKind.HTTP2GoAway:
      return "HTTP2GoAway";
    case ErrorKind.HTTP2CompressionError:
      return "HTTP2CompressionError";
    case ErrorKind.UnableToEncode:
      return "UnableToEncode";
    case ErrorKind.Timeout:
      return "Timeout";
    case ErrorKind.AbortedBeforeConnecting:
      return "AbortedBeforeConnecting";
    case ErrorKind.InvalidURL:
      return "InvalidURL";
    case ErrorKind.ERR_TLS_CERT_ALTNAME_INVALID:
      return "ERR_TLS_CERT_ALTNAME_INVALID";
    case ErrorKind.HTTP2Unsupported:
      return "HTTP2Unsupported";
    case ErrorKind.ConnectionClosed:
      return "ConnectionClosed";
    case ErrorKind.DNSResolveFailed:
      return "DNSResolveFailed";
    case ErrorKind.ConnectionRefused:
      return "ConnectionRefused";
    case ErrorKind.TooManyRedirects:
      return "TooManyRedirects";
    case ErrorKind.HTTP3Unsupported:
      return "HTTP3Unsupported";
    case ErrorKind.MalformedHTTPResponse:
      return "Malformed_HTTP_Response";
    case ErrorKind.ResponseHeadersTooLarge:
      return "ResponseHeadersTooLarge";
    case ErrorKind.UnrequestedUpgrade:
      return "UnrequestedUpgrade";
    case ErrorKind.UnexpectedData:
      return "UnexpectedData";
    case ErrorKind.InvalidHTTPResponse:
      return "InvalidHTTPResponse";
    case ErrorKind.InvalidContentLength:
      return "InvalidContentLength";
    case ErrorKind.UnsupportedTransferEncoding:
      return "UnsupportedTransferEncoding";
    case ErrorKind.RequestBodyNotReusable:
      return "RequestBodyNotReusable";
    case ErrorKind.RequestBodyLengthMismatch:
      return "RequestBodyLengthMismatch";
    case ErrorKind.UnsupportedRedirectProtocol:
      return "UnsupportedRedirectProtocol";
    case ErrorKind.RedirectURLInvalid:
      return "RedirectURLInvalid";
    case ErrorKind.UnexpectedRedirect:
      return "UnexpectedRedirect";
    case ErrorKind.ShortRead:
      return "ShortRead";
    case ErrorKind.HTTP3HandshakeFailed:
      return "HTTP3HandshakeFailed";
    case ErrorKind.HTTP3ProtocolError:
      return "HTTP3ProtocolError";
    case ErrorKind.HTTP3HeaderEncodingError:
      return "HTTP3HeaderEncodingError";
    case ErrorKind.DNSResolutionFailed:
      return "DNSResolutionFailed";
    case ErrorKind.HTTP3StreamReset:
      return "HTTP3StreamReset";
    case ErrorKind.HTTP3ContentLengthMismatch:
      return "HTTP3ContentLengthMismatch";
    case ErrorKind.FailedToOpenSocket:
      return "FailedToOpenSocket";
    case ErrorKind.InvalidCRL:
      return "InvalidCRL";
    case ErrorKind.UnsupportedProxyProtocol:
      return "UnsupportedProxyProtocol";
    case ErrorKind.UnsupportedProtocol:
      return "UnsupportedProtocol";
    case ErrorKind.ProxyConnectFailed:
      return "ProxyConnectFailed";
    case ErrorKind.TLSHandshakeFailed:
      return "TLSHandshakeFailed";
    case ErrorKind.Cert:
      return FromFrom(self.value);
    case ErrorKind.Alloc:
      return "OutOfMemory";
    case ErrorKind.Core:
      return bunCoreErrorErrorName(self.value);
    case ErrorKind.Sys:
      return errnoLinuxErrnoStrFromSystemErrno(self.value);
    case ErrorKind.Zlib:
      return "ZlibError";
    case ErrorKind.Brotli:
      return brotliErrorErrorName(self.value);
    case ErrorKind.Zstd:
      return ZstdFromFrom(self.value);
  }
}

export function errorErrNameName(self: HttpErrorError): Bytes {
  return bytesOf(errorName(self));
}

export function errorFromZlibErrorError(e: ZlibErrorError): HttpErrorError {
  "use inline";
  if (e.kind === ZlibErrorErrorKind.Alloc) return { kind: ErrorKind.Alloc };
  return { kind: ErrorKind.Zlib };
}

export function errorFromBrotliErrorError(e: BrotliErrorError): HttpErrorError {
  "use inline";
  if (e === BrotliErrorError.ShortRead) return { kind: ErrorKind.ShortRead };
  return { kind: ErrorKind.Brotli, value: e };
}

function errorFromZstdError(e: ZstdError): HttpErrorError {
  "use inline";
  if (e === ZstdError.ShortRead) return { kind: ErrorKind.ShortRead };
  return { kind: ErrorKind.Zstd, value: e };
}

export function errorFromHttp1ErrorError(e: Http1ErrorError): HttpErrorError {
  "use inline";
  switch (e) {
    case Http1ErrorError.MalformedHead:
      return { kind: ErrorKind.MalformedHTTPResponse };
    case Http1ErrorError.HeadTooLong:
      return { kind: ErrorKind.ResponseHeadersTooLarge };
    default:
      return { kind: ErrorKind.InvalidHTTPResponse };
  }
}

export class ThrownHttpErrorError {
  constructor(readonly error: HttpErrorError) {}
}

export function viaBrotliError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownBrotliErrorError)) throw e;
    throw new ThrownHttpErrorError(errorFromBrotliErrorError(e.error));
  }
}

export function viaZstdError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownZstdError)) throw e;
    throw new ThrownHttpErrorError(errorFromZstdError(e.error));
  }
}

export function viaZlibError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownZlibErrorError)) throw e;
    throw new ThrownHttpErrorError(errorFromZlibErrorError(e.error));
  }
}
