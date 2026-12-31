use core::cell::Cell;
use core::ffi::{c_char, c_int, c_uint, c_void};
use core::ptr;
use std::rc::Rc;

use bun_boringssl_sys::{
    self as ssl, HMAC_CTX, MemBio, OwnedSslCtx, OwnedX509, SSL, SSL_CTX, X509, X509_STORE_CTX,
};
use bun_core::{CStrRef, SensitiveCString, strings};
use bun_jsc::bindgen::{self, Callable, JsHeap, JsLocal, JsScope, JsWrapper};
use bun_jsc::{ErrorCode, JSArray, JSGlobalObject, JSValue, JsCell, JsError, JsResult, StringJsc};
use bun_ptr::RefPtr;
use bun_sha_hmac::sha::hashers::SHA256;
use bun_uws::TlsRole;

use super::ffi;
use super::session::Session;
use crate::generated_bindgen::dtls::{DTLSVerify, js_DTLSContext as js};

/// About what an `SSL_CTX` with a key and a certificate holds.
const SSL_CTX_COST: usize = 32 * 1024;

pub(super) type Id = [u8; 32];

pub(super) fn chain_id(id: &Id, tag: u8, data: &[u8]) -> Id {
    let mut hasher = SHA256::init();
    hasher.update(id);
    hasher.update(&[tag]);
    hasher.update(data);
    let mut out = [0; 32];
    hasher.r#final(&mut out);
    out
}

/// What SNI selects. It refers to no context, so contexts that name each other are still freed.
pub(super) struct Identity {
    ssl_ctx: OwnedSslCtx,
    alpn: JsCell<Box<[u8]>>,
    /// A digest of all that decides whom the context trusts and who it is. A session resumes only under its own.
    id: Cell<Id>,
}

struct TicketKeys {
    name: [u8; 16],
    hmac: [u8; 32],
    aes: [u8; 32],
}

impl Drop for TicketKeys {
    fn drop(&mut self) {
        bun_alloc::secure_zero(&mut self.hmac);
        bun_alloc::secure_zero(&mut self.aes);
    }
}

#[derive(bun_ptr::CellRefCounted)]
pub(crate) struct Context {
    ref_count: Cell<u32>,
    role: TlsRole,
    identity: Rc<Identity>,
    verify: Cell<DTLSVerify>,
    /// The store is the one of the process, which nothing is added to.
    shares_store: Cell<bool>,
    sni: JsCell<Vec<(Box<[u8]>, Rc<Identity>)>>,
    ticket_keys: JsCell<Option<Box<TicketKeys>>>,
}

fn operation_failed<'a>(heap: &JsHeap<'a>, message: &str) -> bindgen::Error<'a> {
    ssl::ERR_clear_error();
    heap.error_with_code(
        ErrorCode::CRYPTO_OPERATION_FAILED,
        format_args!("{message}"),
    )
}

fn throw_queued_error(global: &JSGlobalObject) -> JsError {
    global.throw_value(crate::crypto::boringssl_jsc::err_to_js(
        global,
        ssl::ERR_get_error(),
    ))
}

pub(super) fn throw_wrong_role(global: &JSGlobalObject) -> JsError {
    global.throw_invalid_arguments(format_args!("The context was made for the other role"))
}

fn is_no_start_line(error: u32) -> bool {
    error >> 24 == ffi::ERR_LIB_PEM && error & 0xfff == ffi::PEM_R_NO_START_LINE
}

fn without_nul(text: &[u8]) -> Option<SensitiveCString> {
    (!strings::contains_char(text, 0)).then(|| SensitiveCString::new(text))
}

fn next_certificate(bio: &MemBio<'_>) -> Option<OwnedX509> {
    // SAFETY: `bio` is live, and the callback takes null for "no passphrase".
    unsafe {
        ffi::PEM_read_bio_X509_AUX(
            bio.as_ptr(),
            ptr::null_mut(),
            ffi::passphrase_cb,
            ptr::null_mut(),
        )
    }
}

fn mem_bio(pem: &[u8]) -> MemBio<'_> {
    MemBio::new(pem).unwrap_or_else(|| bun_core::out_of_memory())
}

