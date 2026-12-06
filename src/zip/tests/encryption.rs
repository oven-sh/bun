//! With stand-ins for BoringSSL, which is not linked. archive-zip.test.ts has the real ones.

use std::slice::{from_raw_parts, from_raw_parts_mut};

use bun_zip::{Checksum, Contents, Encryption, Problem, Reader, method};

use crate::build::*;
use crate::contents::{each_method, in_pieces};
use crate::kernels::{crc32, update};

fn derive(password: &[u8], salt: &[u8], len: usize) -> Vec<u8> {
    let byte = |at| crc32(&bytes![password, salt, at as u8]) as u8;
    (0..len).map(byte).collect()
}

fn encrypt_block(key: u32, block: &[u8; 16]) -> [u8; 16] {
    let seed = update(key, block);
    std::array::from_fn(|at| update(seed, &[at as u8]) as u8)
}

fn digest(state: u32) -> [u8; 20] {
    std::array::from_fn(|at| update(state, &[at as u8]) as u8)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn PKCS5_PBKDF2_HMAC(
    password: *const u8,
    password_len: usize,
    salt: *const u8,
    salt_len: usize,
    _: u32,
    _: usize,
    len: usize,
    out: *mut u8,
) -> i32 {
    // SAFETY: the caller passes three slices.
    let (password, salt, out) = unsafe {
        (
            from_raw_parts(password, password_len),
            from_raw_parts(salt, salt_len),
            from_raw_parts_mut(out, len),
        )
    };
    out.copy_from_slice(&crate::uncounted(|| derive(password, salt, len)));
    1
}

type CipherContext = Option<Box<u32>>;

#[unsafe(no_mangle)]
extern "C" fn EVP_CIPHER_CTX_new() -> Option<Box<CipherContext>> {
    Box::try_new(None).ok()
}

#[unsafe(no_mangle)]
extern "C" fn EVP_CIPHER_CTX_free(_: Box<CipherContext>) {}

#[unsafe(no_mangle)]
unsafe extern "C" fn EVP_EncryptInit_ex(
    context: &mut CipherContext,
    key_len: usize,
    _: usize,
    key: *const u8,
    _: usize,
) -> i32 {
    // SAFETY: the caller passes a slice.
    *context = Box::try_new(crc32(unsafe { from_raw_parts(key, key_len) })).ok();
    context.is_some().into()
}

#[unsafe(no_mangle)]
unsafe extern "C" fn EVP_EncryptUpdate_ex(
    context: &CipherContext,
    out: *mut [u8; 16],
    written: &mut usize,
    room: usize,
    blocks: *const [u8; 16],
    len: usize,
) -> i32 {
    // SAFETY: the caller passes two slices.
    let (out, blocks) = unsafe {
        (
            from_raw_parts_mut(out, room / 16),
            from_raw_parts(blocks, len / 16),
        )
    };
    let key = **context.as_ref().unwrap();
    std::iter::zip(out, blocks).for_each(|(out, block)| *out = encrypt_block(key, block));
    *written = len;
    1
}

#[unsafe(no_mangle)]
unsafe extern "C" fn SHA1_Init(state: *mut u32) -> i32 {
    // SAFETY: a `SHA_CTX` starts with such a number.
    unsafe { state.write(0) };
    1
}

#[unsafe(no_mangle)]
unsafe extern "C" fn SHA1_Update(state: &mut u32, bytes: *const u8, len: usize) -> i32 {
    // SAFETY: the caller passes a slice.
    *state = update(*state, unsafe { from_raw_parts(bytes, len) });
    1
}

#[unsafe(no_mangle)]
extern "C" fn SHA1_Final(out: &mut [u8; 20], state: &u32) -> i32 {
    *out = digest(*state);
    1
}

#[unsafe(no_mangle)]
unsafe extern "C" fn CRYPTO_memcmp(a: *const u8, b: *const u8, len: usize) -> i32 {
    // SAFETY: the caller passes two slices.
    unsafe { (from_raw_parts(a, len) != from_raw_parts(b, len)).into() }
}

macro_rules! returns {
    ($($value:literal: $($name:ident)*;)*) => {
        $($(#[unsafe(no_mangle)]
        extern "C" fn $name() -> usize {
            $value
        })*)*
    };
}

returns! {
    0: CRYPTO_library_init ERR_clear_error ERR_load_BIO_strings OpenSSL_add_all_algorithms SSL_load_error_strings
        mi_free mi_malloc mi_realloc mi_usable_size;
    1: SSL_library_init;
    // An `&EVP_MD` is pointer-aligned.
    8: EVP_sha1;
    16: EVP_aes_128_ecb;
    24: EVP_aes_192_ecb;
    32: EVP_aes_256_ecb;
}

const PASSWORD: &[u8] = b"password";

fn traditional(plain: Raw) -> Raw {
    let mut keys = [0x1234_5678u32, 0x2345_6789, 0x3456_7890];
    let mut next = |byte: u8| {
        let low = keys[2] & 0xffff | 2;
        keys[0] = update(keys[0], &[byte]);
        keys[1] = (keys[1].wrapping_add(keys[0] & 0xff)).wrapping_mul(134_775_813);
        keys[1] = keys[1].wrapping_add(1);
        keys[2] = update(keys[2], &[(keys[1] >> 24) as u8]);
        byte ^ ((low * (low ^ 1)) >> 8) as u8
    };
    PASSWORD.iter().for_each(|&byte| _ = next(byte));
    let check = (plain.central.crc32 >> 24) as u8;
    let data = bytes!["random byte", check, plain.data];
    let data: Vec<u8> = data.into_iter().map(next).collect();
    (plain.both(|it| (it.flags, it.compressed_size) = (ENCRYPTED, data.len() as u32)))
        .with(|it| it.data = data)
}

fn aes(plain: Raw, version: u16, strength: u8) -> Raw {
    let key_len = 8 + 8 * usize::from(strength);
    let salt = &b"a pinch of salt!"[..key_len / 2];
    let keys = derive(PASSWORD, salt, 2 * key_len + 2);
    let key = crc32(&keys[..key_len]);
    let stream = (1u128..).flat_map(|count| encrypt_block(key, &count.to_le_bytes()));
    let encrypted: Vec<u8> = plain.data.iter().zip(stream).map(|(a, b)| a ^ b).collect();
    let padded = |pad: u8| {
        let mut block = keys[key_len..2 * key_len].to_vec();
        block.resize(64, 0);
        update(0, &block.iter().map(|it| it ^ pad).collect::<Vec<u8>>())
    };
    let inner = digest(update(padded(0x36), &encrypted));
    let code = digest(update(padded(0x5c), &inner));
    let data = bytes![salt, &keys[2 * key_len..], encrypted, &code[..10]];
    let extra = field(
        0x9901,
        &bytes![version, "AE", strength, plain.central.method],
    );
    let crc32 = plain.central.crc32 * u32::from(version == 1);
    let change = |it: &mut Fields| {
        (it.flags, it.method, it.crc32) = (ENCRYPTED, 99, crc32);
        (it.compressed_size, it.extra) = (data.len() as u32, extra.clone());
    };
    plain.both(change).with(|it| it.data = data)
}

const EACH_KIND: [fn(Raw) -> Raw; 4] = [
    traditional,
    |it| aes(it, 1, 1),
    |it| aes(it, 2, 2),
    |it| aes(it, 2, 3),
];

fn plain(method: u16, compressed: &[u8], data: &[u8]) -> Raw {
    (Raw::stored("a", data).with(|it| it.data = compressed.to_vec()))
        .both(|it| (it.method, it.compressed_size) = (method, compressed.len() as u32))
}

fn opened(entry: Raw) -> (Vec<u8>, Contents) {
    let bytes = archive(&[entry]);
    let archive = located(&bytes[..]).unwrap();
    let contents = archive.entry(0).unwrap().contents_to_decrypt().unwrap();
    (bytes, contents)
}

pub(crate) fn each_encrypted(data: &[u8]) -> impl Iterator<Item = (Vec<u8>, Contents)> {
    each_method(data)
        .into_iter()
        .flat_map(move |(method, compressed)| {
            EACH_KIND.map(|encrypt| opened(encrypt(plain(method, &compressed, data))))
        })
}

pub(crate) fn with_password() -> Reader<'static> {
    Reader::new(Some(PASSWORD))
}

