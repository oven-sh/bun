// This file, SubtleCrypto.bind.ts and the files in subtle_crypto/ are derived from WebKit:
//
// Copyright (C) 2013 Apple Inc. All rights reserved.
// Copyright (C) 2013-2016 Apple Inc. All rights reserved.
// Copyright (C) 2013-2021 Apple Inc. All rights reserved.
// Copyright (C) 2016 Apple Inc. All rights reserved.
// Copyright (C) 2016-2019 Apple Inc. All rights reserved.
// Copyright (C) 2016-2020 Apple Inc. All rights reserved.
// Copyright (C) 2017 Apple Inc. All rights reserved.
// Copyright (C) 2021 Apple Inc. All rights reserved.
// Copyright (C) 2016 Igalia S.L.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions
// are met:
// 1. Redistributions of source code must retain the above copyright
//    notice, this list of conditions and the following disclaimer.
// 2. Redistributions in binary form must reproduce the above copyright
//    notice, this list of conditions and the following disclaimer in the
//    documentation and/or other materials provided with the distribution.
//
// THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
// AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
// THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
// PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
// BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
// SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
// CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
// ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
// THE POSSIBILITY OF SUCH DAMAGE.
//
// The conversions of arguments and results are derived from WebKit's generated bindings:
//
// This library is free software; you can redistribute it and/or
// modify it under the terms of the GNU Library General Public
// License as published by the Free Software Foundation; either
// version 2 of the License, or (at your option) any later version.
//
// This library is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
// Library General Public License for more details.
//
// You should have received a copy of the GNU Library General Public License
// along with this library; see the file COPYING.LIB.  If not, write to
// the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
// Boston, MA 02110-1301, USA.
//
// The way a method returns its promise is derived from WebKit's JSDOMOperationReturningPromise.h:
//
// Copyright (C) 1999-2001 Harri Porten (porten@kde.org)
// Copyright (C) 2003-2020 Apple Inc. All rights reserved.
// Copyright (C) 2007 Samuel Weinig <sam@webkit.org>
// Copyright (C) 2009 Google, Inc. All rights reserved.
// Copyright (C) 2012 Ericsson AB. All rights reserved.
// Copyright (C) 2013 Michael Pruett <michael@68k.org>
//
// This library is free software; you can redistribute it and/or
// modify it under the terms of the GNU Lesser General Public
// License as published by the Free Software Foundation; either
// version 2 of the License, or (at your option) any later version.
//
// This library is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
// Lesser General Public License for more details.
//
// You should have received a copy of the GNU Lesser General Public
// License along with this library; if not, write to the Free Software
// Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301  USA

//! <https://w3c.github.io/webcrypto/#subtlecrypto-interface>. The algorithms are in `bun_webcrypto`.
//!
//! A method converts its arguments and then normalizes its algorithms, both of which run the caller's
//! code. Only after that does it look at the bytes of a buffer, but those of the first of two
//! algorithms are copied before the second is normalized.

#[path = "subtle_crypto/convert.rs"]
mod convert;
#[path = "subtle_crypto/json_web_key.rs"]
mod json_web_key;
#[path = "subtle_crypto/key.rs"]
mod key;
#[path = "subtle_crypto/normalize.rs"]
mod normalize;
#[path = "subtle_crypto/settle.rs"]
mod settle;
#[path = "subtle_crypto/support.rs"]
mod support;

use std::sync::Arc;

use bun_core::{EncodedSlice, WTFStringImplExt as _};
use bun_webcrypto::ErrorKind::{InvalidAccess, Type};
use bun_webcrypto::{
    self as webcrypto, Algorithm, Attributes, Cipher, CipherParams, Derivation, DeriveParams,
    Direction, Exported, Format, Generated, ImportParams, Key, KeyData, Secret, Signing, Usages,
    Verification,
};

use self::convert::{Buffer, Convert as _, Member, Refusal, array_buffer, object};
pub use self::key::CryptoKey;
use self::normalize::Identifier;
use self::settle::{Fallible, Outcome, Output, Work};
pub(crate) use self::support::supports;
use crate::bindgen::{JsHeap, JsLocal, JsPayload as _, JsScope, Result};
use crate::js_array_buffer::UnexposedBuffer;
use crate::{ErrorCode, JSValue, JsResult};

