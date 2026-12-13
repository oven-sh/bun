//! The command line of a C compiler.
use crate::features::{
    FRAME_POINTER, Features, KEEPS_FRAME, NO_RED_ZONE, SHORT_ENUMS, STRICT, TRAPS, WRAPS,
};
use crate::float::Format;
use crate::library::is_part_of_c_library;
use crate::program::{Diagnostic, Language, LibraryOfFlags, Options, Standard, Variables};
use crate::target::{Convention, Target};
use crate::util::lossy;

/// Of no consequence for a program that runs where it is compiled.
const IGNORED: &[&[u8]] = &[
    b"--coverage",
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
    b"-nodefaultlibs",
    b"-nolibc",
    b"-nostartfiles",
    b"-nostdinc++",
    b"-nostdlib",
    b"-p",
    b"-pedantic",
    b"-pedantic-errors",
    b"-pg",
    b"-pie",
    b"-pipe",
    b"-Qunused-arguments",
    b"-rdynamic",
    b"-s",
    b"-save-temps",
    b"-shared",
    b"-shared-libgcc",
    b"-static-libgcc",
    b"-static-libstdc++",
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
    b"-mllvm",
    b"-soname",
    b"-undefined",
    b"-Xclang",
    b"-z",
];

/// The beginnings of those that a program would miss.
const UNSUPPORTED: &[&[u8]] = &[
    b"-fcall-saved-",
    b"-fcall-used-",
    b"-ffixed-",
    b"-finstrument-functions",
    b"-fleading-underscore",
    b"-fno-signed-bitfields",
    b"-fpatchable-function-entry=",
    b"-fpcc-struct-return",
    b"-fplan9-extensions",
    b"-fsingle-precision-constant",
    b"-fsso-struct=big-endian",
    b"-funsigned-bitfields",
    b"-fwide-exec-charset=",
    b"-fwritable-strings",
    b"-m16",
    b"-m32",
    b"-mabi=ilp32",
    b"-masm=intel",
    b"-mbig-endian",
    b"-mdaz-ftz",
    b"-mfpmath=387",
    b"-mno-80387",
    b"-mno-fp-ret-in-387",
    b"-mpc32",
    b"-mpc64",
    b"-msoft-float",
    b"-mx32",
];
/// Behind the first hyphen or two.
const UNSUPPORTED_BY_LINKER: &[&[u8]] = &[
    b"defsym", b"e", b"entry", b"fini", b"init", b"script", b"wrap",
];
/// Which may look like the name of a library.
const IGNORED_BY_LINKER_WITH_NEXT: &str = " F I Map P R audit auxiliary bundle_loader depaudit dependency-file dependency_info \
    dylib_file dylib_install_name dylinker_install_name dynamic-linker dynamic-list exclude-libs f filter final_output h install_name \
    just-symbols lto_library map o object_path_lto out-implib output plugin plugin-opt rpath rpath-link soname sub_library \
    version-script ";

const NOT_IN_ANY_STANDARD: &str = " _exit alloca bcmp bzero drem execl execle execlp execv execve execvp ffs ffsl ffsll finite fork gamma gettext \
    htonl htons index isascii j0 j1 jn memalign mempcpy memrchr ntohl ntohs posix_memalign pow10 rawmemchr rindex scalb significand sincos \
    stpcpy stpncpy strcasecmp strchrnul strncasecmp strnlen toascii valloc y0 y1 yn ";
const SINCE_C99: &str = " _Exit acosh asinh atanh atoll cbrt cimag conj copysign creal erf erfc exp2 expm1 fdim fma fmax fmin hypot ilogb imaxabs isblank \
    lgamma llabs llrint llround log1p log2 logb lrint lround nearbyint nextafter remainder remquo rint round scalbln scalbn snprintf \
    strtof strtoll strtoull tgamma trunc vsnprintf ";
const SINCE_C23: &str = " exp10 roundeven strdup strndup ";

fn is_listed(names: &str, name: &[u8]) -> bool {
    bun_highway::narrow::memmem(names.as_bytes(), &[b" ", name, b" "].concat()).is_some()
}

