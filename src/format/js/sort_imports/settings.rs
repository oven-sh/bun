//! The options as they appear in a configuration file.

use super::generator::AttributesKeyword;
use super::ianvs::{self, Matcher};
use super::organize::{self, TypeOrder};
use super::trivago::{self, ByLength, Exclude, Group};
use super::{How, SortImports};
use bun_core::strings;
use bun_lint::glob::{Minimatch, MinimatchOptions};
use bun_lint::options::Json;
use bun_lint::regex::{Regex, SyntaxError};
use std::sync::Arc;

/// The import-related options, by name. Values are raw JSON, except that a string has no quotes.
///
/// | owner | options |
/// | --- | --- |
/// | both plugins | `plugins`, `importOrder`, `importOrderParserPlugins` |
/// | `@trivago/prettier-plugin-sort-imports` | `importOrderSeparation`, `importOrderSortSpecifiers`, `importOrderGroupNamespaceSpecifiers`, `importOrderCaseInsensitive`, `importOrderSideEffects`, `importOrderSortByLength`, `importOrderImportAttributesKeyword`, `importOrderExclude` |
/// | `@ianvs/prettier-plugin-sort-imports` | `importOrderTypeScriptVersion`, `importOrderCaseSensitive`, `importOrderSafeSideEffects` |
/// | `prettier-plugin-organize-imports` | `organizeImportsSkipDestructiveCodeActions`, `organizeImportsTypeOrder` |
/// | the `compilerOptions` in the file's `tsconfig.json`, which that plugin reads | `tsconfig.jsx`, `tsconfig.jsxFactory`, `tsconfig.jsxFragmentFactory`, `tsconfig.reactNamespace` |
/// | oxfmt | `sortImports`, which used to be `experimentalSortImports` |
/// | Bun | `bun.sortImports`, set by `sortImports` under `[fmt]` in bunfig.toml or by `--sort-imports` |
#[derive(Debug, Default, Clone, PartialEq, Eq, Hash)]
pub struct Settings {
    entries: Vec<(Box<[u8]>, Box<[u8]>)>,
}

const TRIVAGO_OPTIONS: [&[u8]; 8] = [
    b"importOrderSeparation",
    b"importOrderSortSpecifiers",
    b"importOrderGroupNamespaceSpecifiers",
    b"importOrderCaseInsensitive",
    b"importOrderSideEffects",
    b"importOrderSortByLength",
    b"importOrderImportAttributesKeyword",
    b"importOrderExclude",
];

const IANVS_OPTIONS: [&[u8]; 3] = [
    b"importOrderTypeScriptVersion",
    b"importOrderCaseSensitive",
    b"importOrderSafeSideEffects",
];

/// The suffix shared by the names of `@trivago/prettier-plugin-sort-imports`, `@ianvs/prettier-plugin-sort-imports` and
/// their forks.
const SORT_IMPORTS: &[u8] = b"/prettier-plugin-sort-imports";
const ORGANIZE_IMPORTS: &[u8] = b"prettier-plugin-organize-imports";
const BUN_OPTION: &[u8] = b"bun.sortImports";

/// Why [`Settings::compile`] failed.
#[derive(Debug, Clone)]
pub enum InvalidSettings {
    Value {
        name: &'static [u8],
        value: Box<[u8]>,
    },
    Regex(Box<SyntaxError>),
    SortImports(super::oxfmt::Invalid),
}

impl InvalidSettings {
    pub fn message(&self) -> Vec<u8> {
        match self {
            Self::Value { name, value } => [b"Invalid ", *name, b" value: ", value, b"."].concat(),
            Self::Regex(error) => {
                format!("Invalid regular expression in importOrder: {error}").into_bytes()
            }
            Self::SortImports(what) => {
                format!("Invalid `sortImports` configuration: {what}").into_bytes()
            }
        }
    }
}

fn invalid(name: &'static [u8], value: &[u8]) -> InvalidSettings {
    let value = value.into();
    InvalidSettings::Value { name, value }
}

impl Settings {
    /// Stores the option `name` if it's import-related. A later value replaces an earlier one.
    pub fn set(&mut self, name: &[u8], value: &[u8]) -> bool {
        let is_known = matches!(
            name,
            b"plugins"
                | b"importOrder"
                | b"importOrderParserPlugins"
                | b"sortImports"
                | b"experimentalSortImports"
                | BUN_OPTION
        ) || name.starts_with(b"organizeImports")
            || matches!(
                name,
                b"tsconfig.jsx"
                    | b"tsconfig.jsxFactory"
                    | b"tsconfig.jsxFragmentFactory"
                    | b"tsconfig.reactNamespace"
            )
            || TRIVAGO_OPTIONS.contains(&name)
            || IANVS_OPTIONS.contains(&name);
        if is_known {
            self.entries.retain(|entry| &*entry.0 != name);
            self.entries.push((name.into(), value.into()));
        }
        is_known
    }