impl Context {
    #[optimize(size)]
    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        is_server: bool,
    ) -> bindgen::Result<'a, RefPtr<Self>> {
        bun_boringssl::load();
        let ssl_ctx = ffi::SSL_CTX_new(ffi::DTLS_method())
            .ok_or_else(|| operation_failed(heap, "Failed to create DTLS SSL_CTX"))?;
        let raw = ssl_ctx.as_ptr();
        // SAFETY: `raw` is live, and the callbacks have the signatures BoringSSL calls them with.
        let configured = unsafe {
            ssl::SSL_CTX_set_keylog_callback(raw, Some(on_keylog));
            ssl::SSL_CTX_set_alpn_select_cb(&ssl_ctx, Some(on_alpn), ptr::null_mut());
            ssl::SSL_CTX_set_min_proto_version(raw, ffi::DTLS1_2_VERSION) == 1
                && ssl::SSL_CTX_set_max_proto_version(raw, ffi::DTLS1_2_VERSION) == 1
                && crate::node::quic::tls::us_ssl_ctx_set_verify_signature_algorithms(raw) == 1
                && ffi::X509_VERIFY_PARAM_set_flags(
                    ssl::SSL_CTX_get0_param(raw),
                    ffi::X509_V_FLAG_IGNORE_EXPIRED_TRUST_ANCHORS,
                ) == 1
        };
        if !configured {
            return Err(operation_failed(heap, "Failed to create DTLS SSL_CTX"));
        }
        ffi::SSL_CTX_set_options(&ssl_ctx, ffi::SSL_OP_NO_QUERY_MTU);
        ffi::SSL_CTX_clear_mode(&ssl_ctx, ffi::SSL_MODE_NO_AUTO_CHAIN);
        ffi::SSL_CTX_set_session_cache_mode(&ssl_ctx, ffi::SSL_SESS_CACHE_OFF);
        ffi::SSL_CTX_set_cert_verify_callback(&ssl_ctx, on_verify, ptr::null_mut());
        let this = RefPtr::new(Self {
            ref_count: Cell::new(1),
            role: if is_server {
                TlsRole::Server
            } else {
                TlsRole::Client
            },
            identity: Rc::new(Identity {
                ssl_ctx,
                alpn: JsCell::new(Box::default()),
                id: Cell::new([0; 32]),
            }),
            verify: Cell::new(DTLSVerify::Required),
            shares_store: Cell::new(false),
            sni: JsCell::new(Vec::new()),
            ticket_keys: JsCell::new(None),
        });
        this.set_verify(DTLSVerify::Required);
        Ok(this)
    }

    pub(crate) fn estimated_size(&self) -> usize {
        SSL_CTX_COST
    }

    pub(super) fn ssl_ctx(&self) -> &SSL_CTX {
        &self.identity.ssl_ctx
    }

    pub(crate) fn get_is_server(&self) -> bool {
        self.role == TlsRole::Server
    }

    pub(super) fn requires_verified_peer(&self) -> bool {
        self.verify.get() == DTLSVerify::Required
    }

    /// A client keeps the verdict with the session and judges it again, so `verify` is not a part of its id.
    pub(super) fn id(&self) -> Id {
        let id = self.identity.id.get();
        if self.role == TlsRole::Server {
            return chain_id(&id, b'v', &[self.verify.get() as u8]);
        }
        id
    }

    fn add_to_id(&self, tag: u8, data: &[u8]) {
        let id = &self.identity.id;
        id.set(chain_id(&id.get(), tag, data));
    }

    #[optimize(size)]
    pub(crate) fn set_cert(&self, cx: &mut JsScope<'_>, pem: &[u8]) -> JsResult<()> {
        ssl::ERR_clear_error();
        let bio = mem_bio(pem);
        if !next_certificate(&bio)
            .is_some_and(|leaf| ffi::SSL_CTX_use_certificate(self.ssl_ctx(), &leaf) == 1)
        {
            return Err(throw_queued_error(cx.global()));
        }
        while let Some(issuer) = next_certificate(&bio) {
            if ffi::SSL_CTX_add1_chain_cert(self.ssl_ctx(), &issuer) != 1 {
                return Err(throw_queued_error(cx.global()));
            }
        }
        if !is_no_start_line(ssl::ERR_peek_last_error()) {
            return Err(throw_queued_error(cx.global()));
        }
        ssl::ERR_clear_error();
        self.add_to_id(b'c', pem);
        Ok(())
    }

    #[optimize(size)]
    pub(crate) fn set_key(
        &self,
        cx: &mut JsScope<'_>,
        pem: &[u8],
        passphrase: Option<&[u8]>,
    ) -> JsResult<()> {
        let global = cx.global();
        ssl::ERR_clear_error();
        let passphrase = passphrase.map(SensitiveCString::new);
        let bio = mem_bio(pem);
        // SAFETY: `bio` is live, and the callback only reads the C string, which outlives the call.
        let key = unsafe {
            ffi::PEM_read_bio_PrivateKey(
                bio.as_ptr(),
                ptr::null_mut(),
                ffi::passphrase_cb,
                passphrase.as_ref().map_or(ptr::null_mut(), |passphrase| {
                    passphrase.as_cstr().as_ptr().cast_mut().cast()
                }),
            )
        };
        let Some(key) = key else {
            let queued = ssl::ERR_get_error();
            let error = crate::crypto::boringssl_jsc::err_to_js(global, queued);
            if is_no_start_line(queued) {
                let code = bun_core::String::static_("ERR_OSSL_UNSUPPORTED").to_js(global)?;
                error.put(global, b"code", code);
            }
            return Err(global.throw_value(error));
        };
        if ffi::SSL_CTX_use_PrivateKey(self.ssl_ctx(), &key) != 1
            || ffi::SSL_CTX_check_private_key(self.ssl_ctx()) != 1
        {
            return Err(throw_queued_error(global));
        }
        Ok(())
    }

    /// Returns how many certificates `pem` has.
    #[optimize(size)]
    fn add_trusted_certs(&self, pem: &[u8], advertise_as_client_ca: bool) -> usize {
        let store = ssl::SSL_CTX_get_cert_store(self.ssl_ctx());
        let Some(store) = store.filter(|_| !self.shares_store.get()) else {
            return 0;
        };
        let bio = mem_bio(pem);
        let mut count = 0;
        while let Some(cert) = next_certificate(&bio) {
            if ffi::X509_STORE_add_cert(store, &cert) != 1
                || (advertise_as_client_ca
                    && ffi::SSL_CTX_add_client_CA(self.ssl_ctx(), &cert) != 1)
            {
                bun_core::out_of_memory();
            }
            count += 1;
        }
        ssl::ERR_clear_error();
        self.add_to_id(b'a', pem);
        count
    }

    #[optimize(size)]
    pub(crate) fn add_ca_cert<'a>(&self, heap: &JsHeap<'a>, pem: &[u8]) -> bindgen::Result<'a, ()> {
        if self.add_trusted_certs(pem, true) == 0 {
            return Err(operation_failed(
                heap,
                "No CA certificates found in PEM data",
            ));
        }
        Ok(())
    }

    #[optimize(size)]
    pub(crate) fn load_default_cas(&self, cx: &mut JsScope<'_>) -> JsResult<()> {
        let defaults = (cx.global().bun_vm()).tls_config(Default::default(), self.role);
        if let Some(certificates) = defaults.ca_bytes() {
            for pem in certificates {
                self.add_trusted_certs(pem, false);
            }
        } else if let Some(store) = bun_uws_sys::ssl::us_get_shared_default_ca_store() {
            ffi::SSL_CTX_set_cert_store(self.ssl_ctx(), store);
            self.shares_store.set(true);
            self.add_to_id(
                b'd',
                bun_uws_sys::socket_context::c::us_get_default_ca_store_digest(),
            );
        }
        Ok(())
    }

    #[optimize(size)]
    pub(crate) fn set_ciphers<'a>(
        &self,
        heap: &JsHeap<'a>,
        ciphers: &[u8],
    ) -> bindgen::Result<'a, ()> {
        if !without_nul(ciphers)
            .is_some_and(|list| ffi::SSL_CTX_set_cipher_list(self.ssl_ctx(), (&list).into()) == 1)
        {
            return Err(operation_failed(heap, "SSL_CTX_set_cipher_list failed"));
        }
        Ok(())
    }

    #[optimize(size)]
    pub(crate) fn set_ecdh_curve<'a>(
        &self,
        heap: &JsHeap<'a>,
        curve: &[u8],
    ) -> bindgen::Result<'a, ()> {
        if !without_nul(curve).is_some_and(|list| {
            // SAFETY: the context is live, and BoringSSL only reads the C string during the call.
            unsafe {
                ssl::SSL_CTX_set1_groups_list(
                    self.identity.ssl_ctx.as_ptr(),
                    list.as_cstr().as_ptr(),
                ) == 1
            }
        }) {
            return Err(operation_failed(heap, "Failed to set ECDH curve"));
        }
        Ok(())
    }

    #[optimize(size)]
    pub(crate) fn set_srtp<'a>(
        &self,
        heap: &JsHeap<'a>,
        profiles: &[u8],
    ) -> bindgen::Result<'a, ()> {
        if !without_nul(profiles)
            .is_some_and(|list| ffi::SSL_CTX_set_srtp_profiles(self.ssl_ctx(), (&list).into()) == 1)
        {
            return Err(operation_failed(heap, "SSL_CTX_set_tlsext_use_srtp failed"));
        }
        Ok(())
    }

    #[optimize(size)]
    pub(crate) fn set_alpn<'a>(
        &self,
        heap: &JsHeap<'a>,
        protocols: &[u8],
    ) -> bindgen::Result<'a, ()> {
        if self.role == TlsRole::Server {
            self.identity.alpn.set(protocols.into());
            return Ok(());
        }
        // SAFETY: the context is live, and BoringSSL copies the bytes.
        let status = unsafe {
            ssl::SSL_CTX_set_alpn_protos(
                self.identity.ssl_ctx.as_ptr(),
                protocols.as_ptr(),
                protocols.len(),
            )
        };
        if status != 0 {
            return Err(operation_failed(heap, "SSL_CTX_set_alpn_protos failed"));
        }
        Ok(())
    }

    #[optimize(size)]
    pub(crate) fn set_session_id_context(&self, id: &[u8]) {
        self.add_to_id(b's', id);
    }

    #[optimize(size)]
    pub(crate) fn set_verify(&self, verify: DTLSVerify) {
        self.verify.set(verify);
        let mode = match verify {
            DTLSVerify::None => ssl::SSL_VERIFY_NONE,
            DTLSVerify::Optional => ssl::SSL_VERIFY_PEER,
            DTLSVerify::Required => ssl::SSL_VERIFY_PEER | ssl::SSL_VERIFY_FAIL_IF_NO_PEER_CERT,
        };
        // SAFETY: the context is live.
        unsafe { ssl::SSL_CTX_set_verify(self.identity.ssl_ctx.as_ptr(), mode, None) };
    }

    #[optimize(size)]
    pub(crate) fn set_ticket_keys<'a>(
        &self,
        heap: &JsHeap<'a>,
        keys: &[u8],
    ) -> bindgen::Result<'a, ()> {
        let Ok(keys) = <&[u8; 80]>::try_from(keys) else {
            return Err(heap.error_with_code(
                ErrorCode::INVALID_ARG_VALUE,
                format_args!("options.ticketKeys must be exactly 80 bytes"),
            ));
        };
        let mut ticket_keys = Box::new(TicketKeys {
            name: [0; 16],
            hmac: [0; 32],
            aes: [0; 32],
        });
        ticket_keys.name.copy_from_slice(&keys[..16]);
        ticket_keys.hmac.copy_from_slice(&keys[16..48]);
        ticket_keys.aes.copy_from_slice(&keys[48..]);
        self.ticket_keys.set(Some(ticket_keys));
        ffi::SSL_CTX_set_tlsext_ticket_key_cb(self.ssl_ctx(), on_ticket_key);
        Ok(())
    }

    /// A server's `lookup(identity)` returns the key, and a client's `lookup(hint)` the identity, a NUL and the key.
    #[optimize(size)]
    pub(crate) fn set_psk<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        lookup: JsLocal<'a, Callable>,
        identities: &[u8],
        hint: Option<&[u8]>,
    ) -> bindgen::Result<'a, ()> {
        // SAFETY: neither wrapping a function nor setting a field runs JavaScript.
        let global = unsafe { heap.global() };
        let lookup = lookup.to_js().with_graph_context_if_needed(global);
        js::psk_set_cached(this_value.to_js(), global, lookup);
        self.add_to_id(b'p', identities);
        if self.role == TlsRole::Client {
            ffi::SSL_CTX_set_psk_client_callback(self.ssl_ctx(), on_client_psk);
            return Ok(());
        }
        ffi::SSL_CTX_set_psk_server_callback(self.ssl_ctx(), on_server_psk);
        if let Some(hint) = hint.filter(|hint| !hint.is_empty())
            && !without_nul(hint).is_some_and(|hint| {
                ffi::SSL_CTX_use_psk_identity_hint(self.ssl_ctx(), (&hint).into()) == 1
            })
        {
            return Err(operation_failed(heap, "Failed to set PSK identity hint"));
        }
        Ok(())
    }

    /// `entries` alternates names and contexts.
    #[optimize(size)]
    pub(crate) fn set_sni_contexts<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        entries: JsLocal<'a, JSArray>,
        callback: Option<JsLocal<'a, Callable>>,
    ) -> JsResult<()> {
        let global = cx.global();
        let mut sni = Vec::new();
        let mut entries = entries.to_js().array_iterator(global)?;
        while let (Some(name), Some(context)) = (entries.next()?, entries.next()?) {
            let name: Box<[u8]> = name.to_utf8(global)?.slice().into();
            let Some(context) =
                js::from_js(&context).filter(|context| context.role == TlsRole::Server)
            else {
                return Err(throw_wrong_role(global));
            };
            sni.push((name, Rc::clone(&context.identity)));
        }
        let needs_sni_callback = !sni.is_empty() || callback.is_some();
        self.sni.set(sni);
        js::sni_set_cached(
            this_value.to_js(),
            global,
            callback.map_or(JSValue::ZERO, |callback| {
                callback.to_js().with_graph_context_if_needed(global)
            }),
        );
        ffi::SSL_CTX_set_tlsext_servername_callback(
            self.ssl_ctx(),
            needs_sni_callback.then_some(on_servername as ffi::ServernameCallback),
        );
        Ok(())
    }

    fn find_identity(&self, servername: Option<&[u8]>) -> Option<Rc<Identity>> {
        let find = |wanted: &[u8]| self.sni.get().iter().find(|(name, _)| **name == *wanted);
        let (_, identity) = servername.and_then(find).or_else(|| find(b"*"))?;
        Some(Rc::clone(identity))
    }
}

