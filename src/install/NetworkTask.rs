use core::mem::ManuallyDrop;

use crate::bun_fs::{FileSystem, FilenameStore};
use crate::tarball_stream;
use bun_collections::HashMap;
use bun_core::UnwrapOrOom as _;
use bun_core::fmt::{quote, redacted_npm_url};
use bun_core::{self, MutableString, strings};
use bun_http::{
    self as http, AsyncHTTP, HTTPClientResult, HTTPVerboseLevel, HeaderBuilder,
    async_http::Options as AsyncHTTPOptions,
};
use bun_install_types::resolver_hooks::Requirement;
use bun_ptr::{Unique, UniqueMut};
use bun_url::{ParsedURL, PercentEncoding, URL};
use std::borrow::Cow;
use std::io::Write as _;

use crate::extract_tarball;
use crate::npm::{self as npm, ManifestFormat, PackageManifest};
use crate::package_manager::INBOX;
use crate::{ExtractTarball, PackageManager, TarballStream, Task};

struct FilenameStoreAppender<'a>(&'a FilenameStore);
impl strings::Appender for FilenameStoreAppender<'_> {
    fn append(&mut self, s: &[u8]) -> Result<&'static [u8], bun_alloc::AllocError> {
        self.0.append(s)
    }
}

/// `bytes`, copied into the global filename store unless they fit inline.
pub(crate) fn stored_string(bytes: &[u8]) -> strings::StringOrTinyString {
    strings::StringOrTinyString::init_append_if_needed(
        bytes,
        &mut FilenameStoreAppender(FileSystem::get().filename_store()),
    )
    .unwrap_or_oom()
}

pub struct NetworkTask {
    /// `None` while the HTTP thread has it.
    pub(crate) http: Option<Box<AsyncHTTP<'static>>>,
    pub(crate) response: HTTPClientResult<'static>,
    pub(crate) task_id: crate::package_manager_task::Id,
    pub(crate) retried: u16,
    pub(crate) response_buffer: MutableString,
    pub(crate) callback: Callback,
    pub(crate) next: bun_threading::Link<NetworkTask>,

    pub(crate) streaming: Streaming,
}

/// Whether a worker extracts the tarball while the HTTP thread receives it.
pub(crate) enum Streaming {
    Off,
    /// Created on the main thread with the extract `Task`, whose pool is not thread-safe.
    Ready(Box<TarballStream>),
    /// `Producer::close` moves this task into the stream with the last chunk.
    Committed(tarball_stream::Producer),
    /// The connection failed mid-body. The extract `Task` waits for the next attempt.
    Failed(Unique<Task>),
}

bun_core::intrusive_field!(NetworkTask, next: bun_threading::Link<Self>);

// SAFETY: a stream's hasher and decoder have no thread affinity. `Producer` accesses `incoming` under its lock, and
// `drain_task` only after setting `draining`.
unsafe impl Send for NetworkTask {}

/// What the response is for. A git clone or checkout is never a network task.
pub enum Callback {
    PackageManifest {
        loaded_manifest: Option<PackageManifest>,
        name: strings::StringOrTinyString,
        format: ManifestFormat,
        registry: npm::registry::ManifestCacheKey,
    },
    Extract(ExtractTarball),
    LocalTarball,
}

#[derive(Default, Clone, Copy)]
pub struct DedupeMapEntry {
    pub(crate) requirement: Requirement,
    /// Set once the download/extract for this task id has terminally failed so a
    /// later `enqueue_download` can observe the failure instead of
    /// re-scheduling the entire network task (and its retry cycle) a second time.
    pub(crate) failed: bool,
    pub(crate) manifest: ManifestOrigin,
    /// The event loop iteration in which a runtime lookup of this manifest found nothing, or in
    /// which the task failed.
    pub(crate) missed_in: Option<u64>,
    /// `Registry::manifest_expiry` of a 404: a runtime lookup does not ask again before.
    pub(crate) missing_until: u32,
}

