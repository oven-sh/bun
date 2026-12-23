//! Rule settings for projects with no ESLint or oxlint config ("native mode"). They come from `[lint]` in bunfig.toml
//! and from `--rule`. Every built-in rule is available under any of its names, and an unknown name is an error.
//! `react/*` is a wildcard that turns off every rule of a plugin. See [`expand_wildcards`].

use crate::bunfig::BunfigRule;
use crate::cli::{Options, Wildcard};
use crate::configs::{CATEGORIES, Flavor, Loader, is_category, plugin_longhand, severity_name};
use crate::{Linter, fs, paths};
use bun_core::strings;
use bun_lint::context::Severity;
use bun_lint::js_plugin::{Plugin as JsPlugin, PluginError};
use bun_lint::json::object;
use bun_lint::language::Tool;
use bun_lint::linter::{
    EntryPart, InvalidOptions, Missing, NamedPlugin, OptionMistake, Registry, RuleId, Step,
    mistake_in_options, oxlint_category, parse_rule_id, severity_of, write_json,
};
use bun_lint::options::Json;
use bun_lint::rule::{Frameworks, Meta, OptionsError, Plugin};
use std::sync::Arc;

/// An invalid rule setting, or a plugin that can't be used.
#[derive(Clone)]
pub(crate) enum Problem {
    /// A rule for JSON or Markdown. `--rules` lists it, but only an ESLint config can assign its language to files.
    RuleNeedsLanguage {
        id: Vec<u8>,
        language: &'static str,
    },
    MissingRule {
        id: Vec<u8>,
        why: Missing,
        name_source: NameSource,
    },
    /// `ids` are the rules that `name`, which has no prefix, can mean.
    AmbiguousRule {
        name: Vec<u8>,
        ids: Vec<Vec<u8>>,
    },
    UnknownPluginRule {
        id: Vec<u8>,
        plugin: Box<[u8]>,
        closest: Option<Box<[u8]>>,
    },
    UnknownPlugin {
        plugin: Vec<u8>,
        similar: Vec<u8>,
    },
    InvalidSeverity {
        id: Vec<u8>,
        value: Json,
    },
    InvalidOption(OptionMistake),
    PluginSchemaRejects {
        id: Vec<u8>,
        why: InvalidOptions,
    },
    RuleThrows {
        id: Vec<u8>,
        thrown: Arc<OptionsError>,
    },
    /// `file` is relative to the working directory.
    WildcardWithOtherConfig {
        id: Vec<u8>,
        flavor: Flavor,
        file: Option<Vec<u8>>,
    },
    PluginWithoutSpecifier,
    PluginNotLoaded {
        specifier: Vec<u8>,
        why: NotLoaded,
    },
    PluginNameIsBuiltIn {
        name: Vec<u8>,
        package: Vec<u8>,
        flavor: Flavor,
    },
    InvalidPluginName {
        name: Vec<u8>,
        specifier: Vec<u8>,
    },
    DuplicatePluginName {
        name: Vec<u8>,
        specifier: Vec<u8>,
    },
}

/// Why a plugin can't be loaded. `package` is the one that the specifier stands for.
#[derive(Clone)]
pub(crate) enum NotLoaded {
    NoEntryPoint { package: Vec<u8> },
    NoPrettierPlugin { package: Vec<u8> },
    NeitherInstalled { package: Vec<u8> },
    NotAPlugin { package: Vec<u8> },
    Host(PluginError),
}

