use super::module_list::collect_module_list;
use super::summary::{collect_entry_point_paths, collect_folder_paths, collect_source_texts};
use super::{BoundBuild, Build, FrontEndOutput, LoadedBuild};
use crate::builtins::{BuiltinId, table};
use crate::emit::FunctionsWithoutCode;
use crate::engine::Position;
use crate::ir::generated::{
    BuiltinUsedAtStart, LayoutKind, ModuleFlags, ModuleKind, NameClass, OpenedName,
    ReplaceableBuiltin, SourceStamp, WebAssemblyModule,
};
use crate::ir::parallel::map_each;
use crate::ir::{Id, LayoutId, ModuleId, StringId};
use crate::link::{
    self, LinkInput, LinkProject, LinkUnit, Linked, LinkedFunctions, ProgramModule,
    run_steps_beside,
};
use crate::load::contents::load_names::is_object_handed_on;
use crate::load::installed_packages::InstalledPackages;
use crate::load::runtime_roots::{StartOfRun, builtins_used_at_start};
use crate::load::{ProgramFile, ProjectId};
use crate::module_keys::{path_without_form, stamp_of_file};
use crate::modules::Shape;
use crate::statistics::{Stage, StatisticId, StepClock};
use bun_options_types::aot_options::ExplainSet;
use bun_sema::erasure::PackedTypeRanges;
use bun_sema::program::FileId;
use rustc_hash::FxHashMap;

