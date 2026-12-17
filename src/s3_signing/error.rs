use crate::Error;

pub struct ErrorCodeAndMessage {
    pub code: &'static [u8],
    pub message: &'static [u8],
}

pub fn get_sign_error_message(e: Error) -> &'static str {
    match e {
        Error::MissingCredentials => {
            "Missing S3 credentials. 'accessKeyId', 'secretAccessKey', 'bucket', and 'endpoint' are required"
        }
        Error::InvalidMethod => "Method must be GET, PUT, DELETE or HEAD when using s3:// protocol",
        Error::InvalidPath => "Invalid S3 bucket, key combination",
        Error::InvalidEndpoint | Error::EndpointHasNoHost => "Invalid S3 endpoint",
        Error::InvalidSessionToken => "Invalid session token",
        _ => "Failed to retrieve S3 content. Are the credentials correct?",
    }
}

pub fn get_sign_error_code_and_message(e: Error) -> ErrorCodeAndMessage {
    // keep error codes consistent for internal errors
    match e {
        Error::MissingCredentials => ErrorCodeAndMessage {
            code: b"ERR_S3_MISSING_CREDENTIALS",
            message: get_sign_error_message(Error::MissingCredentials).as_bytes(),
        },
        Error::InvalidMethod => ErrorCodeAndMessage {
            code: b"ERR_S3_INVALID_METHOD",
            message: get_sign_error_message(Error::InvalidMethod).as_bytes(),
        },
        Error::InvalidPath => ErrorCodeAndMessage {
            code: b"ERR_S3_INVALID_PATH",
            message: get_sign_error_message(Error::InvalidPath).as_bytes(),
        },
        Error::InvalidEndpoint | Error::EndpointHasNoHost => ErrorCodeAndMessage {
            code: b"ERR_S3_INVALID_ENDPOINT",
            message: get_sign_error_message(Error::InvalidEndpoint).as_bytes(),
        },
        Error::InvalidSessionToken => ErrorCodeAndMessage {
            code: b"ERR_S3_INVALID_SESSION_TOKEN",
            message: get_sign_error_message(Error::InvalidSessionToken).as_bytes(),
        },
        _ => ErrorCodeAndMessage {
            code: b"ERR_S3_INVALID_SIGNATURE",
            message: get_sign_error_message(Error::SignError).as_bytes(),
        },
    }
}

// `getJSSignError` / `throwSignError` live as extension-trait methods in the
// `*_jsc` crate (see PORTING.md §Idiom map).

// `code` / `message` are borrowed slices valid only for the duration of the
// callback invocation (callers parse them out of an XML response body). Field
// ownership is *not* `'static` — modeled with an explicit `<'a>`.
#[cfg_attr(test, derive(Debug, PartialEq))]
pub struct S3Error<'a> {
    pub code: &'a [u8],
    pub message: &'a [u8],
    // `toJS` / `toJSWithAsyncStack` are implemented as extension-trait methods
    // in the `*_jsc` crate.
}