impl Problem {
    /// The text printed after `error: `.
    pub(crate) fn message(&self) -> Vec<u8> {
        let parts: &[&[u8]] = match self {
            Problem::RuleNeedsLanguage { id, language } => &[
                b"\"",
                id,
                b"\" needs an ESLint config\n  Set language: \"",
                language.as_bytes(),
                b"\" for the files in an eslint.config.js",
            ],
            Problem::MissingRule {
                id,
                why,
                name_source,
            } => &[&missing_rule(id, why, *name_source)],
            Problem::AmbiguousRule { name, ids } => &[
                &ids.len().to_string().into_bytes(),
                b" rules are called \"",
                name,
                b"\"\n  Choose one: ",
                &ids.join(&b", "[..]),
            ],
            Problem::UnknownPluginRule {
                id,
                closest: Some(closest),
                ..
            } => &[
                b"Unknown rule \"",
                id,
                b"\"\n  Did you mean \"",
                closest,
                b"\"?",
            ],
            Problem::UnknownPluginRule { id, plugin, .. } => &[
                b"Unknown rule \"",
                id,
                b"\"\n  The plugin \"",
                plugin,
                b"\" has no rule by that name",
            ],
            Problem::UnknownPlugin { plugin, similar } => &[
                b"Unknown plugin \"",
                plugin,
                b"\"\n  Did you mean \"",
                similar,
                b"/*\"?",
            ],
            Problem::InvalidSeverity { id, value } => &[&invalid_severity(id, value)],
            Problem::InvalidOption(mistake) => &[&mistake.message()],
            Problem::PluginSchemaRejects { id, why } => &[
                b"Invalid options for ",
                id,
                b"\n",
                // ESLint indents with tabs.
                &strings::replace_owned(strings::trim(&why.message(), b"\n"), b"\t", b"  "),
            ],
            Problem::RuleThrows { id, thrown } => {
                &[b"Invalid options for ", id, b"\n  ", &thrown.message()]
            }
            Problem::WildcardWithOtherConfig { id, flavor, file } => &[
                b"\"",
                id,
                b"\" only works with Bun's own lint config\n  ",
                &Loader::describe(*flavor, file.as_deref()),
            ],
            Problem::PluginWithoutSpecifier => {
                &[b"A plugin needs a specifier\n  A path, or the name of a package"]
            }
            Problem::PluginNotLoaded { specifier, why } => &[
                b"Cannot load the plugin \"",
                specifier,
                b"\"\n  ",
                &why.message(specifier),
            ],
            Problem::PluginNameIsBuiltIn {
                name,
                package,
                flavor,
            } => &[
                b"The plugin \"",
                name,
                match flavor {
                    Flavor::BuiltIn => b"\" is built in\n  Its rules work without it, so remove it from plugins\n  To run the package as well, give it another name: { name = \"",
                    Flavor::Oxlint if Plugin::spelled(name).all(|it| it.has_no_rules()) => b"\" needs another name\n  oxlint keeps that one for its own rules, which bun lint doesn't have: { name = \"",
                    _ => b"\" needs another name\n  That one is a built-in plugin's: { name = \"",
                },
                name,
                b"-js\", specifier = \"",
                package,
                b"\" }",
            ],
            Problem::InvalidPluginName { name, specifier } => &[
                b"\"",
                name,
                b"\" can't be the name of a plugin\n  Give it another: { name = \"..\", specifier = \"",
                specifier,
                b"\" }",
            ],
            Problem::DuplicatePluginName { name, specifier } => &[
                b"Two plugins are called \"",
                name,
                b"\"\n  Give this one another name: { name = \"",
                name,
                b"-2\", specifier = \"",
                specifier,
                b"\" }",
            ],
        };
        parts.concat()
    }
}

impl NotLoaded {
    fn message(&self, specifier: &[u8]) -> Vec<u8> {
        let parts: &[&[u8]] = match self {
            NotLoaded::NoEntryPoint { package } => &[
                package,
                b" is installed, but its entry point cannot be found\n  Check \"main\" and \"exports\" in its package.json",
            ],
            NotLoaded::NoPrettierPlugin { package } => &[
                package,
                b" is not installed\n  Without Prettier, turn on bun/format instead of prettier/prettier",
            ],
            NotLoaded::NeitherInstalled { package } => {
                &[b"Neither ", package, b" nor ", specifier, b" is installed"]
            }
            NotLoaded::NotAPlugin { package } => &[
                package,
                b" is not installed, and the package ",
                specifier,
                b" is not an ESLint plugin",
            ],
            NotLoaded::Host(PluginError::Thrown(thrown) | PluginError::NotFound(thrown)) => {
                let thrown = thrown.strip_prefix(b"ResolveMessage: ").unwrap_or(thrown);
                &[thrown.strip_suffix(b" imported from .").unwrap_or(thrown)]
            }
            NotLoaded::Host(error) => &[&error.message()],
        };
        parts.concat()
    }
}

/// A [`Problem`], and where it is.
pub(crate) struct Mistake {
    pub(crate) problem: Problem,
    /// Byte offset in the bunfig. `None` if it came from the command line.
    at: Option<usize>,
}

