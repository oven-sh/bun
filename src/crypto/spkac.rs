//! Signed public keys and challenges.

use bun_boringssl_sys::{
    BioBytes, ClearErrorOnReturn, DerOrPem, NETSCAPE_SPKI, OpensslBytes, OwnedNetscapeSpki,
};
use bun_core::RacyBytes;

fn with_spkac<T>(
    mut base64: RacyBytes<'_>,
    read: impl FnOnce(&NETSCAPE_SPKI) -> Option<T>,
) -> Option<T> {
    let _clear = ClearErrorOnReturn::new();
    // OpenSSL ignores trailing whitespace, BoringSSL rejects it.
    while let Some(b' ' | b'\n' | b'\r' | b'\t') = base64.last() {
        base64 = base64.split_at(base64.len() - 1)?.0;
    }
    read(&*OwnedNetscapeSpki::from_base64(base64)?)
}

pub fn verify(base64: RacyBytes<'_>) -> bool {
    with_spkac(base64, |spkac| Some(spkac.verify(&*spkac.public_key()?))) == Some(true)
}

pub fn export_public_key(base64: RacyBytes<'_>) -> Option<BioBytes> {
    with_spkac(base64, |spkac| spkac.public_key()?.to_spki(DerOrPem::Pem))
}

pub fn export_challenge(base64: RacyBytes<'_>) -> Option<OpensslBytes> {
    with_spkac(base64, NETSCAPE_SPKI::challenge_to_utf8)
}
