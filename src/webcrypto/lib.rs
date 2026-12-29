// This crate, and the files in src/boringssl/ that refer to this notice, are derived from WebKit:
//
// Copyright (C) 2013 Apple Inc. All rights reserved.
// Copyright (C) 2013, 2016 Apple Inc. All rights reserved.
// Copyright (C) 2013-2019 Apple Inc. All rights reserved.
// Copyright (C) 2016 Apple Inc. All rights reserved.
// Copyright (C) 2017 Apple Inc. All rights reserved.
// Copyright (C) 2017-2019 Apple Inc. All rights reserved.
// Copyright (C) 2023 Apple Inc. All rights reserved.
// Copyright (C) 2024 Apple Inc. All rights reserved.
// Copyright (C) 2026 Apple Inc. All rights reserved.
// Copyright (C) 2018 Sony Interactive Entertainment Inc.
// Copyright (C) 2020 Sony Interactive Entertainment Inc.
// Copyright (C) 2021 Sony Interactive Entertainment Inc.
// Copyright (C) 2022 Sony Interactive Entertainment Inc.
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
// The code for X25519 is derived from WebKit's CryptoAlgorithmX25519:
//
// Copyright (C) 2024 Apple Inc. All rights reserved.
// Copyright (C) 2023 Igalia S.L.
//
// This library is free software; you can redistribute it and/or
// modify it under the terms of the GNU Lesser General Public
// License as published by the Free Software Foundation; either
// version 2,1 of the License, or (at your option) any later version.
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

//! The keys and the algorithms of <https://w3c.github.io/webcrypto/> and
//! <https://wicg.github.io/webcrypto-modern-algos/>. `bun_jsc::webcore::SubtleCrypto` converts the
//! arguments and settles the promises. Nothing here runs JavaScript.
//!
//! A [`Key`] never changes. [`Cipher`], [`Signing`], [`Verification`] and [`Derivation`] are made on
//! the calling thread, own all that they need and run on any thread. An error of `new` rejects a
//! promise at once and one of `run` from the event loop, so a program can tell where a check is, and
//! from the message, in which order the checks are. Most messages are those of Node.js.

#![forbid(unsafe_code)]

mod akp;
mod algorithm;
mod cipher;
mod derivation;
mod ec;
mod error;
mod json;
mod jwk;
mod key;
mod okp;
mod rsa;
mod signature;
mod stored;
mod symmetric;

pub use akp::{decapsulate, encapsulate};
pub use algorithm::{Algorithm, Family, Format, Hash, KeyType, Usages};
pub use bun_boringssl::Secret;
pub use bun_boringssl::cipher::Direction;
pub use bun_boringssl::digest::Digest;
pub use bun_boringssl::pkey::{Curve, PKey, RsaPrivate};
pub use cipher::{Cipher, CipherParams, key_wrap};
pub use derivation::{Derivation, DeriveParams};
pub use error::{Cause, Error, ErrorKind, Result};
pub use json::{Json, JsonString, ToStringError};
pub use jwk::{ExportedJwk, ImportedJwk, Jwk, JwkString, KeyOps, encode_base64url};
pub use key::{
    Attributes, Details, Exported, GenerateParams, Generated, ImportParams, Key, KeyData,
};
pub use signature::{SignParams, Signing, Verification};
pub use stored::Stored;
pub use symmetric::LengthParams;

/// The most bytes in an argument.
pub const MAX_INPUT_LEN: usize = i32::MAX as usize;

/// The most bytes in a result: [`MAX_INPUT_LEN`], unless a test has lowered it.
pub fn max_output_len() -> usize {
    bun_core::String::max_length()
}

/// A buffer among the parameters. A getter that runs after it has been converted can still change or
/// detach it, so it is not read until its algorithm is normalized.
pub trait Source {
    fn copy(self) -> Result<Vec<u8>>;
}

/// It has been read.
impl Source for Vec<u8> {
    fn copy(self) -> Result<Vec<u8>> {
        Ok(self)
    }
}

impl<S: Source> Source for Option<S> {
    fn copy(self) -> Result<Vec<u8>> {
        self.map_or_else(|| Ok(Vec::new()), S::copy)
    }
}

/// A [`Source`] whose copy is zeroed when it is dropped.
pub trait SecretSource {
    fn copy_secret(self) -> Result<Secret>;
}

impl<S: Source> SecretSource for S {
    fn copy_secret(self) -> Result<Secret> {
        self.copy().map(Secret::from)
    }
}

/// It has been read.
impl SecretSource for Secret {
    fn copy_secret(self) -> Result<Secret> {
        Ok(self)
    }
}