impl Mistake {
    pub(crate) fn new(problem: Problem, at: Option<usize>) -> Mistake {
        Mistake { problem, at }
    }

    /// Formats the error like Bun's other errors, with a code frame from `bunfig` ([`Options::bunfig`]).
    pub(crate) fn print(&self, cwd: &[u8], bunfig: &[u8], colors: bool) -> Vec<u8> {
        let text = fs::read(&paths::resolve(cwd, bunfig)).unwrap_or_default();
        let text = strings::without_utf8_bom(&text);
        let location = self.at.and_then(|at| {
            let before = text.get(..at)?;
            let start = strings::last_index_of_char(before, b'\n').map_or(0, |it| it + 1);
            let line = text.get(start..)?;
            let end = strings::index_of_char_usize(line, b'\n').unwrap_or(line.len());
            Some(bun_ast::Location {
                file: bunfig.to_vec().into(),
                line: strings::count_char(before, b'\n') as i32 + 1,
                column: strings::utf8_decoded_len_utf16(before.get(start..)?) as i32 + 1,
                line_text: Some(line.get(..end)?.to_vec().into()),
                ..Default::default()
            })
        });
        let message = bun_ast::Msg {
            kind: bun_ast::Kind::Err,
            data: bun_ast::Data {
                text: self.problem.message().into(),
                location,
            },
            ..Default::default()
        };
        let mut printed = String::new();
        let _ = match colors {
            true => message.write_format::<true>(&mut printed),
            false => message.write_format::<false>(&mut printed),
        };
        printed.push('\n');
        printed.into_bytes()
    }
}

/// The error for `id`, which is `name` with `plugin`'s prefix, when the plugin has no such rule.
fn unknown_plugin_rule(plugin: &JsPlugin, id: &[u8], name: &[u8]) -> Problem {
    let skipped = plugin.name.len() + 1;
    let closest = (plugin.rules.iter())
        .map(|it| {
            (
                strings::edit_distance(
                    name.iter().copied(),
                    it.id.get(skipped..).unwrap_or_default(),
                ),
                &it.id,
            )
        })
        .min_by_key(|it| it.0)
        .filter(|it| it.0 <= name.len().max(3) / 3);
    Problem::UnknownPluginRule {
        id: id.to_vec(),
        plugin: plugin.name.clone(),
        closest: closest.map(|it| it.1.clone()),
    }
}

/// Where an unknown rule name came from.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum NameSource {
    Bunfig,
    Flag,
    Explain,
}

/// The error for `id`, which isn't the name of any rule.
pub(crate) fn unknown_rule(registry: &Registry, id: &[u8], name_source: NameSource) -> Problem {
    let id = id.to_vec();
    match registry.find(&id).and_then(|it| it.meta.languages.first()) {
        Some(language) => Problem::RuleNeedsLanguage { id, language },
        None => Problem::MissingRule {
            why: registry.why_missing(&id),
            id,
            name_source,
        },
    }
}

/// Error message for [`Problem::MissingRule`].
fn missing_rule(id: &[u8], why: &Missing, name_source: NameSource) -> Vec<u8> {
    let prefix = parse_rule_id(id).0;
    match why {
        Missing::Formatting => {
            [b"\"", id, b"\" is a formatting rule\n  bun fmt does that"].concat()
        }
        Missing::PluginHasNoRules(plugin) => [
            b"\"",
            id,
            b"\" is not supported\n  bun lint has no ",
            plugin.prefix().as_bytes(),
            b" rules. To run eslint-plugin-",
            plugin.prefix().as_bytes(),
            b", add it to plugins in [lint]",
        ]
        .concat(),
        Missing::Unknown(None) => {
            // `react` is also a name for the rules of react-hooks.
            let has_exact_prefix = |it: &Plugin| it.prefix().as_bytes() == prefix;
            let built_in = (Plugin::spelled(prefix).find(has_exact_prefix))
                .or_else(|| Plugin::spelled(prefix).next());
            let hint: Vec<u8> = match (built_in, name_source) {
                _ if prefix.is_empty() => Vec::new(),
                // These rules don't come from a package.
                (Some(Plugin::Eslint | Plugin::Oxc), _) => Vec::new(),
                (Some(plugin), _) if plugin.is_always_available() => Vec::new(),
                (Some(_), NameSource::Explain) => Vec::new(),
                (Some(plugin), _) => {
                    let package = plugin.prefix().as_bytes();
                    let package = plugin_longhand(package).unwrap_or_else(|| package.to_vec());
                    let parts: [&[u8]; 7] = [
                        b"\n  ",
                        prefix,
                        b" is built in and has no rule of that name\n  To run a rule of the package, load it under another name in [lint]: plugins = [{ name = \"",
                        prefix,
                        b"-js\", specifier = \"",
                        &package,
                        b"\" }]",
                    ];
                    parts.concat()
                }
                (None, NameSource::Bunfig) => {
                    b"\n  To use a rule from an ESLint plugin, add the plugin to plugins in [lint]".to_vec()
                }
                (None, NameSource::Flag) => {
                    b"\n  To use a rule from an ESLint plugin, load the plugin with --plugin".to_vec()
                }
                // Loaded or not, a plugin's rules are documented by the plugin itself.
                (None, NameSource::Explain) => {
                    b"\n  --explain has the built-in rules. For a rule from a plugin, see the plugin's docs".to_vec()
                }
            };
            [b"Unknown rule \"", id, b"\"", &hint[..]].concat()
        }
        Missing::Unknown(Some(close)) => [
            b"Unknown rule \"",
            id,
            b"\"\n  Did you mean \"",
            close,
            b"\"?",
        ]
        .concat(),
    }
}

