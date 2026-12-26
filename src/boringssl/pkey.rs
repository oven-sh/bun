// Derived from WebKit. The copyright notices and the licenses are in src/webcrypto/lib.rs.

//! Asymmetric keys. An operation on a key of another kind fails.

use core::ffi::{c_int, c_long, c_uint, c_void};
use core::mem::MaybeUninit;
use core::ptr::{null, null_mut};

use bun_boringssl_sys::{EVP_MD, EVP_PKEY_CTX, RSA, RSA_PKCS1_OAEP_PADDING, RSA_free};

use crate::cipher::Direction;
use crate::{Secret, succeeded};

const RSA_PKCS1_PADDING: c_int = 1;
const RSA_PKCS1_PSS_PADDING: c_int = 6;
const OPENSSL_RSA_MAX_MODULUS_BITS: c_uint = 16384;
const POINT_CONVERSION_UNCOMPRESSED: c_int = 4;
const EC_PKEY_NO_PUBKEY: c_uint = 2;

bun_opaque::opaque_handle! {
    pub struct EvpPkey;
    struct EvpPkeyAlg;
    struct EvpMdCtx;
    struct RawPkcs8;
    pub struct Bignum;
    struct BnCtx;
    struct RawEcKey;
    struct EcGroup;
    struct RawEcPoint;
    /// Nothing makes one, so an `Option<&Unused>` is null.
    struct Unused;
}

bun_opaque::owned_handle! {
    pub PKey(EvpPkey) => EVP_PKEY_free;
    Context(EVP_PKEY_CTX) => EVP_PKEY_CTX_free;
    MessageContext(EvpMdCtx) => EVP_MD_CTX_free;
    Pkcs8(RawPkcs8) => PKCS8_PRIV_KEY_INFO_free;
    Number(Bignum) => BN_free;
    NumberContext(BnCtx) => BN_CTX_free;
    Rsa(RSA) => RSA_free;
    EcKey(RawEcKey) => EC_KEY_free;
    EcPoint(RawEcPoint) => EC_POINT_free;
}

// SAFETY: its count of references is atomic.
unsafe impl Send for PKey {}
// SAFETY: once it is made, only what evp.h calls non-mutating is called on it.
unsafe impl Sync for PKey {}

/// `CBS`. CryptoKeyBinding.cpp asserts the layout of it and of `CBB`.
#[repr(C)]
struct Cbs {
    data: *const u8,
    len: usize,
}
type Cbb = MaybeUninit<[usize; 6]>;