/// A shorter one is hashed by the caller.
const MIN_MESSAGE_LEN_FOR_POOL: usize = 64;

pub struct SubtleCrypto;

macro_rules! methods {
    ($($method:ident = $name:literal,)+) => {$(
        pub(crate) fn $method<'a>(this: JsLocal<'a>, cx: &mut JsScope<'a>, arguments: &'a [JsLocal<'a>]) -> JsResult<JSValue> {
            Call { method: $name, arguments }.run(cx, this, $method)
        }
    )+};
}

impl SubtleCrypto {
    pub(crate) fn create_for_realm<'a>(heap: &JsHeap<'a>) -> JSValue {
        Self.into_js(heap).to_js()
    }

    methods! {
        encrypt = "encrypt",
        decrypt = "decrypt",
        sign = "sign",
        verify = "verify",
        digest = "digest",
        generate_key = "generateKey",
        derive_key = "deriveKey",
        derive_bits = "deriveBits",
        import_key = "importKey",
        export_key = "exportKey",
        wrap_key = "wrapKey",
        unwrap_key = "unwrapKey",
        get_public_key = "getPublicKey",
        encapsulate_bits = "encapsulateBits",
        encapsulate_key = "encapsulateKey",
        decapsulate_bits = "decapsulateBits",
        decapsulate_key = "decapsulateKey",
    }
}

struct Call<'a> {
    method: &'static str,
    arguments: &'a [JsLocal<'a>],
}

#[derive(Clone, Copy)]
struct Argument<'a> {
    value: JsLocal<'a>,
    position: usize,
}

type Started<'a> = Fallible<'a, Outcome<'a>>;

impl<'a> Call<'a> {
    #[inline(never)]
    fn run(
        &self,
        cx: &mut JsScope<'a>,
        this: JsLocal<'a>,
        body: fn(&mut JsScope<'a>, &Self) -> Started<'a>,
    ) -> JsResult<JSValue> {
        settle::promise(cx, |cx| {
            if this.as_wrapper::<SubtleCrypto>().is_none() {
                let method = self.method;
                let message = format_args!(
                    "Can only call SubtleCrypto.{method} on instances of SubtleCrypto"
                );
                return Err(cx
                    .heap
                    .error_with_code(ErrorCode::ERR_INVALID_THIS, message)
                    .into());
            }
            body(cx, self)
        })
    }

    fn required<const N: usize>(&self, cx: &JsScope<'a>) -> Result<'a, [Argument<'a>; N]> {
        let values: &[_; N] =
            (self.arguments.first_chunk()).ok_or_else(|| cx.heap.not_enough_arguments())?;
        Ok(core::array::from_fn(|index| Argument {
            value: values[index],
            position: index + 1,
        }))
    }

    fn key(&self, cx: &JsScope<'a>, argument: Argument<'a>, name: &str) -> Result<'a, Arc<Key>> {
        CryptoKey::of(argument.value).ok_or_else(|| {
            let (position, method) = (argument.position, self.method);
            let message = format_args!("Argument {position} ('{name}') to SubtleCrypto.{method} must be an instance of CryptoKey");
            cx.heap.error_with_code(ErrorCode::ERR_INVALID_ARG_TYPE, message)
        })
    }

    fn format(&self, cx: &mut JsScope<'a>, argument: Argument<'a>) -> Result<'a, Format> {
        let name = argument.value.to_wtf_string(cx)?;
        let name = name.to_encoded_slice();
        let format = Format::ALL
            .iter()
            .find(|it| name.eq_ascii(it.name().as_bytes()));
        format.copied().ok_or_else(|| {
            let message = [
                EncodedSlice::latin1(b"Failed to execute '"),
                EncodedSlice::latin1(self.method.as_bytes()),
                EncodedSlice::latin1(b"' on 'SubtleCrypto': 1st argument '"),
                name,
                EncodedSlice::latin1(b"' is not a valid enum value of type KeyFormat."),
            ];
            cx.heap
                .error_with_code_of_parts(ErrorCode::ERR_INVALID_ARG_VALUE, message)
        })
    }

    /// To encrypt, sign or wrap, or to undo that.
    fn authorize(&self, key: &Key, algorithm: Algorithm, usage: Usages) -> webcrypto::Result<()> {
        InvalidAccess.unless(
            key.attributes().algorithm == algorithm,
            "Key algorithm mismatch",
        )?;
        if !key.attributes().usages.contains(usage) {
            return Err(InvalidAccess.with(format!("Unable to use this key to {}", self.method)));
        }
        Ok(())
    }

