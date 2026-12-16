#[path = "../compile/paths.rs"]
mod paths;

pub use self::paths::{EntryPointPaths, FolderPaths, FollowedName};
use crate::engine::EngineResult;
pub use crate::linked::bun_aot_compile as compile;
use crate::module_list::ModuleList;
use crate::report::SourceTexts;
use crate::statistics::{Stage, Statistics};

pub struct ProgramSummary {
    pub entry_points: Vec<EntryPointPaths>,
    pub folders: Vec<FolderPaths>,
    pub texts: SourceTexts,
    pub statistics: Statistics,
    pub modules: Option<ModuleList>,
}

pub struct Compilation {
    pub engine: EngineResult,
    pub summary: ProgramSummary,
    pub starts_workers_from_unseen_code: bool,
    pub linked_module_features: bun_trim::FeatureSet,
    pub names_of_worker_files: Vec<EntryPointPaths>,
    pub names_followed: Vec<FollowedName>,
    pub names_plugin: bool,
    pub root_folders_spelled: Vec<u8>,
    pub levels_above_root: usize,
    pub holds_source_paths: bool,
    pub program_files: Vec<EntryPointPaths>,
    pub prefixed_forms: Vec<u8>,
    pub names_added_to_builtins: Vec<(u32, Vec<u8>)>,
    /// Files of the tested program that load what they are told, each with a file that imports it.
    pub importers: Vec<(Vec<u8>, Vec<u8>)>,
}

pub struct BuildFailed {
    pub stage: Stage,
    pub is_internal_error: bool,
    pub statistics: Statistics,
}