/// Error message for `invalid_value`, which isn't a valid severity. `rule` is the rule or category it was set for.
pub(crate) fn invalid_severity(rule: &[u8], invalid_value: &Json) -> Vec<u8> {
    let mut message = Vec::new();
    write_json(&mut message, invalid_value);
    message.extend_from_slice(b" is not a valid severity for ");
    message.extend_from_slice(rule);
    message.extend_from_slice(b"\n  Expected \"off\", \"warn\", or \"error\"");
    message
}

/// Returns the first mistake in `[lint.rules]`, `--rule`, `-A` / `-W` / `-D` or the `rules` of `[[lint.overrides]]`: an
/// unknown rule, an invalid severity, or options the rule doesn't accept. Turning off a rule that Bun left out on
/// purpose is fine. `plugins` holds the loaded JavaScript plugins. `config_tool` is set if there's a config file. Only
/// the plugins' rules are checked then, because the tool has its own messages for the other rules.
pub(crate) fn check_rules(
    linter: &Linter,
    options: &Options,
    plugins: &[NamedPlugin],
    config_tool: Option<Tool>,
) -> Result<(), Mistake> {
    let check = |rules: &[(Vec<u8>, Json)], rule_locations: &[BunfigRule]| {
        check(linter, plugins, rules, rule_locations, config_tool)
    };
    let filters = options.filters.iter().filter(|it| !is_category(&it.1));
    let filters: Vec<(Vec<u8>, Json)> = filters
        .map(|(severity, rule)| (rule.clone(), severity_name(*severity)))
        .collect();
    check(&filters, &[])?;
    check(&options.rule, &options.bunfig_rules)?;
    for it in &options.overrides {
        check(&it.rules, &it.rule_locations)?;
    }
    if config_tool.is_some() {
        return Ok(());
    }
    let override_wildcards = options.overrides.iter().flat_map(|it| &it.wildcards);
    let mut wildcards = options.wildcards.iter().chain(override_wildcards);
    wildcards.try_for_each(|it| check_wildcard(linter.registry(), plugins, it))
}

/// Returns a mistake if `wildcard` names a plugin that doesn't exist. Turning off a plugin that Bun left out on purpose is
/// fine, like turning off one of its rules.
fn check_wildcard(
    registry: &Registry,
    js_plugins: &[NamedPlugin],
    wildcard: &Wildcard,
) -> Result<(), Mistake> {
    let (id, plugin) = (&wildcard.id[..], wildcard.plugin());
    let is_intentionally_missing = !matches!(registry.why_missing(id), Missing::Unknown(_));
    if is_intentionally_missing || !rules_of_plugin(registry, js_plugins, plugin).is_empty() {
        return Ok(());
    }
    let problem = match similar_plugin(registry, js_plugins, plugin) {
        Some(similar) => Problem::UnknownPlugin {
            plugin: plugin.to_vec(),
            similar: similar.to_vec(),
        },
        None => {
            let name_source = wildcard
                .key_at
                .map_or(NameSource::Flag, |_| NameSource::Bunfig);
            unknown_rule(registry, id, name_source)
        }
    };
    Err(Mistake::new(problem, wildcard.key_at))
}