    /// Also counts `name` as one of the `plugins`, for `--plugin`.
    pub fn add_plugin(&mut self, name: &[u8]) {
        let named = [self.get(b"plugins").unwrap_or_default(), b" ", name].concat();
        self.set(b"plugins", &named);
    }

    /// True if one of the `plugins` is `name`, or ends with it.
    fn lists_plugin(&self, name: &[u8]) -> bool {
        strings::contains(self.get(b"plugins").unwrap_or_default(), name)
    }

    /// True if `prettier-plugin-organize-imports` is listed. It reads the `tsconfig.json`.
    pub fn organizes_imports(&self) -> bool {
        self.lists_plugin(ORGANIZE_IMPORTS)
    }

    /// The options, with their values, of plugins that aren't listed. Prettier doesn't know them.
    pub fn options_of_unlisted_plugins(&self) -> impl Iterator<Item = (&[u8], &[u8])> {
        let is_known = |name: &[u8]| match name {
            name if name.starts_with(b"importOrder") => self.lists_plugin(SORT_IMPORTS),
            name if name.starts_with(b"organizeImports") => self.lists_plugin(ORGANIZE_IMPORTS),
            _ => true,
        };
        (self.entries.iter())
            .filter(move |entry| !is_known(&entry.0))
            .map(|entry| (&*entry.0, &*entry.1))
    }

    fn get(&self, name: &[u8]) -> Option<&[u8]> {
        self.entries
            .iter()
            .find(|entry| &*entry.0 == name)
            .map(|entry| &*entry.1)
    }

    fn boolean(&self, name: &'static [u8], default: bool) -> Result<bool, InvalidSettings> {
        match self.get(name) {
            None => Ok(default),
            Some(b"true") => Ok(true),
            Some(b"false") => Ok(false),
            Some(value) => Err(invalid(name, value)),
        }
    }

    /// An array of strings. A single string counts as an array of one.
    fn strings(&self, name: &'static [u8]) -> Result<Option<Vec<Vec<u8>>>, InvalidSettings> {
        let Some(value) = self.get(name) else {
            return Ok(None);
        };
        if !value.trim_ascii_start().starts_with(b"[") {
            return Ok(Some(vec![value.to_vec()]));
        }
        let Some(items) = bun_lint::json::parse(value).and_then(Json::into_array) else {
            return Err(invalid(name, value));
        };
        let strings: Option<Vec<Vec<u8>>> = items
            .iter()
            .map(|item| item.as_str().map(<[u8]>::to_vec))
            .collect();
        strings.map(Some).ok_or_else(|| invalid(name, value))
    }

    /// True to behave like `@ianvs/prettier-plugin-sort-imports` where it differs from
    /// `@trivago/prettier-plugin-sort-imports`, which it's a fork of. Decided by, in this order: the plugin that's
    /// listed, then an option or a special word that only one of them has. Otherwise it falls back to trivago's, the
    /// more popular one.
    fn is_ianvs(&self, order: Option<&[Vec<u8>]>) -> bool {
        let plugins = self.get(b"plugins").unwrap_or_default();
        let names = |name: &[u8]| strings::contains(plugins, name);
        if names(b"@ianvs/prettier-plugin-sort-imports")
            || names(b"@trivago/prettier-plugin-sort-imports")
        {
            return names(b"@ianvs/prettier-plugin-sort-imports");
        }
        let has_any = |names: &[&[u8]]| self.entries.iter().any(|entry| names.contains(&&*entry.0));
        if has_any(&IANVS_OPTIONS) || has_any(&TRIVAGO_OPTIONS) {
            return has_any(&IANVS_OPTIONS);
        }
        order
            .unwrap_or_default()
            .iter()
            .any(|group| group.trim_ascii().is_empty() || strings::contains(group, b"<TYPES>"))
    }

