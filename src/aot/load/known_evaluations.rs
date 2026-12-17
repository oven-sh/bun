mod evaluator;
mod scripts;
mod settled;
mod strings;
mod values;

use bun_sort::{SharedSort, SortByNumber};
use std::cmp::Reverse;
use std::rc::Rc;

use bun_core::strings::{contains, index_of_any, split};
use bun_sema::atom::{Atom, Interner, known};
use bun_sema::check::services::SignatureKind;
use bun_sema::fold::Constant;
use bun_sema::hir::{
    ArenaFew, BinOp, CallId, Chain, EvaluatingKind, ExprId, ExprKind, File, FileBuilder, FnBody,
    FnId, FnKind, Keyword, KnownEvaluation, PatKind, StmtKind, TypeNodeKind, UnOp,
};
use bun_sema::resolve::TreeChange;
use bun_sema::session::Arena;
use bun_sema_parser::{AppendedExpression, AppendedKind, parse_appended_expressions};
use rustc_hash::{FxHashMap, FxHashSet};

use self::evaluator::{Evaluator, TEXT_PER_SOURCE};
use self::scripts::{Script, rename_commonjs_names};
pub(crate) use self::settled::find_settled_evals;
use crate::engine::describe_regexp_syntax_error;
use crate::load::import_functions::declares;
use crate::load::react_compiler::module_items::finish_file;

const MAX_NESTED_TEXTS: u32 = 8;

pub(crate) fn may_need_scope_around(code: &[u8]) -> bool {
    contains(code, b"#") || contains(code, b"eval")
}

pub(crate) struct CodeBeside<'a> {
    pub path: &'a [u8],
    pub read_file: &'a dyn Fn(&[u8]) -> Option<Vec<u8>>,
    /// Reads a file that the code names by its whole path, which may lie anywhere.
    pub read_file_at_whole_path: &'a dyn Fn(&[u8]) -> Option<Vec<u8>>,
    /// Is told of each file that a compiled text comes from.
    pub note_source_of_text: Option<&'a dyn Fn(&[u8])>,
}

/// The files that the texts come out of, each with the calls that they are passed to. `found` says how often the evaluator
/// comes by each text: where several files give the same one, it comes by it less often without any of them.
fn find_sources_of_texts<'s>(
    hir: &File<'s>,
    atoms: &Interner<'s>,
    beside: &CodeBeside<'_>,
    calls: &[EvaluatingCall],
    (first_call, text_allowance): (CallId, usize),
    read: &[Rc<[u8]>],
    found: &FxHashMap<FoundText, u32>,
) -> Vec<(Rc<[u8]>, Vec<CallId>)> {
    let find_without = |withheld: FxHashSet<Rc<[u8]>>| {
        let mut evaluator = Evaluator::new(hir, atoms, beside, calls, first_call, text_allowance);
        evaluator.withheld = withheld;
        evaluator.find_texts(calls);
        evaluator.times_found
    };
    let times = |found: &FxHashMap<FoundText, u32>, text: &FoundText| {
        found.get(text).copied().unwrap_or_default()
    };
    let mut sources: Vec<(Rc<[u8]>, FxHashSet<&FoundText>)> = Vec::new();
    for source in read {
        let left = find_without(FxHashSet::from_iter([Rc::clone(source)]));
        let texts = found
            .keys()
            .filter(|text| times(&left, text) < found[*text]);
        sources.push((Rc::clone(source), texts.collect()));
    }
    // A program that keeps what it made under its text makes it out of whichever file comes first.
    let is_explained = |text: &&FoundText| sources.iter().any(|it| it.1.contains(text));
    let unexplained: Vec<&FoundText> = found.keys().filter(|it| !is_explained(it)).collect();
    if !unexplained.is_empty() && read.len() > 1 {
        let without_any = find_without(read.iter().cloned().collect());
        for (source, texts) in &mut sources {
            let others = read.iter().filter(|it| *it != source);
            let with_one = find_without(others.cloned().collect());
            let added = unexplained.iter().copied();
            texts.extend(added.filter(|it| times(&with_one, it) > times(&without_any, it)));
        }
    }
    let sources = sources.into_iter();
    let with_calls =
        sources.map(|(source, texts)| (source, texts.into_iter().map(|it| it.0).collect()));
    with_calls.collect()
}

type FoundText = (CallId, Vec<Rc<[u8]>>);

struct EvaluatingCall {
    call: CallId,
    kind: EvaluatingKind,
    functions: Vec<FnId>,
}

