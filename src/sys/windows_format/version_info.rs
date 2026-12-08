//! `VS_VERSIONINFO`: a tree of nodes that start at a multiple of 4. Derived from rcedit (`windows/rescle.rs`).

use bun_core::fmt::parse_int;
use bun_core::{Unaligned, bytes_of, read_prefix, slice_as_bytes, strings, w};

#[repr(C)]
#[derive(Clone, Copy)]
struct Header {
    length: u16,
    value_length: u16,
    value_type: u16,
}

/// `VS_FIXEDFILEINFO`
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct FixedFileInfo {
    signature: u32,
    struc_version: u32,
    file_version: [u32; 2],
    product_version: [u32; 2],
    file_flags_mask: u32,
    file_flags: u32,
    file_os: u32,
    file_type: u32,
    file_subtype: u32,
    file_date: [u32; 2],
}

bun_core::impl_pod!(Header, FixedFileInfo);

const BINARY: u16 = 0;
const TEXT: u16 = 1;
const VS_FFI_SIGNATURE: u32 = 0xFEEF_04BD;
const VFT_APP: u32 = 1;
const FIXED_FILE_INFO_OFFSET: usize = 40;

pub(crate) const LANG_EN_US: u16 = 1033;
const CODE_PAGE_UTF16: u16 = 1200;

struct StringTable {
    /// The language in the high half, the code page in the low half.
    encoding: u32,
    strings: Vec<(Vec<u16>, Vec<u16>)>,
}

pub(crate) struct VersionInfo {
    fixed: FixedFileInfo,
    string_tables: Vec<StringTable>,
    /// Pairs of a language and a code page, as stored.
    translations: Vec<u8>,
}

fn take(bytes: &[u8], len: usize) -> &[u8] {
    &bytes[..len.min(bytes.len())]
}

fn skip_aligned(bytes: &[u8], len: usize) -> &[u8] {
    &bytes[len.next_multiple_of(4).min(bytes.len())..]
}

fn code_units(bytes: &[u8]) -> impl Iterator<Item = u16> {
    Unaligned::slice_of(bytes).iter().map(|unit| unit.get())
}

/// The key of `node`, and where its NUL ends. `None` if that is not inside `node`.
fn read_key(node: &[u8]) -> Option<(Vec<u16>, usize)> {
    let units = code_units(node.get(size_of::<Header>()..)?);
    let key: Vec<u16> = units.take_while(|&unit| unit != 0).collect();
    let end = size_of::<Header>() + (key.len() + 1) * 2;
    (end <= node.len()).then_some((key, end))
}

struct Node<'a> {
    value_length: usize,
    key: Vec<u16>,
    /// The value or the children.
    body: &'a [u8],
}

/// Zeros after the last node are padding.
fn has_node(siblings: &[u8]) -> bool {
    siblings.iter().any(|&byte| byte != 0)
}

fn next_node<'a>(siblings: &mut &'a [u8]) -> Option<Node<'a>> {
    let header: Header = read_prefix(siblings)?;
    let node = take(siblings, header.length.into());
    let (key, key_end) = read_key(node)?;
    *siblings = skip_aligned(siblings, node.len());
    Some(Node {
        value_length: header.value_length.into(),
        key,
        body: skip_aligned(node, key_end),
    })
}

impl StringTable {
    fn parse(mut node: Node<'_>) -> Option<Self> {
        let digits = node.key.iter();
        let digits = digits.map_while(|&unit| char::from_u32(unit.into())?.to_digit(16));
        let mut table = Self {
            encoding: digits.fold(0, |value, digit| value.saturating_mul(16) | digit),
            strings: Vec::new(),
        };
        while has_node(node.body) {
            let string = next_node(&mut node.body)?;
            let value = code_units(take(string.body, string.value_length * 2));
            table.strings.push((string.key, value.collect()));
        }
        Some(table)
    }
}

/// Lengths are cut to 16 bits. They all fit if the whole does.
#[derive(Default)]
struct Writer(Vec<u8>);

impl Writer {
    fn align(&mut self) {
        self.0.resize(self.0.len().next_multiple_of(4), 0);
    }

