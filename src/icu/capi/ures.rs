//! `unicode/ures.h`

use crate::capi::ffi::{self, ErrorCode, NonNullHandle, NulStr, Null, Out, UBool, UChar};
use crate::common::uresbund::{self, UResourceBundle};
use crate::common::utypes::*;
use bun_icu_macros::capi;
use std::ffi::c_char;
use std::ptr::null;

/// `path` is null, `locale_id` is not.
#[capi]
fn ures_open(
    path: NulStr<u8>,
    locale_id: NulStr<u8>,
    status: ErrorCode,
) -> Option<Box<UResourceBundle>> {
    status.open(|| {
        let locale_id = locale_id.get().filter(|_| path.is_null());
        uresbund::ures_open(None, locale_id.ok_or(U_UNSUPPORTED_ERROR)?)
    })
}

/// `path` is null, `name` is not.
#[capi]
fn ures_openDirect(
    path: NulStr<u8>,
    name: NulStr<u8>,
    status: ErrorCode,
) -> Option<Box<UResourceBundle>> {
    status.open(|| {
        let name = name.get().filter(|_| path.is_null());
        uresbund::ures_open_direct(None, name.ok_or(U_UNSUPPORTED_ERROR)?)
    })
}

#[capi]
fn ures_close(bundle: Option<Box<UResourceBundle>>) {
    drop(bundle);
}

#[capi]
fn ures_getSize(bundle: Option<&UResourceBundle>) -> i32 {
    bundle.map_or(0, |bundle| ffi::to_int32(bundle.get_size()))
}

/// `bundle` is null, or the result of `ures_getNextResource` for an item that is not an alias. The result of
/// `ures_getByKey` and the target of an alias have their key only if files may replace the linked data.
#[capi]
fn ures_getKey(bundle: Option<&UResourceBundle>) -> *const c_char {
    let key = bundle.and_then(UResourceBundle::get_data_key);
    key.map_or(null(), |key| key.as_c_str().as_ptr())
}

#[capi]
fn ures_hasNext(bundle: Option<&UResourceBundle>) -> UBool {
    bundle.map_or(0, |bundle| UBool::from(bundle.has_next()))
}

/// Returns `fill_in`, with the next item in it unless the call fails. Without a `fill_in` the item is in a new bundle.
#[capi]
fn ures_getNextResource(
    bundle: Option<&mut UResourceBundle>,
    fill_in: Option<Box<UResourceBundle>>,
    status: ErrorCode,
) -> Option<Box<UResourceBundle>> {
    let Some(mut fill_in) = fill_in else {
        return status.open(|| bundle.non_null()?.get_next_resource());
    };
    let next = status.run(None, |_| bundle.non_null()?.get_next_resource().map(Some));
    if let Some(next) = next {
        *fill_in = next;
    }
    Some(fill_in)
}

#[capi]
fn ures_getByKey(
    bundle: Option<&UResourceBundle>,
    key: NulStr<u8>,
    fill_in: Null,
    status: ErrorCode,
) -> Option<Box<UResourceBundle>> {
    status.open(|| {
        let key = key.get().filter(|_| fill_in.is_null());
        bundle
            .non_null()?
            .get_by_key(key.ok_or(U_UNSUPPORTED_ERROR)?)
    })
}

#[capi]
fn ures_getStringByKey(
    bundle: Option<&UResourceBundle>,
    key: NulStr<u8>,
    len: Out<i32>,
    status: ErrorCode,
) -> *const UChar {
    status.run(null(), |_| {
        let (bundle, key) = (bundle.non_null()?, key.get().ok_or(U_UNSUPPORTED_ERROR)?);
        let string = bundle.get_data_string_by_key(key);
        if matches!(string, Err(U_RESOURCE_TYPE_MISMATCH)) && bundle.find_by_key(key)?.is_alias() {
            len.set(0);
        }
        let string = string?;
        len.set(string.units().len() as i32);
        Ok(string.as_ptr())
    })
}
