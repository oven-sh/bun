use bun_trim::Feature;

use super::*;
use crate::builtins::id::BuiltinId;
use crate::engine::SourceLocation;
use crate::engine::testing::ResultRecords;
use crate::ir::generated::Witness;
use crate::ir::ids::ABSENT_WORD;

const TEXT: &[u8] = b"frdeen-US";
const FR: TextRange = TextRange {
    offset: 0,
    length: 2,
};
const DE: TextRange = TextRange {
    offset: 2,
    length: 2,
};
const EN_US: TextRange = TextRange {
    offset: 4,
    length: 5,
};
const NO_TEXT: TextRange = TextRange {
    offset: 0,
    length: 0,
};
const NO_WITNESS: Witness = Witness {
    function: ABSENT_WORD,
    value: ABSENT_WORD,
    location: SourceLocation {
        module: ABSENT_WORD,
        position: 0,
    },
};

fn use_of_word(feature: u32) -> FeatureUseRecord {
    FeatureUseRecord {
        feature,
        builtin: ABSENT_WORD,
        witness: NO_WITNESS,
        kind: FeatureUseKind::Named,
    }
}

fn use_of(feature: Feature) -> FeatureUseRecord {
    use_of_word(u32::from(feature.index()))
}

fn unnamed_use_of(feature: Feature) -> FeatureUseRecord {
    FeatureUseRecord {
        kind: FeatureUseKind::Unnamed,
        ..use_of(feature)
    }
}

fn unseen_code(cause: EngineCause) -> UnseenCodeRecord {
    UnseenCodeRecord {
        cause,
        builtin: ABSENT_WORD,
        witness: NO_WITNESS,
    }
}

fn locale_use(kind: LocaleUseKind, tag: TextRange) -> LocaleUseRecord {
    LocaleUseRecord {
        kind,
        tag,
        builtin: ABSENT_WORD,
        witness: NO_WITNESS,
    }
}

fn constant(tag: TextRange) -> LocaleUseRecord {
    locale_use(LocaleUseKind::Constant, tag)
}

fn text_of(range: TextRange) -> Vec<u8> {
    TEXT[range.offset as usize..][..range.length as usize].to_vec()
}

fn at(index: u32) -> Option<WitnessIndex> {
    Some(WitnessIndex(index))
}

fn used(feature: Feature, index: u32) -> UsedFeature {
    UsedFeature {
        feature,
        witness: at(index),
        is_named: true,
    }
}

fn used_without_name(feature: Feature, index: u32) -> UsedFeature {
    UsedFeature {
        is_named: false,
        ..used(feature, index)
    }
}

fn listed(tags: &[&str]) -> UsedLocales {
    let tags = tags.iter().map(|tag| LocaleTag(tag.as_bytes().into()));
    UsedLocales::Listed(tags.collect())
}

fn features_of(records: &[FeatureUseRecord]) -> UsedFeatures {
    from_records(records, &[], &[], &text_of)
}

fn locales_of(records: &[LocaleUseRecord]) -> UsedLocales {
    from_records(&[], &[], records, &text_of).locales
}

fn used_features_of_result(image: &[u8]) -> UsedFeatures {
    let records = ResultRecords {
        image,
        text: TEXT,
        features_used: &[use_of(Feature::RegExp), use_of(Feature::Fetch)],
        unseen_code: &[unseen_code(EngineCause::EvaluatesText)],
        locales_used: &[constant(EN_US), constant(DE)],
        ..ResultRecords::default()
    };
    records.with_result(used_features)
}

#[test]
fn features_keep_first_witness() {
    let records = [
        use_of(Feature::RegExp),
        use_of(Feature::RegExp),
        use_of(Feature::Fetch),
        use_of(Feature::RegExp),
        use_of(Feature::Fetch),
    ];
    let found = features_of(&records);
    assert_eq!(
        found.features,
        [used(Feature::RegExp, 0), used(Feature::Fetch, 2)]
    );
    assert!(found.causes.is_empty());
}

#[test]
fn unnamed_use_keeps_only_what_needs_no_name() {
    let records = [
        unnamed_use_of(Feature::RegExp),
        unnamed_use_of(Feature::IntlCollation),
        unnamed_use_of(Feature::Temporal),
        unnamed_use_of(Feature::IntlSegmenter),
        use_of(Feature::IntlSegmenter),
        unnamed_use_of(Feature::WebAssembly),
    ];
    assert_eq!(
        features_of(&records).features,
        [
            used_without_name(Feature::RegExp, 0),
            used(Feature::IntlSegmenter, 4)
        ]
    );
}

