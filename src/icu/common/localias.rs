//! Replaces deprecated subtags, as UTS 35 specifies for canonical locale identifiers. ICU4C: locid.cpp, AliasReplacer

use crate::common::charstr::{ByteSink, SmallChars, via_byte_sink};
use crate::common::cstring::split_once;
use crate::common::loclikely::{is_valid_region, ulocimp_add_likely_subtags};
use crate::common::locresdata::find_replacement;
use crate::common::memory::{Appendable, oom_checked, try_push, try_to_vec};
use crate::common::slice_ext::SliceExt;
use crate::common::sorting::sort_in_place;
use crate::common::udata::searches_files;
use crate::common::uloc::*;
use crate::common::uloc_data::KNOWN_LANGUAGES;
use crate::common::uloc_keytype::ulocimp_to_bcp_type;
use crate::common::uloc_tag::{ulocimp_for_language_tag, ulocimp_to_language_tag_to};
use crate::common::utypes::*;
use bun_core::strings;

/// An empty subtag is missing.
struct AliasReplacer {
    language: Vec<u8>,
    script: Vec<u8>,
    region: Vec<u8>,
    /// Sorted and in lowercase.
    variants: Vec<Vec<u8>>,
}

/// The subtags that an alias in the table `language` consists of.
#[derive(Clone, Copy)]
enum LanguageAlias {
    LanguageRegionVariant,
    LanguageRegion,
    LanguageVariant,
    Language,
    Variant,
}

fn join(subtags: &[&[u8]]) -> SmallChars {
    let mut joined = SmallChars::new();
    for subtag in subtags.iter().filter(|subtag| !subtag.is_empty()) {
        if !joined.is_empty() {
            joined.add(b'_');
        }
        joined.add_all(subtag);
    }
    joined
}

impl AliasReplacer {
    /// Whether the linked data have no alias of a common locale, so that they need not be read.
    fn has_no_alias(&self) -> Result<bool, UErrorCode> {
        let is_region_current = match *self.region {
            [] => true,
            [first, second] => is_valid_region([first, second]),
            _ => false,
        };
        Ok(is_region_current
            && self.variants.is_empty()
            && self.script != b"Qaai"
            && KNOWN_LANGUAGES.binary_search(&&*self.language).is_ok()
            && !searches_files()?)
    }

    /// Applies one alias, the most specific kind first, and returns whether there was one.
    fn replace_one(&mut self) -> Result<bool, UErrorCode> {
        for kind in [
            LanguageAlias::LanguageRegionVariant,
            LanguageAlias::LanguageRegion,
            LanguageAlias::LanguageVariant,
            LanguageAlias::Language,
            LanguageAlias::Variant,
        ] {
            if self.replace_language(kind)? {
                return Ok(true);
            }
        }
        Ok(self.replace_region()? || self.replace_script()? || self.replace_variant()?)
    }