    fn check_usage(&self, name: &str, key: &Key, usage: Usages) -> webcrypto::Result<()> {
        if !key.attributes().usages.contains(usage) {
            return Err(InvalidAccess.with(format!("{name} does not have {} usage", self.method)));
        }
        Ok(())
    }

    fn authorize_derivation(
        &self,
        key: &Key,
        algorithm: Algorithm,
        usage: Usages,
    ) -> webcrypto::Result<()> {
        self.check_usage("baseKey", key, usage)?;
        InvalidAccess.unless(
            key.attributes().algorithm == algorithm,
            "Key algorithm mismatch",
        )
    }

    fn authorize_kem(
        &self,
        name: &str,
        key: &Key,
        algorithm: Algorithm,
        usage: Usages,
    ) -> webcrypto::Result<()> {
        InvalidAccess.unless(
            key.attributes().algorithm == algorithm,
            "key algorithm mismatch",
        )?;
        self.check_usage(name, key, usage)
    }
}

/// The three arguments that describe a key to make.
#[derive(Clone, Copy)]
struct NewKey<'a> {
    algorithm: Identifier<'a>,
    is_extractable: bool,
    usages: Usages,
}

impl<'a> NewKey<'a> {
    fn convert(
        cx: &mut JsScope<'a>,
        [algorithm, extractable, usages]: [JsLocal<'a>; 3],
    ) -> Result<'a, Self> {
        Ok(Self {
            algorithm: Identifier::convert(cx, algorithm)?,
            is_extractable: extractable.to_boolean(),
            usages: convert::usages(cx, usages)?,
        })
    }

    fn of(cx: &mut JsScope<'a>, arguments: [Argument<'a>; 3]) -> Result<'a, Self> {
        Self::convert(cx, arguments.map(|it| it.value))
    }

    fn attributes(self, algorithm: Algorithm) -> Attributes {
        Attributes {
            algorithm,
            is_extractable: self.is_extractable,
            usages: self.usages,
        }
    }

    fn normalize(self, cx: &mut JsScope<'a>) -> Fallible<'a, Import> {
        let (algorithm, params) = self.algorithm.for_import(cx)?;
        Ok(Import {
            attributes: self.attributes(algorithm),
            params,
            format: Format::RawSecret,
        })
    }
}

/// An import that lacks only its data.
struct Import {
    attributes: Attributes,
    params: ImportParams,
    format: Format,
}

impl Import {
    fn in_format(mut self, format: Format) -> webcrypto::Result<Self> {
        self.format = self.attributes.algorithm.import_format(format)?;
        Ok(self)
    }

    fn key(&self, data: KeyData<'_>) -> webcrypto::Result<Key> {
        Key::import(self.attributes, &self.params, data)
    }

    /// With bytes that were derived, unwrapped or decapsulated.
    fn finish<'a>(&self, cx: &mut JsScope<'a>, bytes: &Secret) -> Fallible<'a, JsLocal<'a>> {
        let key = match self.format {
            Format::Jwk => self.key(KeyData::Jwk(&json_web_key::parse(cx, bytes)?)),
            format => self.key(KeyData::Bytes(format, bytes)),
        };
        Ok(CryptoKey::create(&cx.heap, key?))
    }
}

fn encrypt<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    apply_cipher(cx, call, Direction::Encrypt, Usages::ENCRYPT)
}

fn decrypt<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    apply_cipher(cx, call, Direction::Decrypt, Usages::DECRYPT)
}

fn apply_cipher<'a>(
    cx: &mut JsScope<'a>,
    call: &Call<'a>,
    direction: Direction,
    usage: Usages,
) -> Started<'a> {
    let [algorithm, key, data] = call.required(cx)?;
    let algorithm = Identifier::convert(cx, algorithm.value)?;
    let key = call.key(cx, key, "key")?;
    let data = Buffer::convert(cx, data.value)?;

    let (algorithm, params) = algorithm.for_cipher(cx)?;
    data.check_len()?;
    call.authorize(&key, algorithm, usage)?;
    let work = data.with_bytes(&cx.heap, |data| {
        let cipher = Cipher::new(key, direction, params, data.len())?;
        let buffer = (cipher.buffer_len()).and_then(|len| UnexposedBuffer::try_padded(data, len));
        webcrypto::Result::Ok(Work::Cipher(cipher, buffer))
    });
    Ok(Outcome::Later(work?, None))
}

