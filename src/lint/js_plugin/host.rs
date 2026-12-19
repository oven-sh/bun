//! The linter's interface to JavaScript plugins: loads them and runs their rules on a file.

use super::engine::{Engine, Vm, Work};
use super::rules::{About, Configured, FileSettings, Plugin, Rule, Schema};
use super::types::{NodeKind, Types, Wanted};
use super::wire::{self, ask, call, result};
use super::{ast, calls, directives, layouts, reports, schema, scopes, tokens};
use crate::ast::File;
use crate::code_path;
use crate::estree::{Dialect, is_typescript_estree};
use crate::fix::Fix;
use crate::language::{LanguageOptions, SourceType};
use crate::linter::{normalize_plugin_name, write_json};
use crate::options::Json;
use crate::rule::Kind;
use crate::selector::Selector;
use bun_core::printer::json_stringify;
use bun_core::strings::Utf16OffsetTable;
use bun_sort::SortByNumber;
use bun_threading::Guarded;
use core::cell::RefCell;
use rustc_hash::{FxHashMap, FxHashSet};
use std::borrow::Cow;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};

/// ESLint's `context.report()`.
#[derive(Clone, Debug)]
pub struct Report {
    /// The rule's index among the rules that were run.
    pub rule: u32,
    pub message: Vec<u8>,
    pub message_id: Option<Box<str>>,
    /// 1-based. `None` if the rule passed something that isn't a number.
    pub line: Option<u32>,
    /// 1-based, in UTF-16 code units. `None` in the same case as `line`.
    pub column: Option<u32>,
    /// `endLine` and `endColumn`.
    pub end: Option<(u32, u32)>,
    pub fix: Option<Fix>,
    pub suggestions: Vec<Suggested>,
}

/// An element of ESLint's `suggestions`.
#[derive(Clone, Debug)]
pub struct Suggested {
    pub message_id: Option<Box<str>>,
    /// `desc`
    pub message: Vec<u8>,
    /// `data` as JSON, if the rule passed any.
    pub data: Option<Vec<u8>>,
    pub fix: Fix,
}

/// Why a file has no reports.
#[derive(Clone, Debug)]
pub struct Failure {
    /// The index of the rule that threw, among the rules that were run.
    pub rule: Option<u32>,
    pub at: ThrownAt,
    pub message: Vec<u8>,
    /// The other rules that read something from the types that isn't known, if that's what this rule did.
    pub others: Vec<Failure>,
}

/// Where a rule was when it threw.
#[derive(Copy, Clone, Debug)]
pub enum ThrownAt {
    /// In its `create`.
    Create,
    /// In a listener, at a node on this line.
    Line(u32),
    /// At a node whose line can't be read, in a listener for code paths, or not in a rule at all.
    Unknown,
}

impl From<Vec<u8>> for Failure {
    fn from(message: Vec<u8>) -> Failure {
        Failure {
            rule: None,
            at: ThrownAt::Unknown,
            message,
            others: Vec::new(),
        }
    }
}

/// Parses a file's text again on the calling thread and passes the result to the callback. The callback isn't called if
/// the text can't be parsed.
pub type ParseAgain<'p> = dyn Fn(&mut dyn for<'f> FnMut(&'f File<'f>)) + Sync + 'p;

/// The JavaScript that a run has loaded, summed over all realms.
#[derive(Clone, Default, Debug)]
pub struct Loading {
    pub realms: u32,
    /// Files. A file that two realms load counts twice.
    pub modules: u64,
    /// Their total size.
    pub bytes: u64,
    /// The time it took to load plugins and processors.
    pub milliseconds: f64,
    /// The things that only the config file has, so a realm has to run the whole file to get them.
    pub need_config_file: Vec<Box<[u8]>>,
    /// How many texts were passed to ESLint's own `Linter`.
    pub linted_by_eslint: u64,
    /// [`Engine::sizes`]
    pub sizes: (usize, usize),
}

impl Loading {
    fn needs_config_file_for(&mut self, what: &[u8]) {
        if !self.need_config_file.iter().any(|it| **it == *what) {
            self.need_config_file.push(what.into());
        }
    }
}

struct Loaded {
    /// JSON: its location.
    location: Vec<u8>,
    /// Only the config file has it.
    needs_config_file: bool,
    first_rule: u32,
    plugin: Arc<Plugin>,
}

#[derive(Default)]
struct State {
    plugins: Vec<Loaded>,
    rules: u32,
    /// See [`ask::PRINTED`]
    printed: FxHashSet<Box<[u8]>>,
    /// See [`Engine::allow_extra_realm`]
    has_extra_realm: bool,
    /// The selectors that rules have listened for, indexed by number. `None` if it can't be parsed.
    selectors: Vec<Option<Arc<Selector>>>,
    /// Keyed by selector text.
    selector_numbers: FxHashMap<Box<[u8]>, u32>,
    loading: Loading,
    asked_for_types: Vec<AskedForTypes>,
    /// Only [`Host::refusals`] reads these two, after the last file.
    refusals: Vec<Refusal>,
    /// The paths of the files on which a rule [was refused](Host::refuse).
    files_with_refusals: FxHashSet<Box<[u8]>>,
    /// The kinds of node that rules have wanted a type of.
    wanted_types: Wanted,
    /// The rules that have wanted one. Only a file on which one of them runs, or one that
    /// [has asked for types](Host::has_asked_for_types), gets the types of these kinds up front.
    use_types: Vec<Arc<Rule>>,
}

impl State {
    /// Rules among `enabled` have wanted these.
    fn want_types(&mut self, wanted: &[WantedType], enabled: &[&Configured]) {
        for it in wanted {
            self.wanted_types.add(it.kind, it.is_contextual);
            let rule = enabled.get(it.rule as usize).map(|it| &it.rule);
            if let Some(rule) = rule.filter(|rule| !self.uses_types(rule)) {
                self.use_types.push(Arc::clone(rule));
            }
        }
    }

    fn uses_types(&self, rule: &Arc<Rule>) -> bool {
        self.use_types.iter().any(|it| Arc::ptr_eq(it, rule))
    }

    fn has_asked_for_types(&self, rule: &Arc<Rule>) -> bool {
        (self.asked_for_types.iter()).any(|it| Arc::ptr_eq(&it.rule, rule))
    }
}

/// [`ask::WANTED_TYPE`]
struct WantedType {
    kind: NodeKind,
    is_contextual: bool,
    /// The position of the rule.
    rule: u32,
}

/// What the notifications of a run say.
#[derive(Default)]
struct Notes {
    wanted: Vec<WantedType>,
    /// [`ask::TRIAL_REFUSED`]: the positions of the rules.
    refused: Vec<u32>,
}

