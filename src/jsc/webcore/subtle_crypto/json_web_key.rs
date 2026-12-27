//! <https://w3c.github.io/webcrypto/#JsonWebKey-dictionary>

use bun_alloc::BabyVec;
use bun_core::{WTFString, WTFStringImplExt as _, strings};
use bun_webcrypto::ErrorKind::Operation;
use bun_webcrypto::{
    self as webcrypto, ExportedJwk, ImportedJwk, KeyOps, Secret, Usages, encode_base64url,
    max_output_len,
};

use super::convert::{
    Dictionary, Member, Origin, TOO_LARGE, ascii, each_usage, name_of, object, type_error,
    usage_named, usages_to_js,
};
use super::settle::{Fallible, define_cause, take};
use crate::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use crate::webcore::webidl::{for_each_in_sequence, sort_by_name, try_push};
use crate::{DOMExceptionCode, ErrorCode, JSArray};

/// An array that has been parsed has no iterator.
fn for_each<'a>(
    cx: &mut JsScope<'a>,
    sequence: JsLocal<'a>,
    origin: Origin,
    element_size: usize,
    each: &mut dyn FnMut(&mut JsScope<'a>, JsLocal<'a>) -> Result<'a, ()>,
) -> Result<'a, ()> {
    let Some(array) = (sequence.downcast::<JSArray>()).filter(|_| origin == Origin::Parsed) else {
        return Ok(for_each_in_sequence(cx, sequence, element_size, each)?);
    };
    (0..array.length()).try_for_each(|index| {
        let element = sequence.to_js().get_index(cx.global(), index)?;
        let element = origin.admit(&cx.heap, JsLocal::new(&cx.heap, element));
        each(cx, element)
    })
}

fn sort_finds_duplicate(names: &mut [WTFString]) -> bool {
    sort_by_name(names, |it| it.to_encoded_slice());
    !names.is_sorted_by(|a, b| (a.to_encoded_slice().cmp_code_units(b.to_encoded_slice())).is_lt())
}

fn key_ops<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>, origin: Origin) -> Result<'a, KeyOps> {
    let (mut usages, mut has_duplicates, mut others) = (Usages::empty(), false, BabyVec::new());
    for_each(
        cx,
        value,
        origin,
        size_of::<WTFString>(),
        &mut |cx, item| {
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
        },
    )?;
    Ok(KeyOps {
        usages,
        has_duplicates: has_duplicates || sort_finds_duplicate(&mut others),
    })
}

/// No key that has them can be imported, but a getter can tell that they are read.
fn other_primes<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>, origin: Origin) -> Result<'a, ()> {
    for_each(
        cx,
        value,
        origin,
        size_of::<[WTFString; 3]>(),
        &mut |cx, item| {
            let prime = Dictionary::convert(&cx.heap, item, "RsaOtherPrimesInfo", origin)?;
            for member in [Member::D, Member::R, Member::T] {
                prime.required::<WTFString>(cx, member)?;
            }
            Ok(())
        },
    )
}

pub(super) fn convert<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, ImportedJwk> {
    read(cx, value, Origin::Argument)
}

fn read<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>, origin: Origin) -> Result<'a, ImportedJwk> {
    let it = Dictionary::convert(
        &cx.heap,
        origin.admit(&cx.heap, value),
        "JsonWebKey",
        origin,
    )?;
    Ok(ImportedJwk {
        alg: it.optional(cx, Member::Alg)?,
        crv: it.optional(cx, Member::Crv)?,
        d: it.optional(cx, Member::D)?,
        dp: it.optional(cx, Member::Dp)?,
        dq: it.optional(cx, Member::Dq)?,
        e: it.optional(cx, Member::E)?,
        ext: it.get(cx, Member::Ext)?.map(JsLocal::to_boolean),
        k: it.optional(cx, Member::K)?,
        key_ops: (it.get(cx, Member::KeyOps)?)
            .map(|it| key_ops(cx, it, origin))
            .transpose()?,
        kty: it.optional(cx, Member::Kty)?,
        n: it.optional(cx, Member::N)?,
        has_oth: (it.get(cx, Member::Oth)?)
            .map(|it| other_primes(cx, it, origin))
            .transpose()?
            .is_some(),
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

/// No error quotes the text, which can be a key that is not extractable.
fn read_json<'a>(cx: &mut JsScope<'a>, json: &[u8]) -> Result<'a, ImportedJwk> {
    let json = strings::without_utf8_bom(json);
    if !strings::is_valid_utf8(json) {
        let message = format_args!("The encoded data was not valid for encoding utf-8");
        return Err(
            (cx.heap).error_with_code(ErrorCode::ERR_ENCODING_INVALID_ENCODED_DATA, message)
        );
    }
    let Some(value) = cx.heap.try_parse_secret_json(json)? else {
        return Err((cx.heap).syntax_error(format_args!("The unwrapped key is not valid JSON")));
    };
    read(cx, value, Origin::Parsed)
}