unsafe extern "C" {
    fn OPENSSL_memdup(data: *const u8, len: usize) -> *mut u8;
    fn OPENSSL_free(data: *mut u8);
    fn CBB_init(cbb: *mut Cbb, capacity: usize) -> c_int;
    fn CBB_data(cbb: *const Cbb) -> *const u8;
    fn CBB_len(cbb: *const Cbb) -> usize;
    fn CBB_cleanup(cbb: *mut Cbb);

    safe fn BN_new() -> Option<Number>;
    fn BN_free(number: *mut Bignum);
    fn BN_bin2bn(bytes: *const u8, len: usize, out: *mut Bignum) -> Option<Number>;
    fn BN_bn2bin_padded(out: *mut u8, len: usize, number: &Bignum) -> c_int;
    safe fn BN_num_bits(number: &Bignum) -> c_uint;
    safe fn BN_cmp(a: &Bignum, b: &Bignum) -> c_int;
    fn BN_mul(out: &Bignum, a: &Bignum, b: &Bignum, ctx: &BnCtx) -> c_int;
    safe fn BN_CTX_new() -> Option<NumberContext>;
    fn BN_CTX_free(ctx: *mut BnCtx);

    safe fn EVP_PKEY_new() -> Option<PKey>;
    fn EVP_PKEY_free(key: *mut EvpPkey);
    safe fn EVP_PKEY_dup_ref(key: &EvpPkey) -> PKey;
    safe fn EVP_PKEY_copy_public(key: &EvpPkey) -> Option<PKey>;
    safe fn EVP_PKEY_id(key: &EvpPkey) -> c_int;
    safe fn EVP_PKEY_size(key: &EvpPkey) -> c_int;
    safe fn EVP_pkey_ed25519() -> &'static EvpPkeyAlg;
    safe fn EVP_pkey_x25519() -> &'static EvpPkeyAlg;
    safe fn EVP_pkey_ml_dsa_44() -> &'static EvpPkeyAlg;
    safe fn EVP_pkey_ml_dsa_65() -> &'static EvpPkeyAlg;
    safe fn EVP_pkey_ml_dsa_87() -> &'static EvpPkeyAlg;
    safe fn EVP_pkey_ml_kem_768() -> &'static EvpPkeyAlg;
    safe fn EVP_pkey_ml_kem_1024() -> &'static EvpPkeyAlg;
    safe fn EVP_PKEY_generate_from_alg(alg: &EvpPkeyAlg) -> Option<PKey>;
    fn EVP_PKEY_from_raw_public_key(alg: &EvpPkeyAlg, bytes: *const u8, len: usize)
    -> Option<PKey>;
    fn EVP_PKEY_from_raw_private_key(
        alg: &EvpPkeyAlg,
        bytes: *const u8,
        len: usize,
    ) -> Option<PKey>;
    fn EVP_PKEY_from_private_seed(alg: &EvpPkeyAlg, bytes: *const u8, len: usize) -> Option<PKey>;
    fn EVP_PKEY_get_raw_public_key(key: &EvpPkey, out: *mut u8, len: &mut usize) -> c_int;
    fn EVP_PKEY_get_raw_private_key(key: &EvpPkey, out: *mut u8, len: &mut usize) -> c_int;
    fn EVP_PKEY_get_private_seed(key: &EvpPkey, out: *mut u8, len: &mut usize) -> c_int;
    fn EVP_parse_public_key(input: &mut Cbs) -> Option<PKey>;
    fn EVP_parse_private_key(input: &mut Cbs) -> Option<PKey>;
    fn EVP_marshal_public_key(out: *mut Cbb, key: &EvpPkey) -> c_int;
    fn EVP_marshal_private_key(out: *mut Cbb, key: &EvpPkey) -> c_int;
    fn d2i_PKCS8_PRIV_KEY_INFO(
        out: *mut c_void,
        input: &mut *const u8,
        len: c_long,
    ) -> Option<Pkcs8>;
    fn PKCS8_PRIV_KEY_INFO_free(info: *mut RawPkcs8);
    safe fn EVP_PKCS82PKEY(info: &RawPkcs8) -> Option<PKey>;

    safe fn EVP_PKEY_CTX_new(key: &EvpPkey, engine: Option<&Unused>) -> Option<Context>;
    fn EVP_PKEY_CTX_free(ctx: *mut EVP_PKEY_CTX);
    safe fn EVP_PKEY_sign_init(ctx: &EVP_PKEY_CTX) -> c_int;
    safe fn EVP_PKEY_verify_init(ctx: &EVP_PKEY_CTX) -> c_int;
    safe fn EVP_PKEY_encrypt_init(ctx: &EVP_PKEY_CTX) -> c_int;
    safe fn EVP_PKEY_decrypt_init(ctx: &EVP_PKEY_CTX) -> c_int;
    safe fn EVP_PKEY_derive_init(ctx: &EVP_PKEY_CTX) -> c_int;
    safe fn EVP_PKEY_encapsulate_init(ctx: &EVP_PKEY_CTX, params: Option<&Unused>) -> c_int;
    safe fn EVP_PKEY_decapsulate_init(ctx: &EVP_PKEY_CTX, params: Option<&Unused>) -> c_int;
    safe fn EVP_PKEY_derive_set_peer(ctx: &EVP_PKEY_CTX, peer: &EvpPkey) -> c_int;
    safe fn EVP_PKEY_CTX_set_rsa_padding(ctx: &EVP_PKEY_CTX, padding: c_int) -> c_int;
    safe fn EVP_PKEY_CTX_set_rsa_pss_saltlen(ctx: &EVP_PKEY_CTX, len: c_int) -> c_int;
    safe fn EVP_PKEY_CTX_set_signature_md(ctx: &EVP_PKEY_CTX, md: &'static EVP_MD) -> c_int;
    safe fn EVP_PKEY_CTX_set_rsa_mgf1_md(ctx: &EVP_PKEY_CTX, md: &'static EVP_MD) -> c_int;
    safe fn EVP_PKEY_CTX_set_rsa_oaep_md(ctx: &EVP_PKEY_CTX, md: &'static EVP_MD) -> c_int;
    fn EVP_PKEY_CTX_set0_rsa_oaep_label(ctx: &EVP_PKEY_CTX, label: *mut u8, len: usize) -> c_int;
    fn EVP_PKEY_CTX_set1_signature_context_string(
        ctx: *mut EVP_PKEY_CTX,
        context: *const u8,
        len: usize,
    ) -> c_int;
    fn EVP_PKEY_sign(
        ctx: &EVP_PKEY_CTX,
        out: *mut u8,
        out_len: &mut usize,
        input: *const u8,
        len: usize,
    ) -> c_int;
    fn EVP_PKEY_encrypt(
        ctx: &EVP_PKEY_CTX,
        out: *mut u8,
        out_len: &mut usize,
        input: *const u8,
        len: usize,
    ) -> c_int;
    fn EVP_PKEY_decrypt(
        ctx: &EVP_PKEY_CTX,
        out: *mut u8,
        out_len: &mut usize,
        input: *const u8,
        len: usize,
    ) -> c_int;
    fn EVP_PKEY_decapsulate(
        ctx: &EVP_PKEY_CTX,
        out: *mut u8,
        out_len: &mut usize,
        input: *const u8,
        len: usize,
    ) -> c_int;
    fn EVP_PKEY_verify(
        ctx: &EVP_PKEY_CTX,
        signature: *const u8,
        signature_len: usize,
        digest: *const u8,
        digest_len: usize,
    ) -> c_int;
    fn EVP_PKEY_derive(ctx: &EVP_PKEY_CTX, out: *mut u8, out_len: &mut usize) -> c_int;
    fn EVP_PKEY_encapsulate(
        ctx: &EVP_PKEY_CTX,
        ciphertext: *mut u8,
        ciphertext_len: &mut usize,
        secret: *mut u8,
        secret_len: &mut usize,
    ) -> c_int;

    safe fn EVP_MD_CTX_new() -> Option<MessageContext>;
    fn EVP_MD_CTX_free(ctx: *mut EvpMdCtx);
    fn EVP_DigestSignInit(
        ctx: &EvpMdCtx,
        inner: &mut *mut EVP_PKEY_CTX,
        md: *const EVP_MD,
        engine: *mut c_void,
        key: &EvpPkey,
    ) -> c_int;
    fn EVP_DigestVerifyInit(
        ctx: &EvpMdCtx,
        inner: &mut *mut EVP_PKEY_CTX,
        md: *const EVP_MD,
        engine: *mut c_void,
        key: &EvpPkey,
    ) -> c_int;
    fn EVP_DigestSign(
        ctx: &EvpMdCtx,
        out: *mut u8,
        out_len: &mut usize,
        message: *const u8,
        len: usize,
    ) -> c_int;
    fn EVP_DigestVerify(
        ctx: &EvpMdCtx,
        signature: *const u8,
        signature_len: usize,
        message: *const u8,
        len: usize,
    ) -> c_int;

    safe fn RSA_new() -> Option<Rsa>;
    fn RSA_generate_key_ex(rsa: &RSA, bits: c_int, e: &Bignum, callback: Option<&Unused>) -> c_int;
    // They own the numbers unless one that they need is null, which these types rule out.
    fn RSA_set0_key(rsa: &RSA, n: Number, e: Number, d: Option<Number>) -> c_int;
    fn RSA_set0_factors(rsa: &RSA, p: Number, q: Number) -> c_int;
    fn RSA_set0_crt_params(rsa: &RSA, dp: Number, dq: Number, qi: Number) -> c_int;
    safe fn RSA_get0_n(rsa: &RSA) -> Option<&Bignum>;
    safe fn RSA_get0_e(rsa: &RSA) -> Option<&Bignum>;
    safe fn RSA_get0_d(rsa: &RSA) -> Option<&Bignum>;
    safe fn RSA_get0_p(rsa: &RSA) -> Option<&Bignum>;
    safe fn RSA_get0_q(rsa: &RSA) -> Option<&Bignum>;
    safe fn RSA_get0_dmp1(rsa: &RSA) -> Option<&Bignum>;
    safe fn RSA_get0_dmq1(rsa: &RSA) -> Option<&Bignum>;
    safe fn RSA_get0_iqmp(rsa: &RSA) -> Option<&Bignum>;
    fn EVP_PKEY_set1_RSA(key: &EvpPkey, rsa: &RSA) -> c_int;
    safe fn EVP_PKEY_get0_RSA(key: &EvpPkey) -> Option<&RSA>;

    safe fn EC_KEY_new_by_curve_name(curve: Curve) -> Option<EcKey>;
    safe fn EC_KEY_dup(key: &RawEcKey) -> Option<EcKey>;
    fn EC_KEY_free(key: *mut RawEcKey);
    fn EC_KEY_generate_key(key: &RawEcKey) -> c_int;
    safe fn EC_KEY_check_key(key: &RawEcKey) -> c_int;
    safe fn EC_KEY_get0_group(key: &RawEcKey) -> Option<&EcGroup>;
    safe fn EC_KEY_get0_public_key(key: &RawEcKey) -> Option<&RawEcPoint>;
    safe fn EC_KEY_get0_private_key(key: &RawEcKey) -> Option<&Bignum>;
    fn EC_KEY_set_public_key(key: &RawEcKey, point: &RawEcPoint) -> c_int;
    fn EC_KEY_set_private_key(key: &RawEcKey, scalar: &Bignum) -> c_int;
    safe fn EC_KEY_get_enc_flags(key: &RawEcKey) -> c_uint;
    fn EC_KEY_set_enc_flags(key: &RawEcKey, flags: c_uint);
    fn EC_KEY_set_conv_form(key: &RawEcKey, form: c_int);
    fn EC_KEY_oct2key(key: &RawEcKey, point: *const u8, len: usize, ctx: Option<&BnCtx>) -> c_int;
    safe fn EC_GROUP_get_curve_name(group: &EcGroup) -> c_int;
    safe fn EC_POINT_new(group: &EcGroup) -> Option<EcPoint>;
    fn EC_POINT_free(point: *mut RawEcPoint);
    fn EC_POINT_set_affine_coordinates_GFp(
        group: &EcGroup,
        point: &RawEcPoint,
        x: &Bignum,
        y: &Bignum,
        ctx: Option<&BnCtx>,
    ) -> c_int;
    fn EC_POINT_point2oct(
        group: &EcGroup,
        point: &RawEcPoint,
        form: c_int,
        out: *mut u8,
        max_out: usize,
        ctx: Option<&BnCtx>,
    ) -> usize;
    safe fn ECDSA_size_p1363(key: &RawEcKey) -> usize;
    fn ECDSA_sign_p1363(
        digest: *const u8,
        digest_len: usize,
        out: *mut u8,
        out_len: &mut usize,
        max_out: usize,
        key: &RawEcKey,
    ) -> c_int;
    fn ECDSA_verify_p1363(
        digest: *const u8,
        digest_len: usize,
        signature: *const u8,
        signature_len: usize,
        key: &RawEcKey,
    ) -> c_int;
    fn EVP_PKEY_set1_EC_KEY(key: &EvpPkey, ec: &RawEcKey) -> c_int;
    safe fn EVP_PKEY_get0_EC_KEY(key: &EvpPkey) -> Option<&RawEcKey>;
}

/// By NID.
#[repr(i32)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Rsa = 6,
    Ec = 408,
    X25519 = 948,
    Ed25519 = 949,
    MlDsa44 = 967,
    MlDsa65 = 968,
    MlDsa87 = 969,
    MlKem768 = 970,
    MlKem1024 = 966,
}

impl Kind {
    /// `None` for those that have parameters.
    fn alg(self) -> Option<&'static EvpPkeyAlg> {
        Some(match self {
            Self::Rsa | Self::Ec => return None,
            Self::X25519 => EVP_pkey_x25519(),
            Self::Ed25519 => EVP_pkey_ed25519(),
            Self::MlDsa44 => EVP_pkey_ml_dsa_44(),
            Self::MlDsa65 => EVP_pkey_ml_dsa_65(),
            Self::MlDsa87 => EVP_pkey_ml_dsa_87(),
            Self::MlKem768 => EVP_pkey_ml_kem_768(),
            Self::MlKem1024 => EVP_pkey_ml_kem_1024(),
        })
    }
}

/// By NID.
#[repr(i32)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Curve {
    P256 = 415,
    P384 = 715,
    P521 = 716,
}

