use core::ffi::{c_char, c_int, c_uint, c_ulong, c_void};

use bun_boringssl_sys::{
    BIO, ENGINE, HMAC_CTX, OwnedSsl, OwnedSslCtx, OwnedX509, OwnedX509Store, SSL, SSL_CIPHER,
    SSL_CTX, SSL_SESSION, X509, X509_STORE, X509_STORE_CTX, pem_password_cb, struct_stack_st_X509,
};
use bun_core::CStrRef;

bun_opaque::opaque_handle! {
    pub(super) struct SSL_METHOD;
    pub(super) struct EVP_PKEY;
    pub(super) struct EVP_CIPHER;
    pub(super) struct EVP_CIPHER_CTX;
}

bun_opaque::owned_handle! {
    pub(super) OwnedPkey(EVP_PKEY) => EVP_PKEY_free;
    pub(super) OwnedStoreCtx(X509_STORE_CTX) => X509_STORE_CTX_free;
}

pub(super) fn raw(ssl: &SSL) -> *mut SSL {
    core::ptr::from_ref(ssl).cast_mut()
}

#[cfg(not(windows))]
pub(super) use libc::timeval;
#[cfg(windows)]
#[repr(C)]
pub(super) struct timeval {
    pub(super) tv_sec: core::ffi::c_long,
    pub(super) tv_usec: core::ffi::c_long,
}

#[repr(C)]
pub(super) struct SRTP_PROTECTION_PROFILE {
    pub(super) name: CStrRef<'static>,
    _id: c_ulong,
}

pub(super) const DTLS1_2_VERSION: u16 = 0xfefd;
pub(super) const TLS1_2_VERSION: u16 = 0x0303;
pub(super) const SSL3_RT_MAX_PLAIN_LENGTH: usize = 16384;
pub(super) const DTLS1_RT_HEADER_LENGTH: usize = 13;
pub(super) const SSL_AD_BAD_CERTIFICATE: u8 = 42;
pub(super) const SSL_MODE_NO_AUTO_CHAIN: u32 = 0x8;
pub(super) const SSL_OP_NO_QUERY_MTU: u32 = 0x1000;
pub(super) const SSL_SESS_CACHE_OFF: c_int = 0;
pub(super) const NID_KX_ECDHE: c_int = 952;
pub(super) const NID_AUTH_PSK: c_int = 956;
pub(super) const ERR_LIB_PEM: u32 = 9;
pub(super) const PEM_R_NO_START_LINE: u32 = 110;
pub(super) const X509_PURPOSE_SSL_CLIENT: c_int = 1;
pub(super) const X509_PURPOSE_SSL_SERVER: c_int = 2;
pub(super) const X509_V_OK: c_int = 0;
pub(super) const X509_V_ERR_UNSPECIFIED: c_int = 1;
pub(super) const X509_V_ERR_UNABLE_TO_GET_ISSUER_CERT: c_int = 2;
pub(super) const X509_V_ERR_CERT_NOT_YET_VALID: c_int = 9;
pub(super) const X509_V_ERR_CERT_HAS_EXPIRED: c_int = 10;
pub(super) const X509_V_ERR_HOSTNAME_MISMATCH: c_int = 62;
pub(super) const X509_V_ERR_IP_ADDRESS_MISMATCH: c_int = 64;
pub(super) const X509_V_FLAG_NO_CHECK_TIME: c_ulong = 0x20_0000;
pub(super) const X509_V_FLAG_IGNORE_EXPIRED_TRUST_ANCHORS: c_ulong = 0x4000_0000;

pub(super) type TicketKeyCallback = unsafe extern "C" fn(
    ssl: &SSL,
    name: &mut [u8; 16],
    iv: &mut [u8; 16],
    cipher: &EVP_CIPHER_CTX,
    hmac: *mut HMAC_CTX,
    encrypt: c_int,
) -> c_int;
pub(super) type PskClientCallback = unsafe extern "C" fn(
    ssl: &SSL,
    hint: Option<CStrRef<'_>>,
    identity: *mut c_char,
    max_identity_len: c_uint,
    psk: *mut u8,
    max_psk_len: c_uint,
) -> c_uint;
pub(super) type PskServerCallback = unsafe extern "C" fn(
    ssl: &SSL,
    identity: Option<CStrRef<'_>>,
    psk: *mut u8,
    max_psk_len: c_uint,
) -> c_uint;
pub(super) type ServernameCallback =
    extern "C" fn(ssl: &mut SSL, alert: &mut c_int, arg: *mut c_void) -> c_int;
pub(super) type CertVerifyCallback = extern "C" fn(&X509_STORE_CTX, *mut c_void) -> c_int;