/// `rule_locations` has the bunfig.toml locations of the first `rule_locations.len()` rules. The rest came from
/// `--rule`.
fn check(
    linter: &Linter,
    plugins: &[NamedPlugin],
    rules: &[(Vec<u8>, Json)],
    rule_locations: &[BunfigRule],
    config_tool: Option<Tool>,
) -> Result<(), Mistake> {
    let registry = linter.registry();
    for (at, (id, setting)) in rules.iter().enumerate() {
        // `--rule` may have replaced this entry, so its bunfig.toml location no longer applies.
        let rule_location = rule_locations.get(at);
        let rule_location = rule_location.filter(|it| it.setting.as_ref() == Some(setting));
        let parts: &[Json] = match setting {
            Json::Array(items) => items,
            setting => std::slice::from_ref(setting),
        };
        let severity = parts.first().and_then(severity_of);
        let invalid_severity = || {
            let severity_location =
                rule_location.map(|it| it.offsets.items.first().unwrap_or(&it.offsets));
            Mistake {
                problem: Problem::InvalidSeverity {
                    id: id.clone(),
                    value: parts.first().cloned().unwrap_or(Json::Null),
                },
                at: severity_location.map(|it| it.at),
            }
        };
        let (prefix, name) = parse_rule_id(id);
        if let Some((plugin, _)) = plugins.iter().find(|it| *it.0.name == *prefix) {
            let Some(rule) = plugin.rule(name) else {
                // ESLint doesn't validate a rule that's off.
                if config_tool == Some(Tool::Eslint) && severity == Some(Severity::Off) {
                    continue;
                }
                return Err(Mistake {
                    problem: unknown_plugin_rule(plugin, id, name),
                    at: rule_location.map(|it| it.key_at),
                });
            };
            let given = parts.get(1..).unwrap_or_default();
            match severity {
                None => return Err(invalid_severity()),
                Some(Severity::Off) => continue,
                Some(_) => match rule.validate(given) {
                    Ok(()) => continue,
                    Err(why) => {
                        let id = id.clone();
                        return Err(Mistake {
                            problem: Problem::PluginSchemaRejects { id, why },
                            at: rule_location
                                .map(|it| it.offsets.find(&[Step::Index(1)], EntryPart::Value)),
                        });
                    }
                },
            }
        }
        if config_tool.is_some() {
            continue;
        }
        let found = registry.find_by_any_name(id);
        if found.or_else(|| registry.base_of(id)).is_none() {
            let is_intentionally_missing = !matches!(registry.why_missing(id), Missing::Unknown(_));
            if is_intentionally_missing && severity == Some(Severity::Off) {
                continue;
            }
            return Err(Mistake {
                problem: unknown_rule(
                    registry,
                    id,
                    rule_location.map_or(NameSource::Flag, |_| NameSource::Bunfig),
                ),
                at: rule_location.map(|it| it.key_at),
            });
        }
        let Some(severity) = severity else {
            return Err(invalid_severity());
        };
        let given = parts.get(1..).unwrap_or_default();
        let entry = found.filter(|_| severity != Severity::Off);
        // Options are valid for a pair if either rule accepts them.
        let mistake = entry.and_then(|it| match registry.pair_of(it.meta) {
            Some((base, extension)) => mistake_in_options(base.meta, id, given)
                .and_then(|_| mistake_in_options(extension.meta, id, given)),
            None => mistake_in_options(it.meta, id, given),
        });
        if let Some(mistake) = mistake {
            let after_severity = mistake
                .path
                .iter()
                .enumerate()
                .map(|(depth, step)| match step {
                    Step::Index(index) if depth == 0 => Step::Index(index + 1),
                    step => step.clone(),
                });
            let path: Vec<Step> = after_severity.collect();
            return Err(Mistake {
                at: rule_location.map(|it| it.offsets.find(&path, mistake.part)),
                problem: Problem::InvalidOption(mistake),
            });
        }
        // Some errors get past the schema, like an invalid selector or regular expression.
        if let Some(Err(thrown)) = entry.map(|it| linter.validate(it, given)) {
            let (id, thrown) = (id.clone(), Arc::new(thrown));
            return Err(Mistake {
                problem: Problem::RuleThrows { id, thrown },
                at: rule_location.map(|it| it.offsets.find(&[Step::Index(1)], EntryPart::Value)),
            });
        }
    }
    Ok(())
}