    fn trivago(&self, order: Option<Vec<Vec<u8>>>) -> Result<trivago::Options, InvalidSettings> {
        let mut order = order.unwrap_or_default();
        if !order
            .iter()
            .any(|group| group == trivago::THIRD_PARTY_MODULES)
        {
            order.insert(0, trivago::THIRD_PARTY_MODULES.to_vec());
        }
        let groups: Result<Vec<Group>, InvalidSettings> = (order.iter().enumerate())
            .map(|(index, text)| {
                Ok(Group {
                    regex: regex(text.strip_prefix(trivago::TYPES).unwrap_or(text))?,
                    same_as: order
                        .iter()
                        .position(|other| other == text)
                        .unwrap_or(index),
                    text: text.clone().into_boxed_slice(),
                })
            })
            .collect();
        Ok(trivago::Options {
            order: groups?,
            is_case_insensitive: self.boolean(b"importOrderCaseInsensitive", false)?,
            separation: self.boolean(b"importOrderSeparation", false)?,
            group_namespace_specifiers: self
                .boolean(b"importOrderGroupNamespaceSpecifiers", false)?,
            sort_specifiers: self.boolean(b"importOrderSortSpecifiers", false)?,
            sort_by_length: match self.get(b"importOrderSortByLength") {
                None | Some(b"null") => None,
                Some(b"asc") => Some(ByLength::Ascending),
                Some(b"desc") => Some(ByLength::Descending),
                Some(value) => return Err(invalid(b"importOrderSortByLength", value)),
            },
            side_effects: self.boolean(b"importOrderSideEffects", true)?,
            attributes_keyword: match self.get(b"importOrderImportAttributesKeyword") {
                None | Some(b"with") => AttributesKeyword::With,
                Some(b"assert") => AttributesKeyword::Assert,
                Some(b"with-legacy") => AttributesKeyword::WithLegacy,
                Some(value) => return Err(invalid(b"importOrderImportAttributesKeyword", value)),
            },
            exclude: (self
                .strings(b"importOrderExclude")?
                .unwrap_or_default()
                .iter())
            .map(|pattern| Exclude {
                glob: Minimatch::with(pattern, MinimatchOptions::default()),
                has_slash: strings::contains_char(pattern, b'/'),
            })
            .collect(),
        })
    }

    /// `examineAndNormalizePluginOptions`. Returns `None` if `importOrder` is empty, which turns the plugin off.
    fn ianvs(
        &self,
        order: Option<Vec<Vec<u8>>>,
    ) -> Result<Option<ianvs::Options>, InvalidSettings> {
        let is_separator = |group: &[u8]| group.trim_ascii().is_empty();
        let mut order = order.unwrap_or_else(|| {
            vec![
                ianvs::BUILTIN_MODULES.to_vec(),
                ianvs::THIRD_PARTY_MODULES.to_vec(),
                b"^[.]".to_vec(),
            ]
        });
        let Some(first) = order.first() else {
            return Ok(None);
        };
        let at = usize::from(is_separator(first));
        for word in [ianvs::THIRD_PARTY_MODULES, ianvs::BUILTIN_MODULES] {
            if !order.iter().any(|group| group == word) {
                order.insert(at, word.to_vec());
            }
        }
        let groups: Result<Vec<ianvs::Group>, InvalidSettings> = (order.iter().enumerate())
            .map(|(index, text)| {
                Ok(ianvs::Group {
                    matcher: match &text[..] {
                        text if is_separator(text) => Matcher::Separator,
                        ianvs::THIRD_PARTY_MODULES => Matcher::ThirdParty,
                        ianvs::BUILTIN_MODULES => Matcher::Builtin,
                        ianvs::TYPES => Matcher::Types,
                        text => match strings::index_of(text, ianvs::TYPES) {
                            Some(at) => Matcher::TypesRegex(Box::new(regex(
                                &[&text[..at], &text[at + ianvs::TYPES.len()..]].concat(),
                            )?)),
                            None => Matcher::Regex(Box::new(regex(text)?)),
                        },
                    },
                    same_as: order
                        .iter()
                        .position(|other| other == text)
                        .unwrap_or(index),
                })
            })
            .collect();
        let has_types = order
            .iter()
            .any(|group| strings::contains(group, ianvs::TYPES));
        let has_typescript = self
            .strings(b"importOrderParserPlugins")?
            .is_none_or(|plugins| plugins.iter().any(|it| it == b"typescript"));
        let version = self
            .get(b"importOrderTypeScriptVersion")
            .and_then(semver)
            .unwrap_or(((1, 0, 0), false));
        let safe_side_effects: Result<Vec<Regex>, InvalidSettings> = self
            .strings(b"importOrderSafeSideEffects")?
            .unwrap_or_default()
            .iter()
            .map(|it| regex(it))
            .collect();
        Ok(Some(ianvs::Options {
            order: groups?,
            combine_type_and_value_imports: !has_types
                && !(has_typescript && version < ((4, 5, 0), true)),
            is_case_sensitive: self.boolean(b"importOrderCaseSensitive", false)?,
            safe_side_effects: safe_side_effects?,
        }))
    }