#[test]
fn in_pieces_of_any_length() {
    let text = Random(1).text(9000);
    let mut reader = with_password();
    for len in [0, 1, 15, 16, 17, 32, 511, 512, 513, 601, text.len()] {
        for (bytes, contents) in each_encrypted(&text[..len]) {
            let file = Sparse::<601>::of(&bytes);
            for max in [1, 7, 16, 1000, usize::MAX] {
                assert!(in_pieces(&mut reader, &bytes[..], contents, max).unwrap() == text[..len]);
                assert!(in_pieces(&mut reader, &file, contents, max).unwrap() == text[..len]);
            }
        }
    }
}

#[test]
fn key_of_another_length() {
    let (bytes, contents) = opened(aes(Raw::stored("a", "a"), 2, 3));
    let (key_len, has_crc32) = (20, false);
    let other = Contents {
        encryption: Some(Encryption::Aes { key_len, has_crc32 }),
        ..contents
    };
    let checked = with_password().check_password(&bytes[..], &other);
    assert_eq!(
        checked.map_err(|it| it.problem),
        Err(Problem::UnknownEncryption)
    );
}

#[test]
fn what_is_behind_the_stream_is_authenticated() {
    let mut reader = with_password();
    // Somewhere here, the stream ends where a read does.
    for len in 580..620 {
        let data = Random(1).text(len);
        let block = bytes![1u8, len as u16, !(len as u16), data];
        let entry = plain(method::DEFLATE, &bytes![block, "behind"], &data);
        let (mut bytes, contents) = opened(aes(entry, 2, 3));
        let read = in_pieces(&mut reader, &Sparse::<601>::of(&bytes), contents, 1000);
        assert!(read.unwrap() == data);
        bytes[(contents.offset + contents.compressed_size) as usize - 1] ^= 1;
        let read = in_pieces(&mut reader, &Sparse::<601>::of(&bytes), contents, 1000);
        assert_eq!(
            read.map_err(Failure::problem),
            Err(Problem::DamagedOrWrongPassword)
        );
    }
}

