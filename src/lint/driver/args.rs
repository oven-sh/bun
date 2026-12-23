//! Parses a command line the way optionator, ESLint's option parser, does. The flags are a
//! `bun_clap` table, which also prints the help.

use crate::format::Format;
use crate::paths;
use bun_clap as clap;
use bun_core::strings;
use bun_lint::linter::NativePlugins;

pub type Param = clap::Param<clap::Help>;

/// The flags under one heading in `--help --all`.
pub struct Group {
    pub title: &'static str,
    pub params: &'static [Param],
}

/// A command's flags, as `--help` lists them.
pub struct Help {
    /// `--help --all` shows all of them.
    pub groups: &'static [Group],
    /// Long names of the flags that plain `--help` shows, in display order.
    pub common: &'static [&'static [u8]],
}

impl Help {
    pub fn common(&self) -> Vec<Param> {
        let find = |name: &&[u8]| {
            let mut params = self.groups.iter().flat_map(|group| group.params);
            params.find(|param| param.names.long == Some(*name))
        };
        self.common.iter().filter_map(find).copied().collect()
    }

    pub(crate) const fn describes_every_flag(&self) -> bool {
        let mut group = 0;
        while group < self.groups.len() {
            let params = self.groups[group].params;
            let mut at = 0;
            while at < params.len() {
                if params[at].id.msg.is_empty() {
                    return false;
                }
                at += 1;
            }
            group += 1;
        }
        true
    }
}

