use bun_ast::{Expr, ExprData, Loader, Log, Source, StoreResetGuard};
use bun_base64::vlq;
use bun_core::{StringView, strings};
use bun_parsers::json::ParsedJson;
use bun_paths::{Path, dirname_or_root};
use bun_resolver::data_url::DataURL;
use bun_sema::hir::FileBuilder;
use bun_sort::SortByNumber;
use bun_url::whatwg::{Parsed, file_url_from_string, path_from_file_url};

use crate::files::is_file;
use crate::filter::real_path_or_same;
use crate::find_places;
use crate::positions::Positions;
use crate::report::Warning;

/// The source map that a plugin appends to the code that it makes of a file. It says where to show what was counted.
pub(crate) struct InlineMap {
    /// Sorted, apart from each other, and not empty.
    segments: Vec<Segment>,
    /// Where code ends that is followed by code with a counter of its own. Sorted.
    ends_of_heads: Vec<u32>,
}

/// In bytes. Both go on up to the next mapping on the line.
struct Segment {
    code: (u32, u32),
    file: (u32, u32),
}

fn find_url<'a>(hir: &FileBuilder, code: &'a [u8]) -> Option<&'a [u8]> {
    let comments = hir.comments.iter().rev();
    let mut last = comments.take_while(|it| it.next_token_start as usize >= code.len());
    last.find_map(|it| match code.get(it.pos as usize..it.end as usize)? {
        [b'/', b'*', b'#' | b'@', inside @ .., b'*', b'/']
        | [b'/', b'/', b'#' | b'@', inside @ ..] => {
            inside.trim_ascii().strip_prefix(b"sourceMappingURL=")
        }
        _ => None,
    })
}

/// The standard says that it is a URL. Many tools write a path.
fn is_name_of(path: &[u8], root: &[u8], name: &[u8]) -> bool {
    let leads_to_file = |it: &[u8]| {
        is_file(it) && real_path_or_same(it).as_bytes() == real_path_or_same(path).as_bytes()
    };
    let (folder, as_path) = (dirname_or_root(path), Path::from_parts(&[root, name]));
    if name.is_empty() || leads_to_file(&Path::resolve(&[folder, &as_path])) {
        return true;
    }
    let url = match root {
        [] | [.., b'/'] => [root, name].concat(),
        _ => [root, name].join(&b'/'),
    };
    let on_this_host = || {
        let base = Parsed::from_string(&file_url_from_string(&StringView::borrow_utf8(path)))?;
        Parsed::from_string_with_base(&StringView::borrow_utf8(&url), Some(&base))
            .filter(|it| it.hostname().eql(&base.hostname()))
    };
    on_this_host().is_some_and(|it| leads_to_file(&path_from_file_url(&it.href()).to_utf8()))
}

/// For each of the sources.
fn find_file(map: &Expr, path: &[u8], file: &[u8]) -> Vec<bool> {
    let [names, texts] = [&b"sources"[..], b"sourcesContent"].map(|key| match map.get(key)?.data {
        ExprData::EArrayJSON(array) => Some(array),
        _ => None,
    });
    let root = map.get(b"sourceRoot");
    let root = root.as_ref().and_then(Expr::as_utf8_string_literal);
    let mut texts = texts.iter().flat_map(|it| it.get().items());
    (names.iter().flat_map(|it| it.get().items()))
        .map(|name| match texts.next().and_then(|it| it.as_str()) {
            Some(text) => strings::without_utf8_bom(text) == file,
            None => {
                (name.as_str()).is_some_and(|it| is_name_of(path, root.unwrap_or_default(), it))
            }
        })
        .collect()
}

