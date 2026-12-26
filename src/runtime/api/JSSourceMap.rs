//! This implements the JavaScript SourceMap class from Node.js.
//! https://github.com/nodejs/node/blob/v26.12.1/lib/internal/source_map/source_map.js

use bun_base64::zig_base64::STANDARD_ALPHABET_CHARS;
use bun_core::strings::CodeUnits;
use bun_jsc::bindgen::{JsLocal, JsScope, JsStructure, JsWrapper};
use bun_jsc::{JSGlobalObject, JSValue, JsResult, bun_string_jsc};
use bun_sort::SharedSort;

use crate::generated_bindgen::sourcemap::js_SourceMap as js;

const NO_VALUE: u32 = u32::MAX;

struct Entry {
    generated_line: f64,
    generated_column: f64,
    /// NaN for a segment that has a generated column only.
    original_line: f64,
    original_column: f64,
    /// Indices into the array in the `values` field.
    source: u32,
    name: u32,
}

pub(crate) struct JSSourceMap {
    entries: Box<[Entry]>,
}

/// `[id, url, lineLengths]` of the `sourceMappingURL` comment that was kept for the module at `path`, or `true` if `known_id` is its id.
pub(crate) fn own_source_map(
    cx: &mut JsScope<'_>,
    path: &bun_core::String,
    known_id: f64,
) -> JsResult<JSValue> {
    let global = cx.global();
    let source_mappings = &global.bun_vm().source_mappings;
    let path_utf8 = path.to_utf8();
    let Some(chained) = source_mappings.own_source_map(path_utf8.slice()) else {
        return Ok(JSValue::UNDEFINED);
    };
    if Bun__wasCommonJSModuleCollected(global, path) {
        source_mappings.forget_own_source_map(path_utf8.slice());
        return Ok(JSValue::UNDEFINED);
    }
    let own = chained.own();
    if f64::from(own.id()) == known_id {
        return Ok(JSValue::TRUE);
    }
    let url = bun_string_jsc::create_utf8_for_js(global, own.url())?;
    let line_lengths =
        JSValue::create_array_from_iter(global, own.line_lengths().iter(), |length| {
            Ok(JSValue::js_number(f64::from(*length)))
        })?;
    JSValue::create_array_from_slice(
        global,
        &[JSValue::js_number(f64::from(own.id())), url, line_lengths],
    )
}

/// `[json, baseURL]`
pub(crate) fn read_source_map(
    cx: &mut JsScope<'_>,
    module_url: &bun_core::String,
    url: &bun_core::String,
) -> JsResult<JSValue> {
    let global = cx.global();
    let Some((json, base)) =
        bun_jsc::saved_source_map::read_own_source_map(module_url.clone(), url.to_utf8().slice())
    else {
        return Ok(JSValue::UNDEFINED);
    };
    let json = bun_string_jsc::create_utf8_for_js(global, &json)?;
    let base = bun_string_jsc::create_utf8_for_js(global, base.to_utf8().slice())?;
    JSValue::create_array_from_slice(global, &[json, base])
}

static DIGITS: [u8; 256] = {
    let mut digits = [0; 256];
    let mut digit = 0;
    while digit < STANDARD_ALPHABET_CHARS.len() {
        digits[STANDARD_ALPHABET_CHARS[digit] as usize] = digit as u8;
        digit += 1;
    }
    digits
};

fn is_separator(c: u8) -> bool {
    matches!(c, b',' | b';')
}

struct Mappings<'a> {
    text: &'a [u8],
    position: usize,
}

