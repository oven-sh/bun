//! Why a config can't be used.

use super::eslintrc::{COMMAND_LINE, LegacyFailure, SchemaProblem, inspect, printed};
use super::oxlint_options::{SerdeError, write_debug};
use crate::js_plugin::PluginError;
use crate::language::InvalidLanguageOptions;
use crate::linter::message::{RuleId, write_js_string, write_json_indented};
use crate::linter::registry::parse_rule_id;
use crate::linter::schema::InvalidOptions;
use crate::options::Json;
use bun_core::strings;

#[derive(Clone, Debug)]
pub enum ConfigError {
    // eslint.config.js
    /// In the object that has this `name`.
    InObject(Option<Box<[u8]>>, Box<ConfigError>),
    InKey(Box<[u8]>, Box<ConfigError>),
    /// With the object's index among the user's.
    InvalidBase(InvalidBase, usize),
    /// A function in `files` or `ignores`, with the same index.
    FunctionPattern(usize),
    UnexpectedKey(Box<[u8]>),
    NotAnObject,
    NotAString,
    NotABoolean,
    NotASeverity,
    NotASeverityOrBoolean,
    EslintrcPlugins,
    EslintrcKey,
    Rule(Box<[u8]>, RuleProblem),
    BigIntInOptions,
    LanguageOptions(InvalidLanguageOptions),
    /// With the rules that don't support it.
    UnsupportedLanguage(Box<[u8]>, Vec<RuleId>),
    ProcessorNotFound(Box<[u8]>),
    ExtendsIsNotAnArray,
    PresetNotFound(Box<[u8]>),
    NonObjectConfig,
    BasePathInExtends,
    NestedExtends,
    TooManyExtends,
    PluginRedefined(Box<[u8]>),
    PluginLoadedTwice(Box<[u8]>),
    PluginNotLoaded(Box<[u8]>, PluginError),

    // .oxlintrc.json
    Unparsable(SerdeError),
    /// Each with the plugin and the rule's name.
    InvalidOxlintOptions(Vec<(Box<[u8]>, Box<[u8]>, SerdeError)>),
    RuleNotInPlugin(Box<[u8]>),
    JsRuleTakesNoOptions(Box<[u8]>),
    /// With the options, merged with the defaults.
    InvalidJsOptions(Box<[u8]>, Json, InvalidOptions),
    JsPluginNotLoaded(Box<[u8]>, PluginError),
    ReservedPluginName(Box<[u8]>),
    NamedConfig(Box<[u8]>),
    ExtendedFileNotFound(Box<[u8]>),
    /// The directory of the file that extends it, and its name there.
    InExtendedFile(Box<[u8]>, Box<[u8]>, Box<ConfigError>),
    InvalidCategory(Box<[u8]>),

    // .eslintrc
    /// In the `ConfigArrayElement` that has this name.
    InElement(Box<[u8]>, Box<ConfigError>),
    /// What `_loadExtends` adds to an error without a `messageTemplate`.
    ReferencedFrom(Box<[u8]>, Box<ConfigError>),
    /// `validateConfigSchema`
    InvalidSchema(Box<[u8]>, Vec<SchemaProblem>),
    /// The rule, and what it has in place of a severity.
    InvalidLegacySeverity(Box<[u8]>, Option<Json>),
    InvalidLegacyOptions(Box<[u8]>, InvalidOptions),
    InvalidOverridePattern(Box<[u8]>),
    UnknownEnvironment(Box<[u8]>),
    InvalidGlobal {
        id: Box<[u8]>,
        element: Box<[u8]>,
        value: Json,
    },
    UnknownProcessor {
        processor: Box<[u8]>,
        element: Box<[u8]>,
    },
    PluginNameIsNotAString(Json),
    PathInPlugins,
    PathInExtends,
    /// `messages/extend-config-missing.js`, with the importer.
    ConfigMissing(Box<[u8]>, Box<[u8]>),
    /// `messages/plugin-invalid.js`, with the importer.
    PluginInvalid(Box<[u8]>, Box<[u8]>),
    /// `messages/plugin-missing.js`
    PluginMissing {
        request: Box<[u8]>,
        from: Box<[u8]>,
        importer: Box<[u8]>,
    },
    /// `messages/whitespace-found.js`
    WhitespaceFound(Box<[u8]>),
    /// `messages/plugin-conflict.js`. Each entry is the plugin's file and the name of the element that has it.
    PluginConflict(Box<[u8]>, [(Box<[u8]>, Box<[u8]>); 2]),
    ExtendedConfigNotLoaded(LegacyFailure),
    /// With the importer.
    LegacyPluginNotLoaded(Box<[u8]>, Box<[u8]>, LegacyFailure),
    /// With the importer.
    ParserNotLoaded(Box<[u8]>, Box<[u8]>, LegacyFailure),
}

