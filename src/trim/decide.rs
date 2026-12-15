use bun_sort::SharedSort;
use std::collections::VecDeque;

use bun_removable_features::{EnteredFrom, Feature, FeatureSet, TrimFeature};

use bun_options_types::trim::TrimRequest;

use crate::model::{
    Decision, EdgeStrength, FeatureEdges, OptionRequirement, RetainReason, Retained, TrimInput,
    UnseenCodeCause, UsedFeatures,
};
use crate::settings::collect_requirements;

const ALWAYS_ENTERED: [Feature; 5] = [
    Feature::BundledRootCerts,
    Feature::Bunfig,
    Feature::CliOptions,
    Feature::CrashReport,
    Feature::Profilers,
];

// No program names them. Whatever verifies a certificate reads them, so each feature with an edge to them keeps them.
const RETAINED_BY_EVERY_EDGE: Feature = Feature::BundledRootCerts;
// Where it has no such edge, what reads them is in code that every executable keeps, or the edges are not known.
const VERIFIES_CERTIFICATES: Feature = Feature::HttpClient;

const ENGINE_FEATURES_OUTSIDE_LANGUAGE: [Feature; 3] =
    [Feature::WebAssembly, Feature::Inspector, Feature::Profilers];

// Megabytes of code and data. Evaluated text and computed keys don't keep them: the program has to name them or list them in `allow`.
const RETAINED_BY_NAME: [TrimFeature; 3] = [
    TrimFeature::Intl,
    TrimFeature::Temporal,
    TrimFeature::Webassembly,
];

// A megabyte too. Nobody comes by the test runner without naming `Bun.jest`, "bun:test", "bun:test/vitest" or "node:test": its classes hang under no name.
// The name `test` of `allow` and `remove` also covers `bun test`, which no program enters.
const TEST_RUNNER_RETAINED_BY_NAME: Feature = Feature::Test;

// A path that is computed at run time may name a data file on disk: JSON, TOML, text.
const LOADS_FILES_FROM_DISK: Feature = Feature::DataFileLoaders;

// What is made with the first is guarded by the second as well, where the trim table has no edge that says so.
pub const NEEDED_ALONG_WITH: [(Feature, Feature); 13] = [
    // The engine parses the JSON files itself.
    (LOADS_FILES_FROM_DISK, Feature::JsonParse),
    // What names a module at run time may name one that has to be looked for.
    (LOADS_FILES_FROM_DISK, Feature::FileResolution),
    (Feature::RuntimeTranspiler, Feature::FileResolution),
    (Feature::Interpreter, Feature::FileResolution),
    (Feature::Plugin, Feature::FileResolution),
    (Feature::Test, Feature::FileResolution),
    // A module that was missing when the program was built is looked for when it runs, and the resolver makes the error.
    (Feature::ModuleFailureOperations, Feature::FileResolution),
    // What runs from its text calls functions that the compiler has not seen it call.
    (Feature::Interpreter, Feature::BuiltinFunctions),
    (Feature::BuiltinSourceText, Feature::BuiltinFunctions),
    // These hand out a Date.
    (Feature::Cookie, Feature::Date),
    (Feature::Cron, Feature::Date),
    (Feature::S3Client, Feature::Date),
    (Feature::Test, Feature::Date),
];

// It may also name a file with code, which is transpiled and interpreted. Of Bun's APIs such a file finds what the program uses, like evaluated text.
const RUNS_FILES_FROM_DISK: [Feature; 4] = [
    LOADS_FILES_FROM_DISK,
    Feature::RuntimeTranspiler,
    Feature::Interpreter,
    Feature::BuiltinSourceText,
];

pub(crate) const STARTS_WORKERS: Feature = Feature::WorkerConstructor;

// How a Worker talks to the thread that started it. The code of that thread names none of it.
const ENTERED_BY_EACH_WORKER: [Feature; 3] = [
    Feature::PostMessage,
    Feature::MessageChannel,
    Feature::StructuredClone,
];

// A realm that the program creates holds nothing compiled: it runs the built-in modules from their text.
pub(crate) const CREATES_REALMS: Feature = Feature::ShadowRealm;
const RUNS_BUILTIN_MODULES_FROM_TEXT: Feature = Feature::RuntimeTranspiler;

// `Bun.build` checks types, compiles ahead of time, and copies this executable's runtime into the executables it writes.
const ENTERED_BY_BUNDLER: [Feature; 4] = [
    Feature::Check,
    Feature::AotCompiler,
    Feature::ImageCompiler,
    Feature::Jit,
];

// A compiled program has the options of its build. `BUN_JSC_useDecimal` counts where its executable acts as Bun, and in a copy of its runtime with a program that is not compiled.
const LET_A_VARIABLE_ADD_DECIMAL: [Feature; 2] = [Feature::Tools, Feature::Jit];

struct RetainedFeatures {
    set: FeatureSet,
    reasons: Vec<Retained>,
}

impl RetainedFeatures {
    fn insert(&mut self, feature: Feature, reason: RetainReason) -> bool {
        if self.set.contains(feature) {
            return false;
        }
        self.set.insert(feature);
        self.reasons.push(Retained { feature, reason });
        true
    }

    fn insert_set(&mut self, features: &FeatureSet, reason: RetainReason) {
        for feature in features.iter() {
            self.insert(feature, reason);
        }
    }
}

pub fn decide(input: &TrimInput<'_>, edges: &FeatureEdges) -> Decision {
    let request = input.request;
    let requirements = collect_requirements(input.settings);
    let removed = features_that_request_removes(request);
    let mut retained = compute_seed(input, &requirements, edges);
    retain_what_allowed_builtins_need(&mut retained, edges);
    if !request.removes_unused {
        retain_all_a_program_can_enter(&mut retained, input);
    }
    close(&mut retained, edges, &removed);
    retain_what_its_executables_enter(&mut retained, &removed);
    close(&mut retained, edges, &removed);
    retain_decimal_where_a_variable_counts(&mut retained, &removed);
    close(&mut retained, edges, &removed);

    let mut unretained = FeatureSet::EMPTY;
    if request.removes_unused || input.is_program_compiled() {
        unretained = FeatureSet::all();
        unretained.subtract(&retained.set);
    }
    let mut unused = unretained;
    for &feature in &request.remove_internal {
        unused.insert(feature);
    }
    // What the request names goes, whoever uses it and whatever needs it.
    let mut requested = FeatureSet::EMPTY;
    for &name in &request.remove {
        for feature in name.features().iter() {
            requested.insert(feature);
            unused.insert(feature);
        }
    }

    let mut present = FeatureSet::all();
    present.subtract(&unused);

    Decision {
        unused,
        requested,
        unretained,
        retained: collect_retained(&present, retained.reasons),
        requirements,
    }
}

