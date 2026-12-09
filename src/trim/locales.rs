use bun_removable_features::{Feature, FeatureSet};
use bun_sort::SharedSort;

use crate::error::TrimRequestError;
use crate::model::{
    IcuLanguage, LocaleFallback, LocaleGroup, LocaleTag, UsedLocales, WantedLocaleGroups,
};

/// Old codes whose data are aliases of the new ones'. `Intl.Locale` prints the new code, but opens the old one.
const REPLACED_LANGUAGES: [([u8; 4], [u8; 4]); 3] = [
    (*b"in\0\0", *b"id\0\0"),
    (*b"iw\0\0", *b"he\0\0"),
    (*b"mo\0\0", *b"ro\0\0"),
];

/// Aliases too, which only `Intl.Locale` supports.
const UNSUPPORTED_LANGUAGES: [([u8; 4], [u8; 4]); 3] = [
    (*b"ars\0", *b"ar\0\0"),
    (*b"sh\0\0", *b"sr\0\0"),
    (*b"tl\0\0", *b"fil\0"),
];

/// `Intl` replaces them by languages without data: "zh-hakka" is "hak".
const UNSUPPORTED_VARIANTS: [([u8; 4], &[u8]); 4] = [
    (*b"hy\0\0", b"arevmda"),
    (*b"zh\0\0", b"guoyu"),
    (*b"zh\0\0", b"hakka"),
    (*b"zh\0\0", b"xiang"),
];

const ENGLISH: [u8; 4] = *b"en\0\0";

/// `Intl.Collator` doesn't support it, but supports Chinese, which is in its group.
const CANTONESE: [u8; 4] = *b"yue\0";

/// What `Intl` takes for a tag that it doesn't support.
pub(crate) enum DefaultLocale {
    English,
    OfSystem {
        groups_with_collator: Vec<LocaleGroup>,
    },
}

pub(crate) fn resolve_wanted_groups(
    used: &UsedLocales,
    requested: Option<&[Box<[u8]>]>,
    languages: &[IcuLanguage],
    default: &DefaultLocale,
    unused: &FeatureSet,
) -> Result<(WantedLocaleGroups, Option<LocaleFallback>), TrimRequestError> {
    if languages.is_empty() {
        return Ok((WantedLocaleGroups::All, None));
    }

    let mut groups = Vec::new();
    let unsupported = match (requested, used) {
        // `default` doesn't matter: en-US replaces a system language that is not among them.
        (Some(tags), _) => {
            for tag in tags {
                let group = find_tag_group(languages, tag)
                    .ok_or_else(|| TrimRequestError::UnknownLocale(tag.clone()))?;
                groups.push(group);
            }
            tags.iter().find(|tag| is_unsupported(tag))
        }
        (None, UsedLocales::Unknown(_)) => return Ok((WantedLocaleGroups::All, None)),
        (None, UsedLocales::Listed(tags)) => {
            for tag in tags {
                match find_used_group(languages, tag, default, unused) {
                    Ok(group) => groups.push(group),
                    Err(fallback) => return Ok((WantedLocaleGroups::All, Some(fallback))),
                }
            }
            tags.iter()
                .map(|tag| &tag.0)
                .find(|tag| is_unsupported(tag))
        }
    };

    // Not in one group, because each language that stays leaves fewer cuts for the rest of the file.
    for (alias, target) in REPLACED_LANGUAGES.into_iter().chain(UNSUPPORTED_LANGUAGES) {
        add_beside(&mut groups, languages, alias, target);
    }
    if !unused.contains(Feature::IntlLocale) {
        for (old, new) in REPLACED_LANGUAGES {
            add_beside(&mut groups, languages, new, old);
        }
    }
    let mut fallback = None;
    if let Some(tag) = unsupported
        && let Some(english) = find_group(languages, ENGLISH)
        && !groups.contains(&english)
    {
        groups.push(english);
        fallback = Some(LocaleFallback::English(LocaleTag(tag.clone())));
    }
    groups.shared_sort();
    groups.dedup();
    Ok((WantedLocaleGroups::Listed(groups), fallback))
}

/// Fails if the tag can lead to any language.
fn find_used_group(
    languages: &[IcuLanguage],
    tag: &LocaleTag,
    default: &DefaultLocale,
    unused: &FeatureSet,
) -> Result<LocaleGroup, LocaleFallback> {
    let group = find_tag_group(languages, &tag.0)
        .ok_or_else(|| LocaleFallback::AllWithoutData(tag.clone()))?;
    let DefaultLocale::OfSystem {
        groups_with_collator,
    } = default
    else {
        return Ok(group);
    };
    let has_collator =
        groups_with_collator.contains(&group) && language_of(&tag.0) != Some(CANTONESE);
    if is_unsupported(&tag.0) {
        Err(LocaleFallback::All(tag.clone()))
    } else if !has_collator && !unused.contains(Feature::IntlCollation) {
        Err(LocaleFallback::AllForCollator(tag.clone()))
    } else {
        Ok(group)
    }
}