    /// Returns the start of the node, for `close`.
    fn open(&mut self, key: &[u16], value_type: u16, value: &[u8]) -> usize {
        let unit_size = if value_type == TEXT { 2 } else { 1 };
        let header = Header {
            length: 0,
            value_length: (value.len() / unit_size) as u16,
            value_type,
        };
        self.align();
        let start = self.0.len();
        self.0.extend_from_slice(bytes_of(&header));
        self.0.extend_from_slice(slice_as_bytes(key));
        self.0.extend_from_slice(&[0; 2]);
        if !value.is_empty() {
            self.align();
            self.0.extend_from_slice(value);
        }
        start
    }

    fn close(&mut self, start: usize) {
        let length = (self.0.len() - start) as u16;
        self.0[start..][..2].copy_from_slice(bytes_of(&length));
    }
}

impl Default for VersionInfo {
    fn default() -> Self {
        Self::with_defaults(FixedFileInfo::default(), Vec::new(), Vec::new())
    }
}

impl VersionInfo {
    fn with_defaults(
        mut fixed: FixedFileInfo,
        mut string_tables: Vec<StringTable>,
        mut translations: Vec<u8>,
    ) -> Self {
        if string_tables.is_empty() {
            string_tables.push(StringTable {
                encoding: u32::from(LANG_EN_US) << 16 | u32::from(CODE_PAGE_UTF16),
                strings: Vec::new(),
            });
            translations.extend_from_slice(bytes_of(&[LANG_EN_US, CODE_PAGE_UTF16]));
        }
        if fixed.signature != VS_FFI_SIGNATURE {
            fixed = FixedFileInfo {
                signature: VS_FFI_SIGNATURE,
                file_type: VFT_APP,
                ..Default::default()
            };
        }
        Self {
            fixed,
            string_tables,
            translations,
        }
    }

    pub(crate) fn parse(resource: &[u8]) -> Option<Self> {
        let header: Header = read_prefix(resource)?;
        let fixed = match header.value_length {
            0 => FixedFileInfo::default(),
            _ => read_prefix(resource.get(FIXED_FILE_INFO_OFFSET..)?)?,
        };
        let (_, key_end) = read_key(resource)?;
        let root = take(resource, header.length.into());
        let mut children = skip_aligned(root, key_end + usize::from(header.value_length));

        let mut string_tables = Vec::new();
        let mut translations = Vec::new();
        while has_node(children) {
            let mut child = next_node(&mut children)?;
            if child.key == w!("StringFileInfo") {
                while has_node(child.body) {
                    string_tables.push(StringTable::parse(next_node(&mut child.body)?)?);
                }
            } else if child.key == w!("VarFileInfo") && has_node(child.body) {
                translations.extend_from_slice(next_node(&mut child.body)?.body);
                translations.resize(translations.len().next_multiple_of(4), 0);
            }
        }
        Some(Self::with_defaults(fixed, string_tables, translations))
    }

    /// `None` if it is too long.
    pub(crate) fn serialize(&self) -> Option<Vec<u8>> {
        let mut out = Writer::default();
        let root = out.open(w!("VS_VERSION_INFO"), BINARY, bytes_of(&self.fixed));

        let string_file_info = out.open(w!("StringFileInfo"), TEXT, &[]);
        for table in &self.string_tables {
            let key: Vec<u16> = format!("{:08x}", table.encoding).encode_utf16().collect();
            let table_start = out.open(&key, TEXT, &[]);
            for (key, value) in &table.strings {
                let value = [slice_as_bytes(value), &[0; 2]].concat();
                let string = out.open(key, TEXT, &value);
                out.close(string);
            }
            out.close(table_start);
        }
        out.close(string_file_info);

        let var_file_info = out.open(w!("VarFileInfo"), TEXT, &[]);
        let translation = out.open(w!("Translation"), BINARY, &self.translations);
        out.close(translation);
        out.close(var_file_info);

        out.close(root);
        (out.0.len() <= u16::MAX.into()).then_some(out.0)
    }