#[test]
fn use_named_at_run_time_keeps_nothing() {
    let named_at_run_time = |feature| FeatureUseRecord {
        kind: FeatureUseKind::NamedAtRunTime,
        ..use_of(feature)
    };
    let records = [
        named_at_run_time(Feature::RegExp),
        named_at_run_time(Feature::ShadowRealm),
        use_of(Feature::ShadowRealm),
    ];
    assert_eq!(
        features_of(&records).features,
        [used(Feature::ShadowRealm, 2)]
    );
}

#[test]
fn one_named_use_names_the_feature() {
    let records = [
        unnamed_use_of(Feature::ShadowRealm),
        unnamed_use_of(Feature::RegExp),
        use_of(Feature::ShadowRealm),
    ];
    let found = features_of(&records);
    assert_eq!(
        found.features,
        [
            used(Feature::ShadowRealm, 0),
            used_without_name(Feature::RegExp, 1)
        ]
    );
    assert!(found.names(Feature::ShadowRealm));
    assert!(!found.names(Feature::RegExp));
    assert!(!found.names(Feature::Fetch));
}

#[test]
fn undeclared_feature_gives_default() {
    let beyond_index_width = 0x1_0000 + u32::from(Feature::RegExp.index());
    for undeclared in [127, u32::from(u16::MAX), beyond_index_width, ABSENT_WORD] {
        let features = [
            use_of(Feature::RegExp),
            use_of_word(undeclared),
            use_of(Feature::Fetch),
        ];
        let found = from_records(&features, &[], &[constant(DE)], &text_of);
        assert_eq!(found, UsedFeatures::default(), "{undeclared}");
    }
}

#[test]
fn default_lets_nothing_be_removed() {
    let missing = UnseenCode {
        cause: UnseenCodeCause::ReportMissing,
        witness: None,
    };
    let expected = UsedFeatures {
        features: Vec::new(),
        causes: vec![missing],
        locales: UsedLocales::Unknown(None),
        starts_workers_from_unseen_code: true,
        names_bun_build: false,
        can_reach_test_runner: true,
        builtin_functions: Vec::new(),
    };
    assert_eq!(features_of(&[use_of_word(ABSENT_WORD)]), expected);
}

#[test]
fn every_engine_cause_maps() {
    let table = [
        (EngineCause::Unknown, UnseenCodeCause::ReportMissing),
        (EngineCause::EvaluatesText, UnseenCodeCause::EvaluatesText),
        (
            EngineCause::ImportsUncompiledModule,
            UnseenCodeCause::ImportsUncompiledCode,
        ),
        (
            EngineCause::LoadsModuleByName,
            UnseenCodeCause::LoadsModuleByName,
        ),
        (EngineCause::RunsUnseenCode, UnseenCodeCause::RunsUnseenCode),
        (
            EngineCause::OptionAdmitsCode,
            UnseenCodeCause::OptionAdmitsCode,
        ),
        (
            EngineCause::FlowResultDisabled,
            UnseenCodeCause::FlowResultDisabled,
        ),
        (
            EngineCause::RunsMachineCode,
            UnseenCodeCause::RunsMachineCode,
        ),
        (
            EngineCause::LoadsCodeByName,
            UnseenCodeCause::LoadsCodeByName,
        ),
    ];
    assert_eq!(
        table.map(|(engine_cause, _)| engine_cause),
        EngineCause::ALL
    );
    for (engine_cause, cause) in table {
        assert_eq!(cause_of(engine_cause), cause, "{engine_cause:?}");
    }
}