fn add_beside(
    groups: &mut Vec<LocaleGroup>,
    languages: &[IcuLanguage],
    wanted: [u8; 4],
    other: [u8; 4],
) {
    if find_group(languages, wanted).is_some_and(|group| groups.contains(&group)) {
        groups.extend(find_group(languages, other));
    }
}

fn is_unsupported(tag: &[u8]) -> bool {
    language_of(tag).is_some_and(|language| {
        (UNSUPPORTED_LANGUAGES.iter()).any(|&(alias, _)| alias == language)
            || (UNSUPPORTED_VARIANTS.iter())
                .any(|&(of, variant)| of == language && has_variant(tag, variant))
    })
}

/// `Intl.Locale` makes "zh-hakka-x-lvariant-z" of "zh-x-lvariant-z-hakka", and `minimize()` makes "zh-hakka" of "zh-CN-hakka".
fn has_variant(tag: &[u8], variant: &[u8]) -> bool {
    let subtags = || bun_core::strings::split_any(tag, b"-_");
    let before_extensions = subtags().take_while(|subtag| subtag.len() != 1);
    let in_private_use = subtags()
        .skip_while(|subtag| !subtag.eq_ignore_ascii_case(b"x"))
        .skip_while(|subtag| !subtag.eq_ignore_ascii_case(b"lvariant"));
    before_extensions
        .chain(in_private_use)
        .any(|subtag| subtag.eq_ignore_ascii_case(variant))
}

fn find_tag_group(languages: &[IcuLanguage], tag: &[u8]) -> Option<LocaleGroup> {
    find_group(languages, language_of(tag)?)
}

fn language_of(tag: &[u8]) -> Option<[u8; 4]> {
    let language = bun_core::strings::split_any(tag, b"-_").next()?;
    if !matches!(language.len(), 2 | 3) || !language.iter().all(u8::is_ascii_alphabetic) {
        return None;
    }
    let mut name = [0; 4];
    name[..language.len()].copy_from_slice(language);
    name.make_ascii_lowercase();
    Some(name)
}

fn find_group(languages: &[IcuLanguage], name: [u8; 4]) -> Option<LocaleGroup> {
    let position = languages
        .binary_search_by_key(&name, |language| language.name)
        .ok()?;
    Some(languages[position].group)
}

