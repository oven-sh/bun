//! Signatures. The error queue has the reason for a failure.

use core::ffi::c_int;

use bun_boringssl_sys::{
    BIGNUM, DSA, DigestCtx, ED25519_PUBLIC_KEY_LEN, EVP_MD, EVP_PKEY, EVP_PKEY_CTX, EVP_PKEY_DSA,
    EVP_PKEY_EC, EVP_PKEY_ED25519, EVP_PKEY_RSA, EVP_sha256, MessageSigner, MessageVerifier,
    OpensslBytes, OwnedBignum, OwnedEcdsaSig, PrehashSigner, PrehashVerifier, RSA_PKCS1_PADDING,
    RSA_PKCS1_PSS_PADDING, RSA_PSS_SALTLEN_AUTO,
};

use crate::key::AsymmetricKeyType;

#[derive(Clone, Copy)]
pub enum SignMode {
    Sign,
    Verify,
}

/// FIPS 204, algorithm 2
pub const MAX_CONTEXT_STRING_LENGTH: usize = 255;

#[derive(Clone, Copy, Default)]
pub struct RsaSignOptions {
    pub padding: Option<c_int>,
    pub salt_length: Option<c_int>,
}

impl RsaSignOptions {
    fn apply(self, key: &EVP_PKEY, ctx: &EVP_PKEY_CTX) -> bool {
        if key.id() != EVP_PKEY_RSA {
            return true;
        }
        let padding = self.padding.unwrap_or(RSA_PKCS1_PADDING);
        if !ctx.set_rsa_padding(padding) {
            return false;
        }
        padding != RSA_PKCS1_PSS_PADDING
            || ctx.set_rsa_pss_saltlen(self.salt_length.unwrap_or(RSA_PSS_SALTLEN_AUTO))
    }
}

/// Whether it signs messages, not their digests.
pub fn is_one_shot(key: &EVP_PKEY) -> bool {
    AsymmetricKeyType::from_pkey(key)
        .is_some_and(|it| it == AsymmetricKeyType::Ed25519 || it.is_ml_dsa())
}

pub fn supports_context_string(key: &EVP_PKEY) -> bool {
    AsymmetricKeyType::from_pkey(key).is_some_and(AsymmetricKeyType::is_ml_dsa)
}

/// What OpenSSL falls back to.
pub fn default_digest(key: &EVP_PKEY) -> Option<&'static EVP_MD> {
    matches!(key.id(), EVP_PKEY_RSA | EVP_PKEY_EC | EVP_PKEY_DSA).then(EVP_sha256)
}

/// The length of `r` and of `s`, for ECDSA and DSA keys.
pub fn bytes_of_rs(key: &EVP_PKEY) -> Option<usize> {
    let order = key.ec_key().map(|ec| ec.group().order());
    order
        .or_else(|| key.dsa().map(DSA::q))
        .map(BIGNUM::num_bytes)
}

pub fn der_to_p1363(der: &[u8], bytes_of_rs: usize) -> Option<Vec<u8>> {
    let signature = OwnedEcdsaSig::from_der(der)?;
    let mut out = Vec::with_capacity(2 * bytes_of_rs);
    let mut append = |number: &BIGNUM| {
        bun_core::vec::append_with(&mut out, bytes_of_rs, |out| number.write_be_bytes(out))
    };
    (append(signature.r()) && append(signature.s())).then_some(out)
}

pub fn p1363_to_der(signature: &[u8], bytes_of_rs: usize) -> Option<OpensslBytes> {
    let (r, s) = signature.split_at_checked(bytes_of_rs)?;
    if s.len() != bytes_of_rs {
        return None;
    }
    OwnedEcdsaSig::new(
        OwnedBignum::from_be_bytes(r)?,
        OwnedBignum::from_be_bytes(s)?,
    )?
    .to_der()
}

type Ed25519Point = [u8; ED25519_PUBLIC_KEY_LEN];

/// Every encoding of the points of order 1, 2, 4 and 8, ignoring the sign bit.
const SMALL_ORDER_ED25519_POINTS: [Ed25519Point; 7] = {
    const fn point(first: u8, middle: u8, last: u8) -> Ed25519Point {
        let mut point = [middle; _];
        (point[0], point[ED25519_PUBLIC_KEY_LEN - 1]) = (first, last);
        point
    }
    [
        point(0x00, 0x00, 0x00),
        point(0x01, 0x00, 0x00),
        point(0xec, 0xff, 0x7f),
        point(0xed, 0xff, 0x7f),
        point(0xee, 0xff, 0x7f),
        [
            0x26, 0xe8, 0x95, 0x8f, 0xc2, 0xb2, 0x27, 0xb0, 0x45, 0xc3, 0xf4, 0x89, 0xf2, 0xef,
            0x98, 0xf0, 0xd5, 0xdf, 0xac, 0x05, 0xd3, 0xc6, 0x33, 0x39, 0xb1, 0x38, 0x02, 0x88,
            0x6d, 0x53, 0xfc, 0x05,
        ],
        [
            0xc7, 0x17, 0x6a, 0x70, 0x3d, 0x4d, 0xd8, 0x4f, 0xba, 0x3c, 0x0b, 0x76, 0x0d, 0x10,
            0x67, 0x0f, 0x2a, 0x20, 0x53, 0xfa, 0x2c, 0x39, 0xcc, 0xc6, 0x4e, 0xc7, 0xfd, 0x77,
            0x92, 0xac, 0x03, 0x7a,
        ],
    ]
};

