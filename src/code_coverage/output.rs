use bun_core::fmt::quote;
use bun_core::strings::visible::width::exclude_ansi_colors::utf8 as width_of;
use bun_core::{Output, err_generic, strings, warn};
use bun_options_types::code_coverage_options::{Reporters, Thresholds};
use bun_paths::Path;
use bun_removable_features::removable_definition;
use bun_sort::index_sort;
use bun_sys::{Fd, O, Tmpfile};

use crate::collector::Collector;
use crate::files::{self, Counts, Origin};
use crate::filter::{Selection, without_query};
use crate::format::{self, Row, Table};
use crate::report::{Report, Summary, Warning};
use crate::walk::{self, NoReport, ReplacedFile};
use crate::{Syntax, with_tree};

struct Job<'a> {
    path: &'a [u8],
    /// For each text that it was loaded with.
    loaded: &'a [Counts],
    result: Result<Rendered, NoReport>,
}

struct Rendered {
    row: Row,
    lcov: Vec<u8>,
    json: Vec<u8>,
    warnings: Vec<Warning>,
}

/// The files that have thresholds of their own.
struct Group<'a> {
    pattern: &'a [u8],
    selection: Selection,
    thresholds: &'a Thresholds,
    rows: Vec<usize>,
}

struct Settings<'a> {
    collector: &'a Collector,
    reporters: Reporters,
    has_colors: bool,
}

impl<'a> Job<'a> {
    fn new(path: &'a [u8], loaded: &'a [Counts]) -> Job<'a> {
        Job {
            path,
            loaded,
            result: Err(NoReport::IsIgnored),
        }
    }

    fn report<'t>(
        &'t self,
        file: Option<&'t [u8]>,
        syntax: Syntax,
        ignores_source_maps: bool,
    ) -> Result<Report<'t>, NoReport> {
        let report = |syntax, text, counts, replaced| {
            with_tree(syntax, text, |it| walk::report(it, text, counts, replaced))
                .unwrap_or(Err(NoReport::IsNotMeasured(Warning::CannotBeParsed)))
        };
        if self.loaded.is_empty() {
            let file = file.ok_or(NoReport::IsNotMeasured(Warning::CannotBeRead))?;
            return report(syntax, file, None, None);
        }
        let path = without_query(self.path);
        let is_file = |it: &Counts| file == Some(strings::without_utf8_bom(&it.text.bytes));
        let is_overwritten = |it: &Counts| !is_file(it) && it.text.origin == Origin::Disk;
        let unless_ignored = |it: &'t Counts| {
            let replaced = file
                .filter(|_| !ignores_source_maps && !is_file(it) && !is_overwritten(it))
                .map(|text| ReplacedFile { path, syntax, text });
            let counts = Some((it, self.loaded));
            match report(it.text.syntax, &it.text.bytes, counts, replaced) {
                Err(NoReport::IsIgnored) => None,
                result => Some((it, result)),
            }
        };
        let mut versions = Vec::from_iter(self.loaded);
        index_sort::sort_slice_by_cached_key(&mut versions, |&it| {
            (
                !(it.ran_compiled && is_file(it)),
                it.age,
                !is_file(it),
                &it.text.bytes,
                it.text.syntax.to_bytes(),
            )
        });
        let mut versions = versions.into_iter();
        let (reported, result) = (versions.find_map(unless_ignored)).ok_or(NoReport::IsIgnored)?;
        let mut left_out =
            versions.filter(|it| it.text.runs_as != reported.text.runs_as && !is_overwritten(it));
        let mut result = result?;
        if left_out.any(|it| unless_ignored(it).is_some()) {
            result.warnings.push(Warning::RanAsDifferentCode);
        }
        Ok(result)
    }

    fn render(&self, settings: &Settings<'_>) -> Result<Rendered, NoReport> {
        let (collector, path) = (settings.collector, without_query(self.path));
        let file = (self.loaded.is_empty() || !collector.counts_printed_code)
            .then(|| files::read_if_file(path))
            .flatten();
        let syntax = Syntax::new(collector.filter.loader_by_extension(path), None);
        let report = self.report(file.as_deref(), syntax, collector.ignores_source_maps())?;
        let mut row = Row {
            name: collector.filter.name_of(self.path).as_bytes().into(),
            summary: report.summary(),
            thresholds: collector.options.thresholds,
            uncovered_lines: Vec::new(),
        };
        let (mut lcov, mut json) = (Vec::new(), Vec::new());
        if settings.reporters.text {
            format::write_uncovered_lines(&mut row.uncovered_lines, &report, settings.has_colors);
        }
        if settings.reporters.lcov {
            format::write_lcov(&mut lcov, &row.name, &report, &row.summary);
        }
        if settings.reporters.json {
            format::write_json(&mut json, self.path, &report);
        }
        Ok(Rendered {
            row,
            lcov,
            json,
            warnings: report.warnings,
        })
    }
}

