//! The source map that a bundled file links to. It comes from `node_modules`, so nothing in it is trusted.
//!
//! https://tc39.es/ecma426/

use core::ops::Range;

use bun_ast::E::{JsonValue, ObjectJSON};
use bun_core::{MutableString, strings};
use bun_sort::SortByNumber;

use crate::Error;
use crate::chunk::MAX_NAME_LEN;

#[derive(Clone, Copy)]
pub(crate) struct InputMapping {
    generated_column: i32,
    generated_line: i32,
    pub(crate) source_index: i32,
    pub(crate) original_line: i32,
    pub(crate) original_column: i32,
    /// Negative if there is none.
    pub(crate) original_name: i32,
}

/// Neither is negative.
fn sort_key(line: i32, column: i32) -> u64 {
    (u64::from(line as u32) << 32) | u64::from(column as u32)
}

impl InputMapping {
    fn position(&self) -> u64 {
        sort_key(self.generated_line, self.generated_column)
    }
}

pub enum SourceLocation {
    Url(Box<[u8]>),
    /// An absolute path.
    File(Box<[u8]>),
}

pub struct InputSource {
    pub location: SourceLocation,
    /// A JSON string.
    pub quoted_contents: Option<Box<[u8]>>,
}

impl InputSource {
    pub fn set_contents(&mut self, contents: &[u8]) {
        let mut quoted = MutableString::init_empty();
        quoted.list.reserve(contents.len() + contents.len() / 8 + 2);
        bun_core::handle_oom(bun_core::quote_for_json(contents, &mut quoted, false));
        self.quoted_contents = Some(quoted.to_owned_slice());
    }
}

#[derive(Default)]
pub struct InputSourceMap {
    pub sources: Vec<InputSource>,
    /// In `name_bytes`.
    names: Vec<Range<usize>>,
    name_bytes: Vec<u8>,
    /// Sorted by generated position.
    mappings: Vec<InputMapping>,
}

/// How many more bytes a map may take. A small one can repeat a long path or a large file.
pub struct Budget(pub usize);

impl Budget {
    pub fn spend(&mut self, bytes: usize) -> Result<(), Error> {
        self.0 = self.0.checked_sub(bytes).ok_or(Error::SourceMapTooLarge)?;
        Ok(())
    }
}

/// A decoder that uses signed 32-bit integers cannot read a larger VLQ.
const MAX_POSITION: i32 = 1 << 30;

fn array<'j>(object: &'j ObjectJSON, key: &[u8]) -> &'j [JsonValue] {
    (object.get(key).and_then(JsonValue::as_array)).map_or(&[], |array| array.items())
}

fn string<'j>(object: &'j ObjectJSON, key: &[u8]) -> &'j [u8] {
    (object.get(key).and_then(JsonValue::as_str)).unwrap_or_default()
}

fn integer(object: &ObjectJSON, key: &[u8]) -> i32 {
    match object.get(key) {
        Some(JsonValue::Number(number)) => number.value() as i32,
        _ => 0,
    }
}

/// Adds the VLQ at the start of `rest` to `value`, which has to stay in `valid`.
#[inline(always)]
fn read_field(rest: &mut &[u8], value: &mut i32, valid: Range<i32>) -> Option<()> {
    let (delta, after) = crate::vlq::decode_strict(rest)?;
    *rest = after;
    *value = value.checked_add(delta)?;
    valid.contains(value).then_some(())
}

fn is_end_of_mapping(rest: &[u8]) -> bool {
    matches!(rest, [] | [b',' | b';', ..])
}

impl InputSourceMap {
    /// Returns `None` if the map has no mappings. Needs this thread's AST store.
    pub fn parse(json: &[u8], budget: &mut Budget) -> Result<Option<Self>, Error> {
        let source = bun_ast::Source::init_path_string("sourcemap.json", json);
        let log = bun_ast::Log::init();
        let parsed = bun_parsers::json::ParsedJson::parse_json(&source, &log)
            .map_err(|_| Error::InvalidJSON)?;
        let bun_ast::ExprData::EObjectJSON(root) = parsed.root.data else {
            return Err(Error::InvalidSourceMap);
        };

        let mut map = Self::default();
        match root.get().get(b"sections") {
            None => map.add_section(root.get(), 0, 0, budget)?,
            Some(sections) => {
                for section in sections.as_array().ok_or(Error::InvalidSourceMap)?.items() {
                    let field = |key: &[u8]| section.as_object()?.get(key)?.as_object();
                    let offset = |key| field(b"offset").map_or(0, |offset| integer(offset, key));
                    if let Some(section_map) = field(b"map") {
                        map.add_section(section_map, offset(b"line"), offset(b"column"), budget)?;
                    }
                }
            }
        }

        if !map.mappings.is_sorted_by_key(InputMapping::position) {
            map.mappings.sort_by_number(InputMapping::position);
        }
        Ok((!map.mappings.is_empty()).then_some(map))
    }

