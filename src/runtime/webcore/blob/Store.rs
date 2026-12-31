//! `Blob.Store` — backing storage variants for `webcore::Blob`.
//!
//! LAYERING: the data types (`Store`/`RefPtr<Store>`/`Data`/`Bytes`/`File`/`S3`)
//! are the **single nominal definitions** in `bun_jsc::webcore_types::store`;
//! this module re-exports them and layers the `bun_runtime`-tier behaviour
//! (S3 I/O, async file ops, structured-clone serialize) via extension traits.

use crate::node::fs as node_fs;
use crate::node::types::PathOrFileDescriptorSerializeTag;
use crate::webcore::jsc::{JSGlobalObject, JSPromise, JSValue, JsResult};
use crate::webcore::node_types::{PathLike, PathOrFileDescriptor};
use crate::webcore::s3::client as s3_client;
use crate::webcore::s3::client::S3ErrorJsc as _;
use crate::webcore::s3::client::{
    S3Credentials, S3CredentialsWithOptions, S3DeleteResult, S3ListObjectsResult,
};
use bun_core::strings;
use bun_http_types::MimeType::MimeType;
use bun_ptr::RefPtr;

// ──────────────────────────────────────────────────────────────────────────
// Re-export the canonical data types from `bun_jsc`.
// ──────────────────────────────────────────────────────────────────────────

pub(crate) use bun_jsc::webcore_types::store::{
    Bytes, Data, DataTag, File, S3, SerializeTag, Store,
};

// ──────────────────────────────────────────────────────────────────────────
// Extension traits — `bun_runtime`-tier behaviour layered on the `bun_jsc`
// data types. Inherent data-only methods (`size`/`shared_view`/
// `init`/…) live on the `bun_jsc` types directly.
// ──────────────────────────────────────────────────────────────────────────

pub(crate) trait StoreExt {
    fn to_any_blob(this: &mut RefPtr<Store>) -> Option<super::Any>;
    fn init_s3(
        pathlike: PathLike<'static>,
        mime_type: Option<MimeType>,
        credentials: S3Credentials,
    ) -> Result<Box<Store>, crate::Error>
    where
        Self: Sized;
    fn init_file(
        pathlike: PathOrFileDescriptor<'static>,
        mime_type: Option<MimeType>,
    ) -> Result<RefPtr<Store>, crate::Error>
    where
        Self: Sized;
}

pub(crate) trait S3Ext {
    fn get_credentials_with_options(
        &self,
        options: Option<JSValue>,
        global_object: &JSGlobalObject,
    ) -> JsResult<S3CredentialsWithOptions>;
    /// `store` is the heap `Store` that owns `self` (`self == &store.data.S3`).
    /// It's an owned ref because reading the options runs user JS, which can detach the store from its Blob.
    fn unlink(
        &self,
        store: RefPtr<Store>,
        cx: &bun_jsc::JsThread<'_>,
        extra_options: Option<JSValue>,
    ) -> JsResult<JSValue>;
    /// See `unlink`.
    fn list_objects(
        &self,
        store: RefPtr<Store>,
        cx: &bun_jsc::JsThread<'_>,
        list_options: JSValue,
        extra_options: Option<JSValue>,
    ) -> JsResult<JSValue>;
}

pub(crate) trait FileExt {
    fn serialize(&self, writer: &mut impl bun_io::Write) -> Result<(), crate::Error>;
    fn unlink(&self, cx: &bun_jsc::JsThread<'_>) -> JsResult<JSValue>;
}

/// Shared mime-sniffing fallback for the `init_*` constructors below: derive a
/// `MimeType` from the path's extension, returning `None` for empty paths or
/// unknown extensions.
#[inline]
fn mime_from_path_ext(sliced: &[u8]) -> Option<MimeType> {
    if sliced.is_empty() {
        return None;
    }
    let ext = strings::trim(bun_paths::extension(sliced), b".");
    bun_http_types::MimeType::by_extension_no_default(ext)
}

impl StoreExt for Store {
    fn to_any_blob(this: &mut RefPtr<Store>) -> Option<super::Any> {
        let Data::Bytes(bytes) = Store::get_mut(this)? else {
            return None;
        };
        Some(super::Any::from_owned_slice(bytes.take_vec()))
    }

    fn init_s3(
        pathlike: PathLike<'static>,
        mime_type: Option<MimeType>,
        credentials: S3Credentials,
    ) -> Result<Box<Store>, crate::Error> {
        // A key is not a file path: the working directory does not apply to it.
        let path = match pathlike {
            PathLike::Joined(path) => PathLike::owned(path.written),
            pathlike => pathlike.thread_isolated_copy(),
        };

        // Compute the extension-derived fallback before moving `path` into the
        // Store so we don't need to clone the owned PathLike.
        let mime_type = mime_type.or_else(|| mime_from_path_ext(path.slice()));

        Ok(Box::new(Store::new(
            Data::S3(S3::init(path, mime_type, credentials)),
            bun_http_types::MimeType::NONE,
        )))
    }