/// What `assertValidBaseConfig` rejects.
#[derive(Copy, Clone, Debug)]
pub enum InvalidBase {
    Null,
    NotAnObject,
    BasePath,
    Files,
    ItemOfFiles,
    ListInFiles,
    Ignores,
    ItemOfIgnores,
}

/// What's wrong with an entry of `rules` in a flat config.
#[derive(Clone, Debug)]
pub enum RuleProblem {
    Severity,
    Options(InvalidOptions),
    /// With what `structuredClone` throws.
    Uncloneable(Box<[u8]>),
    /// With the kind of value. See [`placeholder`](crate::linter::schema::placeholder).
    NotJson(Box<[u8]>),
    /// With the prefix of a plugin that has such a rule.
    NotInPlugin(Option<Box<[u8]>>),
    /// With [`replacement_of`](crate::linter::registry::replacement_of).
    Removed(&'static str),
    PluginNotConfigured(Box<[u8]>),
}

impl RuleProblem {
    fn message(&self, id: &[u8]) -> Vec<u8> {
        let (prefix, name) = parse_rule_id(id);
        let parts: &[&[u8]] = match self {
            RuleProblem::Severity => {
                &[b"Expected severity of \"off\", 0, \"warn\", 1, \"error\", or 2."]
            }
            RuleProblem::Options(why) => &[&why.message()],
            RuleProblem::Uncloneable(why) => &[why],
            RuleProblem::NotJson(kind) => &[
                b"Options for a rule that runs in JavaScript must be JSON, not ",
                kind,
                b".",
            ],
            RuleProblem::NotInPlugin(other) => &[
                b"Could not find \"",
                name,
                b"\" in plugin \"",
                prefix,
                b"\".",
                &other.as_deref().map_or_else(Vec::new, |other| {
                    [b" Did you mean \"", other, b"/", name, b"\"?"].concat()
                }),
            ],
            RuleProblem::Removed(by) => &[
                b"Rule \"",
                id,
                b"\" was removed and replaced by \"",
                &strings::replace_owned(by.as_bytes(), b", ", b","),
                b"\".",
            ],
            RuleProblem::PluginNotConfigured(plugin) => {
                &[b"Could not find plugin \"", plugin, b"\" in configuration."]
            }
        };
        parts.concat()
    }
}

impl ConfigError {
    /// The rule whose setting is invalid, if `--rule` or bunfig.toml can be where the setting is from.
    pub fn rule(&self) -> Option<&[u8]> {
        match self {
            ConfigError::Rule(id, _)
            | ConfigError::InvalidLegacySeverity(id, _)
            | ConfigError::InvalidLegacyOptions(id, _) => Some(id),
            ConfigError::InObject(_, why) => why.rule(),
            ConfigError::InElement(name, why) if name.starts_with(COMMAND_LINE) => why.rule(),
            _ => None,
        }
    }