fn split_at_equals(text: &[u8]) -> Option<[&[u8]; 2]> {
    let at = bun_highway::narrow::index_of_char(text, b'=')?;
    Some([&text[..at], &text[at + 1..]])
}

fn list_of(text: &[u8]) -> Vec<Vec<u8>> {
    let spaced = text.iter().map(|&c| if c == b',' { b' ' } else { c });
    words(&spaced.collect::<Vec<_>>())
}

fn add_directive(to: &mut Vec<u8>, parts: &[&[u8]]) {
    let line = parts.iter().copied().flatten().copied();
    to.push(b'#');
    to.extend(line.take_while(|c| !matches!(c, b'\n' | 0)));
    // A backslash is not to join the next line.
    to.extend(b"/**/\n");
}

fn is_name_of_library_or_object(name: &[u8]) -> bool {
    let version = (name.iter().rev()).take_while(|&&c| c.is_ascii_digit() || c == b'.');
    let ends: [&[u8]; 4] = [b".a", b".o", b".obj", b".tbd"];
    ends.iter().any(|it| name.ends_with(it))
        || name[..name.len() - version.count()].ends_with(b".so")
}

/// In small letters, and its value.
fn option_of_microsoft(word: &[u8]) -> Option<(Vec<u8>, &[u8])> {
    let rest = word.strip_prefix(b"/")?;
    let (name, value) = rest.split_at(rest.iter().take_while(|c| c.is_ascii_alphabetic()).count());
    Some((name.to_ascii_lowercase(), value.strip_prefix(b":")?))
}