/// Where a manifest came from. If a cached copy doesn't have a version, the version may have been
/// published since.
#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub enum ManifestOrigin {
    /// The disk cache, also after a 304.
    #[default]
    Cache,
    /// `refetch_stale_manifest` asked for it again without conditional headers.
    Refetching,
    /// The registry sent the document in this run, so a version that it doesn't have doesn't exist.
    Registry,
}
/// `Id` is already a wyhash output, so identity hashing
/// (hash = value bits) avoids re-hashing.
impl bun_collections::IdentityHash for crate::package_manager_task::Id {
    #[inline]
    fn identity_hash(self) -> u64 {
        self.get()
    }
}

// `bun_collections::HashMap` uses the same 80% max load factor for all maps.
pub(crate) type DedupeMap = HashMap<
    crate::package_manager_task::Id,
    DedupeMapEntry,
    bun_collections::IdentityContext<crate::package_manager_task::Id>,
>;

impl http::RequestOwner for NetworkTask {
    /// Only called for a tarball request with response streaming enabled.
    fn on_progress(mut self: UniqueMut<'_, Self>, mut result: HTTPClientResult<'_>) {
        let this = &mut *self;
        this.store_streamed_metadata(&mut result);
        let chunk = result.body_bytes();
        if chunk.is_empty() {
            return;
        }
        this.streaming = match core::mem::replace(&mut this.streaming, Streaming::Off) {
            Streaming::Committed(producer) => {
                producer.push(chunk);
                Streaming::Committed(producer)
            }
            Streaming::Ready(stream) if stream.should_stream(&result) => {
                Streaming::Committed(stream.commit(chunk))
            }
            // The retry and error-reporting code in `run_tasks` reads `response_buffer`.
            other => {
                this.response_buffer.list.extend_from_slice(chunk);
                other
            }
        };
    }

    fn on_finish(
        mut self: Unique<Self>,
        request: http::FinishedRequest,
        mut result: HTTPClientResult<'_>,
    ) {
        self.http = Some(request);
        self.store_streamed_metadata(&mut result);
        match core::mem::replace(&mut self.streaming, Streaming::Off) {
            Streaming::Committed(producer) => {
                let err = result.fail.map(crate::Error::from);
                return producer.close(result.body_bytes(), err, self);
            }
            // Not streamed: fall through to the buffered path.
            other => self.streaming = other,
        }

        // Stash this callback's body bytes into our own accumulation buffer
        // before `without_borrowed_body` drops `result.body`. Covers the
        // non-streaming manifest path and the tarball fall-through above.
        if result.metadata.is_some() {
            // First callback of a fresh attempt on the non-streaming path —
            // clear stale bytes from a prior retry. The streaming fall-through
            // already `.take()`d metadata and reset above, so this is a no-op
            // there and accumulated chunks are preserved.
            self.response_buffer.reset();
        }
        result.body_into(&mut self.response_buffer.list);

        // The final `result` lacks the metadata of an earlier streaming callback.
        if result.metadata.is_none() {
            result.metadata = self.response.metadata.take();
        }
        self.response = result.without_borrowed_body();
        INBOX.network_tasks.push(self);
        INBOX.wake();
    }
}

impl NetworkTask {
    /// `metadata` is only populated on the first callback that carries response headers.
    fn store_streamed_metadata(&mut self, result: &mut HTTPClientResult<'_>) {
        if let Streaming::Ready(stream) = &mut self.streaming
            && let Some(m) = result.metadata.take()
        {
            stream.status_code = m.status_code();
            if let http::BodySize::ContentLength(len) = result.body_size {
                stream.content_length = Some(len);
            }
            // New attempt's headers arrived — drop any bytes buffered from a prior failed attempt.
            self.response.metadata = Some(m);
            self.response_buffer.reset();
        }
    }
}