fn sign<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [algorithm, key, data] = call.required(cx)?;
    let algorithm = Identifier::convert(cx, algorithm.value)?;
    let key = call.key(cx, key, "key")?;
    let data = Buffer::convert(cx, data.value)?;

    let (algorithm, params) = algorithm.for_signature(cx)?;
    data.check_len()?;
    call.authorize(&key, algorithm, Usages::SIGN)?;
    Ok(Outcome::Later(
        Work::Sign(Signing::new(key, params, data)?),
        None,
    ))
}

fn verify<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [algorithm, key, signature, data] = call.required(cx)?;
    let algorithm = Identifier::convert(cx, algorithm.value)?;
    let key = call.key(cx, key, "key")?;
    let signature = Buffer::convert(cx, signature.value)?;
    let data = Buffer::convert(cx, data.value)?;

    let (algorithm, params) = algorithm.for_signature(cx)?;
    signature.check_len()?;
    data.check_len()?;
    call.authorize(&key, algorithm, Usages::VERIFY)?;
    let verification = Verification::new(key, params, signature, data)?;
    Ok(Outcome::Later(Work::Verify(verification), None))
}

fn digest<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [algorithm, data] = call.required(cx)?;
    let algorithm = Identifier::convert(cx, algorithm.value)?;
    let Ok(data) = Buffer::classify(data.value) else {
        let expected = c"ArrayBuffer, Buffer, TypedArray, or DataView";
        return Err(cx
            .throw_invalid_arg_type(c"data", expected, data.value)
            .into());
    };

    let hash = algorithm.for_digest(cx)?;
    data.check_len()?;
    let work = if data.len() < MIN_MESSAGE_LEN_FOR_POOL {
        Work::Done(data.with_bytes(&cx.heap, |it| hash.digest(it).map(Output::Digest)))
    } else {
        Work::Digest(hash, webcrypto::Source::copy(data)?)
    };
    Ok(Outcome::Later(work, None))
}

fn generate_key<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let arguments = call.required(cx)?;
    let new_key = NewKey::of(cx, arguments)?;

    let (algorithm, params) = new_key.algorithm.for_generation(cx)?;
    let wrap = |key| CryptoKey::create(&cx.heap, key);
    Ok(Outcome::Now(
        match Key::generate(new_key.attributes(algorithm), &params)? {
            Generated::Secret(key) => wrap(key),
            Generated::Pair { private, public } => {
                let pair = [
                    (Member::PrivateKey, wrap(private)),
                    (Member::PublicKey, wrap(public)),
                ];
                object(&cx.heap, &pair)?.as_value()
            }
        },
    ))
}

fn derivation(
    key: Arc<Key>,
    params: DeriveParams<impl webcrypto::Source, impl webcrypto::SecretSource>,
    bits: Option<u32>,
) -> webcrypto::Result<Work> {
    Derivation::new(key, params, bits).map(Work::Derive)
}

fn derive_key<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [algorithm, key, new_key @ ..] = call.required::<5>(cx)?;
    let algorithm = Identifier::convert(cx, algorithm.value)?;
    let key = call.key(cx, key, "baseKey")?;
    let new_key = NewKey::of(cx, new_key)?;

    let (algorithm, params) = algorithm.for_derivation(cx)?;
    let params = params.copy()?;
    let import = new_key.normalize(cx)?;
    let length = new_key.algorithm.for_key_length(cx)?;
    call.authorize_derivation(&key, algorithm, Usages::DERIVE_KEY)?;
    Ok(Outcome::Later(
        derivation(key, params, length.bits()?)?,
        Some(import),
    ))
}

fn derive_bits<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [algorithm, key] = call.required(cx)?;
    let algorithm = Identifier::convert(cx, algorithm.value)?;
    let key = call.key(cx, key, "baseKey")?;
    let length = call
        .arguments
        .get(2)
        .filter(|it| !it.is_undefined_or_null());
    let length = length.map(|&it| u32::convert(cx, it)).transpose()?;

    let (algorithm, params) = algorithm.for_derivation(cx)?;
    call.authorize_derivation(&key, algorithm, Usages::DERIVE_BITS)?;
    Ok(Outcome::Later(derivation(key, params, length)?, None))
}