fn decode(
    mappings: &[u8],
    are_file: &[bool],
    code: &Positions<'_>,
    file: &Positions<'_>,
) -> Option<Vec<Segment>> {
    // `vlq::decode` takes anything for a digit.
    let is_valid = |it: &u8| it.is_ascii_alphanumeric() || matches!(it, b'+' | b'/' | b',' | b';');
    mappings.iter().all(is_valid).then_some(())?;
    let (mut segments, mut on_line, mut starts_in_file) = (Vec::new(), Vec::new(), Vec::new());
    let mut fields = [0u32; 5];
    for (line, mappings) in strings::split(mappings, b";").enumerate() {
        fields[0] = 0;
        for mut rest in strings::tokenize(mappings, b",") {
            let mut count = 0;
            while !rest.is_empty() {
                let (field, delta) = (fields.get_mut(count)?, vlq::decode(rest, 0));
                *field = field.checked_add_signed(delta.value)?;
                rest = &rest[delta.start..];
                count += 1;
            }
            let [column, source, line_in_file, column_in_file, _] = fields;
            let in_file = match count {
                1 => None,
                4 | 5 if !*are_file.get(source as usize)? => None,
                4 | 5 => Some(file.rest_of_line(line_in_file as usize, column_in_file)?),
                _ => return None,
            };
            starts_in_file.extend(in_file.map(|it| it.0));
            on_line.push((code.rest_of_line(line, column)?, in_file));
        }
        on_line.sort_by_u32(|it| it.0.0);
        let mut all = on_line.drain(..).peekable();
        while let Some(((start, end_of_line), file)) = all.next() {
            let code = (start, all.peek().map_or(end_of_line, |it| it.0.0));
            segments.extend(
                file.filter(|_| code.0 < code.1)
                    .map(|file| Segment { code, file }),
            );
        }
    }
    starts_in_file.sort_numbers();
    for Segment { file, .. } in &mut segments {
        let next = starts_in_file.get(starts_in_file.partition_point(|&it| it <= file.0));
        // An empty range stands for what is not written.
        file.1 = next.map_or(file.1, |&it| it.min(file.1)).max(file.0 + 1);
    }
    Some(segments)
}

impl InlineMap {
    /// `starts`: of what has a counter of its own.
    pub(crate) fn find(
        hir: &FileBuilder,
        code: &Positions<'_>,
        (path, loader, file): (&[u8], Loader, &Positions<'_>),
        starts: impl Iterator<Item = u32>,
    ) -> Result<InlineMap, Option<Warning>> {
        let url = find_url(hir, code.text).filter(|it| it.starts_with(b"data:"));
        let url = url.ok_or(None)?;
        let json = (DataURL::parse_without_check(url).ok()).and_then(|it| it.decode_data().ok());
        let json = json.ok_or(Warning::HasInvalidMap)?;
        bun_ast::initialize_store();
        let _store = StoreResetGuard::new();
        let source = Source::init_path_string("sourcemap.json", &*json);
        let json =
            ParsedJson::parse_json(&source, &Log::init()).map_err(|_| Warning::HasInvalidMap)?;
        let are_file = find_file(&json.root, path, file.text);
        if !are_file.contains(&true) {
            return Err(Some(Warning::HasMapOfOtherText));
        }
        let segments = (json.root.get(b"mappings"))
            .and_then(|it| decode(it.as_utf8_string_literal()?, &are_file, code, file))
            .ok_or(Warning::HasInvalidMap)?;
        let has_no_code = || find_places(loader, file.text).is_some_and(|it| it.counters == 0);
        // How tools say that they have none.
        if segments.is_empty() && !(loader.is_javascript_like() && has_no_code()) {
            return Err(None);
        }
        let end_of_token_before = |start: u32| {
            let comments = &hir.comments;
            let first = comments.get(comments.partition_point(|it| it.next_token_start < start));
            let start = first.map_or(start, |it| it.pos.min(start));
            code.text[..start as usize].trim_ascii_end().len() as u32
        };
        let mut ends_of_heads: Vec<u32> = starts.map(end_of_token_before).collect();
        ends_of_heads.sort_numbers();
        Ok(InlineMap {
            segments,
            ends_of_heads,
        })
    }

    /// `None` if nothing is from the file that runs whenever its start does.
    pub(crate) fn in_file(&self, (start, end): (u32, u32)) -> Option<(u32, u32)> {
        let (all, ends) = (&self.segments, &self.ends_of_heads);
        let end_of_head = ends.get(ends.partition_point(|&it| it <= start));
        let first = all.get(all.partition_point(|it| it.code.1 <= start))?;
        (first.code.0 < end_of_head.map_or(end, |&it| it.min(end))).then(|| {
            let last = &all[all.partition_point(|it| it.code.0 < end) - 1];
            (first.file.0, first.file.1.max(last.file.1))
        })
    }
}