#[derive(Clone, Copy)]
pub enum Authorization {
    NoAuthorization,
    AllowAuthorization,
}

// We must use a less restrictive Accept header value
// https://github.com/oven-sh/bun/issues/341
// https://www.jfrog.com/jira/browse/RTFACT-18398
const ACCEPT_HEADER_VALUE: &str =
    "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*";
const ACCEPT_HEADER_VALUE_EXTENDED: &str = "application/json, */*";

const DEFAULT_HEADERS_BUF: &str = concat!(
    "Accept",
    "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*",
);
const EXTENDED_HEADERS_BUF: &str = concat!("Accept", "application/json, */*");

/// The result of `Scope::authorization_parts` for the request's URL.
type AuthorizationParts<'a> = Option<(&'static [u8], &'a [u8])>;

fn append_auth(header_builder: &mut HeaderBuilder, authorization: AuthorizationParts<'_>) {
    // Routing through `format_args!`/`BStr` Display would be
    // lossy for non-UTF-8 tokens (U+FFFD expands 1→3 bytes) and overrun the
    // exact byte count reserved by `count_auth`. Use raw-byte append.
    let Some((scheme, value)) = authorization else {
        return;
    };
    header_builder.append_bytes_value("Authorization", scheme, value);
    header_builder.append("npm-auth-type", "legacy");
}

fn count_auth(header_builder: &mut HeaderBuilder, authorization: AuthorizationParts<'_>) {
    let Some((scheme, value)) = authorization else {
        return;
    };
    header_builder.count("Authorization", "");
    header_builder.content.cap += scheme.len() + value.len();
    header_builder.count("npm-auth-type", "legacy");
}

/// Splits `http://user:pass@host/pkg.tgz` into `user:pass` and `http://host/pkg.tgz`; only an `@` in the authority counts, not `/@scope/`.
fn split_url_userinfo(url: &[u8]) -> Option<(&[u8], Box<[u8]>)> {
    let authority_start = strings::index_of(url, b"://")? + b"://".len();
    let rest = &url[authority_start..];
    // npm reads a tarball URL with `new URL()`, so the authority ends where that ends.
    let at = URL::parse(url).userinfo_end(rest, bun_url::AuthorityEnd::LikeNewURL)?;

    let mut without_userinfo = Vec::with_capacity(url.len() - (at + 1));
    without_userinfo.extend_from_slice(&url[..authority_start]);
    without_userinfo.extend_from_slice(&rest[at + 1..]);
    Some((&rest[..at], without_userinfo.into_boxed_slice()))
}

/// The userinfo percent-decoded, as curl and node's `http.get` send it. `user` means `user:`.
fn basic_authorization_from_userinfo(userinfo: &[u8]) -> Vec<u8> {
    const SCHEME: &[u8] = b"Basic ";
    let mut user_pass = PercentEncoding::decode_lenient_alloc(userinfo).into_vec();
    if !strings::contains_char(userinfo, b':') {
        user_pass.push(b':');
    }
    let mut value = vec![0u8; SCHEME.len() + bun_core::base64::encode_len(&user_pass)];
    value[..SCHEME.len()].copy_from_slice(SCHEME);
    let encoded_len = bun_core::base64::encode(&mut value[SCHEME.len()..], &user_pass);
    value.truncate(SCHEME.len() + encoded_len);
    value
}

#[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
pub enum ForManifestError {
    #[error("OutOfMemory")]
    OutOfMemory,
    #[error("InvalidURL")]
    InvalidURL,
}
bun_core::oom_from_alloc!(ForManifestError);
impl From<ForManifestError> for crate::Error {
    fn from(e: ForManifestError) -> Self {
        match e {
            ForManifestError::OutOfMemory => crate::Error::Alloc(bun_alloc::AllocError),
            ForManifestError::InvalidURL => crate::Error::InvalidURL,
        }
    }
}
impl bun_core::output::ErrName for ForManifestError {
    fn name(&self) -> &[u8] {
        <&'static str>::from(self).as_bytes()
    }
}