impl Mappings<'_> {
    fn peek(&self) -> Option<u8> {
        self.text.get(self.position).copied()
    }

    fn is_at_separator(&self) -> bool {
        self.peek().is_some_and(is_separator)
    }

    /// The number of entries, unless the text is malformed.
    fn count_segments(&self) -> usize {
        let Some((&first, rest)) = self.text.split_first() else {
            return 0;
        };
        // At most every other byte starts a segment, so a chunk's count fits a `u8`, which vectorizes best.
        const CHUNK_LEN: usize = 256;
        let mut count = usize::from(!is_separator(first));
        for (before, chunk) in self.text.chunks(CHUNK_LEN).zip(rest.chunks(CHUNK_LEN)) {
            let starts = (before.iter().zip(chunk))
                .map(|(&before, &c)| u8::from(is_separator(before) & !is_separator(c)));
            count += usize::from(starts.sum::<u8>());
        }
        count
    }

    /// What is not a base64 digit, the end of the text too, is read as a zero.
    fn decode_vlq(&mut self) -> f64 {
        let mut result: u32 = 0;
        let mut shift: u32 = 0;
        loop {
            let digit = u32::from(self.peek().map_or(0, |c| DIGITS[usize::from(c)]));
            self.position += 1;
            result = result.wrapping_add((digit & 31).wrapping_shl(shift));
            shift = shift.wrapping_add(5);
            if digit & 32 == 0 {
                break;
            }
        }
        let magnitude = (result >> 1) as i32;
        f64::from(if result & 1 == 0 {
            magnitude
        } else {
            -magnitude | i32::MIN
        })
    }
}

/// A run of the `values` array.
#[derive(Clone, Copy)]
struct Run {
    start: u32,
    len: u32,
}

impl Run {
    fn append(global: &JSGlobalObject, values: JSValue, list: JSValue) -> JsResult<Run> {
        let start = values.get_length(global)? as u32;
        let length = length_of(global, list)?.min(NO_VALUE - start);
        let mut len = 0;
        while len < length {
            let value = list.get_index(global, len)?;
            // The `length` of an object is whatever the JSON says.
            if value.is_undefined() && !list.is_array() {
                break;
            }
            values.put_index(global, start + len, value)?;
            len += 1;
        }
        Ok(Run { start, len })
    }

    fn at(self, index: f64) -> u32 {
        if index >= 0.0 && index < f64::from(self.len) {
            self.start + index as u32
        } else {
            NO_VALUE
        }
    }
}

fn member(global: &JSGlobalObject, object: JSValue, name: &str) -> JsResult<JSValue> {
    if object.is_undefined_or_null() {
        return Err(global.throw_type_error(format_args!(
            "Cannot read properties of {} (reading '{name}')",
            if object.is_null() {
                "null"
            } else {
                "undefined"
            },
        )));
    }
    if !object.is_object() {
        return Ok(JSValue::UNDEFINED);
    }
    Ok(object.get(global, name)?.unwrap_or(JSValue::UNDEFINED))
}

fn length_of(global: &JSGlobalObject, list: JSValue) -> JsResult<u32> {
    if list.is_string() {
        return Ok(list.get_length(global)? as u32);
    }
    Ok(member(global, list, "length")?.to_number(global)? as u32)
}