    /// Returns `None` if imports are left as they are.
    pub fn compile(&self) -> Result<Option<Arc<SortImports>>, InvalidSettings> {
        // The last one set wins.
        let is_sort_imports_option = |it: &&(Box<[u8]>, Box<[u8]>)| {
            matches!(
                &*it.0,
                b"sortImports" | b"experimentalSortImports" | BUN_OPTION
            )
        };
        if let Some((name, value)) = self.entries.iter().rfind(is_sort_imports_option) {
            let is_native = **name == *BUN_OPTION;
            let options = super::oxfmt::compile(value, is_native);
            let options = options.map_err(InvalidSettings::SortImports)?;
            return Ok(options.map(|options| {
                Arc::new(SortImports {
                    how: match is_native {
                        true => How::Native(options),
                        false => How::Oxfmt(options),
                    },
                })
            }));
        }
        // Prettier doesn't know the options of a plugin that isn't listed.
        if !self.lists_plugin(SORT_IMPORTS) {
            if !self.lists_plugin(ORGANIZE_IMPORTS) {
                return Ok(None);
            }
            let options = organize::Options {
                skips_destructive_code_actions: self
                    .boolean(b"organizeImportsSkipDestructiveCodeActions", false)?,
                type_order: match self.get(b"organizeImportsTypeOrder") {
                    None => None,
                    Some(b"last") => Some(TypeOrder::Last),
                    Some(b"first") => Some(TypeOrder::First),
                    Some(b"inline") => Some(TypeOrder::Inline),
                    Some(value) => return Err(invalid(b"organizeImportsTypeOrder", value)),
                },
                jsx_needs_import: matches!(
                    self.get(b"tsconfig.jsx"),
                    Some(b"react" | b"react-native")
                ),
                jsx_namespace: (self.get(b"tsconfig.jsxFactory").map(first_name))
                    .or_else(|| self.get(b"tsconfig.reactNamespace"))
                    .unwrap_or(b"React")
                    .into(),
                jsx_fragment_factory: self
                    .get(b"tsconfig.jsxFragmentFactory")
                    .map(|it| first_name(it).into()),
            };
            return Ok(Some(Arc::new(SortImports {
                how: How::Organize(options),
            })));
        }
        let order = self.strings(b"importOrder")?;
        let how = match self.is_ianvs(order.as_deref()) {
            true => match self.ianvs(order)? {
                Some(options) => How::Ianvs(options),
                None => return Ok(None),
            },
            false => How::Trivago(self.trivago(order)?),
        };
        Ok(Some(Arc::new(SortImports { how })))
    }
}

/// `semver.valid(version)`: the three numbers, and true for a release, false for a prerelease.
fn semver(version: &[u8]) -> Option<((u64, u64, u64), bool)> {
    let version = version.trim_ascii();
    let version = version.strip_prefix(b"=").unwrap_or(version);
    let version = version.strip_prefix(b"v").unwrap_or(version);
    let version = strings::split_once_char(version, b'+').map_or(version, |it| it.0);
    let (numbers, prerelease) =
        strings::split_once_char(version, b'-').map_or((version, None), |it| (it.0, Some(it.1)));
    if prerelease.is_some_and(<[u8]>::is_empty) {
        return None;
    }
    let mut parts = strings::split(numbers, b".").map(|part| {
        let is_number = !part.is_empty()
            && part.iter().all(u8::is_ascii_digit)
            && !matches!(part, [b'0', _, ..]);
        std::str::from_utf8(part)
            .ok()
            .filter(|_| is_number)?
            .parse::<u64>()
            .ok()
    });
    let numbers = (parts.next()??, parts.next()??, parts.next()??);
    parts
        .next()
        .is_none()
        .then_some((numbers, prerelease.is_none()))
}

/// The `a` in `a.b.c`.
fn first_name(entity: &[u8]) -> &[u8] {
    strings::index_of_char_usize(entity, b'.').map_or(entity, |dot| &entity[..dot])
}

/// `new RegExp(pattern)`
fn regex(pattern: &[u8]) -> Result<Regex, InvalidSettings> {
    Regex::from_bytes(pattern, b"").map_err(|error| InvalidSettings::Regex(Box::new(error)))
}