pub(crate) fn add_error_or_warning(
    log: &bun_ast::Log,
    requirement: Requirement,
    message: core::fmt::Arguments<'_>,
) {
    match requirement {
        Requirement::Required => {
            log.add_error_fmt(None, bun_ast::Loc::EMPTY, message);
        }
        Requirement::Optional => {
            log.add_warning_fmt(None, bun_ast::Loc::EMPTY, message);
        }
    }
}

/// Redact before calling `quote()`, because the password scan only recognizes an unquoted URL.
fn redacted_url(url: &[u8]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    let _ = write!(out, "{}", redacted_npm_url(url));
    out
}

impl NetworkTask {
    /// `needs_extended` means the caller can't use the abbreviated document.
    pub(crate) fn for_manifest(
        &mut self,
        pm: &PackageManager,
        name: &[u8],
        scope: &npm::registry::Scope,
        loaded_manifest: Option<&PackageManifest>,
        requirement: Requirement,
        needs_extended: bool,
    ) -> Result<(), ForManifestError> {
        let request = self.manifest_request(
            pm,
            name,
            scope,
            loaded_manifest,
            requirement,
            if needs_extended || npm::name_suggests_libc(name) {
                ManifestFormat::Extended
            } else {
                ManifestFormat::Abbreviated
            },
        )?;
        self.http = Some(request);
        Ok(())
    }

    /// The full document could not be downloaded and only `libc` is lost without it.
    pub(crate) fn retry_with_abbreviated_manifest(
        &mut self,
        pm: &PackageManager,
        scope: &npm::registry::Scope,
        requirement: Requirement,
    ) -> Result<(), ForManifestError> {
        let Callback::PackageManifest {
            name,
            loaded_manifest,
            ..
        } = core::mem::replace(&mut self.callback, Callback::LocalTarball)
        else {
            unreachable!("not a manifest task")
        };
        let request = self.manifest_request(
            pm,
            name.slice(),
            scope,
            loaded_manifest.as_ref(),
            requirement,
            ManifestFormat::Abbreviated,
        )?;
        self.http = Some(request);
        Ok(())
    }

    fn manifest_request(
        &mut self,
        pm: &PackageManager,
        name: &[u8],
        scope: &npm::registry::Scope,
        loaded_manifest: Option<&PackageManifest>,
        requirement: Requirement,
        format: ManifestFormat,
    ) -> Result<Box<AsyncHTTP<'static>>, ForManifestError> {
        let log = pm.log;

        let url = 'blk: {
            // Not all registries support scoped package names when fetching the manifest.
            // registry.npmjs.org supports both "@storybook%2Faddons" and "@storybook/addons"
            // Other registries like AWS codeartifact only support the former.
            // "npm" CLI requests the manifest with the encoded name.
            let encoded_name_storage;
            let encoded_name: &[u8] = if strings::index_of_char(name, b'/').is_some() {
                encoded_name_storage = strings::replace_owned(name, b"/", b"%2f");
                &encoded_name_storage
            } else {
                name
            };

            // A "/"-terminated base makes the WHATWG join append the name.
            let registry_href = scope.url.href();
            let base_storage;
            let base: &[u8] = if scope.url.url().has_http_like_protocol() {
                let path_end =
                    strings::index_of_any(registry_href, b"?#").unwrap_or(registry_href.len());
                base_storage = [
                    strings::without_trailing_slash(&registry_href[..path_end]),
                    b"/",
                ]
                .concat();
                &base_storage
            } else {
                registry_href
            };

            // The join would read bytes that are not UTF-8 as U+FFFD, which is another name.
            let tmp = if strings::is_valid_utf8(encoded_name) {
                bun_url::join(
                    &bun_core::StringView::borrow_utf8(base),
                    &bun_core::StringView::borrow_utf8(encoded_name),
                )
            } else {
                bun_core::String::DEAD
            };