fn import_key<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [format, data, new_key @ ..] = call.required::<5>(cx)?;
    let format = call.format(cx, format)?;
    let key = if format == Format::Jwk {
        let jwk = match Buffer::in_union(&cx.heap, data.value)? {
            Some(_) => None,
            None => Some(json_web_key::convert(cx, data.value)?),
        };
        let import = NewKey::of(cx, new_key)?.normalize(cx)?;
        import.key(KeyData::Jwk(&jwk.ok_or_else(|| Type.with("Type error"))?))
    } else {
        if matches!(Buffer::classify(data.value), Err(Refusal::NoBuffer)) {
            let message = format_args!(
                "Failed to execute 'importKey' on 'SubtleCrypto': 2nd argument is not instance of ArrayBuffer, Buffer, TypedArray, or DataView."
            );
            return Err(cx
                .heap
                .error_with_code(ErrorCode::ERR_INVALID_ARG_TYPE, message)
                .into());
        }
        let data = Buffer::convert(cx, data.value)?;
        let import = NewKey::of(cx, new_key)?.normalize(cx)?;
        data.check_len()?;
        let import = import.in_format(format)?;
        let key_of = |bytes: &[u8]| import.key(KeyData::Bytes(import.format, bytes));
        // A secret key is not parsed, only copied.
        if import.attributes.algorithm.has_key_pairs() {
            key_of(&Secret::from(webcrypto::Source::copy(data)?))
        } else {
            data.with_bytes(&cx.heap, key_of)
        }
    };
    Ok(Outcome::Now(CryptoKey::create(&cx.heap, key?)))
}

fn export_key<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [format, key] = call.required(cx)?;
    let format = call.format(cx, format)?;
    let key = call.key(cx, key, "key")?;

    Ok(Outcome::Now(match key.export(format)? {
        Exported::Bytes(bytes) => array_buffer(&cx.heap, &bytes)?,
        Exported::Jwk(jwk) => json_web_key::to_js(&cx.heap, &jwk)?,
    }))
}

fn cipher_of_key(
    key: Arc<Key>,
    direction: Direction,
    params: CipherParams<impl webcrypto::Source>,
    data: &[u8],
) -> webcrypto::Result<Work> {
    let cipher = Cipher::new(key, direction, params, data.len())?;
    let buffer = (cipher.buffer_len()).and_then(|len| Secret::try_padded(&[data], 0, len));
    Ok(Work::CipherOfKey(cipher, buffer))
}

fn wrap_key<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [format, key, wrapping_key, algorithm] = call.required(cx)?;
    let format = call.format(cx, format)?;
    let key = call.key(cx, key, "key")?;
    let wrapping_key = call.key(cx, wrapping_key, "wrappingKey")?;
    let algorithm = Identifier::convert(cx, algorithm.value)?;

    let (algorithm, params) = algorithm.for_wrapping(cx)?;
    call.authorize(&wrapping_key, algorithm, Usages::WRAP_KEY)?;
    let bytes = match key.export(format)? {
        Exported::Bytes(bytes) => bytes,
        // RFC 3394 wraps blocks of 8 bytes.
        Exported::Jwk(jwk) if algorithm == Algorithm::AesKw => json_web_key::stringify(&jwk, 8)?,
        Exported::Jwk(jwk) => json_web_key::stringify(&jwk, 1)?,
    };
    let Some(params) = params else {
        let wrapped = webcrypto::key_wrap(&wrapping_key, Direction::Encrypt, &bytes)?;
        return Ok(Outcome::Now(array_buffer(&cx.heap, &wrapped)?));
    };
    let work = cipher_of_key(wrapping_key, Direction::Encrypt, params, &bytes)?;
    Ok(Outcome::Later(work, None))
}