/// The numbers in `details`, which are in decimal with a space between. 0 for one that's missing.
fn decimals<const N: usize>(details: &[u8]) -> [u32; N] {
    let mut numbers = [0u32; N];
    let mut at = 0;
    for byte in details {
        match (byte, numbers.get_mut(at)) {
            (b' ', _) => at += 1,
            (digit, Some(number)) => {
                *number =
                    (number.wrapping_mul(10)).wrapping_add(u32::from(digit.wrapping_sub(b'0')));
            }
            (_, None) => {}
        }
    }
    numbers
}

/// What [`Host::run_on_block`] returns.
pub enum Ran {
    Reports(Vec<Report>),
    /// A rule that [got types on trial](Host::types_for) wants a type, and the file has none. What the rules did
    /// doesn't count.
    NeedsTypes,
}

/// A rule that [has asked for types](Host::has_asked_for_types).
struct AskedForTypes {
    rule: Arc<Rule>,
    /// [`Host::skip_for_types`]
    was_skipped: bool,
}

/// [`Host::refuse`]
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Refusal {
    rule: Box<[u8]>,
    unknown: Box<[u8]>,
}

/// A rule that didn't run on some file because of what it read from the types.
pub struct Refused {
    pub id: Box<[u8]>,
    /// What it read that isn't known, in all files. It's sorted.
    pub unknown: Vec<Box<[u8]>>,
}

/// [`Host::refusals`]
pub struct Refusals {
    /// Sorted by name.
    pub rules: Vec<Refused>,
    /// On how many files any of them didn't run.
    pub files: usize,
}

/// The start of the error that `getParserServices` in `@typescript-eslint/utils` throws, in every version.
const NEEDS_TYPES_ERROR_PREFIX: &[u8] = b"You have used a rule which requires ";
/// What follows it in the error of `refuse` in `worker/main.js`. Then comes what the rule read.
const UNKNOWN_TYPE_INFORMATION: &[u8] = b"type information that bun lint does not have: ";

/// What follows [`NEEDS_TYPES_ERROR_PREFIX`] in `thrown`, the message of an error.
fn type_request(thrown: &[u8]) -> Option<&[u8]> {
    // With an oxlint config, the error's class precedes the message.
    let message = thrown.strip_prefix(b"Error: ").unwrap_or(thrown);
    message.strip_prefix(NEEDS_TYPES_ERROR_PREFIX)
}

/// A run's plugins, shared by all threads.
pub struct Host<'e> {
    pub(super) engine: &'e dyn Engine,
    cwd: Vec<u8>,
    /// True if [`Host::loading`] will be read.
    measures: bool,
    /// True if any rule [has asked for types](Host::has_asked_for_types).
    has_been_asked_for_types: AtomicBool,
    state: Guarded<State>,
}

pub(super) fn number(json: Option<&Json>) -> Option<u32> {
    match json {
        // ESLint can have a column of -1, which becomes `u32::MAX`.
        Some(Json::Number(n)) if *n < 0.0 => Some((*n as i64) as u32),
        Some(Json::Number(n)) => Some(*n as u32),
        _ => None,
    }
}

/// The work of [`Host::for_each`].
struct IndexedWork<'e> {
    /// The heavy files, then the others.
    lists: [Vec<usize>; 2],
    /// How many of each have been taken.
    next: [AtomicUsize; 2],
    work: &'e (dyn Fn(usize) + Sync),
}

impl IndexedWork<'_> {
    fn has_remaining(&self, list: usize) -> bool {
        self.next[list].load(Ordering::Relaxed) < self.lists[list].len()
    }

    fn take(&self, list: usize) -> bool {
        let next = self.lists[list].get(self.next[list].fetch_add(1, Ordering::Relaxed));
        next.map(|&it| (self.work)(it)).is_some()
    }
}

impl Work for IndexedWork<'_> {
    fn has_heavy(&self) -> bool {
        self.has_remaining(0)
    }

    fn heavy(&self) -> bool {
        self.take(0)
    }

    fn light(&self, _realm: usize) -> bool {
        self.take(1)
    }

    fn needs_realms(&self) -> bool {
        self.has_remaining(1)
    }
}

/// Whether rules get the types of all kinds of node.
#[derive(Copy, Clone)]
enum AllKinds {
    No,
    Yes,
}

/// The arguments of [`Host::run_on_block`] other than the file.
#[derive(Copy, Clone)]
struct RunOptions<'h> {
    settings: &'h FileSettings,
    enabled: &'h [&'h Configured],
    wants_fixes: bool,
    physical_path_len: Option<usize>,
    types: Option<&'h Types>,
    notes: &'h Guarded<Notes>,
}

const PLUGIN_PROTOCOL_ERROR: &[u8] =
    b"Internal error while running JavaScript plugins. This is a bug in Bun.";

impl<'e> Host<'e> {
    /// `cwd` is ESLint's `context.cwd`.
    pub fn with_engine(engine: &'e dyn Engine, cwd: &[u8]) -> Host<'e> {
        Host {
            engine,
            cwd: cwd.to_vec(),
            measures: false,
            has_been_asked_for_types: AtomicBool::new(false),
            state: Guarded::new(State::default()),
        }
    }

    /// Returns the same host, which tracks what's loaded if `measures` is set.
    pub fn measuring(self, measures: bool) -> Host<'e> {
        Host { measures, ..self }
    }

    pub(super) fn count_eslint_run(&self) {
        self.state.lock().loading.linted_by_eslint += 1;
    }

    /// Returns what has been loaded so far. Unless the host is [measuring](Host::measuring), only the number of realms
    /// is known.
    pub fn loading(&self) -> Loading {
        Loading {
            sizes: self.engine.sizes(),
            ..self.state.lock().loading.clone()
        }
    }

    /// Answers the requests that a realm can make during any kind of call. Returns `false` for any other request.
    pub(super) fn serve_common(&self, request: u32, details: &[u8], out: &mut Vec<u8>) -> bool {
        match request {
            ask::START => {
                self.state.lock().loading.realms += 1;
                schema::write_start(&self.cwd, self.measures, out);
            }
            ask::LAYOUTS => layouts::write(out),
            ask::PRINTED => {
                let mut state = self.state.lock();
                if state.has_extra_realm && !state.printed.insert(details.into()) {
                    out.push(b'1');
                }
            }
            ask::LOADED => {
                let parts = crate::json::parse(details);
                if let Some(
                    [
                        Json::Number(modules),
                        Json::Number(bytes),
                        Json::Number(time),
                    ],
                ) = parts.as_ref().and_then(Json::as_array)
                {
                    let loading = &mut self.state.lock().loading;
                    loading.modules += *modules as u64;
                    loading.bytes += *bytes as u64;
                    loading.milliseconds += *time;
                }
            }
            _ => return false,
        }
        true
    }

