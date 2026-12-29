//! `crypto.subtle` for `static_tier/natives/StaticWebCrypto.cpp`. Only the last function uses the engine.
//!
//! What `subtle_crypto.rs` checks before it calls an algorithm is in `runtime/system/subtle.js`.
//! A failure is a string, as "DataError:Invalid keyData". Undefined leaves the call to the engine.

use core::ffi::c_void;
use std::borrow::Cow;
use std::collections::BTreeMap;
use std::sync::Arc;

use bun_boringssl::pkey::Der;
use bun_core::WTFString;
use bun_core::ffi::FfiSlice;
use bun_jsc::JSValue;
use bun_jsc::bindgen::JsHeap;
use bun_jsc::webcore::{CryptoKey, stringify_jwk, usage_names};
use bun_threading::Guarded;
use bun_webcrypto::{
    Algorithm, Attributes, Cipher, CipherParams, Curve, Derivation, DeriveParams, Details,
    Direction, Error, ErrorKind, Exported, ExportedJwk, Family, Format, GenerateParams, Generated,
    Hash, ImportParams, ImportedJwk, Json, JwkString, Key, KeyData, KeyOps, KeyType, LengthParams,
    Result, Secret, SignParams, Signing, Source, Stored, Usages, Verification, encode_base64url,
    key_wrap,
};

// Arguments

/// As `FORMATS` in subtle.js.
const FORMATS: [Format; 7] = [
    Format::Raw,
    Format::Spki,
    Format::Pkcs8,
    Format::Jwk,
    Format::RawSecret,
    Format::RawPublic,
    Format::RawSeed,
];

/// What it is not is 0 or empty.
#[repr(C)]
struct Given<'a> {
    number: f64,
    /// Or Latin-1.
    bytes: FfiSlice<'a>,
    utf16: FfiSlice<'a, u16>,
}

fn spells<T: Copy + Into<u16>>(text: &[T], ascii: &str) -> bool {
    text.len() == ascii.len()
        && (text.iter().zip(ascii.bytes())).all(|(&unit, byte)| unit.into() == u16::from(byte))
}

fn latin1_string(text: &[u8]) -> Result<WTFString> {
    WTFString::try_from_latin1(text).map_err(|_| out_of_memory())
}

fn utf16_string(text: &[u16]) -> Result<WTFString> {
    WTFString::try_utf16_with(text.len(), |mut to| to.append(text)).map_err(|_| out_of_memory())
}

impl Given<'_> {
    fn bytes(&self) -> &[u8] {
        self.bytes.as_slice()
    }

    fn is(&self, ascii: &str) -> bool {
        self.bytes() == ascii.as_bytes() || spells(self.utf16.as_slice(), ascii)
    }

    fn string(&self) -> Result<WTFString> {
        match self.utf16.as_slice() {
            [] => latin1_string(self.bytes()),
            text => utf16_string(text),
        }
    }

    fn input(&self) -> Input<'_> {
        Input(Cow::Borrowed(self.bytes()))
    }

    fn optional(&self) -> Option<u32> {
        (self.number >= 0.0).then_some(self.number as u32)
    }

    fn hash(&self) -> Result<Hash> {
        (Hash::ALL.iter().copied())
            .find(|it| self.is(it.name()))
            .ok_or_else(Error::unrecognized_algorithm)
    }
}

/// The algorithm, and its members in the order of `DICTIONARIES` in algorithms.js. They are the last arguments.
fn parameters<'a>(given: &'a [Given<'a>]) -> Result<(Algorithm, [&'a Given<'a>; 3])> {
    let [name, first, second, third] = given.last_chunk().ok_or(ErrorKind::Type)?;
    let algorithm = Algorithm::ALL.iter().find(|it| name.is(it.name()));
    Ok((
        *algorithm.ok_or_else(Error::unrecognized_algorithm)?,
        [first, second, third],
    ))
}

fn attributes(algorithm: Algorithm, is_extractable: &Given<'_>, usages: &Given<'_>) -> Attributes {
    Attributes {
        algorithm,
        is_extractable: is_extractable.number != 0.0,
        usages: Usages::from_bits_truncate(usages.number as u16),
    }
}