extern "C" fn on_servername(ssl: &mut SSL, _alert: &mut c_int, _: *mut c_void) -> c_int {
    let servername: Option<Box<[u8]>> = ssl.servername().map(Into::into);
    let session = Session::from_ssl(ssl);
    let Some(identity) = session
        .context()
        .find_identity(servername.as_deref())
        .or_else(|| {
            if !servername.as_deref().is_none_or(strings::is_valid_utf8) {
                return None;
            }
            let answer =
                session.call_context_callback(js::sni_get_cached, servername.as_deref())?;
            let context = js::from_js(&answer).filter(|context| context.role == TlsRole::Server)?;
            Some(Rc::clone(&context.identity))
        })
    else {
        return ssl::SSL_TLSEXT_ERR_ALERT_FATAL;
    };
    let id = chain_id(&session.context().id(), b'n', &identity.id.get());
    // SAFETY: both are live, `ssl` takes its own reference to the context and copies the id.
    let selected = unsafe {
        !ssl::SSL_set_SSL_CTX(ffi::raw(ssl), identity.ssl_ctx.as_ptr()).is_null()
            && ssl::SSL_set_session_id_context(ffi::raw(ssl), id.as_ptr(), id.len()) == 1
    };
    session.selected.set(Some(identity));
    if selected {
        ssl::SSL_TLSEXT_ERR_OK
    } else {
        ssl::SSL_TLSEXT_ERR_ALERT_FATAL
    }
}

