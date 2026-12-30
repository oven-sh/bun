use core::ops::Range;

use bun_exe_format::cut_model::{Contents, Uncut};
use bun_exe_format::image::{AddressRange, ExecutableFormat};
use bun_options_types::trim::TrimRequest;
use bun_removable_features::{Feature, FeatureSet, Removal, RuntimeRequirement, TrimFeature};

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct WitnessIndex(pub u32);

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct UsedFeature {
    pub feature: Feature,
    pub witness: Option<WitnessIndex>,
    /// Evaluated text and computed keys reach a feature without naming it.
    pub is_named: bool,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum UnseenCodeCause {
    ProgramNotCompiled,
    ReportMissing,
    FlowResultDisabled,
    EvaluatesText,
    ImportsUncompiledCode,
    LoadsModuleByName,
    LoadsCodeByName,
    RunsUnseenCode,
    RunsMachineCode,
    OptionAdmitsCode,
}

impl UnseenCodeCause {
    #[cfg(any(test, feature = "test_support"))]
    pub const ALL: [UnseenCodeCause; 10] = [
        UnseenCodeCause::ProgramNotCompiled,
        UnseenCodeCause::ReportMissing,
        UnseenCodeCause::FlowResultDisabled,
        UnseenCodeCause::EvaluatesText,
        UnseenCodeCause::ImportsUncompiledCode,
        UnseenCodeCause::LoadsModuleByName,
        UnseenCodeCause::LoadsCodeByName,
        UnseenCodeCause::RunsUnseenCode,
        UnseenCodeCause::RunsMachineCode,
        UnseenCodeCause::OptionAdmitsCode,
    ];

    pub fn lets_unseen_code_run(self) -> bool {
        !matches!(self, UnseenCodeCause::LoadsModuleByName)
    }

    pub fn admits_library_text(self) -> bool {
        !matches!(
            self,
            UnseenCodeCause::EvaluatesText
                | UnseenCodeCause::LoadsModuleByName
                | UnseenCodeCause::RunsUnseenCode
                | UnseenCodeCause::RunsMachineCode
        )
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct UnseenCode {
    pub cause: UnseenCodeCause,
    pub witness: Option<WitnessIndex>,
}

#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub struct LocaleTag(pub Box<[u8]>);

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum UsedLocales {
    Unknown(Option<WitnessIndex>),
    Listed(Vec<LocaleTag>),
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct UsedFeatures {
    pub features: Vec<UsedFeature>,
    pub causes: Vec<UnseenCode>,
    pub locales: UsedLocales,
    /// False: the build has compiled the code that every Worker of the program starts from, or the program starts none.
    pub starts_workers_from_unseen_code: bool,
    /// The program's code names `Bun.build` and may ask it for more than a bundle: by `check`, `dts`, `compile`, `plugins` or a `target` that starts with "bun-". `Bun.serve` brings the bundler too, for its `app`, and only bundles with it.
    pub names_bun_build: bool,
    pub can_reach_test_runner: bool,
    /// The built-ins whose functions the program can come to, ascending.
    pub builtin_functions: Vec<u32>,
}

impl UsedFeatures {
    pub fn with_cause(cause: UnseenCodeCause) -> UsedFeatures {
        UsedFeatures {
            features: Vec::new(),
            causes: vec![UnseenCode {
                cause,
                witness: None,
            }],
            locales: UsedLocales::Unknown(None),
            starts_workers_from_unseen_code: true,
            names_bun_build: false,
            can_reach_test_runner: true,
            builtin_functions: Vec::new(),
        }
    }

    #[cfg(any(test, feature = "test_support"))]
    pub fn from_features(features: &[Feature]) -> UsedFeatures {
        let without_witness = |feature: &Feature| UsedFeature {
            feature: *feature,
            witness: None,
            is_named: true,
        };
        UsedFeatures {
            features: features.iter().map(without_witness).collect(),
            causes: Vec::new(),
            locales: UsedLocales::Unknown(None),
            starts_workers_from_unseen_code: true,
            names_bun_build: features.contains(&Feature::Bundler),
            can_reach_test_runner: features.contains(&Feature::Test),
            builtin_functions: Vec::new(),
        }
    }

    pub fn has_cause(&self, cause: UnseenCodeCause) -> bool {
        self.causes.iter().any(|unseen| unseen.cause == cause)
    }

    pub fn uses(&self, feature: Feature) -> bool {
        self.features.iter().any(|used| used.feature == feature)
    }

    /// Code that the build has not compiled: text made at run time, or a file on disk.
    pub fn can_start_worker_from_unseen_code(&self) -> bool {
        self.starts_workers_from_unseen_code && self.uses(Feature::WorkerConstructor)
    }

    pub fn names(&self, feature: Feature) -> bool {
        self.features
            .iter()
            .any(|used| used.feature == feature && used.is_named)
    }
}

impl Default for UsedFeatures {
    fn default() -> UsedFeatures {
        UsedFeatures::with_cause(UnseenCodeCause::ReportMissing)
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct OptionRequirement {
    pub requirement: RuntimeRequirement,
    pub label: Box<[u8]>,
}

#[derive(Clone, PartialEq, Eq, Debug, Default)]
pub struct ExecutableSettings {
    pub autoloads_bunfig: bool,
    pub autoloads_package_json: bool,
    pub autoloads_tsconfig: bool,
    pub embeds_source_maps: bool,
    pub exec_argv: Vec<OptionRequirement>,
}

#[derive(Copy, Clone)]
pub struct TrimInput<'a> {
    pub used: &'a UsedFeatures,
    pub settings: &'a ExecutableSettings,
    pub request: &'a TrimRequest,
}

impl TrimInput<'_> {
    pub fn is_program_compiled(&self) -> bool {
        !self.used.has_cause(UnseenCodeCause::ProgramNotCompiled)
    }

    pub fn removes_anything(&self) -> bool {
        self.request.is_enabled() || self.is_program_compiled()
    }
}

bun_removable_features::trim_table_records!();

#[derive(Clone, PartialEq, Eq, Debug, Default)]
pub struct FeatureEdges {
    pub(crate) edges: Vec<FeatureEdge>,
    /// A feature, and what one of its built-ins always needs.
    pub(crate) needs_of_builtins: Vec<(Feature, Feature)>,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum RetainReason {
    Allowed(TrimFeature),
    Used(Option<WitnessIndex>),
    RequiredByOption(usize),
    AlwaysEntered,
    ReachableByUnseenCode(usize),
    NeededBy {
        feature: Feature,
        strength: EdgeStrength,
    },
    NotRequested,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Retained {
    pub feature: Feature,
    pub reason: RetainReason,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Decision {
    pub unused: FeatureSet,
    /// Those of `unused` that `compile.trim.remove` names.
    pub requested: FeatureSet,
    /// Those of `unused` that nothing retains. The rest goes only because the request names it.
    pub unretained: FeatureSet,
    pub retained: Vec<Retained>,
    pub requirements: Vec<OptionRequirement>,
}

impl Decision {
    pub fn empty() -> Decision {
        Decision {
            unused: FeatureSet::EMPTY,
            requested: FeatureSet::EMPTY,
            unretained: FeatureSet::EMPTY,
            retained: Vec::new(),
            requirements: Vec::new(),
        }
    }

    pub fn removed(&self) -> FeatureSet {
        self.unused
    }

    pub fn removal_of(&self, feature: Feature) -> Removal {
        if self.requested.contains(feature) {
            Removal::Requested
        } else if self.unused.contains(feature) {
            Removal::Unused
        } else {
            Removal::Present
        }
    }

    pub fn reason_of(&self, feature: Feature) -> Option<RetainReason> {
        let position = self
            .retained
            .binary_search_by_key(&feature, |retained| retained.feature)
            .ok()?;
        Some(self.retained[position].reason)
    }

    pub fn chain_of(&self, feature: Feature) -> Vec<Feature> {
        let mut chain = vec![feature];
        let mut current = feature;
        while let Some(RetainReason::NeededBy {
            feature: dependent, ..
        }) = self.reason_of(current)
        {
            if chain.contains(&dependent) {
                break;
            }
            chain.push(dependent);
            current = dependent;
        }
        chain
    }
}

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub struct SetIndex(pub u16);

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub struct LocaleGroup(pub u16);

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct TrimTable {
    pub features_hash: u64,
    pub base_address: u64,
    pub edges: FeatureEdges,
    pub sets: Vec<FeatureSet>,
    pub ranges: Vec<RemovableRange>,
    pub icu_packages: Vec<IcuPackage>,
    pub icu_languages: Vec<IcuLanguage>,
    pub module_texts: Vec<ModuleText>,
    pub entry_point_needs: Vec<EntryPointNeeds>,
    pub functions: FunctionGroups,
}

/// Functions in property tables. A group stays in a program that can come to one of its built-ins.
#[derive(Clone, PartialEq, Eq, Debug, Default)]
pub struct FunctionGroups {
    pub builtins: Vec<Vec<u32>>,
    /// The groups in each of `TrimTable::sets`, beside its features.
    pub in_sets: Vec<Vec<u16>>,
}

impl TrimTable {
    pub(crate) fn removed_sets(&self, removed: &FeatureSet, used: &UsedFeatures) -> Vec<bool> {
        let is_unused = |builtin: &u32| used.builtin_functions.binary_search(builtin).is_err();
        let are_functions_removed = removed.contains(Feature::BuiltinFunctions);
        let removed_groups: Vec<bool> = (self.functions.builtins.iter())
            .map(|builtins| are_functions_removed && builtins.iter().all(is_unused))
            .collect();
        let groups_of =
            |set: usize| (self.functions.in_sets.get(set)).map_or(&[][..], Vec::as_slice);
        (self.sets.iter().enumerate())
            .map(|(index, set)| {
                let mut groups = groups_of(index).iter();
                set.is_subset_of(removed) && groups.all(|&group| removed_groups[usize::from(group)])
            })
            .collect()
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) enum WantedLocaleGroups {
    All,
    Listed(Vec<LocaleGroup>),
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(crate) struct PlannedRange {
    pub(crate) range: AddressRange,
    pub(crate) contents: Contents,
    pub(crate) can_be_cut: bool,
    pub(crate) can_be_filled: bool,
    pub(crate) named_feature: Feature,
}

/// Its bytes stay. Who holds a pointer to it refuses the pointer like one into a removed range.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(crate) struct RefusedEntryPoint {
    pub(crate) range: AddressRange,
    pub(crate) named_feature: Feature,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) struct RemovedIcuItems {
    pub(crate) items: Range<u32>,
    pub(crate) reason: IcuRemovalReason,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(crate) enum IcuRemovalReason {
    UnwantedLanguage,
    UnusedFeature(Feature),
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) struct PlannedIcuPackage {
    pub(crate) range: AddressRange,
    /// Ascending and disjoint.
    pub(crate) removed_items: Vec<RemovedIcuItems>,
}

#[derive(Clone, Debug)]
pub struct TrimPlan {
    pub(crate) decision: Decision,
    pub(crate) ranges: Vec<PlannedRange>,
    /// Outside `ranges`.
    pub(crate) refused_entry_points: Vec<RefusedEntryPoint>,
    pub(crate) icu_packages: Vec<PlannedIcuPackage>,
    pub(crate) keeps_table: bool,
    pub(crate) unrequested: UnrequestedCut,
}

/// What the same executable loses if nobody asks to trim it. `apply` only counts its bytes.
#[derive(Clone, Debug)]
pub enum UnrequestedCut {
    Nothing,
    Planned(Box<TrimPlan>),
    /// Without the request this executable can't be built, so there is nothing to compare with.
    Unknown,
}

impl TrimPlan {
    pub(crate) fn empty() -> TrimPlan {
        TrimPlan {
            decision: Decision::empty(),
            ranges: Vec::new(),
            refused_entry_points: Vec::new(),
            icu_packages: Vec::new(),
            keeps_table: false,
            unrequested: UnrequestedCut::Nothing,
        }
    }

    pub fn set_unrequested_cut(&mut self, unrequested: UnrequestedCut) {
        self.unrequested = unrequested;
    }

    pub fn decision(&self) -> &Decision {
        &self.decision
    }

    pub fn removal_of(&self, feature: Feature) -> Removal {
        self.decision.removal_of(feature)
    }

    pub fn removed(&self) -> FeatureSet {
        self.decision.removed()
    }

    pub fn is_empty(&self) -> bool {
        self.decision.unused.is_empty() && self.icu_packages.is_empty()
    }

    /// What the plan takes from an executable: bytes that two plans for one executable have in common only if they
    /// leave it the same. A plan that takes nothing has none.
    pub fn name_parts(&self) -> Vec<u8> {
        if self.is_empty() {
            return Vec::new();
        }
        let mut parts = vec![
            u8::from(self.keeps_table),
            u8::from(self.decision.unretained.contains(Feature::Test)),
        ];
        for feature in self.removed().iter() {
            parts.extend_from_slice(&feature.index().to_le_bytes());
            parts.push(self.removal_of(feature) as u8);
        }
        let removed = self.ranges.iter().map(|planned| planned.range);
        let refused = self.refused_entry_points.iter().map(|entry| entry.range);
        let packages = self.icu_packages.iter().map(|package| package.range);
        for range in removed.chain(refused).chain(packages) {
            parts.extend_from_slice(&range.start.to_le_bytes());
            parts.extend_from_slice(&range.end.to_le_bytes());
        }
        let removed_items = (self.icu_packages.iter())
            .flat_map(|package| &package.removed_items)
            .map(|removed| &removed.items);
        for items in removed_items {
            parts.extend_from_slice(&items.start.to_le_bytes());
            parts.extend_from_slice(&items.end.to_le_bytes());
        }
        parts
    }
}

#[derive(Clone, Debug)]
pub struct TrimSummary {
    pub removed: FeatureSet,
    pub cut_bytes: u64,
    pub filled_bytes: u64,
    pub file_bytes_saved: u64,
    /// How much smaller the request to trim made the file. `None` if its size without the request is unknown.
    pub requested_cut_bytes: Option<u64>,
    pub uncut: Option<Uncut>,
    pub format: Option<ExecutableFormat>,
}

impl TrimSummary {
    pub fn removed_bytes(&self) -> u64 {
        self.cut_bytes + self.filled_bytes
    }
}