    fn init_file(
        pathlike: PathOrFileDescriptor<'static>,
        mime_type: Option<MimeType>,
    ) -> Result<RefPtr<Store>, crate::Error> {
        // Compute the extension-derived fallback before moving `pathlike` into
        // the Store so we don't need to clone the owned PathOrFileDescriptor.
        let mime_type = mime_type.or_else(|| match &pathlike {
            PathOrFileDescriptor::Path(path) => mime_from_path_ext(path.slice()),
            PathOrFileDescriptor::Fd(_) => None,
        });

        Ok(RefPtr::new(Store::new(
            Data::File(File::init(pathlike, mime_type)),
            bun_http_types::MimeType::NONE,
        )))
    }
}

impl FileExt for File {
    fn serialize(&self, writer: &mut impl bun_io::Write) -> Result<(), crate::Error> {
        match &self.pathlike {
            PathOrFileDescriptor::Fd(fd) => {
                writer.write_int_le::<u8>(PathOrFileDescriptorSerializeTag::Fd as u8)?;
                writer.write_all(&fd.0.to_ne_bytes())?;
            }
            PathOrFileDescriptor::Path(path) => {
                writer.write_int_le::<u8>(PathOrFileDescriptorSerializeTag::Path as u8)?;
                writer.write_int_le::<u32>(path.slice().len() as u32)?;
                writer.write_all(path.slice())?;
            }
        }
        Ok(())
    }

    fn unlink(&self, cx: &bun_jsc::JsThread<'_>) -> JsResult<JSValue> {
        match &self.pathlike {
            PathOrFileDescriptor::Path(path_like) => Ok(node_fs::async_::Unlink::schedule(
                cx,
                node_fs::args::Unlink::owned(path_like.slice().to_vec()),
                cx.vm(),
                None,
            )),
            PathOrFileDescriptor::Fd(_) => Ok(JSPromise::resolved_promise_value(
                cx.global(),
                // `JSGlobalObject::create_invalid_args` lives in the still-gated
                // `JSGlobalObject.rs`; `ERR_INVALID_ARG_TYPE` (lib.rs) is the
                // same `ErrorCode::INVALID_ARG_TYPE.fmt(...)` body.
                cx.global().ERR_INVALID_ARG_TYPE(format_args!(
                    "Is not possible to unlink a file descriptor"
                )),
            )),
        }
    }
}

impl S3Ext for S3 {
    fn get_credentials_with_options(
        &self,
        options: Option<JSValue>,
        global_object: &JSGlobalObject,
    ) -> JsResult<S3CredentialsWithOptions> {
        // The associated fn (surfaced via `S3CredentialsExt` in `webcore/S3Client.rs`)
        // takes `&S3Credentials` instead of by-value because `S3Credentials` carries a
        // private intrusive ref-count and cannot be struct-copied; the impl deep-copies
        // internally.
        use crate::webcore::s3_client::S3CredentialsExt as _;
        S3Credentials::get_credentials_with_options(
            self.get_credentials(),
            self.options,
            options,
            self.acl,
            self.storage_class,
            self.request_payer,
            global_object,
        )
    }

    fn unlink(
        &self,
        store: RefPtr<Store>,
        cx: &bun_jsc::JsThread<'_>,
        extra_options: Option<JSValue>,
    ) -> JsResult<JSValue> {
        let promise = bun_jsc::JSPromiseStrong::init(cx.global());
        let value = promise.value();
        let aws_options = self.get_credentials_with_options(extra_options, cx.global())?;
        // `defer aws_options.deinit()` → Drop handles it.

        s3_client::delete(
            &aws_options.credentials,
            cx.context(),
            self.path(),
            Box::new(move |result| {
                let promise = promise.get();
                let global = promise.global();
                match result {
                    S3DeleteResult::Success => promise.resolve(global, JSValue::TRUE),
                    S3DeleteResult::NotFound(err) | S3DeleteResult::Failure(err) => {
                        let err = err.to_js_with_async_stack(global, store.get_path(), promise);
                        promise.reject(global, err)
                    }
                }
            }),
            aws_options.request_payer,
        )?;

        Ok(value)
    }

    fn list_objects(
        &self,
        store: RefPtr<Store>,
        cx: &bun_jsc::JsThread<'_>,
        list_options: JSValue,
        extra_options: Option<JSValue>,
    ) -> JsResult<JSValue> {
        if !list_options.is_empty_or_undefined_or_null() && !list_options.is_object() {
            return Err(cx.global().throw_invalid_arguments(format_args!(
                "S3Client.list() expects an options object as its first argument"
            )));
        }

        // (`list_objects` puts its request on the HTTP thread itself: asked here, before there is
        // a completion to release, as `execute_simple_s3_request` asks for the others.)
        if crate::webcore::s3::simple_request::nothing_new_leaves(cx.context()) {
            return Ok(bun_jsc::JSPromise::create(cx.global()).to_js());
        }
        let promise = bun_jsc::JSPromiseStrong::init(cx.global());
        let value = promise.value();
        let aws_options = self.get_credentials_with_options(extra_options, cx.global())?;
        // `defer aws_options.deinit()` → Drop handles it.

        let options = s3_client::get_list_objects_options_from_js(cx.global(), list_options)?;

        s3_client::list_objects(
            &aws_options.credentials,
            cx.context(),
            &options,
            Box::new(move |result| {
                let promise = promise.get();
                let global = promise.global();
                match result {
                    S3ListObjectsResult::Success(list_result) => {
                        promise.settle(global, list_result.to_js(global))
                    }
                    S3ListObjectsResult::NotFound(err) | S3ListObjectsResult::Failure(err) => {
                        let err = err.to_js_with_async_stack(global, store.get_path(), promise);
                        promise.reject(global, err)
                    }
                }
            }),
        )?;

        Ok(value)
    }
}
