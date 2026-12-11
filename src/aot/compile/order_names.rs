use bun_core::strings;
use rustc_hash::FxHashMap;

use crate::lower::MARK_OF_MINIFIED_NAME;
use crate::report::SourceTexts;

const WORDS_IN_FRONT_OF_NAME: usize = 6;

/// `F <file> <number> <kind> <hash> <position> <name>`
fn find_name_in_line(line: &[u8]) -> Option<usize> {
    if !line.starts_with(b"F ") {
        return None;
    }
    let mut name = 0;
    for _ in 0..WORDS_IN_FRONT_OF_NAME {
        name = strings::index_of_char_pos(line, b' ', name)? + 1;
    }
    Some(name)
}

fn rename_functions<'n>(
    order_files: &[u8],
    find_name: &dyn Fn(&[u8]) -> Option<&'n [u8]>,
) -> Vec<u8> {
    let mut renamed = Vec::with_capacity(order_files.len());
    for (index, line) in strings::split(order_files, b"\n").enumerate() {
        if index > 0 {
            renamed.push(b'\n');
        }
        let place = find_name_in_line(line).unwrap_or(line.len());
        let (before, name) = line.split_at(place);
        renamed.extend_from_slice(before);
        renamed.extend_from_slice(find_name(name).unwrap_or(name));
    }
    renamed
}

/// The order files with the names that this build lists its functions under: the short ones where it shows those, and the
/// written ones of the identifiers that it hides. The recorded build may have shown either. Without a name, a function is
/// found by its place in the file.
pub(super) fn put_listed_names(order_files: &[u8], texts: &SourceTexts) -> Vec<u8> {
    let written = texts.written_names();
    let mut listed: FxHashMap<&[u8], &[u8]> = FxHashMap::default();
    for (&short_name, &written_name) in &written {
        let (recorded, listed_name) = match short_name.split_first() {
            Some((&MARK_OF_MINIFIED_NAME, minified)) => (minified, written_name),
            _ => (written_name, short_name),
        };
        let named_alike = listed.entry(recorded).or_insert(listed_name);
        if *named_alike != listed_name {
            *named_alike = b"";
        }
    }
    rename_functions(order_files, &|name| match written.get(name) {
        Some(&written_name) if written_name != name => None,
        _ => listed.get(name).copied(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORDER: &[u8] = b"aot-order v1\nE main.ts\nM 0 ab\nF 0 0 b0 309474876 1:1 \nF 0 13 b0 - 8:173 ab\nF 0 2 o0 - 1:1 make it\nF 0 2\n";

    #[test]
    fn short_names_become_the_written_ones() {
        let mut texts = SourceTexts::default();
        texts.set_written_names(b"\x01ab\0later\0make it\0#hidden\0".to_vec());
        let renamed = put_listed_names(ORDER, &texts);
        let expected = ORDER.to_vec();
        let expected = String::from_utf8(expected).expect("the order is ASCII");
        let expected = expected.replace("8:173 ab", "8:173 later");
        assert_eq!(String::from_utf8(renamed).as_deref(), Ok(&*expected));
    }

    #[test]
    fn written_names_become_the_short_ones() {
        let mut texts = SourceTexts::default();
        texts.set_written_names(b"x\0ab\0y\0make it\0z\0make it\0".to_vec());
        let renamed = put_listed_names(ORDER, &texts);
        let expected = String::from_utf8(ORDER.to_vec()).expect("the order is ASCII");
        let expected = expected.replace("8:173 ab", "8:173 x");
        let expected = expected.replace("1:1 make it", "1:1 ");
        assert_eq!(String::from_utf8(renamed).as_deref(), Ok(&*expected));
    }

    #[test]
    fn short_names_stay_where_the_build_shows_them() {
        let mut texts = SourceTexts::default();
        texts.set_written_names(b"ab\0later\0q\0ab\0".to_vec());
        assert_eq!(put_listed_names(ORDER, &texts), ORDER);
    }
}