unsafe extern "C" fn on_alpn(
    ssl: &mut SSL,
    out: *mut *const u8,
    out_len: *mut u8,
    offered: *const u8,
    offered_len: c_uint,
    _: *mut c_void,
) -> c_int {
    let session = Session::from_ssl(ssl);
    let (selected, own) = (session.selected.get(), &session.context().identity);
    let supported = selected.as_ref().unwrap_or(own).alpn.get();
    if supported.is_empty() {
        return ssl::SSL_TLSEXT_ERR_NOACK;
    }
    let Ok(own_len) = c_uint::try_from(supported.len()) else {
        return ssl::SSL_TLSEXT_ERR_ALERT_FATAL;
    };
    // SAFETY: both lists are as long as is said. The result points into the first, ours, whose order decides,
    // and BoringSSL copies it before anything else runs.
    let status = unsafe {
        ssl::SSL_select_next_proto(
            out.cast(),
            out_len,
            supported.as_ptr(),
            own_len,
            offered,
            offered_len,
        )
    };
    if status == ssl::OPENSSL_NPN_NEGOTIATED {
        ssl::SSL_TLSEXT_ERR_OK
    } else {
        ssl::SSL_TLSEXT_ERR_ALERT_FATAL
    }
}

extern "C" fn on_verify(store: &X509_STORE_CTX, _: *mut c_void) -> c_int {
    let Some(ssl) =
        ffi::X509_STORE_CTX_get_ex_data(store, ffi::SSL_get_ex_data_X509_STORE_CTX_idx())
    else {
        return 0;
    };
    let session = Session::from_ssl(ssl);
    let purpose = if session.context().role == TlsRole::Server {
        ffi::X509_PURPOSE_SSL_CLIENT
    } else {
        ffi::X509_PURPOSE_SSL_SERVER
    };
    let Some(leaf) = ffi::X509_STORE_CTX_get0_cert(store) else {
        return 0;
    };
    let mut verdict = verify_chain(store, purpose);
    let is_time_error = matches!(
        verdict,
        ffi::X509_V_ERR_CERT_HAS_EXPIRED | ffi::X509_V_ERR_CERT_NOT_YET_VALID
    );
    if is_time_error || verdict == ffi::X509_V_OK {
        let mut other_verdict = ffi::X509_V_OK;
        if is_time_error {
            other_verdict = verify_chain_ignoring_time(store, leaf, purpose);
        }
        if other_verdict == ffi::X509_V_OK {
            other_verdict = session.check_identity(leaf);
        }
        if other_verdict != ffi::X509_V_OK {
            verdict = other_verdict;
        }
    }
    ffi::X509_STORE_CTX_set_error(store, verdict);
    c_int::from(verdict == ffi::X509_V_OK || !session.context().requires_verified_peer())
}