fn parse_map(
    global: &JSGlobalObject,
    map: JSValue,
    mut line: f64,
    mut column: f64,
    values: JSValue,
    entries: &mut Vec<Entry>,
) -> JsResult<()> {
    let sources = member(global, map, "sources")?;
    let sources = Run::append(global, values, sources)?;
    let names = member(global, map, "names")?;
    let names = if names.is_object() {
        Run::append(global, values, names)?
    } else {
        Run { start: 0, len: 0 }
    };

    let mappings = member(global, map, "mappings")?;
    if mappings.is_undefined_or_null() {
        return Err(global.throw_type_error(format_args!(
            "String.prototype.charAt called on null or undefined"
        )));
    }
    if !mappings.is_string() {
        return Ok(());
    }
    let mappings = mappings.to_bun_string(global)?;
    let narrowed: Vec<u8>;
    let text = match mappings.to_encoded_slice().code_units() {
        CodeUnits::U8(units) => units,
        CodeUnits::U16(units) => {
            // Each code unit is one digit, and `u8::MAX` is not in the alphabet.
            narrowed = (units.iter())
                .map(|&unit| u8::try_from(unit).unwrap_or(u8::MAX))
                .collect();
            &narrowed
        }
    };
    let mut mappings = Mappings { text, position: 0 };
    // The count is too high for malformed text.
    const MAX_RESERVED_ENTRIES: usize = 1 << 20;
    entries.reserve(mappings.count_segments().min(MAX_RESERVED_ENTRIES));

    let (mut source, mut original_line, mut original_column, mut name) = (0.0, 0.0, 0.0, 0.0);
    loop {
        if mappings.peek() == Some(b',') {
            mappings.position += 1;
        } else {
            while mappings.peek() == Some(b';') {
                line += 1.0;
                column = 0.0;
                mappings.position += 1;
            }
            if mappings.peek().is_none() {
                return Ok(());
            }
        }

        column += mappings.decode_vlq();
        let mut entry = Entry {
            generated_line: line,
            generated_column: column,
            original_line: f64::NAN,
            original_column: f64::NAN,
            source: NO_VALUE,
            name: NO_VALUE,
        };
        if !mappings.is_at_separator() {
            source += mappings.decode_vlq();
            original_line += mappings.decode_vlq();
            original_column += mappings.decode_vlq();
            entry.source = sources.at(source);
            entry.original_line = original_line;
            entry.original_column = original_column;
            if !mappings.is_at_separator() {
                name += mappings.decode_vlq();
                entry.name = names.at(name);
            }
        }
        entries.push(entry);
    }
}

fn value_at(global: &JSGlobalObject, this_value: JSValue, index: u32) -> JsResult<JSValue> {
    match js::values_get_cached(this_value) {
        Some(values) if index != NO_VALUE => values.get_index(global, index),
        _ => Ok(JSValue::UNDEFINED),
    }
}

fn clone_payload(global: &JSGlobalObject, payload: JSValue) -> JsResult<JSValue> {
    bun_jsc::call_zero_is_throw(global, || Bun__cloneSourceMapPayload(global, payload))
}

impl JSSourceMap {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        structure: JsStructure<'a, Self>,
        payload: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> JsResult<JsWrapper<'a, Self>> {
        let global = cx.global();
        let options = options.to_js();
        let line_lengths = if options.is_undefined() {
            options
        } else {
            member(global, options, "lineLengths")?
        };

        let payload = payload.to_js();
        global.validate_object("payload", payload, Default::default())?;
        let payload = clone_payload(global, payload)?;

        let values = JSValue::create_empty_array(global, 0)?;
        let mut entries = Vec::new();
        let sections = member(global, payload, "sections")?;
        if sections.to_boolean() {
            for i in 0..length_of(global, sections)? {
                let section = sections.get_index(global, i)?;
                let map = member(global, section, "map")?;
                let offset = member(global, section, "offset")?;
                let line = member(global, offset, "line")?.to_number(global)?;
                let column = member(global, offset, "column")?.to_number(global)?;
                parse_map(global, map, line, column, values, &mut entries)?;
            }
        } else {
            parse_map(global, payload, 0.0, 0.0, values, &mut entries)?;
        }
        let by_position = |a: &Entry, b: &Entry| {
            (a.generated_line.total_cmp(&b.generated_line))
                .then(a.generated_column.total_cmp(&b.generated_column))
        };
        if !entries.is_sorted_by(|a, b| by_position(a, b).is_le()) {
            entries.shared_sort_by(by_position);
        }
        let has_line_lengths = line_lengths.is_array() && line_lengths.get_length(global)? > 0;

        let this_value = structure.create(
            &cx.heap,
            JSSourceMap {
                entries: entries.into_boxed_slice(),
            },
        );

        let global = cx.global();
        js::own_payload_set_cached(this_value.to_js(), global, payload);
        js::values_set_cached(this_value.to_js(), global, values);
        if has_line_lengths {
            js::own_line_lengths_set_cached(this_value.to_js(), global, line_lengths);
        }