/// Returns the severity that `[lint.categories]` sets for rules in oxlint's `category`.
fn severity_in(options: &Options, category: &[u8]) -> Option<Severity> {
    let is_about =
        |name: &[u8]| name == category || name == b"all" && CATEGORIES.contains(&category);
    let mut latest_first = options.filters.iter().rev();
    latest_first.find(|it| is_about(&it.1)).map(|it| it.0)
}

const TYPESCRIPT: &[u8] = b"**/*.{ts,mts,cts,tsx}";

/// Controls whether TypeScript files get type information in this run.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum Types {
    /// `--type-aware`, `typeAware = true` or `--type-check`.
    On,
    /// `--no-type-aware` or `typeAware = false`.
    Off,
    /// Neither flag was given, so files are type checked only if a rule that needs types is on. Naming the core rule of a
    /// pair doesn't count. It isn't worth a type check on its own.
    WhenNeeded,
}

/// Returns true if `object` turns on a rule that needs types, under that rule's own name.
fn turns_on_typed_rule(registry: &Registry, object: &Json) -> bool {
    let rules = object.get(b"rules").and_then(Json::as_object);
    rules.unwrap_or_default().iter().any(|(name, setting)| {
        let severity = match setting {
            Json::Array(items) => items.first().and_then(severity_of),
            setting => severity_of(setting),
        };
        let needs_types = registry
            .find_by_any_name(name)
            .is_some_and(|it| it.meta.needs_types());
        needs_types && severity.is_some_and(|it| it != Severity::Off)
    })
}

