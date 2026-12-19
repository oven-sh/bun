//! `encapsulate*()` and `decapsulate*()`

use bun_boringssl_sys::{ClearErrorOnReturn, MLKEM1024_CIPHERTEXT_BYTES};
use bun_core::{RacyBytes, SensitiveBytes};

use super::error::{ALGORITHM_MISMATCH_LOWERCASE, PRIVATE_KEY_REQUIRED, PUBLIC_KEY_REQUIRED};
use super::{Algorithm, Cause, CryptoKey, Error, KeyUsage, Result};

/// The ciphertext and the shared key.
pub fn encapsulate(
    algorithm: Algorithm,
    key: &CryptoKey,
    usage: KeyUsage,
) -> Result<(Vec<u8>, SensitiveBytes)> {
    key.check_algorithm(algorithm, ALGORITHM_MISMATCH_LOWERCASE)?;
    key.check_usage("encapsulationKey", usage)?;
    let key = key.require_public(PUBLIC_KEY_REQUIRED)?;
    let _clear = ClearErrorOnReturn::new();
    (key.encapsulate())
        .ok_or_else(|| Error::operation_failed_with(Cause::OperationFailed("Encapsulation failed")))
}

pub fn decapsulate(
    algorithm: Algorithm,
    key: &CryptoKey,
    usage: KeyUsage,
    ciphertext: RacyBytes<'_>,
) -> Result<SensitiveBytes> {
    key.check_algorithm(algorithm, ALGORITHM_MISMATCH_LOWERCASE)?;
    key.check_usage("decapsulationKey", usage)?;
    let key = key.require_private(PRIVATE_KEY_REQUIRED)?;
    let _clear = ClearErrorOnReturn::new();
    // One spare byte keeps overlong input invalid after truncation.
    let mut copy = [0; MLKEM1024_CIPHERTEXT_BYTES + 1];
    ciphertext.copy_to(&mut copy);
    let ciphertext = copy.get(..ciphertext.len()).unwrap_or(&copy);
    (key.decapsulate(ciphertext))
        .ok_or_else(|| Error::operation_failed_with(Cause::OperationFailed("Decapsulation failed")))
}