fn starts_with_small_order_point(bytes: &[u8]) -> bool {
    const SIGN_BIT: u8 = 0x80;
    bytes
        .first_chunk()
        .is_some_and(|&(mut point): &Ed25519Point| {
            point[ED25519_PUBLIC_KEY_LEN - 1] &= !SIGN_BIT;
            SMALL_ORDER_ED25519_POINTS.contains(&point)
        })
}

/// BoringSSL accepts them. WPT: WebCryptoAPI/sign_verify/eddsa_small_order_points.js
fn has_small_order_eddsa_point(key: &EVP_PKEY, signature: &[u8]) -> bool {
    key.id() == EVP_PKEY_ED25519
        && (starts_with_small_order_point(signature)
            || key
                .raw_public_key()
                .is_none_or(|it| starts_with_small_order_point(&it)))
}

#[derive(Clone, Copy, Default)]
pub struct MessageSignOptions<'a> {
    pub md: Option<&'static EVP_MD>,
    pub rsa_options: RsaSignOptions,
    /// Empty unless the key [`supports_context_string`].
    pub context: &'a [u8],
}

impl MessageSignOptions<'_> {
    fn apply(self, key: &EVP_PKEY, ctx: &EVP_PKEY_CTX) -> bool {
        (self.context.is_empty() || ctx.set_signature_context_string(self.context))
            && self.rsa_options.apply(key, ctx)
    }
}

pub fn sign_message(
    key: &EVP_PKEY,
    options: MessageSignOptions<'_>,
    message: &[u8],
) -> Option<Vec<u8>> {
    let signer = MessageSigner::new(key, options.md)?;
    (options.apply(key, signer.pkey_ctx())).then(|| signer.sign(message))?
}

pub fn verify_message(
    key: &EVP_PKEY,
    options: MessageSignOptions<'_>,
    signature: &[u8],
    message: &[u8],
) -> Option<bool> {
    let verifier = MessageVerifier::new(key, options.md)?;
    if !options.apply(key, verifier.pkey_ctx()) {
        return None;
    }
    Some(verifier.verify(signature, message) && !has_small_order_eddsa_point(key, signature))
}

/// The thread's error queue has the reason.
#[derive(Debug, Clone, Copy, thiserror::Error)]
pub enum SignDigestError {
    #[error("Failed to initialize signing context")]
    SignInit,
    #[error("Failed to initialize verification context")]
    VerifyInit,
    #[error("Failed to set signature message digest")]
    SetDigest,
    #[error("Failed to set RSA padding")]
    SetPadding,
    #[error("Failed to create signature")]
    Sign,
}

pub fn sign_digest(
    key: &EVP_PKEY,
    rsa_options: RsaSignOptions,
    md_ctx: DigestCtx,
) -> Result<Vec<u8>, SignDigestError> {
    let signer = PrehashSigner::new(key).ok_or(SignDigestError::SignInit)?;
    if !signer.pkey_ctx().set_signature_md(md_ctx.md()) {
        return Err(SignDigestError::SetDigest);
    }
    if !rsa_options.apply(key, signer.pkey_ctx()) {
        return Err(SignDigestError::SetPadding);
    }
    signer.sign(&md_ctx.finish()).ok_or(SignDigestError::Sign)
}

pub fn verify_digest(
    key: &EVP_PKEY,
    rsa_options: RsaSignOptions,
    signature: &[u8],
    md_ctx: DigestCtx,
) -> Result<bool, SignDigestError> {
    let verifier = PrehashVerifier::new(key).ok_or(SignDigestError::VerifyInit)?;
    if rsa_options.apply(key, verifier.pkey_ctx())
        && verifier.pkey_ctx().set_signature_md(md_ctx.md())
    {
        return Ok(verifier.verify(signature, &md_ctx.finish()));
    }
    // BoringSSL refuses digests for an EC key that OpenSSL takes, so the signature may be a valid one.
    match key.id() {
        EVP_PKEY_RSA => Ok(false),
        _ => Err(SignDigestError::SetDigest),
    }
}