    /// [`Engine::expect`]
    pub fn expect(&self, files: usize, size: u64, most: usize) {
        self.engine.expect(files, size, most);
    }

    /// Announces rules that are going to run. Returns true if their modules leave memory to spare.
    /// `loads_more`: a realm also needs a parser, a processor or a config file.
    pub fn expect_rules<'r>(
        &self,
        rules: impl Iterator<Item = &'r Rule>,
        loads_more: bool,
    ) -> bool {
        let mut state = self.state.lock();
        let (mut seen, mut paths) = (FxHashSet::default(), Vec::new());
        let (mut are_all_known, mut saves) = (!loads_more, FxHashSet::default());
        for rule in rules {
            let of_plugin = || Some(&state.plugins.get(rule.plugin as usize)?.location[..]);
            let location = rule.location().or_else(of_plugin);
            if location.is_some_and(|it| !seen.insert(it)) {
                continue;
            }
            let location = location.and_then(crate::json::parse);
            let location = location.as_ref();
            let location = location.map(|it| it.as_array().and_then(<[_]>::first).unwrap_or(it));
            let path =
                location.and_then(|it| it.get(b"module").or_else(|| it.get(b"config"))?.as_str());
            let known = path.and_then(saves_memory);
            are_all_known &= known.is_some();
            saves.extend(known.flatten());
            paths.extend(path.map(<[u8]>::to_vec));
        }
        let has_extra_realm = are_all_known && !saves.is_empty();
        state.has_extra_realm = has_extra_realm;
        drop(state);
        if has_extra_realm {
            self.engine.allow_extra_realm();
        }
        self.engine
            .expect_modules(paths, are_all_known && saves.len() > 1);
        has_extra_realm
    }

    /// [`Engine::may_need_realm`]
    pub fn may_need_realm(&self, size: u64) {
        self.engine.may_need_realm(size);
    }

    /// [`Engine::needs_realm`]
    pub fn needs_realm(&self, size: u64) {
        self.engine.needs_realm(size);
    }

    /// [`Engine::report_realm_need`]
    pub fn report_realm_need(&self, size: u64, needed_realm: bool) {
        self.engine.report_realm_need(size, needed_realm);
    }

    /// [`Engine::work_off`]
    pub fn work_off(&self, work: &dyn Work, meanwhile: &mut dyn FnMut()) -> Result<(), Vec<u8>> {
        self.engine.work_off(work, meanwhile)
    }

    /// [`Engine::realms_that_fit`]
    pub fn realms_that_fit(&self) -> usize {
        self.engine.realms_that_fit()
    }

    /// [`Engine::busy`]
    pub fn busy(&self) -> usize {
        self.engine.busy()
    }

    /// Calls `work` with every number below `count`, on threads that have a realm. `is_heavy` tells whether the file
    /// with that number is [`HEAVY`](super::HEAVY).
    pub fn for_each(
        &self,
        count: usize,
        is_heavy: &dyn Fn(usize) -> bool,
        work: &(dyn Fn(usize) + Sync),
    ) {
        let (heavy, light) = (0..count).partition(|&it| is_heavy(it));
        let indexed_work = IndexedWork {
            lists: [heavy, light],
            next: Default::default(),
            work,
        };
        // Without a realm, each file fails with a message that explains why.
        if self.engine.work_off(&indexed_work, &mut || ()).is_err() {
            indexed_work.finish_here();
        }
    }

    /// True if `rule` has asked for types. From then on it only runs on files that have types or can get them.
    pub fn has_asked_for_types(&self, rule: &Arc<Rule>) -> bool {
        self.has_been_asked_for_types.load(Ordering::Relaxed)
            && self.state.lock().has_asked_for_types(rule)
    }

    /// True if a rule gets types from `file`'s `parserServices`, provided the file is linted with types.
    pub(crate) fn hands_out_types(file: &File) -> bool {
        is_typescript_estree(file)
    }

    /// True if `thrown`, the message of an error that `rule` threw, means the rule needs types. From then on the rule
    /// [has asked](Host::has_asked_for_types).
    pub fn asks_for_types(&self, rule: &Arc<Rule>, thrown: &[u8]) -> bool {
        if type_request(thrown).is_none() {
            return false;
        }
        let mut state = self.state.lock();
        if !state.has_asked_for_types(rule) {
            state.asked_for_types.push(AskedForTypes {
                rule: Arc::clone(rule),
                was_skipped: false,
            });
        }
        self.has_been_asked_for_types.store(true, Ordering::Relaxed);
        true
    }

    /// What a rule read from the types that isn't known, if that's why it threw the error with the message `thrown`.
    pub fn unknown_type_information(thrown: &[u8]) -> Option<&[u8]> {
        type_request(thrown)?.strip_prefix(UNKNOWN_TYPE_INFORMATION)
    }

    /// `rule`, which [has asked for types](Host::has_asked_for_types), didn't run on a file that has none.
    pub(crate) fn skip_for_types(&self, rule: &Arc<Rule>) {
        let mut state = self.state.lock();
        let mut asked = state.asked_for_types.iter_mut();
        if let Some(asked) = asked.find(|it| Arc::ptr_eq(&it.rule, rule)) {
            asked.was_skipped = true;
        }
    }

    /// `rule` didn't run on the file at `path` because it read [`unknown`](Host::unknown_type_information). That says
    /// nothing about other files: the rule is tried on each.
    pub(crate) fn refuse(&self, rule: &Rule, unknown: &[u8], path: &[u8]) {
        let mut state = self.state.lock();
        let mut known = state.refusals.iter();
        if !known.any(|it| it.rule == rule.id && *it.unknown == *unknown) {
            state.refusals.push(Refusal {
                rule: rule.id.clone(),
                unknown: unknown.into(),
            });
        }
        if !state.files_with_refusals.contains(path) {
            state.files_with_refusals.insert(path.into());
        }
    }

    /// The names of the rules that [were skipped](Host::skip_for_types), sorted.
    pub fn rules_skipped_for_types(&self) -> Vec<Box<[u8]>> {
        let state = self.state.lock();
        let skipped = state.asked_for_types.iter().filter(|it| it.was_skipped);
        let mut rules: Vec<Box<[u8]>> = skipped.map(|it| it.rule.id.clone()).collect();
        crate::utils::sort::sort(&mut rules);
        // Each config file that imports a plugin has its own rules.
        rules.dedup();
        rules
    }

    /// The rules that [were refused](Host::refuse).
    pub fn refusals(&self) -> Refusals {
        let state = self.state.lock();
        let mut sorted: Vec<&Refusal> = state.refusals.iter().collect();
        crate::utils::sort::sort(&mut sorted);
        let mut rules: Vec<Refused> = Vec::new();
        for refusal in sorted {
            match rules.last_mut().filter(|it| it.id == refusal.rule) {
                Some(rule) => rule.unknown.push(refusal.unknown.clone()),
                None => rules.push(Refused {
                    id: refusal.rule.clone(),
                    unknown: vec![refusal.unknown.clone()],
                }),
            }
        }
        Refusals {
            rules,
            files: state.files_with_refusals.len(),
        }
    }

    /// The start of the answer to [`ask::TYPES`], which says which of the rules `enabled` get `parserServices` with
    /// types. `None` if none does.
    ///
    /// A rule that [has asked for types](Host::has_asked_for_types) gets them. With `offers`, so does every other rule,
    /// on trial: one that uses types only if there are any then uses them, as it does in ESLint. A rule on trial that
    /// reads what isn't known is `withdrawn` in the next run: it gets `parserServices` without types, as it does
    /// without `offers`. See [`Host::run_on_block`].
    ///
    /// It is [`Types::HEADER`] words, then positions: how many rules have asked, how much there is, 1 with `offers`,
    /// how many rules are withdrawn, then the positions of the rules that have asked and of those that are withdrawn.
    ///
    /// How much there is: 0 if `file` has no types, 1 for the kinds of node that rules have wanted the type of so far, 2
    /// for `all_kinds`.
    ///
    /// Without types, the rules still get `parserServices` that look as if there were types. That shows, without a type
    /// check, whether a rule reads something that isn't known.
    fn types_for<'a>(
        &self,
        file: &'a File<'a>,
        enabled: &[&Configured],
        all_kinds: AllKinds,
        offers: bool,
        withdrawn: &[u32],
    ) -> Option<Vec<u32>> {
        if !Self::hands_out_types(file) {
            return None;
        }
        let positions = (0..).zip(enabled);
        let mut asked = positions
            .filter(|it| self.has_asked_for_types(&it.1.rule))
            .map(|it| it.0)
            .peekable();
        if !offers && asked.peek().is_none() {
            return None;
        }
        let extent = match (file.types.is_some(), all_kinds) {
            (false, _) => 0,
            (true, AllKinds::No) => 1,
            (true, AllKinds::Yes) => 2,
        };
        let mut words = vec![0, extent, u32::from(offers), 0];
        words.extend(asked);
        let asked = words.len();
        // Only with `offers` is a rule that hasn't asked anything but withdrawn. One that another thread has seen ask
        // since it was withdrawn isn't withdrawn anymore.
        let withdrawn = withdrawn.iter().filter(|_| offers);
        let withdrawn = withdrawn.filter(|it| !words[Types::HEADER..asked].contains(it));
        let withdrawn: Vec<u32> = withdrawn.copied().collect();
        words.extend(&withdrawn);
        words[0] = (asked - Types::HEADER) as u32;
        words[3] = withdrawn.len() as u32;
        Some(words)
    }

    /// Adds to `types` what the rules `enabled` can learn about the types in `file`, which has some: of all kinds of
    /// node, or of those that rules have wanted a type of before, if one of these rules is such a rule or has asked
    /// for types. If another one wants a type, the rules run again.
    fn add_types<'a>(
        &self,
        types: &mut Types,
        file: &'a File<'a>,
        enabled: &[&Configured],
        all_kinds: AllKinds,
    ) {
        let wanted = match all_kinds {
            AllKinds::Yes => None,
            AllKinds::No => {
                let state = self.state.lock();
                let wants = |it: &&Configured| {
                    state.uses_types(&it.rule) || state.has_asked_for_types(&it.rule)
                };
                match !state.wanted_types.is_empty() && enabled.iter().any(wants) {
                    true => Some(state.wanted_types.clone()),
                    false => return,
                }
            }
        };
        types.add_nodes(file, wanted.as_ref());
    }

    /// The known plugins, each with its location: the `[directory, specifier, alias]` of [`Host::load`], or the
    /// `[location, null, prefix]` of [`Host::load_located`].
    pub fn plugins(&self) -> Vec<(Arc<Plugin>, Json)> {
        let state = self.state.lock();
        let located =
            |it: &Loaded| Some((Arc::clone(&it.plugin), crate::json::parse(&it.location)?));
        state.plugins.iter().filter_map(located).collect()
    }

    /// Loads a plugin. `specifier` is a path relative to `directory`, or a package name that's resolved from there.
    /// `alias` is the prefix of its rules, if that isn't the plugin's own name.
    pub fn load(
        &self,
        directory: &[u8],
        specifier: &[u8],
        alias: Option<&[u8]>,
    ) -> Result<Arc<Plugin>, Vec<u8>> {
        let mut location = b"[".to_vec();
        for part in [Some(directory), Some(specifier), alias] {
            match part {
                Some(part) => json_stringify(part, &mut location),
                None => location.extend_from_slice(b"null"),
            }
            location.push(b',');
        }
        location.pop();
        location.push(b']');
        self.load_from(location)
    }

    /// Returns the file that [`Host::load`] would load, with the path as Node.js writes it. Doesn't load anything.
    pub fn resolve(&self, directory: &[u8], specifier: &[u8]) -> Result<Vec<u8>, Vec<u8>> {
        let mut message = b"[[".to_vec();
        json_stringify(directory, &mut message);
        message.push(b',');
        json_stringify(specifier, &mut message);
        // `ONLY_RESOLVE`
        message.extend_from_slice(b",null],-1,null]");
        let mut found = Err(PLUGIN_PROTOCOL_ERROR.to_vec());
        self.engine
            .with_vm(0, &mut |vm| found = self.ask_to_load(vm, &message))?;
        let found = crate::json::parse(&found?);
        let file = found.as_ref().and_then(|it| it.get(b"file")?.as_str());
        file.map(<[u8]>::to_vec)
            .ok_or_else(|| PLUGIN_PROTOCOL_ERROR.to_vec())
    }

    /// Loads a plugin that an `eslint.config.js` has under `prefix`. `location` is its entry in `$jsPlugins`, where the
    /// script that evaluates such a file records where the plugin is. If it has `described`, a string with JSON that
    /// describes the plugin's contents, nothing is loaded yet.
    pub fn load_located(&self, location: &Json, prefix: &[u8]) -> Result<Arc<Plugin>, Vec<u8>> {
        let entries = location.as_object().unwrap_or_default().iter();
        let location_entries = entries.filter(|it| it.0 != b"described").cloned().collect();
        let mut location_json = b"[".to_vec();
        write_json(&mut location_json, &Json::Object(location_entries));
        location_json.extend_from_slice(b",null,");
        json_stringify(prefix, &mut location_json);
        location_json.push(b']');
        let described = location.get(b"described").and_then(Json::as_str);
        match described.and_then(crate::json::parse) {
            Some(described) => {
                Ok(self.register(location_json, &described, location.get(b"config").is_some()))
            }
            None => self.load_from(location_json),
        }
    }

    /// Registers the plugin at `location`, whose contents are `described`.
    fn register(
        &self,
        location: Vec<u8>,
        described: &Json,
        needs_config_file: bool,
    ) -> Arc<Plugin> {
        let mut state = self.state.lock();
        if let Some(known) = state.plugins.iter().find(|it| it.location == location) {
            return Arc::clone(&known.plugin);
        }
        let numbering = (state.plugins.len() as u32, state.rules);
        let plugin = Arc::new(plugin_from_description(
            described,
            numbering,
            needs_config_file,
        ));
        let first_rule = state.rules;
        state.rules += plugin.rules.len() as u32;
        state.plugins.push(Loaded {
            location,
            needs_config_file,
            first_rule,
            plugin: Arc::clone(&plugin),
        });
        plugin
    }

    fn load_from(&self, location: Vec<u8>) -> Result<Arc<Plugin>, Vec<u8>> {
        let known = |state: &State| {
            state
                .plugins
                .iter()
                .find(|it| it.location == location)
                .map(|it| Arc::clone(&it.plugin))
        };
        if let Some(plugin) = known(&self.state.lock()) {
            return Ok(plugin);
        }
        let mut loaded = Err(PLUGIN_PROTOCOL_ERROR.to_vec());
        self.engine
            .with_vm(0, &mut |vm| loaded = self.load_in(vm, &location, None))?;
        let described = crate::json::parse(&loaded?).ok_or(PLUGIN_PROTOCOL_ERROR)?;
        Ok(self.register(location, &described, false))
    }

    /// [`Rule::about`], also of a rule that no config object has a setting for.
    pub fn describe<'r>(&self, rule: &'r Rule) -> &'r About {
        if rule.about.get().is_none() {
            self.describe_plugin_of(rule);
        }
        rule.about()
    }

    fn describe_plugin_of(&self, rule: &Rule) {
        let state = self.state.lock();
        let Some(loaded) = state.plugins.get(rule.plugin as usize) else {
            return;
        };
        let (location, plugin) = (loaded.location.clone(), Arc::clone(&loaded.plugin));
        let needs_config_file = loaded.needs_config_file;
        drop(state);
        let mut described = None;
        // If it can't be loaded, the attempt to run the rule says why.
        let _ = self.engine.with_vm(0, &mut |vm| {
            described = self.load_in(vm, &location, None).ok();
        });
        let described = described.and_then(|it| crate::json::parse(&it));
        let rules = described
            .as_ref()
            .and_then(|it| it.get(b"rules")?.as_array());
        for it in rules.unwrap_or_default() {
            let name = it.get(b"name").and_then(Json::as_str);
            if let Some(rule) = name.and_then(|it| plugin.rule(it)) {
                rule.about.get_or_init(|| about(it, needs_config_file));
            }
        }
    }

    /// Makes `vm` load the plugin at `location`. `numbering` is its index among the plugins and the number of its first
    /// rule, once it has them. Returns the plugin's description.
    fn load_in(
        &self,
        vm: &mut dyn Vm,
        location: &[u8],
        numbering: Option<(usize, u32)>,
    ) -> Result<Vec<u8>, Vec<u8>> {
        let numbering_json = numbering.map_or_else(
            || "null,null".to_owned(),
            |(position, first_rule)| format!("{position},{first_rule}"),
        );
        self.ask_to_load(
            vm,
            &[b"[", location, b",", numbering_json.as_bytes(), b"]"].concat(),
        )
    }

    fn ask_to_load(&self, vm: &mut dyn Vm, message: &[u8]) -> Result<Vec<u8>, Vec<u8>> {
        let returned = vm.call(call::LOAD, message, &mut |request, details, out| {
            self.serve_common(request, details, out);
        })?;
        match returned.split_first() {
            Some((&result::DONE, described)) => Ok(described.to_vec()),
            Some((&result::FAILED, why)) => Err(why.to_vec()),
            _ => Err(PLUGIN_PROTOCOL_ERROR.to_vec()),
        }
    }

    /// Takes a JSON list of selector strings and appends the answer to [`ask::SELECTORS`].
    fn describe_selectors(&self, texts: &[u8], out: &mut Vec<u8>) {
        let texts = crate::json::parse(texts);
        let mut state = self.state.lock();
        out.push(b'[');
        for (i, text) in texts
            .as_ref()
            .and_then(Json::as_array)
            .unwrap_or_default()
            .iter()
            .enumerate()
        {
            if i > 0 {
                out.push(b',');
            }
            let text = text.as_str().unwrap_or_default();
            let known = state
                .selector_numbers
                .get(text)
                .and_then(|&it| Some((it, state.selectors.get(it as usize)?.clone()?)));
            let parsed = match known {
                Some(known) => Ok(known),
                None => Selector::parse(text).map(|selector| {
                    let (number, selector) = (state.selectors.len() as u32, Arc::new(selector));
                    state.selectors.push(Some(Arc::clone(&selector)));
                    state.selector_numbers.insert(text.into(), number);
                    (number, selector)
                }),
            };
            match parsed {
                Ok((number, _)) => {
                    out.extend_from_slice(number.to_string().as_bytes());
                }
                Err(error) => json_stringify(error.message(), out),
            }
        }
        out.push(b']');
    }

    fn selectors_at(&self, numbers: impl Iterator<Item = u32>) -> Vec<Option<Arc<Selector>>> {
        let mut numbers = numbers.peekable();
        if numbers.peek().is_none() {
            return Vec::new();
        }
        let state = self.state.lock();
        numbers
            .map(|it| state.selectors.get(it as usize)?.clone())
            .collect()
    }

    /// The indices of the plugins that a realm has to load for the rules `enabled`, ascending.
    fn plugins_to_load(enabled: &[&Configured]) -> Vec<u32> {
        let without_module = enabled.iter().filter(|it| it.rule.location().is_none());
        let mut positions: Vec<u32> = without_module.map(|it| it.rule.plugin).collect();
        positions.sort_numbers();
        positions.dedup();
        positions
    }

    /// Runs the rules `enabled` on `file`. `physical_path_len` is the length of the prefix of the file's path that is
    /// ESLint's `physicalFilename`, if that isn't the whole path. `wants_fixes: false` is ESLint's `disableFixes`. It
    /// doesn't depend on whether anyone reads the fixes, because being asked for a fix is part of what a rule does.
    /// `parse_again` is used if the calling thread has no realm: the thread that has one then parses the text itself.
    /// `offers_types`: see [`Host::types_for`]. The caller can lint the file with types if it has none.
    ///
    /// The rules can run several times. Only the last run counts, in which every rule did what it does with the
    /// `parserServices` that it got from the start:
    ///
    /// - A rule on trial read what isn't known: all run again, that one without types.
    /// - A rule that is withdrawn got to the types by way of another rule, as where rules share what they keep about
    ///   a file: all run again, and none is on trial.
    /// - A rule wanted the type of a new kind of node and got a stand-in: all run again with the types of such nodes,
    ///   or the caller lints the file with types.
    pub fn run_on_block<'a>(
        &self,
        file: &'a File<'a>,
        settings: &FileSettings,
        enabled: &[&Configured],
        wants_fixes: bool,
        physical_path_len: Option<usize>,
        parse_again: Option<&ParseAgain>,
        offers_types: bool,
    ) -> Result<Ran, Failure> {
        let notes = Guarded::new(Notes::default());
        let run = |types: Option<&Types>| {
            let run_options = RunOptions {
                settings,
                enabled,
                wants_fixes,
                physical_path_len,
                types,
                notes: &notes,
            };
            let size = file.text().len();
            let mut outcome = Err(Failure::from(PLUGIN_PROTOCOL_ERROR.to_vec()));
            if self.engine.thread_has_realm() {
                (self.engine).with_vm_here(size, &mut |vm| {
                    outcome = self.run_in(vm, file, &run_options)
                })?;
            } else if let Some(parse_again) = parse_again {
                self.engine.with_vm(size, &mut |vm| {
                    parse_again(&mut |file| outcome = self.run_in(vm, file, &run_options));
                })?;
            }
            outcome
        };
        let mut offers = offers_types;
        let mut withdrawn: Vec<u32> = Vec::new();
        let mut types = Types::default();
        // What the rules can learn is found once for the kinds of node that they have wanted a type of.
        let mut has_nodes = false;
        // With all kinds there are no new ones.
        let mut runs_with_new_kinds = 0;
        let outcome = loop {
            let all_kinds = match runs_with_new_kinds {
                0 | 1 => AllKinds::No,
                _ => AllKinds::Yes,
            };
            let header = self.types_for(file, enabled, all_kinds, offers, &withdrawn);
            let gets_types = header.is_some();
            types.header = header.unwrap_or_default();
            if gets_types && file.types.is_some() && !has_nodes {
                self.add_types(&mut types, file, enabled, all_kinds);
                has_nodes = true;
            }
            let outcome = run(gets_types.then_some(&types));
            let Notes {
                mut wanted,
                refused,
            } = std::mem::take(&mut *notes.lock());
            let known = withdrawn.len();
            if offers {
                let is_withdrawn = |at: &u32| withdrawn.contains(at);
                let of_withdrawn = refused.iter().any(is_withdrawn)
                    || wanted.iter().any(|it| is_withdrawn(&it.rule));
                if of_withdrawn {
                    offers = false;
                    continue;
                }
                for position in refused {
                    if !withdrawn.contains(&position) {
                        withdrawn.push(position);
                    }
                }
            }
            // What a rule wanted before it was withdrawn doesn't count.
            wanted.retain(|it| !withdrawn.contains(&it.rule));
            if !wanted.is_empty() && runs_with_new_kinds < 2 {
                self.state.lock().want_types(&wanted, enabled);
                // Only a rule on trial wants a type where there are none: one that has asked throws.
                if offers && file.types.is_none() {
                    return Ok(Ran::NeedsTypes);
                }
                runs_with_new_kinds += 1;
                types.clear_nodes();
                has_nodes = false;
                continue;
            }
            if withdrawn.len() == known {
                break outcome;
            }
        };
        let (reports, used) = outcome?;
        scopes::mark_used(file, used.into_iter());
        Ok(Ran::Reports(reports))
    }

    /// Returns the reports and the indices of the variables that rules marked as used.
    fn run_in<'a>(
        &self,
        vm: &mut dyn Vm,
        file: &'a File<'a>,
        run_options: &RunOptions,
    ) -> Result<(Vec<Report>, Vec<u32>), Failure> {
        let RunOptions {
            settings,
            enabled,
            wants_fixes,
            physical_path_len,
            types,
            notes,
        } = *run_options;
        let text = file.text();
        let offsets = Utf16OffsetTable::without_bom(text);
        let has_bom = text.starts_with(b"\xEF\xBB\xBF");
        let path = file.path();
        let plugins = Self::plugins_to_load(enabled);
        let mut message =
            Vec::with_capacity(24 + (plugins.len() + enabled.len()) * 4 + path.len() + text.len());
        let is_espree = Dialect::of(file) == Dialect::Espree;
        let flags = u32::from(wants_fixes)
            | (u32::from(has_bom) << 1)
            | (u32::from(is_espree) << 2)
            | (u32::from(settings.sources.is_some()) << 3)
            | (u32::from(file.language().is_oxlint()) << 4)
            | (source_type_for_oxlint(file) << 5)
            | (u32::from(ast::shortens_nodes(file)) << 8)
            | (u32::from(types.is_some_and(Types::names_rules)) << 9)
            | (u32::from(file.language().eslint_major < 10) << 10)
            | (u32::from(crate::estree::has_start_end(file)) << 11)
            | (u32::from(types.is_some_and(Types::offers)) << 12);
        wire::words(
            &mut message,
            &[
                flags,
                plugins.len() as u32,
                settings.id,
                enabled.len() as u32,
                path.len() as u32,
                physical_path_len.unwrap_or(path.len()).min(path.len()) as u32,
            ],
        );
        wire::words(&mut message, &plugins);
        for configured in enabled {
            wire::words(&mut message, &[configured.id]);
        }
        message.extend_from_slice(path);
        message.extend_from_slice(if has_bom { &text[3..] } else { text });

        let mut nodes = None;
        // The result of `code_path::estree::analyze` for the file.
        let mut code_paths: Option<Vec<u32>> = None;
        let reported = RefCell::new(Vec::new());
        let mut serve = |request: u32, details: &[u8], out: &mut Vec<u8>| match request {
            _ if self.serve_common(request, details, out) => {}
            ask::SETTINGS => out.extend_from_slice(&settings.json),
            ask::CONFIGURED => {
                let position = std::str::from_utf8(details)
                    .ok()
                    .and_then(|it| it.parse::<usize>().ok());
                if let Some(configured) = position.and_then(|it| enabled.get(it)) {
                    out.extend_from_slice(&configured.json);
                }
            }
            ask::SELECTORS => self.describe_selectors(details, out),
            ask::LISTEN => {
                let words: Vec<u32> = (details.as_chunks::<4>().0.iter())
                    .map(|it| u32::from_le_bytes(*it))
                    .collect();
                let selectors = self.selectors_at(calls::selector_numbers(&words));
                let selectors: Vec<Option<&Selector>> =
                    selectors.iter().map(Option::as_deref).collect();
                let known = calls::Known {
                    nodes: &mut nodes,
                    code_paths: &mut code_paths,
                };
                calls::listen(file, &offsets, &words, &selectors, known, out);
            }
            ask::REPORTS => reports::read(details, &offsets, &mut reported.borrow_mut()),
            ask::CONFIG_COMMENTS => directives::write(file, &offsets, out),
            ask::TYPES => {
                if let Some(types) = types {
                    wire::words(out, &types.header);
                    wire::words(out, &types.rows);
                }
            }
            ask::TYPE_NAMES => out.extend_from_slice(types.map_or(&[][..], |it| &it.names)),
            ask::CONTEXTUAL_TYPES => wire::words(out, types.map_or(&[][..], |it| &it.contextual)),
            ask::TYPE_VALUES => out.extend_from_slice(types.map_or(&[][..], |it| &it.values)),
            ask::WANTED_TYPE => {
                let [node, parent, is_contextual, rule] = decimals(details);
                notes.lock().wanted.push(WantedType {
                    kind: [node as u8, parent as u8],
                    is_contextual: is_contextual != 0,
                    rule,
                });
            }
            ask::TRIAL_REFUSED => notes.lock().refused.push(decimals::<1>(details)[0]),
            ask::TOKENS => tokens::write(file, &offsets, out),
            ask::COMMENTS => tokens::write_comments(file, &offsets, out),
            ask::SCOPES => {
                if let Some(numbered) = &nodes {
                    scopes::write(file, &offsets, numbered, &settings.globals, out);
                }
            }
            ask::LIB_VARIABLES => {
                // typescript-eslint defines the `const` in `x as const` after the libraries.
                let for_const = LanguageOptions::lib_name_count() as u32;
                let mut words = vec![for_const + 1, 0];
                words.extend(file.language().lib_variable_entries());
                words.push(for_const << 2 | 1);
                words[1] = words.len() as u32 - 2;
                wire::words(out, &words);
            }
            ask::LIB_VARIABLE => {
                let entry = match details {
                    b"const" => Some((LanguageOptions::lib_name_count() as u32) << 2 | 1),
                    name => file.language().lib_variable_entry(name),
                };
                wire::words(out, entry.as_slice());
            }
            ask::LIB_NAME => {
                if let Ok(id) = <[u8; 4]>::try_from(details) {
                    let id = u32::from_le_bytes(id) as usize;
                    out.extend_from_slice(match id == LanguageOptions::lib_name_count() {
                        true => b"const",
                        false => LanguageOptions::lib_name(id),
                    });
                }
            }
            ask::CODE_PATHS => {
                if let Some(numbered) = &nodes {
                    let analyzed = code_paths
                        .get_or_insert_with(|| code_path::estree::analyze(file, numbered.view()));
                    wire::words(out, analyzed);
                }
            }
            _ => {}
        };
        loop {
            let returned = vm.call(call::LINT, &message, &mut serve)?;
            let Some((&kind, content)) = returned.split_first() else {
                return Err(PLUGIN_PROTOCOL_ERROR.to_vec().into());
            };
            if kind == result::DONE && content.is_empty() {
                return Ok((reported.take(), Vec::new()));
            }
            let Some(parts) = crate::json::parse(content).and_then(Json::into_array) else {
                return Err(PLUGIN_PROTOCOL_ERROR.to_vec().into());
            };
            match kind {
                result::DONE => {
                    let used = parts.iter().filter_map(|it| number(Some(it)));
                    return Ok((reported.take(), used.collect()));
                }
                result::FAILED => {
                    let mut failures = parts.chunks(3).map(|parts| Failure {
                        rule: number(parts.first()),
                        at: match (parts.get(2), number(parts.get(2))) {
                            (Some(Json::String(_)), _) => ThrownAt::Create,
                            (_, Some(line)) => ThrownAt::Line(line),
                            _ => ThrownAt::Unknown,
                        },
                        message: parts
                            .get(1)
                            .and_then(Json::as_str)
                            .unwrap_or_default()
                            .to_vec(),
                        others: Vec::new(),
                    });
                    let Some(first) = failures.next() else {
                        return Err(PLUGIN_PROTOCOL_ERROR.to_vec().into());
                    };
                    return Err(Failure {
                        others: failures.collect(),
                        ..first
                    });
                }
                result::NEEDS_PLUGINS if !parts.is_empty() => {
                    for position in parts.iter().filter_map(|it| number(Some(it))) {
                        let mut state = self.state.lock();
                        let Some(plugin) = state.plugins.get(position as usize) else {
                            return Err(PLUGIN_PROTOCOL_ERROR.to_vec().into());
                        };
                        let (location, first_rule) = (plugin.location.clone(), plugin.first_rule);
                        if plugin.needs_config_file {
                            let what = [b"the plugin \"", &plugin.plugin.name[..], b"\""].concat();
                            state.loading.needs_config_file_for(&what);
                        }
                        drop(state);
                        self.load_in(vm, &location, Some((position as usize, first_rule)))?;
                    }
                }
                result::NEEDS_SETTINGS => {
                    let Some(sources) = &settings.sources else {
                        return Err(PLUGIN_PROTOCOL_ERROR.to_vec().into());
                    };
                    let id = settings.id.to_string();
                    let parts: [&[u8]; 7] = [
                        b"[",
                        id.as_bytes(),
                        b",",
                        &settings.json,
                        b",",
                        sources,
                        b"]",
                    ];
                    let loaded = vm.call(call::LOAD_SETTINGS, &parts.concat(), &mut serve)?;
                    match loaded.split_first() {
                        Some((&result::DONE, _)) => {}
                        Some((&result::FAILED, why)) => return Err(why.to_vec().into()),
                        _ => return Err(PLUGIN_PROTOCOL_ERROR.to_vec().into()),
                    }
                    let loading = &mut self.state.lock().loading;
                    loading.needs_config_file_for(b"\"settings\"");
                }
                _ => return Err(PLUGIN_PROTOCOL_ERROR.to_vec().into()),
            }
        }
    }
}