#[test]
fn authenticated_before_the_first_piece() {
    let text = Random(1).text(2000);
    for (method, compressed) in each_method(&text) {
        for version in [1, 2] {
            let (mut bytes, contents) = opened(aes(plain(method, &compressed, &text), version, 3));
            bytes[(contents.offset + contents.compressed_size) as usize - 1] ^= 1;
            let (mut reader, mut out) = (with_password(), Vec::new());
            reader.start(contents, Checksum::Verify).unwrap();
            let in_memory = reader.read(&bytes[..], &mut out, 1);
            reader.start(contents, Checksum::Verify).unwrap();
            let in_file = reader.read(&Sparse::<601>::of(&bytes), &mut out, 1);
            assert_eq!(
                [
                    in_memory.map_err(|it| it.problem),
                    in_file.map_err(Failure::problem)
                ],
                [Err(Problem::DamagedOrWrongPassword); 2]
            );
            assert!(out.is_empty());
        }
    }
}

#[test]
fn source_that_changes_on_the_way() {
    let text = Random(1).text(2000);
    let (mut bytes, contents) = opened(aes(Raw::stored("a", &text), 2, 3));
    let (mut reader, mut out) = (with_password(), Vec::new());
    reader.start(contents, Checksum::Verify).unwrap();
    (reader.read(&Sparse::<601>::of(&bytes), &mut out, 10)).unwrap();
    bytes[contents.offset as usize + 1000] ^= 1;
    let read = reader.read(&Sparse::<601>::of(&bytes), &mut out, usize::MAX);
    assert_eq!(
        read.map_err(Failure::problem),
        Err(Problem::DamagedOrWrongPassword)
    );
}

#[test]
fn any_change_shows() {
    let text = Random(1).text(100);
    let mut reader = with_password();
    for (bytes, contents) in each_encrypted(&text) {
        let start = 30 + 1 + usize::from(bytes[28]);
        let end = bytes.len() - 22 - 46 - 1 - usize::from(bytes[28]);
        let is_authenticated = bytes[8] == 99;
        for at in start..end {
            let (mut changed, mut out) = (bytes.clone(), b"-".to_vec());
            changed[at] ^= 0x10;
            let read = reader.read_all(&changed[..], contents, Checksum::Verify, &mut out);
            let Err(error) = read else {
                assert!(!is_authenticated && out[1..] == text);
                continue;
            };
            assert_eq!(out, b"-");
            match error.problem {
                Problem::WrongPassword => assert!(at < contents.offset as usize),
                problem => assert_eq!(problem, Problem::DamagedOrWrongPassword),
            }
        }
        assert!(in_pieces(&mut reader, &bytes[..], contents, 10).unwrap() == text);
    }
}

#[test]
fn next_to_what_is_not_encrypted() {
    let text = Random(1).text(2000);
    let mut reader = with_password();
    for (method, compressed) in each_method(&text) {
        for encrypt in EACH_KIND {
            let (bytes, contents) = opened(encrypt(plain(method, &compressed, &text)));
            reader.start(contents, Checksum::Verify).unwrap();
            (reader.read(&bytes[..], &mut Vec::new(), 10)).unwrap();
            let (other, others) = opened(plain(method, &compressed, &text));
            assert!(in_pieces(&mut reader, &other[..], others, 1000).unwrap() == text);
            reader.check_password(&bytes[..], &contents).unwrap();
            assert!(in_pieces(&mut reader, &other[..], others, 1000).unwrap() == text);
        }
    }
}

#[test]
fn another_password_or_none() {
    for (bytes, contents) in each_encrypted(b"data") {
        let with = |password| {
            let mut reader = Reader::new(password);
            let checked = reader.check_password(&bytes[..], &contents);
            let read = in_pieces(&mut reader, &bytes[..], contents, 10);
            [checked, read.map(drop)].map(|it| it.map_err(|it| it.problem))
        };
        assert_eq!(with(Some(PASSWORD)), [Ok(()); 2]);
        assert_eq!(with(Some(b"passwore")), [Err(Problem::WrongPassword); 2]);
        assert_eq!(with(None), [Err(Problem::MissingPassword); 2]);
    }
}

#[test]
fn failure_to_read() {
    let text = Random(1).text(2000);
    for (bytes, contents) in each_encrypted(&text) {
        for lasts_for in 0.. {
            let file = Sparse::<601> {
                lasts_for,
                ..Sparse::of(&bytes)
            };
            match in_pieces(&mut with_password(), &file, contents, 700) {
                Ok(read) => {
                    assert!(read == text && lasts_for >= 2);
                    break;
                }
                Err(failure) => assert_eq!(failure, Failure::Io),
            }
        }
    }
}