        Ok(this_value)
    }

    pub(crate) fn estimated_size(&self) -> usize {
        core::mem::size_of_val(&*self.entries)
    }

    pub(crate) fn get_payload<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
    ) -> JsResult<JSValue> {
        match js::own_payload_get_cached(this_value.to_js()) {
            Some(payload) => clone_payload(cx.global(), payload),
            None => Ok(JSValue::UNDEFINED),
        }
    }

    pub(crate) fn get_line_lengths<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
    ) -> JsResult<JSValue> {
        let Some(lengths) = js::own_line_lengths_get_cached(this_value.to_js()) else {
            return Ok(JSValue::UNDEFINED);
        };
        let global = cx.global();
        let copy = JSValue::create_empty_array(global, 0)?;
        Run::append(global, copy, lengths)?;
        Ok(copy)
    }

    /// The last entry that does not start after the position.
    fn find(&self, line: f64, column: f64) -> Option<&Entry> {
        let is_before = |entry: &Entry| {
            line < entry.generated_line
                || (line == entry.generated_line && column < entry.generated_column)
        };
        let (mut first, mut count) = (0, self.entries.len());
        while count > 1 {
            let step = count >> 1;
            if is_before(&self.entries[first + step]) {
                count = step;
            } else {
                first += step;
                count -= step;
            }
        }
        (self.entries.get(first)).filter(|entry| first != 0 || !is_before(entry))
    }

    pub(crate) fn find_origin<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        line_number: JsLocal<'a>,
        column_number: JsLocal<'a>,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        let line_number = line_number.to_js().to_number(global)?;
        let column_number = column_number.to_js().to_number(global)?;
        let Some(entry) = self.find(line_number - 1.0, column_number - 1.0) else {
            return Ok(JSValue::create_empty_object(global, 0));
        };
        let source = value_at(global, this_value.to_js(), entry.source)?;
        if source.is_undefined() {
            return Ok(JSValue::create_empty_object(global, 0));
        }
        Ok(Bun__createNodeModuleSourceMapOriginObject(
            global,
            value_at(global, this_value.to_js(), entry.name)?,
            source,
            JSValue::js_number(entry.original_line + (line_number - entry.generated_line)),
            JSValue::js_number(entry.original_column + (column_number - entry.generated_column)),
        ))
    }

    pub(crate) fn find_entry<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        line_offset: JsLocal<'a>,
        column_offset: JsLocal<'a>,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        let line_offset = line_offset.to_js().to_number(global)?;
        let column_offset = column_offset.to_js().to_number(global)?;
        let Some(entry) = self.find(line_offset, column_offset) else {
            return Ok(JSValue::create_empty_object(global, 0));
        };
        let original = |position: f64| {
            if position.is_nan() {
                JSValue::UNDEFINED
            } else {
                JSValue::js_number(position)
            }
        };
        let source = value_at(global, this_value.to_js(), entry.source)?;
        let name = value_at(global, this_value.to_js(), entry.name)?;
        Ok(Bun__createNodeModuleSourceMapEntryObject(
            global,
            JSValue::js_number(entry.generated_line),
            JSValue::js_number(entry.generated_column),
            source,
            original(entry.original_line),
            original(entry.original_column),
            name,
        ))
    }
}

// Hand-written in `src/jsc/modules/NodeModuleModule.cpp`.
unsafe extern "C" {
    safe fn Bun__cloneSourceMapPayload(globalObject: &JSGlobalObject, payload: JSValue) -> JSValue;

    safe fn Bun__wasCommonJSModuleCollected(
        globalObject: &JSGlobalObject,
        filename: &bun_core::String,
    ) -> bool;

    safe fn Bun__createNodeModuleSourceMapOriginObject(
        globalObject: &JSGlobalObject,
        name: JSValue,
        file_name: JSValue,
        line_number: JSValue,
        column_number: JSValue,
    ) -> JSValue;

    safe fn Bun__createNodeModuleSourceMapEntryObject(
        globalObject: &JSGlobalObject,
        generatedLine: JSValue,
        generatedColumn: JSValue,
        source: JSValue,
        originalLine: JSValue,
        originalColumn: JSValue,
        name: JSValue,
    ) -> JSValue;
}