/// Makes a core rule and its typescript-eslint version ([`Registry::pair_of`]) behave as one rule, so a problem is never
/// reported twice. Setting either name sets both. The core rule runs on JavaScript and the typescript-eslint version on
/// TypeScript. If a config object sets both names, each one applies to its own language.
///
/// The core rule also runs on TypeScript if only it accepts the options, or if the typescript-eslint version needs type
/// information and won't get it. See [`Types`].
pub(crate) fn split_pairs(registry: &Registry, objects: Vec<Json>, types: Types) -> Vec<Json> {
    let id = |meta: &'static Meta| RuleId::Known(meta).to_vec();
    let off = || severity_name(Severity::Off);
    let has_types = match types {
        Types::On => true,
        Types::Off => false,
        Types::WhenNeeded => objects.iter().any(|it| turns_on_typed_rule(registry, it)),
    };
    let mut split = Vec::with_capacity(objects.len());
    for object in objects {
        let rules = object.get(b"rules").and_then(Json::as_object);
        // The two rules of each pair, and the setting found under each name.
        let mut pairs: Vec<([&'static Meta; 2], [Option<&Json>; 2])> = Vec::new();
        let mut everywhere = Vec::new();
        for (name, setting) in rules.unwrap_or_default() {
            let found = registry.find_by_any_name(name);
            let Some((base, extension)) = found.and_then(|it| registry.pair_of(it.meta)) else {
                everywhere.push((name.clone(), setting.clone()));
                continue;
            };
            let is_extension = found.is_some_and(|it| it.meta.plugin == Plugin::TypeScript);
            let pair_settings = match is_extension {
                true => [None, Some(setting)],
                false => [Some(setting), None],
            };
            match pairs.iter_mut().find(|it| it.0[0].name == base.meta.name) {
                Some(pair) => {
                    pair.1 = [
                        pair_settings[0].or(pair.1[0]),
                        pair_settings[1].or(pair.1[1]),
                    ]
                }
                None => pairs.push(([base.meta, extension.meta], pair_settings)),
            }
        }
        if pairs.is_empty() {
            split.push(object);
            continue;
        }
        let mut in_typescript = Vec::new();
        for ([base, extension], [base_setting, extension_setting]) in pairs {
            let (Some(for_javascript), Some(for_typescript)) = (
                base_setting.or(extension_setting),
                extension_setting.or(base_setting),
            ) else {
                continue;
            };
            everywhere.push((id(base), for_javascript.clone()));
            everywhere.push((id(extension), off()));
            let given = for_typescript.as_array().and_then(|it| it.get(1..));
            let accepts_options =
                |it| mistake_in_options(it, b"", given.unwrap_or_default()).is_none();
            let can_run = has_types || !extension.needs_types();
            let (runs, rests) =
                match can_run && (accepts_options(extension) || !accepts_options(base)) {
                    true => (extension, base),
                    false => (base, extension),
                };
            // Leave a typed rule on if the user asked for it by name. It can't run, but the "Skipped" warning counts it.
            let is_skipped = !can_run && extension_setting.is_some();
            in_typescript.push((
                id(rests),
                if is_skipped {
                    for_typescript.clone()
                } else {
                    off()
                },
            ));
            in_typescript.push((id(runs), for_typescript.clone()));
        }
        let typescript = || Json::String(TYPESCRIPT.to_vec());
        let files = match object.get(b"files").and_then(Json::as_array) {
            Some(files) => (files.iter())
                .map(|it| match it {
                    Json::Array(all) => all.iter().cloned().chain([typescript()]).collect(),
                    one => vec![one.clone(), typescript()],
                })
                .map(Json::Array)
                .collect(),
            None => vec![typescript()],
        };
        let mut second = vec![(&b"files"[..], Json::Array(files))];
        for key in [&b"ignores"[..], b"basePath", b"$globsOfBun", b"$framework"] {
            second.extend(object.get(key).map(|it| (key, it.clone())));
        }
        second.push((b"rules", Json::Object(in_typescript)));
        let Some(mut first) = object.into_object() else {
            continue;
        };
        first.retain(|it| it.0 != b"rules");
        first.push((b"rules".to_vec(), Json::Object(everywhere)));
        split.push(Json::Object(first));
        split.push(bun_lint::json::object(second));
    }
    split
}

/// Returns every built-in rule available in native mode, with the ID it's reported under.
fn native_rules(registry: &Registry) -> impl Iterator<Item = (&'static Meta, Vec<u8>)> {
    let all = registry.all().iter().map(|it| it.meta);
    let with_id = all.map(|meta| (meta, RuleId::Known(meta).to_vec()));
    // Some rules exist twice. Native mode uses the ESLint plugin's version and hides the other one.
    with_id.filter(|(meta, id)| registry.names_of(meta).id == *id)
}

/// Converts `[lint.categories]` to config objects. They go after the defaults and before `[lint.rules]`.
/// typescript-eslint rules only apply to TypeScript files. Rules of a framework plugin ([`Plugin::framework`]) only apply in
/// projects that use the framework. Pass the result through [`split_pairs`].
pub(crate) fn categories(registry: &Registry, options: &Options) -> Vec<Json> {
    if !options.filters.iter().any(|it| is_category(&it.1)) {
        return Vec::new();
    }
    let (mut everywhere, mut in_typescript) = (Vec::new(), Vec::new());
    let mut by_framework = Frameworks::PACKAGES.map(|(package, flag)| (package, flag, Vec::new()));
    for (meta, id) in native_rules(registry) {
        let category = oxlint_category(meta.plugin, meta.name);
        let Some(severity) = category.and_then(|it| severity_in(options, it.as_bytes())) else {
            continue;
        };
        let framework = meta.plugin.framework();
        let rules = match by_framework.iter_mut().find(|it| it.1 == framework) {
            Some((_, _, rules)) => rules,
            None if meta.plugin == Plugin::TypeScript => &mut in_typescript,
            None => &mut everywhere,
        };
        rules.push((id, severity_name(severity)));
    }
    let typescript = Json::Array(vec![Json::String(TYPESCRIPT.to_vec())]);
    let mut objects = vec![
        object(vec![(b"rules", Json::Object(everywhere))]),
        object(vec![
            (b"files", typescript),
            (b"rules", Json::Object(in_typescript)),
        ]),
    ];
    for (package, _, rules) in by_framework {
        objects.push(object(vec![
            (b"$framework", Json::String(package.into())),
            (b"rules", Json::Object(rules)),
        ]));
    }
    objects
}

/// Returns the IDs of all rules in the plugin named `prefix`: a loaded JavaScript plugin, or a built-in one under any
/// of its spellings. Empty if there's no such plugin.
fn rules_of_plugin(registry: &Registry, js_plugins: &[NamedPlugin], prefix: &[u8]) -> Vec<Vec<u8>> {
    if let Some((plugin, _)) = js_plugins.iter().find(|it| *it.0.name == *prefix) {
        return plugin.rules.iter().map(|it| it.id.to_vec()).collect();
    }
    // `react/rules-of-hooks` is accepted as a name for the react-hooks rule, but `react/*` covers only
    // eslint-plugin-react.
    let own = Plugin::spelled(prefix).find(|it| it.prefix().as_bytes() == prefix);
    let is_in_plugin = |meta: &Meta| match own {
        Some(own) => meta.plugin == own,
        None => Plugin::spelled(prefix).any(|it| it == meta.plugin),
    };
    // `react/jsx-uses-react` reports nothing. It keeps `no-unused-vars` quiet about `React`, so turning it off adds reports.
    let rules = native_rules(registry).filter(|it| it.1 != b"react/jsx-uses-react");
    rules
        .filter(|it| is_in_plugin(it.0))
        .map(|it| it.1)
        .collect()
}

/// Returns the plugin name closest to `prefix`, for a "Did you mean" hint. `None` if nothing is close.
fn similar_plugin<'a>(
    registry: &Registry,
    js_plugins: &'a [NamedPlugin],
    prefix: &[u8],
) -> Option<&'a [u8]> {
    let built_in = native_rules(registry).flat_map(|(meta, _)| meta.plugin.spellings());
    let names = (built_in.map(|it| it.as_bytes())).chain(js_plugins.iter().map(|it| &*it.0.name));
    // ESLint's own rules have no prefix.
    let names = names.filter(|it| !it.is_empty());
    let distance = |name: &[u8]| strings::edit_distance(prefix.iter().copied(), name);
    let closest = names.map(|it| (distance(it), it)).min_by_key(|it| it.0);
    (closest.filter(|it| it.0 <= prefix.len().max(3) / 3)).map(|it| it.1)
}