fn unsupported(flag: &[u8]) -> Diagnostic {
    format!("unsupported: {}", lossy(flag)).into()
}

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
        add_directive(&mut self.definitions, &[b"define ", name, b" ", value]);
    }

    /// The last value counts. None is for no definition.
    fn predefine(&mut self, name: &'static [u8], value: Option<&'static [u8]>) {
        self.predefined.retain(|it| it.0 != name);
        self.predefined.push((name, value));
    }

    fn predefine_if(&mut self, name: &'static [u8], is_on: bool) {
        self.predefine(name, is_on.then_some(b"1"));
    }

    /// What is read ahead of every file.
    pub(crate) fn prelude(&self) -> Vec<u8> {
        let mut text = Vec::new();
        for &(name, value) in &self.predefined {
            match value {
                Some(value) => add_directive(&mut text, &[b"define ", name, b" ", value]),
                None => add_directive(&mut text, &[b"undef ", name]),
            }
        }
        if self.short_wchar {
            text.extend(
                b"#define __SIZEOF_WCHAR_T__ 2\n#define __WCHAR_MAX__ 65535\n#define __WCHAR_MIN__ 0\n\
                #define __WCHAR_TYPE__ unsigned short\n#define __WCHAR_UNSIGNED__ 1\n#define __WCHAR_WIDTH__ 16\n",
            );
        }
        text.extend(&self.definitions);
        if !self.read_for_macros.is_empty() {
            const MARK: &[u8] = b"#ifndef __ASSEMBLER__\n__bun_cc_macros_only\n#endif\n";
            text.extend([MARK, &self.read_for_macros, MARK].concat());
        }
        text.extend(&self.included);
        text
    }

    /// Returns the words that are no flags.
    pub fn take_flags(&mut self, text: &[u8]) -> Result<Vec<Vec<u8>>, Diagnostic> {
        let (mut for_linker, mut for_assembler) = (Vec::new(), Vec::new());
        let (mut rest, mut for_machine) = (words(text), Vec::new());
        rest.reverse();
        while let Some(mut word) = rest.pop() {
            if word.starts_with(b"--std=") {
                word.remove(0);
            }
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
                b"-framework" => for_linker.extend([word.clone(), value(b"")?]),
                b"-u" | b"-z" | b"-undefined" | b"-force_load" => {
                    for_linker.extend([word.clone(), value(b"")?]);
                }
                b"-all_load" | b"-dead_strip" => for_linker.push(word.clone()),
                b"-Xlinker" => for_linker.push(value(b"")?),
                b"-Xassembler" => for_assembler.push(value(b"")?),
                b"-Xpreprocessor" => {}
                b"-mno-red-zone" => self.features |= NO_RED_ZONE,
                b"-mred-zone" => self.features &= !NO_RED_ZONE,
                b"-mms-bitfields" => self.ms_bitfields = Some(true),
                b"-mno-ms-bitfields" => self.ms_bitfields = Some(false),
                b"-nostdinc" => self.no_system_headers = true,
                b"-pthread" | b"-pthreads" => self.predefine_if(b"_REENTRANT", true),
                b"-static" | b"-static-pie" => self.prefers_archives = true,
                flag if !self.supports(flag) => return Err(unsupported(flag)),
                [b'-', b'f', name @ ..] => self.take_feature(name),
                [b'-', b'W', b'p', b',', list @ ..] => {
                    let mut list = list_of(list);
                    // Here they name a file.
                    for it in list
                        .iter_mut()
                        .filter(|it| matches!(&it[..], b"-MD" | b"-MMD"))
                    {
                        *it = b"-MF".to_vec();
                    }
                    rest.extend(list.into_iter().rev());
                }
                [b'-', b'W', b'l', b',', list @ ..] => for_linker.extend(list_of(list)),
                [b'-', b'W', b'a', b',', list @ ..] => for_assembler.extend(list_of(list)),
                [b'-', b'm', flag @ ..] => for_machine.push(flag.to_vec()),
                [b'-', b'O', level @ ..] => {
                    self.predefine_if(b"__OPTIMIZE__", level != b"0");
                    self.predefine_if(b"__NO_INLINE__", level == b"0");
                    self.predefine_if(b"__OPTIMIZE_SIZE__", matches!(level, b"s" | b"z"));
                    if level == b"fast" {
                        self.take_feature(b"fast-math");
                    }
                }
                [b'-', b'W' | b'g', ..] | [b'-', b'b', b't', ..] => {}
                [b'-', b'I', it @ ..] => self.include_dirs.push(value(it)?),
                [b'-', b'F', it @ ..] => self.framework_dirs.push(value(it)?),
                [b'-', b'L', it @ ..] => self.library_dirs.push(value(it)?),
                [b'-', b'l', it @ ..] => for_linker.push([b"-l", &value(it)?[..]].concat()),
                [b'-', b'U', it @ ..] => {
                    add_directive(&mut self.definitions, &[b"undef ", &value(it)?]);
                }
                [b'-', b'D', it @ ..] => {
                    let text = value(it)?;
                    let [name, value] = split_at_equals(&text).unwrap_or([&text, b"1"]);
                    self.define(name, value);
                }
                [b'-', b'M', b'F' | b'T' | b'Q', it @ ..] | [b'-', b'B' | b'o', it @ ..] => {
                    drop(value(it)?);
                }
                [b'-', b'x', it @ ..] => {
                    self.language = match &value(it)?[..] {
                        b"none" => None,
                        b"c" | b"c-header" | b"cpp-output" => Some(Language::C),
                        b"assembler" => Some(Language::Assembly),
                        b"assembler-with-cpp" => Some(Language::AssemblyWithMacros),
                        other => return Err(unsupported(&[b"-x ", other].concat())),
                    }
                }
                [b'-', _, ..] => {
                    if let Some(it) = behind(b"-std=") {
                        self.take_standard(it);
                    } else if let Some(it) = behind(b"-isystem") {
                        self.first_system_include_dirs.push(value(it)?);
                    } else if let Some(it) = behind(b"-idirafter") {
                        self.last_include_dirs.push(value(it)?);
                    } else if let Some(it) = behind(b"-iquote") {
                        self.quote_include_dirs.push(value(it)?);
                    } else if let Some(it) = behind(b"-iframework") {
                        self.framework_dirs.push(value(it)?);
                    } else if let Some(it) =
                        behind_any(&[b"-isysroot", b"--sysroot=", b"--sysroot"])
                    {
                        self.sysroot = Some(value(it)?);
                    } else if let Some(it) = behind(b"-include") {
                        add_directive(&mut self.included, &[b"include \"", &value(it)?, b"\""]);
                    } else if let Some(it) = behind(b"-imacros") {
                        let parts: [&[u8]; 3] = [b"include \"", &value(it)?, b"\""];
                        add_directive(&mut self.read_for_macros, &parts);
                    } else if behind(b"--param=").is_none() {
                        return Err(format!("unknown flag \"{}\"", lossy(&word)).into());
                    }
                }
                _ => {
                    for_linker.push([&[0], &word[..]].concat());
                    self.languages.push((word, self.language));
                }
            }
        }
        self.take_flags_for_machine(&for_machine);
        self.take_flags_of_assembler(&for_assembler)?;
        self.take_flags_of_linker(for_linker)
    }

    fn supports(&self, flag: &[u8]) -> bool {
        let value = bun_highway::narrow::index_of_char(flag, b'=').map_or(flag.len(), |it| it + 1);
        let (convention, format) = (self.target.convention(), self.target.long_double());
        match flag.split_at(value) {
            (b"-mpreferred-stack-boundary=", it) => it == b"4",
            (b"-mincoming-stack-boundary=", it) => !matches!(it, b"2" | b"3"),
            (b"-mstack-alignment=", it) => it == b"16",
            (b"-finput-charset=" | b"-fexec-charset=", it) => it.eq_ignore_ascii_case(b"UTF-8"),
            (b"-mabi=", b"ms") => convention == Convention::WindowsX64,
            (b"-mabi=", b"sysv") => convention == Convention::SystemV,
            (b"-mlong-double-64", _) => format.is_none(),
            (b"-mlong-double-80", _) => format == Some(Format::EXTENDED),
            (b"-mlong-double-128", _) => format == Some(Format::QUADRUPLE),
            (b"-ffixed-x18", _) => true,
            _ => !UNSUPPORTED.iter().any(|it| flag.starts_with(it)),
        }
    }

    fn take_flags_of_assembler(&mut self, words: &[Vec<u8>]) -> Result<(), Diagnostic> {
        for (i, word) in words.iter().enumerate() {
            let next = words.get(i + 1).map_or(&b""[..], |it| it);
            let name = word.strip_prefix(b"-").unwrap_or_default();
            let name = name.strip_prefix(b"-").unwrap_or(name);
            let line = match name {
                b"32" | b"x32" => return Err(unsupported(word)),
                b"msyntax=intel" | b"mintel-syntax" => b".intel_syntax".to_vec(),
                [b'I', directory @ ..] => {
                    let it = if directory.is_empty() {
                        next
                    } else {
                        directory
                    };
                    self.include_dirs.push(it.to_vec());
                    continue;
                }
                _ => {
                    let Some(rest) = name.strip_prefix(b"defsym") else {
                        continue;
                    };
                    let definition = split_at_equals(rest.strip_prefix(b"=").unwrap_or(next));
                    let [name, value] = definition.ok_or_else(|| unsupported(word))?;
                    [b".set ", name, b", ", value].concat()
                }
            };
            self.ahead_of_assembly.push(line);
        }
        Ok(())
    }

    /// Returns the files among them. Those that are no flags for the linker have a zero ahead of them.
    fn take_flags_of_linker(&mut self, words: Vec<Vec<u8>>) -> Result<Vec<Vec<u8>>, Diagnostic> {
        let (mut files, mut pushed) = (Vec::new(), Vec::new());
        let (mut takes_archives, mut is_whole) = (false, false);
        let mut words = words.into_iter();
        while let Some(word) = words.next() {
            let name = (word.strip_prefix(b"--")).or_else(|| word.strip_prefix(b"-"));
            let name = name.unwrap_or_default();
            let (name, attached) = match split_at_equals(name) {
                Some([name, value]) => (name, Some(value.to_vec())),
                None => (name, None),
            };
            let mut value = || {
                attached
                    .clone()
                    .or_else(|| words.next())
                    .unwrap_or_default()
            };
            let rules = &mut self.rules_for_linking;
            let (mut library, mut file, mut is_all_taken) = (None, None, is_whole);
            match name {
                b"undefined" if !word.starts_with(b"--") => {
                    rules.tolerates_missing = value() != b"error";
                }
                [b'T', ..] => return Err(unsupported(&word)),
                _ if UNSUPPORTED_BY_LINKER.contains(&name) => return Err(unsupported(&word)),
                _ if is_listed(IGNORED_BY_LINKER_WITH_NEXT, name) => drop(value()),
                b"framework" => library = Some([&value()[..], b".framework"].concat()),
                b"Bstatic" | b"dn" | b"non_shared" | b"static" => takes_archives = true,
                b"Bdynamic" | b"dy" | b"call_shared" => takes_archives = false,
                b"whole-archive" | b"all_load" => is_whole = true,
                b"no-whole-archive" | b"noall_load" => is_whole = false,
                b"force_load" => (file, is_all_taken) = (Some(value()), true),
                b"push-state" => pushed.push((takes_archives, is_whole)),
                b"pop-state" => (takes_archives, is_whole) = pushed.pop().unwrap_or_default(),
                b"allow-multiple-definition" => rules.tolerates_doubles = true,
                b"gc-sections" | b"dead_strip" => rules.drops_what_is_unused = true,
                b"no-gc-sections" => rules.drops_what_is_unused = false,
                b"noinhibit-exec" | b"warn-unresolved-symbols" => rules.tolerates_missing = true,
                b"unresolved-symbols" => {
                    rules.tolerates_missing =
                        matches!(&value()[..], b"ignore-all" | b"ignore-in-object-files");
                }
                b"b" | b"format" => match value() {
                    it if it == b"binary" => return Err(unsupported(&word)),
                    _ => {}
                },
                b"z" => match &value()[..] {
                    b"muldefs" => rules.tolerates_doubles = true,
                    b"undefs" => rules.tolerates_missing = true,
                    b"execstack" => return Err(unsupported(b"-z execstack")),
                    _ => {}
                },
                b"u" | b"undefined" | b"require-defined" => {
                    let (name, prefix) = (value(), self.target.prefix_of_labels());
                    (self.names_to_find).push(name.strip_prefix(prefix).unwrap_or(&name).to_vec());
                }
                b"L" | b"library-path" => self.library_dirs.push(value()),
                b"l" | b"library" => library = Some(value()),
                _ => match &word[..] {
                    [b'-', b'l', name @ ..] => library = Some(name.to_vec()),
                    [b'-', b'L', directory @ ..] => self.library_dirs.push(directory.to_vec()),
                    [b'-', ..] => {}
                    [0, path @ ..] => file = Some(path.to_vec()),
                    _ if let Some((name, value)) = option_of_microsoft(&word) => match &name[..] {
                        b"defaultlib" => library = Some(value.to_vec()),
                        b"include" => self.names_to_find.push(value.to_vec()),
                        b"libpath" => self.library_dirs.push(value.to_vec()),
                        b"wholearchive" => (library, is_all_taken) = (Some(value.to_vec()), true),
                        _ => {}
                    },
                    // They need not be where the name says.
                    _ if word.ends_with(b".lib") || word.ends_with(b".dylib") => {
                        library = Some(word.clone());
                    }
                    _ if is_name_of_library_or_object(&word) => file = Some(word.clone()),
                    _ => {}
                },
            }
            if let Some(name) = library {
                let is_plain = !name.starts_with(b":") && !is_part_of_c_library(&name);
                self.libraries_of_flags.push(LibraryOfFlags {
                    name: match takes_archives && is_plain {
                        true => [b":lib", &name[..], b".a"].concat(),
                        false => name,
                    },
                    is_whole: is_all_taken,
                    ahead_of: None,
                });
            }
            if let Some(path) = file {
                let latest = self.libraries_of_flags.iter_mut().rev();
                (latest.take_while(|it| it.ahead_of.is_none()))
                    .for_each(|it| it.ahead_of = Some(path.clone()));
                self.whole_archives
                    .extend(is_all_taken.then(|| path.clone()));
                files.push(path);
            }
        }
        Ok(files)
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
            b"asm" => self.lacks_asm = !is_on,
            b"builtin" => self.no_builtin = !is_on,
            [b'b', b'u', b'i', b'l', b't', b'i', b'n', b'-', it @ ..] if !is_on => {
                self.not_built_in.push(it.to_vec());
            }
            b"common" => self.common = is_on,
            name @ (b"freestanding" | b"hosted") => {
                self.no_builtin = is_on == (name == b"freestanding");
                self.predefine(
                    b"__STDC_HOSTED__",
                    Some([b"1", b"0"][self.no_builtin as usize]),
                );
            }
            b"gnu89-inline" => self.gnu89_inline = is_on,
            b"inline" if !is_on => self.predefine_if(b"__NO_INLINE__", true),
            b"omit-frame-pointer" => {
                self.features &= !FRAME_POINTER;
                self.features |= !is_on as Features * FRAME_POINTER;
            }
            b"excess-precision=16" => self.rounds_halves = true,
            b"excess-precision=fast" | b"excess-precision=standard" => self.rounds_halves = false,
            b"fast-math" => {
                self.predefine_if(b"__FAST_MATH__", is_on);
                let others: [&[u8]; 2] = match is_on {
                    true => [b"finite-math-only", b"no-math-errno"],
                    false => [b"no-finite-math-only", b"math-errno"],
                };
                others.into_iter().for_each(|it| self.take_feature(it));
            }
            b"finite-math-only" => {
                self.predefine(b"__FINITE_MATH_ONLY__", Some([b"0", b"1"][is_on as usize]));
            }
            _ if let Some(it) = name.strip_prefix(b"align-functions=") => {
                let digits = it.iter().take_while(|it| it.is_ascii_digit()).take(5);
                let bytes = digits.fold(0u32, |all, it| all * 10 + (it - b'0') as u32);
                self.alignment_of_functions = bytes.next_power_of_two();
            }
            _ if let Some(it) = (name.strip_prefix(b"macro-prefix-map="))
                .or_else(|| name.strip_prefix(b"file-prefix-map=")) =>
            {
                let pair = split_at_equals(it).map(|it| it.map(<[u8]>::to_vec));
                self.prefixes_of_files.extend(pair);
            }
            name @ (b"wrapv" | b"strict-overflow") => {
                self.features &= !WRAPS;
                self.features |= (is_on == (name == b"wrapv")) as Features * WRAPS;
            }
            b"trapv" if is_on => self.features = self.features & !WRAPS | TRAPS,
            b"trapv" => self.features &= !TRAPS,
            b"trivial-auto-var-init=zero" | b"trivial-auto-var-init=pattern" => {
                self.clears_variables = true;
            }
            b"trivial-auto-var-init=uninitialized" => self.clears_variables = false,
            b"stack-reuse=all" => self.places_shared_by = Variables::All,
            b"stack-reuse=named_vars" => self.places_shared_by = Variables::Named,
            b"stack-reuse=none" => self.places_shared_by = Variables::None,
            b"finite-loops" => self.finite_loops = Some(is_on),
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
            b"math-errno" => {
                self.no_math_errno = !is_on;
                self.predefine_if(b"__NO_MATH_ERRNO__", !is_on);
            }
            b"ms-extensions" => self.ms_extensions = is_on,
            b"pack-struct" if self.target.is_linux() => self.packs_members = is_on,
            b"pack-struct" => self.pack = is_on as u8,
            b"pack-struct=1" | b"pack-struct=2" | b"pack-struct=4" | b"pack-struct=8" => {
                self.pack = name[name.len() - 1] - b'0';
            }
            b"pack-struct=16" => self.pack = 16,
            b"short-enums" => {
                self.features = self.features & !SHORT_ENUMS | (is_on as Features * SHORT_ENUMS);
            }
            b"short-wchar" => self.short_wchar = is_on,
            b"signed-char" => self.make_char_unsigned(!is_on),
            b"unsigned-char" => self.make_char_unsigned(is_on),
            _ => {}
        }
    }

    fn make_char_unsigned(&mut self, is_unsigned: bool) {
        self.char_is_unsigned = Some(is_unsigned);
        self.predefine_if(b"__CHAR_UNSIGNED__", is_unsigned);
    }

    pub(crate) fn char_is_unsigned(&self) -> bool {
        let as_usual = self.target.characters_are_unsigned();
        self.char_is_unsigned.unwrap_or(as_usual)
    }

    pub(crate) fn is_c90(&self) -> bool {
        self.standard == Standard::C90
    }

    pub(crate) fn is_c23(&self) -> bool {
        self.standard == Standard::C23
    }

    pub(crate) fn is_older_than_c23(&self) -> bool {
        !matches!(self.standard, Standard::NotNamed | Standard::C23)
    }

    /// Even if the condition is no constant.
    pub(crate) fn loops_may_not_end(&self) -> bool {
        let is_old = matches!(self.standard, Standard::C90 | Standard::C99);
        !self.finite_loops.unwrap_or(!is_old)
    }

    pub(crate) fn trusts_name(&self, name: &[u8]) -> bool {
        !self.no_builtin
            && !self.not_built_in.iter().any(|it| it == name)
            && !(self.is_strict && self.leaves_to_program(name))
    }

    fn leaves_to_program(&self, name: &[u8]) -> bool {
        let twin = match name {
            [twin @ .., b'f' | b'l'] => twin,
            _ => name,
        };
        let is_among = |names| is_listed(names, name) || is_listed(names, twin);
        is_among(NOT_IN_ANY_STANDARD)
            || (self.is_c90() && is_among(SINCE_C99))
            || (!self.is_c23() && is_among(SINCE_C23))
    }

    pub(crate) fn has_inline_of_gnu89(&self) -> bool {
        self.gnu89_inline || (self.is_c90() && !self.target.follows_microsoft())
    }

    /// And whether each is left to the program.
    pub(crate) fn words_that_may_be_names(&self) -> [(&'static [u8], bool); 4] {
        let lacks_inline = self.is_c90() && !self.target.follows_microsoft();
        [
            (b"asm", self.lacks_asm),
            (b"typeof", self.lacks_asm && !self.is_c23()),
            (b"inline", self.lacks_asm && lacks_inline),
            (b"restrict", self.is_c90()),
        ]
    }

    /// `struct tag;` in a structure is a member.
    pub(crate) fn tags_can_be_members(&self) -> bool {
        self.ms_extensions || self.target.follows_microsoft()
    }

    fn take_standard(&mut self, name: &[u8]) {
        let prefixes: [&[u8]; 3] = [b"gnu", b"c", b"iso9899:"];
        let year = prefixes.iter().find_map(|it| name.strip_prefix(*it));
        let version: &'static [u8];
        (self.standard, version) = match year.unwrap_or_default() {
            b"89" | b"90" | b"1990" => (Standard::C90, &b""[..]),
            b"199409" => (Standard::C90, &b"199409L"[..]),
            b"99" | b"9x" | b"1999" | b"199x" => (Standard::C99, &b"199901L"[..]),
            b"11" | b"1x" | b"2011" => (Standard::C11, &b"201112L"[..]),
            b"17" | b"18" | b"2017" | b"2018" => (Standard::C11, &b"201710L"[..]),
            b"23" | b"2x" | b"2024" => (Standard::C23, &b"202311L"[..]),
            _ => return,
        };
        self.is_strict = !name.starts_with(b"gnu");
        self.lacks_asm = self.is_strict;
        self.predefine(
            b"__STDC_VERSION__",
            (!version.is_empty()).then_some(version),
        );
    }
}
