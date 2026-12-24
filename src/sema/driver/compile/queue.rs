use super::{CompileRequest, FileWork, LoadedProgram};
use crate::{LoadedFiles, PlanOptions, Report, Request, TaskSize, check_loaded_files};
use bun_sema::program::FileId;
use bun_sema::resolve::Host;
use std::time::Instant;

pub(super) const ROLE_ROUNDS: u32 = 0;
pub(super) const LOWERING_ROUNDS: u32 = 1 << 31;

pub(super) fn run_queue<'s>(
    loaded: &LoadedProgram<'s>,
    host: &dyn Host,
    request: &CompileRequest<'_, 's>,
    to_check: Vec<FileId>,
    work: &FileWork<'_, 's>,
) -> Report {
    let files = loaded.files();
    debug_assert!(to_check.is_sorted_by_key(|&file| files.rank_of_file(file)));
    check_loaded_files(LoadedFiles {
        reparser: None,
        to_infer: None,
        found_by_pass: None,
        host,
        request: &queue_request(request),
        program: loaded.program(),
        report: Report::default(),
        config_path: files.options.config_path.clone(),
        to_check,
        with_include_problems: Vec::new(),
        threads: request.threads.get(),
        in_room: None,
        is_reached: None,
        explains_files: false,
        explain_files: &|_| Vec::new(),
        lists_files_only: false,
        about_options: Vec::new(),
        about_content_mappers: Vec::new(),
        always_reported: 0,
        checking: Instant::now(),
        file_work: Some(work),
        files_left_to_loader: loaded.files_left_to_loader(),
    })
}

fn queue_request<'a>(request: &CompileRequest<'a, '_>) -> Request<'a> {
    Request {
        cwd: b"",
        project: None,
        listed_projects: None,
        build: false,
        errors: &[],
        paths: &[],
        are_entry_points: true,
        script_kinds: &[],
        script_kinds_by_extension: &[],
        conditions: &[],
        compiler_options: &[],
        threads: request.threads.get(),
        libs: request.libs,
        progress: request.progress,
        order: request.order,
        plan_options: PlanOptions {
            task_size: TaskSize::ByCostAndThreads,
            discards_first_visits: request.discards_first_visits,
            ..PlanOptions::default()
        },
        stops_like_tsc: false,
        uses_typescript_wording: false,
        after_file: None,
        after_commit: None,
        needs_program: None,
        #[cfg(test)]
        loaded: None,
    }
}