    fn add_section(
        &mut self,
        section: &ObjectJSON,
        line_offset: i32,
        column_offset: i32,
        budget: &mut Budget,
    ) -> Result<(), Error> {
        let mut rest = string(section, b"mappings");
        let sources = array(section, b"sources");
        if integer(section, b"version") != 3 || rest.is_empty() || sources.is_empty() {
            return Ok(());
        }
        let source_root = string(section, b"sourceRoot");
        if line_offset < 0 || column_offset < 0 {
            return Err(Error::InvalidSourceMap);
        }
        budget
            .spend((size_of::<InputSource>() + source_root.len()).saturating_mul(sources.len()))?;

        let mut state = InputMapping {
            generated_line: line_offset,
            generated_column: column_offset,
            source_index: self.sources.len() as i32,
            original_line: 0,
            original_column: 0,
            original_name: self.names.len() as i32,
        };

        let separator: &[u8] = match source_root {
            [] | [.., b'/'] => b"",
            _ => b"/",
        };
        let sources_content = array(section, b"sourcesContent");
        for (i, url) in sources.iter().enumerate() {
            let url = url
                .as_str()
                .map(|url| strings::concat(&[source_root, separator, url]));
            let mut source = InputSource {
                location: SourceLocation::Url(url.unwrap_or_default()),
                quoted_contents: None,
            };
            if let Some(contents) = sources_content.get(i).and_then(JsonValue::as_str) {
                source.set_contents(contents);
            }
            self.sources.push(source);
        }
        for name in array(section, b"names") {
            let name = name.as_str().filter(|name| name.len() <= MAX_NAME_LEN);
            let start = self.name_bytes.len();
            self.name_bytes.extend_from_slice(name.unwrap_or_default());
            self.names.push(start..self.name_bytes.len());
        }

        let source_indices = state.source_index..self.sources.len() as i32;
        let name_indices = state.original_name..self.names.len() as i32;
        self.mappings.reserve(rest.len().div_ceil(b"AAAA,".len()));
        while let [first, after @ ..] = rest {
            if *first == b';' {
                state.generated_line = state.generated_line.saturating_add(1);
                state.generated_column = 0;
            }
            if is_end_of_mapping(rest) {
                rest = after;
                continue;
            }

            read_field(&mut rest, &mut state.generated_column, 0..i32::MAX)
                .ok_or(Error::InvalidGeneratedColumnValue)?;

            // A mapping with one field has no original location
            if is_end_of_mapping(rest) {
                continue;
            }

            read_field(&mut rest, &mut state.source_index, source_indices.clone())
                .ok_or(Error::InvalidSourceIndexValue)?;
            read_field(&mut rest, &mut state.original_line, 0..MAX_POSITION)
                .ok_or(Error::InvalidOriginalLineValue)?;
            read_field(&mut rest, &mut state.original_column, 0..MAX_POSITION)
                .ok_or(Error::InvalidOriginalColumnValue)?;

            let mut original_name = -1;
            if !is_end_of_mapping(rest) {
                read_field(&mut rest, &mut state.original_name, name_indices.clone())
                    .filter(|()| is_end_of_mapping(rest))
                    .ok_or(Error::InvalidNameIndexDelta)?;
                original_name = state.original_name;
            }
            self.mappings.push(InputMapping {
                original_name,
                ..state
            });
        }
        Ok(())
    }

    /// The last mapping on `line` that is not after `column`, like Mozilla's "source-map" library.
    pub(crate) fn find(&self, line: i32, column: i32, hint: &mut usize) -> Option<&InputMapping> {
        let position = sort_key(line, column);
        *hint = crate::partition_point_near(&self.mappings, *hint, |m| m.position() <= position);
        let mapping = self.mappings.get(hint.checked_sub(1)?)?;
        (mapping.generated_line == line).then_some(mapping)
    }

    pub(crate) fn original_name(&self, mapping: &InputMapping) -> Option<&[u8]> {
        let index = usize::try_from(mapping.original_name).ok()?;
        self.name_bytes.get(self.names.get(index)?.clone())
    }
}