            if tmp.tag() == bun_core::Tag::Dead {
                add_error_or_warning(
                    log,
                    requirement,
                    format_args!(
                        "Failed to join registry {} and package {} URLs",
                        quote(&redacted_url(scope.url.href())),
                        quote(name),
                    ),
                );
                return Err(ForManifestError::InvalidURL);
            }

            // This actually duplicates the string! The WTF managed one above drops at scope exit.
            let url_bytes = tmp.to_owned_slice();

            if !(tmp.starts_with_ascii(b"https://") || tmp.starts_with_ascii(b"http://")) {
                add_error_or_warning(
                    log,
                    requirement,
                    format_args!(
                        "Registry URL must be http:// or https://\nReceived: {}",
                        quote(&redacted_url(&url_bytes))
                    ),
                );
                return Err(ForManifestError::InvalidURL);
            }

            let url = ParsedURL::parse(url_bytes);
            {
                let joined = url.get();
                // The base the join used, so that ".." cannot escape a slash-less registry path.
                let registry = URL::parse(base);
                let registry_dir_end =
                    strings::last_index_of_char(registry.pathname, b'/').map_or(0, |i| i + 1);
                let registry_dir = &registry.pathname[..registry_dir_end];
                if !joined.protocol.eq_ignore_ascii_case(registry.protocol)
                    || !joined.hostname.eq_ignore_ascii_case(registry.hostname)
                    || joined.get_port_auto() != registry.get_port_auto()
                    || !joined.pathname.starts_with(registry_dir)
                {
                    add_error_or_warning(
                        log,
                        requirement,
                        format_args!(
                            "invalid package name {}: manifest URL {} is not on registry {}",
                            quote(name),
                            quote(&redacted_url(joined.href)),
                            quote(&redacted_url(scope.url.href())),
                        ),
                    );
                    return Err(ForManifestError::InvalidURL);
                }
            }