/// Written under another name, and late, so that a run that is interrupted leaves the folder as it was.
struct ReportFile<'a> {
    collector: &'a Collector,
    name: &'static str,
    unwritten: Vec<u8>,
    file_and_path: Option<bun_sys::Result<(Tmpfile<Path>, Path)>>,
}

impl ReportFile<'_> {
    fn open(&self) -> bun_sys::Result<(Tmpfile<Path>, Path)> {
        let directory = &self.collector.options.reports_directory;
        let resolve = |name: &str| {
            let path = Path::resolve(&[self.collector.filter.root(), directory, name.as_bytes()]);
            path.check_len().map_err(|_| {
                bun_sys::Error::from_code(bun_sys::E::ENAMETOOLONG, bun_sys::Tag::open)
                    .with_path(directory)
            })
        };
        let (name, random) = (self.name, bun_core::fast_random());
        let temporary = resolve(&format!(".{name}.{random:016x}.tmp"))?;
        let _ = bun_sys::mkdir_recursive_at_mode(Fd::cwd(), &resolve("")?, 0o777);
        let flags = O::CREAT | O::RDWR | O::TRUNC | O::CLOEXEC;
        let file = Tmpfile::open(Fd::cwd(), temporary, flags, 0o644)?;
        Ok((file, resolve(name)?))
    }

    fn flush(&mut self) -> bun_sys::Result<(Tmpfile<Path>, Path)> {
        let unwritten = core::mem::take(&mut self.unwritten);
        let file_and_path = self.file_and_path.take().unwrap_or_else(|| self.open())?;
        file_and_path.0.file.write_all(&unwritten)?;
        Ok(file_and_path)
    }

    fn write(&mut self, bytes: &[u8]) {
        self.unwritten.extend_from_slice(bytes);
        if self.unwritten.len() > 16 << 20 {
            self.file_and_path = Some(self.flush());
        }
    }

    fn finish(mut self) -> bun_sys::Result<()> {
        let (file, path) = self.flush()?;
        file.finish(&path).map_err(|it| it.0)
    }
}

fn check_summary(thresholds: &Thresholds, summary: &Summary, files: Option<&[u8]>) -> bool {
    let mut are_met = true;
    for (name, total, threshold) in format::metrics(summary, thresholds) {
        let Some(threshold) = threshold.filter(|&it| total.misses(it)) else {
            continue;
        };
        are_met = false;
        let files = files.map_or_else(String::new, |it| format!(" in {}", quote(it)));
        match threshold < 0.0 {
            true => err_generic!(
                "The number of uncovered {}{} is {}, which is above the threshold of {}",
                name,
                files,
                total.total - total.covered,
                -threshold,
            ),
            false => err_generic!(
                "Coverage of {}{} is {:.2}%, which is below the threshold of {}%",
                name,
                files,
                total.percent(),
                (threshold * 1e6).round() / 1e4,
            ),
        }
    }
    are_met
}

fn check_rows<'a>(
    thresholds: &Thresholds,
    rows: impl Iterator<Item = &'a Row>,
    pattern: Option<&[u8]>,
) -> bool {
    if thresholds.per_file {
        let are_low = rows.filter(|it| !check_summary(thresholds, &it.summary, Some(&it.name)));
        return are_low.count() == 0;
    }
    let mut all = Summary::default();
    rows.for_each(|it| all.add(&it.summary));
    check_summary(thresholds, &all, pattern)
}

