//! Key pair generation.

use core::ffi::c_int;

use bun_boringssl::pkey::PKey;
use bun_boringssl_sys::{
    ERR_LIB_EVP, EVP_PKEY_EC, EVP_PKEY_RSA, EVP_R_UNSUPPORTED_ALGORITHM, EcParamEncoding,
    KeyGenerator, OwnedBignum, OwnedDh, RSA_F4, put_error,
};

use crate::key::AsymmetricKeyType;

pub enum KeyPairParams {
    Rsa {
        modulus_bits: c_int,
        exponent: u32,
    },
    Ec {
        nid: c_int,
        param_encoding: EcParamEncoding,
    },
    Dh {
        prime: OwnedBignum,
        generator: u64,
    },
    Named(AsymmetricKeyType),
    /// What OpenSSL can generate, and BoringSSL cannot. Fails when generating, so that the error reaches the callback.
    Unsupported,
}

impl KeyPairParams {
    pub fn generate(self) -> Option<PKey> {
        let key = match self {
            Self::Rsa {
                modulus_bits,
                exponent,
            } => {
                let mut keygen = KeyGenerator::new(EVP_PKEY_RSA)?;
                if !keygen.set_rsa_keygen_bits(modulus_bits) {
                    return None;
                }
                // `RSA_F4` is BoringSSL's default.
                if exponent != RSA_F4
                    && !keygen.set_rsa_keygen_pubexp(OwnedBignum::from_u64(exponent.into())?)
                {
                    return None;
                }
                keygen.generate()
            }
            Self::Ec {
                nid,
                param_encoding,
            } => {
                let mut keygen = KeyGenerator::new(EVP_PKEY_EC)?;
                (keygen.set_ec_parameters(nid, param_encoding)).then(|| keygen.generate())?
            }
            Self::Dh { prime, generator } => {
                let parameters = OwnedDh::new(prime, OwnedBignum::from_u64(generator)?)?;
                KeyGenerator::from_dh_parameters(parameters)?.generate()
            }
            Self::Named(key_type) => KeyGenerator::new(key_type.kind() as c_int)?.generate(),
            Self::Unsupported => {
                put_error(ERR_LIB_EVP, EVP_R_UNSUPPORTED_ALGORITHM);
                None
            }
        };
        key.map(PKey::from)
    }
}
