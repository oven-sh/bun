//! Plugin metadata on this side, and a plugin's rules as a config sets them up.

use super::scopes::ConfiguredGlobals;
use crate::language::{Global, LanguageOptions, SourceType, Tool};
use crate::linter::globals::config_globals_in_order;
use crate::linter::{write_json, write_json_with};
use crate::options::Json;
use crate::rule::Kind;
use std::borrow::Cow;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, OnceLock};

/// ESLint's `meta.schema`.
#[derive(Clone, PartialEq, Debug)]
pub enum Schema {
    /// No schema: the rule takes no options.
    None,
    /// `false`: the options aren't validated.
    Any,
    /// An array with one schema per option, or one schema for the whole options array.
    Json(Json),
}

/// A plugin's rule.
#[derive(Debug)]
pub struct Rule {
    /// ESLint's `ruleId`: `<plugin>/<rule>`, or `<rule>` for a plugin without a name.
    pub id: Box<[u8]>,
    /// Unset until [`Host::describe`](super::Host::describe) if the config has no use for the rule and hasn't loaded it.
    pub(super) about: OnceLock<About>,
    /// Its plugin's index among the plugins.
    pub(super) plugin: u32,
    /// Its number among the rules of all plugins.
    pub(super) index: u32,
}

/// What a [`Rule`] says about itself.
#[derive(Debug)]
pub struct About {
    /// `meta.type`
    pub kind: Option<Kind>,
    /// `meta.fixable` is set.
    pub is_fixable: bool,
    /// `meta.hasSuggestions`
    pub has_suggestions: bool,
    pub schema: Schema,
    /// `meta.defaultOptions`
    pub default_options: Vec<Json>,
    /// `meta.deprecated`, if it's truthy in JavaScript, and `meta.replacedBy`.
    pub deprecated: Option<Box<(Json, Json)>>,
    /// No module exports the rule or its plugin, so a realm has to run the whole config file to get it.
    pub needs_config_file: bool,
    /// JSON: the module that exports the rule itself, if there is one. A realm loads that instead of the plugin.
    pub(super) location: Option<Box<[u8]>>,
}

/// A loaded plugin.
#[derive(Debug)]
pub struct Plugin {
    /// The prefix of its rules.
    pub name: Box<[u8]>,
    /// `{ module, export }`: the file it's in, with the path as Node.js writes it, and where it is in that file's
    /// exports. `None` for a plugin that was found in a config.
    pub location: Option<Json>,
    /// The file of the module it's found in, with the path as Node.js writes it, if there is one, including for a
    /// module a config has imported.
    pub module: Option<Box<[u8]>>,
    /// `meta.name@meta.version`, as ESLint prints a plugin.
    pub id: Option<Box<[u8]>>,
    /// It has none of a plugin's properties: no `meta`, no `rules`.
    pub has_no_plugin_properties: bool,
    /// Sorted by [`Rule::id`].
    pub rules: Vec<Arc<Rule>>,
}

impl Rule {
    pub fn about(&self) -> &About {
        static UNKNOWN: About = About {
            kind: None,
            is_fixable: false,
            has_suggestions: false,
            schema: Schema::Any,
            default_options: Vec::new(),
            deprecated: None,
            needs_config_file: false,
            location: None,
        };
        self.about.get().unwrap_or(&UNKNOWN)
    }

    /// JSON: the module that exports the rule itself, if there is one.
    pub(crate) fn location(&self) -> Option<&[u8]> {
        self.about().location.as_deref()
    }

    /// The file of that module, with the path as Node.js writes it.
    pub fn module(&self) -> Option<Vec<u8>> {
        let location = crate::json::parse(self.location()?)?;
        Some(location.get(b"module")?.as_str()?.to_vec())
    }
}

