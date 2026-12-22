//! A rule's options: the array elements after the severity in `"rule": ["error", ..]`.

use crate::regex;
pub use bun_sema::json::Json;

/// What [`Options::validate_pattern`] makes of an invalid pattern.
#[derive(Copy, Clone, Debug, Default)]
pub(crate) enum InvalidPattern<'o> {
    #[default]
    IsError,
    /// ESLint's error has the id of the rule.
    IsThrownBy(&'o [u8]),
    /// oxlint checks patterns when it reads its config, for another engine, or goes on without them.
    IsIgnored,
}

/// A rule's options, as an array like ESLint's `context.options`.
#[derive(Copy, Clone, Debug, Default)]
pub struct Options<'o> {
    values: &'o [Json],
    invalid_pattern: InvalidPattern<'o>,
}

impl<'o> Options<'o> {
    #[inline]
    pub fn new(values: &'o [Json]) -> Self {
        Options::to_validate(values, InvalidPattern::IsError)
    }

    /// For [`Rule::validate`](crate::rule::Rule::validate).
    #[inline]
    pub(crate) fn to_validate(values: &'o [Json], invalid_pattern: InvalidPattern<'o>) -> Self {
        Options {
            values,
            invalid_pattern,
        }
    }

    /// For [`Rule::validate`](crate::rule::Rule::validate): what `new RegExp(pattern, flags)` throws in `create`. It
    /// compiles nothing, since it runs for each config.
    pub fn validate_pattern(&self, pattern: &[u8], flags: &str) -> Result<(), Vec<u8>> {
        let before = match self.invalid_pattern {
            InvalidPattern::IsError => [&b""[..]; 3],
            InvalidPattern::IsThrownBy(rule) => {
                [b"SyntaxError: Error while loading rule '", rule, b"': "]
            }
            InvalidPattern::IsIgnored => return Ok(()),
        };
        let mode = regex::Mode::from_flags(flags.as_bytes());
        let syntax = regex::Options::of_engines();
        regex::validate_pattern(pattern, mode, syntax, &mut regex::Ignore).map_err(|error| {
            let after = format!("/{flags}: {}", error.reason());
            let message: &[u8] = b"Invalid regular expression: /";
            [&before.concat(), message, pattern, after.as_bytes()].concat()
        })
    }

    /// The same for the string, or each string in the array, at each of `keys` in `object`.
    #[inline(never)]
    pub fn validate_patterns(
        &self,
        object: Object<'o>,
        keys: &[&str],
        flags: &str,
    ) -> Result<(), Vec<u8>> {
        (keys.iter())
            .flat_map(|key| object.get(key).into_iter().chain(object.array(key)))
            .filter_map(Json::as_str)
            .try_for_each(|pattern| self.validate_pattern(pattern, flags))
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.values.is_empty()
    }

    #[inline]
    pub fn all(&self) -> &'o [Json] {
        self.values
    }

    #[inline]
    pub fn get(&self, i: usize) -> Option<&'o Json> {
        self.values.get(i)
    }

    /// The option at `i`, if it's a string.
    #[inline(never)]
    pub fn str(&self, i: usize) -> Option<&'o str> {
        as_str(self.get(i)?)
    }

    #[inline(never)]
    pub fn bool(&self, i: usize) -> Option<bool> {
        self.get(i)?.as_bool()
    }

    #[inline(never)]
    pub fn number(&self, i: usize) -> Option<f64> {
        as_number(self.get(i)?)
    }

    /// The option at `i` as an object. Empty if it's missing or not an object, so that every lookup returns the
    /// default.
    #[inline(never)]
    pub fn object(&self, i: usize) -> Object<'o> {
        Object::of(self.get(i))
    }

    /// The first option that's an object.
    #[inline(never)]
    pub fn first_object(&self) -> Object<'o> {
        Object::of(self.values.iter().find(|it| it.as_object().is_some()))
    }
}

fn as_str(value: &Json) -> Option<&str> {
    std::str::from_utf8(value.as_str()?).ok()
}

fn as_number(value: &Json) -> Option<f64> {
    match value {
        Json::Number(n) => Some(*n),
        _ => None,
    }
}

/// An object in a rule's options.
#[derive(Copy, Clone, Debug, Default)]
pub struct Object<'o> {
    entries: &'o [(Vec<u8>, Json)],
}

impl<'o> Object<'o> {
    #[inline]
    pub fn of(value: Option<&'o Json>) -> Self {
        Object {
            entries: value.and_then(Json::as_object).unwrap_or_default(),
        }
    }

    #[inline]
    pub fn entries(&self) -> &'o [(Vec<u8>, Json)] {
        self.entries
    }

    #[inline(never)]
    pub fn get(&self, key: &str) -> Option<&'o Json> {
        let mut entries = self.entries.iter();
        entries.find(|it| it.0 == key.as_bytes()).map(|it| &it.1)
    }

    #[inline(never)]
    pub fn has(&self, key: &str) -> bool {
        self.get(key).is_some()
    }

    #[inline(never)]
    pub fn bool(&self, key: &str) -> Option<bool> {
        self.get(key)?.as_bool()
    }

    /// Returns `default` if the key is missing.
    #[inline(never)]
    pub fn bool_or(&self, key: &str, default: bool) -> bool {
        self.bool(key).unwrap_or(default)
    }

    #[inline(never)]
    pub fn str(&self, key: &str) -> Option<&'o str> {
        as_str(self.get(key)?)
    }

    #[inline(never)]
    pub fn number(&self, key: &str) -> Option<f64> {
        as_number(self.get(key)?)
    }

    #[inline(never)]
    pub fn usize(&self, key: &str) -> Option<usize> {
        self.number(key).filter(|n| *n >= 0.0).map(|n| n as usize)
    }

    #[inline(never)]
    pub fn array(&self, key: &str) -> &'o [Json] {
        self.get(key).and_then(Json::as_array).unwrap_or_default()
    }

    /// The strings in the array at `key`.
    #[inline(never)]
    pub fn strings(&self, key: &str) -> Vec<&'o str> {
        self.array(key).iter().filter_map(as_str).collect()
    }

    /// Empty if the key is missing.
    #[inline(never)]
    pub fn object(&self, key: &str) -> Object<'o> {
        Object::of(self.get(key))
    }

    /// `new RegExp(value, flags)` for the string at `key`. `None` if it's missing or invalid.
    pub fn regex(&self, key: &str, flags: &str) -> Option<crate::regex::Regex> {
        crate::regex::Regex::new(self.str(key)?, flags).ok()
    }
}