unsafe extern "C" {
    pub(super) safe fn DTLS_method() -> &'static SSL_METHOD;
    pub(super) safe fn SSL_CTX_new(method: &'static SSL_METHOD) -> Option<OwnedSslCtx>;
    pub(super) safe fn SSL_CTX_set_options(ctx: &SSL_CTX, options: u32) -> u32;
    pub(super) safe fn SSL_CTX_clear_mode(ctx: &SSL_CTX, mode: u32) -> u32;
    pub(super) safe fn SSL_CTX_set_session_cache_mode(ctx: &SSL_CTX, mode: c_int) -> c_int;
    pub(super) safe fn SSL_CTX_use_certificate(ctx: &SSL_CTX, cert: &X509) -> c_int;
    pub(super) safe fn SSL_CTX_add1_chain_cert(ctx: &SSL_CTX, cert: &X509) -> c_int;
    pub(super) safe fn SSL_CTX_use_PrivateKey(ctx: &SSL_CTX, key: &EVP_PKEY) -> c_int;
    pub(super) safe fn SSL_CTX_check_private_key(ctx: &SSL_CTX) -> c_int;
    pub(super) safe fn SSL_CTX_add_client_CA(ctx: &SSL_CTX, cert: &X509) -> c_int;
    pub(super) safe fn SSL_CTX_set_cert_store(ctx: &SSL_CTX, store: OwnedX509Store);
    pub(super) safe fn SSL_CTX_set_cipher_list(ctx: &SSL_CTX, list: CStrRef<'_>) -> c_int;
    pub(super) safe fn SSL_CTX_set_srtp_profiles(ctx: &SSL_CTX, profiles: CStrRef<'_>) -> c_int;
    pub(super) safe fn SSL_CTX_use_psk_identity_hint(ctx: &SSL_CTX, hint: CStrRef<'_>) -> c_int;
    pub(super) safe fn SSL_CTX_set_tlsext_ticket_key_cb(
        ctx: &SSL_CTX,
        callback: TicketKeyCallback,
    ) -> c_int;
    pub(super) safe fn SSL_CTX_set_psk_client_callback(ctx: &SSL_CTX, callback: PskClientCallback);
    pub(super) safe fn SSL_CTX_set_psk_server_callback(ctx: &SSL_CTX, callback: PskServerCallback);
    pub(super) safe fn SSL_CTX_set_tlsext_servername_callback(
        ctx: &SSL_CTX,
        callback: Option<ServernameCallback>,
    ) -> c_int;
    pub(super) safe fn SSL_CTX_set_cert_verify_callback(
        ctx: &SSL_CTX,
        callback: CertVerifyCallback,
        arg: *mut c_void,
    );

    pub(super) safe fn SSL_new(ctx: &SSL_CTX) -> Option<OwnedSsl>;
    pub(super) safe fn SSL_set_accept_state(ssl: &SSL);
    pub(super) safe fn SSL_set_connect_state(ssl: &SSL);
    pub(super) safe fn SSL_set_mtu(ssl: &SSL, mtu: c_uint) -> c_int;
    pub(super) safe fn SSL_set_ex_data(ssl: &SSL, index: c_int, data: *mut c_void) -> c_int;
    pub(super) safe fn SSL_get_ex_data(ssl: &SSL, index: c_int) -> *mut c_void;
    pub(super) fn SSL_send_fatal_alert(ssl: &SSL, alert: u8) -> c_int;
    pub(super) safe fn SSL_get_selected_srtp_profile(
        ssl: &SSL,
    ) -> Option<&'static SRTP_PROTECTION_PROFILE>;
    pub(super) safe fn SSL_get_peer_full_cert_chain(ssl: &SSL) -> Option<&struct_stack_st_X509>;
    pub(super) safe fn SSL_get_ex_data_X509_STORE_CTX_idx() -> c_int;
    pub(super) safe fn SSL_CIPHER_get_auth_nid(cipher: &SSL_CIPHER) -> c_int;
    pub(super) safe fn DTLSv1_set_initial_timeout_duration(ssl: &SSL, duration_ms: u32);
    pub(super) safe fn DTLSv1_get_timeout(ssl: &SSL, out: &mut timeval) -> c_int;
    pub(super) fn DTLSv1_handle_timeout(ssl: &SSL) -> c_int;
    /// patches/boringssl/dtls-hello-verify.patch
    pub(super) safe fn DTLS_set_initial_sequence_numbers(
        ssl: &SSL,
        message_seq: u16,
        record_seq: u64,
    ) -> c_int;

    pub(super) fn PEM_read_bio_X509_AUX(
        bio: *mut BIO,
        out: *mut *mut X509,
        callback: pem_password_cb,
        passphrase: *mut c_void,
    ) -> Option<OwnedX509>;
    pub(super) fn PEM_read_bio_PrivateKey(
        bio: *mut BIO,
        out: *mut *mut EVP_PKEY,
        callback: pem_password_cb,
        passphrase: *mut c_void,
    ) -> Option<OwnedPkey>;
    fn EVP_PKEY_free(key: *mut EVP_PKEY);
    pub(super) safe fn EVP_aes_256_cbc() -> &'static EVP_CIPHER;
    pub(super) safe fn EVP_CipherInit_ex(
        ctx: &EVP_CIPHER_CTX,
        aes_256_cbc: &'static EVP_CIPHER,
        engine: Option<&ENGINE>,
        key: &[u8; 32],
        iv: &[u8; 16],
        encrypt: c_int,
    ) -> c_int;

    pub(super) safe fn X509_STORE_add_cert(store: &X509_STORE, cert: &X509) -> c_int;
    pub(super) safe fn X509_STORE_CTX_get_ex_data(
        ctx: &X509_STORE_CTX,
        index: c_int,
    ) -> Option<&SSL>;
    pub(super) safe fn X509_STORE_CTX_get_error(ctx: &X509_STORE_CTX) -> c_int;
    pub(super) safe fn X509_STORE_CTX_set_error(ctx: &X509_STORE_CTX, error: c_int);
    pub(super) safe fn X509_STORE_CTX_get0_cert(ctx: &X509_STORE_CTX) -> Option<&X509>;
    pub(super) safe fn X509_STORE_CTX_new() -> Option<OwnedStoreCtx>;
    fn X509_STORE_CTX_free(ctx: *mut X509_STORE_CTX);
    pub(super) fn X509_STORE_CTX_init(
        ctx: &X509_STORE_CTX,
        store: Option<&X509_STORE>,
        leaf: &X509,
        untrusted: Option<&struct_stack_st_X509>,
    ) -> c_int;
    pub(super) safe fn X509_STORE_CTX_get0_store(ctx: &X509_STORE_CTX) -> Option<&X509_STORE>;
    pub(super) safe fn X509_STORE_CTX_get0_untrusted(
        ctx: &X509_STORE_CTX,
    ) -> Option<&struct_stack_st_X509>;
    pub(super) safe fn X509_STORE_CTX_get0_param(ctx: &X509_STORE_CTX) -> *mut c_void;
    pub(super) fn X509_VERIFY_PARAM_set1(to: *mut c_void, from: *const c_void) -> c_int;
    pub(super) fn X509_VERIFY_PARAM_set_flags(param: *mut c_void, flags: c_ulong) -> c_int;
    pub(super) fn X509_check_ip(cert: &X509, ip: *const u8, len: usize, flags: c_uint) -> c_int;

    // As src/runtime/socket/tls_socket_functions.rs and src/runtime/node/quic/tls.rs declare them.
    pub(super) safe fn SSL_get_version(ssl: &SSL) -> CStrRef<'static>;
    pub(super) fn SSL_export_keying_material(
        ssl: *mut SSL,
        out: *mut u8,
        out_len: usize,
        label: *const c_char,
        label_len: usize,
        context: *const u8,
        context_len: usize,
        use_context: c_int,
    ) -> c_int;
    pub(super) safe fn SSL_session_reused(ssl: &SSL) -> c_int;
    pub(super) safe fn SSL_get_session(ssl: &SSL) -> *mut SSL_SESSION;
    pub(super) safe fn SSL_CIPHER_get_min_version(cipher: &SSL_CIPHER) -> u16;
    pub(super) safe fn SSL_CIPHER_get_kx_nid(cipher: &SSL_CIPHER) -> c_int;
    pub(super) fn SSL_set_SSL_CTX(ssl: *mut SSL, ctx: *mut SSL_CTX) -> *mut SSL_CTX;
    pub(super) safe fn us_get_shared_default_ca_store() -> Option<OwnedX509Store>;
    pub(super) safe fn Bun__X509__validationErrorCode(err: i32) -> CStrRef<'static>;
    pub(super) fn us_ssl_ctx_set_verify_signature_algorithms(ctx: *mut SSL_CTX) -> c_int;

    // packages/bun-usockets/src/crypto/openssl.cpp
    pub(super) safe fn us_x509_verify_cert(ctx: &X509_STORE_CTX, purpose: c_int) -> c_int;
    pub(super) fn passphrase_cb(
        buf: *mut c_char,
        size: c_int,
        rwflag: c_int,
        passphrase: *mut c_void,
    ) -> c_int;
}