fn verify_chain(store: &X509_STORE_CTX, purpose: c_int) -> c_int {
    let is_valid = ffi::us_x509_verify_cert(store, purpose) == 1;
    match ffi::X509_STORE_CTX_get_error(store) {
        ffi::X509_V_OK if !is_valid => ffi::X509_V_ERR_UNSPECIFIED,
        verdict => verdict,
    }
}

fn verify_chain_ignoring_time(original: &X509_STORE_CTX, leaf: &X509, purpose: c_int) -> c_int {
    let Some(store) = ssl::X509_STORE_CTX_new() else {
        return ffi::X509_V_ERR_UNSPECIFIED;
    };
    // SAFETY: what `store` points to is held by `original`, which outlives it. The parameters are those of live contexts.
    let ready = unsafe {
        ssl::X509_STORE_CTX_init(
            &store,
            ffi::X509_STORE_CTX_get0_store(original),
            Some(leaf),
            ffi::X509_STORE_CTX_get0_untrusted(original),
        ) == 1
            && ffi::X509_VERIFY_PARAM_set1(
                ffi::X509_STORE_CTX_get0_param(&store),
                ffi::X509_STORE_CTX_get0_param(original),
            ) == 1
            && ffi::X509_VERIFY_PARAM_set_flags(
                ffi::X509_STORE_CTX_get0_param(&store),
                ffi::X509_V_FLAG_NO_CHECK_TIME,
            ) == 1
    };
    if !ready {
        return ffi::X509_V_ERR_UNSPECIFIED;
    }
    verify_chain(&store, purpose)
}