impl Curve {
    pub const ALL: [Self; 3] = [Self::P256, Self::P384, Self::P521];

    pub fn name(self) -> &'static str {
        match self {
            Self::P256 => "P-256",
            Self::P384 => "P-384",
            Self::P521 => "P-521",
        }
    }

    /// Of a coordinate and of a scalar.
    pub fn byte_len(self) -> usize {
        match self {
            Self::P256 => 32,
            Self::P384 => 48,
            Self::P521 => 66,
        }
    }
}

/// `SubjectPublicKeyInfo` or `PrivateKeyInfo`.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Der {
    Spki,
    Pkcs8,
}

#[derive(Clone, Copy)]
pub enum Raw {
    Public,
    Private,
    Seed,
}

/// What becomes of bytes after the key.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Trailing {
    Refuse,
    Ignore,
}

#[derive(Clone, Copy)]
pub enum RsaPadding {
    Pkcs1,
    Pss { salt_len: u32 },
}

impl RsaPadding {
    /// Then an operation with it fails.
    pub fn is_salt_too_long(self) -> bool {
        matches!(self, Self::Pss { salt_len } if c_int::try_from(salt_len).is_err())
    }
}

pub struct RsaPrivate<T> {
    pub d: T,
    pub p: T,
    pub q: T,
    pub dp: T,
    pub dq: T,
    pub qi: T,
}