fn print_warnings(files: &[(Path, Warning)]) {
    const NAMES_SHOWN: usize = 5;
    for (warning, text) in [
        (
            Warning::CannotBeRead,
            "Failed to read the file. Coverage is not measured for",
        ),
        (
            Warning::CannotBeParsed,
            "Failed to parse the code. Coverage is not measured for",
        ),
        (
            Warning::RanAsDifferentCode,
            "The code was not the same each time it was loaded. Coverage is of one version of",
        ),
        (
            Warning::HasInvalidMap,
            "The source map in the output of a plugin is invalid or an index map, which is not supported. Line numbers are those of the output for",
        ),
        (
            Warning::HasMapOfOtherText,
            "The source map in the output of a plugin is not about the text of the file. Line numbers are those of the output for",
        ),
    ] {
        let mut names = files.iter().filter(|it| it.1 == warning);
        let shown = names.by_ref().take(NAMES_SHOWN);
        let shown = Vec::from_iter(shown.map(|it| quote(&it.0).to_string())).join(", ");
        match names.count() {
            _ if shown.is_empty() => {}
            0 => warn!("{} {}", text, shown),
            more => warn!("{} {} and {} more", text, shown, more),
        }
    }
}

impl Collector {
    /// The row that the table would have now. `None` if the file has none.
    #[inline(never)]
    pub fn row_of(&self, path: &[u8]) -> Option<Vec<u8>> {
        removable_definition!(TestCommand, Collector::row_of);
        let mut files = self.files();
        let mut loaded = [Origin::Memory, Origin::Disk]
            .into_iter()
            .find_map(|origin| files.take(&self.path_of(path, origin)))?;
        self.find_alike_if_compiled(&mut loaded);
        let settings = Settings {
            collector: self,
            reporters: Reporters {
                text: true,
                ..Reporters::default()
            },
            has_colors: false,
        };
        let job = Job::new(&loaded[0].text.path, &loaded);
        let mut row = job.render(&settings).ok()?.row;
        row.name = path.into();
        let table = Table {
            width_of_names: width_of(path),
            has_colors: false,
        };
        let mut out = Vec::new();
        table.write_row(&mut out, &row);
        Some(out)
    }

