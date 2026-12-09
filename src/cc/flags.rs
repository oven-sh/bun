//! The command line of a C compiler.
use crate::features::{Features, KEEPS_FRAME, STRICT, WRAPS};
use crate::program::{Diagnostic, Library, Options};
use crate::target::Target;
use crate::util::lossy;

/// Of no consequence for a program that runs where it is compiled.
const IGNORED: &[&[u8]] = &[
    b"-b",
    b"-c",
    b"-dynamiclib",
    b"-flat_namespace",
    b"-M",
    b"-MD",
    b"-MM",
    b"-MMD",
    b"-MP",
    b"-no-pie",
    b"-nostdlib",
    b"-pedantic",
    b"-pedantic-errors",
    b"-pie",
    b"-pipe",
    b"-rdynamic",
    b"-s",
    b"-shared",
    b"-traditional",
    b"-v",
    b"-w",
];
const IGNORED_WITH_NEXT: &[&[u8]] = &[
    b"--param",
    b"-arch",
    b"-compatibility_version",
    b"-current_version",
    b"-install_name",
    b"-soname",
    b"-undefined",
    b"-z",
];

/// Quotation marks keep a word together.
fn words(text: &[u8]) -> Vec<Vec<u8>> {
    let (mut all, mut word, mut is_quoted) = (Vec::new(), None::<Vec<u8>>, false);
    let mut rest = text;
    while let [first, behind @ ..] = rest {
        rest = behind;
        match (first, behind) {
            (b'\\', [escaped @ (b'"' | b'\\'), behind @ ..]) => {
                word.get_or_insert_default().push(*escaped);
                rest = behind;
            }
            (b'"', _) => {
                is_quoted = !is_quoted;
                word.get_or_insert_default();
            }
            (..=b' ', _) if !is_quoted => all.extend(word.take()),
            _ => word.get_or_insert_default().push(*first),
        }
    }
    all.extend(word);
    all
}

impl Options {
    pub fn new(target: Target) -> Options {
        Options {
            target,
            features: crate::features::of_target(target),
            ..Options::default()
        }
    }

    pub fn define(&mut self, name: &[u8], value: &[u8]) {
        self.directive(&[b"define ", name, b" ", value]);
    }

    fn directive(&mut self, parts: &[&[u8]]) {
        let line = parts.iter().copied().flatten().copied();
        self.prelude.push(b'#');
        self.prelude
            .extend(line.take_while(|c| !matches!(c, b'\n' | 0)));
        self.prelude.push(b'\n');
    }

    fn link_if_found(&mut self, name: Vec<u8>) {
        let is_required = false;
        self.libraries.push(Library { name, is_required });
    }