            break 'blk url;
        };

        let mut last_modified: &[u8] = b"";
        let mut etag: &[u8] = b"";
        if let Some(manifest) = loaded_manifest {
            if (format == ManifestFormat::Extended && manifest.pkg.has_extended_manifest())
                || format == ManifestFormat::Abbreviated
            {
                last_modified = manifest.pkg.last_modified.slice(&manifest.string_buf);
                etag = manifest.pkg.etag.slice(&manifest.string_buf);
            }
        }

        let authorization = scope.authorization_parts(url.get());

        let mut header_builder = HeaderBuilder::default();

        count_auth(&mut header_builder, authorization);

        if !etag.is_empty() {
            header_builder.count("If-None-Match", etag);
        } else if !last_modified.is_empty() {
            header_builder.count("If-Modified-Since", last_modified);
        }

        let mut if_modified_since = http::headers::api::StringPointer::default();
        let headers_buf: Cow<'static, [u8]> = if header_builder.header_count > 0 {
            let accept_header = match format {
                ManifestFormat::Extended => ACCEPT_HEADER_VALUE_EXTENDED,
                ManifestFormat::Abbreviated => ACCEPT_HEADER_VALUE,
            };
            header_builder.count("Accept", accept_header);
            let trailing_last_modified = !last_modified.is_empty() && !etag.is_empty();
            if trailing_last_modified {
                header_builder.content.count(last_modified);
            }
            header_builder.allocate()?;

            append_auth(&mut header_builder, authorization);

            if !etag.is_empty() {
                header_builder.append("If-None-Match", etag);
            } else if !last_modified.is_empty() {
                header_builder.append("If-Modified-Since", last_modified);
            }

            header_builder.append("Accept", accept_header);

            if trailing_last_modified {
                if_modified_since.offset = header_builder.content.len as u32;
                if_modified_since.length = last_modified.len() as u32;
                let _ = header_builder.content.append(last_modified);
            }
            debug_assert_eq!(header_builder.content.len, header_builder.content.cap);
            header_builder.content.move_to_slice().into_vec().into()
        } else {
            let header_buf: &'static str = match format {
                ManifestFormat::Extended => EXTENDED_HEADERS_BUF,
                ManifestFormat::Abbreviated => DEFAULT_HEADERS_BUF,
            };
            header_builder.entries.append(http::headers::Entry {
                name: http::headers::api::StringPointer {
                    offset: 0,
                    length: "Accept".len() as u32,
                },
                value: http::headers::api::StringPointer {
                    offset: "Accept".len() as u32,
                    length: (header_buf.len() - "Accept".len()) as u32,
                },
            })?;
            header_builder.header_count = 1;
            header_buf.as_bytes().into()
        };

        self.response_buffer = MutableString::init(0);

        let mut request = AsyncHTTP::init(
            http::Method::GET,
            url,
            header_builder.entries,
            headers_buf,
            b"",
            http::FetchRedirect::Follow,
            AsyncHTTPOptions {
                tls_props: pm.registry_tls_config(scope),
                proxy_settings: pm.proxy_settings(),
                idle_timeout_seconds: pm.idle_timeout_seconds(),
                ..Default::default()
            },
        );
        request.client.flags.reject_unauthorized = pm.tls_reject_unauthorized();
        request.client.flags.redirect_credentials = http::RedirectCredentialsPolicy::HttpsUpgrade;

        if PackageManager::verbose_install() {
            request.client.verbose = HTTPVerboseLevel::Headers;
        }

        self.callback = Callback::PackageManifest {
            name: stored_string(name),
            loaded_manifest: loaded_manifest.cloned(),
            format,
            registry: scope.manifest_cache_key(),
        };

        // Incase the ETag causes invalidation, we fallback to the last modified date.
        if !last_modified.is_empty()
            && bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_LAST_MODIFIED_PRETEND_304
                .get()
                .unwrap_or(false)
        {
            request.client.flags.force_last_modified = true;
            // Empty without an ETag: the client then reads the `If-Modified-Since` header.
            request.client.if_modified_since = if_modified_since;
        }

        Ok(request)
    }

    /// Empty while in flight.
    pub(crate) fn url(&self) -> &[u8] {
        self.http
            .as_ref()
            .map_or(b"", |request| request.original_url().href)
    }

    pub(crate) fn into_request(mut self: Unique<Self>) -> http::ReadyRequest {
        self.http.take().expect("not in flight").with_owner(self)
    }
}

#[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
pub enum ForTarballError {
    #[error("OutOfMemory")]
    OutOfMemory,
    #[error("InvalidURL")]
    InvalidURL,
    /// `--offline` and the tarball is not in the cache. Already reported (once per
    /// package); callers treat it like `AlreadyFailed`.
    #[error("TarballFailedToDownload")]
    Offline,
    /// Returned by `enqueue_install_task` when the dedupe map already records
    /// a terminal failure for this task id. Callers handle it silently (the
    /// original failure was already reported) and advance their own bookkeeping.
    #[error("TarballFailedToDownload")]
    AlreadyFailed,
}
bun_core::oom_from_alloc!(ForTarballError);
impl From<ForTarballError> for crate::Error {
    fn from(e: ForTarballError) -> Self {
        match e {
            ForTarballError::OutOfMemory => crate::Error::Alloc(bun_alloc::AllocError),
            ForTarballError::InvalidURL => crate::Error::InvalidURL,
            ForTarballError::AlreadyFailed | ForTarballError::Offline => {
                crate::Error::TarballFailedToDownload
            }
        }
    }
}
impl PartialEq<crate::Error> for ForTarballError {
    fn eq(&self, other: &crate::Error) -> bool {
        <&'static str>::from(self) == other.name()
    }
}
impl bun_core::output::ErrName for ForTarballError {
    fn name(&self) -> &[u8] {
        <&'static str>::from(self).as_bytes()
    }
}

