//! What JavaScript gets for a header block that was received.
#![forbid(unsafe_code)]

use bun_core::EncodedSlice;
use bun_jsc::bindgen::{Fresh, JsHeap, JsLocal, Result, to_js};
use bun_jsc::js_array::ArrayStorage;
use bun_jsc::{HTTPHeaderName, JSArray, JSString};

use super::outbound_fields::takes_one_value;
use crate::generated_bindgen::h2_frame_parser::H2PseudoHeader;

struct Lengths {
    /// With [`IS_SENSITIVE`].
    name: u32,
    value: u32,
}

const IS_SENSITIVE: u32 = 1 << 31;

#[derive(Default)]
pub(crate) struct InboundFields {
    /// The names, which are in lowercase, and the values.
    bytes: Vec<u8>,
    lengths: Vec<Lengths>,
}

fn find_pseudo_header(name: &[u8]) -> Option<H2PseudoHeader> {
    Some(match name {
        b":authority" => H2PseudoHeader::Authority,
        b":method" => H2PseudoHeader::Method,
        b":path" => H2PseudoHeader::Path,
        b":scheme" => H2PseudoHeader::Scheme,
        b":status" => H2PseudoHeader::Status,
        _ => return None,
    })
}

impl InboundFields {
    pub(crate) fn push(&mut self, name: &[u8], value: &[u8], is_sensitive: bool) {
        debug_assert!(name.len() < IS_SENSITIVE as usize);
        self.bytes.extend_from_slice(name);
        self.bytes.extend_from_slice(value);
        self.lengths.push(Lengths {
            name: name.len() as u32 | if is_sensitive { IS_SENSITIVE } else { 0 },
            value: value.len() as u32,
        });
    }

    pub(crate) fn clear(&mut self, max_retained_bytes: usize) {
        if self.bytes.capacity() > max_retained_bytes {
            self.bytes = Vec::new();
        }
        if self.lengths.capacity() * size_of::<Lengths>() > max_retained_bytes {
            self.lengths = Vec::new();
        }
        self.bytes.clear();
        self.lengths.clear();
    }

    pub(crate) fn memory_cost(&self) -> usize {
        self.bytes.capacity() + self.lengths.capacity() * size_of::<Lengths>()
    }

    /// `[rawHeaders, headers, sensitiveNames]`. `headers` is what `toHeaderObject()` of Node makes.
    pub(crate) fn to_js<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSArray>> {
        let strings = ArrayStorage::For(heap.empty_string().as_value());
        let raw = heap.create_array_of_holes(self.lengths.len() as u32 * 2, strings)?;
        let headers = heap.create_object_without_prototype();
        let sensitive = heap.create_array_of_holes(0, ArrayStorage::Undecided)?;
        let mut cookies = None::<JsLocal<'a, Fresh<'_, JSArray>>>;

        let mut rest = &self.bytes[..];
        for (lengths, index) in self.lengths.iter().zip((0..).step_by(2)) {
            let (name, after) = rest.split_at((lengths.name & !IS_SENSITIVE) as usize);
            let (value, after) = after.split_at(lengths.value as usize);
            rest = after;

            let known = HTTPHeaderName::from_bytes(name);
            let js_name = (known.map(|it| it.to_js_string(heap)))
                .or_else(|| find_pseudo_header(name).map(|it| it.to_js_string(heap)))
                .unwrap_or_else(|| heap.create_atom_string(EncodedSlice::latin1(name)));
            let value = heap.create_latin1_string(value);
            raw.put_element(heap, index, js_name.as_value())?;
            raw.put_element(heap, index + 1, value.as_value())?;
            if lengths.name & IS_SENSITIVE != 0 {
                sensitive.put_element(heap, sensitive.as_seen().length(), js_name.as_value())?;
            }

            let identifier = js_name.to_identifier();
            let value = if known == Some(HTTPHeaderName::SetCookie) {
                if let Some(cookies) = cookies {
                    cookies.put_element(heap, cookies.as_seen().length(), value.as_value())?;
                    continue;
                }
                let first = *cookies.insert(heap.create_array_of_holes(1, strings)?);
                first.put_element(heap, 0, value.as_value())?;
                first.as_seen().as_value()
            } else if let Some(existing) = headers.upcast().get_by_identifier(heap, &identifier) {
                let Some(existing) =
                    (existing.downcast::<JSString>()).filter(|_| !takes_one_value(name))
                else {
                    continue;
                };
                let is_cookie = known == Some(HTTPHeaderName::Cookie);
                let separator = heap.create_latin1_string(if is_cookie { b"; " } else { b", " });
                heap.concat_strings([existing, separator, value])?
                    .as_value()
            } else if name == b":status" {
                to_js::i32(heap, value.to_int32(heap)?)?
            } else {
                value.as_value()
            };
            (headers.upcast()).put_by_identifier(heap, &identifier, value)?;
        }

        let sensitive = sensitive.as_seen();
        let key = "nodejs.http2.sensitiveHeaders";
        (headers.upcast()).put_under_registered_symbol(heap, key, sensitive.as_value());
        let sensitive = match sensitive.length() {
            0 => JsLocal::UNDEFINED,
            _ => sensitive.as_value(),
        };
        let all = [
            raw.as_seen().as_value(),
            headers.as_seen().as_value(),
            sensitive,
        ];
        heap.create_array(all, to_js::any)
    }
}