/// How oxlint treats the file: 0 for a module, 1 for a script, 2 for CommonJS, plus 4 if it can't have JSX. 0 with any
/// other config.
fn source_type_for_oxlint<'a>(file: &'a File<'a>) -> u32 {
    if !file.language().is_oxlint() {
        return 0;
    }
    let source_type = match crate::utils::oxlint::source_type(file) {
        SourceType::Module => 0,
        SourceType::Script => 1,
        SourceType::CommonJs => 2,
    };
    let has_no_jsx = matches!(
        file.path(),
        [.., b'.', b't', b's'] | [.., b'.', b'c' | b'm', b't', b's']
    );
    source_type | (u32::from(has_no_jsx) << 2)
}

/// `Some` if the module at `path` is of a package whose rules don't compare a file with those that were linted before, and take
/// little memory. It has the name if the package requires more that isn't used than a realm takes.
fn saves_memory(path: &[u8]) -> Option<Option<&'static [u8]>> {
    const PACKAGES: &[(&[u8], bool)] = &[
        (b"@eslint-community/eslint-plugin-eslint-comments", false),
        (b"@next/eslint-plugin-next", true),
        (b"@tanstack/eslint-plugin-query", true),
        (b"@typescript-eslint/eslint-plugin", true),
        (b"@vitest/eslint-plugin", true),
        (b"eslint", false),
        (b"eslint-plugin-ava", false),
        (b"eslint-plugin-es-x", true),
        (b"eslint-plugin-flowtype", false),
        (b"eslint-plugin-i18next", false),
        (b"eslint-plugin-jest", true),
        (b"eslint-plugin-jsx-a11y", true),
        (b"eslint-plugin-no-only-tests", false),
        (b"eslint-plugin-playwright", false),
        (b"eslint-plugin-promise", false),
        (b"eslint-plugin-react", true),
        (b"eslint-plugin-react-hooks", true),
        (b"eslint-plugin-react-refresh", false),
        (b"eslint-plugin-regexp", true),
        (b"eslint-plugin-simple-import-sort", false),
        (b"eslint-plugin-storybook", false),
        (b"eslint-plugin-testing-library", true),
        (b"eslint-plugin-unicorn", true),
        (b"eslint-plugin-unused-imports", true),
    ];
    let package = bun_paths::package_of(path)?;
    let (name, saves) = *PACKAGES.iter().find(|it| it.0 == package)?;
    Some(saves.then_some(name))
}