fn find_names_of_eval(hir: &File<'_>) -> FxHashSet<Atom> {
    let mut names: FxHashSet<Atom> = FxHashSet::default();
    for decl in hir.var_decls.iter().filter(|it| it.init.is_some()) {
        if let PatKind::Ident(name) = hir[decl.pat].kind
            && is_eval_itself(hir, decl.init)
        {
            names.insert(name);
        }
    }
    for expression in hir.exprs.iter() {
        if let ExprKind::Assign {
            op: None,
            target,
            value,
        } = expression.kind
            && let ExprKind::Ident(name) = hir[target].kind
            && is_eval_itself(hir, value)
        {
            names.insert(name);
        }
    }
    names.remove(&known::eval);
    names
}

fn is_eval_itself(hir: &File<'_>, expression: ExprId) -> bool {
    let expression = hir.skip_type_assertions(expression);
    matches!(hir[expression].kind, ExprKind::Ident(known::eval))
        || is_indirect_eval(hir, expression)
}

fn is_indirect_eval(hir: &File<'_>, callee: ExprId) -> bool {
    match hir[callee].kind {
        ExprKind::Binary {
            op: BinOp::Comma,
            right,
            ..
        } => is_eval_itself(hir, right),
        ExprKind::Dot {
            obj,
            name: known::eval,
            chain: Chain::No,
            ..
        } => matches!(
            hir[hir.skip_type_assertions(obj)].kind,
            ExprKind::Ident(known::globalThis)
        ),
        _ => false,
    }
}

fn find_evaluating_calls(hir: &File<'_>) -> Vec<EvaluatingCall> {
    let mut found: Vec<(u32, CallId, EvaluatingKind)> = Vec::new();
    let names_of_eval = find_names_of_eval(hir);
    for expression in hir.exprs.iter() {
        let (call, invocation) = match expression.kind {
            ExprKind::Call(call) => (call, SignatureKind::Call),
            ExprKind::New(call) => (call, SignatureKind::Construct),
            _ => continue,
        };
        if hir[call].chain != Chain::No || hir[call].args.is_empty() {
            continue;
        }
        let callee = hir.skip_type_assertions(hir[call].callee);
        match hir[callee].kind {
            ExprKind::Ident(known::eval) if invocation == SignatureKind::Call => {
                found.push((expression.pos, call, EvaluatingKind::DirectEval));
            }
            ExprKind::Ident(known::Function) => {
                found.push((expression.pos, call, EvaluatingKind::Function));
            }
            ExprKind::Ident(name)
                if invocation == SignatureKind::Call && names_of_eval.contains(&name) =>
            {
                found.push((expression.pos, call, EvaluatingKind::IndirectEval));
            }
            _ if invocation == SignatureKind::Call && is_indirect_eval(hir, callee) => {
                found.push((expression.pos, call, EvaluatingKind::IndirectEval));
            }
            _ => {}
        }
    }
    let is_of_function = |it: &(u32, CallId, EvaluatingKind)| it.2 == EvaluatingKind::Function;
    if found.iter().any(is_of_function) && declares(hir, known::Function) {
        found.retain(|it| !is_of_function(it));
    }
    if found.is_empty() {
        return Vec::new();
    }
    found.shared_sort();
    let functions = (0..hir.fns.len() as u32).map(FnId);
    let with_end =
        functions.filter_map(|it| Some((start_of_code(hir, it), end_of_body(hir, it)?, it)));
    let mut ranges: Vec<(u32, u32, FnId)> = with_end.collect();
    ranges.sort_by_number(|range| (range.0, Reverse(range.1)));
    let mut ranges = ranges.into_iter().peekable();
    let mut open: Vec<(u32, FnId)> = Vec::new();
    let calls = found.into_iter().map(|(pos, call, kind)| {
        while let Some((start, end, function)) = ranges.next_if(|range| range.0 <= pos) {
            open.retain(|outer| outer.0 > start);
            open.push((end, function));
        }
        open.retain(|around| around.0 > pos);
        EvaluatingCall {
            call,
            kind,
            functions: open.iter().map(|around| around.1).collect(),
        }
    });
    calls.collect()
}