impl Build<'_> {
    pub(super) fn explains_causes(&self) -> bool {
        (self.options.aot.explain).intersects(ExplainSet::TEXT | ExplainSet::JSON)
    }

    pub(crate) fn take_unreached_runtime_files(&mut self) -> Vec<FileId> {
        core::mem::take(&mut self.unreached_runtime_files)
    }

    #[allow(
        clippy::needless_pass_by_value,
        reason = "link is the last stage that reads the loaded and the bound build"
    )]
    pub(super) fn link(
        &mut self,
        loaded: LoadedBuild<'_, '_>,
        bound: BoundBuild,
        mut units: Vec<LinkUnit>,
    ) -> Result<FrontEndOutput, Stage> {
        self.clock.start(Stage::LinkAndEmit);
        let erased_ranges_by_file: FxHashMap<ProgramFile, PackedTypeRanges> = (units.iter_mut())
            .filter_map(LinkUnit::take_erased_type_ranges)
            .collect();
        let mut appended_texts: FxHashMap<ProgramFile, _> = (units.iter_mut())
            .filter_map(LinkUnit::take_appended_texts)
            .collect();
        let in_parallel = self.parallel_runner();
        let beside = self.beside_runner();
        let loaded_projects = loaded.projects.as_ref();
        let unreached_runtime_files = self.take_unreached_runtime_files();
        let projects = loaded_projects.map(|project, loaded_project| LinkProject {
            loaded: loaded_project.loaded,
            graph: &bound.projects.get(project).graph,
            sources: &loaded_project.sources,
            unreached_files: match project {
                ProjectId::Application => &bound.projects.application.left_out.files,
                ProjectId::Runtime => &unreached_runtime_files,
            },
        });
        let input = LinkInput {
            units,
            projects,
            in_parallel: &in_parallel,
            beside: &beside,
        };
        let Linked {
            mut program,
            functions,
            modules,
            layouts_at_places,
            leftovers,
            ..
        } = match link::link(input) {
            Ok(linked) => linked,
            Err(errors) => {
                self.diagnostics.add_link_errors(errors, &self.limits);
                return Err(Stage::LinkAndEmit);
            }
        };
        for (file, bytes) in core::mem::take(&mut self.adjacent_web_assembly) {
            let project = ProjectId::Application;
            let named_by = Some(ProgramFile { project, file });
            if let Some(index) = modules.iter().position(|it| it.file() == named_by) {
                let module = ModuleId::new(index);
                let modules = &mut program.web_assembly_modules;
                modules.push(WebAssemblyModule { module, bytes });
            }
        }
        let (mut with_names, mut with_value, mut facades) = (0, 0, 0);
        for &module in &modules {
            let (project, own) = match module {
                ProgramModule::File(_) | ProgramModule::Inner { .. } => module
                    .in_own_project()
                    .expect("the module has its text in a file"),
                ProgramModule::Facade(_) => {
                    facades += 1;
                    continue;
                }
                _ => continue,
            };
            match bound.projects.get(project).graph.shape(own) {
                Shape::Names => with_names += 1,
                Shape::Value => with_value += 1,
                Shape::EsModule | Shape::AsToday => {}
            }
        }
        self.statistics
            .count(StatisticId::ModulesWithNames, with_names);
        self.statistics
            .count(StatisticId::ModulesWithValue, with_value);
        self.statistics.count(StatisticId::Facades, facades);
        let mut steps = StepClock::new(Stage::LinkAndEmit);
        let views = loaded.projects.as_ref().map(|_, project| project.view());
        let host = loaded.project(ProjectId::Application).host;
        let packages = InstalledPackages::new(host, &self.options.load.project_root);
        let runs_tests = self.options.aot.runs_tests;
        let module_bodies = self.explains_causes().then(|| functions.module_bodies());
        let hands_code_over_beside_program = self.hands_code_over_beside_program;
        let (mut texts, (functions, added)) = run_steps_beside(
            &beside,
            &mut steps,
            [
                "source texts",
                "functions without code, what the link stage adds to the program",
            ],
            || {
                collect_source_texts(
                    &views,
                    &packages,
                    &modules,
                    &erased_ranges_by_file,
                    runs_tests,
                    &in_parallel,
                )
            },
            || {
                let mut steps = StepClock::new(Stage::LinkAndEmit);
                run_steps_beside(
                    &beside,
                    &mut steps,
                    [
                        "functions without code",
                        "what the link stage adds to the program",
                    ],
                    || match hands_code_over_beside_program {
                        true => {
                            let without_code = FunctionsWithoutCode::new(functions, &in_parallel);
                            let none = LinkedFunctions::of_program_functions(Vec::new());
                            (none, Some(without_code))
                        }
                        false => (functions, None),
                    },
                    || {
                        let mut steps = StepClock::new(Stage::LinkAndEmit);
                        let application = loaded.project(ProjectId::Application);
                        let left_out = &bound.projects.application.left_out.files;
                        let entry_points = collect_entry_point_paths(application, left_out);
                        let folders = match entry_points.is_empty() {
                            true => Vec::new(),
                            false => collect_folder_paths(application, left_out),
                        };
                        steps.end("link stage: paths of entry points and folders");
                        let replaced = &loaded.contents.replaced_builtins;
                        debug_assert!(replaced.is_sorted_by(|left, right| left < right));
                        program.replaceable_builtins = (replaced.iter())
                            .map(|&number| ReplaceableBuiltin {
                                member: BuiltinId::from_wire(number)
                                    .expect("the load lists members of the table"),
                                stays_locked: false,
                            })
                            .collect();
                        let main = table::find_name(b"main");
                        let holds_path =
                            main.and_then(|main| table::own_member(BuiltinId::Bun, main));
                        if let Some(member) = holds_path
                            && loaded.contents.any_file_may_become_main_module
                        {
                            let listed = &mut program.replaceable_builtins;
                            let place = listed
                                .binary_search_by_key(&member.to_wire(), |it| it.member.to_wire());
                            if let Err(place) = place {
                                let stays_locked = false;
                                listed.insert(
                                    place,
                                    ReplaceableBuiltin {
                                        member,
                                        stays_locked,
                                    },
                                );
                            }
                        }
                        let fixed = loaded.contents.fixed_builtins.list();
                        for member in fixed.into_iter().filter(|_| runs_tests) {
                            let listed = &mut program.replaceable_builtins;
                            let place = listed
                                .binary_search_by_key(&member.to_wire(), |it| it.member.to_wire());
                            if let Err(place) = place {
                                let stays_locked = true;
                                listed.insert(
                                    place,
                                    ReplaceableBuiltin {
                                        member,
                                        stays_locked,
                                    },
                                );
                            }
                        }
                        let start = StartOfRun {
                            keeps_code_without_names: loaded.keeps_library_code_without_names,
                            stays_in_compiled_files: self.stays_in_compiled_files,
                        };
                        let used_at_start =
                            builtins_used_at_start(self.options.aot, start).into_iter();
                        let comes_out = loaded
                            .contents
                            .method_that_hands_out_global_object_may_come_out;
                        let used_at_start =
                            used_at_start.chain(comes_out.then_some(BuiltinId::GlobalThis));
                        let gives_loader = runs_tests
                            && is_object_handed_on(
                                application.loaded.files(),
                                BuiltinId::NodeModule,
                            );
                        let used_at_start =
                            used_at_start.chain(gives_loader.then_some(BuiltinId::NodeModule));
                        program.builtins_used_at_start = used_at_start
                            .map(|builtin| BuiltinUsedAtStart { builtin })
                            .collect();
                        let atoms = &application.loaded.files().atoms;
                        for &(holder, name) in &loaded.contents.names_added_to_builtins {
                            let name = program.strings.intern(atoms.bytes(name));
                            let class = program.strings.name_class(name);
                            if !matches!(
                                class,
                                NameClass::Index | NameClass::CanonicalNumericString
                            ) {
                                program.opened_names.push(OpenedName { holder, name });
                            }
                        }
                        if self.options.aot.runs_in_place {
                            const ASKED_TOGETHER: usize = 256;
                            let records = program.modules.iter().enumerate();
                            let of_program: Vec<(usize, StringId)> = records
                                .filter(|(_, module)| {
                                    !module.flags.contains(ModuleFlags::IS_LIBRARY)
                                        && (runs_tests
                                            || module.flags.contains(ModuleFlags::MAY_BE_EVICTED))
                                })
                                .map(|(index, module)| (index, module.path))
                                .collect();
                            let (strings, module_records) = (&program.strings, &program.modules);
                            let lots: Vec<&[(usize, StringId)]> =
                                of_program.chunks(ASKED_TOGETHER).collect();
                            let stamps =
                                map_each(lots, &in_parallel, &|lot: &[(usize, StringId)]| {
                                    let stamps = lot.iter().filter_map(|&(index, path)| {
                                        let path = strings.get(path);
                                        let stat_at =
                                            |path: &[u8]| match bun_core::strings::contains_char(
                                                path, 0,
                                            ) {
                                                true => None,
                                                false => {
                                                    bun_sys::stat(&bun_core::ZBox::from_bytes(path))
                                                        .ok()
                                                }
                                            };
                                        let is_data =
                                            module_records[index].kind == ModuleKind::Data;
                                        let file_of_form =
                                            path_without_form(path).filter(|_| is_data);
                                        let stat =
                                            stat_at(path).or_else(|| stat_at(file_of_form?))?;
                                        let stat = bun_sys::PosixStat::init(&stat);
                                        let stamp =
                                            stamp_of_file(stat.mtim.sec, stat.mtim.nsec, stat.size);
                                        Some(SourceStamp {
                                            module: ModuleId::new(index),
                                            low: stamp as u32,
                                            high: (stamp >> 32) as u32,
                                        })
                                    });
                                    stamps.collect::<Vec<SourceStamp>>()
                                });
                            program.source_stamps.extend(stamps.into_iter().flatten());
                        }
                        debug_assert_eq!(entry_points.len(), program.entries.len());
                        steps.end("link stage: built-ins that are replaced, names, stamps");
                        let listed_modules = (self.options.lists_modules).then(|| {
                            let mut listed = collect_module_list(
                                &loaded, &bound, &program, &modules, runs_tests,
                            );
                            let embedded = self.provider.list_files_embedded_implicitly();
                            listed.add_embedded_files(&embedded, &self.options.load.project_root);
                            listed
                        });
                        steps.end("link stage: list of modules");
                        (entry_points, folders, listed_modules)
                    },
                )
            },
        );
        texts.set_written_names(core::mem::take(&mut self.written_function_names));
        for (index, module) in modules.iter().enumerate() {
            if let ProgramModule::File(file) = module
                && let Some(appended) = appended_texts.remove(file)
            {
                texts.set_appended_texts(ModuleId::new(index), appended);
            }
        }
        if let Some(module_bodies) = module_bodies {
            texts.set_module_bodies(module_bodies);
            let outlines = modules.iter().map(|module| match module {
                ProgramModule::File(file) => self.outlines.remove(file),
                _ => None,
            });
            texts.set_outlines(outlines.collect(), &self.parallel_runner());
            for (index, layout) in program.layouts.iter().enumerate() {
                let name = layout.name.map(|name| program.strings.get(name));
                let keys = layout.fields.iter().filter_map(|field| field.key);
                let fields = keys.filter_map(|key| program.property_keys.get(key).text);
                let fields = fields.map(|name| program.strings.get(name));
                texts.add_layout(name.unwrap_or_default(), layout.module, fields);
                if layout.kind == LayoutKind::Instance {
                    texts.add_class(name.unwrap_or_default(), LayoutId::new(index));
                }
            }
            let files = modules.iter().enumerate().filter_map(|it| match *it.1 {
                ProgramModule::File(file) => Some((file, ModuleId::new(it.0))),
                _ => None,
            });
            let modules_of_files: FxHashMap<ProgramFile, ModuleId> = files.collect();
            texts.add_layouts_at_places(layouts_at_places.iter().filter_map(|it| {
                let module = *modules_of_files.get(&it.file)?;
                let place = Position {
                    module,
                    offset: it.at,
                };
                Some((place, it.is_of_contents, it.layout))
            }));
        }
        let (entry_points, folders, listed_modules) = added;
        let (functions, functions_without_code) = functions;
        self.leftovers.push(leftovers);
        let output = FrontEndOutput {
            #[cfg(not(test))]
            holds_source_paths: (loaded.projects.iter())
                .any(|(_, project)| project.sources.holds_source_paths()),
            modules: listed_modules,
            program,
            functions,
            functions_without_code,
            texts,
            entry_points,
            folders,
        };
        let sources = loaded.projects.map(|_, project| project.sources);
        self.leftovers.push(Box::new(sources));
        self.leftovers.push(Box::new(bound));
        steps.end("what the link stage hands on");
        Ok(output)
    }
}