unsafe extern "C" fn on_keylog(ssl: *const SSL, line: CStrRef<'_>) {
    // SAFETY: BoringSSL passes the `SSL` whose handshake is running.
    Session::from_ssl(unsafe { &*ssl }).keylog(line.to_cstr().to_bytes());
}

unsafe extern "C" fn on_ticket_key(
    ssl: &SSL,
    name: &mut [u8; 16],
    iv: &mut [u8; 16],
    cipher: &ffi::EVP_CIPHER_CTX,
    hmac: *mut HMAC_CTX,
    encrypt: c_int,
) -> c_int {
    let Some(keys) = Session::from_ssl(ssl).context().ticket_keys.get() else {
        return -1;
    };
    if encrypt == 1 {
        *name = keys.name;
        ssl::rand_bytes(iv);
    } else if *name != keys.name {
        return 0;
    }
    let aes = ffi::EVP_aes_256_cbc();
    // SAFETY: `hmac` is BoringSSL's, initialized, and copies the key.
    let ready = ffi::EVP_CipherInit_ex(cipher, aes, None, &keys.aes, iv, encrypt) == 1
        && unsafe {
            ssl::HMAC_Init_ex(
                hmac,
                keys.hmac.as_ptr().cast(),
                keys.hmac.len(),
                ssl::EVP_sha256(),
                ptr::null_mut(),
            ) == 1
        };
    if ready { 1 } else { -1 }
}

