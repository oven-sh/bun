//! `URL` without the engine, for `static_tier/system.h`. A URL that is returned lives until the next is, and so does a part.

use core::cell::RefCell;
use core::mem::ManuallyDrop;
use core::ptr::NonNull;

use bun_core::{WTFString, WTFStringImplExt as _, WTFStringImplStruct};
use bun_url::whatwg::Parsed;

struct Last {
    url: Option<Parsed>,
    base: Option<(WTFString, Parsed)>,
    part: Option<WTFString>,
}

thread_local! {
    static LAST: RefCell<ManuallyDrop<Last>> = const {
        RefCell::new(ManuallyDrop::new(Last { url: None, base: None, part: None }))
    };
}

/// Null if it is not valid. Otherwise it becomes the URL that the other functions use.
pub fn parse(
    input: &WTFStringImplStruct,
    base: Option<&WTFStringImplStruct>,
) -> Option<NonNull<WTFStringImplStruct>> {
    LAST.with_borrow_mut(|last| {
        if let Some(base) = base
            && !last
                .base
                .as_ref()
                .is_some_and(|it| it.0.eq_code_units(base))
        {
            last.base = Some((base.into(), super::parse_alone(base)?));
        }
        let url = match base.and(last.base.as_ref()) {
            Some((_, base)) => Parsed::from_wtf(input, Some(base)),
            None => Parsed::from_wtf(input, None),
        };
        super::is_acceptable(&url, input).then(|| last.url.insert(url).string().into())
    })
}

/// The parts are listed in `packages/bun-static/runtime/url.js`. Null if there is no memory.
pub fn part(part: u64) -> Option<NonNull<WTFStringImplStruct>> {
    LAST.with_borrow_mut(|last| {
        let url = last.url.as_ref()?;
        let text = match part {
            0 => super::protocol(url),
            1 => WTFString::try_copy(url.encoded_username()),
            2 => WTFString::try_copy(url.encoded_password()),
            3 => super::host(url),
            4 => WTFString::try_copy(url.host()),
            5 => super::port(url),
            6 => WTFString::try_copy(url.pathname()),
            7 => WTFString::try_copy(super::hash(url)),
            8 => WTFString::try_copy(super::search(url)),
            _ => super::origin(url),
        };
        NonNull::new(last.part.insert(text.ok()?).get())
    })
}

/// The URL, which stays as it is if the result would not be valid. Null if there is no memory.
pub fn change(part: u64, value: &WTFStringImplStruct) -> Option<NonNull<WTFStringImplStruct>> {
    LAST.with_borrow_mut(|last| {
        let current = last.url.as_mut()?;
        let (url, value) = (&mut current.clone(), value.to_encoded_slice());
        let is_kept = match part {
            0 => super::set_protocol(url, value),
            1 => super::set_username(url, value),
            2 => super::set_password(url, value),
            3 => super::set_host_and_port(url, value),
            4 => super::set_hostname(url, value),
            5 => super::set_port(url, value),
            6 => super::set_pathname(url, value),
            7 => super::set_hash(url, value),
            _ => super::set_search(url, value).map(|()| true).ok()?,
        };
        if is_kept && let Some(url) = super::parse_alone(url.string()) {
            *current = url;
        }
        Some(current.string().into())
    })
}

pub fn id_of_query(query: &super::URLSearchParams) -> u32 {
    query.static_id.0.get()
}

/// For a query that is given to a URL whose text already has it.
pub fn forget_change(query: &super::URLSearchParams) {
    query.has_changed.set(false);
}

/// About how many bytes a copy has.
pub fn size_of_copy(url: Option<&super::DOMURL>, query: Option<&super::URLSearchParams>) -> usize {
    url.map_or(0, |it| it.memory_cost())
        + query.map_or(0, |it| it.memory_cost() + 64 * it.get_size() as usize)
}

/// For `followText` of `static_tier/bridge.h`.
pub fn mark_copy(url: Option<&super::DOMURL>, query: Option<&super::URLSearchParams>, id: u32) {
    if let Some(url) = url {
        url.static_id.0.set(id);
    }
    if let Some(query) = query {
        query.static_id.0.set(id);
    }
}
