//! `--config-file`. <https://github.com/nodejs/node/blob/v26.12.1/src/node_config_file.cc>

use bstr::BStr;
use bun_ast::E::{JsonValue, ObjectJSON};
use bun_core::{Output, strings};

use super::{Kind, NodeOption, exit_with_error, table};

pub(super) const DEFAULT_NAME: &[u8] = b"node.config.json";
const DEFAULT_FLAG: &[u8] = b"--experimental-default-config-file";
const FLAGS: [&[u8]; 3] = [
    b"--config-file",
    b"--experimental-config-file",
    DEFAULT_FLAG,
];
const NAMESPACES: [(&[u8], u8); 4] = [
    (b"bench", table::BENCH),
    (b"permission", table::PERMISSION),
    (b"test", table::TEST),
    (b"watch", table::WATCH),
];

pub(super) fn is_bare_flag(word: &[u8]) -> bool {
    FLAGS.contains(&word)
}

pub(super) fn is_flag(word: &[u8]) -> bool {
    (FLAGS.iter()).any(|flag| matches!(word.strip_prefix(*flag), Some([] | [b'=', ..])))
}

#[derive(Default)]
pub(super) struct Config {
    /// To be read like `NODE_OPTIONS`.
    pub node_options: Vec<u8>,
    pub namespace_flags: Vec<Vec<u8>>,
}

struct Invalid;

macro_rules! invalid {
    ($($argument:tt)*) => {{
        Output::print_errorln(format_args!($($argument)*));
        return Err(Invalid);
    }};
}

#[optimize(size)]
pub(super) fn load(exec_argv: &[&[u8]]) -> Config {
    let mut path = None;
    let mut words = exec_argv.iter().copied().peekable();
    while let Some(word) = words.next() {
        if is_bare_flag(word) {
            path = Some(DEFAULT_NAME);
        } else if is_flag(word) {
            if word.starts_with(DEFAULT_FLAG) {
                exit_with_error(b"--experimental-default-config-file does not take an argument");
            }
            let value = strings::index_of_char_usize(word, b'=').map(|index| &word[index + 1..]);
            path = value.filter(|value| !value.is_empty()).or(path);
        } else if super::takes_next_word(word, words.peek().copied()) {
            words.next();
        }
    }
    let Some(path) = path else {
        return Config::default();
    };

    let contents = match bun_sys::File::read_from(bun_sys::Fd::cwd(), path) {
        Ok(contents) => contents,
        Err(error) => {
            let reason = error.uv_code_label().map_or("unknown error", |it| it.1);
            Output::print_errorln(format_args!(
                "Cannot read configuration from {}: {}",
                BStr::new(path),
                reason
            ));
            exit_with_error(&[path, b": not found"].concat());
        }
    };
    let mut reader = Reader {
        path: BStr::new(path),
        node_options: Vec::new(),
        namespace_flags: Vec::new(),
    };
    if reader.read(&contents).is_err() {
        exit_with_error(&[path, b": invalid content"].concat());
    }

    let mut node_options = Vec::new();
    for option in &reader.node_options {
        node_options.push(b' ');
        node_options.extend_from_slice(option);
    }
    match super::split_environment_variable(&node_options) {
        Err(error) => exit_with_error(error.as_bytes()),
        Ok(words) if words.len() != reader.node_options.len() => exit_with_error(
            b"The number of NODE_OPTIONS doesn't match the number of flags in the config file",
        ),
        Ok(_) => {}
    }
    Config {
        node_options,
        namespace_flags: reader.namespace_flags,
    }
}

struct Reader<'a> {
    path: &'a BStr,
    node_options: Vec<Vec<u8>>,
    namespace_flags: Vec<Vec<u8>>,
}

#[optimize(size)]
fn integer(value: &JsonValue) -> Option<f64> {
    match value {
        JsonValue::Number(number) => Some(number.value()).filter(|number| number.fract() == 0.0),
        _ => None,
    }
}

#[optimize(size)]
fn property<'a>(object: &'a ObjectJSON, key: &[u8]) -> Option<&'a JsonValue> {
    (object.properties().iter())
        .find(|property| property.key.slice() == key)
        .map(|property| &property.value)
}

#[optimize(size)]
fn major_version() -> f64 {
    let version = bun_core::Environment::REPORTED_NODEJS_VERSION;
    (strings::split(version.as_bytes(), b".").next())
        .and_then(|major| strings::parse_int::<u32>(major, 10).ok())
        .map_or(0.0, f64::from)
}

