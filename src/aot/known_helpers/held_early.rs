use crate::builtins::RuntimeModule;
use crate::modules::find_files_that_unknown_names_may_require;
use bun_sema::components::strongly_connected_components;
use bun_sema::import_sites::ImportSiteKind;
use bun_sema::program::{CodeAnswer, ComputedTargets, FileId, Files};

#[derive(Copy, Clone, PartialEq, Eq)]
enum Load {
    AheadOfTheBody,
    AtACall,
    NotInTime,
}

fn classify(kind: ImportSiteKind, imports_end_during_bodies: bool) -> Load {
    match kind {
        ImportSiteKind::ImportCall(_) if imports_end_during_bodies => Load::AtACall,
        ImportSiteKind::ImportEquals(_)
        | ImportSiteKind::Require(_)
        | ImportSiteKind::ImportMetaRequire(_)
        | ImportSiteKind::RequireByTestRunner(_) => Load::AtACall,
        ImportSiteKind::ImportCall(_)
        | ImportSiteKind::RequireResolve(_)
        | ImportSiteKind::ImportMetaResolve(_)
        | ImportSiteKind::GetBuiltinModule(_)
        | ImportSiteKind::MockModule(_)
        | ImportSiteKind::ImportByTestRunner(_) => Load::NotInTime,
        _ => Load::AheadOfTheBody,
    }
}

pub(crate) fn imports_drain_microtasks(files: &Files<'_>) -> bool {
    let compiled = files.compiled_files().iter();
    let mut answers = compiled
        .filter_map(|&file| files.compiled(file))
        .flat_map(|it| it.code_answers);
    answers.any(|answer| match answer {
        CodeAnswer::HostModule(id) => {
            RuntimeModule::from_registry_id(id.0) == Some(RuntimeModule::BunJsc)
        }
        _ => false,
    })
}

pub(super) struct LoadOrder {
    is_held_early: Vec<bool>,
    component_of: Vec<u32>,
    is_loaded_behind_others: Vec<bool>,
}

impl LoadOrder {
    pub(super) fn is_held_early(&self, file: FileId) -> bool {
        self.is_held_early[file.idx()]
    }

    /// Whether the head of `imported`, a file that `importer` imports, has run before the body of `importer` runs.
    pub(super) fn runs_ahead(&self, imported: FileId, importer: FileId) -> bool {
        let component_of = |file: FileId| self.component_of.get(file.idx());
        component_of(imported).is_some()
            && component_of(imported) != component_of(importer)
            && (!self.is_held_early(importer) || !self.is_loaded_behind_others[imported.idx()])
    }
}

pub(super) fn find_load_order(files: &Files<'_>, may_use_threads: bool) -> LoadOrder {
    let file_count = files.modules.len();
    let imports_end_during_bodies = may_use_threads || imports_drain_microtasks(files);
    let mut all: Vec<Vec<u32>> = vec![Vec::new(); file_count];
    let mut ahead_of_the_body: Vec<Vec<u32>> = vec![Vec::new(); file_count];
    let mut is_held_early = vec![false; file_count];
    for &file in files.compiled_files() {
        let compiled = files
            .compiled(file)
            .expect("the loader analyzes every compiled file");
        for (site, &answer) in compiled
            .analysis
            .import_sites
            .iter()
            .zip(compiled.code_answers)
        {
            let load = classify(site.kind, imports_end_during_bodies);
            let loaded = match answer {
                _ if load == Load::NotInTime => &[][..],
                CodeAnswer::File(ref loaded) => core::slice::from_ref(loaded),
                CodeAnswer::Computed(ComputedTargets::Modules { files, .. }) => files,
                CodeAnswer::Computed(ComputedTargets::All { .. }) => {
                    return LoadOrder {
                        is_held_early: vec![true; file_count],
                        component_of: Vec::new(),
                        is_loaded_behind_others: vec![true; file_count],
                    };
                }
                _ => &[][..],
            };
            for &loaded in loaded {
                all[file.idx()].push(loaded.0);
                if load == Load::AheadOfTheBody {
                    ahead_of_the_body[file.idx()].push(loaded.0);
                }
                is_held_early[loaded.idx()] |= load == Load::AtACall;
            }
        }
    }
    let (component_of, components) = strongly_connected_components(&all);
    for (file, targets) in all.iter().enumerate() {
        is_held_early[file] |=
            components[component_of[file] as usize].len() > 1 || targets.contains(&(file as u32));
    }
    for loaded in find_files_that_unknown_names_may_require(files) {
        is_held_early[loaded.idx()] = true;
    }
    let is_marked = is_held_early.iter();
    let mut pending: Vec<u32> = (0..)
        .zip(is_marked)
        .filter(|it| *it.1)
        .map(|it| it.0)
        .collect();
    while let Some(file) = pending.pop() {
        for &target in &ahead_of_the_body[file as usize] {
            if !core::mem::replace(&mut is_held_early[target as usize], true) {
                pending.push(target);
            }
        }
    }
    LoadOrder {
        is_held_early,
        component_of,
        is_loaded_behind_others: ahead_of_the_body.iter().map(|it| !it.is_empty()).collect(),
    }
}
