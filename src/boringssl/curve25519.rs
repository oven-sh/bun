// Derived from WebKit. The copyright notices and the licenses are in src/webcrypto/lib.rs.

//! Ed25519 and X25519. A key or a signature of the wrong length is a failure.

use core::ffi::c_int;

use crate::{Secret, succeeded};

/// Of a public key, a seed and an X25519 private key.
pub const KEY_LEN: usize = 32;
type Bytes32 = [u8; KEY_LEN];
type Bytes64 = [u8; 2 * KEY_LEN];

unsafe extern "C" {
    safe fn ED25519_keypair_from_seed(public: &mut Bytes32, private: &mut Bytes64, seed: &Bytes32);
    fn ED25519_sign(out: &mut Bytes64, message: *const u8, len: usize, private: &Bytes64) -> c_int;
    fn ED25519_verify(
        message: *const u8,
        len: usize,
        signature: &Bytes64,
        public: &Bytes32,
    ) -> c_int;
    safe fn X25519_keypair(public: &mut Bytes32, private: &mut Bytes32);
    safe fn X25519_public_from_private(public: &mut Bytes32, private: &Bytes32);
    safe fn X25519(out: &mut Bytes32, private: &Bytes32, peer: &Bytes32) -> c_int;
}

/// The seed and then the public key.
pub fn ed25519_pair_from_seed(seed: &[u8]) -> Option<Secret> {
    let mut pair = Secret::try_zeroed(2 * KEY_LEN)?;
    ED25519_keypair_from_seed(&mut [0; _], pair.as_mut_array()?, seed.as_array()?);
    Some(pair)
}

pub fn ed25519_sign(pair: &[u8], message: &[u8]) -> Option<Bytes64> {
    let (pair, mut signature) = (pair.as_array()?, [0; _]);
    // SAFETY: a slice.
    succeeded(unsafe { ED25519_sign(&mut signature, message.as_ptr(), message.len(), pair) })?;
    Some(signature)
}

pub fn ed25519_verify(public: &[u8], signature: &[u8], message: &[u8]) -> bool {
    let (Some(public), Some(signature)) = (public.as_array(), signature.as_array()) else {
        return false;
    };
    // SAFETY: a slice.
    unsafe { ED25519_verify(message.as_ptr(), message.len(), signature, public) == 1 }
}

/// <https://w3c.github.io/webcrypto/#ed25519-operations-verify>, steps 2 and 3.
pub fn starts_with_point_of_small_order(bytes: &[u8]) -> bool {
    const fn y(low: u8, middle: u8) -> [u8; KEY_LEN] {
        let mut y = [middle; KEY_LEN];
        (y[0], y[KEY_LEN - 1]) = (low, middle & 0x7f);
        y
    }
    /// 0, 1, p - 1, p, p + 1 and the two of order 8.
    const COORDINATES: [[u8; KEY_LEN]; 7] = [
        y(0, 0),
        y(1, 0),
        y(0xec, 0xff),
        y(0xed, 0xff),
        y(0xee, 0xff),
        *b"\xc7\x17\x6a\x70\x3d\x4d\xd8\x4f\xba\x3c\x0b\x76\x0d\x10\x67\x0f\x2a\x20\x53\xfa\x2c\x39\xcc\xc6\x4e\xc7\xfd\x77\x92\xac\x03\x7a",
        *b"\x26\xe8\x95\x8f\xc2\xb2\x27\xb0\x45\xc3\xf4\x89\xf2\xef\x98\xf0\xd5\xdf\xac\x05\xd3\xc6\x33\x39\xb1\x38\x02\x88\x6d\x53\xfc\x05",
    ];
    let Some(&(mut point)): Option<&Bytes32> = bytes.first_chunk() else {
        return false;
    };
    // The sign of x.
    point[KEY_LEN - 1] &= 0x7f;
    COORDINATES.contains(&point)
}

/// The private key and then the public key.
pub fn x25519_generate_pair() -> Option<Secret> {
    let mut pair = Secret::try_zeroed(2 * KEY_LEN)?;
    let (private, public) = pair.split_first_chunk_mut()?;
    X25519_keypair(public.as_mut_array()?, private);
    Some(pair)
}

pub fn x25519_public(private: &[u8]) -> Option<Bytes32> {
    let mut public = [0; _];
    X25519_public_from_private(&mut public, private.as_array()?);
    Some(public)
}

/// Fails if the result is zero: RFC 7748, 6.1.
pub fn x25519(private: &[u8], peer: &[u8]) -> Option<Secret> {
    let mut shared = Secret::try_zeroed(KEY_LEN)?;
    succeeded(X25519(
        shared.as_mut_array()?,
        private.as_array()?,
        peer.as_array()?,
    ))?;
    Some(shared)
}