impl<T> RsaPrivate<T> {
    pub fn try_map<U>(&self, f: impl Fn(&T) -> Option<U>) -> Option<RsaPrivate<U>> {
        Some(RsaPrivate {
            d: f(&self.d)?,
            p: f(&self.p)?,
            q: f(&self.q)?,
            dp: f(&self.dp)?,
            dq: f(&self.dq)?,
            qi: f(&self.qi)?,
        })
    }
}

pub struct Encapsulated {
    pub shared_key: Secret,
    pub ciphertext: Secret,
}

#[derive(Clone, Copy)]
enum Role {
    Signer,
    Verifier,
}

impl Number {
    fn new(big_endian: &[u8]) -> Option<Self> {
        // SAFETY: a slice.
        unsafe { BN_bin2bn(big_endian.as_ptr(), big_endian.len(), null_mut()) }
    }
}

impl Bignum {
    pub fn bits(&self) -> u32 {
        BN_num_bits(self)
    }

    fn byte_len(&self) -> usize {
        self.bits().div_ceil(8) as usize
    }

    /// Big-endian. Zero has no bytes.
    pub fn to_bytes(&self) -> Option<Secret> {
        self.to_padded_bytes(self.byte_len())
    }

    pub fn to_padded_bytes(&self, len: usize) -> Option<Secret> {
        let mut out = Secret::try_zeroed(len)?;
        // SAFETY: a slice.
        succeeded(unsafe { BN_bn2bin_padded(out.as_mut_ptr(), len, self) })?;
        Some(out)
    }