    fn find_group<'a>(
        &self,
        pattern: &'a [u8],
        thresholds: &'a Thresholds,
        rows: &mut [(&[u8], Row)],
    ) -> Group<'a> {
        let mut group = Group {
            pattern,
            selection: self.filter.select(pattern),
            thresholds,
            rows: Vec::new(),
        };
        for (index, (path, row)) in rows.iter_mut().enumerate() {
            if self.filter.is_in(&group.selection, path) {
                group.rows.push(index);
                let of_row = &mut row.thresholds;
                of_row.functions = thresholds.functions.or(of_row.functions);
                of_row.lines = thresholds.lines.or(of_row.lines);
                of_row.statements = thresholds.statements.or(of_row.statements);
                of_row.branches = thresholds.branches.or(of_row.branches);
            }
        }
        group
    }

    /// False if a report could not be written or a threshold is not met.
    pub fn write_reports(&self) -> bool {
        let (mut files, reporters) = (self.files(), self.options.reporters);
        let mut jobs: Vec<Job<'_>> = (files.by_path())
            .map(|it| {
                self.find_alike_if_compiled(it);
                Job::new(&it[0].text.path, it)
            })
            .collect();
        let directory = &self.options.reports_directory;
        let others = (self.filter).find_others(jobs.iter().map(|it| it.path), directory);
        jobs.extend((others.iter()).map(|it| Job::new(it, &[])));
        let unchanged = jobs.extract_if(.., |it| self.filter.is_unchanged(it.path));
        let leaves_out_unchanged = unchanged.count() > 0;
        index_sort::sort_slice_unstable_by(&mut jobs, |a, b| a.path.cmp(b.path));

        let create = |name| ReportFile {
            collector: self,
            name,
            unwritten: Vec::new(),
            file_and_path: None,
        };
        let mut lcov = reporters.lcov.then(|| create("lcov.info"));
        let mut json = reporters.json.then(|| create("coverage-final.json"));
        let settings = Settings {
            collector: self,
            reporters,
            has_colors: Output::enable_ansi_colors_stderr(),
        };
        let (mut rows, mut all) = (Vec::with_capacity(jobs.len()), Summary::default());
        let (mut not_measured, mut warnings) = (Vec::new(), Vec::new());
        let render = |job: &mut Job<'_>| job.result = job.render(&settings);
        self.pool.warm(1);
        // What is written about a file is many times as long as the file.
        for batch in jobs.chunks_mut(256) {
            match self.pool.has_workers() {
                true => self.pool.each_ptr((), |(), job, _| render(job), batch),
                false => batch.iter_mut().for_each(render),
            }
            for job in batch {
                match core::mem::replace(&mut job.result, Err(NoReport::IsIgnored)) {
                    Ok(rendered) => {
                        if let Some(file) = &mut lcov {
                            file.write(&rendered.lcov);
                        }
                        if let Some(file) = &mut json {
                            file.write(if rows.is_empty() { b"{" } else { b"," });
                            file.write(&rendered.json);
                        }
                        for warning in rendered.warnings {
                            warnings.push((self.filter.name_of(job.path), warning));
                        }
                        all.add(&rendered.row.summary);
                        rows.push((job.path, rendered.row));
                    }
                    Err(NoReport::IsIgnored) => {}
                    Err(NoReport::IsNotMeasured(why)) => {
                        not_measured.push((job.path, self.filter.name_of(job.path)));
                        warnings.push((self.filter.name_of(job.path), why));
                    }
                }
            }
        }
        if let Some(file) = &mut json {
            file.write(if rows.is_empty() { b"{}\n" } else { b"}\n" });
        }
        let of_files = (!rows.is_empty()).then_some(&all);
        let summary = reporters.json_summary.then(|| {
            let mut out = vec![b'{'];
            format::write_json_summary(&mut out, b"total", of_files);
            for (path, row) in &rows {
                out.push(b',');
                format::write_json_summary(&mut out, path, Some(&row.summary));
            }
            out.extend_from_slice(b"}\n");
            let mut file = create("coverage-summary.json");
            file.write(&out);
            file
        });

        let failures: Vec<_> = ([lcov, json, summary].into_iter().flatten())
            .filter_map(|it| Some((it.name, it.finish().err()?)))
            .collect();

        let groups: Vec<_> = (self.options.thresholds_by_pattern.iter())
            .map(|(pattern, thresholds)| self.find_group(pattern, thresholds, &mut rows))
            .collect();
        let thresholds = &self.options.thresholds;
        if reporters.text {
            let widths = (rows.iter().map(|it| width_of(&it.1.name)))
                .chain(not_measured.iter().map(|it| width_of(&it.1)));
            let table = Table {
                width_of_names: widths.fold(Table::ALL_FILES.len(), usize::max),
                has_colors: settings.has_colors,
            };
            let mut out = Vec::new();
            table.write_head(&mut out, of_files, thresholds);
            for (_, row) in &rows {
                table.write_row(&mut out, row);
                out.push(b'\n');
            }
            for (_, name) in &not_measured {
                table.write_row_without_numbers(&mut out, name);
            }
            table.write_rule(&mut out);
            Output::flush();
            // A closed stderr is not a reason to fail the run.
            Output::error_writer().write_all(&out);
        }
        let mut is_ok = failures.is_empty();
        for (name, error) in failures {
            Output::err(error, "Failed to write {}", (name,));
        }
        let mut checked = (groups.iter().map(|it| it.thresholds).chain([thresholds]))
            .flat_map(|it| format::metrics(&all, it))
            .filter_map(|it| it.2);
        print_warnings(&warnings);
        if rows.is_empty() && !leaves_out_unchanged && checked.any(|it| it != 0.0) {
            if self.options.include_patterns.is_empty() && not_measured.is_empty() {
                warn!("No file is in the coverage report, so \"coverageThreshold\" is not checked");
            } else {
                err_generic!(
                    "No file is in the coverage report, so \"coverageThreshold\" is not met"
                );
                is_ok = false;
            }
        }
        is_ok &= check_rows(thresholds, rows.iter().map(|it| &it.1), None);
        for group in &groups {
            let members = group.rows.iter().map(|&it| &rows[it].1);
            is_ok &= check_rows(group.thresholds, members, Some(group.pattern));
            let pattern = quote(group.pattern);
            match &group.selection {
                _ if !group.rows.is_empty() => {}
                Selection::Only(it) if it.find_files().is_empty() => {
                    err_generic!("No file matches {} in \"coverageThreshold\"", pattern);
                    is_ok = false;
                }
                _ if rows.is_empty() => {}
                it if (not_measured.iter()).any(|file| self.filter.is_in(it, file.0)) => {
                    err_generic!(
                        "No file that matches {} is measured, so its thresholds are not met",
                        pattern,
                    );
                    is_ok = false;
                }
                _ if leaves_out_unchanged => {}
                _ => warn!(
                    "No file in the coverage report matches {}, so its thresholds are not checked",
                    pattern,
                ),
            }
        }
        Output::flush();
        is_ok
    }
}