fn unwrap_key<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [format, wrapped, key, algorithm, new_key @ ..] = call.required::<7>(cx)?;
    let format = call.format(cx, format)?;
    let wrapped = Buffer::convert(cx, wrapped.value)?;
    let key = call.key(cx, key, "unwrappingKey")?;
    let algorithm = Identifier::convert(cx, algorithm.value)?;
    let new_key = NewKey::of(cx, new_key)?;

    // The one buffer that is read before the algorithms are.
    wrapped.check_len()?;
    let wrapped = webcrypto::Source::copy(wrapped)?;
    let (algorithm, params) = algorithm.for_wrapping(cx)?;
    let params = params.map(CipherParams::copy).transpose()?;
    let import = new_key.normalize(cx)?;
    call.authorize(&key, algorithm, Usages::UNWRAP_KEY)?;
    let import = import.in_format(format)?;
    let Some(params) = params else {
        let bytes = webcrypto::key_wrap(&key, Direction::Decrypt, &wrapped)?;
        return import.finish(cx, &bytes).map(Outcome::Now);
    };
    let work = cipher_of_key(key, Direction::Decrypt, params, &wrapped)?;
    Ok(Outcome::Later(work, Some(import)))
}

fn get_public_key<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [key, usages] = call.required(cx)?;
    let key = call.key(cx, key, "key")?;
    let usages = convert::usages(cx, usages.value)?;

    Ok(Outcome::Now(CryptoKey::create(
        &cx.heap,
        key.to_public(usages)?,
    )))
}

fn encapsulate_bits<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [algorithm, key] = call.required(cx)?;
    let algorithm = Identifier::convert(cx, algorithm.value)?;
    let key = call.key(cx, key, "encapsulationKey")?;

    let algorithm = algorithm.for_kem(cx)?;
    call.authorize_kem(
        "encapsulationKey",
        &key,
        algorithm,
        Usages::ENCAPSULATE_BITS,
    )?;
    let it = webcrypto::encapsulate(&key)?;
    let members = [
        (Member::SharedKey, array_buffer(&cx.heap, &it.shared_key)?),
        (Member::Ciphertext, array_buffer(&cx.heap, &it.ciphertext)?),
    ];
    Ok(Outcome::Now(object(&cx.heap, &members)?.as_value()))
}

fn encapsulate_key<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [algorithm, key, new_key @ ..] = call.required::<5>(cx)?;
    let algorithm = Identifier::convert(cx, algorithm.value)?;
    let key = call.key(cx, key, "encapsulationKey")?;
    let new_key = NewKey::of(cx, new_key)?;

    let algorithm = algorithm.for_kem(cx)?;
    let import = new_key.normalize(cx)?;
    call.authorize_kem("encapsulationKey", &key, algorithm, Usages::ENCAPSULATE_KEY)?;
    let it = webcrypto::encapsulate(&key)?;
    // Not in the order of `encapsulateBits`, as in Node.js.
    let members = [
        (Member::Ciphertext, array_buffer(&cx.heap, &it.ciphertext)?),
        (Member::SharedKey, import.finish(cx, &it.shared_key)?),
    ];
    Ok(Outcome::Now(object(&cx.heap, &members)?.as_value()))
}

fn decapsulate_bits<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [algorithm, key, ciphertext] = call.required(cx)?;
    let algorithm = Identifier::convert(cx, algorithm.value)?;
    let key = call.key(cx, key, "decapsulationKey")?;
    let ciphertext = Buffer::convert(cx, ciphertext.value)?;

    let algorithm = algorithm.for_kem(cx)?;
    ciphertext.check_len()?;
    call.authorize_kem(
        "decapsulationKey",
        &key,
        algorithm,
        Usages::DECAPSULATE_BITS,
    )?;
    let shared_key = webcrypto::decapsulate(&key, ciphertext)?;
    Ok(Outcome::Now(array_buffer(&cx.heap, &shared_key)?))
}

fn decapsulate_key<'a>(cx: &mut JsScope<'a>, call: &Call<'a>) -> Started<'a> {
    let [algorithm, key, ciphertext, new_key @ ..] = call.required::<6>(cx)?;
    let algorithm = Identifier::convert(cx, algorithm.value)?;
    let key = call.key(cx, key, "decapsulationKey")?;
    let ciphertext = Buffer::convert(cx, ciphertext.value)?;
    let new_key = NewKey::of(cx, new_key)?;

    let algorithm = algorithm.for_kem(cx)?;
    let import = new_key.normalize(cx)?;
    ciphertext.check_len()?;
    call.authorize_kem("decapsulationKey", &key, algorithm, Usages::DECAPSULATE_KEY)?;
    let shared_key = webcrypto::decapsulate(&key, ciphertext)?;
    import.finish(cx, &shared_key).map(Outcome::Now)
}