    fn is_modulus_of(&self, p: &Self, q: &Self) -> Option<bool> {
        // The limits bound the time that the multiplication takes.
        if self.bits() > OPENSSL_RSA_MAX_MODULUS_BITS || p.bits().max(q.bits()) > self.bits() {
            return Some(false);
        }
        let (product, ctx) = (BN_new()?, BN_CTX_new()?);
        // SAFETY: nothing else refers to `product`.
        succeeded(unsafe { BN_mul(&product, p, q, &ctx) })?;
        Some(BN_cmp(&product, self) == 0)
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__RSA__isModulusOf(n: &Bignum, p: &Bignum, q: &Bignum) -> bool {
    n.is_modulus_of(p, q) == Some(true)
}

/// `write` gets null, for which it stores how much room it needs, and then that much room and its length.
fn measure_then_write(write: impl Fn(*mut u8, &mut usize) -> c_int) -> Option<Secret> {
    let mut len = 0;
    succeeded(write(null_mut(), &mut len))?;
    let mut out = Secret::try_zeroed(len)?;
    // An RSA key whose modulus is 0 can be imported, and its every output is empty.
    if len != 0 {
        succeeded(write(out.as_mut_ptr(), &mut len))?;
    }
    Some(out.truncated(len))
}

impl Clone for PKey {
    fn clone(&self) -> Self {
        EVP_PKEY_dup_ref(self)
    }
}

impl PKey {
    pub fn is(&self, kind: Kind) -> bool {
        EVP_PKEY_id(self) == kind as c_int
    }

    /// Of a signature or a ciphertext.
    pub fn max_output_len(&self) -> usize {
        EVP_PKEY_size(self).try_into().unwrap_or(0)
    }

    pub fn generate(kind: Kind) -> Option<Self> {
        EVP_PKEY_generate_from_alg(kind.alg()?)
    }

    pub fn to_public(&self) -> Option<Self> {
        EVP_PKEY_copy_public(self)
    }

    pub fn from_raw(kind: Kind, part: Raw, bytes: &[u8]) -> Option<Self> {
        let import = match part {
            Raw::Public => EVP_PKEY_from_raw_public_key,
            Raw::Private => EVP_PKEY_from_raw_private_key,
            Raw::Seed => EVP_PKEY_from_private_seed,
        };
        // SAFETY: a slice.
        unsafe { import(kind.alg()?, bytes.as_ptr(), bytes.len()) }
    }

    pub fn to_raw(&self, part: Raw) -> Option<Secret> {
        let export = match part {
            Raw::Public => EVP_PKEY_get_raw_public_key,
            Raw::Private => EVP_PKEY_get_raw_private_key,
            Raw::Seed => EVP_PKEY_get_private_seed,
        };
        // SAFETY: see `measure_then_write`.
        measure_then_write(|out, len| unsafe { export(self, out, len) })
    }

    pub fn from_der(format: Der, der: &[u8], trailing: Trailing) -> Option<Self> {
        let parse = match format {
            Der::Spki => EVP_parse_public_key,
            Der::Pkcs8 => EVP_parse_private_key,
        };
        let mut input = Cbs {
            data: der.as_ptr(),
            len: der.len(),
        };
        // SAFETY: a slice.
        let key = unsafe { parse(&mut input) }?;
        (trailing == Trailing::Ignore || input.len == 0).then_some(key)
    }

    /// By way of `PKCS8_PRIV_KEY_INFO`, which does not take the same inputs as [`from_der`](Self::from_der): it parses the attributes.
    pub fn from_pkcs8_info(der: &[u8], trailing: Trailing) -> Option<Self> {
        let (mut next, len) = (der.as_ptr(), der.len().try_into().ok()?);
        // SAFETY: a slice.
        let info = unsafe { d2i_PKCS8_PRIV_KEY_INFO(null_mut(), &mut next, len) }?;
        if trailing == Trailing::Refuse && next != der.as_ptr_range().end {
            return None;
        }
        EVP_PKCS82PKEY(&info)
    }

    pub fn to_der(&self, format: Der) -> Option<Secret> {
        let marshal = match format {
            Der::Spki => EVP_marshal_public_key,
            Der::Pkcs8 => EVP_marshal_private_key,
        };
        let mut storage = Cbb::uninit();
        let cbb = &raw mut storage;
        // SAFETY: it is used between `CBB_init` and `CBB_cleanup`, and `marshal` flushes it if it succeeds.
        unsafe {
            succeeded(CBB_init(cbb, 256))?;
            let der = succeeded(marshal(cbb, self))
                .and_then(|()| Secret::try_copy(bun_core::ffi::slice(CBB_data(cbb), CBB_len(cbb))));
            CBB_cleanup(cbb);
            der
        }
    }

    fn context(&self, init: impl FnOnce(&EVP_PKEY_CTX) -> c_int) -> Option<Context> {
        EVP_PKEY_CTX_new(self, None).filter(|it| init(it) == 1)
    }

    // ── RSA ──

    fn of_rsa(rsa: &Rsa) -> Option<Self> {
        // SAFETY: nothing else refers to the new key.
        EVP_PKEY_new().filter(|it| unsafe { EVP_PKEY_set1_RSA(it, rsa) } == 1)
    }

    pub fn generate_rsa(bits: u32, exponent: u32) -> Option<Self> {
        let (rsa, exponent) = (RSA_new()?, Number::new(&exponent.to_be_bytes())?);
        // SAFETY: nothing else refers to the new key.
        succeeded(unsafe { RSA_generate_key_ex(&rsa, bits.try_into().ok()?, &exponent, None) })?;
        Self::of_rsa(&rsa)
    }

    /// No number may be without bytes, and `n` has to be `p * q`. The rest is checked when the key is used.
    pub fn from_rsa_numbers(
        n: &[u8],
        e: &[u8],
        private: Option<&RsaPrivate<Secret>>,
    ) -> Option<Self> {
        let number = |bytes: &[u8]| Number::new(bytes).filter(|_| !bytes.is_empty());
        let (rsa, n, e) = (RSA_new()?, number(n)?, number(e)?);
        let Some(private) = private else {
            // SAFETY: nothing else refers to the new key.
            succeeded(unsafe { RSA_set0_key(&rsa, n, e, None) })?;
            return Self::of_rsa(&rsa);
        };
        let it = private.try_map(|it| number(it))?;
        if !n.is_modulus_of(&it.p, &it.q)? {
            return None;
        }
        // SAFETY: nothing else refers to the new key.
        unsafe {
            succeeded(RSA_set0_key(&rsa, n, e, Some(it.d)))?;
            succeeded(RSA_set0_factors(&rsa, it.p, it.q))?;
            succeeded(RSA_set0_crt_params(&rsa, it.dp, it.dq, it.qi))?;
        }
        Self::of_rsa(&rsa)
    }

    pub fn rsa_modulus(&self) -> Option<&Bignum> {
        RSA_get0_n(EVP_PKEY_get0_RSA(self)?)
    }

    pub fn rsa_exponent(&self) -> Option<&Bignum> {
        RSA_get0_e(EVP_PKEY_get0_RSA(self)?)
    }

    pub fn rsa_private_numbers(&self) -> Option<RsaPrivate<Secret>> {
        let rsa = EVP_PKEY_get0_RSA(self)?;
        let numbers = RsaPrivate {
            d: RSA_get0_d(rsa)?,
            p: RSA_get0_p(rsa)?,
            q: RSA_get0_q(rsa)?,
            dp: RSA_get0_dmp1(rsa)?,
            dq: RSA_get0_dmq1(rsa)?,
            qi: RSA_get0_iqmp(rsa)?,
        };
        numbers.try_map(|it| it.to_bytes())
    }

    /// In bytes, of all of them together.
    pub fn rsa_numbers_len(&self) -> Option<usize> {
        let rsa = EVP_PKEY_get0_RSA(self)?;
        let numbers = [
            RSA_get0_n(rsa),
            RSA_get0_e(rsa),
            RSA_get0_d(rsa),
            RSA_get0_p(rsa),
            RSA_get0_q(rsa),
            RSA_get0_dmp1(rsa),
            RSA_get0_dmq1(rsa),
            RSA_get0_iqmp(rsa),
        ];
        Some(numbers.into_iter().flatten().map(Bignum::byte_len).sum())
    }

    fn rsa_signature_context(
        &self,
        role: Role,
        padding: RsaPadding,
        md: &'static EVP_MD,
    ) -> Option<Context> {
        let ctx = self.context(|it| match role {
            Role::Signer => EVP_PKEY_sign_init(it),
            Role::Verifier => EVP_PKEY_verify_init(it),
        })?;
        match padding {
            RsaPadding::Pkcs1 => succeeded(EVP_PKEY_CTX_set_rsa_padding(&ctx, RSA_PKCS1_PADDING))?,
            RsaPadding::Pss { salt_len } => {
                succeeded(EVP_PKEY_CTX_set_rsa_padding(&ctx, RSA_PKCS1_PSS_PADDING))?;
                // It must not wrap: -2 accepts a salt of any length.
                succeeded(EVP_PKEY_CTX_set_rsa_pss_saltlen(
                    &ctx,
                    salt_len.try_into().ok()?,
                ))?;
                succeeded(EVP_PKEY_CTX_set_rsa_mgf1_md(&ctx, md))?;
            }
        }
        succeeded(EVP_PKEY_CTX_set_signature_md(&ctx, md))?;
        Some(ctx)
    }

    pub fn rsa_sign(
        &self,
        padding: RsaPadding,
        md: &'static EVP_MD,
        digest: &[u8],
    ) -> Option<Secret> {
        let ctx = self.rsa_signature_context(Role::Signer, padding, md)?;
        // SAFETY: a slice, and see `measure_then_write`.
        measure_then_write(|out, len| unsafe {
            EVP_PKEY_sign(&ctx, out, len, digest.as_ptr(), digest.len())
        })
    }

    pub fn rsa_verify(
        &self,
        padding: RsaPadding,
        md: &'static EVP_MD,
        signature: &[u8],
        digest: &[u8],
    ) -> Option<bool> {
        let ctx = self.rsa_signature_context(Role::Verifier, padding, md)?;
        // SAFETY: slices.
        Some(unsafe {
            EVP_PKEY_verify(
                &ctx,
                signature.as_ptr(),
                signature.len(),
                digest.as_ptr(),
                digest.len(),
            ) == 1
        })
    }

    pub fn rsa_oaep(
        &self,
        direction: Direction,
        md: &'static EVP_MD,
        label: &[u8],
        input: &[u8],
    ) -> Option<Secret> {
        let ctx = self.context(|it| match direction {
            Direction::Encrypt => EVP_PKEY_encrypt_init(it),
            Direction::Decrypt => EVP_PKEY_decrypt_init(it),
        })?;
        succeeded(EVP_PKEY_CTX_set_rsa_padding(&ctx, RSA_PKCS1_OAEP_PADDING))?;
        succeeded(EVP_PKEY_CTX_set_rsa_oaep_md(&ctx, md))?;
        succeeded(EVP_PKEY_CTX_set_rsa_mgf1_md(&ctx, md))?;
        if !label.is_empty() {
            // SAFETY: a slice. `ctx` owns the copy if it takes it.
            unsafe {
                let copy = OPENSSL_memdup(label.as_ptr(), label.len());
                if copy.is_null() || EVP_PKEY_CTX_set0_rsa_oaep_label(&ctx, copy, label.len()) != 1
                {
                    OPENSSL_free(copy);
                    return None;
                }
            }
        }
        let apply = match direction {
            Direction::Encrypt => EVP_PKEY_encrypt,
            Direction::Decrypt => EVP_PKEY_decrypt,
        };
        // SAFETY: a slice, and see `measure_then_write`.
        measure_then_write(|out, len| unsafe { apply(&ctx, out, len, input.as_ptr(), input.len()) })
    }

    // ── EC ──

    fn of_ec(ec: &EcKey) -> Option<Self> {
        // SAFETY: nothing else refers to the new key.
        EVP_PKEY_new().filter(|it| unsafe { EVP_PKEY_set1_EC_KEY(it, ec) } == 1)
    }

    pub fn generate_ec(curve: Curve) -> Option<Self> {
        let ec = EC_KEY_new_by_curve_name(curve)?;
        // SAFETY: nothing else refers to the new key.
        succeeded(unsafe { EC_KEY_generate_key(&ec) })?;
        Self::of_ec(&ec)
    }

    /// SEC 1, 2.3.4.
    pub fn from_ec_point(curve: Curve, point: &[u8]) -> Option<Self> {
        let ec = EC_KEY_new_by_curve_name(curve)?;
        // SAFETY: a slice.
        succeeded(unsafe { EC_KEY_oct2key(&ec, point.as_ptr(), point.len(), None) })?;
        Self::of_ec(&ec).filter(Self::is_valid_ec_key)
    }

    pub fn from_ec_numbers(curve: Curve, x: &[u8], y: &[u8], d: Option<&[u8]>) -> Option<Self> {
        let ec = EC_KEY_new_by_curve_name(curve)?;
        let group = EC_KEY_get0_group(&ec)?;
        let (point, x, y) = (EC_POINT_new(group)?, Number::new(x)?, Number::new(y)?);
        // SAFETY: nothing else refers to `point`.
        succeeded(unsafe { EC_POINT_set_affine_coordinates_GFp(group, &point, &x, &y, None) })?;
        // SAFETY: of the new key only the group is borrowed, which they leave alone.
        unsafe {
            succeeded(EC_KEY_set_public_key(&ec, &point))?;
            if let Some(d) = d {
                succeeded(EC_KEY_set_private_key(&ec, &*Number::new(d)?))?;
            }
        }
        Self::of_ec(&ec).filter(Self::is_valid_ec_key)
    }

    /// The point is on the curve, and is that of the private key if there is one.
    pub fn is_valid_ec_key(&self) -> bool {
        EVP_PKEY_get0_EC_KEY(self).is_some_and(|it| EC_KEY_check_key(it) == 1)
    }

    pub fn ec_curve(&self) -> Option<Curve> {
        let nid = EC_GROUP_get_curve_name(EC_KEY_get0_group(EVP_PKEY_get0_EC_KEY(self)?)?);
        Curve::ALL.into_iter().find(|&it| it as c_int == nid)
    }

    /// Uncompressed: 4, x and y.
    pub fn ec_point(&self) -> Option<Secret> {
        let ec = EVP_PKEY_get0_EC_KEY(self)?;
        let (group, point) = (EC_KEY_get0_group(ec)?, EC_KEY_get0_public_key(ec)?);
        let len = 1 + 2 * self.ec_curve()?.byte_len();
        let mut out = Secret::try_zeroed(len)?;
        // SAFETY: a slice.
        let written = unsafe {
            EC_POINT_point2oct(
                group,
                point,
                POINT_CONVERSION_UNCOMPRESSED,
                out.as_mut_ptr(),
                len,
                None,
            )
        };
        (written == len).then_some(out)
    }

    pub fn ec_scalar(&self) -> Option<&Bignum> {
        EC_KEY_get0_private_key(EVP_PKEY_get0_EC_KEY(self)?)
    }

    /// With the point, uncompressed. [`to_der`](Self::to_der) has it, or not, as it was when the key was parsed.
    pub fn to_complete_ec_pkcs8(&self) -> Option<Secret> {
        let ec = EC_KEY_dup(EVP_PKEY_get0_EC_KEY(self)?)?;
        // SAFETY: nothing else refers to the new key.
        unsafe {
            EC_KEY_set_enc_flags(&ec, EC_KEY_get_enc_flags(&ec) & !EC_PKEY_NO_PUBKEY);
            EC_KEY_set_conv_form(&ec, POINT_CONVERSION_UNCOMPRESSED);
        }
        Self::of_ec(&ec)?.to_der(Der::Pkcs8)
    }

    /// `r` and `s`, of a fixed length each.
    pub fn ecdsa_sign(&self, digest: &[u8]) -> Option<Secret> {
        let ec = EVP_PKEY_get0_EC_KEY(self)?;
        let (room, mut len) = (ECDSA_size_p1363(ec), 0);
        let mut out = Secret::try_zeroed(room)?;
        // SAFETY: slices.
        succeeded(unsafe {
            ECDSA_sign_p1363(
                digest.as_ptr(),
                digest.len(),
                out.as_mut_ptr(),
                &mut len,
                room,
                ec,
            )
        })?;
        Some(out.truncated(len))
    }

    pub fn ecdsa_verify(&self, signature: &[u8], digest: &[u8]) -> Option<bool> {
        let ec = EVP_PKEY_get0_EC_KEY(self)?;
        // SAFETY: slices.
        Some(unsafe {
            ECDSA_verify_p1363(
                digest.as_ptr(),
                digest.len(),
                signature.as_ptr(),
                signature.len(),
                ec,
            ) == 1
        })
    }

    pub fn derive(&self, peer: &Self) -> Option<Secret> {
        #[expect(clippy::redundant_closure, reason = "a C function is no `FnOnce`")]
        let ctx = self.context(|it| EVP_PKEY_derive_init(it))?;
        succeeded(EVP_PKEY_derive_set_peer(&ctx, peer))?;
        // SAFETY: see `measure_then_write`.
        measure_then_write(|out, len| unsafe { EVP_PKEY_derive(&ctx, out, len) })
    }

    // ── ML-DSA and ML-KEM ──

    fn message_context(&self, role: Role, context: &[u8]) -> Option<MessageContext> {
        let init = match role {
            Role::Signer => EVP_DigestSignInit,
            Role::Verifier => EVP_DigestVerifyInit,
        };
        let (ctx, mut inner) = (EVP_MD_CTX_new()?, null_mut());
        // SAFETY: a slice. `ctx` owns `inner`, which holds a reference to the key.
        unsafe {
            succeeded(init(&ctx, &mut inner, null(), null_mut(), self))?;
            if !context.is_empty() {
                succeeded(EVP_PKEY_CTX_set1_signature_context_string(
                    inner,
                    context.as_ptr(),
                    context.len(),
                ))?;
            }
        }
        Some(ctx)
    }

    pub fn sign_message(&self, context: &[u8], message: &[u8]) -> Option<Secret> {
        let ctx = self.message_context(Role::Signer, context)?;
        // SAFETY: a slice, and see `measure_then_write`.
        measure_then_write(|out, len| unsafe {
            EVP_DigestSign(&ctx, out, len, message.as_ptr(), message.len())
        })
    }

    pub fn verify_message(&self, context: &[u8], signature: &[u8], message: &[u8]) -> Option<bool> {
        let ctx = self.message_context(Role::Verifier, context)?;
        // SAFETY: slices.
        Some(unsafe {
            EVP_DigestVerify(
                &ctx,
                signature.as_ptr(),
                signature.len(),
                message.as_ptr(),
                message.len(),
            ) == 1
        })
    }

    pub fn encapsulate(&self) -> Option<Encapsulated> {
        let ctx = self.context(|it| EVP_PKEY_encapsulate_init(it, None))?;
        let (mut text_len, mut key_len) = (0, 0);
        // SAFETY: null asks for the lengths.
        succeeded(unsafe {
            EVP_PKEY_encapsulate(&ctx, null_mut(), &mut text_len, null_mut(), &mut key_len)
        })?;
        let (mut text, mut key) = (Secret::try_zeroed(text_len)?, Secret::try_zeroed(key_len)?);
        // SAFETY: slices.
        succeeded(unsafe {
            EVP_PKEY_encapsulate(
                &ctx,
                text.as_mut_ptr(),
                &mut text_len,
                key.as_mut_ptr(),
                &mut key_len,
            )
        })?;
        Some(Encapsulated {
            shared_key: key.truncated(key_len),
            ciphertext: text.truncated(text_len),
        })
    }

    pub fn decapsulate(&self, ciphertext: &[u8]) -> Option<Secret> {
        let ctx = self.context(|it| EVP_PKEY_decapsulate_init(it, None))?;
        // SAFETY: a slice, and see `measure_then_write`.
        measure_then_write(|out, len| unsafe {
            EVP_PKEY_decapsulate(&ctx, out, len, ciphertext.as_ptr(), ciphertext.len())
        })
    }
}