fn features_that_request_removes(request: &TrimRequest) -> FeatureSet {
    let mut removed = FeatureSet::from_features(&request.remove_internal);
    for name in &request.remove {
        removed.union_with(&name.features());
    }
    removed
}

fn compute_seed(
    input: &TrimInput<'_>,
    requirements: &[OptionRequirement],
    edges: &FeatureEdges,
) -> RetainedFeatures {
    let mut seed = RetainedFeatures {
        set: FeatureSet::EMPTY,
        reasons: Vec::new(),
    };
    // The first reason a feature gets stays, so this order is the priority of reasons.
    for &name in &input.request.allow {
        seed.insert_set(&name.features(), RetainReason::Allowed(name));
    }
    for used in &input.used.features {
        seed.insert(used.feature, RetainReason::Used(used.witness));
    }
    if input.used.names(CREATES_REALMS) {
        let reason = RetainReason::NeededBy {
            feature: CREATES_REALMS,
            strength: EdgeStrength::RecoverableGuard,
        };
        seed.insert(RUNS_BUILTIN_MODULES_FROM_TEXT, reason);
    }
    // Such a Worker runs its code like a file that is loaded by a computed path.
    if input.used.can_start_worker_from_unseen_code() {
        let reason = RetainReason::NeededBy {
            feature: STARTS_WORKERS,
            strength: EdgeStrength::RecoverableGuard,
        };
        let features = features_reachable_by(UnseenCodeCause::LoadsCodeByName);
        seed.insert_set(&features, reason);
        seed.insert_set(&FeatureSet::from_features(&ENTERED_BY_EACH_WORKER), reason);
    }
    for (index, option) in requirements.iter().enumerate() {
        let features = option.requirement.required_features();
        seed.insert_set(&features, RetainReason::RequiredByOption(index));
    }
    let edges_retain_certificates =
        (edges.leaving(VERIFIES_CERTIFICATES).iter()).any(|edge| edge.to == RETAINED_BY_EVERY_EDGE);
    for feature in ALWAYS_ENTERED {
        if feature != RETAINED_BY_EVERY_EDGE || !edges_retain_certificates {
            seed.insert(feature, RetainReason::AlwaysEntered);
        }
    }
    for (index, unseen) in input.used.causes.iter().enumerate() {
        let features = features_reachable_by(unseen.cause);
        seed.insert_set(&features, RetainReason::ReachableByUnseenCode(index));
    }
    seed
}

// The request allows a feature for code that the compiler does not see. That code names no built-in, so no use keeps what the built-ins of the feature need.
fn retain_what_allowed_builtins_need(retained: &mut RetainedFeatures, edges: &FeatureEdges) {
    for &(feature, needed) in &edges.needs_of_builtins {
        let is_allowed = retained
            .reasons
            .iter()
            .any(|kept| kept.feature == feature && matches!(kept.reason, RetainReason::Allowed(_)));
        if is_allowed {
            let reason = RetainReason::NeededBy {
                feature,
                strength: EdgeStrength::AbortingGuard,
            };
            retained.insert(needed, reason);
        }
    }
}

// Evaluated text, a name from run time and code from outside find `Bun.build`, and it bundles for them. `Bun.serve` bundles for its `app`.
// What else it enters stays for a program whose code names it and may ask it for more than a bundle (`UsedFeatures::names_bun_build`).
fn may_enter_all_of_bundler(input: &TrimInput<'_>) -> bool {
    let allows_bundler = |name: &TrimFeature| name.features().contains(Feature::Bundler);
    input.used.names_bun_build
        || input.used.has_cause(UnseenCodeCause::ReportMissing)
        || input.used.has_cause(UnseenCodeCause::FlowResultDisabled)
        || input.request.allow.iter().any(allows_bundler)
}

fn can_enter_test_runner(used: &UsedFeatures) -> bool {
    used.can_reach_test_runner
        || used.uses(CREATES_REALMS)
        || used.can_start_worker_from_unseen_code()
}

fn retain_what_its_executables_enter(retained: &mut RetainedFeatures, removed: &FeatureSet) {
    if retained.set.contains(Feature::AotCompiler) && !removed.contains(Feature::AotCompiler) {
        let reason = RetainReason::NeededBy {
            feature: Feature::AotCompiler,
            strength: EdgeStrength::RecoverableGuard,
        };
        retained.insert_set(
            &Feature::all_entered_from(EnteredFrom::CompiledCode),
            reason,
        );
    }
}

fn retain_decimal_where_a_variable_counts(retained: &mut RetainedFeatures, removed: &FeatureSet) {
    for feature in LET_A_VARIABLE_ADD_DECIMAL {
        if retained.set.contains(feature) && !removed.contains(feature) {
            let reason = RetainReason::NeededBy {
                feature,
                strength: EdgeStrength::RecoverableGuard,
            };
            retained.insert(Feature::Decimal, reason);
        }
    }
}

fn retain_all_a_program_can_enter(retained: &mut RetainedFeatures, input: &TrimInput<'_>) {
    let builds_executables =
        retained.set.contains(Feature::Bundler) && may_enter_all_of_bundler(input);
    if builds_executables {
        let reason = RetainReason::NeededBy {
            feature: Feature::Bundler,
            strength: EdgeStrength::RecoverableGuard,
        };
        for feature in ENTERED_BY_BUNDLER {
            retained.insert(feature, reason);
        }
    }
    let mut features = FeatureSet::all();
    features.subtract(&Feature::all_outside_compiled_programs());
    // The image lists all of it that the program can enter, and those uses are kept already. A template gets its program later.
    if !input.request.is_template {
        features.subtract(&Feature::all_entered_from(EnteredFrom::CompiledCode));
        features.subtract(&FeatureSet::from_features(&[Feature::Decimal]));
        if !builds_executables && !can_enter_test_runner(input.used) {
            features.subtract(&FeatureSet::from_features(&[Feature::Test]));
        }
    }
    retained.insert_set(&features, RetainReason::NotRequested);
}

pub fn features_retained_by_name() -> FeatureSet {
    let mut features = FeatureSet::EMPTY;
    for name in RETAINED_BY_NAME {
        features.union_with(&name.features());
    }
    features.insert(TEST_RUNNER_RETAINED_BY_NAME);
    features
}

