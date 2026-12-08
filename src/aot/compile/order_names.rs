use rustc_hash::FxHashMap;

use crate::lower::MARK_OF_MINIFIED_NAME;
use crate::report::SourceTexts;

const WORDS_IN_FRONT_OF_NAME: usize = 6;

/// `F <file> <number> <kind> <hash> <position> <name>`
fn find_name_in_line(line: &[u8]) -> Option<usize> {
    let mut spaces = line.iter().enumerate().filter(|it| *it.1 == b' ');
    let last_in_front = spaces.nth(WORDS_IN_FRONT_OF_NAME - 1)?.0;
    line.starts_with(b"F ").then_some(last_in_front + 1)
}

fn rename_functions<'n>(
    order_files: &[u8],
    find_name: &dyn Fn(&[u8]) -> Option<&'n [u8]>,
) -> Vec<u8> {
    let mut renamed = Vec::with_capacity(order_files.len());
    for line in order_files.split_inclusive(|&byte| byte == b'\n') {
        let text = line.strip_suffix(b"\n").unwrap_or(line);
        let place = find_name_in_line(text).unwrap_or(text.len());
        let name = &text[place..];
        renamed.extend_from_slice(&text[..place]);
        renamed.extend_from_slice(find_name(name).unwrap_or(name));
        renamed.extend_from_slice(&line[text.len()..]);
    }
    renamed
}

/// The order files as a build lists functions that shows none of their names. Where identifiers are minified, the recorded
/// build showed the short names.
pub(super) fn put_written_names(order_files: &[u8], texts: &SourceTexts) -> Vec<u8> {
    let names = texts.written_names().into_iter();
    let written: FxHashMap<&[u8], &[u8]> = names
        .filter_map(|(shown, written)| match shown.split_first() {
            Some((&MARK_OF_MINIFIED_NAME, short)) => Some((short, written)),
            _ => None,
        })
        .collect();
    rename_functions(order_files, &|name| written.get(name).copied())
}

/// The order files as a build lists functions that shows the short names of minified identifiers. The recorded build may
/// have shown the written ones. Without a name, a function is found by its place in the file.
pub(super) fn put_short_names(order_files: &[u8], texts: &SourceTexts) -> Vec<u8> {
    let written = texts.written_names();
    let mut short: FxHashMap<&[u8], &[u8]> = FxHashMap::default();
    for (&short_name, &written_name) in &written {
        let named_alike = short.entry(written_name).or_insert(short_name);
        if *named_alike != short_name {
            *named_alike = b"";
        }
    }
    rename_functions(order_files, &|name| match written.contains_key(name) {
        true => None,
        false => short.get(name).copied(),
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
        let renamed = put_written_names(ORDER, &texts);
        let expected = ORDER.to_vec();
        let expected = String::from_utf8(expected).expect("the order is ASCII");
        let expected = expected.replace("8:173 ab", "8:173 later");
        assert_eq!(String::from_utf8(renamed).as_deref(), Ok(&*expected));
    }

    #[test]
    fn written_names_become_the_short_ones() {
        let mut texts = SourceTexts::default();
        texts.set_written_names(b"x\0ab\0y\0make it\0z\0make it\0".to_vec());
        let renamed = put_short_names(ORDER, &texts);
        let expected = String::from_utf8(ORDER.to_vec()).expect("the order is ASCII");
        let expected = expected.replace("8:173 ab", "8:173 x");
        let expected = expected.replace("1:1 make it", "1:1 ");
        assert_eq!(String::from_utf8(renamed).as_deref(), Ok(&*expected));
    }

    #[test]
    fn short_names_stay_where_the_build_shows_them() {
        let mut texts = SourceTexts::default();
        texts.set_written_names(b"ab\0later\0q\0ab\0".to_vec());
        assert_eq!(put_short_names(ORDER, &texts), ORDER);
    }
}