#[test]
fn load_of_machine_code_is_narrowed_by_its_loader() {
    let loaded_by = |cause: EngineCause, builtin: u32| UnseenCodeRecord {
        builtin,
        ..unseen_code(cause)
    };
    let cause_of_load = |builtin: u32| {
        let records = [loaded_by(EngineCause::RunsMachineCode, builtin)];
        from_records(&[], &records, &[], &text_of).causes[0].cause
    };
    for loader in [
        BuiltinId::BunFfiDlopen,
        BuiltinId::BunFfiLinkSymbols,
        BuiltinId::BunFfiCFunction,
    ] {
        assert_eq!(
            cause_of_load(loader.to_wire()),
            UnseenCodeCause::LoadsCodeWithoutJSAccess,
            "{loader:?}"
        );
    }
    for loader in [
        BuiltinId::BunFfiCc.to_wire(),
        BuiltinId::ProcessDlopen.to_wire(),
        BuiltinId::ConsoleLog.to_wire(),
        ABSENT_WORD,
    ] {
        assert_eq!(
            cause_of_load(loader),
            UnseenCodeCause::RunsMachineCode,
            "{loader}"
        );
    }
    // The loader narrows no other cause.
    for cause in EngineCause::ALL {
        if cause == EngineCause::RunsMachineCode {
            continue;
        }
        let records = [loaded_by(cause, BuiltinId::BunFfiDlopen.to_wire())];
        let found = from_records(&[], &records, &[], &text_of);
        assert_eq!(found.causes[0].cause, cause_of(cause), "{cause:?}");
    }
}

#[test]
fn load_of_machine_code_is_narrowed_only_where_nothing_else_brings_code() {
    let dlopen = || UnseenCodeRecord {
        builtin: BuiltinId::BunFfiDlopen.to_wire(),
        ..unseen_code(EngineCause::RunsMachineCode)
    };
    let cause_of_dlopen_beside = |other: UnseenCodeRecord| {
        let found = from_records(&[], &[other, dlopen()], &[], &text_of);
        found.causes[1].cause
    };
    let narrow = UnseenCodeCause::LoadsCodeWithoutJSAccess;
    let wide = UnseenCodeCause::RunsMachineCode;
    assert_eq!(cause_of_dlopen_beside(dlopen()), narrow);
    assert_eq!(
        cause_of_dlopen_beside(unseen_code(EngineCause::LoadsModuleByName)),
        narrow
    );
    let cc = UnseenCodeRecord {
        builtin: BuiltinId::BunFfiCc.to_wire(),
        ..unseen_code(EngineCause::RunsMachineCode)
    };
    assert_eq!(cause_of_dlopen_beside(cc), wide);
    // A load of machine code without a loader of bun:ffi is an addon's.
    for cause in EngineCause::ALL {
        let expected = match cause {
            EngineCause::LoadsModuleByName => narrow,
            _ => wide,
        };
        assert_eq!(
            cause_of_dlopen_beside(unseen_code(cause)),
            expected,
            "{cause:?}"
        );
    }
}

#[test]
fn causes_follow_section() {
    let records = [
        unseen_code(EngineCause::FlowResultDisabled),
        unseen_code(EngineCause::EvaluatesText),
        unseen_code(EngineCause::FlowResultDisabled),
    ];
    let cause = |cause, index| UnseenCode {
        cause,
        witness: at(index),
    };
    assert_eq!(
        from_records(&[], &records, &[], &text_of).causes,
        [
            cause(UnseenCodeCause::FlowResultDisabled, 0),
            cause(UnseenCodeCause::EvaluatesText, 1),
            cause(UnseenCodeCause::FlowResultDisabled, 2),
        ]
    );
}

#[test]
fn host_default_locale_makes_list_unknown() {
    for kind in [LocaleUseKind::HostDefault, LocaleUseKind::Unknown] {
        let records = [
            constant(DE),
            locale_use(kind, NO_TEXT),
            constant(FR),
            locale_use(kind, NO_TEXT),
        ];
        assert_eq!(
            locales_of(&records),
            UsedLocales::Unknown(at(1)),
            "{kind:?}"
        );
    }
}

#[test]
fn constant_tags_are_sorted_and_unique() {
    let records = [FR, EN_US, DE, FR, EN_US].map(constant);
    assert_eq!(locales_of(&records), listed(&["de", "en-US", "fr"]));
}

#[test]
fn no_record_gives_empty_list_and_no_cause() {
    let expected = UsedFeatures {
        features: Vec::new(),
        causes: Vec::new(),
        locales: listed(&[]),
        starts_workers_from_unseen_code: true,
        names_bun_build: false,
        can_reach_test_runner: false,
        builtin_functions: Vec::new(),
    };
    assert_eq!(features_of(&[]), expected);
}