fn features_reachable_by(cause: UnseenCodeCause) -> FeatureSet {
    let program_features = Feature::all_entered_from(EnteredFrom::Program);
    match cause {
        UnseenCodeCause::ProgramNotCompiled => {
            let mut features = program_features;
            features.insert(Feature::Jit);
            features.insert(Feature::Decimal);
            features
        }
        // Nothing says what the image lists either.
        UnseenCodeCause::ReportMissing => {
            let mut features = program_features;
            features.union_with(&Feature::all_entered_from(EnteredFrom::CompiledCode));
            features
        }
        UnseenCodeCause::FlowResultDisabled => program_features,
        UnseenCodeCause::EvaluatesText => features_reachable_by_text(),
        UnseenCodeCause::ImportsUncompiledCode => program_features,
        UnseenCodeCause::LoadsModuleByName => FeatureSet::from_features(&[LOADS_FILES_FROM_DISK]),
        UnseenCodeCause::LoadsCodeByName => {
            let mut features = features_reachable_by_text();
            features.union_with(&FeatureSet::from_features(&RUNS_FILES_FROM_DISK));
            features
        }
        UnseenCodeCause::RunsUnseenCode | UnseenCodeCause::RunsMachineCode => {
            let mut features = features_reachable_by_text();
            features.insert(Feature::NativeAddons);
            features
        }
        UnseenCodeCause::OptionAdmitsCode => program_features,
    }
}

fn features_reachable_by_text() -> FeatureSet {
    let mut features = language_features();
    features.subtract(&features_retained_by_name());
    features
}

fn language_features() -> FeatureSet {
    let mut features: FeatureSet = Feature::all_entered_from(EnteredFrom::Program)
        .iter()
        .filter(|feature| feature.is_engine())
        .collect();
    features.subtract(&FeatureSet::from_features(
        &ENGINE_FEATURES_OUTSIDE_LANGUAGE,
    ));
    features
}

// A feature that is removed by request needs nothing: its code is gone.
fn close(retained: &mut RetainedFeatures, edges: &FeatureEdges, removed: &FeatureSet) {
    let mut worklist: VecDeque<Feature> = retained.set.iter().collect();
    while let Some(feature) = worklist.pop_front() {
        if removed.contains(feature) {
            continue;
        }
        for edge in edges.leaving(feature) {
            if !edge.is_followed && edge.to != RETAINED_BY_EVERY_EDGE {
                continue;
            }
            let reason = RetainReason::NeededBy {
                feature,
                strength: edge.strength,
            };
            if retained.insert(edge.to, reason) {
                worklist.push_back(edge.to);
            }
        }
        for (_, needed) in NEEDED_ALONG_WITH
            .iter()
            .filter(|(first, _)| *first == feature)
        {
            let reason = RetainReason::NeededBy {
                feature,
                strength: EdgeStrength::AbortingGuard,
            };
            if retained.insert(*needed, reason) {
                worklist.push_back(*needed);
            }
        }
    }
}