    fn replace_language(&mut self, kind: LanguageAlias) -> Result<bool, UErrorCode> {
        use LanguageAlias::*;
        let has_language = !matches!(kind, Variant);
        let has_region = matches!(kind, LanguageRegionVariant | LanguageRegion);
        let has_variant = matches!(kind, LanguageRegionVariant | LanguageVariant | Variant);
        let language = if has_language {
            &*self.language
        } else {
            b"und"
        };
        let region = if has_region { &*self.region } else { b"" };
        if language.is_empty() || (has_region && region.is_empty()) {
            return Ok(false);
        }
        for index in 0..if has_variant { self.variants.len() } else { 1 } {
            let variant = self.variants.get(index).filter(|_| has_variant);
            let variant = variant.map_or(&b""[..], Vec::as_slice);
            // `x-lvariant` has made a variant of it.
            if has_variant && variant.len() < 4 {
                continue;
            }
            let alias = join(&[language, region, variant]);
            let Some(replacement) = find_replacement(b"language", &alias) else {
                continue;
            };
            let mut subtags = strings::split(&replacement, b"_").peekable();
            let new_language = subtags.next().filter(|it| it != b"und");
            let new_language = new_language.unwrap_or(&self.language);
            let new_script = subtags
                .next_if(|it| it.len() == 4 && it.iter().all(u8::is_ascii_alphabetic))
                .filter(|_| self.script.is_empty())
                .unwrap_or(&self.script);
            let new_region = subtags
                .next_if(|it| (2..=3).contains(&it.len()))
                .unwrap_or_default();
            let new_region = if has_region || self.region.is_empty() {
                new_region
            } else {
                &self.region
            };
            let new_variant = subtags.next_if(|it| it.len() >= 4).unwrap_or_default();
            if new_language == &*self.language
                && new_script == &*self.script
                && new_region == &*self.region
                && (!has_variant || new_variant == variant)
            {
                continue;
            }
            let (language, script) = (try_to_vec(new_language)?, try_to_vec(new_script)?);
            let (region, variant) = (try_to_vec(new_region)?, try_to_vec(new_variant)?);
            (self.language, self.script, self.region) = (language, script, region);
            if has_variant && let Some(old) = self.variants.get_mut(index) {
                *old = variant;
                self.sort_variants();
            }
            return Ok(true);
        }
        Ok(false)
    }

    fn replace_region(&mut self) -> Result<bool, UErrorCode> {
        let Some(replacement) = find_replacement(b"territory", &self.region) else {
            return Ok(false);
        };
        let (first, others) = split_once(&replacement, b' ');
        self.region = try_to_vec(first)?;
        if others.is_some() {
            let language = if self.language.is_empty() {
                b"und"
            } else {
                &*self.language
            };
            let likely = ulocimp_add_likely_subtags(&join(&[language, &self.script]))?;
            let likely = uloc_get_country(&likely)?;
            if strings::split(&replacement, b" ").any(|region| region == &*likely) {
                self.region = try_to_vec(&likely)?;
            }
        }
        Ok(true)
    }

    fn replace_script(&mut self) -> Result<bool, UErrorCode> {
        let replacement = find_replacement(b"script", &self.script);
        if let Some(replacement) = &replacement {
            self.script = try_to_vec(replacement)?;
        }
        Ok(replacement.is_some())
    }

    fn replace_variant(&mut self) -> Result<bool, UErrorCode> {
        for variant in &mut self.variants {
            let Some(replacement) = find_replacement(b"variant", variant) else {
                continue;
            };
            if *replacement == **variant {
                continue;
            }
            let old = std::mem::replace(variant, try_to_vec(&replacement)?);
            // `hepburn-heploc` has one replacement.
            if old == b"heploc" {
                self.variants.retain(|variant| variant != b"hepburn");
            }
            self.sort_variants();
            return Ok(true);
        }
        Ok(false)
    }

    fn sort_variants(&mut self) {
        sort_in_place(&mut self.variants);
        self.variants.dedup();
        self.variants.retain(|variant| !variant.is_empty());
    }
}

/// Returns the replacement for the value of `sd` or `rg`.
fn replace_subdivision(subdivision: &[u8]) -> Option<SmallChars> {
    let replacement = find_replacement(b"subdivision", subdivision)?;
    let mut first = SmallChars::of(split_once(&replacement, b' ').0);
    if first.len() == 2 {
        first.add_all(b"zzzz");
    }
    (2..=8).contains(&first.len()).then_some(first)
}

/// Splits `tags` before the first key of the extension `t`, and drops the '-' at the split.
fn split_at_transform_key(tags: &[u8]) -> (&[u8], &[u8]) {
    let mut start = 0_usize;
    for subtag in strings::split(tags, b"-") {
        if let [letter, digit] = subtag
            && letter.is_ascii_alphabetic()
            && digit.is_ascii_digit()
        {
            return (tags.slice(..start.saturating_sub(1)), tags.slice(start..));
        }
        start += subtag.len() + 1;
    }
    (tags, &[])
}

