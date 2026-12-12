//! Signatures. The error queue tells why a function has failed.

use core::ffi::c_int;

use bun_boringssl_sys::*;

use crate::key::Algorithm;

#[derive(Clone, Copy, Default)]
pub struct RsaOptions {
    pub padding: Option<c_int>,
    pub salt_length: Option<c_int>,
}

impl RsaOptions {
    fn apply(self, key: &EVP_PKEY, ctx: &EVP_PKEY_CTX) -> bool {
        let padding = self.padding.unwrap_or(RSA_PKCS1_PADDING);
        key.id() != EVP_PKEY_RSA
            || ctx.set_rsa_padding(padding)
                && (padding != RSA_PKCS1_PSS_PADDING
                    || ctx
                        .set_rsa_pss_salt_length(self.salt_length.unwrap_or(RSA_PSS_SALTLEN_AUTO)))
    }
}

/// Whether it signs messages, not their digests.
pub fn is_one_shot(key: &EVP_PKEY) -> bool {
    key.id() == EVP_PKEY_ED25519 || takes_context(key)
}

pub fn takes_context(key: &EVP_PKEY) -> bool {
    Algorithm::of(key).is_some_and(Algorithm::is_ml_dsa)
}

/// What OpenSSL falls back to.
pub fn default_digest(key: &EVP_PKEY) -> Option<&'static EVP_MD> {
    matches!(key.id(), EVP_PKEY_RSA | EVP_PKEY_EC | EVP_PKEY_DSA).then(EVP_sha256)
}

/// The bytes of `r`, and of `s`, if that is what a signature is made of.
pub fn p1363_half(key: &EVP_PKEY) -> Option<usize> {
    let order = key.ec_key().map(|ec| ec.group().order());
    order
        .or_else(|| key.dsa().map(DSA::q))
        .map(BIGNUM::num_bytes)
}

pub fn der_to_p1363(der: &[u8], half: usize) -> Option<Vec<u8>> {
    let (signature, mut out) = (OwnedEcdsaSig::from_der(der)?, Vec::with_capacity(2 * half));
    let mut append = |number: &BIGNUM| {
        bun_core::vec::append_with(&mut out, half, |out| number.write_be_bytes(out))
    };
    (append(signature.r()) && append(signature.s())).then_some(out)
}

pub fn p1363_to_der(signature: &[u8], half: usize) -> Option<OpensslBytes> {
    let (r, s) = signature.split_at_checked(half)?;
    if s.len() != half {
        return None;
    }
    OwnedEcdsaSig::new(BigNum::from_be_bytes(r)?, BigNum::from_be_bytes(s)?)?.to_der()
}

/// Every encoding of the points of order 1, 2, 4 and 8, but for the sign bit.
const SMALL_ORDER_ED25519_POINTS: [[u8; 32]; 7] = {
    const fn point(first: u8, middle: u8, last: u8) -> [u8; 32] {
        let mut point = [middle; 32];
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
    point.first_chunk::<32>().is_some_and(|&(mut point)| {
        point[31] &= 0x7f;
        SMALL_ORDER_ED25519_POINTS.contains(&point)
    })
}

#[derive(Clone, Copy, Default)]
pub struct MessageOptions<'a> {
    pub md: Option<&'static EVP_MD>,
    pub rsa: RsaOptions,
    /// Empty unless the key [`takes_context`].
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
    (options.apply(key, signer.options())).then(|| signer.sign(message))?
}

pub fn verify_message(
    key: &EVP_PKEY,
    options: MessageOptions<'_>,
    signature: &[u8],
    message: &[u8],
) -> Option<bool> {
    let verifier = MessageVerifier::new(key, options.md)?;
    options.apply(key, verifier.options()).then(|| {
        verifier.verify(signature, message)
            && !(key.id() == EVP_PKEY_ED25519
                && (has_small_order(signature)
                    || key.raw_public_key().is_none_or(|it| has_small_order(&it))))
    })
}

/// The error is what to say if BoringSSL has nothing to report.
pub fn sign_digest(
    key: &EVP_PKEY,
    rsa: RsaOptions,
    digest: DigestContext,
) -> Result<Vec<u8>, &'static str> {
    let signer =
        KeyTransform::new(key, KeyOperation::Sign).ok_or("Failed to initialize signing context")?;
    if !signer.options().set_signature_md(digest.md()) {
        return Err("Failed to set signature message digest");
    }
    if !rsa.apply(key, signer.options()) {
        return Err("Failed to set RSA padding");
    }
    let signature = signer.run(&digest.finish());
    Ok(signature.ok_or("Failed to create signature")?.into_vec())
}

/// The error is what to say if BoringSSL has nothing to report.
pub fn verify_digest(
    key: &EVP_PKEY,
    rsa: RsaOptions,
    signature: &[u8],
    digest: DigestContext,
) -> Result<bool, &'static str> {
    let verifier = DigestVerifier::new(key).ok_or("Failed to initialize verification context")?;
    if rsa.apply(key, verifier.options()) && verifier.options().set_signature_md(digest.md()) {
        return Ok(verifier.verify(signature, &digest.finish()));
    }
    // BoringSSL refuses digests for an EC key that OpenSSL takes, so the signature may be a valid one.
    match key.id() {
        EVP_PKEY_RSA => Ok(false),
        _ => Err("Failed to set signature message digest"),
    }
}
