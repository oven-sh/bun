//! What `bun fmt` tells the user, apart from a [`Problem`](super::Problem) with a file's text.

use super::config::{RepeatedKey, write_as_shown, yaml_message};
use super::{prettier, tailwind};
use crate::fs::describe;
use crate::paths;
use crate::run::Fatal;
use bun_format::sort_imports::InvalidSettings;
use bun_lint::js_plugin::Unformatted;
use bun_lint::json::ParseError;
use bun_lint::linter::config::InvalidGlob;
use bun_lint::options::Json;

/// A `Vec<u8>` is a path or a pattern, unless it says otherwise.
#[derive(Clone)]
pub(crate) enum Error {
    Fatal(Fatal),
    /// Two flags.
    Conflict(&'static [u8], &'static [u8]),
    RepeatedMode(&'static [u8]),
    SecondMode {
        first: &'static [u8],
        second: &'static [u8],
    },
    /// From `NamedPipes::load`.
    Pipe(Vec<u8>),
    CannotReadStdin(bun_sys::Error),
    CannotReadConfig(Vec<u8>, bun_sys::Error),
    CannotLoadConfig(Vec<u8>, Unloadable),
    ConfigIsNotJson(Vec<u8>),
    ViteConfigWithoutFmt(Vec<u8>),
    TwoConfigs {
        names: [&'static [u8]; 2],
        directory: Vec<u8>,
    },
    InvalidGlobInOverride(InvalidGlob),
    IgnorePatternWithParent(Vec<u8>),
    InvalidIgnorePattern(Box<[u8]>),
    EmptyPath,
    /// See [`May`](super::config::May). It isn't shown.
    MayNot,
    InvalidValue {
        name: Vec<u8>,
        value: Vec<u8>,
    },
    NotAnInteger {
        name: Vec<u8>,
        value: Vec<u8>,
    },
    WrongType {
        name: &'static [u8],
        expected: Type,
        received: Json,
    },
    PrintWidthOutOfRange,
    TabWidthOutOfRange,
    SortImports(InvalidSettings),
    Tailwind(Vec<tailwind::Failure>),
    CannotReadIgnoreFile(Vec<u8>, bun_sys::Error),
    IgnoreFileNotFound(Vec<u8>),
    InvalidGlob(InvalidGlob),
    SymbolicLink(Vec<u8>),
    NegatedFile(Vec<u8>),
    EmptyDirectory(Vec<u8>),
    UnmatchedPattern(Vec<u8>),
    NoMatchingFiles(Vec<Vec<u8>>),
    NoTargetFile,
    CannotRead(Vec<u8>, bun_sys::Error),
    /// With the error from `fs::write_atomically`.
    CannotWrite(Vec<u8>, Vec<u8>),
    NoParser(Vec<u8>),
    SvelteIsOff(Vec<u8>),
    Prettier(Vec<u8>, Unformatted),
}

#[derive(Clone)]
pub(crate) enum Unloadable {
    Syntax(ParseError),
    RepeatedKey(RepeatedKey),
    /// A boolean or a number.
    NotAnObject(Json),
    Plugins,
    Overrides,
}

#[derive(Copy, Clone)]
pub(crate) enum Type {
    Integer,
    String,
    Strings,
    Boolean,
}

impl From<Fatal> for Error {
    fn from(error: Fatal) -> Error {
        Error::Fatal(error)
    }
}

impl Error {
    /// True if it makes Prettier end the run with exit code 1.
    pub(crate) fn is_invalid_value(&self) -> bool {
        matches!(self, Error::NotAnInteger { .. } | Error::WrongType { .. })
    }

    pub(crate) fn message(&self) -> Vec<u8> {
        let wrong_type = |name: &[u8], expected: Type, received: &[u8]| {
            let expected: &[u8] = match expected {
                Type::Integer => b"an integer",
                Type::String => b"a string",
                Type::Strings => b"an array of a string",
                Type::Boolean => b"true or false",
            };
            let start = [b"Invalid ", name, b" value. Expected ", expected].concat();
            [&start[..], b", but received ", received, b"."].concat()
        };
        let parts: &[&[u8]] = match self {
            Error::Fatal(error) => &[&error.message()],
            Error::Conflict(a, b) => &[b"Cannot use --", a, b" and --", b, b" together."],
            Error::RepeatedMode(mode) => &[
                b"argument `--",
                mode,
                b"` cannot be used multiple times in this context",
            ],
            Error::SecondMode { first, second } => &[
                b"`--",
                second,
                b"` cannot be used at the same time as `--",
                first,
                b"`",
            ],
            Error::CannotReadStdin(error) => &[b"Cannot read standard input: ", &describe(error)],
            Error::CannotReadConfig(path, error) => &[
                b"Cannot read the configuration file ",
                path,
                b": ",
                &describe(error),
            ],
            Error::CannotLoadConfig(path, why) => &[
                b"Cannot load the configuration file ",
                path,
                b":\n",
                &why.message(path),
            ],
            Error::ConfigIsNotJson(path) => &[b"JSON Error in \"", path, b"\""],
            Error::ViteConfigWithoutFmt(path) => &[
                b"Failed to load configuration file.\nExpected a `fmt` field in the default export of ",
                path,
            ],
            Error::TwoConfigs { names, directory } => &[
                b"Both '",
                names[0],
                b"' and '",
                names[1],
                b"' found in ",
                directory,
                b".",
            ],
            Error::InvalidGlobInOverride(error) => {
                &[b"Failed to parse configuration.\n", &error.message()]
            }
            Error::IgnorePatternWithParent(pattern) => &[
                b"Failed to parse configuration.\nInvalid pattern `",
                pattern,
                b"` in `ignorePatterns`: `..` is not supported, patterns are resolved within the config file's directory",
            ],
            Error::InvalidIgnorePattern(line) => &[
                b"Failed to parse configuration.\nFailed to add ignore pattern `",
                line,
                b"` from `ignorePatterns`",
            ],
            Error::EmptyPath => &[b"The path of a directory is empty."],
            Error::MayNot => &[],
            Error::InvalidValue { name, value } => &[b"Invalid ", name, b" value: ", value, b"."],
            Error::NotAnInteger { name, value } => &[&wrong_type(name, Type::Integer, value)],
            Error::WrongType {
                name,
                expected,
                received,
            } => {
                let mut shown = Vec::new();
                write_as_shown(&mut shown, received);
                return wrong_type(name, *expected, &shown);
            }
            Error::PrintWidthOutOfRange => {
                &[b"Invalid printWidth: The line width should be between 1 and 320"]
            }
            Error::TabWidthOutOfRange => {
                &[b"Invalid tabWidth: The indent width should be between 0 and 24"]
            }
            Error::SortImports(error) => &[&error.message()],
            Error::Tailwind(failures) => {
                let lines: Vec<_> = failures.iter().map(tailwind::Failure::message).collect();
                return lines.join(&b'\n');
            }
            Error::CannotReadIgnoreFile(path, error) => {
                &[b"Unable to read '", path, b"': ", &describe(error)]
            }
            Error::IgnoreFileNotFound(path) => &[path, b": File not found"],
            Error::InvalidGlob(error) => &[&error.message()],
            Error::Pipe(error) => &[error],
            Error::SymbolicLink(path) => &[
                b"Explicitly specified pattern \"",
                path,
                b"\" is a symbolic link.",
            ],
            Error::NegatedFile(path) => &[
                b"Explicitly specified file was ignored due to negative glob patterns: \"",
                path,
                b"\".",
            ],
            Error::EmptyDirectory(path) => &[
                b"No supported files were found in the directory: \"",
                path,
                b"\".",
            ],
            Error::UnmatchedPattern(pattern) => &[
                b"No files matching the pattern were found: \"",
                pattern,
                b"\".",
            ],
            Error::NoMatchingFiles(patterns) => {
                &[b"No matching files. Patterns: ", &patterns.join(&b' ')]
            }
            Error::NoTargetFile => &[
                b"Expected at least one target file. All matched files may have been excluded by ignore rules.",
            ],
            Error::CannotRead(path, error) => {
                &[b"Unable to read file \"", path, b"\":\n", &describe(error)]
            }
            Error::CannotWrite(path, why) => &[b"Unable to write file \"", path, b"\":\n", why],
            Error::NoParser(path) => &[
                b"No parser could be inferred for file \"",
                &paths::to_native(path.clone()),
                b"\".",
            ],
            Error::SvelteIsOff(path) => &[
                b"Cannot use --parser svelte, because Svelte is off for \"",
                &paths::to_native(path.clone()),
                b"\".",
            ],
            Error::Prettier(path, why) => &[path, b": ", &prettier::describe(why.clone())],
        };
        parts.concat()
    }
}

impl Unloadable {
    fn message(&self, path: &[u8]) -> Vec<u8> {
        match self {
            Unloadable::Syntax(why) => why.message().to_vec(),
            Unloadable::RepeatedKey(key) => yaml_message(key),
            Unloadable::NotAnObject(json) => {
                let kind: &[u8] = match json {
                    Json::Bool(_) => b"boolean",
                    _ => b"number",
                };
                let start: &[u8] = b"Config is only allowed to be an object, but received ";
                [start, kind, b" in \"", path, b"\""].concat()
            }
            Unloadable::Plugins => b"\"plugins\" must be an array".to_vec(),
            Unloadable::Overrides => b"\"overrides\" must be an array of objects, each with \"files\" set to a pattern or an array of patterns".to_vec(),
        }
    }
}

/// A warning or a note.
#[derive(PartialEq)]
pub(crate) enum Notice {
    DependsOnBothTools,
    ConfigIgnored {
        used: Vec<u8>,
        ignored: &'static [u8],
    },
    MissingPlugins {
        names: Vec<Vec<u8>>,
        config: Vec<u8>,
    },
    UnknownOption {
        name: Vec<u8>,
        display_value: Vec<u8>,
    },
    TailwindStylesheetAndConfig,
    DeprecatedTailwindOption(&'static [u8]),
}

impl Notice {
    pub(crate) fn message(&self) -> Vec<u8> {
        match self {
            Notice::DependsOnBothTools => b"No config file found, and package.json depends on both oxfmt and prettier\n  Formatting like oxfmt. Add a config file to change that.".to_vec(),
            Notice::ConfigIgnored { used, ignored } => {
                let key: &[u8] = match ignored.starts_with(b"package.") {
                    true => b"prettier in ",
                    false => b"",
                };
                let end = b" is ignored. Use --config to pick it.";
                [b"Using ", &used[..], b". ", key, ignored, end].concat()
            }
            Notice::MissingPlugins { names, config } => {
                let end: &[u8] = match names.len() {
                    1 => b" has no effect because bun fmt does not include that plugin",
                    _ => b" have no effect because bun fmt does not include those plugins",
                };
                [&names.join(&b", "[..]), &b" in "[..], config, end].concat()
            }
            Notice::UnknownOption {
                name,
                display_value,
            } => [
                b"Ignored unknown option { ",
                &name[..],
                b": ",
                display_value,
                b" }.",
            ]
            .concat(),
            Notice::TailwindStylesheetAndConfig => b"You have specified a Tailwind CSS stylesheet and a Tailwind CSS config at the same time. Use stylesheetPath unless you are using v3. Preferring the stylesheet.".to_vec(),
            Notice::DeprecatedTailwindOption(old) => {
                let start =
                    b"Deprecated: Use the `tailwindStylesheet` option for v4 projects instead of `";
                [&start[..], old, b"`."].concat()
            }
        }
    }
}
