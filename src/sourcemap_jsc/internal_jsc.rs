//! JS testing bindings for `InternalSourceMap`. Keeps `src/sourcemap/` free of JSC types.

use bun_core::MutableString;
use bun_jsc::bindgen::{self, BufferSource, JsHeap, JsLocal};
use bun_sourcemap::internal_source_map::{self, InternalSourceMap};
use bun_sourcemap::{Ordinal, mapping};

use crate::generated_bindgen::internal_source_map::{InternalSourceMapMapping, ParsedMapping};

pub(crate) fn from_vlq<'a>(
    heap: &JsHeap<'a>,
    vlq: &[u8],
) -> bindgen::Result<'a, JsLocal<'a, BufferSource>> {
    let Ok(blob) = internal_source_map::from_vlq(vlq) else {
        return Err(heap.error(format_args!("InternalSourceMap.fromVLQ: invalid VLQ input")));
    };
    heap.create_uint8_array(&blob)
}

pub(crate) fn to_vlq<'a>(heap: &JsHeap<'a>, blob: &[u8]) -> bindgen::Result<'a, Vec<u8>> {
    let Some(ism) = InternalSourceMap::new(blob) else {
        return Err(heap.error(format_args!("InternalSourceMap.toVLQ: invalid blob")));
    };
    let mut out = MutableString::init_empty();
    ism.append_vlq_to(&mut out);
    Ok(out.list)
}

#[expect(
    clippy::needless_pass_by_value,
    reason = "the generated binding passes it"
)]
pub(crate) fn parse_mappings<'a>(
    heap: &JsHeap<'a>,
    mappings: &[u8],
    sources_count: f64,
    probes: Vec<f64>,
) -> bindgen::Result<'a, Vec<Option<ParsedMapping>>> {
    let options = mapping::ParseOptions {
        allow_names: true,
        sort: true,
    };
    let parsed = match mapping::parse(mappings, None, sources_count as i32, options) {
        Ok(parsed) => parsed,
        Err(fail) => {
            return Err(heap.error(format_args!("{} at {}", fail.err.message(), fail.loc.start)));
        }
    };
    let at = |position: f64| Ordinal::from_zero_based((position as i32).max(0));
    Ok(probes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&[line, column]| {
            let mapping = parsed.find_mapping(at(line), at(column))?;
            Some(ParsedMapping {
                generated_line: mapping.generated.lines.zero_based(),
                generated_column: mapping.generated.columns.zero_based(),
                original_line: mapping.original.lines.zero_based(),
                original_column: mapping.original.columns.zero_based(),
                source_index: mapping.source_index,
                name_index: mapping.name_index,
            })
        })
        .collect())
}

pub(crate) fn find<'a>(
    heap: &JsHeap<'a>,
    blob: &[u8],
    line: f64,
    col: f64,
) -> bindgen::Result<'a, Option<InternalSourceMapMapping>> {
    let Some(ism) = InternalSourceMap::new(blob) else {
        return Err(heap.error(format_args!("InternalSourceMap.find: invalid blob")));
    };
    let line = line as i32;
    let col = col as i32;
    if line < 0 || col < 0 {
        return Ok(None);
    }
    let Some(mapping) = ism.find(
        Ordinal::from_zero_based(line),
        Ordinal::from_zero_based(col),
    ) else {
        return Ok(None);
    };

    Ok(Some(InternalSourceMapMapping {
        generated_line: mapping.generated.lines.zero_based(),
        generated_column: mapping.generated.columns.zero_based(),
        original_line: mapping.original.lines.zero_based(),
        original_column: mapping.original.columns.zero_based(),
        source_index: mapping.source_index,
    }))
}