fn find_ranges_of_classes(hir: &File<'_>) -> Vec<(u32, u32)> {
    let statements = hir.stmts.iter().filter_map(|it| match it.kind {
        StmtKind::Class(class) => Some((hir[class].text_start, it.loc.end)),
        _ => None,
    });
    let expressions = hir.exprs.iter().filter_map(|it| match it.kind {
        ExprKind::Class(class) => Some((hir[class].text_start, it.end)),
        _ => None,
    });
    let mut ranges: Vec<(u32, u32)> = statements.chain(expressions).collect();
    ranges.sort_numbers();
    ranges.dedup_by(|inner, outer| inner.1 <= outer.1);
    ranges
}

fn is_within(ranges: &[(u32, u32)], pos: u32) -> bool {
    let after = ranges.partition_point(|it| it.0 <= pos);
    after > 0 && pos < ranges[after - 1].1
}

fn start_of_code(hir: &File<'_>, function: FnId) -> u32 {
    match hir[function].kind {
        FnKind::Arrow => hir[function].start,
        _ => hir[function].anchor.max(hir[function].start),
    }
}

fn end_of_body(hir: &File<'_>, function: FnId) -> Option<u32> {
    match hir[function].body {
        FnBody::None => None,
        FnBody::Expr(expression) => Some(hir[expression].end),
        FnBody::Block(statements) => match hir.ids(statements).next_back() {
            Some(last) => Some(hir[last].loc.end),
            None => end_of_parameters(hir, function),
        },
    }
}

fn end_of_parameters(hir: &File<'_>, function: FnId) -> Option<u32> {
    let last = hir[function].params.iter().last()?;
    if hir[function].kind == FnKind::Arrow {
        return Some(hir[function].anchor);
    }
    let default = hir[last].default.some();
    Some(default.map_or(0, |it| hir[it].end).max(hir[last].loc.end))
}

fn text_of_expression(text: &[u8]) -> Option<&[u8]> {
    let is_part = |byte: &u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$');
    let length = text.iter().position(|it| !is_part(it))?;
    if length == 0 || text[0].is_ascii_digit() || !matches!(text[length], b'.' | b'(') {
        return None;
    }
    if &text[..length] == b"function" {
        return None;
    }
    let is_behind = |byte: &u8| *byte == b';' || byte.is_ascii_whitespace();
    let end = text.iter().rposition(|it| !is_behind(it))?;
    Some(&text[..=end])
}

fn begins_with_parenthesis(text: &[u8]) -> bool {
    let mut rest = text;
    loop {
        rest = rest.trim_ascii_start();
        if let Some(comment) = rest.strip_prefix(b"//") {
            let Some(end) = index_of_any(comment, b"\n\r") else {
                return false;
            };
            rest = &comment[end..];
        } else if let Some(comment) = rest.strip_prefix(b"/*") {
            let Some(end) = bun_core::strings::index_of(comment, b"*/") else {
                return false;
            };
            rest = &comment[end + 2..];
        } else {
            return rest.first() == Some(&b'(');
        }
    }
}

fn names_parameters(text: &[u8]) -> bool {
    let is_part = |&byte: &u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$');
    split(text, b",").all(|name| {
        let name = name.trim_ascii();
        name.first().is_some_and(|first| !first.is_ascii_digit()) && name.iter().all(is_part)
    })
}