impl NetworkTask {
    pub(crate) fn tarball(&self) -> &ExtractTarball {
        let Callback::Extract(tarball) = &self.callback else {
            unreachable!("not a tarball task")
        };
        tarball
    }

    pub(crate) fn for_tarball(
        &mut self,
        pm: &PackageManager,
        tarball_: ExtractTarball,
        scope: &npm::registry::Scope,
        authorization: Authorization,
    ) -> Result<(), ForTarballError> {
        let tarball_url = tarball_.url.slice();
        let built_from_registry_url = tarball_url.is_empty();
        let mut url_buf = if built_from_registry_url {
            // SAFETY: `value` is the `Npm` variant on this code path —
            // `for_tarball` is only reached for npm tarball downloads
            // (callers gate on `resolution.tag == .npm`).
            let version = tarball_.resolution.npm().version;
            Box::from(extract_tarball::build_url(
                scope.url.href(),
                tarball_.name.slice(),
                version,
                pm.lockfile.buffers.string_bytes.as_slice(),
            )?)
        } else {
            Box::<[u8]>::from(tarball_url)
        };
        self.callback = Callback::Extract(tarball_);

        if !(url_buf.starts_with(b"https://") || url_buf.starts_with(b"http://")) {
            let redacted_tarball_url = redacted_url(&url_buf);
            pm.log.add_error_fmt(
                None,
                bun_ast::Loc::EMPTY,
                format_args!(
                    "Expected tarball URL to start with https:// or http://, got {} while fetching package {}",
                    bun_core::fmt::EscapeControlChars(quote(&redacted_tarball_url)),
                    quote(self.tarball().name.slice()),
                ),
            );
            return Err(ForTarballError::InvalidURL);
        }

        // Userinfo becomes a header and leaves the URL: `bun_url` keeps it in `origin`, which the redirect same-origin check compares.
        let url_authorization: Option<Vec<u8>> = match split_url_userinfo(&url_buf) {
            Some((userinfo, url_without_userinfo)) => {
                let value =
                    (!userinfo.is_empty()).then(|| basic_authorization_from_userinfo(userinfo));
                url_buf = url_without_userinfo;
                value
            }
            None => None,
        };

        // One parse decides the authority, the wire path and the `.npmrc` key.
        let normalized = if built_from_registry_url {
            npm::registry::is_normalized_tarball_url(&url_buf)
        } else if let Some(normalized) = npm::registry::normalize_tarball_url(&url_buf) {
            url_buf = normalized;
            true
        } else {
            false
        };

        let url = ParsedURL::parse(url_buf.into_vec());
        let credentials = match authorization {
            Authorization::NoAuthorization => None,
            Authorization::AllowAuthorization => {
                let url = url.get();
                pm.options
                    .tarball_credentials(scope, url, normalized)
                    .and_then(|credentials| credentials.authorization_parts(url))
            }
        };

        self.response_buffer = MutableString::init_empty();

        let mut header_builder = HeaderBuilder::default();

        // Configured credentials win over the URL's userinfo, as in npm.
        match (credentials, &url_authorization) {
            (Some(scope), _) => {
                let credentials = scope.authorization_parts(&URL::parse(&self.url_buf));
                count_auth(&mut header_builder, credentials);
                header_builder.allocate()?;
                append_auth(&mut header_builder, credentials);
            }
            (None, Some(value)) => {
                header_builder.count("Authorization", value);
                header_builder.allocate()?;
                header_builder.append("Authorization", value);
            }
            (None, None) => {}
        }
        debug_assert_eq!(header_builder.content.len, header_builder.content.cap);
        let header_buf = header_builder.content.move_to_slice().into_vec().into();

        let tls_props = match authorization {
            Authorization::AllowAuthorization => pm
                .options
                .tarball_credentials(scope, url.get(), normalized)
                .and_then(|registry| pm.registry_tls_config(registry)),
            Authorization::NoAuthorization => None,
        };

        let http_options = AsyncHTTPOptions {
            tls_props,
            proxy_settings: pm.proxy_settings(),
            idle_timeout_seconds: pm.idle_timeout_seconds(),
            ..Default::default()
        };

        let request = self.http.insert(AsyncHTTP::init(
            http::Method::GET,
            url,
            header_builder.entries,
            header_buf,
            b"",
            http::FetchRedirect::Follow,
            http_options,
        ));
        request.client.flags.reject_unauthorized = pm.tls_reject_unauthorized();
        request.client.flags.redirect_credentials = http::RedirectCredentialsPolicy::HttpsUpgrade;
        // A manifest says what else has to be fetched, so a burst of tarballs must not hold it up.
        request.client.flags.yields_to_other_requests = true;
        // `on_progress` pushes each body chunk into the `TarballStream`, which the caller creates.
        request.client.is_streaming_response_body = extract_tarball::uses_streaming_extraction();
        if PackageManager::verbose_install() {
            request.client.verbose = HTTPVerboseLevel::Headers;
        }

        Ok(())
    }