    /// Returns the words that are no flags.
    pub fn take_flags(&mut self, text: &[u8]) -> Result<Vec<Vec<u8>>, Diagnostic> {
        let (mut files, mut for_linker) = (Vec::new(), Vec::new());
        let mut rest = words(text);
        rest.reverse();
        while let Some(word) = rest.pop() {
            let mut next = || {
                let missing = || format!("\"{}\" lacks its argument", lossy(&word));
                rest.pop().ok_or_else(missing)
            };
            let mut value = |attached: &[u8]| match attached {
                [] => next(),
                _ => Ok(attached.to_vec()),
            };
            let behind = |start: &[u8]| word.strip_prefix(start);
            let behind_any = |starts: &[&[u8]]| starts.iter().find_map(|it| behind(it));
            match &word[..] {
                flag if IGNORED.contains(&flag) => {}
                flag if IGNORED_WITH_NEXT.contains(&flag) => drop(value(b"")?),
                b"-ansi" => self.take_standard(b"c90"),
                b"-framework" => self.link_if_found([&value(b"")?[..], b".framework"].concat()),
                b"-Xlinker" => for_linker.push(value(b"")?),
                b"-mms-bitfields" => self.ms_bitfields = true,
                b"-nostdinc" => self.no_system_headers = true,
                b"-pthread" => self.define(b"_REENTRANT", b"1"),
                b"-static" => self.prefers_archives = true,
                b"-m32" => return Err(String::from("unsupported: -m32").into()),
                [b'-', b'f', name @ ..] => self.take_feature(name),
                [b'-', b'W', b'p', b',', list @ ..] => {
                    let spaced = list.iter().map(|&c| if c == b',' { b' ' } else { c });
                    files.extend(self.take_flags(&spaced.collect::<Vec<_>>())?);
                }
                [b'-', b'W', b'l', b',', list @ ..] => {
                    let spaced = list.iter().map(|&c| if c == b',' { b' ' } else { c });
                    for_linker.extend(words(&spaced.collect::<Vec<_>>()));
                }
                [b'-', b'm', flag @ ..] => self.take_flag_for_machine(flag),
                [b'-', b'O' | b'W' | b'g', ..] | [b'-', b'b', b't', ..] => {}
                [b'-', b'I', it @ ..] => self.include_dirs.push(value(it)?),
                [b'-', b'F', it @ ..] => self.framework_dirs.push(value(it)?),
                [b'-', b'L', it @ ..] => self.library_dirs.push(value(it)?),
                [b'-', b'l', it @ ..] => self.link_if_found(value(it)?),
                [b'-', b'U', it @ ..] => self.directive(&[b"undef ", &value(it)?]),
                [b'-', b'D', it @ ..] => {
                    let text = value(it)?;
                    match bun_highway::index_of_char(&text, b'=') {
                        Some(at) => self.define(&text[..at], &text[at + 1..]),
                        None => self.define(&text, b"1"),
                    }
                }
                [b'-', b'M', b'F' | b'T' | b'Q', it @ ..] | [b'-', b'B' | b'o' | b'x', it @ ..] => {
                    drop(value(it)?);
                }
                [b'-', _, ..] => {
                    if let Some(it) = behind(b"-std=") {
                        self.take_standard(it);
                    } else if let Some(it) = behind(b"-isystem") {
                        self.first_system_include_dirs.push(value(it)?);
                    } else if let Some(it) = behind(b"-idirafter") {
                        self.last_include_dirs.push(value(it)?);
                    } else if let Some(it) = behind(b"-iquote") {
                        self.include_dirs.push(value(it)?);
                    } else if let Some(it) = behind(b"-iframework") {
                        self.framework_dirs.push(value(it)?);
                    } else if let Some(it) =
                        behind_any(&[b"-isysroot", b"--sysroot=", b"--sysroot"])
                    {
                        self.sysroot = Some(value(it)?);
                    } else if let Some(it) = behind_any(&[b"-include", b"-imacros"]) {
                        self.directive(&[b"include \"", &value(it)?, b"\""]);
                    } else {
                        return Err(format!("unknown flag \"{}\"", lossy(&word)).into());
                    }
                }
                _ => files.push(word),
            }
        }
        self.take_flags_of_linker(&for_linker);
        Ok(files)
    }

    fn take_flags_of_linker(&mut self, words: &[Vec<u8>]) {
        for (i, word) in words.iter().enumerate() {
            let next = words.get(i + 1).cloned().unwrap_or_default();
            match &word[..] {
                b"-framework" => self.link_if_found([&next[..], b".framework"].concat()),
                b"-l" => self.link_if_found(next),
                b"-L" => self.library_dirs.push(next),
                [b'-', b'l', name @ ..] => self.link_if_found(name.to_vec()),
                [b'-', b'L', directory @ ..] => self.library_dirs.push(directory.to_vec()),
                _ => {}
            }
        }
    }

    fn be_strict(&mut self, reasons: u8, is_on: bool) {
        self.reasons_to_be_strict = self.reasons_to_be_strict & !reasons | (is_on as u8 * reasons);
        self.features =
            self.features & !STRICT | ((self.reasons_to_be_strict != 0) as Features * STRICT);
    }