fn text_of_function(arguments: &[Rc<[u8]>]) -> Option<Vec<u8>> {
    let (body, parameters) = arguments.split_last()?;
    if parameters.is_empty() && !contains(body, b"function") && !contains(body, b"=>") {
        return None;
    }
    if !parameters.iter().all(|it| names_parameters(it)) {
        return None;
    }
    let parameters = parameters.join(&b","[..]);
    Some(
        [
            b"function anonymous(",
            &parameters[..],
            b"\n) {\n",
            body,
            b"\n}",
        ]
        .concat(),
    )
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum TextForm {
    Function,
    Expression,
    Call,
    Script,
}

impl TextForm {
    fn kind(self) -> EvaluatingKind {
        match self {
            TextForm::Function => EvaluatingKind::Function,
            TextForm::Expression | TextForm::Call => EvaluatingKind::DirectEval,
            TextForm::Script => EvaluatingKind::IndirectEval,
        }
    }
}

struct EvaluatedText {
    call: CallId,
    form: TextForm,
    arguments: Vec<Rc<[u8]>>,
    text: Vec<u8>,
}

const FUNCTION_OF_SCRIPT: (&[u8], &[u8]) = (b"function () {", b"\n}");
const FUNCTION_OF_CALL: &[u8] = b"()=>";

fn may_name_source(text: &[u8]) -> bool {
    contains(text, b"sourceURL=") && (contains(text, b"//#") || contains(text, b"//@"))
}

fn may_have_html_comment(text: &[u8]) -> bool {
    let lines = text.split(|it| matches!(it, b'\n' | b'\r' | 0xA8 | 0xA9));
    contains(text, b"-->")
        && lines.into_iter().any(|line| {
            let line = line.trim_ascii_start();
            line.starts_with(b"-->") || contains(line, b"*/") && contains(line, b"-->")
        })
}

fn is_function_to_compile(
    file: &FileBuilder,
    atoms: &Interner<'_>,
    expressions_before: usize,
    root: ExprId,
    form: TextForm,
    other_names: [Atom; 2],
) -> bool {
    let function = match file[root].kind {
        ExprKind::Fn(function) if form == TextForm::Call => match file[function].body {
            FnBody::Expr(body) if matches!(file[body].kind, ExprKind::Call(_)) => function,
            _ => return false,
        },
        _ if form == TextForm::Call => return false,
        ExprKind::Fn(function) => function,
        ExprKind::Assign {
            op: None,
            target,
            value,
        } => {
            let mut holder = target;
            let mut names = 0;
            while let ExprKind::Dot { obj, .. } = file[holder].kind {
                (holder, names) = (obj, names + 1);
            }
            let is_place = names > 0 && matches!(file[holder].kind, ExprKind::Ident(_));
            match file[value].kind {
                ExprKind::Fn(function) if is_place => function,
                _ => return false,
            }
        }
        _ => return false,
    };
    let is_arrow = file[function].kind == FnKind::Arrow;
    let is_parameter = |name: Atom| {
        let mut params = file[function].params.iter();
        params.any(|it| matches!(file[file[it].pat].kind, PatKind::Ident(own) if own == name))
    };
    let is_call_target = |target: ExprId| matches!(file[target].kind, ExprKind::Call(_));
    let (first, last) = (file[root].pos, file[root].end);
    let own_statements = file.stmts.iter().rev().take_while(|it| it.start >= first);
    let has_call_target = own_statements
        .filter(|it| it.start < last)
        .any(|it| match it.kind {
            StmtKind::ForIn { left, .. } | StmtKind::ForOf { left, .. } => {
                matches!(file[left].kind, StmtKind::Expr(target) if is_call_target(target))
            }
            _ => false,
        });
    if has_call_target {
        return false;
    }
    let mut expressions = file.exprs[expressions_before..].iter();
    expressions.all(|it| match it.kind {
        ExprKind::Assign { target, .. } if is_call_target(target) => false,
        ExprKind::Unary {
            op: UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec,
            operand,
        } if is_call_target(operand) => false,
        ExprKind::Ident(known::eval) => false,
        ExprKind::Ident(name @ (known::require | known::module | known::exports)) => {
            is_parameter(name)
        }
        ExprKind::Ident(name) if other_names.contains(&name) => false,
        ExprKind::Regex { pattern, flags } => {
            describe_regexp_syntax_error(atoms.bytes(pattern), atoms.bytes(flags)).is_none()
        }
        ExprKind::Ident(known::arguments) => !is_arrow,
        ExprKind::This | ExprKind::NewTarget(_) => !is_arrow,
        ExprKind::Super => false,
        _ => true,
    })
}

fn find_used_results(file: &FileBuilder, calls: &[EvaluatingCall]) -> FxHashSet<CallId> {
    let evals = calls
        .iter()
        .filter(|it| it.kind == EvaluatingKind::IndirectEval);
    let mut used: FxHashSet<CallId> = evals.map(|it| it.call).collect();
    if used.is_empty() {
        return used;
    }
    for statement in file.stmts.iter() {
        if let StmtKind::Expr(expression) = statement.kind
            && let ExprKind::Call(call) = file[expression].kind
        {
            used.remove(&call);
        }
    }
    used
}

fn return_last_value(file: &mut FileBuilder, function: ExprId) {
    let Some(last) = scripts::last_statement(file, function) else {
        return;
    };
    if let StmtKind::Expr(value) = file[last].kind {
        file[last].kind = StmtKind::Return(value);
    }
}

pub(crate) fn write_known_evaluations<'s>(
    arena: &'s Arena,
    atoms: &Interner<'s>,
    hir: &mut File<'s>,
    is_module: bool,
    beside: &CodeBeside<'_>,
) -> TreeChange {
    if !hir.known_evaluations.is_empty()
        || hir.has_errors
        || hir.ran_out_of_stack
        || !(contains(&hir.text, b"eval") || contains(&hir.text, b"Function"))
    {
        return TreeChange::Unchanged;
    }
    let mut first_call = CallId(0);
    let imported: usize = (hir.imported_constants.iter())
        .map(|constant| match constant.value {
            Constant::String(text) => atoms.bytes(text).len(),
            _ => 0,
        })
        .sum();
    let mut text_allowance = (hir.text.len() + imported) * TEXT_PER_SOURCE;
    let mut change = TreeChange::Unchanged;
    for _ in 0..MAX_NESTED_TEXTS {
        let calls = find_evaluating_calls(hir);
        if calls.iter().all(|it| it.call.0 < first_call.0) {
            return change;
        }
        let next_call = CallId(hir.calls.len() as u32);
        let mut evaluator = Evaluator::new(hir, atoms, beside, &calls, first_call, text_allowance);
        let (found, left) = evaluator.find_texts(&calls);
        let sources = match beside.note_source_of_text {
            Some(_) if !found.is_empty() => {
                let read = evaluator.list_files_read();
                let limits = (first_call, text_allowance);
                let times = &evaluator.times_found;
                find_sources_of_texts(hir, atoms, beside, &calls, limits, &read, times)
            }
            _ => Vec::new(),
        };
        let mut unknown = evaluator.into_unknown_imports();
        unknown.extend(hir.unknown_imports_of_texts.iter().copied());
        hir.unknown_imports_of_texts = ArenaFew::from_iter_in(unknown.into_iter(), arena);
        if append_texts(arena, atoms, hir, is_module, &calls, found) == TreeChange::Unchanged {
            return change;
        }
        change = TreeChange::Changed;
        if let Some(note) = beside.note_source_of_text {
            for (source, calls) in sources {
                let mut compiled = hir.known_evaluations.iter();
                if compiled.any(|it| calls.contains(&it.call)) {
                    note(&source);
                }
            }
        }
        (first_call, text_allowance) = (next_call, left);
    }
    change
}