/// `it` is an entry of the `rules` of [`plugin_from_description`].
fn about(it: &Json, needs_config_file: bool) -> About {
    About {
        kind: match it.get(b"type").and_then(Json::as_str) {
            Some(b"problem") => Some(Kind::Problem),
            Some(b"suggestion") => Some(Kind::Suggestion),
            Some(b"layout") => Some(Kind::Layout),
            _ => None,
        },
        is_fixable: it.get(b"fixable").and_then(Json::as_bool) == Some(true),
        has_suggestions: it.get(b"hasSuggestions").and_then(Json::as_bool) == Some(true),
        schema: match it.get(b"schema") {
            None | Some(Json::Null) => Schema::None,
            Some(Json::Bool(false)) => Schema::Any,
            Some(schema) => Schema::Json(schema.clone()),
        },
        default_options: it
            .get(b"defaultOptions")
            .and_then(Json::as_array)
            .unwrap_or_default()
            .to_vec(),
        deprecated: it.get(b"deprecated").map(|deprecated| {
            let replaced_by = it.get(b"replacedBy").cloned().unwrap_or(Json::Null);
            Box::new((deprecated.clone(), replaced_by))
        }),
        needs_config_file: needs_config_file && it.get(b"at").is_none(),
        location: it.get(b"at").map(|at| {
            let mut rule_location_json = Vec::new();
            write_json(&mut rule_location_json, at);
            rule_location_json.into()
        }),
    }
}

