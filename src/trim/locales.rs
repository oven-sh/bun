use crate::error::TrimRequestError;
use crate::model::{IcuLanguage, LocaleGroup, UsedLocales, WantedLocaleGroups};
use bun_sort::SharedSort;

pub(crate) fn resolve_wanted_groups(
    used: &UsedLocales,
    requested: Option<&[Box<[u8]>]>,
    languages: &[IcuLanguage],
) -> Result<WantedLocaleGroups, TrimRequestError> {
    if languages.is_empty() {
        return Ok(WantedLocaleGroups::All);
    }

    let mut groups = Vec::new();
    match (requested, used) {
        (Some(tags), _) => {
            for tag in tags {
                let found = find_tag_groups(languages, tag)
                    .ok_or_else(|| TrimRequestError::UnknownLocale(tag.clone()))?;
                groups.extend(found);
            }
        }
        (None, UsedLocales::Unknown(_)) => return Ok(WantedLocaleGroups::All),
        (None, UsedLocales::Listed(tags)) => {
            for tag in tags {
                let Some(found) = find_tag_groups(languages, &tag.0) else {
                    return Ok(WantedLocaleGroups::All);
                };
                groups.extend(found);
            }
        }
    }

    groups.shared_sort();
    groups.dedup();
    Ok(WantedLocaleGroups::Listed(groups))
}

fn find_tag_groups(
    languages: &[IcuLanguage],
    tag: &[u8],
) -> Option<impl Iterator<Item = LocaleGroup>> {
    let language = language_of(tag)?;
    let own = find_group(languages, language)?;
    let others = fallbacks_of(language, tag).iter();
    let others = others.filter_map(|&&name| find_group(languages, name));
    Some(others.chain([own]))
}

/// `Intl` doesn't support these tags and takes its default locale, which is en-US on Linux. `Intl.Locale` reads the
/// language that ICU links "ars", "sh" and "tl" to.
fn fallbacks_of(language: [u8; 4], tag: &[u8]) -> &'static [&'static [u8; 4]] {
    let has = |variant: &[u8]| {
        bun_core::strings::split_any(tag, b"-_").any(|it| it.eq_ignore_ascii_case(variant))
    };
    match &language {
        b"ars\0" => &[b"en\0\0", b"ar\0\0"],
        b"sh\0\0" => &[b"en\0\0", b"sr\0\0"],
        b"tl\0\0" => &[b"en\0\0", b"fil\0"],
        b"hy\0\0" if has(b"arevmda") => &[b"en\0\0"],
        b"zh\0\0" if has(b"guoyu") || has(b"hakka") || has(b"xiang") => &[b"en\0\0"],
        _ => &[],
    }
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
    use crate::model::LocaleTag;

    const UNKNOWN: UsedLocales = UsedLocales::Unknown(None);
    const ALL: Result<WantedLocaleGroups, TrimRequestError> = Ok(WantedLocaleGroups::All);

    fn languages() -> Vec<IcuLanguage> {
        [
            (*b"de\0\0", 0),
            (*b"en\0\0", 1),
            (*b"fil\0", 2),
            (*b"nb\0\0", 3),
            (*b"no\0\0", 3),
            (*b"zh\0\0", 4),
        ]
        .map(|(name, group)| IcuLanguage {
            name,
            group: LocaleGroup(group),
        })
        .to_vec()
    }

    fn listed(tags: &[&str]) -> UsedLocales {
        let tags = tags.iter().map(|tag| LocaleTag(Box::from(tag.as_bytes())));
        UsedLocales::Listed(tags.collect())
    }

    fn resolve(
        used: &UsedLocales,
        requested: Option<&[&str]>,
    ) -> Result<WantedLocaleGroups, TrimRequestError> {
        let requested: Option<Vec<Box<[u8]>>> =
            requested.map(|tags| tags.iter().map(|tag| Box::from(tag.as_bytes())).collect());
        resolve_wanted_groups(used, requested.as_deref(), &languages())
    }

    fn wanted(groups: &[u16]) -> Result<WantedLocaleGroups, TrimRequestError> {
        let groups = groups.iter().copied().map(LocaleGroup);
        Ok(WantedLocaleGroups::Listed(groups.collect()))
    }

    #[test]
    fn table_without_languages_wants_every_group() {
        let requested: [Box<[u8]>; 1] = [Box::from(&b"xx"[..])];
        for used in [UNKNOWN, listed(&["de"])] {
            assert_eq!(resolve_wanted_groups(&used, None, &[]), ALL);
            assert_eq!(resolve_wanted_groups(&used, Some(&requested[..]), &[]), ALL);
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
    fn unsupported_tag_wants_its_fallbacks() {
        let names = ["ar", "ars", "de", "en", "fil", "hy", "sh", "sr", "tl", "zh"];
        let languages: Vec<_> = (names.iter().zip(0..))
            .map(|(name, group)| IcuLanguage {
                name: language_of(name.as_bytes()).unwrap(),
                group: LocaleGroup(group),
            })
            .collect();
        let cases: [(&str, &[u16]); 11] = [
            ("ars", &[0, 1, 3]),
            ("sh-Cyrl", &[3, 6, 7]),
            ("TL_ph", &[3, 4, 8]),
            ("hy-arevmda", &[3, 5]),
            ("zh-guoyu", &[3, 9]),
            ("zh-CN-Hakka", &[3, 9]),
            ("zh-x-lvariant-xiang", &[3, 9]),
            ("hy-arevela", &[5]),
            ("zh-TW", &[9]),
            ("de-hakka", &[2]),
            ("fil", &[4]),
        ];
        for (tag, groups) in cases {
            let requested = [Box::from(tag.as_bytes())];
            let of_list = resolve_wanted_groups(&UNKNOWN, Some(&requested), &languages);
            let of_constant = resolve_wanted_groups(&listed(&[tag]), None, &languages);
            assert_eq!((of_list, of_constant), (wanted(groups), wanted(groups)));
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