#[test]
fn test_runner_is_reached_by_any_use_and_by_unseen_code() {
    for kind in [
        FeatureUseKind::Named,
        FeatureUseKind::Unnamed,
        FeatureUseKind::NamedAtRunTime,
        FeatureUseKind::FoundByName,
    ] {
        let record = FeatureUseRecord {
            kind,
            ..use_of(Feature::Test)
        };
        assert!(features_of(&[record]).can_reach_test_runner, "{kind:?}");
        let by = |builtin: BuiltinId| FeatureUseRecord {
            builtin: builtin.to_wire(),
            ..record
        };
        let of_function = features_of(&[by(BuiltinId::BunJest)]);
        assert!(of_function.can_reach_test_runner, "{kind:?}");
        let of_class = features_of(&[by(BuiltinId::ExpectAddEqualityTesters)]);
        let is_named = matches!(kind, FeatureUseKind::Named | FeatureUseKind::FoundByName);
        assert_eq!(of_class.can_reach_test_runner, is_named, "{kind:?}");
    }
    assert!(!features_of(&[use_of(Feature::Fetch)]).can_reach_test_runner);
    for cause in [
        EngineCause::EvaluatesText,
        EngineCause::LoadsModuleByName,
        EngineCause::RunsMachineCode,
    ] {
        let unseen = [unseen_code(cause)];
        assert!(from_records(&[], &unseen, &[], &text_of).can_reach_test_runner);
    }
    let library = UnseenCodeRecord {
        builtin: BuiltinId::BunFfiDlopen.to_wire(),
        ..unseen_code(EngineCause::RunsMachineCode)
    };
    assert!(from_records(&[], &[library], &[], &text_of).can_reach_test_runner);
}

#[test]
fn bun_build_is_named_where_it_is_seen_asked_for_more_than_a_bundle() {
    let by = |builtin: BuiltinId, feature: Feature| FeatureUseRecord {
        builtin: builtin.to_wire(),
        ..use_of(feature)
    };
    let bundling = || by(BuiltinId::BunBuild, Feature::Bundler);
    let checking = || by(BuiltinId::BunBuild, Feature::Check);
    let of_kind = |kind: FeatureUseKind| FeatureUseRecord { kind, ..checking() };

    let asked = features_of(&[bundling(), checking()]);
    assert!(asked.names_bun_build);
    assert!(asked.uses(Feature::Bundler));
    assert!(asked.names(Feature::Check));
    assert!(!features_of(&[bundling()]).uses(Feature::Check));
    let inspected = features_of(&[use_of(Feature::Bundler), use_of(Feature::Check)]);
    assert!(!inspected.names_bun_build);
    assert!(inspected.names(Feature::Bundler));
    assert!(!inspected.uses(Feature::Check));

    assert!(!features_of(&[bundling()]).names_bun_build);
    for kind in [FeatureUseKind::Unnamed, FeatureUseKind::FoundByName] {
        let reached = features_of(&[bundling(), of_kind(kind)]);
        assert!(!reached.names_bun_build, "{kind:?}");
        assert!(!reached.uses(Feature::Check), "{kind:?}");
    }
    let serving = features_of(&[by(BuiltinId::BunServe, Feature::Bundler)]);
    assert!(serving.names(Feature::Bundler));
    assert!(!serving.names_bun_build);
}

#[test]
fn result_without_image_gives_default() {
    assert_eq!(used_features_of_result(b""), UsedFeatures::default());
}

#[test]
fn name_read_off_unknown_value_names_its_feature_and_not_bun_build() {
    let found_by_name = |feature: Feature| FeatureUseRecord {
        kind: FeatureUseKind::FoundByName,
        ..use_of(feature)
    };
    let building = FeatureUseRecord {
        builtin: BuiltinId::BunBuild.to_wire(),
        ..found_by_name(Feature::Bundler)
    };
    let used = features_of(&[building]);
    assert!(used.names(Feature::Bundler));
    assert!(!used.names_bun_build);
    for feature in features_retained_by_name().iter() {
        assert!(
            features_of(&[found_by_name(feature)]).names(feature),
            "{feature:?}"
        );
    }
}

#[test]
fn result_with_image_gives_its_records() {
    let evaluates_text = UnseenCode {
        cause: UnseenCodeCause::EvaluatesText,
        witness: at(0),
    };
    let expected = UsedFeatures {
        features: vec![used(Feature::RegExp, 0), used(Feature::Fetch, 1)],
        causes: vec![evaluates_text],
        locales: listed(&["de", "en-US"]),
        starts_workers_from_unseen_code: true,
        names_bun_build: false,
        can_reach_test_runner: true,
        builtin_functions: Vec::new(),
    };
    assert_eq!(used_features_of_result(b"image"), expected);
}