impl WantedLocaleGroups {
    pub(crate) fn contains(&self, group: LocaleGroup) -> bool {
        match self {
            WantedLocaleGroups::All => true,
            WantedLocaleGroups::Listed(groups) => groups.binary_search(&group).is_ok(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const UNKNOWN: UsedLocales = UsedLocales::Unknown(None);
    const ALL: Result<WantedLocaleGroups, TrimRequestError> = Ok(WantedLocaleGroups::All);

    fn languages() -> Vec<IcuLanguage> {
        [
            (*b"de\0\0", 0),
            (*b"en\0\0", 1),
            (*b"fil\0", 2),
            (*b"he\0\0", 5),
            (*b"iw\0\0", 6),
            (*b"nb\0\0", 3),
            (*b"no\0\0", 3),
            (*b"tl\0\0", 7),
            (*b"yue\0", 4),
            (*b"zh\0\0", 4),
        ]
        .map(|(name, group)| IcuLanguage {
            name,
            group: LocaleGroup(group),
        })
        .to_vec()
    }

    fn listed(tags: &[&str]) -> UsedLocales {
        UsedLocales::Listed(tags.iter().copied().map(tag).collect())
    }

    fn resolve_with(
        used: &UsedLocales,
        requested: Option<&[&str]>,
        default: &DefaultLocale,
        unused: &[Feature],
    ) -> Result<(WantedLocaleGroups, Option<LocaleFallback>), TrimRequestError> {
        let requested: Option<Vec<Box<[u8]>>> =
            requested.map(|tags| tags.iter().map(|tag| Box::from(tag.as_bytes())).collect());
        let unused = FeatureSet::from_features(unused);
        resolve_wanted_groups(used, requested.as_deref(), &languages(), default, &unused)
    }

    fn resolve(
        used: &UsedLocales,
        requested: Option<&[&str]>,
    ) -> Result<WantedLocaleGroups, TrimRequestError> {
        resolve_with(used, requested, &DefaultLocale::English, &[]).map(|(wanted, _)| wanted)
    }

    fn of_system() -> DefaultLocale {
        DefaultLocale::OfSystem {
            groups_with_collator: [0, 1, 2, 4].map(LocaleGroup).to_vec(),
        }
    }

    fn tag(text: &str) -> LocaleTag {
        LocaleTag(Box::from(text.as_bytes()))
    }

    fn wanted(groups: &[u16]) -> Result<WantedLocaleGroups, TrimRequestError> {
        let groups = groups.iter().copied().map(LocaleGroup);
        Ok(WantedLocaleGroups::Listed(groups.collect()))
    }

    #[test]
    fn table_without_languages_wants_every_group() {
        let requested: [Box<[u8]>; 1] = [Box::from(&b"xx"[..])];
        for used in [UNKNOWN, listed(&["de"])] {
            for requested in [None, Some(&requested[..])] {
                assert_eq!(
                    resolve_wanted_groups(&used, requested, &[], &of_system(), &FeatureSet::EMPTY),
                    Ok((WantedLocaleGroups::All, None))
                );
            }
        }
    }

    #[test]
    fn requested_tag_without_data_is_rejected() {
        for tag in ["xx", "x", "abcd-DE", ""] {
            let error = Err(TrimRequestError::UnknownLocale(Box::from(tag.as_bytes())));
            assert_eq!(resolve(&UNKNOWN, Some(&[tag])), error, "{tag}");
            assert_eq!(
                resolve(&listed(&["de"]), Some(&["de", tag])),
                error,
                "{tag}"
            );
        }
    }

    #[test]
    fn unknown_use_without_request_wants_every_group() {
        assert_eq!(resolve(&UNKNOWN, None), ALL);
    }

    #[test]
    fn unknown_use_with_request_wants_requested_groups() {
        assert_eq!(resolve(&UNKNOWN, Some(&["en-US", "de"])), wanted(&[0, 1]));
        assert_eq!(resolve(&UNKNOWN, Some(&[])), wanted(&[]));
    }

    #[test]
    fn listed_use_wants_used_groups() {
        assert_eq!(
            resolve(&listed(&["zh-Hant-TW", "de-AT"]), None),
            wanted(&[0, 4])
        );
        assert_eq!(resolve(&listed(&[]), None), wanted(&[]));
    }

    #[test]
    fn request_replaces_listed_use() {
        assert_eq!(resolve(&listed(&["fil"]), Some(&["en"])), wanted(&[1]));
        assert_eq!(resolve(&listed(&["xx", "de"]), Some(&["en"])), wanted(&[1]));
        assert_eq!(resolve(&listed(&["de"]), Some(&[])), wanted(&[]));
    }

    #[test]
    fn used_tag_without_data_wants_every_group_without_request() {
        assert_eq!(resolve(&listed(&["de", "xx"]), None), ALL);
        assert_eq!(resolve(&listed(&["x-private", "de"]), None), ALL);
    }

    #[test]
    fn used_tag_without_data_is_named() {
        for default in [DefaultLocale::English, of_system()] {
            assert_eq!(
                resolve_with(&listed(&["de", "xx"]), None, &default, &[]),
                Ok((
                    WantedLocaleGroups::All,
                    Some(LocaleFallback::AllWithoutData(tag("xx")))
                ))
            );
        }
    }

    #[test]
    fn alias_wants_its_target() {
        let resolve = |requested, unused| {
            let used = listed(&["he", "fil"]);
            resolve_with(&used, requested, &DefaultLocale::English, unused)
                .map(|(wanted, _)| wanted)
        };
        let without_locale = &[Feature::IntlLocale][..];
        assert_eq!(resolve(Some(&["iw-IL"]), without_locale), wanted(&[5, 6]));
        for requested in [None, Some(&["he", "fil"][..])] {
            assert_eq!(resolve(requested, &[]), wanted(&[2, 5, 6]));
            assert_eq!(resolve(requested, without_locale), wanted(&[2, 5]));
        }
    }

    #[test]
    fn unsupported_tag_wants_english_too() {
        let with_english = |groups, text| {
            wanted(groups).map(|wanted| (wanted, Some(LocaleFallback::English(tag(text)))))
        };
        assert_eq!(
            resolve_with(
                &listed(&["de", "tl-PH"]),
                None,
                &DefaultLocale::English,
                &[]
            ),
            with_english(&[0, 1, 2, 7], "tl-PH")
        );
        for default in [DefaultLocale::English, of_system()] {
            assert_eq!(
                resolve_with(&UNKNOWN, Some(&["zh_HAKKA", "tl"]), &default, &[]),
                with_english(&[1, 2, 4, 7], "zh_HAKKA")
            );
            assert_eq!(
                resolve_with(&UNKNOWN, Some(&["tl", "en-GB"]), &default, &[]),
                wanted(&[1, 2, 7]).map(|wanted| (wanted, None))
            );
        }
    }

    #[test]
    fn used_tag_that_leads_to_language_of_system_wants_every_group() {
        let all = |fallback| Ok((WantedLocaleGroups::All, Some(fallback)));
        let without_collator = [Feature::IntlCollation];
        for unused in [&[][..], &without_collator] {
            assert_eq!(
                resolve_with(&listed(&["de", "tl"]), None, &of_system(), unused),
                all(LocaleFallback::All(tag("tl")))
            );
            assert_eq!(
                resolve_with(&listed(&["de", "fil", "zh-TW"]), None, &of_system(), unused),
                wanted(&[0, 2, 4]).map(|wanted| (wanted, None))
            );
        }
        for (text, group) in [("nb-NO", 3), ("yue-Hans", 4)] {
            assert_eq!(
                resolve_with(&listed(&[text]), None, &of_system(), &[]),
                all(LocaleFallback::AllForCollator(tag(text)))
            );
            for (default, unused) in [
                (DefaultLocale::English, &[][..]),
                (of_system(), &without_collator),
            ] {
                assert_eq!(
                    resolve_with(&listed(&[text]), None, &default, unused),
                    wanted(&[group]).map(|wanted| (wanted, None))
                );
            }
        }
    }

    #[test]
    fn is_unsupported_compares_whole_subtags() {
        for text in [
            "ars",
            "SH-Latn",
            "tl_PH",
            "hy-arevmda",
            "zh-guoyu-u-nu-latn",
            "zh-hakka",
            "zh-Hans-CN-xiang",
            "zh-x-lvariant-hakka",
            "zh-x-lvariant-z-hakka",
            "zh-t-en-X-a-LVARIANT-x-xiang",
            "hy-u-nu-latn-x-lvariant-AREVMDA",
        ] {
            assert!(is_unsupported(text.as_bytes()), "{text}");
        }
        for text in [
            "ar",
            "shi",
            "tlh",
            "hy",
            "hy-arevela",
            "zh",
            "zh-TW-xiangs",
            "zh-x-hakka",
            "zh-x-hakka-lvariant-z",
            "zh-u-lvariant-hakka",
            "zh-u-co-hakka",
            "zh-t-zh-hakka",
            "de-hakka",
            "fil-x-tl",
            "",
        ] {
            assert!(!is_unsupported(text.as_bytes()), "{text}");
        }
    }

    #[test]
    fn wanted_groups_are_sorted_and_unique() {
        let tags = ["zh", "no", "de", "nb"];
        assert_eq!(resolve(&listed(&tags), None), wanted(&[0, 3, 4]));
        assert_eq!(resolve(&UNKNOWN, Some(&tags)), wanted(&[0, 3, 4]));
    }

    #[test]
    fn language_of_reads_first_subtag() {
        assert_eq!(language_of(b"zh-Hant-TW"), Some(*b"zh\0\0"));
        assert_eq!(language_of(b"zh_TW"), Some(*b"zh\0\0"));
        assert_eq!(language_of(b"fil"), Some(*b"fil\0"));
        assert_eq!(language_of(b"DE-at"), Some(*b"de\0\0"));
    }

    #[test]
    fn language_of_rejects_other_lengths_and_bytes() {
        for tag in [
            &b"x"[..],
            b"abcd",
            b"",
            b"-de",
            b"x-de",
            b"d3",
            b"d\xc3\xa9",
        ] {
            assert_eq!(language_of(tag), None, "{tag:?}");
        }
    }

    #[test]
    fn find_group_searches_by_name() {
        let languages = languages();
        assert_eq!(find_group(&languages, *b"de\0\0"), Some(LocaleGroup(0)));
        assert_eq!(find_group(&languages, *b"no\0\0"), Some(LocaleGroup(3)));
        assert_eq!(find_group(&languages, *b"zh\0\0"), Some(LocaleGroup(4)));
        assert_eq!(find_group(&languages, *b"fi\0\0"), None);
        assert_eq!(find_group(&[], *b"de\0\0"), None);
    }

    #[test]
    fn contains_follows_wanted_groups() {
        assert!(WantedLocaleGroups::All.contains(LocaleGroup(7)));
        let groups = WantedLocaleGroups::Listed(vec![LocaleGroup(1), LocaleGroup(3)]);
        assert!(groups.contains(LocaleGroup(1)));
        assert!(groups.contains(LocaleGroup(3)));
        assert!(!groups.contains(LocaleGroup(2)));
        assert!(!WantedLocaleGroups::Listed(Vec::new()).contains(LocaleGroup(0)));
    }
}