    /// The text is ESLint's or oxlint's where they have one.
    #[optimize(size)]
    pub fn message(&self) -> Vec<u8> {
        use ConfigError::*;
        let mut text = Vec::new();
        let parts: &[&[u8]] = match self {
            InObject(Some(name), why) => &[b"Config \"", name, b"\": ", &why.message()],
            InObject(None, why) => &[b"Config (unnamed): ", &why.message()],
            InKey(key, why) => &[b"Key \"", key, b"\": ", &why.message()],
            InvalidBase(why, index) => &[
                why.message(),
                b" at user-defined index ",
                &index.to_string().into_bytes(),
                b".",
            ],
            FunctionPattern(index) => &[
                b"Functions are not supported, at user-defined index ",
                &index.to_string().into_bytes(),
                b".\nFlatCompat from @eslint/eslintrc creates one for each \"overrides\" and \"ignorePatterns\" entry.",
            ],
            UnexpectedKey(key) => &[b"Unexpected key \"", key, b"\" found."],
            NotAnObject => &[b"Expected an object."],
            NotAString => &[b"Property must be a string."],
            NotABoolean => &[b"Expected a boolean."],
            NotASeverity => &[b"Expected one of: \"error\", \"warn\", \"off\", 0, 1, or 2."],
            NotASeverityOrBoolean => {
                &[b"Expected one of: \"error\", \"warn\", \"off\", 0, 1, 2, or a boolean."]
            }
            EslintrcPlugins => &[
                b"This appears to be in eslintrc format (array of strings) rather than flat config format (object).",
            ],
            EslintrcKey => {
                &[b"This appears to be in eslintrc format rather than flat config format."]
            }
            Rule(id, why) => &[
                b"Key \"rules\": Key \"",
                id,
                match why {
                    RuleProblem::Options(_) => b"\":\n",
                    _ => b"\": ",
                },
                &why.message(id),
            ],
            BigIntInOptions => &[b"TypeError: Do not know how to serialize a BigInt"],
            LanguageOptions(why) => &[b"Key \"languageOptions\": ", &why.message()],
            UnsupportedLanguage(language, rules) => {
                for rule in rules {
                    text.extend_from_slice(&[b"\n\t- \"", &rule.to_vec()[..], b"\""].concat());
                }
                &[
                    b"Key \"rules\": The following rules do not support the language \"",
                    language,
                    b"\":",
                    &text,
                ]
            }
            ProcessorNotFound(id) => {
                let (plugin, name) = match strings::last_index_of_char(id, b'/') {
                    Some(at) => (&id[..at], &id[at + 1..]),
                    None => (&b""[..], &id[..]),
                };
                &[
                    b"Key \"processor\": Could not find \"",
                    name,
                    b"\" in plugin \"",
                    plugin,
                    b"\".",
                ]
            }
            ExtendsIsNotAnArray => &[b"The `extends` property must be an array."],
            PresetNotFound(name) => &[b"Plugin config \"", name, b"\" not found."],
            NonObjectConfig => &[b"Unexpected non-object config."],
            BasePathInExtends => &[b"'basePath' in `extends` is not allowed."],
            NestedExtends => &[b"Nested 'extends' is not allowed."],
            TooManyExtends => &[b"Too many levels of \"extends\"."],
            PluginRedefined(prefix) => {
                &[b"Key \"plugins\": Cannot redefine plugin \"", prefix, b"\"."]
            }
            PluginLoadedTwice(prefix) => &[
                b"The plugin \"",
                prefix,
                b"\" is loaded twice: here, and by plugins in bunfig.toml or --plugin",
            ],
            PluginNotLoaded(prefix, why) => {
                &[b"Failed to load the plugin \"", prefix, b"\": ", &why.message()]
            }

            Unparsable(why) => {
                let why = bstr::BStr::new(&why.message()).to_string();
                write_debug(&mut text, why.as_bytes());
                &[
                    b"Failed to parse config with error Error(",
                    &text,
                    b", line: 0, column: 0)",
                ]
            }
            // oxlint sorts them by text.
            InvalidOxlintOptions(all) => {
                let start: &[u8] = b"Invalid configuration for rule `";
                let mut refusals = Vec::with_capacity(all.len());
                for (plugin, name, why) in all {
                    let (name, why) = (&name[..], why.message());
                    refusals.push(match &plugin[..] {
                        b"eslint" => [start, name, b"`:\n  ", &why].concat(),
                        b"jsx-a11y" => [start, b"jsx_a11y/", name, b"`:\n  ", &why].concat(),
                        b"react-perf" => [start, b"react_perf/", name, b"`:\n  ", &why].concat(),
                        plugin => [start, plugin, b"/", name, b"`:\n  ", &why].concat(),
                    });
                }
                crate::utils::sort::sort(&mut refusals);
                refusals.dedup();
                &[&refusals.join(&b"\n\n"[..])]
            }
            RuleNotInPlugin(id) => {
                let (prefix, name) = parse_rule_id(id);
                &[b"Rule '", name, b"' not found in plugin '", prefix, b"'"]
            }
            JsRuleTakesNoOptions(id) => &[
                b"Failed to setup JS plugin options:\nError: Rule '",
                id,
                b"' does not accept options",
            ],
            InvalidJsOptions(id, options, why) => {
                write_json_indented(&mut text, options, 0);
                text.extend_from_slice(b"\nErrors:\n");
                text.extend_from_slice(strings::trim_js_whitespace_end(&why.message()));
                &[
                    b"Failed to setup JS plugin options:\nError: Options validation failed for rule '",
                    id,
                    b"':\nOptions:\n",
                    &text,
                ]
            }
            JsPluginNotLoaded(specifier, why) => {
                &[b"Failed to load JS plugin: ", specifier, b"\n  ", &why.message()]
            }
            ReservedPluginName(name) => &[
                b"Plugin name '",
                name,
                b"' is reserved, and cannot be used for JS plugins.\n\nThe '",
                name,
                b"' plugin is built in. To use an external '",
                name,
                b"' plugin instead, provide a custom alias:\n\n\"jsPlugins\": [{ \"name\": \"",
                name,
                b"-js\", \"specifier\": \"eslint-plugin-",
                name,
                b"\" }]\n\nThen reference rules using your alias:\n\n\"rules\": {\n  \"",
                name,
                b"-js/rule-name\": \"error\"\n}",
            ],
            NamedConfig(name) => &[
                b"Unsupported named config \"",
                name,
                b"\" in extends. Oxlint does not support ESLint shared configs. If this is a file path, add a file extension (e.g., \".json\").",
            ],
            ExtendedFileNotFound(name) => &[b"Failed to load config \"", name, b"\" to extend from."],
            // A loop, because a file that extends itself nests these as deeply as the stack allowed.
            InExtendedFile(..) => {
                let mut error = self;
                while let InExtendedFile(directory, name, why) = error {
                    let file: [&[u8]; 5] = [b"invalid config file ", directory, b"/", name, b": "];
                    text.extend_from_slice(&file.concat());
                    error = why;
                }
                &[&text, &error.message()]
            }
            InvalidCategory(name) => &[b"Key \"categories\": Key \"", name, b"\": Expected severity."],

            InElement(name, why) => &[name, b":\n\t", &why.message()],
            ReferencedFrom(from, why) => &[&why.message(), b"\nReferenced from: ", from],
            InvalidSchema(source, problems) => {
                for problem in problems {
                    text.extend_from_slice(&[b"\t- ", &problem.message()[..], b".\n"].concat());
                }
                &[b"ESLint configuration in ", source, b" is invalid:\n", &text]
            }
            InvalidLegacySeverity(id, passed) => {
                match passed {
                    Some(passed) => inspect(passed, 0, &mut text),
                    None => text.extend_from_slice(b"undefined"),
                }
                &[
                    b"Configuration for rule \"",
                    id,
                    b"\" is invalid:\n",
                    b"\tSeverity should be one of the following: 0 = off, 1 = warn, 2 = error (you passed '",
                    &text,
                    b"').\n",
                ]
            }
            InvalidLegacyOptions(id, why) => &[
                b"Configuration for rule \"",
                id,
                b"\" is invalid:\n",
                &why.message(),
            ],
            InvalidOverridePattern(pattern) => &[
                b"Invalid override pattern (expected relative path not containing '..'): ",
                pattern,
            ],
            UnknownEnvironment(id) => &[b"Environment key \"", id, b"\" is unknown\n"],
            InvalidGlobal { id, element, value } => {
                write_js_string(&mut text, value);
                &[
                    b"ESLint configuration of global '",
                    id,
                    b"' in ",
                    element,
                    b" is invalid:\n'",
                    &text,
                    b"' is not a valid configuration for a global (use 'readonly', 'writable', or 'off')",
                ]
            }
            UnknownProcessor { processor, element } => &[
                b"ESLint configuration of processor in '",
                element,
                b"' is invalid: '",
                processor,
                b"' was not found.",
            ],
            PluginNameIsNotAString(name) => &[
                b"The \"path\" argument must be of type string. Received ",
                &printed(name),
            ],
            PathInPlugins => &[b"Plugins array cannot includes file paths."],
            PathInExtends => &[b"'extends' cannot use a file path for plugins."],
            ConfigMissing(name, importer) => &[
                b"ESLint couldn't find the config \"",
                name,
                b"\" to extend from. Please check that the name of the config is correct.\n\nThe config \"",
                name,
                b"\" was referenced from the config file in \"",
                importer,
                b"\".",
            ],
            PluginInvalid(name, importer) => &[
                b"\"",
                name,
                b"\" is invalid syntax for a config specifier.\n\n* If your intention is to extend from a configuration exported from the plugin, add the configuration name after a slash: e.g. \"",
                name,
                b"/myConfig\".\n* If this is the name of a shareable config instead of a plugin, remove the \"plugin:\" prefix: i.e. \"",
                name.strip_prefix(b"plugin:").unwrap_or(name),
                b"\".\n\n\"",
                name,
                b"\" was referenced from the config file in \"",
                importer,
                b"\".",
            ],
            PluginMissing {
                request,
                from,
                importer,
            } => &[
                b"ESLint couldn't find the plugin \"",
                request,
                b"\".\n\n(The package \"",
                request,
                b"\" was not found when loaded as a Node module from the directory \"",
                from,
                b"\".)\n\nIt's likely that the plugin isn't installed correctly.\n\nThe plugin \"",
                request,
                b"\" was referenced from the config file in \"",
                importer,
                b"\".",
            ],
            WhitespaceFound(request) => &[
                b"ESLint couldn't find the plugin \"",
                request,
                b"\". because there is whitespace in the name. Please check your configuration and remove all whitespace from the plugin name.",
            ],
            PluginConflict(id, plugins) => {
                for (file, importer) in plugins {
                    let line: [&[u8]; 5] = [b"\n- ", file, b" (loaded in \"", importer, b"\")"];
                    text.extend_from_slice(&line.concat());
                }
                &[
                    b"ESLint couldn't determine the plugin \"",
                    id,
                    b"\" uniquely.\n",
                    &text,
                    b"\n\nPlease remove the \"plugins\" setting from either config or remove either plugin installation.",
                ]
            }
            ExtendedConfigNotLoaded(why) => &[&why.message()],
            LegacyPluginNotLoaded(name, importer, why) => &[
                b"Failed to load plugin '",
                name,
                b"' declared in '",
                importer,
                b"': ",
                &why.message(),
            ],
            ParserNotLoaded(name, importer, why) => &[
                b"Failed to load parser '",
                name,
                b"' declared in '",
                importer,
                b"': ",
                &why.message(),
            ],
        };
        parts.concat()
    }
}

impl InvalidBase {
    fn message(self) -> &'static [u8] {
        match self {
            InvalidBase::Null => b"Unexpected null config",
            InvalidBase::NotAnObject => b"Unexpected non-object config",
            InvalidBase::BasePath => b"Key \"basePath\": Expected value to be a string",
            InvalidBase::Files => b"Key \"files\": Expected value to be a non-empty array",
            InvalidBase::ItemOfFiles => b"Key \"files\": Items must be a string, a function, or an array of strings and functions",
            InvalidBase::ListInFiles => {
                b"Key \"files\": Expected array to only contain strings and functions"
            }
            InvalidBase::Ignores => b"Key \"ignores\": Expected value to be an array",
            InvalidBase::ItemOfIgnores => {
                b"Key \"ignores\": Expected array to only contain strings and functions"
            }
        }
    }
}