struct Input<'a>(Cow<'a, [u8]>);

impl Input<'_> {
    /// With zeros after it, up to `len`.
    fn padded(self, len: usize) -> Result<Vec<u8>> {
        let (mut bytes, rest) = match self.0 {
            Cow::Owned(bytes) => (bytes, &[][..]),
            Cow::Borrowed(bytes) => (Vec::new(), bytes),
        };
        bytes
            .try_reserve_exact(len - bytes.len())
            .map_err(|_| out_of_memory())?;
        bytes.extend_from_slice(rest);
        bytes.resize(len, 0);
        Ok(bytes)
    }
}

impl Source for Input<'_> {
    fn copy(self) -> Result<Vec<u8>> {
        let len = self.0.len();
        self.padded(len)
    }
}

fn strings_of(key: &mut ImportedJwk) -> [(&'static str, &mut Option<JwkString>); 17] {
    [
        ("alg", &mut key.alg),
        ("crv", &mut key.crv),
        ("d", &mut key.d),
        ("dp", &mut key.dp),
        ("dq", &mut key.dq),
        ("e", &mut key.e),
        ("k", &mut key.k),
        ("kty", &mut key.kty),
        ("n", &mut key.n),
        ("p", &mut key.p),
        ("priv", &mut key.r#priv),
        ("pub", &mut key.r#pub),
        ("q", &mut key.q),
        ("qi", &mut key.qi),
        ("use", &mut key.r#use),
        ("x", &mut key.x),
        ("y", &mut key.y),
    ]
}

/// The engine has whatever could throw in the conversion, and unusual "key_ops".
fn web_key_in_json(text: &[u8]) -> Result<ImportedJwk> {
    let json = (Json::new(text).map_err(|_| ErrorKind::Type)?)
        .ok_or_else(|| ErrorKind::Data.with("WrappedKey cannot be converted to a JSON object"))?;
    ErrorKind::Type.unless(json.is_object(), "")?;
    let mut key = ImportedJwk::EMPTY;
    for (name, value) in json.members() {
        if let Some((_, member)) = strings_of(&mut key)
            .into_iter()
            .find(|it| name.is_string(it.0))
        {
            let string = value.try_to_string().map_err(|_| ErrorKind::Type)?;
            *member = Some(JwkString::Unwrapped(string));
        } else if name.is_string("ext") {
            key.ext = Some(value.to_boolean());
        } else if name.is_string("key_ops") {
            ErrorKind::Type.unless(value.is_array(), "")?;
            let mut usages = Usages::empty();
            for item in value.elements() {
                usages |= (usages.complement().iter())
                    .find(|&usage| usage_names(usage).any(|it| item.is_string(it)))
                    .ok_or(ErrorKind::Type)?;
            }
            key.key_ops = Some(KeyOps {
                usages,
                has_duplicates: false,
            });
        } else if name.is_string("oth") {
            return Err(ErrorKind::Type.into());
        }
    }
    Ok(key)
}

/// Each member starts with "name=number:". The number is the length of a string that follows, or else the bits of "ext" or "key_ops".
fn web_key_of<T: Copy + Into<u16>>(
    mut text: &[T],
    string: fn(&[T]) -> Result<WTFString>,
) -> Result<ImportedJwk> {
    let mut key = ImportedJwk::EMPTY;
    while !text.is_empty() {
        let mut parts = text.splitn(3, |&it| spells(&[it], "=") || spells(&[it], ":"));
        let (Some(name), Some(digits), Some(rest)) = (parts.next(), parts.next(), parts.next())
        else {
            return Err(ErrorKind::Type.into());
        };
        let number = digits
            .iter()
            .fold(0, |sum, &it| 10 * sum + usize::from(it.into() & 15));
        text = rest;
        if spells(name, "ext") {
            key.ext = Some(number != 0);
        } else if spells(name, "key_ops") {
            key.key_ops = Some(KeyOps {
                usages: Usages::from_bits_truncate(number as u16),
                has_duplicates: false,
            });
        } else {
            let (_, member) = strings_of(&mut key)
                .into_iter()
                .find(|it| spells(name, it.0))
                .ok_or(ErrorKind::Type)?;
            let units = text.split_off(..number).ok_or(ErrorKind::Type)?;
            *member = Some(JwkString::FromScript(string(units)?));
        }
    }
    Ok(key)
}

// Results

#[derive(Clone, Copy)]
#[repr(u8)]
enum Item {
    Undefined,
    Boolean,
    Number,
    Latin1,
    Bytes,
    /// Of that many items before it.
    List,
}

/// The last item that it gets is the result. The other two functions are those of SealedKeys.h.
#[repr(C)]
struct Caller {
    items: *mut c_void,
    push: extern "C" fn(*mut c_void, Item, f64, FfiSlice<'_>),
    next_serial: extern "C" fn() -> u64,
    apply_cipher: unsafe extern "C" fn(*mut u8, usize, u64),
}

impl Caller {
    fn give(&self, item: Item, number: impl Into<f64>) {
        (self.push)(self.items, item, number.into(), FfiSlice::new(&[]));
    }

    fn text(&self, text: impl AsRef<[u8]>) {
        (self.push)(self.items, Item::Latin1, 0.0, FfiSlice::new(text.as_ref()));
    }

    fn bytes(&self, bytes: &[u8]) {
        (self.push)(self.items, Item::Bytes, 0.0, FfiSlice::new(bytes));
    }

    fn fail(&self, error: &Error) {
        let name = match error.kind {
            ErrorKind::Data => "DataError:",
            ErrorKind::InvalidAccess => "InvalidAccessError:",
            ErrorKind::NotSupported => "NotSupportedError:",
            ErrorKind::Operation => "OperationError:",
            ErrorKind::Syntax => "SyntaxError:",
            ErrorKind::Type => return self.give(Item::Undefined, 0),
        };
        self.text([name, &error.message].concat());
    }

    fn apply_cipher(&self, bytes: &mut [u8], serial: u64) {
        // SAFETY: it changes these bytes, and keeps no pointer to them.
        unsafe { (self.apply_cipher)(bytes.as_mut_ptr(), bytes.len(), serial) }
    }

    /// Gives the bytes and the facts, encrypted behind a new serial number. Returns that.
    fn sealed(&self, bytes: &[u8], facts: &[u8]) -> Result<u64> {
        let serial = (self.next_serial)();
        let mut sealed =
            Secret::try_concat(&[&serial.to_ne_bytes(), bytes, facts]).ok_or_else(out_of_memory)?;
        self.apply_cipher(&mut sealed[size_of::<u64>()..], serial);
        self.bytes(&sealed);
        Ok(serial)
    }

    /// The bytes of a key are sealed if they are only for the next step of a method.
    fn result(&self, bytes: &[u8], is_sealed: bool) -> Result<()> {
        if is_sealed {
            self.sealed(bytes, &[])?;
        } else {
            self.bytes(bytes);
        }
        Ok(())
    }

    fn unseal(&self, sealed: &[u8]) -> Result<Secret> {
        let (serial, rest) = split_sealed(sealed);
        let mut plain = Secret::try_copy(rest).ok_or_else(out_of_memory)?;
        self.apply_cipher(&mut plain, serial);
        Ok(plain)
    }
}

fn split_sealed(sealed: &[u8]) -> (u64, &[u8]) {
    let (serial, rest) = sealed
        .split_first_chunk()
        .expect("a sealed key starts with its serial number");
    (u64::from_ne_bytes(*serial), rest)
}

/// A list of pairs of a name and a value.
struct Members<'a>(&'a Caller, u32);

impl Members<'_> {
    fn add(&mut self, name: &str, give: impl FnOnce(&Caller)) {
        self.0.text(name);
        give(self.0);
        self.0.give(Item::List, 2);
        self.1 += 1;
    }

    fn finish(self) {
        self.0.give(Item::List, self.1);
    }
}

fn out_of_memory() -> Error {
    ErrorKind::Operation.with("Out of memory")
}

// Keys

/// What it takes to import a key again, besides its material.
type Facts = [u8; 6];

fn facts_of(key: &Key, format: Format) -> Facts {
    let Attributes {
        algorithm,
        is_extractable,
        usages,
    } = key.attributes();
    let variant = key.hash().map_or_else(
        || match key.details() {
            Some(Details::Ec { curve }) => {
                Curve::ALL.iter().take_while(|&&it| it != curve).count() as u8
            }
            _ => 0,
        },
        |hash| hash as u8,
    );
    let [low, high] = usages.bits().to_le_bytes();
    [
        algorithm as u8,
        variant,
        format as u8,
        is_extractable.into(),
        low,
        high,
    ]
}

fn parse(material: &[u8], facts: Facts) -> Result<Key> {
    let [algorithm, variant, format, is_extractable, low, high] = facts.map(usize::from);
    let attributes = Attributes {
        algorithm: Algorithm::ALL[algorithm],
        is_extractable: is_extractable != 0,
        usages: Usages::from_bits_truncate((low | (high << 8)) as u16),
    };
    let format = Format::ALL[format];
    let params = match attributes.algorithm.family() {
        Family::Hmac => ImportParams::Hmac {
            hash: Hash::ALL[variant],
            length: None,
        },
        Family::Rsa => ImportParams::Rsa {
            hash: Hash::ALL[variant],
        },
        Family::Ec => ImportParams::Ec {
            named_curve: latin1_string(Curve::ALL[variant].name().as_bytes())?,
        },
        Family::Okp(_) if format == Format::RawSeed => {
            let stored = Stored::Okp(
                KeyType::Private,
                Secret::try_copy(material).ok_or_else(out_of_memory)?,
            );
            return Key::from_stored(attributes, stored).ok_or_else(out_of_memory);
        }
        _ => ImportParams::None,
    };
    import_bytes(attributes, &params, format, material)
}

fn import_bytes(
    attributes: Attributes,
    params: &ImportParams,
    format: Format,
    bytes: &[u8],
) -> Result<Key> {
    match format {
        Format::Jwk if bytes.trim_ascii_start().starts_with(b"{") => {
            Key::import(attributes, params, KeyData::Jwk(&web_key_in_json(bytes)?))
        }
        Format::Jwk => Key::import(
            attributes,
            params,
            KeyData::Jwk(&web_key_of(bytes, latin1_string)?),
        ),
        _ => Key::import(attributes, params, KeyData::Bytes(format, bytes)),
    }
}

/// The asymmetric keys that were used last. To parse one and prepare its tables takes about as long as to use it.
static PARSED: Guarded<Vec<(u64, Arc<Key>)>> = Guarded::new(Vec::new());

fn remember(serial: u64, key: Arc<Key>) {
    const CAPACITY: usize = 64;
    let mut parsed = PARSED.lock();
    parsed.truncate(CAPACITY - 1);
    parsed.insert(0, (serial, key));
}

fn recall(serial: u64) -> Option<Arc<Key>> {
    let mut parsed = PARSED.lock();
    let at = parsed.iter().position(|it| it.0 == serial)?;
    parsed[..=at].rotate_right(1);
    Some(Arc::clone(&parsed[0].1))
}

fn key_of(caller: &Caller, sealed: &[u8]) -> Result<Arc<Key>> {
    let (serial, _) = split_sealed(sealed);
    if let Some(key) = recall(serial) {
        return Ok(key);
    }
    let plain = caller.unseal(sealed)?;
    let (material, facts) = plain
        .split_last_chunk()
        .expect("a sealed key ends with its facts");
    let key = Arc::new(parse(material, *facts)?);
    if key.kind() != KeyType::Secret {
        remember(serial, Arc::clone(&key));
    }
    Ok(key)
}

/// Unlike an export, this keeps the form of a private key's point, or its absence. `KeyObject.from` shows that.
fn der_of(key: &Key) -> Option<(Format, Secret)> {
    let (format, der) = match key.kind() {
        KeyType::Public => (Format::Spki, Der::Spki),
        _ => (Format::Pkcs8, Der::Pkcs8),
    };
    if let Family::Okp(_) = key.attributes().algorithm.family()
        && let Ok(Exported::Bytes(bytes)) = key.export(format)
    {
        return Some((format, bytes));
    }
    Some((format, key.to_pkey()?.to_der(der)?))
}

/// `None` for one that Bun would not read back, as it may make of a JWK whose numbers do not fit together.
fn readable_der_of(key: &Key) -> Option<(Format, Secret)> {
    der_of(key).filter(|(format, der)| parse(der, facts_of(key, *format)).is_ok())
}

#[derive(Clone, Copy)]
enum Origin<'a> {
    Generated,
    /// Empty for a JWK in UTF-16.
    Imported(Format, &'a [u8]),
}

/// Gives the sealed key, its type, whether it is extractable, and its usages.
fn describe(caller: &Caller, key: Key, origin: Origin<'_>) -> Result<()> {
    let exported;
    let (format, material) = match (key.secret(), origin) {
        (Some(secret), _) => (Format::RawSecret, secret),
        // To keep the input is faster than an export. But a long one may be mostly ignored.
        (None, Origin::Imported(format, input)) if (1..=2048).contains(&input.len()) => {
            (format, input)
        }
        _ => {
            exported = match (key.attributes().algorithm.family(), origin) {
                (Family::Okp(_), _) => match key.to_stored() {
                    Some(Stored::Okp(KeyType::Public, bytes)) => Some((Format::Raw, bytes)),
                    Some(Stored::Okp(_, bytes)) => Some((Format::RawSeed, bytes)),
                    _ => None,
                },
                // There is no doubt about a point that has just been made, and a check would take long.
                (Family::Ec, Origin::Generated) => der_of(&key),
                _ => readable_der_of(&key),
            }
            .ok_or(ErrorKind::Type)?;
            (exported.0, &*exported.1)
        }
    };
    // Each of its forms has to fit a static Buffer or string.
    ErrorKind::Type.unless(material.len() <= 1 << 28, "")?;
    let facts = facts_of(&key, format);
    debug_assert!(parse(material, facts).is_ok());
    let serial = caller.sealed(material, &facts)?;
    caller.give(Item::Number, key.kind() as u8);
    caller.give(Item::Boolean, key.attributes().is_extractable);
    caller.give(Item::Number, key.attributes().usages.bits());
    caller.give(Item::List, 4);
    if key.kind() != KeyType::Secret {
        remember(serial, Arc::new(key));
    }
    Ok(())
}

// The natives. An error of the kind `Type` becomes undefined.

/// What "algorithm" has besides its name.
fn algorithm(caller: &Caller, given: &[Given<'_>]) -> Result<()> {
    let mut members = Members(caller, 0);
    match key_of(caller, given[0].bytes())?
        .details()
        .ok_or_else(out_of_memory)?
    {
        Details::None => {}
        Details::Aes { length } => members.add("length", |to| to.give(Item::Number, length)),
        Details::Hmac { hash, length } => {
            members.add("hash", |to| to.text(hash.name()));
            members.add("length", |to| to.give(Item::Number, length));
        }
        Details::Rsa {
            hash,
            modulus_length,
            public_exponent,
        } => {
            members.add("modulusLength", |to| to.give(Item::Number, modulus_length));
            members.add("publicExponent", |to| to.bytes(&public_exponent));
            members.add("hash", |to| to.text(hash.name()));
        }
        Details::Ec { curve } => members.add("namedCurve", |to| to.text(curve.name())),
    }
    members.finish();
    Ok(())
}

/// Takes whether it is extractable, and its usages. Gives a list of the secret key, or of the private and the public one.
fn generate(caller: &Caller, given: &[Given<'_>]) -> Result<()> {
    let (algorithm, [first, second, third]) = parameters(given)?;
    let params = match algorithm.family() {
        Family::Aes => GenerateParams::Aes {
            length: first.number as u16,
        },
        Family::Hmac => GenerateParams::Hmac {
            hash: first.hash()?,
            length: second.optional(),
        },
        Family::Rsa => GenerateParams::Rsa {
            hash: third.hash()?,
            modulus_length: first.number as u32,
            public_exponent: second.input().copy()?,
        },
        Family::Ec => GenerateParams::Ec {
            named_curve: first.string()?,
        },
        _ => GenerateParams::None,
    };
    match Key::generate(attributes(algorithm, &given[0], &given[1]), &params)? {
        Generated::Secret(key) => {
            describe(caller, key, Origin::Generated)?;
            caller.give(Item::List, 1);
        }
        Generated::Pair { private, public } => {
            describe(caller, private, Origin::Generated)?;
            describe(caller, public, Origin::Generated)?;
            caller.give(Item::List, 2);
        }
    }
    Ok(())
}

/// Takes a format, the bytes or the text of a JWK, whether it is extractable, its usages, and whether the bytes are sealed.
/// A sealed JWK is JSON.
fn import(caller: &Caller, given: &[Given<'_>]) -> Result<()> {
    let (algorithm, [first, second, _]) = parameters(given)?;
    let params = match algorithm.family() {
        Family::Hmac => ImportParams::Hmac {
            hash: first.hash()?,
            length: second.optional(),
        },
        Family::Rsa => ImportParams::Rsa {
            hash: first.hash()?,
        },
        Family::Ec => ImportParams::Ec {
            named_curve: first.string()?,
        },
        _ => ImportParams::None,
    };
    let (format, input) = (FORMATS[given[0].number as usize], &given[1]);
    let attributes = attributes(algorithm, &given[2], &given[3]);
    let plain = (given[4].number != 0.0).then(|| caller.unseal(input.bytes()));
    let plain = plain.transpose()?;
    let bytes = plain.as_deref().unwrap_or_else(|| input.bytes());
    let key = match input.utf16.as_slice() {
        [] if format == Format::Jwk && plain.is_some() => {
            Key::import(attributes, &params, KeyData::Jwk(&web_key_in_json(bytes)?))
        }
        [] => import_bytes(attributes, &params, format, bytes),
        text => Key::import(
            attributes,
            &params,
            KeyData::Jwk(&web_key_of(text, utf16_string)?),
        ),
    };
    describe(caller, key?, Origin::Imported(format, bytes))
}

/// In no order. Its "key_ops" are a list of positions in the bitmap.
fn give_web_key(caller: &Caller, key: &ExportedJwk) -> Result<()> {
    let mut members = Members(caller, 0);
    for (name, text) in [("alg", key.alg), ("crv", key.crv), ("kty", key.kty)] {
        if let Some(text) = text {
            members.add(name, |to| to.text(text));
        }
    }
    for (name, bytes) in [
        ("d", &key.d),
        ("dp", &key.dp),
        ("dq", &key.dq),
        ("e", &key.e),
        ("k", &key.k),
        ("n", &key.n),
        ("p", &key.p),
        ("priv", &key.r#priv),
        ("pub", &key.r#pub),
        ("q", &key.q),
        ("qi", &key.qi),
        ("x", &key.x),
        ("y", &key.y),
    ] {
        if let Some(text) = encode_base64url(bytes.as_deref().unwrap_or_default())? {
            members.add(name, |to| to.text(&*text));
        }
    }
    if let Some(ext) = key.ext {
        members.add("ext", |to| to.give(Item::Boolean, ext));
    }
    if let Some(KeyOps { usages, .. }) = key.key_ops {
        members.add("key_ops", |to| {
            for usage in usages {
                to.give(Item::Number, usage.bits().trailing_zeros());
            }
            to.give(Item::List, usages.bits().count_ones());
        });
    }
    members.finish();
    Ok(())
}

/// Takes a format, the key, and whether to seal the bytes.
fn export(caller: &Caller, given: &[Given<'_>]) -> Result<()> {
    match key_of(caller, given[1].bytes())?.export(FORMATS[given[0].number as usize])? {
        Exported::Bytes(bytes) => caller.result(&bytes, given[2].number != 0.0)?,
        Exported::Jwk(key) if given[2].number != 0.0 => {
            caller.result(&stringify_jwk(&key, 1)?, true)?
        }
        Exported::Jwk(key) => give_web_key(caller, &key)?,
    }
    Ok(())
}

/// The bytes of a secret key, or else its PKCS #8 or SPKI. The engine has every failure.
fn contents(caller: &Caller, given: &[Given<'_>]) -> Result<()> {
    let key = key_of(caller, given[0].bytes()).map_err(|_| ErrorKind::Type)?;
    assert!(key.attributes().is_extractable);
    match key.secret() {
        Some(secret) => caller.bytes(secret),
        None => caller.bytes(&readable_der_of(&key).ok_or(ErrorKind::Type)?.1),
    }
    Ok(())
}

/// For an import that only the engine can finish.
fn unseal(caller: &Caller, given: &[Given<'_>]) -> Result<()> {
    caller.bytes(&caller.unseal(given[0].bytes())?);
    Ok(())
}

/// In bits, or -1 if the algorithm takes any. The engine has every failure.
fn key_length(caller: &Caller, given: &[Given<'_>]) -> Result<()> {
    let bits = parameters(given).and_then(|(algorithm, [first, second, _])| {
        match algorithm.family() {
            Family::Aes => LengthParams::Aes {
                length: first.number as u16,
            },
            Family::Hmac => LengthParams::Hmac {
                hash: first.hash()?,
                length: second.optional(),
            },
            Family::ChaCha => LengthParams::ChaCha,
            _ => LengthParams::Kdf,
        }
        .bits()
    });
    caller.give(
        Item::Number,
        bits.map_err(|_| ErrorKind::Type)?.map_or(-1.0, f64::from),
    );
    Ok(())
}

/// Large data on its way to a thread. An algorithm needs to own it, so a copy in the heap would be a second one.
static KEPT: Guarded<BTreeMap<u64, Vec<u8>>> = Guarded::new(BTreeMap::new());

/// One call of `use_key` must get the serial number in place of the data. It fails if there was no room.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__subtleKeep(serial: u64, data: FfiSlice<'_>) {
    const ROOM_FOR_TAG: usize = 16;
    let mut copy = Vec::new();
    if copy
        .try_reserve_exact(data.as_slice().len() + ROOM_FOR_TAG)
        .is_ok()
    {
        copy.extend_from_slice(data.as_slice());
        KEPT.lock().insert(serial, copy);
    }
}

/// Takes the name of an operation, the key, the data or the number of bits, and the signature to verify.
/// The data of "wrapKey" and "wrapJSON" and the results of "deriveKey" and "unwrapKey" are sealed.
fn use_key(caller: &Caller, given: &[Given<'_>]) -> Result<()> {
    let operation = &given[0];
    let derives = operation.is("deriveBits") || operation.is("deriveKey");
    let wraps = operation.is("wrapKey") || operation.is("wrapJSON");
    let seals = operation.is("deriveKey") || operation.is("unwrapKey");
    let data = match given[2].number as u64 {
        serial @ 1.. if !derives => Input(Cow::Owned(
            KEPT.lock().remove(&serial).ok_or_else(out_of_memory)?,
        )),
        _ => given[2].input(),
    };
    let plain = wraps.then(|| caller.unseal(&data.0)).transpose()?;
    let data = plain.as_deref().map_or(data, |it| Input(Cow::Borrowed(it)));
    let (algorithm, [first, second, third]) = parameters(given)?;
    let key = key_of(caller, given[1].bytes())?;
    assert!(key.attributes().algorithm == algorithm);
    if derives {
        let params = match algorithm {
            Algorithm::Hkdf => DeriveParams::Hkdf {
                hash: first.hash()?,
                info: second.input(),
                salt: third.input(),
            },
            Algorithm::Pbkdf2 => DeriveParams::Pbkdf2 {
                hash: first.hash()?,
                iterations: second.number as u32,
                salt: third.input(),
            },
            _ => DeriveParams::Agreement {
                public: key_of(caller, first.bytes())?,
            },
        };
        let bytes = Derivation::new(key, params, given[2].optional())?.run()?;
        caller.result(&bytes, seals)?;
    } else if operation.is("sign") || operation.is("verify") {
        let params = match algorithm {
            Algorithm::Hmac => SignParams::Hmac,
            Algorithm::RsassaPkcs1 => SignParams::RsassaPkcs1,
            Algorithm::RsaPss => SignParams::RsaPss {
                salt_length: first.number as u32,
            },
            Algorithm::Ecdsa => SignParams::Ecdsa {
                hash: first.hash()?,
            },
            Algorithm::Ed25519 => SignParams::Ed25519,
            _ => SignParams::MlDsa {
                context: Some(first.input()),
            },
        };
        if operation.is("sign") {
            caller.bytes(&Signing::new(key, params, data)?.run()?);
        } else {
            caller.give(
                Item::Boolean,
                Verification::new(key, params, given[3].input(), data)?.run()?,
            );
        }
    } else {
        let direction = if operation.is("encrypt") || wraps {
            Direction::Encrypt
        } else {
            Direction::Decrypt
        };
        let params = match algorithm {
            Algorithm::AesKw if operation.is("wrapJSON") => {
                // It takes at least two blocks of 8 bytes.
                let len = data.0.len().next_multiple_of(8).max(16);
                let padded = Secret::try_padded(&[&data.0], b' ', len).ok_or_else(out_of_memory)?;
                return caller.result(&key_wrap(&key, direction, &padded)?, false);
            }
            Algorithm::AesKw => {
                return caller.result(&key_wrap(&key, direction, &data.0)?, seals);
            }
            Algorithm::AesCbc | Algorithm::AesCfb8 => CipherParams::Iv { iv: first.input() },
            Algorithm::AesCtr => CipherParams::Counter {
                counter: first.input(),
                length: second.number as u8,
            },
            Algorithm::RsaOaep => CipherParams::Oaep {
                label: Some(first.input()),
            },
            _ => CipherParams::Aead {
                additional_data: Some(first.input()),
                iv: second.input(),
                tag_length: third.optional().map(|it| it as u8),
            },
        };
        let cipher = Cipher::new(key, direction, params, data.0.len())?;
        let mut buffer = data.padded(cipher.buffer_len().ok_or(ErrorKind::Operation)?)?;
        if wraps || seals {
            let mut buffer = Secret::from(buffer);
            let len = cipher.run(&mut buffer)?;
            return caller.result(&buffer[..len], seals);
        }
        let len = cipher.run(&mut buffer)?;
        caller.bytes(&buffer[..len]);
    }
    Ok(())
}

macro_rules! natives {
    ($($symbol:ident: $function:ident;)*) => {$(
        #[unsafe(no_mangle)]
        extern "C" fn $symbol(caller: &Caller, given: FfiSlice<'_, Given<'_>>) {
            if let Err(error) = $function(caller, given.as_slice()) {
                caller.fail(&error);
            }
        }
    )*};
}

natives! {
    Bun__StaticTier__subtleAlgorithm: algorithm;
    Bun__StaticTier__subtleGenerate: generate;
    Bun__StaticTier__subtleImport: import;
    Bun__StaticTier__subtleExport: export;
    Bun__StaticTier__subtleContents: contents;
    Bun__StaticTier__subtleUnseal: unseal;
    Bun__StaticTier__subtleKeyLength: key_length;
    Bun__StaticTier__subtleUse: use_key;
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__cryptoKey(
    heap: &JsHeap<'_>,
    caller: &Caller,
    sealed: FfiSlice<'_>,
) -> JSValue {
    let key = key_of(caller, sealed.as_slice()).expect("a sealed key can be imported");
    CryptoKey::share(heap, key).to_js()
}
