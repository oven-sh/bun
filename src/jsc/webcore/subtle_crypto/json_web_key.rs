//! <https://w3c.github.io/webcrypto/#JsonWebKey-dictionary>

use bun_alloc::{AllocError, BabyVec};
use bun_core::{WTFString, WTFStringImplExt as _, strings};
use bun_webcrypto::ErrorKind::Operation;
use bun_webcrypto::{
    self as webcrypto, ExportedJwk, ImportedJwk, Json, JwkString, KeyOps, Secret, ToStringError,
    Usages, encode_base64url, max_output_len,
};

use super::convert::{
    Convert, Dictionary, Member, TOO_LARGE, ascii, missing_member, name_of, object, type_error,
    usage_named, usage_names, usages_to_js,
};
use super::settle::{Fallible, define_cause, take};
use crate::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use crate::webcore::webidl::{for_each_in_sequence, not_a_sequence, sort_by_name, try_push};
use crate::{DOMExceptionCode, ErrorCode};

/// What a JWK is converted from.
pub(super) trait Input<'a>: Copy {
    type Dictionary;
    fn dictionary(self, heap: &JsHeap<'a>, name: &'static str) -> Result<'a, Self::Dictionary>;
    fn get(cx: &mut JsScope<'a>, of: &Self::Dictionary, member: Member)
    -> Result<'a, Option<Self>>;
    fn sequence(
        self,
        cx: &mut JsScope<'a>,
        element_size: usize,
        each: impl FnMut(&mut JsScope<'a>, Self) -> Result<'a, ()>,
    ) -> Result<'a, ()>;
    fn string(self, cx: &mut JsScope<'a>) -> Result<'a, JwkString>;
    fn is_truthy(self) -> bool;
}

impl<'a> Input<'a> for JsLocal<'a> {
    type Dictionary = Dictionary<'a>;

    fn dictionary(self, heap: &JsHeap<'a>, name: &'static str) -> Result<'a, Self::Dictionary> {
        Dictionary::convert(heap, self, name)
    }

    fn get(
        cx: &mut JsScope<'a>,
        of: &Self::Dictionary,
        member: Member,
    ) -> Result<'a, Option<Self>> {
        of.get(cx, member)
    }

    fn sequence(
        self,
        cx: &mut JsScope<'a>,
        element_size: usize,
        each: impl FnMut(&mut JsScope<'a>, Self) -> Result<'a, ()>,
    ) -> Result<'a, ()> {
        Ok(for_each_in_sequence(cx, self, element_size, each)?)
    }

    fn string(self, cx: &mut JsScope<'a>) -> Result<'a, JwkString> {
        Ok(JwkString::FromScript(self.to_wtf_string(cx)?))
    }

    fn is_truthy(self) -> bool {
        self.to_boolean()
    }
}