    /// Release any streaming-extraction resources that were never used because
    /// the request errored before a drain was scheduled. Called on the main
    /// thread from `run_tasks` when falling back to the buffered path.
    pub(crate) fn discard_unused_streaming_state(&mut self, manager: &mut PackageManager) {
        let extract_task = match core::mem::replace(&mut self.streaming, Streaming::Off) {
            Streaming::Ready(stream) => stream.extract_task,
            Streaming::Failed(extract_task) => extract_task,
            _ => return,
        };
        // SAFETY: an extract task is only allocated from this pool.
        unsafe {
            manager
                .preallocated_resolve_tasks
                .put(extract_task.into_raw())
        };
    }

    /// Prepare this task for another HTTP attempt. A stream that never ran is
    /// reused; one consumed by a download that failed mid-body (released in
    /// `TarballStream::finish`) is replaced, keeping the same extract Task.
    pub(crate) fn reset_streaming_for_retry(&mut self) {
        self.streaming = match core::mem::replace(&mut self.streaming, Streaming::Off) {
            Streaming::Ready(mut stream) => {
                stream.reset_for_retry();
                Streaming::Ready(stream)
            }
            Streaming::Failed(extract_task) => Streaming::Ready(TarballStream::init(extract_task)),
            other => other,
        };
        self.response = HTTPClientResult::default();
    }

    /// In a slot of `manager.preallocated_network_tasks`. Written in place, because it is large.
    pub(crate) fn create(
        manager: &mut PackageManager,
        task_id: crate::package_manager_task::Id,
    ) -> Unique<Self> {
        use core::ptr::addr_of_mut;
        let slot = ManuallyDrop::new(manager.preallocated_network_tasks.claim())
            .addr()
            .as_ptr();
        // SAFETY: a new slot, which stays until `put`. The manager is never freed. Every field is written.
        unsafe {
            addr_of_mut!((*slot).task_id).write(task_id);
            // Struct-default fields.
            addr_of_mut!((*slot).http).write(None);
            addr_of_mut!((*slot).response).write(HTTPClientResult::default());
            addr_of_mut!((*slot).retried).write(0);
            addr_of_mut!((*slot).next).write(bun_threading::Link::new());
            addr_of_mut!((*slot).streaming).write(Streaming::Off);
            // Caller-initialized fields: write drop-safe placeholders so the
            // plain `=` in `for_manifest`/`for_tarball` drops a valid value.
            addr_of_mut!((*slot).response_buffer).write(MutableString::init_empty());
            addr_of_mut!((*slot).callback).write(Callback::LocalTarball);
            Unique::from_raw(slot)
        }
    }
}