pub(super) fn parse<'a>(cx: &mut JsScope<'a>, json: &[u8]) -> Result<'a, ImportedJwk> {
    let cause = match read_json(cx, json) {
        Ok(jwk) if jwk.kty.is_some() => return Ok(jwk),
        Ok(_) => None,
        Err(error) => Some(take(cx, error)?),
    };
    let message = format_args!("Invalid wrapped JWK key");
    let exception = (cx.heap).create_dom_exception(DOMExceptionCode::DataError, message);
    define_cause(&cx.heap, exception, cause);
    Err(Error::from_value(exception))
}

/// Those of a private RSA key.
const MAX_MEMBERS: usize = 12;

/// Of a member that is written. No text needs an escape in JSON.
enum Value {
    Text(&'static str),
    Base64Url(Secret),
    Boolean(bool),
    Usages(Usages),
}

fn members(jwk: &ExportedJwk) -> webcrypto::Result<Vec<(Member, Value)>> {
    let mut members = Vec::with_capacity(MAX_MEMBERS);
    // A number that is zero has no bytes, and is left out.
    let bytes = |it: &Option<Secret>| {
        let bytes = it.as_deref().filter(|it| !it.is_empty());
        (bytes.map(|it| encode_base64url(it).map(Value::Base64Url))).transpose()
    };
    let mut add = |member, value: Option<Value>| members.extend(value.map(|it| (member, it)));
    add(Member::Alg, jwk.alg.map(Value::Text));
    add(Member::Crv, jwk.crv.map(Value::Text));
    for (member, it) in [
        (Member::D, &jwk.d),
        (Member::Dp, &jwk.dp),
        (Member::Dq, &jwk.dq),
        (Member::E, &jwk.e),
    ] {
        add(member, bytes(it)?);
    }
    add(Member::Ext, jwk.ext.map(Value::Boolean));
    add(Member::K, bytes(&jwk.k)?);
    add(
        Member::KeyOps,
        jwk.key_ops.map(|it| Value::Usages(it.usages)),
    );
    add(Member::Kty, jwk.kty.map(Value::Text));
    for (member, it) in [
        (Member::N, &jwk.n),
        (Member::P, &jwk.p),
        (Member::Priv, &jwk.r#priv),
        (Member::Pub, &jwk.r#pub),
        (Member::Q, &jwk.q),
        (Member::Qi, &jwk.qi),
        (Member::X, &jwk.x),
        (Member::Y, &jwk.y),
    ] {
        add(member, bytes(it)?);
    }
    Ok(members)
}

pub(super) fn to_js<'a>(heap: &JsHeap<'a>, jwk: &ExportedJwk) -> Fallible<'a, JsLocal<'a>> {
    // On the stack, where the garbage collector sees them.
    let mut values = [(Member::Alg, JsLocal::UNDEFINED); MAX_MEMBERS];
    for ((member, value), slot) in members(jwk)?.into_iter().zip(&mut values) {
        let value = match value {
            Value::Text(text) => ascii(heap, text),
            Value::Base64Url(text) => (heap.try_create_latin1_string(&text))
                .map_err(|_| webcrypto::Error::from(Operation))?
                .as_value(),
            Value::Boolean(it) => JsLocal::boolean(it),
            Value::Usages(usages) => usages_to_js(heap, usages)?.as_value(),
        };
        *slot = (member, value);
    }
    Ok(object(heap, &values)?.as_value())
}

/// With spaces after it, up to a multiple of `block_len`.
pub(super) fn stringify(jwk: &ExportedJwk, block_len: usize) -> webcrypto::Result<Secret> {
    let (members, mut parts) = (members(jwk)?, Vec::<&[u8]>::new());
    for (member, value) in &members {
        let separator = if parts.is_empty() { b"{\"" } else { b",\"" };
        parts.extend([separator, name_of(*member).as_bytes(), b"\":"]);
        match value {
            Value::Text(text) => parts.extend([b"\"", text.as_bytes(), b"\""]),
            Value::Base64Url(text) => parts.extend([b"\"", &text[..], b"\""]),
            Value::Boolean(it) => parts.push(if *it { b"true" } else { b"false" }),
            Value::Usages(usages) => {
                parts.push(b"[");
                let names = each_usage().filter(|it| usages.contains(it.0));
                for (index, (_, _, name)) in names.enumerate() {
                    let separator: &[u8] = if index == 0 { b"\"" } else { b",\"" };
                    parts.extend([separator, name.as_bytes(), b"\""]);
                }
                parts.push(b"]");
            }
        }
    }
    parts.push(b"}");
    let len = (parts.iter().map(|it| it.len()).sum::<usize>()).next_multiple_of(block_len);
    let json = (len <= max_output_len()).then(|| Secret::try_padded(&parts, b' ', len));
    json.flatten().ok_or_else(|| Operation.with(TOO_LARGE))
}