    /// Replaces the first string called `key`, and adds one to each table before it.
    pub(crate) fn set_string(&mut self, key: &[u16], value: &[u16]) {
        for table in &mut self.string_tables {
            if let Some(string) = table.strings.iter_mut().find(|string| string.0 == key) {
                string.1 = value.to_vec();
                return;
            }
            table.strings.push((key.to_vec(), value.to_vec()));
        }
    }

    pub(crate) fn set_version(&mut self, [major, minor, patch, build]: [u16; 4]) {
        let join = |high, low| u32::from(high) << 16 | u32::from(low);
        self.fixed.file_version = [join(major, minor), join(patch, build)];
        self.fixed.product_version = self.fixed.file_version;
        let text = format!("{major}.{minor}.{patch}.{build}");
        let text: Vec<u16> = text.encode_utf16().collect();
        self.set_string(w!("FileVersion"), &text);
        self.set_string(w!("ProductVersion"), &text);
    }
}

/// Up to four numbers. What follows an empty part or a `_` has to be valid, but does not count.
pub(crate) fn parse_version(text: &[u8]) -> Option<[u16; 4]> {
    let mut parts = strings::tokenize(text, b".");
    let mut first_four = parts.by_ref().take(4);
    if !first_four.all(|part| parse_int::<u16>(part, 10).is_ok()) || parts.next().is_some() {
        return None;
    }
    let text = strings::split(text, b"_").next()?;
    let numbers = strings::split(text, b".").map_while(|part| parse_int(part, 10).ok());
    let mut numbers = numbers.fuse();
    let major = numbers.next()?;
    let [minor, patch, build] = core::array::from_fn(|_| numbers.next().unwrap_or(0));
    Some([major, minor, patch, build])
}

#[cfg(test)]
mod tests {
    use bun_core::fmt::bytes_to_hex_lower_string;

    use super::*;

    fn utf16le(text: &str) -> Vec<u8> {
        text.encode_utf16().flat_map(u16::to_le_bytes).collect()
    }

    /// Pads the key only if something follows it.
    fn node(key: &str, value_type: u16, value_length: usize, parts: &[&[u8]]) -> Vec<u8> {
        let mut node = [&[0; 6][..], &utf16le(key), &[0; 2]].concat();
        for part in parts {
            node.resize(node.len().next_multiple_of(4), 0);
            node.extend_from_slice(part);
        }
        let header = [node.len() as u16, value_length as u16, value_type];
        node[..6].copy_from_slice(bytes_of(&header));
        node
    }

    fn string(key: &str, value: &str) -> Vec<u8> {
        node(key, TEXT, value.len(), &[&utf16le(value)])
    }

    fn strings(tables: &[(&str, &[&[u8]])]) -> Vec<u8> {
        let tables = tables.iter();
        let tables: Vec<_> = tables
            .map(|(key, strings)| node(key, TEXT, 0, strings))
            .collect();
        let tables: Vec<&[u8]> = tables.iter().map(Vec::as_slice).collect();
        node("StringFileInfo", TEXT, 0, &tables)
    }

    fn translations(pairs: &[u8]) -> Vec<u8> {
        let value: &[&[u8]] = if pairs.is_empty() { &[] } else { &[pairs] };
        let translation = node("Translation", BINARY, pairs.len(), value);
        node("VarFileInfo", TEXT, 0, &[&translation])
    }

    fn root(fixed: [u32; 13], children: [&[u8]; 2]) -> Vec<u8> {
        let [first, second] = children;
        let parts = [bytes_of(&fixed), first, second];
        node("VS_VERSION_INFO", BINARY, 52, &parts)
    }