fn append_texts<'s>(
    arena: &'s Arena,
    atoms: &Interner<'s>,
    hir: &mut File<'s>,
    is_module: bool,
    calls: &[EvaluatingCall],
    found: Vec<FoundText>,
) -> TreeChange {
    let is_strict_file = hir.is_strict() || is_module;
    let classes = find_ranges_of_classes(hir);
    let strict_evals: FxHashSet<CallId> = calls
        .iter()
        .filter(|it| {
            let innermost = it.functions.last();
            is_strict_file
                || innermost.is_some_and(|&function| hir[function].is_strict())
                || is_within(&classes, hir[hir[it.call].callee].pos)
        })
        .filter(|it| it.kind == EvaluatingKind::DirectEval)
        .map(|it| it.call)
        .collect();
    let kinds: FxHashMap<CallId, EvaluatingKind> =
        calls.iter().map(|it| (it.call, it.kind)).collect();
    let mut texts: Vec<EvaluatedText> = Vec::new();
    for (call, arguments) in found {
        let kind = kinds[&call];
        let text = match kind {
            EvaluatingKind::Function => text_of_function(&arguments),
            EvaluatingKind::DirectEval if begins_with_parenthesis(&arguments[0]) => {
                Some(arguments[0].to_vec())
            }
            EvaluatingKind::DirectEval => text_of_expression(&arguments[0]).map(<[u8]>::to_vec),
            EvaluatingKind::IndirectEval => Some(arguments[0].to_vec()),
        };
        let Some(text) = text else {
            continue;
        };
        let form = match kind {
            EvaluatingKind::Function => TextForm::Function,
            EvaluatingKind::DirectEval
                if !begins_with_parenthesis(&text) && text.ends_with(b")") =>
            {
                TextForm::Call
            }
            EvaluatingKind::DirectEval => TextForm::Expression,
            EvaluatingKind::IndirectEval => TextForm::Script,
        };
        let is_break = |byte: &&u8| matches!(byte, b'\n' | b'\r' | 0xE2);
        let line_breaks = text.iter().filter(is_break).count();
        let number = hir.known_evaluations.len() + texts.len();
        let has_numbers = number < 1 << 14 && line_breaks + 1 < 1 << 16;
        let is_plain = !may_have_html_comment(&text) && !may_name_source(&text);
        if has_numbers && is_plain && std::str::from_utf8(&text).is_ok() {
            texts.push(EvaluatedText {
                call,
                form,
                arguments,
                text,
            });
        }
    }
    if texts.is_empty() {
        return TreeChange::Unchanged;
    }
    texts.sort_by_number(|it| it.call);
    let mut file = FileBuilder::from_file(hir);
    let written_end = hir.written_text_end();
    let source = file.text.to_mut();
    let mut places: Vec<(u32, u32)> = Vec::new();
    let expressions: Vec<AppendedExpression> = texts
        .iter()
        .map(|it| {
            let (before, after) = match it.form {
                TextForm::Script => FUNCTION_OF_SCRIPT,
                TextForm::Call => (FUNCTION_OF_CALL, &[][..]),
                TextForm::Expression | TextForm::Function => (&[][..], &[][..]),
            };
            source.push(b'\n');
            let start = source.len() as u32;
            source.extend_from_slice(before);
            let start_of_text = source.len() as u32;
            source.extend_from_slice(&it.text);
            places.push((start_of_text, source.len() as u32));
            source.extend_from_slice(after);
            AppendedExpression {
                start,
                end: source.len() as u32,
                kind: match it.form {
                    TextForm::Script => AppendedKind::Script,
                    TextForm::Expression | TextForm::Call if strict_evals.contains(&it.call) => {
                        AppendedKind::Strict
                    }
                    TextForm::Expression | TextForm::Call | TextForm::Function => {
                        AppendedKind::Sloppy
                    }
                },
            }
        })
        .collect();
    source.push(b'\n');
    let used = find_used_results(&file, calls);
    let other_names = [atoms.intern(b"Worker"), atoms.intern(b"anonymous")];
    let is_wanted = |file: &FileBuilder, expressions_before: usize, root: ExprId| {
        let index = expressions.partition_point(|it| it.start <= file[root].pos);
        let Some(index) = index.checked_sub(1) else {
            return false;
        };
        match texts[index].form {
            TextForm::Script => {
                let is_result_used = used.contains(&texts[index].call);
                Script::find(file, expressions_before, root).is_some_and(|script| {
                    expressions[index].end == file[root].end
                        && script.is_to_compile(file, atoms, is_result_used)
                })
            }
            form @ (TextForm::Function | TextForm::Expression | TextForm::Call) => {
                is_function_to_compile(file, atoms, expressions_before, root, form, other_names)
            }
        }
    };
    let (mut file, parsed) = parse_appended_expressions(file, &expressions, atoms, &is_wanted);
    let mut known: Vec<KnownEvaluation> = Vec::new();
    let found = texts.iter().zip(&expressions).zip(&places).zip(parsed);
    for (((evaluated, place), &(text_start, end)), found) in found {
        let Some((first_expression, mut function)) = found else {
            continue;
        };
        let kind = evaluated.form.kind();
        if kind != EvaluatingKind::DirectEval && file[function].end != place.end {
            continue;
        }
        if kind == EvaluatingKind::IndirectEval {
            rename_commonjs_names(&mut file, atoms, first_expression, function);
            if used.contains(&evaluated.call) {
                return_last_value(&mut file, function);
            }
        }
        if !file.is_js() {
            let (pos, end) = (file[function].pos, file[function].end);
            let ty = file.ty(TypeNodeKind::Keyword(Keyword::Any), pos, end);
            let kind = ExprKind::As { expr: function, ty };
            function = file.expr(kind, pos, end);
        }
        let arguments = evaluated.arguments.iter().map(|it| atoms.intern(it));
        let arguments: Vec<Atom> = arguments.collect();
        known.push(KnownEvaluation {
            call: evaluated.call,
            function,
            first_expression,
            arguments: file.list(&arguments),
            start: match evaluated.form {
                TextForm::Call => place.start,
                TextForm::Function | TextForm::Expression | TextForm::Script => text_start,
            },
            end,
            text_start,
            kind,
        });
    }
    if known.is_empty() {
        return TreeChange::Unchanged;
    }
    for group in known.chunk_by(|a, b| a.call == b.call) {
        let call = group[0].call;
        let mut args: Vec<ExprId> = file.ids(file[call].args).collect();
        args.extend(group.iter().map(|it| it.function));
        file[call].args = file.list(&args);
    }
    file.known_evaluations.extend(known);
    file.source_len = written_end;
    *hir = finish_file(file, arena, atoms);
    TreeChange::Changed
}
