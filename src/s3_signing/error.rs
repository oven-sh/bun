use crate::Error;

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

// `getJSSignError` / `throwSignError` live as extension-trait methods in the
// `*_jsc` crate (see PORTING.md §Idiom map).

#[cfg_attr(test, derive(Debug, PartialEq))]
pub enum S3Error<'a> {
    Sign(Error),
    Http(bun_http::Error),
    /// Borrowed from the response. `message` is all of its body if that has no `<Message>`.
    Server {
        code: Option<&'a [u8]>,
        message: &'a [u8],
    },
    /// A 404 without an error code.
    NoSuchKey,
    MalformedListing,
    /// `Create` was answered with neither an upload id nor an error code.
    NoUploadId,
    VmShutdown,
    OutOfMemory,
    Aborted,
    StreamFailed,
    WriterCollected,
}

impl<'a> S3Error<'a> {
    pub fn code(&self) -> &'a [u8] {
        match *self {
            Self::Sign(Error::MissingCredentials) => b"ERR_S3_MISSING_CREDENTIALS",
            Self::Sign(Error::InvalidMethod) => b"ERR_S3_INVALID_METHOD",
            Self::Sign(Error::InvalidPath) => b"ERR_S3_INVALID_PATH",
            Self::Sign(Error::InvalidEndpoint | Error::EndpointHasNoHost) => {
                b"ERR_S3_INVALID_ENDPOINT"
            }
            Self::Sign(Error::InvalidSessionToken) => b"ERR_S3_INVALID_SESSION_TOKEN",
            Self::Sign(Error::SignError) => b"ERR_S3_INVALID_SIGNATURE",
            Self::Http(e) => e.name().as_bytes(),
            Self::Server {
                code: Some(code), ..
            } => code,
            Self::NoSuchKey => b"NoSuchKey",
            Self::MalformedListing => b"InvalidResponse",
            Self::VmShutdown => b"ERR_S3_VM_SHUTDOWN",
            Self::OutOfMemory => b"OutOfMemory",
            Self::Aborted => b"AbortError",
            Self::Server { code: None, .. }
            | Self::NoUploadId
            | Self::StreamFailed
            | Self::WriterCollected => b"UnknownError",
        }
    }

    pub fn message(&self) -> &'a [u8] {
        match *self {
            Self::Sign(e) => get_sign_error_message(e).as_bytes(),
            Self::Http(_) | Self::Server { message: [], .. } => b"an unexpected error has occurred",
            Self::Server { message, .. } => message,
            Self::NoSuchKey => b"The specified key does not exist.",
            Self::MalformedListing => b"ListObjectsV2 response is not a well-formed <ListBucketResult> document (if keys can contain control characters, pass encodingType: \"url\")",
            Self::NoUploadId => b"Failed to initiate multipart upload",
            Self::VmShutdown => b"The JavaScript VM that owns this request is shutting down",
            Self::OutOfMemory => b"Out of memory",
            Self::Aborted => b"The operation was aborted",
            Self::StreamFailed => b"ReadableStream ended with an error",
            Self::WriterCollected => b"S3 writer was garbage collected before end() was called",
        }
    }
}
