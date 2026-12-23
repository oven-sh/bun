//! JSC bridges for S3 signing errors. The pure error-code/message tables
//! stay in `s3_signing/`; the `*JSGlobalObject`-taking variants live here.

use std::borrow::Cow;

use bstr::BStr;
use bun_core::{String as BunString, StringView};
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{ErrorCode, JSGlobalObject, JSPromise, JSValue, JsError};
use bun_s3_signing::Error as SignError;
use bun_s3_signing::error::{self as s3_error, get_sign_error_message};

pub(crate) use s3_error::S3Error;

/// [`S3Error::message`], but for an endpoint without a host it shows the environment variable.
pub(crate) fn message_for_script<'a>(err: &S3Error<'a>) -> Cow<'a, [u8]> {
    if let S3Error::Sign(SignError::EndpointHasNoHost) = err
        && let Some(endpoint) = VirtualMachine::get().env_loader().s3_endpoint_error()
    {
        return endpoint.to_string().into_bytes().into();
    }
    err.message().into()
}

pub(crate) fn get_js_sign_error(err: SignError, global_this: &JSGlobalObject) -> JSValue {
    match err {
        SignError::MissingCredentials => global_this
            .err(
                ErrorCode::S3_MISSING_CREDENTIALS,
                format_args!("{}", get_sign_error_message(SignError::MissingCredentials)),
            )
            .to_js(),
        SignError::InvalidMethod => global_this
            .err(
                ErrorCode::S3_INVALID_METHOD,
                format_args!("{}", get_sign_error_message(SignError::InvalidMethod)),
            )
            .to_js(),
        SignError::InvalidPath => global_this
            .err(
                ErrorCode::S3_INVALID_PATH,
                format_args!("{}", get_sign_error_message(SignError::InvalidPath)),
            )
            .to_js(),
        SignError::InvalidEndpoint | SignError::EndpointHasNoHost => global_this
            .err(
                ErrorCode::S3_INVALID_ENDPOINT,
                format_args!("{}", BStr::new(&message_for_script(&S3Error::Sign(err)))),
            )
            .to_js(),
        SignError::InvalidSessionToken => global_this
            .err(
                ErrorCode::S3_INVALID_SESSION_TOKEN,
                format_args!("{}", get_sign_error_message(SignError::InvalidSessionToken)),
            )
            .to_js(),
        _ => global_this
            .err(
                ErrorCode::S3_INVALID_SIGNATURE,
                format_args!("{}", get_sign_error_message(SignError::SignError)),
            )
            .to_js(),
    }
}

pub(crate) fn throw_sign_error(err: SignError, global_this: &JSGlobalObject) -> JsError {
    match err {
        SignError::MissingCredentials => global_this
            .err(
                ErrorCode::S3_MISSING_CREDENTIALS,
                format_args!("{}", get_sign_error_message(SignError::MissingCredentials)),
            )
            .throw(),
        SignError::InvalidMethod => global_this
            .err(
                ErrorCode::S3_INVALID_METHOD,
                format_args!("{}", get_sign_error_message(SignError::InvalidMethod)),
            )
            .throw(),
        SignError::InvalidPath => global_this
            .err(
                ErrorCode::S3_INVALID_PATH,
                format_args!("{}", get_sign_error_message(SignError::InvalidPath)),
            )
            .throw(),
        SignError::InvalidEndpoint | SignError::EndpointHasNoHost => global_this
            .err(
                ErrorCode::S3_INVALID_ENDPOINT,
                format_args!("{}", BStr::new(&message_for_script(&S3Error::Sign(err)))),
            )
            .throw(),
        SignError::InvalidSessionToken => global_this
            .err(
                ErrorCode::S3_INVALID_SESSION_TOKEN,
                format_args!("{}", get_sign_error_message(SignError::InvalidSessionToken)),
            )
            .throw(),
        _ => global_this
            .err(
                ErrorCode::S3_INVALID_SIGNATURE,
                format_args!("{}", get_sign_error_message(SignError::SignError)),
            )
            .throw(),
    }
}

#[repr(C)]
#[cfg_attr(mordant, allow(stringly_error))] // The properties of the error that JavaScript sees.
struct JSS3Error<'a> {
    code: BunString,
    message: BunString,
    path: StringView<'a>,
}

impl<'a> JSS3Error<'a> {
    fn init(err: &S3Error, path: Option<&'a [u8]>) -> Self {
        Self {
            // lets make sure we can reuse code and message and keep it service independent
            code: BunString::create_atom_if_possible(err.code()),
            message: BunString::create_atom_if_possible(&message_for_script(err)),
            path: path.map_or(StringView::EMPTY, StringView::from_bytes),
        }
    }

    fn to_error_instance(self, global: &JSGlobalObject) -> JSValue {
        S3Error__toErrorInstance(&self, global)
    }
}

// C++ side defines `SYSV_ABI JSC::EncodedJSValue` (S3Error.cpp).
bun_jsc::jsc_abi_extern! {
    // C++ copies the three `BunString` fields out and does not write through
    // `this`, so `&JSS3Error` (readonly) is sound.
    safe fn S3Error__toErrorInstance(this: &JSS3Error<'_>, global: &JSGlobalObject) -> JSValue;
}

pub(crate) fn s3_error_to_js(
    err: &S3Error,
    global_object: &JSGlobalObject,
    path: Option<&[u8]>,
) -> JSValue {
    let value = JSS3Error::init(err, path).to_error_instance(global_object);
    debug_assert!(!global_object.has_exception());
    value
}

/// Like `to_js` but populates the error's stack trace with async frames from
/// the given promise's await chain. Use when rejecting from an HTTP
/// callback at the top of the event loop.
pub(crate) fn s3_error_to_js_with_async_stack(
    err: &S3Error,
    global_object: &JSGlobalObject,
    path: Option<&[u8]>,
    promise: &JSPromise,
) -> JSValue {
    let value = s3_error_to_js(err, global_object, path);
    value.attach_async_stack_from_promise(global_object, promise);
    value
}

/// Method-syntax extension over [`S3Error`] so call sites in `S3File` /
/// `blob::Store` can use the spelling `err.to_js_with_async_stack(…)`.
/// Forwards to the free fn above; returns `JsResult` because the consuming
/// `JSPromiseStrong::reject` takes `JsResult<JSValue>`.
pub(crate) trait S3ErrorJsc {
    fn to_js_with_async_stack(
        &self,
        global_object: &JSGlobalObject,
        path: Option<&[u8]>,
        promise: &JSPromise,
    ) -> bun_jsc::JsResult<JSValue>;
}
impl S3ErrorJsc for S3Error<'_> {
    #[inline]
    fn to_js_with_async_stack(
        &self,
        global_object: &JSGlobalObject,
        path: Option<&[u8]>,
        promise: &JSPromise,
    ) -> bun_jsc::JsResult<JSValue> {
        Ok(s3_error_to_js_with_async_stack(
            self,
            global_object,
            path,
            promise,
        ))
    }
}
