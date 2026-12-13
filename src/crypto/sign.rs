//! Signatures. The error queue tells why a function has failed.

use core::ffi::c_int;

use bun_boringssl_sys::{
    BIGNUM, DSA, DigestCtx, ED25519_PUBLIC_KEY_LEN, EVP_MD, EVP_PKEY, EVP_PKEY_CTX, EVP_PKEY_DSA,
    EVP_PKEY_EC, EVP_PKEY_ED25519, EVP_PKEY_RSA, EVP_sha256, KeyTransform, MessageSigner,
    MessageVerifier, OpensslBytes, OwnedBignum, OwnedEcdsaSig, PkeyOperation, PrehashVerifier,
    RSA_PKCS1_PADDING, RSA_PKCS1_PSS_PADDING, RSA_PSS_SALTLEN_AUTO,
};

use crate::SignatureError;
use crate::key::AsymmetricAlgorithm;

/// FIPS 204, algorithm 2
pub const MAX_CONTEXT_LENGTH: usize = 255;

#[derive(Clone, Copy)]
pub enum SignMode {
    Sign,
    Verify,
}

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
            || ctx.set_rsa_pss_salt_length(self.salt_length.unwrap_or(RSA_PSS_SALTLEN_AUTO))
    }
}

/// Whether it signs messages, not their digests.
pub fn is_one_shot(key: &EVP_PKEY) -> bool {
    key.id() == EVP_PKEY_ED25519 || supports_context(key)
}

pub fn supports_context(key: &EVP_PKEY) -> bool {
    AsymmetricAlgorithm::from_pkey(key).is_some_and(AsymmetricAlgorithm::is_ml_dsa)
}

/// What OpenSSL falls back to.
pub fn default_digest(key: &EVP_PKEY) -> Option<&'static EVP_MD> {
    matches!(key.id(), EVP_PKEY_RSA | EVP_PKEY_EC | EVP_PKEY_DSA).then(EVP_sha256)
}

/// The bytes of `r`, and of `s`, if that is what a signature is made of.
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
    let number = |bytes: &[u8]| OwnedBignum::from_be_bytes(bytes.into());
    OwnedEcdsaSig::new(number(r)?, number(s)?)?.to_der()
}

type Ed25519Point = [u8; ED25519_PUBLIC_KEY_LEN];

/// Every encoding of the points of order 1, 2, 4 and 8, but for the sign bit.
const SMALL_ORDER_ED25519_POINTS: [Ed25519Point; 7] = {
    const fn point(first: u8, middle: u8, last: u8) -> Ed25519Point {
        let mut point = [middle; _];
        (point[0], point[31]) = (first, last);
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

fn has_small_order(point: &[u8]) -> bool {
    point
        .first_chunk()
        .is_some_and(|&(mut point): &Ed25519Point| {
            point[31] &= 0x7f;
            SMALL_ORDER_ED25519_POINTS.contains(&point)
        })
}

/// BoringSSL takes them. WPT: WebCryptoAPI/sign_verify/eddsa_small_order_points.js
fn has_small_order_eddsa_point(key: &EVP_PKEY, signature: &[u8]) -> bool {
    key.id() == EVP_PKEY_ED25519
        && (has_small_order(signature)
            || key.raw_public_key().is_none_or(|it| has_small_order(&it)))
}

#[derive(Clone, Copy, Default)]
pub struct MessageOptions<'a> {
    pub md: Option<&'static EVP_MD>,
    pub rsa: RsaSignOptions,
    /// Empty unless the key [`supports_context`].
    pub context: &'a [u8],
}

impl MessageOptions<'_> {
    fn apply(self, key: &EVP_PKEY, ctx: &EVP_PKEY_CTX) -> bool {
        (self.context.is_empty() || ctx.set_signature_context(self.context))
            && self.rsa.apply(key, ctx)
    }
}

pub fn sign_message(
    key: &EVP_PKEY,
    options: MessageOptions<'_>,
    message: &[u8],
) -> Option<Vec<u8>> {
    let signer = MessageSigner::new(key, options.md)?;
    (options.apply(key, signer.pkey_ctx())).then(|| signer.sign(message))?
}

pub fn verify_message(
    key: &EVP_PKEY,
    options: MessageOptions<'_>,
    signature: &[u8],
    message: &[u8],
) -> Option<bool> {
    let verifier = MessageVerifier::new(key, options.md)?;
    if !options.apply(key, verifier.pkey_ctx()) {
        return None;
    }
    Some(verifier.verify(signature, message) && !has_small_order_eddsa_point(key, signature))
}

pub fn sign_digest(
    key: &EVP_PKEY,
    rsa: RsaSignOptions,
    digest: DigestCtx,
) -> Result<Vec<u8>, SignatureError> {
    let signer =
        KeyTransform::new(key, PkeyOperation::Sign).ok_or(SignatureError::InitializeSigning)?;
    if !signer.pkey_ctx().set_signature_md(digest.md()) {
        return Err(SignatureError::SetDigest);
    }
    if !rsa.apply(key, signer.pkey_ctx()) {
        return Err(SignatureError::SetPadding);
    }
    let signature = signer.run(&digest.finish());
    Ok(signature.ok_or(SignatureError::Sign)?.into_vec())
}

pub fn verify_digest(
    key: &EVP_PKEY,
    rsa: RsaSignOptions,
    signature: &[u8],
    digest: DigestCtx,
) -> Result<bool, SignatureError> {
    let verifier = PrehashVerifier::new(key).ok_or(SignatureError::InitializeVerification)?;
    if rsa.apply(key, verifier.pkey_ctx()) && verifier.pkey_ctx().set_signature_md(digest.md()) {
        return Ok(verifier.verify(signature, &digest.finish()));
    }
    // BoringSSL refuses digests for an EC key that OpenSSL takes, so the signature may be a valid one.
    match key.id() {
        EVP_PKEY_RSA => Ok(false),
        _ => Err(SignatureError::SetDigest),
    }
}
