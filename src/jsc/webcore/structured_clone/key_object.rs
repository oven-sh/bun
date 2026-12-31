//! The record of a `KeyObject`.

use bun_boringssl_sys::{ClearErrorOnReturn, DerOrPem, OwnedEvpPkey};
use bun_crypto::key::{KeyObjectData, KeyType};

use super::format::{Reader, Writer, tag};
use super::{Failure, Result};

pub(super) fn write(writer: &mut Writer, key: &KeyObjectData) -> Result<()> {
    let _clear = ClearErrorOnReturn::new();
    writer.holds_secret |= key.key_type() != KeyType::Public;
    let pem = match key {
        KeyObjectData::Public(key) => key.to_spki(DerOrPem::Pem),
        KeyObjectData::Private(key) => key.to_pkcs8(DerOrPem::Pem, None),
        KeyObjectData::Secret(secret) => {
            writer.tagged_u8(tag::KEY_OBJECT, KeyType::Secret as u8);
            writer.counted(secret);
            return Ok(());
        }
    };
    let pem = pem.ok_or(Failure::DataClone)?;
    writer.tagged_u8(tag::KEY_OBJECT, key.key_type() as u8);
    writer.u64(pem.len() as u64);
    writer.slice(&pem);
    Ok(())
}

pub(super) fn read(input: &mut Reader<'_>) -> Result<KeyObjectData> {
    let _clear = ClearErrorOnReturn::new();
    let tag = input.u8()?;
    let key_type = (KeyType::ALL.iter().find(|&&it| it as u8 == tag)).ok_or(Failure::Invalid)?;
    let mut read_pem = || input.u64().and_then(|length| input.take(length));
    let key = match key_type {
        KeyType::Public => {
            OwnedEvpPkey::from_spki_pem(read_pem()?).map(|it| KeyObjectData::Public(it.into()))
        }
        KeyType::Private => OwnedEvpPkey::from_private_key_pem(read_pem()?, None)
            .map(|it| KeyObjectData::Private(it.into())),
        KeyType::Secret => {
            let secret = input.counted()?.try_to_vec()?;
            return Ok(KeyObjectData::new_secret(secret.into()));
        }
    };
    key.ok_or(Failure::Invalid)
}