/// As if it were parsed in a new realm: <https://w3c.github.io/webcrypto/#concept-parse-a-jwk>
impl<'a> Input<'a> for Json<'_> {
    type Dictionary = [Option<Self>; Member::SPELLINGS.len()];

    fn dictionary(self, heap: &JsHeap<'a>, _: &'static str) -> Result<'a, Self::Dictionary> {
        if !(self.is_object() || self.is_array() || self.is_null()) {
            return Err(type_error(heap));
        }
        let mut values = [None; Member::SPELLINGS.len()];
        for (name, value) in self.members() {
            if let Some(&(member, _)) = Member::SPELLINGS
                .iter()
                .find(|(_, [it])| name.is_string(it))
            {
                values[member as usize] = Some(value);
            }
        }
        Ok(values)
    }

    fn get(_: &mut JsScope<'a>, of: &Self::Dictionary, member: Member) -> Result<'a, Option<Self>> {
        Ok(of[member as usize])
    }

    fn sequence(
        self,
        cx: &mut JsScope<'a>,
        _: usize,
        mut each: impl FnMut(&mut JsScope<'a>, Self) -> Result<'a, ()>,
    ) -> Result<'a, ()> {
        if self.is_object() {
            return Err(type_error(&cx.heap));
        }
        if !self.is_array() {
            return Err(not_a_sequence(&cx.heap));
        }
        self.elements().try_for_each(|it| each(cx, it))
    }

    fn string(self, cx: &mut JsScope<'a>) -> Result<'a, JwkString> {
        match self.try_to_string() {
            Ok(it) => Ok(JwkString::Unwrapped(it)),
            Err(ToStringError::NoPrimitive) => {
                Err(cx.heap.type_error(format_args!("No default value")))
            }
            Err(ToStringError::OutOfMemory) => Err(AllocError.into()),
        }
    }

    fn is_truthy(self) -> bool {
        self.to_boolean()
    }
}

fn sort_finds_duplicate(names: &mut [WTFString]) -> bool {
    sort_by_name(names, |it| it.to_encoded_slice());
    !names.is_sorted_by(|a, b| (a.to_encoded_slice().cmp_code_units(b.to_encoded_slice())).is_lt())
}

fn key_ops<'a>(cx: &mut JsScope<'a>, value: impl Input<'a>) -> Result<'a, KeyOps> {
    let (mut usages, mut has_duplicates, mut others) = (Usages::empty(), false, BabyVec::new());
    value.sequence(cx, size_of::<WTFString>(), |cx, item| {
        let name = match item.string(cx)? {
            JwkString::FromScript(it) => it,
            JwkString::Unwrapped(it) => {
                WTFString::try_utf16_with(it.code_units().count(), |mut to| {
                    it.code_units().for_each(|unit| to.append(&[unit]));
                })?
            }
        };
        if let Some(usage) = usage_named(name.to_encoded_slice()) {
            has_duplicates |= usages.contains(usage);
            usages |= usage;
        } else if !has_duplicates {
            try_push(&mut others, name).map_err(|_| type_error(&cx.heap))?;
            // A sort aborts if it gets no memory, so a list that repeats itself is kept short.
            if others.len().is_power_of_two() {
                has_duplicates = sort_finds_duplicate(&mut others);
            }
        }
        Ok(())
    })?;
    Ok(KeyOps {
        usages,
        has_duplicates: has_duplicates || sort_finds_duplicate(&mut others),
    })
}

/// No key that has them can be imported, but a getter can tell that they are read.
fn other_primes<'a, I: Input<'a>>(cx: &mut JsScope<'a>, value: I) -> Result<'a, ()> {
    const NAME: &str = "RsaOtherPrimesInfo";
    value.sequence(cx, size_of::<[WTFString; 3]>(), |cx, item| {
        let prime = item.dictionary(&cx.heap, NAME)?;
        for member in [Member::D, Member::R, Member::T] {
            I::get(cx, &prime, member)?
                .ok_or_else(|| missing_member(&cx.heap, NAME, member, WTFString::NAME))?
                .string(cx)?;
        }
        Ok(())
    })
}

pub(super) fn convert<'a, I: Input<'a>>(cx: &mut JsScope<'a>, value: I) -> Result<'a, ImportedJwk> {
    let dictionary = value.dictionary(&cx.heap, "JsonWebKey")?;
    let get = |cx: &mut JsScope<'a>, member| I::get(cx, &dictionary, member);
    let string =
        |cx: &mut JsScope<'a>, member| get(cx, member)?.map(|it| it.string(cx)).transpose();
    Ok(ImportedJwk {
        alg: string(cx, Member::Alg)?,
        crv: string(cx, Member::Crv)?,
        d: string(cx, Member::D)?,
        dp: string(cx, Member::Dp)?,
        dq: string(cx, Member::Dq)?,
        e: string(cx, Member::E)?,
        ext: get(cx, Member::Ext)?.map(I::is_truthy),
        k: string(cx, Member::K)?,
        key_ops: (get(cx, Member::KeyOps)?.map(|it| key_ops(cx, it))).transpose()?,
        kty: string(cx, Member::Kty)?,
        n: string(cx, Member::N)?,
        has_oth: (get(cx, Member::Oth)?.map(|it| other_primes(cx, it)))
            .transpose()?
            .is_some(),
        p: string(cx, Member::P)?,
        r#priv: string(cx, Member::Priv)?,
        r#pub: string(cx, Member::Pub)?,
        q: string(cx, Member::Q)?,
        qi: string(cx, Member::Qi)?,
        r#use: string(cx, Member::Use)?,
        x: string(cx, Member::X)?,
        y: string(cx, Member::Y)?,
    })
}

/// It makes no JavaScript value: an object inherits getters, and a string is freed as it is.
/// No error quotes the text, which can be a key that is not extractable.
pub(super) fn parse<'a>(cx: &mut JsScope<'a>, json: &[u8]) -> Result<'a, ImportedJwk> {
    let json = strings::without_utf8_bom(json);
    let jwk = if !strings::is_valid_utf8(json) {
        let message = format_args!("The encoded data was not valid for encoding utf-8");
        Err((cx.heap).error_with_code(ErrorCode::ERR_ENCODING_INVALID_ENCODED_DATA, message))
    } else if let Some(value) = Json::new(json)? {
        convert(cx, value)
    } else {
        Err((cx.heap).syntax_error(format_args!("The unwrapped key is not valid JSON")))
    };
    let cause = match jwk {
        Ok(jwk) if jwk.kty.is_some() => return Ok(jwk),
        Ok(_) => None,
        Err(error) => Some(take(cx, error)?),
    };
    let message = format_args!("Invalid wrapped JWK key");
    let exception = (cx.heap).create_dom_exception(DOMExceptionCode::DataError, message);
    define_cause(&cx.heap, exception, cause);
    Err(Error::from_value(exception))
}

/// Nothing in it has to be escaped in JSON.
enum Output {
    Text(&'static str),
    Base64(Secret),
    Boolean(bool),
    Usages(Usages),
}

const EXPORTED_MEMBERS: usize = 18;

fn members(jwk: &ExportedJwk) -> webcrypto::Result<[(Member, Option<Output>); EXPORTED_MEMBERS]> {
    let text = |text: Option<_>| text.map(Output::Text);
    // A number that is zero has no bytes, and is left out.
    let bytes = |bytes: &Option<Secret>| {
        let bytes = bytes.as_deref().filter(|it| !it.is_empty());
        (bytes.map(|it| encode_base64url(it).map(Output::Base64))).transpose()
    };
    Ok([
        (Member::Alg, text(jwk.alg)),
        (Member::Crv, text(jwk.crv)),
        (Member::D, bytes(&jwk.d)?),
        (Member::Dp, bytes(&jwk.dp)?),
        (Member::Dq, bytes(&jwk.dq)?),
        (Member::E, bytes(&jwk.e)?),
        (Member::Ext, jwk.ext.map(Output::Boolean)),
        (Member::K, bytes(&jwk.k)?),
        (
            Member::KeyOps,
            jwk.key_ops.map(|it| Output::Usages(it.usages)),
        ),
        (Member::Kty, text(jwk.kty)),
        (Member::N, bytes(&jwk.n)?),
        (Member::P, bytes(&jwk.p)?),
        (Member::Priv, bytes(&jwk.r#priv)?),
        (Member::Pub, bytes(&jwk.r#pub)?),
        (Member::Q, bytes(&jwk.q)?),
        (Member::Qi, bytes(&jwk.qi)?),
        (Member::X, bytes(&jwk.x)?),
        (Member::Y, bytes(&jwk.y)?),
    ])
}

pub(super) fn to_js<'a>(heap: &JsHeap<'a>, jwk: &ExportedJwk) -> Fallible<'a, JsLocal<'a>> {
    let members = members(jwk)?;
    let mut values = members.each_ref().map(|it| (it.0, JsLocal::UNDEFINED));
    for ((_, value), (_, output)) in values.iter_mut().zip(&members) {
        *value = match output {
            None => continue,
            Some(Output::Text(it)) => ascii(heap, it),
            Some(Output::Base64(it)) => (heap.try_create_latin1_string(it))
                .map_err(|_| webcrypto::Error::from(Operation))?
                .as_value(),
            Some(Output::Boolean(it)) => JsLocal::boolean(*it),
            Some(Output::Usages(it)) => usages_to_js(heap, *it)?.as_value(),
        };
    }
    Ok(object(heap, &values)?.as_value())
}

/// With spaces after it, up to a multiple of `block_len`. As [`parse`], it makes no JavaScript value.
pub(super) fn stringify(jwk: &ExportedJwk, block_len: usize) -> webcrypto::Result<Secret> {
    fn quoted(text: &[u8]) -> [&[u8]; 3] {
        [b"\"", text, b"\""]
    }
    let comma = |index| (index != 0).then_some(b",".as_slice());
    let members = members(jwk)?;
    let present = members
        .iter()
        .filter_map(|(member, it)| Some((*member, it.as_ref()?)));
    let mut parts: Vec<&[u8]> = vec![b"{"];
    for (index, (member, output)) in present.enumerate() {
        parts.extend(comma(index));
        parts.extend(quoted(name_of(member).as_bytes()));
        parts.push(b":");
        match output {
            Output::Text(it) => parts.extend(quoted(it.as_bytes())),
            Output::Base64(it) => parts.extend(quoted(it)),
            Output::Boolean(it) => parts.push(if *it { b"true" } else { b"false" }),
            Output::Usages(it) => {
                parts.push(b"[");
                for (index, name) in usage_names(*it).enumerate() {
                    parts.extend(comma(index));
                    parts.extend(quoted(name.as_bytes()));
                }
                parts.push(b"]");
            }
        }
    }
    parts.push(b"}");
    let len = (parts.iter().map(|it| it.len()).sum::<usize>()).next_multiple_of(block_len);
    Operation.unless(len <= max_output_len(), TOO_LARGE)?;
    Secret::try_padded(&parts, b' ', len).ok_or_else(|| Operation.with(TOO_LARGE))
}