impl Plugin {
    /// The package that it says it is, or else the one that it was loaded from, if that's known.
    pub(crate) fn package(&self) -> Option<Cow<'_, [u8]>> {
        let module = || self.location.as_ref()?.get(b"module")?.as_str();
        match &self.id {
            Some(id) => {
                let version = bun_core::strings::last_index_of_char(id, b'@').filter(|at| *at > 0);
                Some(Cow::Borrowed(&id[..version.unwrap_or(id.len())]))
            }
            None => module().map(crate::paths::package_of),
        }
    }

    /// The rule that the plugin calls `name`.
    pub fn rule(&self, name: &[u8]) -> Option<&Arc<Rule>> {
        let skipped = self.name.len() + usize::from(!self.name.is_empty());
        let at = self
            .rules
            .binary_search_by(|it| it.id.get(skipped..).unwrap_or_default().cmp(name));
        Some(&self.rules[at.ok()?])
    }
}

static NEXT_ID: AtomicU32 = AtomicU32::new(0);

/// A rule and its options.
#[derive(Debug)]
pub struct Configured {
    pub rule: Arc<Rule>,
    pub(super) id: u32,
    /// `[rule, options, id, location, plugin]`
    pub(super) json: Box<[u8]>,
}

/// [`write_json`], except that it keeps the infinite numbers that default options can have, by writing a number too
/// large for a double.
fn write_option(out: &mut Vec<u8>, value: &Json) {
    write_json_with(out, value, |out, number| match number {
        f64::INFINITY => out.extend_from_slice(b"1e999"),
        f64::NEG_INFINITY => out.extend_from_slice(b"-1e999"),
        _ if number.is_nan() => out.extend_from_slice(b"{\"$number\":\"NaN\"}"),
        _ => write_json(out, &Json::Number(number)),
    });
}

impl Configured {
    /// `options` is ESLint's `context.options`, with the rule's default options merged in.
    pub fn new(rule: Arc<Rule>, options: &[Json]) -> Arc<Configured> {
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let mut json = format!("[{},[", rule.index).into_bytes();
        for (i, option) in options.iter().enumerate() {
            if i > 0 {
                json.push(b',');
            }
            write_option(&mut json, option);
        }
        json.extend_from_slice(b"],");
        write_json(&mut json, &Json::String(rule.id.to_vec()));
        json.push(b',');
        json.extend_from_slice(rule.location().unwrap_or(b"null"));
        json.extend_from_slice(format!(",{}]", rule.plugin).as_bytes());
        Arc::new(Configured {
            rule,
            id,
            json: json.into(),
        })
    }
}

/// The data a config gives rules besides their options: ESLint's `context.settings` and `context.languageOptions`.
#[derive(Debug)]
pub struct FileSettings {
    pub(super) id: u32,
    /// `{ settings, languageOptions, globals, freezes, isLegacy, parser }`
    pub(super) json: Box<[u8]>,
    /// ESLint's `configGlobals`, or what oxlint defines, in the key order of `globals` in `json`.
    pub(super) globals: ConfiguredGlobals,
    /// JSON: `[{ config, index }, ..]`, the config file objects that the settings were merged from. It's only set if
    /// the settings contain something JSON can't represent, like a function. A realm then takes them from those
    /// objects.
    pub(super) sources: Option<Box<[u8]>>,
}

impl FileSettings {
    pub fn need_config_file(&self) -> bool {
        self.sources.is_some()
    }
}

/// True if `json` contains a value from the config file that JSON can't represent.
pub(crate) fn has_non_json_value(json: &Json) -> bool {
    match json {
        Json::Array(items) => items.iter().any(has_non_json_value),
        Json::Object(entries) => {
            (entries.iter()).any(|it| it.0 == b"$unserializable" || has_non_json_value(&it.1))
        }
        Json::Number(it) => !it.is_finite(),
        _ => false,
    }
}