fn collect_retained(present: &FeatureSet, mut reasons: Vec<Retained>) -> Vec<Retained> {
    reasons.shared_sort_by_key(|retained| retained.feature);
    let reason_of = |feature: Feature| match reasons
        .binary_search_by_key(&feature, |retained| retained.feature)
    {
        Ok(position) => reasons[position].reason,
        Err(_) => RetainReason::NotRequested,
    };
    present
        .iter()
        .map(|feature| Retained {
            feature,
            reason: reason_of(feature),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use bun_removable_features::{Removal, RuntimeRequirement, features_running_uncompiled_code};

    use super::*;
    use crate::model::EdgeStrength::{self, AbortingGuard, RecoverableGuard, Reference};
    use crate::model::{ExecutableSettings, FeatureEdge, UnseenCode, UsedFeature, WitnessIndex};

    const OPTION_LABEL: &[u8] = b"--option";

    fn edges(list: &[(Feature, Feature, EdgeStrength, bool)]) -> FeatureEdges {
        let edges = list
            .iter()
            .map(|&(from, to, strength, is_followed)| FeatureEdge {
                from,
                to,
                strength,
                is_followed,
            });
        FeatureEdges::new(edges.collect())
    }

    fn references(pairs: &[(Feature, Feature)]) -> FeatureEdges {
        let list: Vec<_> = pairs
            .iter()
            .map(|&(from, to)| (from, to, Reference, true))
            .collect();
        edges(&list)
    }

    fn using(features: &[Feature]) -> UsedFeatures {
        UsedFeatures::from_features(features)
    }

    fn removing_unused() -> TrimRequest {
        TrimRequest {
            removes_unused: true,
            ..TrimRequest::default()
        }
    }

    fn decide_with_edges(
        used: &UsedFeatures,
        request: &TrimRequest,
        edges: &FeatureEdges,
    ) -> Decision {
        let input = TrimInput {
            used,
            settings: &ExecutableSettings::default(),
            request,
        };
        decide(&input, edges)
    }

    fn decide_request(used: &UsedFeatures, request: &TrimRequest) -> Decision {
        decide_with_edges(used, request, &FeatureEdges::default())
    }

    fn decide_with_option(requirement: RuntimeRequirement, request: &TrimRequest) -> Decision {
        let option = OptionRequirement {
            requirement,
            label: Box::from(OPTION_LABEL),
        };
        let settings = ExecutableSettings {
            exec_argv: vec![option],
            ..ExecutableSettings::default()
        };
        let input = TrimInput {
            used: &using(&[]),
            settings: &settings,
            request,
        };
        decide(&input, &FeatureEdges::default())
    }

    #[test]
    fn removes_everything_when_nothing_is_used() {
        let decision = decide_request(&using(&[]), &removing_unused());
        let always_entered = FeatureSet::from_features(&ALWAYS_ENTERED);
        let mut expected = FeatureSet::all();
        expected.subtract(&always_entered);
        assert_eq!(decision.unused, expected);

        let retained: FeatureSet = decision
            .retained
            .iter()
            .map(|retained| retained.feature)
            .collect();
        assert_eq!(retained, always_entered);
        for retained in &decision.retained {
            assert_eq!(retained.reason, RetainReason::AlwaysEntered);
        }
    }

    #[test]
    fn used_feature_retains_requirements_transitively() {
        let [first, second, third] = [Feature::ALL[0], Feature::ALL[1], Feature::ALL[2]];
        let requirements = references(&[(first, second), (second, third)]);
        let decision = decide_with_edges(&using(&[first]), &removing_unused(), &requirements);
        for feature in [first, second, third] {
            assert!(!decision.unused.contains(feature));
        }
        assert!(!decision.unused.is_empty());
        assert_eq!(
            decision.reason_of(third),
            Some(RetainReason::NeededBy {
                feature: second,
                strength: Reference,
            })
        );
    }

    #[test]
    fn root_certificates_stay_with_each_feature_that_has_an_edge_to_them() {
        let certificates = Feature::BundledRootCerts;
        let readers = edges(&[
            (Feature::HttpClient, certificates, RecoverableGuard, false),
            (Feature::Tls, certificates, RecoverableGuard, false),
            (Feature::Tls, Feature::HotReload, RecoverableGuard, false),
        ]);
        for feature in [Feature::HttpClient, Feature::Tls] {
            let decision = decide_with_edges(&using(&[feature]), &removing_unused(), &readers);
            assert_eq!(
                decision.reason_of(certificates),
                Some(RetainReason::NeededBy {
                    feature,
                    strength: RecoverableGuard,
                })
            );
            assert!(decision.unused.contains(Feature::HotReload));
        }
        let decision = decide_with_edges(&using(&[Feature::Glob]), &removing_unused(), &readers);
        assert_eq!(decision.removal_of(certificates), Removal::Unused);

        let request = TrimRequest {
            remove: vec![TrimFeature::BundledRootCerts],
            ..removing_unused()
        };
        let decision = decide_with_edges(&using(&[Feature::Tls]), &request, &readers);
        assert_eq!(decision.removal_of(certificates), Removal::Requested);
    }

    #[test]
    fn root_certificates_always_stay_where_the_http_client_has_no_edge_to_them() {
        let certificates = Feature::BundledRootCerts;
        let readers = edges(&[(Feature::Tls, certificates, RecoverableGuard, false)]);
        let decision =
            decide_with_edges(&using(&[Feature::HttpClient]), &removing_unused(), &readers);
        assert_eq!(
            decision.reason_of(certificates),
            Some(RetainReason::AlwaysEntered)
        );
    }

    #[test]
    fn close_terminates_on_cycle() {
        let [first, second] = [Feature::RegExp, Feature::DataView];
        let mut retained = RetainedFeatures {
            set: FeatureSet::EMPTY,
            reasons: Vec::new(),
        };
        retained.insert(first, RetainReason::AlwaysEntered);
        close(
            &mut retained,
            &references(&[(first, second), (second, first)]),
            &FeatureSet::EMPTY,
        );
        assert_eq!(retained.set, FeatureSet::from_features(&[first, second]));
        assert_eq!(retained.reasons.len(), 2);
    }

    const CAUSES_OPENING_WHOLE_RUNTIME: [UnseenCodeCause; 5] = [
        UnseenCodeCause::ProgramNotCompiled,
        UnseenCodeCause::ReportMissing,
        UnseenCodeCause::FlowResultDisabled,
        UnseenCodeCause::ImportsUncompiledCode,
        UnseenCodeCause::OptionAdmitsCode,
    ];

    #[test]
    fn cause_opening_whole_runtime_retains_program_features() {
        for cause in CAUSES_OPENING_WHOLE_RUNTIME {
            let used = UsedFeatures::with_cause(cause);
            let decision = decide_request(&used, &removing_unused());
            for &feature in Feature::ALL {
                let is_removed = decision.unused.contains(feature);
                match feature.entered_from() {
                    EnteredFrom::Program => assert!(!is_removed, "{cause:?} {feature:?}"),
                    EnteredFrom::CommandLine => assert!(is_removed, "{cause:?} {feature:?}"),
                    EnteredFrom::CompiledCode => assert_eq!(
                        is_removed,
                        cause != UnseenCodeCause::ReportMissing,
                        "{cause:?} {feature:?}"
                    ),
                    EnteredFrom::Startup => {}
                }
            }
            assert_eq!(
                decision.reason_of(Feature::Sql),
                Some(RetainReason::ReachableByUnseenCode(0)),
                "{cause:?}"
            );
        }
    }

    #[test]
    fn no_cause_retains_command_line_feature() {
        for cause in UnseenCodeCause::ALL {
            let used = UsedFeatures::with_cause(cause);
            let decision = decide_request(&used, &removing_unused());
            let command_line = Feature::all_entered_from(EnteredFrom::CommandLine);
            assert!(command_line.is_subset_of(&decision.unused), "{cause:?}");
        }
    }

    #[test]
    fn native_code_from_outside_retains_what_text_does_and_addons() {
        let text = UsedFeatures::with_cause(UnseenCodeCause::EvaluatesText);
        let mut expected = decide_request(&text, &removing_unused()).unused;
        assert!(expected.contains(Feature::NativeAddons));
        expected.subtract(&FeatureSet::from_features(&[Feature::NativeAddons]));

        let addon = UsedFeatures::with_cause(UnseenCodeCause::RunsMachineCode);
        assert_eq!(decide_request(&addon, &removing_unused()).unused, expected);
    }

    #[test]
    fn analysis_that_is_disabled_retains_whole_language() {
        let text = UsedFeatures::with_cause(UnseenCodeCause::EvaluatesText);
        let text = decide_request(&text, &removing_unused()).unused;
        let gave_up = UsedFeatures::with_cause(UnseenCodeCause::FlowResultDisabled);
        let gave_up = decide_request(&gave_up, &removing_unused()).unused;
        assert!(gave_up.is_subset_of(&text));
        for feature in [Feature::IntlCollation, Feature::Temporal] {
            assert!(text.contains(feature), "{feature:?}");
            assert!(!gave_up.contains(feature), "{feature:?}");
        }
    }

    #[test]
    fn evaluated_text_retains_language() {
        let used = UsedFeatures::with_cause(UnseenCodeCause::EvaluatesText);
        let decision = decide_request(&used, &removing_unused());
        for feature in [
            Feature::Interpreter,
            Feature::BuiltinSourceText,
            Feature::RegExp,
            Feature::StringNormalize,
            Feature::DataView,
        ] {
            assert_eq!(
                decision.reason_of(feature),
                Some(RetainReason::ReachableByUnseenCode(0)),
                "{feature:?}"
            );
        }
        let kept_of_host = FeatureSet::from_features(&ALWAYS_ENTERED);
        for &feature in Feature::ALL {
            let is_needed = NEEDED_ALONG_WITH
                .iter()
                .any(|&(_, needed)| needed == feature);
            if !feature.is_engine() && !kept_of_host.contains(feature) && !is_needed {
                assert!(decision.unused.contains(feature), "{feature:?}");
            }
        }
        for feature in [Feature::WebAssembly, Feature::Inspector, Feature::Jit] {
            assert!(decision.unused.contains(feature), "{feature:?}");
        }
    }

    #[test]
    fn only_cause_opening_whole_runtime_retains_what_has_to_be_named() {
        let only_when_named = features_retained_by_name();
        for feature in [
            Feature::IntlCollation,
            Feature::IntlSegmenter,
            Feature::IntlLocale,
            Feature::Temporal,
            Feature::WebAssembly,
            Feature::Test,
        ] {
            assert!(only_when_named.contains(feature), "{feature:?}");
        }
        for cause in UnseenCodeCause::ALL {
            let used = UsedFeatures::with_cause(cause);
            let decision = decide_request(&used, &removing_unused());
            if CAUSES_OPENING_WHOLE_RUNTIME.contains(&cause) {
                assert!(!decision.unused.intersects(&only_when_named), "{cause:?}");
            } else {
                assert!(only_when_named.is_subset_of(&decision.unused), "{cause:?}");
            }
        }
    }

    #[test]
    fn evaluated_text_keeps_what_is_allowed_by_name() {
        let request = TrimRequest {
            allow: vec![TrimFeature::Temporal],
            ..removing_unused()
        };
        let used = UsedFeatures::with_cause(UnseenCodeCause::EvaluatesText);
        let decision = decide_request(&used, &request);
        assert_eq!(
            decision.reason_of(Feature::Temporal),
            Some(RetainReason::Allowed(TrimFeature::Temporal))
        );
        assert!(decision.unused.contains(Feature::IntlCollation));
    }

    #[test]
    fn evaluated_text_keeps_what_program_uses() {
        let used = UsedFeatures {
            causes: vec![UnseenCode {
                cause: UnseenCodeCause::EvaluatesText,
                witness: None,
            }],
            ..using(&[Feature::Sql, Feature::WebAssembly])
        };
        let decision = decide_request(&used, &removing_unused());
        for feature in [Feature::Sql, Feature::WebAssembly] {
            assert_eq!(
                decision.reason_of(feature),
                Some(RetainReason::Used(None)),
                "{feature:?}"
            );
        }
        assert!(decision.unused.contains(Feature::Glob));
    }

    #[test]
    fn dynamic_import_keeps_what_is_used_and_what_loads_files_from_disk() {
        let used = UsedFeatures {
            causes: vec![UnseenCode {
                cause: UnseenCodeCause::LoadsModuleByName,
                witness: None,
            }],
            ..using(&[Feature::Sql])
        };
        let by_name = decide_request(&used, &removing_unused());
        let used = using(&[Feature::Sql, Feature::DataFileLoaders]);
        let expected = decide_request(&used, &removing_unused()).unused;
        assert_eq!(by_name.unused, expected);
        assert!(!by_name.unused.contains(Feature::DataFileLoaders));
        assert!(!by_name.unused.contains(Feature::JsonParse));
        assert!(by_name.unused.contains(Feature::RuntimeTranspiler));
        assert!(by_name.unused.contains(Feature::Interpreter));
    }

    #[test]
    fn worker_of_unseen_code_keeps_what_runs_it() {
        let unseen = using(&[Feature::WorkerConstructor]);
        let unused = decide_request(&unseen, &removing_unused()).unused;
        for feature in features_running_uncompiled_code().iter() {
            assert!(!unused.contains(feature), "{feature:?}");
        }
        for feature in ENTERED_BY_EACH_WORKER {
            assert!(!unused.contains(feature), "{feature:?}");
        }
        assert!(!unused.contains(Feature::RegExp));
        // Of Bun's APIs it finds what the program uses.
        assert!(unused.contains(Feature::Sql));
        assert!(unused.contains(Feature::IntlCollation));
    }

    #[test]
    fn program_that_starts_no_worker_of_unseen_code_keeps_nothing_for_one() {
        let compiled = UsedFeatures {
            starts_workers_from_unseen_code: false,
            ..using(&[Feature::WorkerConstructor])
        };
        for used in [compiled, using(&[Feature::Sql])] {
            let unused = decide_request(&used, &removing_unused()).unused;
            for feature in features_running_uncompiled_code().iter() {
                assert!(unused.contains(feature), "{feature:?}");
            }
            assert!(unused.contains(Feature::PostMessage));
        }
    }

    #[test]
    fn dynamic_import_of_code_keeps_what_transpiles_and_interprets_a_file() {
        let used = UsedFeatures {
            causes: vec![UnseenCode {
                cause: UnseenCodeCause::LoadsCodeByName,
                witness: None,
            }],
            ..using(&[Feature::Sql])
        };
        let unused = decide_request(&used, &removing_unused()).unused;
        for feature in RUNS_FILES_FROM_DISK {
            assert!(!unused.contains(feature), "{feature:?}");
        }
        assert!(!unused.contains(Feature::Sql));
        assert!(unused.contains(Feature::Valkey));
        assert!(unused.contains(Feature::Jit));
    }

    #[test]
    fn only_not_compiled_retains_jit() {
        for cause in UnseenCodeCause::ALL {
            let used = UsedFeatures::with_cause(cause);
            let decision = decide_request(&used, &removing_unused());
            assert_eq!(
                !decision.unused.contains(Feature::Jit),
                cause == UnseenCodeCause::ProgramNotCompiled,
                "{cause:?}"
            );
        }
    }

    #[test]
    fn no_cause_removes_interpreter() {
        let interpreter = TrimFeature::Interpreter.features();
        let used = using(&[Feature::Sql]);
        let closed = decide_request(&used, &removing_unused());
        assert!(interpreter.is_subset_of(&closed.unused));

        let evaluating_text = UsedFeatures::with_cause(UnseenCodeCause::EvaluatesText);
        let open = decide_request(&evaluating_text, &removing_unused());
        assert!(!open.unused.contains(Feature::Interpreter));
        assert!(!open.unused.contains(Feature::BuiltinSourceText));

        let admitting_code = UsedFeatures::with_cause(UnseenCodeCause::OptionAdmitsCode);
        let whole = decide_request(&admitting_code, &removing_unused());
        assert!(!interpreter.intersects(&whole.unused));

        let requirement = references(&[(Feature::Sql, Feature::Interpreter)]);
        let needed = decide_with_edges(&used, &removing_unused(), &requirement);
        assert!(!needed.unused.contains(Feature::Interpreter));
    }

    #[test]
    fn unfollowed_guard_is_not_closed_over() {
        for strength in [AbortingGuard, RecoverableGuard] {
            let guard = edges(&[(Feature::BunFile, Feature::S3Client, strength, false)]);
            let decision =
                decide_with_edges(&using(&[Feature::BunFile]), &removing_unused(), &guard);
            assert!(!decision.unused.contains(Feature::BunFile), "{strength:?}");
            assert!(decision.unused.contains(Feature::S3Client), "{strength:?}");
        }
    }

    #[test]
    fn followed_guard_is_closed_over() {
        for strength in [AbortingGuard, RecoverableGuard] {
            let guard = edges(&[(Feature::BunFile, Feature::S3Client, strength, true)]);
            let decision =
                decide_with_edges(&using(&[Feature::BunFile]), &removing_unused(), &guard);
            assert_eq!(
                decision.reason_of(Feature::S3Client),
                Some(RetainReason::NeededBy {
                    feature: Feature::BunFile,
                    strength,
                })
            );
        }
    }

    #[test]
    fn allowed_name_retains_its_features_and_what_they_need() {
        let requirement = references(&[(Feature::Sqlite, Feature::Glob)]);
        let request = TrimRequest {
            allow: vec![TrimFeature::Sqlite],
            ..removing_unused()
        };
        let decision = decide_with_edges(&using(&[]), &request, &requirement);
        let allowed = TrimFeature::Sqlite.features();
        assert!(allowed.len() > 1);
        for feature in allowed.iter() {
            assert_eq!(
                decision.reason_of(feature),
                Some(RetainReason::Allowed(TrimFeature::Sqlite)),
                "{feature:?}"
            );
        }
        assert_eq!(
            decision.reason_of(Feature::Glob),
            Some(RetainReason::NeededBy {
                feature: Feature::Sqlite,
                strength: Reference,
            })
        );
        assert!(decision.unused.contains(Feature::Sql));
    }

    #[test]
    fn allowed_name_alone_removes_nothing() {
        let request = TrimRequest {
            allow: vec![TrimFeature::Sqlite],
            ..TrimRequest::default()
        };
        let not_compiled = UsedFeatures::with_cause(UnseenCodeCause::ProgramNotCompiled);
        assert!(decide_request(&not_compiled, &request).unused.is_empty());
    }

    #[test]
    fn compiled_program_leaves_out_command_line_and_jit() {
        let outside = Feature::all_outside_compiled_programs();
        for cause in UnseenCodeCause::ALL {
            let used = UsedFeatures::with_cause(cause);
            let decision = decide_request(&used, &TrimRequest::default());
            let keeps_compilers = matches!(
                cause,
                UnseenCodeCause::ReportMissing | UnseenCodeCause::FlowResultDisabled
            );
            for &feature in Feature::ALL {
                let is_expected = match cause {
                    UnseenCodeCause::ProgramNotCompiled => false,
                    _ if feature.entered_from() == EnteredFrom::CompiledCode => !keeps_compilers,
                    _ if feature == Feature::Decimal => !keeps_compilers,
                    _ => {
                        outside.contains(feature)
                            && !(keeps_compilers && ENTERED_BY_BUNDLER.contains(&feature))
                    }
                };
                assert_eq!(
                    decision.unused.contains(feature),
                    is_expected,
                    "{cause:?} {feature:?}"
                );
            }
        }
        assert_eq!(
            decide_request(&using(&[Feature::Sql]), &TrimRequest::default()).unused,
            Feature::all_that_leave_unasked()
        );
    }

    #[test]
    fn what_compiled_code_enters_stays_where_the_image_lists_it() {
        let used = using(&[Feature::MapAndSetOperations]);
        for request in [TrimRequest::default(), removing_unused()] {
            let decision = decide_request(&used, &request);
            assert!(!decision.unused.contains(Feature::MapAndSetOperations));
            assert!(decision.unused.contains(Feature::ProxyOperations));
        }
        let template = TrimRequest {
            is_template: true,
            ..TrimRequest::default()
        };
        assert_eq!(
            decide_request(&used, &template).unused,
            Feature::all_outside_compiled_programs()
        );
    }

    #[test]
    fn decimal_stays_where_something_can_turn_it_on() {
        let keeps = |decision: Decision| !decision.unused.contains(Feature::Decimal);
        let not_compiled = UsedFeatures::with_cause(UnseenCodeCause::ProgramNotCompiled);
        let evaluating = UsedFeatures::with_cause(UnseenCodeCause::EvaluatesText);
        for request in [TrimRequest::default(), removing_unused()] {
            assert!(!keeps(decide_request(&using(&[]), &request)));
            assert!(!keeps(decide_request(&evaluating, &request)));
            assert_eq!(
                decide_request(&not_compiled, &request).reason_of(Feature::Decimal),
                Some(RetainReason::ReachableByUnseenCode(0))
            );
            for feature in [Feature::Decimal, Feature::Tools] {
                let option = RuntimeRequirement::Feature(feature);
                assert!(keeps(decide_with_option(option, &request)), "{feature:?}");
            }
        }
        for (name, is_kept) in [
            (TrimFeature::Cli, true),
            (TrimFeature::Jit, true),
            (TrimFeature::Aot, false),
            (TrimFeature::Test, false),
        ] {
            let allowing = TrimRequest {
                allow: vec![name],
                ..removing_unused()
            };
            let decision = decide_request(&using(&[]), &allowing);
            assert_eq!(keeps(decision), is_kept, "{name:?}");
        }
        let template = TrimRequest {
            is_template: true,
            ..TrimRequest::default()
        };
        assert!(keeps(decide_request(&using(&[]), &template)));
        let building = using(&[Feature::Bundler]);
        assert!(keeps(decide_request(&building, &TrimRequest::default())));
        for (used, is_kept) in [(Feature::Jit, true), (Feature::Check, false)] {
            let building = using(&[Feature::Bundler, used]);
            let decision = decide_request(&building, &removing_unused());
            assert_eq!(keeps(decision), is_kept, "{used:?}");
        }
        for without_jit in [
            TrimRequest {
                remove: vec![TrimFeature::Jit],
                ..TrimRequest::default()
            },
            TrimRequest {
                remove_internal: vec![Feature::Jit],
                ..TrimRequest::default()
            },
        ] {
            assert!(!keeps(decide_request(&building, &without_jit)));
            assert!(keeps(decide_request(&not_compiled, &without_jit)));
        }
        let compiling = using(&[Feature::AotCompiler]);
        let family_needs_jit = references(&[(Feature::ArithmeticOperations, Feature::Jit)]);
        assert!(keeps(decide_with_edges(
            &compiling,
            &removing_unused(),
            &family_needs_jit
        )));
    }

    #[test]
    fn test_runner_stays_where_program_can_reach_it() {
        let keeps = |used: &UsedFeatures, request: &TrimRequest| {
            !decide_request(used, request).unused.contains(Feature::Test)
        };
        let whole = TrimRequest::default();
        assert!(!keeps(&using(&[Feature::Sql]), &whole));
        let reaching = UsedFeatures {
            can_reach_test_runner: true,
            ..using(&[Feature::Sql])
        };
        assert!(keeps(&reaching, &whole));
        assert!(!keeps(&reaching, &removing_unused()));
        for feature in [
            Feature::Test,
            Feature::ShadowRealm,
            Feature::WorkerConstructor,
            Feature::Bundler,
        ] {
            assert!(keeps(&using(&[feature]), &whole), "{feature:?}");
        }
        let mut bundling = using(&[Feature::Bundler]);
        bundling.names_bun_build = false;
        assert!(!keeps(&bundling, &whole));
        let compiled = UsedFeatures {
            starts_workers_from_unseen_code: false,
            ..using(&[Feature::WorkerConstructor])
        };
        assert!(!keeps(&compiled, &whole));
        for cause in UnseenCodeCause::ALL {
            assert!(keeps(&UsedFeatures::with_cause(cause), &whole), "{cause:?}");
        }
        for request in [
            TrimRequest {
                is_template: true,
                ..TrimRequest::default()
            },
            TrimRequest {
                allow: vec![TrimFeature::Test],
                ..TrimRequest::default()
            },
        ] {
            assert!(keeps(&using(&[Feature::Sql]), &request));
        }
        let option = decide_with_option(RuntimeRequirement::RuntimeCode, &whole);
        assert!(!option.unused.contains(Feature::Test));
    }

    #[test]
    fn program_that_bundles_keeps_compilers_unless_trimmed() {
        let used = using(&[Feature::Bundler]);
        let decision = decide_request(&used, &TrimRequest::default());
        for feature in ENTERED_BY_BUNDLER {
            assert_eq!(
                decision.reason_of(feature),
                Some(RetainReason::NeededBy {
                    feature: Feature::Bundler,
                    strength: RecoverableGuard,
                }),
                "{feature:?}"
            );
        }
        assert!(
            decision.unused.contains(Feature::Tools) && decision.unused.contains(Feature::Lint)
        );

        let trimmed = decide_request(&used, &removing_unused());
        assert!(FeatureSet::from_features(&ENTERED_BY_BUNDLER).is_subset_of(&trimmed.unused));
    }

    #[test]
    fn program_that_compiles_keeps_what_compiled_code_enters() {
        let entered = Feature::all_entered_from(EnteredFrom::CompiledCode);
        let used = using(&[Feature::Bundler]);
        let decision = decide_request(&used, &TrimRequest::default());
        for feature in entered.iter() {
            assert!(!decision.unused.contains(feature), "{feature:?}");
        }
        let allowing = TrimRequest {
            allow: vec![TrimFeature::Aot],
            ..removing_unused()
        };
        assert!(!decide_request(&used, &allowing).unused.intersects(&entered));
        let trimmed = decide_request(&used, &removing_unused());
        assert!(entered.is_subset_of(&trimmed.unused));
    }

    #[test]
    fn program_that_does_not_name_the_bundler_keeps_no_compiler() {
        let compilers = FeatureSet::from_features(&ENTERED_BY_BUNDLER);
        let mut reached = using(&[Feature::Bundler]);
        reached.features[0].is_named = false;
        reached.names_bun_build = false;
        let mut serving = using(&[Feature::Serve, Feature::Bundler]);
        serving.names_bun_build = false;
        let outside = UsedFeatures::with_cause(UnseenCodeCause::ImportsUncompiledCode);
        let admitted = UsedFeatures::with_cause(UnseenCodeCause::OptionAdmitsCode);
        for used in [&reached, &serving, &outside, &admitted] {
            let decision = decide_request(used, &TrimRequest::default());
            assert!(!decision.unused.contains(Feature::Bundler));
            assert!(compilers.is_subset_of(&decision.unused));
        }

        let mut unsure = reached.clone();
        unsure.causes.push(UnseenCode {
            cause: UnseenCodeCause::ReportMissing,
            witness: None,
        });
        let decision = decide_request(&unsure, &TrimRequest::default());
        assert!(
            !compilers
                .iter()
                .any(|feature| decision.unused.contains(feature))
        );

        let allowing = TrimRequest {
            allow: vec![TrimFeature::Bundler],
            ..TrimRequest::default()
        };
        let decision = decide_request(&reached, &allowing);
        assert!(
            !compilers
                .iter()
                .any(|feature| decision.unused.contains(feature))
        );
    }

    #[test]
    fn option_keeps_part_of_command_line_in_compiled_program() {
        let helping = RuntimeRequirement::Feature(Feature::Tools);
        let decision = decide_with_option(helping, &TrimRequest::default());
        assert_eq!(
            decision.reason_of(Feature::Tools),
            Some(RetainReason::RequiredByOption(0))
        );
        assert!(decision.unused.contains(Feature::Lint));
    }

    #[test]
    fn what_a_kept_feature_refers_to_stays_in_compiled_program() {
        let requirement = references(&[(Feature::Sql, Feature::Install)]);
        let decision = decide_with_edges(&using(&[]), &TrimRequest::default(), &requirement);
        assert_eq!(
            decision.reason_of(Feature::Install),
            Some(RetainReason::NeededBy {
                feature: Feature::Sql,
                strength: Reference,
            })
        );
        assert!(decision.unused.contains(Feature::Tools));
    }

    #[test]
    fn remove_internal_alone_marks_rest_not_requested() {
        let used = using(&[Feature::Sql]);
        let request = TrimRequest {
            remove_internal: vec![Feature::Ffi],
            ..TrimRequest::default()
        };
        let internal_only = decide_request(&used, &request);
        let mut removed = Feature::all_that_leave_unasked();
        removed.insert(Feature::Ffi);
        assert_eq!(internal_only.unused, removed);
        let expected = [
            (Feature::Glob, Some(RetainReason::NotRequested)),
            (Feature::HotReload, Some(RetainReason::NotRequested)),
            (Feature::Tools, None),
            (Feature::Sql, Some(RetainReason::Used(None))),
            (Feature::Ffi, None),
        ];
        for (feature, reason) in expected {
            assert_eq!(internal_only.reason_of(feature), reason, "{feature:?}");
        }
        assert_eq!(
            internal_only.retained.len(),
            Feature::ALL.len() - removed.len()
        );
        let is_ascending = |pair: &[Retained]| pair[0].feature < pair[1].feature;
        assert!(internal_only.retained.windows(2).all(is_ascending));

        let request = TrimRequest {
            removes_unused: true,
            ..request
        };
        let unused_too = decide_request(&used, &request);
        for retained in &unused_too.retained {
            assert_ne!(retained.reason, RetainReason::NotRequested);
        }
    }

    #[test]
    fn remove_internal_is_never_checked() {
        let requirement = references(&[(Feature::Ffi, Feature::NativeAddons)]);
        let request = TrimRequest {
            allow: vec![TrimFeature::NativeAddons],
            remove_internal: vec![Feature::NativeAddons],
            ..removing_unused()
        };
        let used = using(&[Feature::NativeAddons, Feature::Ffi]);
        let decision = decide_with_edges(&used, &request, &requirement);
        assert!(decision.unused.contains(Feature::NativeAddons));
        assert!(!decision.unretained.contains(Feature::NativeAddons));
        assert!(!decision.unused.contains(Feature::Ffi));
        assert_eq!(decision.reason_of(Feature::NativeAddons), None);
    }

    #[test]
    fn request_does_not_change_what_nothing_retains() {
        let used = using(&[Feature::Sql]);
        let by_use = decide_request(&used, &removing_unused());
        assert!(by_use.unretained.contains(Feature::Ffi));
        assert!(!by_use.unretained.contains(Feature::Sql));
        assert_eq!(by_use.unretained, by_use.unused);
        let request = TrimRequest {
            remove: vec![TrimFeature::Ffi, TrimFeature::Sql],
            remove_internal: vec![Feature::Sqlite, Feature::Sql],
            ..removing_unused()
        };
        let by_name = decide_request(&used, &request);
        assert_eq!(by_name.unretained, by_use.unretained);
        assert!(by_name.unused.contains(Feature::Sql));
    }

    #[test]
    fn removed_feature_keeps_nothing() {
        let requirements = references(&[(Feature::Sql, Feature::Glob)]);
        let used = using(&[Feature::Sql]);
        let without_sql = [
            TrimRequest {
                remove_internal: vec![Feature::Sql],
                ..removing_unused()
            },
            TrimRequest {
                remove: vec![TrimFeature::Sql],
                ..removing_unused()
            },
        ];
        for request in without_sql {
            let decision = decide_with_edges(&used, &request, &requirements);
            assert!(decision.unused.contains(Feature::Sql));
            assert_eq!(decision.removal_of(Feature::Glob), Removal::Unused);
        }
        let used = using(&[Feature::Sql, Feature::Glob]);
        let request = TrimRequest {
            remove_internal: vec![Feature::Sql],
            ..removing_unused()
        };
        let decision = decide_with_edges(&used, &request, &requirements);
        assert_eq!(decision.removal_of(Feature::Glob), Removal::Present);
    }

    #[test]
    fn removed_by_name_though_used_and_needed() {
        let requirement = references(&[(Feature::Sql, Feature::Sqlite)]);
        let request = TrimRequest {
            remove: vec![TrimFeature::Sqlite],
            ..removing_unused()
        };
        let used = using(&[Feature::Sqlite, Feature::Sql]);
        let decision = decide_with_edges(&used, &request, &requirement);
        for feature in TrimFeature::Sqlite.features().iter() {
            assert!(decision.unused.contains(feature));
            assert_eq!(decision.removal_of(feature), Removal::Requested);
            assert_eq!(decision.reason_of(feature), None);
        }
        assert!(!decision.unretained.contains(Feature::Sqlite));
        assert_eq!(decision.removal_of(Feature::Sql), Removal::Present);
        assert_eq!(decision.removal_of(Feature::Ffi), Removal::Unused);
    }

    #[test]
    fn option_feature_is_retained() {
        let inspecting = RuntimeRequirement::Feature(Feature::Inspector);
        let decision = decide_with_option(inspecting, &removing_unused());
        assert_eq!(
            decision.reason_of(Feature::Inspector),
            Some(RetainReason::RequiredByOption(0))
        );
        assert_eq!(decision.requirements.len(), 1);
        assert_eq!(&*decision.requirements[0].label, OPTION_LABEL);

        let without_requirement =
            decide_with_option(RuntimeRequirement::Nothing, &removing_unused());
        assert!(without_requirement.unused.contains(Feature::Inspector));
        assert!(without_requirement.requirements.is_empty());
    }

    #[test]
    fn runtime_code_option_retains_program_features() {
        let program_features = Feature::all_entered_from(EnteredFrom::Program);
        for requirement in [
            RuntimeRequirement::RuntimeCode,
            RuntimeRequirement::WholeRuntime,
        ] {
            let decision = decide_with_option(requirement, &removing_unused());
            assert!(
                !decision.unused.intersects(&program_features),
                "{requirement:?}"
            );
            assert!(decision.unused.contains(Feature::Jit), "{requirement:?}");
            assert!(decision.unused.contains(Feature::Tools), "{requirement:?}");
            assert_eq!(
                decision.reason_of(Feature::Sql),
                Some(RetainReason::RequiredByOption(0)),
                "{requirement:?}"
            );
        }
    }

    #[test]
    fn named_shadow_realm_keeps_what_runs_builtin_modules_from_text() {
        let named = using(&[Feature::ShadowRealm]);
        let mut reached = named.clone();
        reached.features[0].is_named = false;
        let needed_by_realms = RetainReason::NeededBy {
            feature: Feature::ShadowRealm,
            strength: RecoverableGuard,
        };
        let reason_of =
            |used| decide_request(used, &removing_unused()).reason_of(Feature::RuntimeTranspiler);
        assert_eq!(reason_of(&named), Some(needed_by_realms));
        assert_eq!(reason_of(&reached), None);
    }

    #[test]
    fn first_reason_wins() {
        let with_witness = |feature: Feature, witness: u32| UsedFeature {
            feature,
            witness: Some(WitnessIndex(witness)),
            is_named: true,
        };
        let used = UsedFeatures {
            features: vec![
                with_witness(Feature::Ffi, 3),
                with_witness(Feature::Sql, 4),
                with_witness(Feature::Sql, 5),
            ],
            causes: vec![UnseenCode {
                cause: UnseenCodeCause::OptionAdmitsCode,
                witness: None,
            }],
            ..using(&[])
        };
        let request = TrimRequest {
            allow: vec![TrimFeature::Ffi],
            ..removing_unused()
        };
        let requirements =
            references(&[(Feature::Sql, Feature::Ffi), (Feature::Sql, Feature::Glob)]);
        let decision = decide_with_edges(&used, &request, &requirements);
        let expected = [
            (Feature::Ffi, RetainReason::Allowed(TrimFeature::Ffi)),
            (Feature::Sql, RetainReason::Used(Some(WitnessIndex(4)))),
            (Feature::Profilers, RetainReason::AlwaysEntered),
            (Feature::Glob, RetainReason::ReachableByUnseenCode(0)),
        ];
        for (feature, reason) in expected {
            assert_eq!(decision.reason_of(feature), Some(reason), "{feature:?}");
        }

        let profiling = RuntimeRequirement::Feature(Feature::Profilers);
        let decision = decide_with_option(profiling, &removing_unused());
        assert_eq!(
            decision.reason_of(Feature::Profilers),
            Some(RetainReason::RequiredByOption(0))
        );
    }

    #[test]
    fn chain_of_returns_shortest_chain() {
        let requirements = references(&[
            (Feature::Sql, Feature::Glob),
            (Feature::Glob, Feature::Hash),
            (Feature::Hash, Feature::Ffi),
            (Feature::Sql, Feature::Color),
            (Feature::Color, Feature::Ffi),
        ]);
        let decision =
            decide_with_edges(&using(&[Feature::Sql]), &removing_unused(), &requirements);
        assert_eq!(
            decision.chain_of(Feature::Ffi),
            [Feature::Ffi, Feature::Color, Feature::Sql]
        );
        assert_eq!(
            decision.chain_of(Feature::Hash),
            [Feature::Hash, Feature::Glob, Feature::Sql]
        );
        assert_eq!(decision.chain_of(Feature::Sql), [Feature::Sql]);
    }
}