/// Returns the first wildcard in `[lint.rules]`, `[[lint.overrides]]`, `--rule` or `-A`.
pub(crate) fn first_wildcard(options: &Options) -> Option<&Wildcard> {
    let override_wildcards = options.overrides.iter().flat_map(|it| &it.wildcards);
    options.wildcards.iter().chain(override_wildcards).next()
}

/// Config object key for the IDs of its [`Wildcard`]s. [`expand_wildcards`] replaces it.
pub(crate) const WILDCARDS: &[u8] = b"$wildcards";

/// Moves the [`WILDCARDS`] of each config object into a new object that turns off every rule of those plugins. The new
/// object matches the same files and goes first, so the single rules of the original object override it.
///
/// Call after [`split_pairs`]. A wildcard covers one plugin, so `"@typescript-eslint/*"` must not turn `no-unused-vars`
/// off in JavaScript files, which naming `@typescript-eslint/no-unused-vars` does.
pub(crate) fn expand_wildcards(
    registry: &Registry,
    js_plugins: &[NamedPlugin],
    objects: Vec<Json>,
) -> Vec<Json> {
    let selects_files = |key: &[u8]| {
        let keys: [&[u8]; 5] = [
            b"files",
            b"ignores",
            b"basePath",
            b"$globsOfBun",
            b"$framework",
        ];
        keys.contains(&key)
    };
    let mut expanded = Vec::with_capacity(objects.len());
    for mut object in objects {
        let entries = match &mut object {
            Json::Object(entries) => entries,
            _ => &mut Vec::new(),
        };
        let Some(at) = entries.iter().position(|it| it.0 == WILDCARDS) else {
            expanded.push(object);
            continue;
        };
        let wildcards = entries.remove(at).1;
        let ids = wildcards.as_array().unwrap_or_default().iter();
        let plugins = ids.filter_map(|it| Wildcard::plugin_of(it.as_str()?));
        let rules = plugins.flat_map(|it| rules_of_plugin(registry, js_plugins, it));
        let rules = rules.map(|id| (id, severity_name(Severity::Off)));
        let mut turned_off: Vec<_> =
            (entries.iter().filter(|it| selects_files(&it.0)).cloned()).collect();
        turned_off.push((b"rules".to_vec(), Json::Object(rules.collect())));
        expanded.push(Json::Object(turned_off));
        expanded.push(object);
    }
    expanded
}