/// Reads a plugin's description:
/// `{ name, isAlias, id, file, export, hasNothing, rules: [{ name, at, type, fixable, hasSuggestions, schema, .. }] }`,
/// where `..` is `defaultOptions`, `deprecated` and `replacedBy`. The rules are numbered from `first`, in that order.
/// `position` is the plugin's index. `needs_config_file` means no module exports it.
fn plugin_from_description(
    described: &Json,
    (position, first): (u32, u32),
    needs_config_file: bool,
) -> Plugin {
    let name = described
        .get(b"name")
        .and_then(Json::as_str)
        .unwrap_or_default();
    let name = match described.get(b"isAlias").and_then(Json::as_bool) {
        Some(true) => Cow::Borrowed(name),
        _ => normalize_plugin_name(name),
    };
    let name = &*name;
    let rules = described
        .get(b"rules")
        .and_then(Json::as_array)
        .unwrap_or_default();
    // `--rulesdir` rules belong to a plugin without a name and have no prefix.
    let separator: &[u8] = if name.is_empty() { b"" } else { b"/" };
    let rule = |(i, it): (usize, &Json)| {
        Arc::new(Rule {
            id: [
                name,
                separator,
                it.get(b"name").and_then(Json::as_str).unwrap_or_default(),
            ]
            .concat()
            .into(),
            about: match it.get(b"isLazy") {
                Some(_) => OnceLock::new(),
                None => OnceLock::from(about(it, needs_config_file)),
            },
            plugin: position,
            index: first + i as u32,
        })
    };
    let mut rules: Vec<Arc<Rule>> = rules.iter().enumerate().map(rule).collect();
    crate::utils::sort::sort_by(&mut rules, |a, b| a.id.cmp(&b.id));
    Plugin {
        name: name.into(),
        location: described.get(b"file").map(|file| {
            let exported = described.get(b"export").cloned();
            Json::Object(vec![
                (b"module".to_vec(), file.clone()),
                (
                    b"export".to_vec(),
                    exported.unwrap_or(Json::Array(Vec::new())),
                ),
            ])
        }),
        id: (described.get(b"id").and_then(Json::as_str)).map(Into::into),
        has_no_plugin_properties: described.get(b"hasNothing").and_then(Json::as_bool)
            == Some(true),
        rules,
    }
}
