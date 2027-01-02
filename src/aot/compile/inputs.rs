//! `AotOptions::lists_inputs_only`. Which files a program has is settled once its modules are bound.

use super::load_stage::AssetReads;
use super::module_list::collect_module_list;
use super::summary::collect_entry_point_paths;
use super::{BoundProject, Build, BuildFailed, Compilation, ProgramSummary};
use crate::engine::EngineResult;
use crate::ir::Program;
use crate::link::ProgramModule;
use crate::load::{ProgramFile, ProjectId};
use crate::report::SourceTexts;
use crate::statistics::Stage;
use bun_ast::Log;
use bun_sema_driver::drop_thread_caches;

/// Those that the link stage would give a module.
fn list_files(application: &BoundProject) -> Vec<ProgramModule> {
    let (graph, left_out) = (&application.graph, &application.left_out.files);
    let project = ProjectId::Application;
    (graph.record_files().iter().copied())
        .filter(|&file| left_out.binary_search(&file).is_err() || graph.is_placeholder(file))
        .map(|file| ProgramModule::File(ProgramFile { project, file }))
        .collect()
}

impl Build<'_> {
    pub(super) fn list_inputs(mut self, log: &mut Log) -> Result<Compilation, BuildFailed> {
        let listed = self.load_in_new_sessions(AssetReads::FinishedLater, &mut |build, loaded| {
            let bound = build.bind_modules(&loaded);
            build.stop_if_errors(Stage::BindModules)?;
            (loaded.finish_asset_reads)();
            build.diagnostics.add_load_messages(loaded.messages);
            build.stop_if_errors(Stage::BindModules)?;
            let modules = collect_module_list(
                &loaded,
                &bound,
                &Program::default(),
                &list_files(&bound.projects.application),
                &build.options.load.project_root,
                build.options.aot.runs_tests,
            );
            let entry_points = collect_entry_point_paths(
                loaded.project(ProjectId::Application),
                &bound.projects.application.left_out.files,
            );
            Ok((entry_points, modules.finish(None)))
        });
        drop_thread_caches(self.caches);
        #[cfg(not(test))]
        let started_workers = core::mem::take(&mut self.started_workers);
        let ((entry_points, modules), statistics) = self.finish(listed, log)?;
        Ok(Compilation {
            engine: EngineResult::empty(),
            summary: ProgramSummary {
                entry_points,
                folders: Vec::new(),
                texts: SourceTexts::default(),
                statistics,
                modules: Some(modules),
            },
            #[cfg(not(test))]
            started_workers,
            #[cfg(not(test))]
            holds_source_paths: false,
            #[cfg(not(test))]
            names_added_to_builtins: Vec::new(),
            #[cfg(not(test))]
            importers: Vec::new(),
        })
    }
}