    fn take_feature(&mut self, name: &[u8]) {
        let without = name.strip_prefix(b"no-");
        let is_on = without.is_none();
        match without.unwrap_or(name) {
            b"builtin" => self.no_builtin = !is_on,
            b"common" => self.common = is_on,
            b"freestanding" => self.no_builtin = is_on,
            b"gnu89-inline" => self.gnu89_inline = is_on,
            name @ (b"wrapv" | b"strict-overflow") => {
                self.features &= !WRAPS;
                self.features |= (is_on == (name == b"wrapv")) as Features * WRAPS;
            }
            b"optimize-sibling-calls" => {
                self.features = self.features & !KEEPS_FRAME | (!is_on as Features * KEEPS_FRAME);
            }
            b"rounding-math" => self.be_strict(1, is_on),
            b"trapping-math" => self.be_strict(2, is_on),
            b"signaling-nans" => self.be_strict(4, is_on),
            b"fp-exception-behavior=strict" | b"fp-exception-behavior=maytrap" => {
                self.be_strict(2, true)
            }
            b"fp-exception-behavior=ignore" => self.be_strict(2, false),
            b"fp-model=strict" => self.be_strict(3, true),
            b"math-errno" => self.no_math_errno = !is_on,
            b"ms-extensions" => self.ms_extensions = is_on,
            b"pack-struct" => self.pack = is_on as u8,
            b"pack-struct=1" | b"pack-struct=2" | b"pack-struct=4" | b"pack-struct=8" => {
                self.pack = name[name.len() - 1] - b'0';
            }
            b"short-enums" => self.short_enums = is_on,
            b"short-wchar" if is_on => {
                self.short_wchar = true;
                self.define(b"__SIZEOF_WCHAR_T__", b"2");
                self.define(b"__WCHAR_MAX__", b"65535");
                self.define(b"__WCHAR_MIN__", b"0");
                self.define(b"__WCHAR_TYPE__", b"unsigned short");
                self.define(b"__WCHAR_UNSIGNED__", b"1");
                self.define(b"__WCHAR_WIDTH__", b"16");
            }
            b"signed-char" => self.make_char_unsigned(!is_on),
            b"unsigned-char" => self.make_char_unsigned(is_on),
            _ => {}
        }
    }

    fn make_char_unsigned(&mut self, is_unsigned: bool) {
        self.char_is_unsigned = Some(is_unsigned);
        match is_unsigned {
            true => self.define(b"__CHAR_UNSIGNED__", b"1"),
            false => self.directive(&[b"undef __CHAR_UNSIGNED__"]),
        }
    }

    pub(crate) fn char_is_unsigned(&self) -> bool {
        let as_usual = self.target.characters_are_unsigned();
        self.char_is_unsigned.unwrap_or(as_usual)
    }

    /// `struct tag;` in a structure is a member.
    pub(crate) fn tags_can_be_members(&self) -> bool {
        self.ms_extensions || self.target.follows_microsoft()
    }

    fn take_standard(&mut self, name: &[u8]) {
        let prefixes: [&[u8]; 3] = [b"gnu", b"c", b"iso9899:"];
        let year = prefixes.iter().find_map(|it| name.strip_prefix(*it));
        let version: &[u8] = match year.unwrap_or_default() {
            b"89" | b"90" | b"1990" => b"",
            b"199409" => b"199409L",
            b"99" | b"9x" | b"1999" | b"199x" => b"199901L",
            b"11" | b"1x" | b"2011" => b"201112L",
            b"17" | b"18" | b"2017" | b"2018" => b"201710L",
            b"23" | b"2x" | b"2024" => b"202311L",
            _ => return,
        };
        self.is_c23 = version == b"202311L";
        self.gnu89_inline |= matches!(version, b"" | b"199409L");
        if version.is_empty() {
            return self.directive(&[b"undef __STDC_VERSION__"]);
        }
        self.define(b"__STDC_VERSION__", version);
    }
}