/// Returns the canonical form of the value of `t`, or `None` if it is ill-formed.
fn replace_transform(value: &[u8]) -> Result<Option<Vec<u8>>, UErrorCode> {
    let (language, mut rest) = split_at_transform_key(value);
    let mut canonical = Vec::new();
    if !language.is_empty() {
        let Ok((id, length)) = ulocimp_for_language_tag(language) else {
            return Ok(None);
        };
        if length != language.len() {
            return Ok(None);
        }
        let Ok(id) = via_byte_sink(|sink| canonical_form_to(&id, sink)) else {
            return Ok(None);
        };
        let Ok(tag) = via_byte_sink(|sink| ulocimp_to_language_tag_to(&id, sink)) else {
            return Ok(None);
        };
        canonical = tag;
        canonical.make_ascii_lowercase();
        // The variant `posix` becomes `u-va-posix`, which can't be in a `t`.
        if strings::split(&canonical, b"-").any(|subtag| subtag.len() == 1) {
            return Ok(None);
        }
    }
    let mut fields = Vec::new();
    while let [_, _, after @ ..] = rest {
        let key = rest.slice(..2);
        let field;
        (field, rest) = split_at_transform_key(after);
        let [b'-', field @ ..] = field else {
            return Ok(None);
        };
        let field = ulocimp_to_bcp_type(key, field).map_or(field, |it| it.to_bytes());
        try_push(&mut fields, (key, field))?;
    }
    sort_in_place(&mut fields);
    for (key, field) in fields {
        if !canonical.is_empty() {
            canonical.add(b'-');
        }
        canonical.add_all(key);
        canonical.add(b'-');
        canonical.add_all(field);
    }
    oom_checked(canonical).map(Some)
}

/// `ulocimp_canonicalize_to` that also replaces aliases. ICU4C: locid.cpp, Locale::canonicalize
pub(crate) fn canonical_form_to(locale_id: &[u8], sink: &mut ByteSink) -> Result<(), UErrorCode> {
    /// The aliases of sound data form no cycles.
    const MAX_CHANGES: u32 = 100;
    let id = ulocimp_canonicalize(locale_id)?;
    let (subtags, variant, rest) = Subtags::parse_with_variant(&id)?;
    let mut replacer = AliasReplacer {
        language: try_to_vec(&subtags.language())?,
        script: try_to_vec(&subtags.script())?,
        region: try_to_vec(&subtags.region())?,
        variants: Vec::new(),
    };
    let mut variants = via_byte_sink(|sink| {
        variant.append_to(sink);
        Ok(())
    })?;
    variants.make_ascii_lowercase();
    for variant in strings::split(&variants, b"_") {
        try_push(&mut replacer.variants, try_to_vec(variant)?)?;
    }
    replacer.sort_variants();
    if !replacer.has_no_alias()? {
        for _ in 0..MAX_CHANGES {
            if !replacer.replace_one()? {
                break;
            }
        }
    }

    let mut id = try_to_vec(&replacer.language)?;
    for subtag in [&replacer.script, &replacer.region] {
        if !subtag.is_empty() {
            id.add(b'_');
            id.add_all(subtag);
        }
    }
    if !replacer.variants.is_empty() && replacer.region.is_empty() {
        id.add(b'_');
    }
    for variant in &mut replacer.variants {
        variant.make_ascii_uppercase();
        id.add(b'_');
        id.add_all(variant);
    }
    id.add_all(rest);
    for key in [&b"rg"[..], b"sd", b"t"] {
        // An ill-formed value stays as it is.
        let value = ulocimp_get_keyword_value(&id, key).unwrap_or_default();
        let value = if value.is_empty() {
            None
        } else if key == b"t" {
            replace_transform(&value)?
        } else {
            replace_subdivision(&value)
                .map(|it| try_to_vec(&it))
                .transpose()?
        };
        if let Some(value) = value {
            ulocimp_set_keyword_value(key, &value, &mut id)?;
        }
    }
    sink.add_all(&id);
    Ok(())
}