impl Reader<'_> {
    #[optimize(size)]
    fn read(&mut self, contents: &[u8]) -> Result<(), Invalid> {
        let path = self.path;
        if contents.trim_ascii().is_empty() {
            invalid!("Can't parse {path}");
        }
        bun_ast::initialize_store();
        let source = bun_ast::Source::init_path_string(path, contents);
        let log = bun_ast::Log::init();
        let Ok(parsed) = bun_parsers::json::ParsedJson::parse_npm_manifest(&source, &log) else {
            invalid!("Can't parse {path}");
        };
        let bun_ast::ExprData::EObjectJSON(root) = &parsed.root.data else {
            invalid!("Root value unexpected not an object for {path}\n");
        };
        let root = root.get();
        let keys = || {
            root.properties()
                .iter()
                .map(|property| property.key.slice())
        };
        if keys().any(|key| key == b"configs")
            && keys().any(|key| key != b"configs" && key != b"$schema")
        {
            invalid!("\"configs\" cannot be mixed with other configuration fields for {path}");
        }
        self.read_object(root, true)
    }

    #[optimize(size)]
    fn read_object(&mut self, object: &ObjectJSON, may_select: bool) -> Result<(), Invalid> {
        let path = self.path;
        let mut seen: Vec<&'static str> = Vec::new();
        let mut implicit: Vec<&[u8]> = Vec::new();
        for property in object.properties() {
            let (key, value) = (property.key.slice(), &property.value);
            match key {
                b"$schema" => {}
                b"nodeVersion" => match integer(value) {
                    None => invalid!(
                        "\"nodeVersion\" value unexpected for {path} (should be an integer)"
                    ),
                    Some(version) if version != major_version() => invalid!(
                        "\"nodeVersion\" {version} does not match current Node.js version {} for {path}",
                        major_version()
                    ),
                    Some(_) => {}
                },
                b"configs" => {
                    if !may_select {
                        invalid!("\"configs\" is not allowed inside a versioned config for {path}");
                    }
                    let Some(configs) = value.as_array() else {
                        invalid!("\"configs\" value unexpected for {path} (should be an array)");
                    };
                    self.select(configs.items())?;
                }
                b"testRunner" => {
                    invalid!("the \"testRunner\" namespace has been removed. Use \"test\" instead.")
                }
                _ => {
                    let namespace = NAMESPACES.iter().find(|(name, _)| *name == key);
                    if namespace.is_none() && key != b"nodeOptions" {
                        invalid!("Unknown namespace {}", BStr::new(key));
                    }
                    let Some(options) = value.as_object() else {
                        invalid!(
                            "\"{}\" value unexpected for {path} (should be an object)",
                            BStr::new(key)
                        );
                    };
                    let (flag, output) = match namespace {
                        Some((name, flag)) => {
                            if !implicit.contains(name) {
                                implicit.push(name);
                            }
                            (*flag, &mut self.namespace_flags)
                        }
                        None => (table::ENV, &mut self.node_options),
                    };
                    for property in options.properties() {
                        let name = property.key.slice();
                        let option = super::find(&[b"--", name].concat())
                            .filter(|option| option.flags & flag != 0);
                        let Some(option) = option else {
                            invalid!(
                                "Unknown or not allowed option {} for namespace {}",
                                BStr::new(name),
                                BStr::new(key)
                            );
                        };
                        if seen.contains(&option.name) {
                            invalid!("Option {} is already defined", option.name);
                        }
                        seen.push(option.name);
                        write_option(option, &property.value, output)?;
                    }
                }
            }
        }
        for namespace in implicit {
            if !seen.iter().any(|name| &name.as_bytes()[2..] == namespace) {
                self.namespace_flags.push([b"--", namespace].concat());
            }
        }
        Ok(())
    }

    #[optimize(size)]
    fn select(&mut self, configs: &[JsonValue]) -> Result<(), Invalid> {
        let path = self.path;
        for (index, entry) in configs.iter().enumerate() {
            let Some(entry) = entry.as_object() else {
                invalid!("\"configs[{index}]\" value unexpected for {path} (should be an object)");
            };
            let Some(version) = property(entry, b"nodeVersion") else {
                invalid!("\"configs[{index}].nodeVersion\" is required for {path}");
            };
            let Some(version) = integer(version) else {
                invalid!(
                    "\"configs[{index}].nodeVersion\" value unexpected for {path} (should be an integer)"
                );
            };
            if version != major_version() {
                continue;
            }
            let Some(config) = property(entry, b"config") else {
                invalid!("\"configs[{index}].config\" is required for {path}");
            };
            let Some(config) = config.as_object() else {
                invalid!(
                    "\"configs[{index}].config\" value unexpected for {path} (should be an object)"
                );
            };
            return self.read_object(config, false);
        }
        invalid!(
            "No config found for current Node.js version {} in \"configs\" for {path}",
            major_version()
        );
    }
}

#[optimize(size)]
fn write_option(
    option: &NodeOption,
    value: &JsonValue,
    output: &mut Vec<Vec<u8>>,
) -> Result<(), Invalid> {
    let name = option.name;
    let with_value = |value: &[u8]| [name.as_bytes(), b"=", value].concat();
    match (option.kind, value) {
        (Kind::NoOp, _) => invalid!("No-op flag {name} is currently not supported"),
        (Kind::V8Option, _) => invalid!("V8 flag {name} is currently not supported"),
        (Kind::Boolean, JsonValue::Boolean(true)) => output.push(name.into()),
        (Kind::Boolean, JsonValue::Boolean(false)) => {
            output.push([b"--no-", &name.as_bytes()[2..]].concat())
        }
        (Kind::String | Kind::StringList, JsonValue::String(text)) => {
            output.push(with_value(text.slice()))
        }
        (Kind::StringList, JsonValue::Array(items)) => {
            for item in items.get().items() {
                let Some(text) = item.as_str() else {
                    invalid!("Invalid value for {name}");
                };
                output.push(with_value(text));
            }
        }
        (Kind::Integer | Kind::UInteger | Kind::HostPort, _) => {
            let number = integer(value).filter(|&number| match option.kind {
                Kind::Integer => number.abs() <= i64::MAX as f64,
                _ => (0.0..=u64::MAX as f64).contains(&number),
            });
            let Some(number) = number else {
                invalid!("Invalid value for {name}");
            };
            output.push(with_value(number.to_string().as_bytes()));
        }
        _ => invalid!("Invalid value for {name}"),
    }
    Ok(())
}
