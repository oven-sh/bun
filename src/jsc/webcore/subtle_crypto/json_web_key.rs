//! <https://w3c.github.io/webcrypto/#JsonWebKey-dictionary>

use bun_alloc::BabyVec;
use bun_core::{WTFString, WTFStringImplExt as _};
use bun_webcrypto::ErrorKind::{Data, Operation};
use bun_webcrypto::{
    ExportedJwk, ImportedJwk, KeyOps, Secret, Usages, encode_base64url, max_output_len,
};

use super::convert::{
    Convert, Dictionary, Member, TOO_LARGE, ascii, object, type_error, usage_named, usages_to_js,
};
use super::settle::Fallible;
use crate::bindgen::{JsHeap, JsLocal, JsScope, Result};
use crate::webcore::webidl::{for_each_in_sequence, sort_by_name, try_push};

fn sort_finds_duplicate(names: &mut [WTFString]) -> bool {
    sort_by_name(names, |it| it.to_encoded_slice());
    !names.is_sorted_by(|a, b| (a.to_encoded_slice().cmp_code_units(b.to_encoded_slice())).is_lt())
}

impl<'a> Convert<'a> for KeyOps {
    const NAME: &'static str = "sequence<DOMString>";
    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self> {
        let (mut usages, mut has_duplicates, mut others) = (Usages::empty(), false, BabyVec::new());
        for_each_in_sequence(cx, value, size_of::<WTFString>(), |cx, item| {
            let name = item.to_wtf_string(cx)?;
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
        Ok(Self {
            usages,
            has_duplicates: has_duplicates || sort_finds_duplicate(&mut others),
        })
    }
}

/// No key that has them can be imported, but a getter can tell that they are read.
struct OtherPrimes;

impl<'a> Convert<'a> for OtherPrimes {
    const NAME: &'static str = "sequence<RsaOtherPrimesInfo>";
    fn convert(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self> {
        for_each_in_sequence(cx, value, size_of::<[WTFString; 3]>(), |cx, item| {
            let prime = Dictionary::convert(&cx.heap, item, "RsaOtherPrimesInfo")?;
            for member in [Member::D, Member::R, Member::T] {
                prime.required::<WTFString>(cx, member)?;
            }
            Ok(())
        })?;
        Ok(Self)
    }
}

pub(super) fn convert<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, ImportedJwk> {
    let it = Dictionary::convert(&cx.heap, value, "JsonWebKey")?;
    Ok(ImportedJwk {
        alg: it.optional(cx, Member::Alg)?,
        crv: it.optional(cx, Member::Crv)?,
        d: it.optional(cx, Member::D)?,
        dp: it.optional(cx, Member::Dp)?,
        dq: it.optional(cx, Member::Dq)?,
        e: it.optional(cx, Member::E)?,
        ext: it.get(cx, Member::Ext)?.map(JsLocal::to_boolean),
        k: it.optional(cx, Member::K)?,
        key_ops: it.optional(cx, Member::KeyOps)?,
        kty: it.optional(cx, Member::Kty)?,
        n: it.optional(cx, Member::N)?,
        has_oth: it.optional::<OtherPrimes>(cx, Member::Oth)?.is_some(),
        p: it.optional(cx, Member::P)?,
        r#priv: it.optional(cx, Member::Priv)?,
        r#pub: it.optional(cx, Member::Pub)?,
        q: it.optional(cx, Member::Q)?,
        qi: it.optional(cx, Member::Qi)?,
        r#use: it.optional(cx, Member::Use)?,
        x: it.optional(cx, Member::X)?,
        y: it.optional(cx, Member::Y)?,
    })
}

pub(super) fn parse<'a>(cx: &mut JsScope<'a>, json: &[u8]) -> Fallible<'a, ImportedJwk> {
    let Some(value) = cx.heap.try_parse_secret_json(json)? else {
        return Err(Data
            .with("WrappedKey cannot be converted to a JSON object")
            .into());
    };
    Ok(convert(cx, value)?)
}

pub(super) fn to_js<'a>(heap: &JsHeap<'a>, jwk: &ExportedJwk) -> Fallible<'a, JsLocal<'a>> {
    let text = |text: Option<&str>| text.map_or(JsLocal::UNDEFINED, |it| ascii(heap, it));
    let bytes = |bytes: &Option<Secret>| -> Fallible<'a, _> {
        Ok(
            match encode_base64url(bytes.as_deref().unwrap_or_default())? {
                Some(text) => heap.try_create_latin1_string(&text)?.as_value(),
                None => JsLocal::UNDEFINED,
            },
        )
    };
    let key_ops = jwk
        .key_ops
        .map(|it| usages_to_js(heap, it.usages))
        .transpose()?;
    let members = [
        (Member::Alg, text(jwk.alg)),
        (Member::Crv, text(jwk.crv)),
        (Member::D, bytes(&jwk.d)?),
        (Member::Dp, bytes(&jwk.dp)?),
        (Member::Dq, bytes(&jwk.dq)?),
        (Member::E, bytes(&jwk.e)?),
        (
            Member::Ext,
            jwk.ext.map_or(JsLocal::UNDEFINED, JsLocal::boolean),
        ),
        (Member::K, bytes(&jwk.k)?),
        (
            Member::KeyOps,
            key_ops.map_or(JsLocal::UNDEFINED, JsLocal::as_value),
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
    ];
    Ok(object(heap, &members)?.as_value())
}

/// With spaces after it, up to a multiple of `block_len`. It calls a `toJSON` that objects inherit.
pub(super) fn stringify<'a>(
    cx: &mut JsScope<'a>,
    jwk: &ExportedJwk,
    block_len: usize,
) -> Fallible<'a, Secret> {
    let json = to_js(&cx.heap, jwk)?
        .to_js()
        .json_stringify(cx.global(), 0)?;
    Operation.unless(
        json.utf8_byte_length().next_multiple_of(block_len) <= max_output_len(),
        TOO_LARGE,
    )?;
    let json = json.to_utf8();
    let padded = Secret::try_padded(&[&json], b' ', json.len().next_multiple_of(block_len));
    Ok(padded.ok_or_else(|| Operation.with(TOO_LARGE))?)
}