    const FIXED: [u32; 13] = [VS_FFI_SIGNATURE, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const DEFAULT_FIXED: [u32; 13] = [VS_FFI_SIGNATURE, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0];
    const EN_US: [u8; 4] = [0x09, 0x04, 0xB0, 0x04];

    fn rewrite(resource: &[u8]) -> Option<Vec<u8>> {
        VersionInfo::parse(resource)?.serialize()
    }

    fn sample() -> Vec<u8> {
        let (a, version) = (string("A", "x\0"), string("FileVersion", "0\0"));
        let strings = strings(&[("040904B0", &[&a, &version])]);
        root(FIXED, [&strings, &translations(&EN_US)])
    }

    #[test]
    fn writes_what_rcedit_writes() {
        let mut info = VersionInfo::parse(&sample()).unwrap();
        info.set_version([1, 2, 3, 4]);
        info.set_string(w!("OriginalFilename"), &[]);
        let expected = concat!(
            "800134000000560053005f00560045005200530049004f004e005f0049004e0046004f0000000000",
            "bd04effe010000000200010004000300020001000400030006000000070000000800000009000000",
            "0a0000000b0000000c000000de000000010053007400720069006e006700460069006c0065004900",
            "6e0066006f000000ba00000001003000340030003900300034006200300000001200030001004100",
            "000000007800000000000000300008000100460069006c006500560065007200730069006f006e00",
            "0000000031002e0032002e0033002e0034000000340008000100500072006f006400750063007400",
            "560065007200730069006f006e00000031002e0032002e0033002e00340000002a00010001004f00",
            "72006900670069006e0061006c00460069006c0065006e0061006d00650000000000000044000000",
            "0100560061007200460069006c00650049006e0066006f0000000000240004000000540072006100",
            "6e0073006c006100740069006f006e00000000000904b004",
        );
        let written = bytes_to_hex_lower_string(&info.serialize().unwrap());
        assert_eq!(written, expected);
    }

    #[test]
    fn fills_in_what_is_missing() {
        let expected = root(
            DEFAULT_FIXED,
            [&strings(&[("040904b0", &[])]), &translations(&EN_US)],
        );
        assert_eq!(VersionInfo::default().serialize().unwrap(), expected);
        let empty = node("VS_VERSION_INFO", BINARY, 0, &[]);
        assert_eq!(rewrite(&empty).unwrap(), expected);
        let unsigned = node("VS_VERSION_INFO", BINARY, 52, &[&[7; 52]]);
        assert_eq!(rewrite(&unsigned).unwrap(), expected);
    }

    #[test]
    fn set_string_stops_at_the_first_table_that_has_the_key() {
        let (old, new) = (string("A", "old"), string("A", "new\0"));
        let tables = |first: &[&[u8]], second: &[&[u8]], third: &[&[u8]]| {
            let tables = [
                ("04070000", first),
                ("04090000", second),
                ("04110000", third),
            ];
            root(FIXED, [&strings(&tables), &translations(&EN_US)])
        };
        let mut info = VersionInfo::parse(&tables(&[], &[&old], &[&old])).unwrap();
        info.set_string(w!("A"), w!("new"));
        let kept = string("A", "old\0");
        let expected = tables(&[&new], &[&new], &[&kept]);
        assert_eq!(info.serialize().unwrap(), expected);
    }

    #[test]
    fn keeps_every_translation() {
        let strings = strings(&[("840904b0", &[])]);
        for pairs in [&[][..], &EN_US, &[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]] {
            let expected = root(FIXED, [&strings, &translations(pairs)]);
            assert_eq!(rewrite(&expected).unwrap(), expected);
            let swapped = root(FIXED, [&translations(pairs), &strings]);
            assert_eq!(rewrite(&swapped).unwrap(), expected);
        }
        let without_code_page = root(FIXED, [&strings, &translations(&[9, 4])]);
        let expected = root(FIXED, [&strings, &translations(&[9, 4, 0, 0])]);
        assert_eq!(rewrite(&without_code_page).unwrap(), expected);
        let childless = root(FIXED, [&strings, &node("VarFileInfo", TEXT, 0, &[])]);
        let expected = root(FIXED, [&strings, &translations(&[])]);
        assert_eq!(rewrite(&childless).unwrap(), expected);
    }

    #[test]
    fn a_value_ends_with_its_string() {
        let resource = |first: &[u8], second: &[u8]| {
            let strings = strings(&[("040904b0", &[first, second])]);
            root(FIXED, [&strings, &translations(&EN_US)])
        };
        let counted_in_bytes = node("A", TEXT, 6, &[&utf16le("xy\0")]);
        assert_eq!(
            rewrite(&resource(&counted_in_bytes, &string("B", "z"))).unwrap(),
            resource(&string("A", "xy\0\0"), &string("B", "z\0")),
        );
        let counted_short = node("A", TEXT, 1, &[&utf16le("xy\0")]);
        assert_eq!(
            rewrite(&resource(&counted_short, &string("B", "z"))).unwrap(),
            resource(&string("A", "x\0"), &string("B", "z\0")),
        );
    }

    #[test]
    fn the_key_of_a_table_is_a_number() {
        let resource = |key| root(FIXED, [&strings(&[(key, &[])]), &translations(&EN_US)]);
        for (key, expected) in [
            ("FFFF04B0", "ffff04b0"),
            ("0409g4b0", "00000409"),
            ("0123456789", "ffffffff"),
        ] {
            assert_eq!(rewrite(&resource(key)).unwrap(), resource(expected));
        }
    }

    #[test]
    fn ignores_what_follows_the_root() {
        let padded = [&sample()[..], b"PADDINGX"].concat();
        assert_eq!(rewrite(&padded).unwrap(), rewrite(&sample()).unwrap());
    }

    #[test]
    fn zeros_after_the_last_child_are_padding() {
        for padding in [&[0; 2][..], &[0; 4], &[0; 8]] {
            let table = node("040904b0", TEXT, 0, &[&string("A", "x"), padding]);
            let padded = node("StringFileInfo", TEXT, 0, &[&table, padding]);
            let childless = node("VarFileInfo", TEXT, 0, &[padding]);
            let parts = [bytes_of(&FIXED), &padded, &childless, padding];
            let strings = strings(&[("040904b0", &[&string("A", "x\0")])]);
            assert_eq!(
                rewrite(&node("VS_VERSION_INFO", BINARY, 52, &parts)).unwrap(),
                root(FIXED, [&strings, &translations(&[])]),
            );
        }
    }

    #[test]
    fn rejects_a_node_that_is_shorter_than_its_key() {
        let children = [
            (92, "StringFileInfo"),
            (128, "040904B0"),
            (152, "A"),
            (168, "FileVersion"),
            (204, "VarFileInfo"),
            (236, "Translation"),
        ];
        for (offset, key) in children {
            let mut resource = sample();
            assert!(resource[offset + 6..].starts_with(&utf16le(key)));
            for length in [0, 6, 7 + key.len() * 2] {
                resource[offset..][..2].copy_from_slice(bytes_of(&(length as u16)));
                assert!(VersionInfo::parse(&resource).is_none(), "{key} {length}");
            }
        }
    }

    #[test]
    fn a_resource_can_end_anywhere() {
        let resource = sample();
        let lengths = 0..=resource.len();
        let parsed = lengths.filter(|&len| VersionInfo::parse(&resource[..len]).is_some());
        let between_keys = [
            92..=92,
            128..=128,
            152..=152,
            162..=168,
            198..=204,
            234..=236,
            266..=272,
        ];
        assert!(parsed.eq(between_keys.into_iter().flatten()));
    }

    #[test]
    fn lengths_have_16_bits() {
        let mut info = VersionInfo::default();
        info.set_string(w!("A"), &[1; 32649]);
        assert_eq!(info.serialize().unwrap().len(), 65532);
        info.set_string(w!("A"), &[1; 32650]);
        assert!(info.serialize().is_none());
        info.set_string(w!("A"), &vec![1; 65535]);
        assert!(info.serialize().is_none());
    }

    #[test]
    fn versions() {
        for (text, expected) in [
            ("1", Some([1, 0, 0, 0])),
            ("1.2.3.4", Some([1, 2, 3, 4])),
            ("65535.0.0.65535", Some([65535, 0, 0, 65535])),
            ("+1.-0.007", Some([1, 0, 7, 0])),
            ("1.2.3.4.", Some([1, 2, 3, 4])),
            ("1..2.3", Some([1, 0, 0, 0])),
            ("1.2_0.3", Some([1, 2, 0, 0])),
            ("", None),
            (".", None),
            (".1", None),
            ("1..x", None),
            ("1_x", None),
            ("1.2.3.4.5", None),
            ("1.65536", None),
            ("1.-2", None),
            (" 1", None),
        ] {
            assert_eq!(parse_version(text.as_bytes()), expected, "{text}");
        }
    }
}
