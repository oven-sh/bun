//! Signed public keys and challenges.

use bun_boringssl_sys::*;
use bun_core::RacyBytes;

fn read<T>(mut base64: RacyBytes<'_>, read: impl FnOnce(&NETSCAPE_SPKI) -> Option<T>) -> Option<T> {
    let _clear = ClearErrorOnReturn::enter();
    while let Some(b' ' | b'\n' | b'\r' | b'\t') = base64.last() {
        base64 = base64.split_at(base64.len() - 1)?.0;
    }
    read(&*OwnedSpkac::from_base64(base64)?)
}

pub fn verify(base64: RacyBytes<'_>) -> bool {
    read(base64, |spkac| Some(spkac.verify(&*spkac.public_key()?))) == Some(true)
}

pub fn public_key_pem(base64: RacyBytes<'_>) -> Option<BioBytes> {
    read(base64, |spkac| {
        spkac.public_key()?.write_spki(Container::Pem)
    })
}

pub fn challenge(base64: RacyBytes<'_>) -> Option<OpensslBytes> {
    read(base64, NETSCAPE_SPKI::challenge)
}
