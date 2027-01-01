//! What `static_tier/natives/StaticCrypto.cpp` needs of Bun's libraries. None of it uses the engine.

use core::ffi::c_void;

use bun_core::ffi::FfiSlice;
use bun_jsc::uuid::{self, TimestampSource, UUID, UUID5, UUID7};

use crate::api::csrf_jsc;
use crate::crypto::evp::{self, AlgorithmExt};
use crate::crypto::password_object::{Algorithm, AlgorithmValue, Argon2Params, PasswordObject};
use crate::node::crypto::Argon2;

/// Takes the bytes of a result.
#[repr(C)]
struct Answer {
    bytes: *mut c_void,
    append: extern "C" fn(*mut c_void, FfiSlice<'_>),
}

impl Answer {
    fn give(&self, bytes: &[u8]) {
        (self.append)(self.bytes, FfiSlice::new(bytes));
    }
}

#[repr(u8)]
enum Verdict {
    No,
    Yes,
    Failure,
}

impl From<bool> for Verdict {
    fn from(is_valid: bool) -> Self {
        if is_valid { Self::Yes } else { Self::No }
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__lookUpThreadCount() -> u32 {
    bun_core::get_thread_count().into()
}

/// The allocator calls this, so it must not allocate.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__isInPoolOfEngine() -> bool {
    !bun_threading::thread_pool::Thread::current().is_null()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__hasherNamed(name: FfiSlice<'_>, answer: &Answer) {
    if let Some(algorithm) = evp::lookup_ignore_case(name.as_slice()) {
        answer.give(algorithm.tag_cstr().to_bytes());
    }
}

#[repr(C)]
struct Argon2Costs {
    parallelism: u32,
    tag_length: u32,
    memory: u32,
    passes: u32,
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__argon2(
    variant: u8,
    message: FfiSlice<'_>,
    nonce: FfiSlice<'_>,
    secret: FfiSlice<'_>,
    associated_data: FfiSlice<'_>,
    costs: &Argon2Costs,
    answer: &Answer,
) {
    let mut argon2 = Argon2::new(
        message.as_slice(),
        nonce.as_slice(),
        costs.parallelism,
        costs.tag_length,
        costs.memory,
        costs.passes,
        secret.as_slice(),
        associated_data.as_slice(),
        variant,
    );
    argon2.run();
    answer.give(&argon2.output);
}

/// In the order of passwords.js. Zero is none.
fn password_algorithm(number: u8) -> Option<Algorithm> {
    match number {
        1 => Some(Algorithm::Argon2id),
        2 => Some(Algorithm::Argon2i),
        3 => Some(Algorithm::Argon2d),
        4 => Some(Algorithm::Bcrypt),
        _ => None,
    }
}

/// A cost of zero is the default. The answer is the hash, or else the name of the error.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__passwordHash(
    algorithm: u8,
    password: FfiSlice<'_>,
    cost: u32,
    memory_cost: u32,
    answer: &Answer,
) -> bool {
    let or_default = |given: u32, default: u32| if given == 0 { default } else { given };
    let argon2 = Argon2Params {
        time_cost: or_default(cost, Argon2Params::DEFAULT.time_cost),
        memory_cost: or_default(memory_cost, Argon2Params::DEFAULT.memory_cost),
    };
    let algorithm = match password_algorithm(algorithm) {
        None => AlgorithmValue::DEFAULT,
        Some(Algorithm::Argon2id) => AlgorithmValue::Argon2id(argon2),
        Some(Algorithm::Argon2i) => AlgorithmValue::Argon2i(argon2),
        Some(Algorithm::Argon2d) => AlgorithmValue::Argon2d(argon2),
        Some(Algorithm::Bcrypt) => {
            AlgorithmValue::Bcrypt(or_default(cost, AlgorithmValue::BCRYPT_DEFAULT.into()) as u8)
        }
    };
    let result = PasswordObject::hash(password.as_slice(), algorithm);
    match &result {
        Ok(hash) => answer.give(hash),
        Err(error) => answer.give(error.name().as_bytes()),
    }
    result.is_ok()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__passwordVerify(
    algorithm: u8,
    password: FfiSlice<'_>,
    hash: FfiSlice<'_>,
    error_name: &Answer,
) -> Verdict {
    let algorithm = password_algorithm(algorithm);
    match PasswordObject::verify(password.as_slice(), hash.as_slice(), algorithm) {
        Ok(is_valid) => is_valid.into(),
        Err(error) => {
            error_name.give(error.name().as_bytes());
            Verdict::Failure
        }
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__uuid7(
    has_time: bool,
    time: u64,
    entropy: &[u8; 10],
    bytes: &mut [u8; 16],
) {
    let (time, source) = if has_time {
        (time, TimestampSource::Explicit)
    } else {
        let now = bun_core::time::milli_timestamp().max(0).unsigned_abs();
        (now, TimestampSource::Clock)
    };
    *bytes = UUID7::init(time, *entropy, source).bytes;
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__uuid5(
    name: FfiSlice<'_>,
    namespace: FfiSlice<'_>,
    is_text: bool,
    bytes: &mut [u8; 16],
) -> bool {
    let given = namespace.as_slice();
    let namespace = if is_text {
        let parsed = UUID::parse(given).ok().map(|uuid| uuid.bytes);
        parsed.or_else(|| uuid::namespaces::get(given).copied())
    } else {
        given.try_into().ok()
    };
    if let Some(namespace) = namespace {
        *bytes = UUID5::init(&namespace, name.as_slice()).bytes;
    }
    namespace.is_some()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__csrfGenerate(
    secret: FfiSlice<'_>,
    session_id: FfiSlice<'_>,
    expires_in_ms: u64,
    algorithm: FfiSlice<'_>,
    answer: &Answer,
) {
    let Some(algorithm) = csrf_jsc::supported_algorithm(algorithm.as_slice()) else {
        return;
    };
    let options = bun_csrf::GenerateOptions {
        secret: secret.as_slice(),
        session_id: session_id.as_slice(),
        expires_in_ms,
        algorithm,
    };
    if let Ok(token) = bun_csrf::generate(&options, &mut [0; 512]) {
        answer.give(token);
    }
}

/// The formats are in the order of csrf.js.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__csrfVerify(
    secret: FfiSlice<'_>,
    session_id: FfiSlice<'_>,
    max_age_ms: u64,
    algorithm: FfiSlice<'_>,
    token: FfiSlice<'_>,
    format: u8,
) -> Verdict {
    let Some(algorithm) = csrf_jsc::supported_algorithm(algorithm.as_slice()) else {
        return Verdict::Failure;
    };
    let options = bun_csrf::VerifyOptions {
        token: token.as_slice(),
        secret: secret.as_slice(),
        session_id: session_id.as_slice(),
        max_age_ms,
        encoding: match format {
            0 => bun_csrf::TokenFormat::Base64Url,
            1 => bun_csrf::TokenFormat::Base64,
            _ => bun_csrf::TokenFormat::Hex,
        },
        algorithm,
    };
    bun_csrf::verify(&options).into()
}