/// Returns 0, which fails the handshake, unless all of `key` fits.
fn copy_key(key: &[u8], out: &mut [u8]) -> c_uint {
    let Some(out) = out.get_mut(..key.len()) else {
        return 0;
    };
    out.copy_from_slice(key);
    key.len() as c_uint
}

unsafe extern "C" fn on_server_psk(
    ssl: &SSL,
    identity: Option<CStrRef<'_>>,
    psk: *mut u8,
    max_psk_len: c_uint,
) -> c_uint {
    let session = Session::from_ssl(ssl);
    let Some(key) = identity
        .map(|identity| identity.to_cstr().to_bytes())
        .filter(|identity| strings::is_valid_utf8(identity))
        .and_then(|identity| session.call_context_callback(js::psk_get_cached, Some(identity)))
        .and_then(|answer| answer.as_array_buffer(session.global()))
    else {
        return 0;
    };
    // SAFETY: BoringSSL passes `max_psk_len` writable bytes of its own.
    let psk = unsafe { core::slice::from_raw_parts_mut(psk, max_psk_len as usize) };
    copy_key(key.byte_slice(), psk)
}

unsafe extern "C" fn on_client_psk(
    ssl: &SSL,
    hint: Option<CStrRef<'_>>,
    identity: *mut c_char,
    max_identity_len: c_uint,
    psk: *mut u8,
    max_psk_len: c_uint,
) -> c_uint {
    let session = Session::from_ssl(ssl);
    let Some(answer) = session
        .call_context_callback(
            js::psk_get_cached,
            hint.map(|hint| hint.to_cstr().to_bytes()),
        )
        .and_then(|answer| answer.as_array_buffer(session.global()))
    else {
        return 0;
    };
    let answer = answer.byte_slice();
    let Some(nul) = strings::index_of_char_usize(answer, 0) else {
        return 0;
    };
    let (name, key) = answer.split_at(nul + 1);
    // SAFETY: BoringSSL passes two buffers of its own with that many writable bytes.
    let (identity, psk) = unsafe {
        (
            core::slice::from_raw_parts_mut(identity.cast::<u8>(), max_identity_len as usize),
            core::slice::from_raw_parts_mut(psk, max_psk_len as usize),
        )
    };
    if nul == 0 || copy_key(name, identity) == 0 {
        return 0;
    }
    copy_key(key, psk)
}