/// Why the command line is invalid. The exit code is 2, like ESLint's.
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum UsageError {
    UnknownOption {
        option: Vec<u8>,
        closest: Option<&'static [u8]>,
    },
    NotBoolean {
        name: Vec<u8>,
        value: Vec<u8>,
    },
    NotObject {
        name: &'static [u8],
        value: Vec<u8>,
    },
    NotSeverity {
        name: &'static [u8],
        value: Vec<u8>,
    },
    ValueRequired {
        name: &'static [u8],
        value_type: &'static [u8],
    },
    /// A short flag that takes a value, like the `c` of `-cv`.
    NotLastInGroup(u8),
    NegatedNonBoolean(Vec<u8>),
    NegativeNumber,
    UnknownFlavor(Vec<u8>),
    /// A wildcard is set to `"warn"` or `"error"`.
    WildcardNotOff(Vec<u8>),
    InvalidFixType,
    InvalidMaxWarnings(Vec<u8>),
    InvalidConcurrency(Vec<u8>),
    InvalidThreads(Vec<u8>),
    UnknownNativePlugin(Vec<u8>),
    InvalidCacheStrategy(Vec<u8>),
    /// Has everything after `--debug=`.
    DebugFilesCombined(Vec<u8>),
    UnknownDebugOption {
        options: Vec<u8>,
        option: Vec<u8>,
    },
    StagedAndChanged,
    InvalidFormatOption {
        name: &'static [u8],
        value: Vec<u8>,
    },
    UnknownFormat(Vec<u8>),
    /// Two flags that can't be used together.
    Conflict(&'static [u8], &'static [u8]),
    PrintConfigWithPatterns,
    PrintConfigWithStdin,
    FixWithStdin,
    FixTypeWithoutFix,
    SuppressionsWithStdin,
    NoExtensions,
    /// Has its index in `--ext`.
    EmptyExtension(usize),
    TsconfigMissing(Vec<u8>),
    UnsupportedFlag(&'static [u8]),
    Fmt(Vec<u8>),
}

impl UsageError {
    pub fn message(&self) -> Vec<u8> {
        let cannot_parse = |options: &[u8]| [b"couldn't parse `", options, b"`: "].concat();
        let native_plugins = || NativePlugins::names().collect::<Vec<_>>().join(", ");
        let parts: &[&[u8]] = match self {
            UsageError::UnknownOption {
                option,
                closest: Some(closest),
            } => &[
                b"Invalid option '",
                option,
                b"' - perhaps you meant '--",
                closest,
                b"'?",
            ],
            UsageError::UnknownOption { option, .. } => &[b"Invalid option '", option, b"'."],
            UsageError::NotBoolean { name, value } => &[
                b"Invalid value for option '",
                name,
                b"' - expected type Boolean, received value: ",
                value,
                b".",
            ],
            UsageError::NotObject { name, value } => &[
                b"Invalid value for option '",
                name,
                b"' - expected type Object, received value: ",
                value,
                b".",
            ],
            UsageError::NotSeverity { name, value } => &[
                b"Option ",
                name,
                b": '",
                value,
                b"' not one of off, warn, error, 0, 1, or 2.",
            ],
            UsageError::ValueRequired { name, value_type } => &[
                b"Value for '",
                name,
                b"' of type '",
                value_type,
                b"' required.",
            ],
            UsageError::NotLastInGroup(short) => &[
                b"Can't set argument '",
                &[*short],
                b"' when not last flag in a group of short flags.",
            ],
            UsageError::NegatedNonBoolean(name) => &[
                b"Only use 'no-' prefix for Boolean options, not with '",
                name,
                b"'.",
            ],
            UsageError::NegativeNumber => &[b"No -NUM option defined."],
            UsageError::UnknownFlavor(value) => {
                &[b"--flavor must be eslint or oxlint, not \"", value, b"\""]
            }
            UsageError::WildcardNotOff(id) => &[
                b"\"",
                id,
                b"\" can only be \"off\"\n  ",
                b"To turn rules on, name them or use [lint.categories]",
            ],
            UsageError::InvalidFixType => &[
                b"Invalid Options:\n- 'fixTypes' must be an array of any of \"directive\", \"problem\", \"suggestion\", and \"layout\".",
            ],
            UsageError::InvalidMaxWarnings(value) => &[
                b"Invalid value for option 'max-warnings' - expected type Int, received value: ",
                value,
                b".",
            ],
            UsageError::InvalidConcurrency(value) => &[
                b"Option concurrency: '",
                value,
                b"' is not a positive integer, 'auto' or 'off'.",
            ],
            UsageError::InvalidThreads(value) => {
                &[b"--threads takes a number, not \"", value, b"\""]
            }
            UsageError::UnknownNativePlugin(name) => &[
                b"Unknown plugin \"",
                name,
                b"\" in --native-plugin-rules\n  Available plugins: ",
                &native_plugins().into_bytes(),
            ],
            UsageError::InvalidCacheStrategy(value) => &[
                b"Option cache-strategy: '",
                value,
                b"' not one of metadata or content.",
            ],
            UsageError::DebugFilesCombined(options) => &[
                &cannot_parse(options),
                b"debug option 'files' cannot be combined with other debug options",
            ],
            UsageError::UnknownDebugOption { options, option } => &[
                &cannot_parse(options),
                b"'",
                option,
                b"' is not a known debug option",
            ],
            UsageError::StagedAndChanged => &[b"--staged and --changed cannot be used together"],
            UsageError::InvalidFormatOption { name, value } => {
                &[b"Invalid ", name, b" value: ", value, b"."]
            }
            UsageError::UnknownFormat(name) => &[
                b"Unknown format \"",
                name,
                b"\"\n  Available formats: ",
                Format::NAMES.as_bytes(),
            ],
            UsageError::Conflict(first, second) => &[
                b"The --",
                first,
                b" option and the --",
                second,
                b" option cannot be used together.",
            ],
            UsageError::PrintConfigWithPatterns => {
                &[b"The --print-config option must be used with exactly one file name."]
            }
            UsageError::PrintConfigWithStdin => {
                &[b"The --print-config option is not available for piped-in code."]
            }
            UsageError::FixWithStdin => &[
                b"The --fix option is not available for piped-in code; use --fix-dry-run instead.",
            ],
            UsageError::FixTypeWithoutFix => {
                &[b"The --fix-type option requires either --fix or --fix-dry-run."]
            }
            UsageError::SuppressionsWithStdin => &[
                b"The --suppress-all, --suppress-rule, and --prune-suppressions options cannot be used with piped-in code.",
            ],
            UsageError::NoExtensions => &[b"The --ext option value cannot be empty."],
            UsageError::EmptyExtension(index) => &[
                &format!("The --ext option arguments cannot be empty strings. Found an empty string at index {index}.")
                    .into_bytes(),
            ],
            UsageError::TsconfigMissing(path) => &[
                b"The tsconfig file \"",
                &paths::to_native(path.clone()),
                b"\" does not exist, Please provide a valid tsconfig file.",
            ],
            UsageError::UnsupportedFlag(flag) => &[b"bun lint does not support --", flag],
            UsageError::Fmt(message) => &[message],
        };
        parts.concat()
    }
}

pub(crate) fn error<T>(parts: &[&[u8]]) -> Result<T, UsageError> {
    Err(UsageError::Fmt(parts.concat()))
}

/// One parsed command-line argument.
pub(crate) enum Argument<'a> {
    Flag {
        /// The long name in the table.
        name: &'static [u8],
        /// `None` for a flag that doesn't take a value.
        value: Option<&'a [u8]>,
        /// False if it's written `--no-..` or `--..=false`.
        is_on: bool,
    },
    Positional(&'a [u8]),
}

/// Calls `take` with each parsed argument, in order.
pub(crate) fn parse<'a>(
    params: &'static [Param],
    args: &[&'a [u8]],
    take: &mut dyn FnMut(Argument<'a>) -> Result<(), UsageError>,
) -> Result<(), UsageError> {
    let find_long = |name: &[u8]| {
        params.iter().find(|param| {
            param.names.long == Some(name) || param.names.long_aliases.contains(&name)
        })
    };
    let find_short = |name: u8| params.iter().find(|param| param.names.short == Some(name));
    let unknown = |option_text: &[u8], name: &[u8]| {
        let closest = (params.iter().filter_map(|param| param.names.long))
            .min_by_key(|long| strings::edit_distance(name.iter().copied(), *long));
        let option = option_text.to_vec();
        Err(UsageError::UnknownOption { option, closest })
    };
    // The flag whose value is the next argument.
    let mut awaited: Option<&'static Param> = None;
    let name_of = |param: &'static Param| param.names.long.unwrap_or_default();
    let is_flag = |param: &Param| param.takes_value == clap::Values::None;
    let boolean = |name: &[u8], value: &[u8]| match value {
        b"true" => Ok(true),
        b"false" => Ok(false),
        _ => Err(UsageError::NotBoolean {
            name: name.to_vec(),
            value: value.to_vec(),
        }),
    };
    let value_required = |param: &'static Param| UsageError::ValueRequired {
        name: name_of(param),
        value_type: param.id.value,
    };
    let flag = |param: &'static Param, value: Option<&'a [u8]>, is_on: bool| Argument::Flag {
        name: name_of(param),
        value,
        is_on,
    };
    let mut rest_is_positional = Vec::new();
    let mut args = args.iter().copied();
    while let Some(arg) = args.next() {
        if arg == b"--" {
            rest_is_positional.extend(args.by_ref());
            break;
        }
        // `/^(--?)([a-zA-Z][-a-zA-Z0-9]*)(=)?(.*)?$/`
        let dashes = arg.iter().take_while(|byte| **byte == b'-').count().min(2);
        let rest = &arg[dashes..];
        let name_len = rest
            .iter()
            .take_while(|byte| byte.is_ascii_alphanumeric() || **byte == b'-')
            .count();
        if dashes > 0 && rest.first().is_some_and(u8::is_ascii_alphabetic) {
            if let Some(param) = awaited {
                return Err(value_required(param));
            }
            let (name, value) = (&rest[..name_len], rest[name_len..].strip_prefix(b"="));
            if dashes == 1 {
                for (at, short) in name.iter().enumerate() {
                    let Some(param) = find_short(*short) else {
                        return unknown(&[b'-', *short], &name[at..=at]);
                    };
                    match (at + 1 == name.len(), is_flag(param), value) {
                        (true, true, Some(value)) => {
                            take(flag(param, None, boolean(name_of(param), value)?))?
                        }
                        (true, false, Some(value)) => take(flag(param, Some(value), true))?,
                        (true, false, None) => awaited = Some(param),
                        (_, true, _) => take(flag(param, None, true))?,
                        (false, false, _) => return Err(UsageError::NotLastInGroup(*short)),
                    }
                }
                continue;
            }
            let (positive, is_negated) = match name.strip_prefix(b"no-") {
                Some(positive) if !positive.is_empty() => (positive, true),
                _ => (name, false),
            };
            let Some(param) = find_long(positive) else {
                return unknown(&[b"--", name].concat(), positive);
            };
            match (is_flag(param), value) {
                (true, Some(value)) => {
                    take(flag(param, None, boolean(positive, value)? != is_negated))?
                }
                (true, None) => take(flag(param, None, !is_negated))?,
                (false, _) if is_negated => {
                    return Err(UsageError::NegatedNonBoolean(positive.to_vec()));
                }
                (false, Some(value)) => take(flag(param, Some(value), true))?,
                (false, None) if param.takes_value == clap::Values::OneOptional => {
                    take(flag(param, None, true))?
                }
                (false, None) => awaited = Some(param),
            }
        } else if let [b'-', number @ ..] = arg
            && number.first().is_some_and(u8::is_ascii_digit)
            && number.last().is_some_and(u8::is_ascii_digit)
            && number
                .iter()
                .all(|byte| byte.is_ascii_digit() || *byte == b'.')
            && strings::count_char(number, b'.') <= 1
        {
            return Err(UsageError::NegativeNumber);
        } else if let Some(param) = awaited.take() {
            take(flag(param, Some(arg), true))?;
        } else {
            take(Argument::Positional(arg))?;
        }
    }
    if let Some(param) = awaited {
        return Err(value_required(param));
    }
    rest_is_positional
        .into_iter()
        .try_for_each(|arg| take(Argument::Positional(arg)))
}