impl FileSettings {
    /// `sources` are the `$source`s of the `eslint.config.js` objects that `language` was merged from, in order.
    /// `parser` is the `$parser` of the object that `languageOptions.parser` came from.
    pub fn from_objects(
        language: &LanguageOptions,
        sources: &[&Json],
        parser: Option<&Json>,
    ) -> FileSettings {
        let sources = has_non_json_value(&language.settings).then(|| {
            let sources = sources.iter().map(|it| (*it).clone());
            let mut sources_json = Vec::new();
            write_json(&mut sources_json, &Json::Array(sources.collect()));
            sources_json.into()
        });
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let string = |text: &[u8]| Json::String(text.to_vec());
        let global = |(name, setting): &(Box<[u8]>, Global)| {
            let setting: &[u8] = match setting {
                Global::Readonly => b"readonly",
                Global::Writable => b"writable",
                Global::Off => b"off",
            };
            (name.to_vec(), string(setting))
        };
        // oxlint only adds the `globals` entries themselves there.
        let globals = match language.tool() {
            Tool::Oxlint => language.own_globals.iter().map(global).collect(),
            Tool::Eslint => language.globals_in_order().map(global).collect(),
        };
        let source_type: &[u8] = match language.source_type {
            SourceType::Module => b"module",
            SourceType::Script => b"script",
            SourceType::CommonJs => b"commonjs",
        };
        let mut language_options = vec![
            (
                b"ecmaVersion".to_vec(),
                Json::Number(f64::from(language.ecma_version)),
            ),
            (b"sourceType".to_vec(), string(source_type)),
            (b"globals".to_vec(), Json::Object(globals)),
            (
                b"parserOptions".to_vec(),
                match &language.parser_options {
                    Json::Null => Json::Object(Vec::new()),
                    options => options.clone(),
                },
            ),
        ];
        if language.is_oxlint() {
            let envs = language.envs.iter();
            let envs = envs.map(|it| (it.to_vec(), Json::Bool(true)));
            language_options.push((b"env".to_vec(), Json::Object(envs.collect())));
        }
        let language_options = Json::Object(language_options);
        let settings = match &*language.settings {
            Json::Null => Json::Object(Vec::new()),
            // Keys that begin with `$` are Bun's own.
            Json::Object(entries) => {
                let user_entries = entries.iter().filter(|it| !it.0.starts_with(b"$"));
                Json::Object(user_entries.cloned().collect())
            }
            settings => settings.clone(),
        };
        // ESLint's `configGlobals`.
        let setting_name = |setting: Global| -> &'static [u8] {
            match setting {
                Global::Readonly => b"readonly",
                Global::Writable => b"writable",
                Global::Off => b"off",
            }
        };
        let globals = match language.tool() {
            Tool::Oxlint => ConfiguredGlobals::new(language.oxlint_plugin_globals()),
            Tool::Eslint => {
                let globals = config_globals_in_order(language)
                    .into_iter()
                    .map(|(name, setting)| (name.into_owned().into(), setting));
                ConfiguredGlobals::new(globals.collect())
            }
        };
        let all_globals = globals
            .iter()
            .map(|(name, setting)| (name.to_vec(), string(setting_name(*setting))))
            .collect();
        let all = Json::Object(vec![
            (b"settings".to_vec(), settings),
            (b"languageOptions".to_vec(), language_options),
            (b"globals".to_vec(), Json::Object(all_globals)),
            (b"freezes".to_vec(), Json::Bool(language.is_oxlint())),
            (
                b"isLegacy".to_vec(),
                Json::Bool(language.eslint_8.is_some()),
            ),
            (b"parser".to_vec(), parser.cloned().unwrap_or(Json::Null)),
        ]);
        let mut json = Vec::new();
        write_json(&mut json, &all);
        FileSettings {
            id,
            json: json.into(),
            globals,
            sources,
        }
    }

    /// True if rules can't tell the two apart.
    pub(crate) fn has_same_data(&self, other: &FileSettings) -> bool {
        self.json == other.json && self.sources == other.sources
    }
}
