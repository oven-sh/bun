//! Turns binding.gyp and what it includes and depends on into targets. The functions have the names of the ones in
//! <https://github.com/nodejs/node-gyp/blob/v13.1.0/gyp/pylib/gyp/input.py>

use core::cell::OnceCell;
use core::mem::discriminant;

use bstr::BStr;
use bun_core::strings;
use bun_paths::dirname_or_root as dirname;

use crate::error::{Result, check_limits, gyp_error, spend, unsupported};
use crate::host::{Exit, Host, join_path, normpath, read_file};
use crate::python::{evaluate, evaluate_literal, is_word, span};
use crate::value::{Dict, List, Map, Set, Text, Value, unique};
use crate::{generator, lookups, shell};

pub(crate) struct Loaded {
    /// By `file:name`, each after its dependencies.
    pub(crate) targets: Dict,
    /// Every .gyp and .gypi file that was read.
    pub(crate) files: Vec<Text>,
}

pub(crate) fn build_file_of(qualified_name: &[u8]) -> &[u8] {
    strings::rsplit_once_char(qualified_name, b':').map_or(qualified_name, |(file, _)| file)
}

fn is_path_section(section: &[u8]) -> bool {
    let section = strings::trim_right(section, b"=+?!");
    let singular = section.strip_suffix(b"s").unwrap_or(section);
    matches!(
        section,
        b"destination"
            | b"files"
            | b"include_dirs"
            | b"inputs"
            | b"libraries"
            | b"outputs"
            | b"sources"
    ) || generator::is_path_section(section)
        || singular.ends_with(b"_file")
        || singular.ends_with(b"_path")
        || singular.ends_with(b"_dir")
}

fn is_same_scalar(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Str(a), Value::Str(b)) => a == b,
        (Value::Int(a), Value::Int(b)) => a == b,
        _ => false,
    }
}

/// From the values of one file into those of another.
struct Merge<'a> {
    host: &'a Host,
    to_file: &'a [u8],
    from_file: &'a [u8],
    from_directory: OnceCell<Vec<u8>>,
}

#[derive(Clone, Copy)]
enum Order {
    Append,
    Prepend,
}

impl<'a> Merge<'a> {
    fn new(host: &'a Host, to_file: &'a [u8], from_file: &'a [u8]) -> Self {
        Self {
            host,
            to_file,
            from_file,
            from_directory: OnceCell::new(),
        }
    }

    fn make_path_relative(&self, item: &Value) -> Result<Value> {
        let text = item.expect_scalar()?;
        let unquoted = match &*text {
            [b'"' | b'\'', rest @ ..] => rest,
            text => text,
        };
        if self.to_file == self.from_file
            || matches!(
                unquoted.first(),
                Some(b'-' | b'/' | b'$' | b'<' | b'>' | b'^')
            )
        {
            return Ok(item.clone());
        }
        let directory = self.from_directory.get_or_init(|| {
            (self.host).relative_path(dirname(self.from_file), dirname(self.to_file))
        });
        let mut path = normpath(&join_path(directory, &text));
        strings::replace_char_in_place(&mut path, b'\\', b'/');
        path.extend(text.ends_with(b"/").then_some(b'/'));
        Ok(path.into())
    }

    fn lists(&self, to: &List, from: &List, is_paths: bool, order: Order) -> Result<()> {
        let key = |value: &Value| Some((discriminant(value), value.scalar()?));
        let (present, from) = (to.items(), from.items());
        let texts = present.iter().chain(&from).filter_map(Value::scalar);
        spend(texts.map(|text| text.len()).sum());
        check_limits()?;
        let mut present: Set<_> = present.iter().filter_map(key).collect();
        for (index, item) in from.iter().enumerate() {
            // A flag can be repeated, as in `-framework A -framework B`.
            let mut is_singleton = false;
            let merged = match item {
                Value::Str(_) | Value::Int(_) => {
                    is_singleton = !matches!(item, Value::Str(text) if text.starts_with(b"-"));
                    if is_paths {
                        self.make_path_relative(item)?
                    } else {
                        item.clone()
                    }
                }
                Value::List(item) => {
                    let merged = List::default();
                    self.lists(&merged, item, false, Order::Append)?;
                    Value::List(merged)
                }
                Value::Dict(item) => {
                    let merged = Dict::default();
                    self.dicts(&merged, item)?;
                    Value::Dict(merged)
                }
                _ => {
                    return Err(unsupported!(
                        "the value {item} in {}",
                        BStr::new(self.from_file)
                    ));
                }
            };
            if let Order::Append = order {
                let is_new = key(&merged).is_none_or(|key| present.insert(key));
                if is_new || !is_singleton {
                    to.push(merged);
                }
            } else {
                if is_singleton {
                    to.retain(|it, merged| !is_same_scalar(it, merged), &merged);
                }
                to.splice(index, index, vec![merged]);
            }
        }
        Ok(())
    }

    fn dicts(&self, to: &Dict, from: &Dict) -> Result<()> {
        check_limits()?;
        let from_file = BStr::new(self.from_file);
        for (key, value) in from.entries() {
            let (base, policy) = match (&value, &*key) {
                (Value::List(_), [base @ .., policy @ (b'=' | b'+' | b'?')]) => {
                    (base, Some(*policy))
                }
                (_, key) => (key, None),
            };
            if policy == Some(b'?') && to.has(base) {
                continue;
            }
            if policy == Some(b'=') {
                to.remove(base);
            }
            match (to.get(base), &value) {
                (None | Some(Value::Str(_) | Value::Int(_)), Value::Str(_) | Value::Int(_)) => {
                    if is_path_section(base) {
                        to.set(base, self.make_path_relative(&value)?);
                    } else {
                        to.set(base, value);
                    }
                }
                (existing @ (None | Some(Value::List(_))), Value::List(from)) => {
                    let list = existing.unwrap_or_else(|| Value::List(List::default()));
                    to.set(base, list.clone());
                    let order = match policy {
                        Some(b'+') => Order::Prepend,
                        _ => Order::Append,
                    };
                    self.lists(&list.expect_list()?, from, is_path_section(base), order)?;
                }
                (existing @ (None | Some(Value::Dict(_))), Value::Dict(from)) => {
                    let dict = existing.unwrap_or_else(|| Value::Dict(Dict::default()));
                    to.set(base, dict.clone());
                    self.dicts(&dict.expect_dict()?, from)?;
                }
                (_, Value::None) => to.set(base, value),
                (Some(_), Value::Str(_) | Value::Int(_) | Value::List(_) | Value::Dict(_)) => {
                    return Err(gyp_error!(
                        "Attempt to merge values of incompatible types for key {key} in {from_file}"
                    ));
                }
                _ => return Err(unsupported!("the value {value} of {key} in {from_file}")),
            }
        }
        Ok(())
    }
}

fn canonical_int(text: &[u8]) -> Value {
    let digits = text.strip_prefix(b"-").unwrap_or(text);
    let is_canonical = text == b"0"
        || (matches!(digits.first(), Some(b'1'..=b'9')) && digits.iter().all(u8::is_ascii_digit));
    let int = is_canonical.then(|| bun_core::fmt::parse_decimal(text));
    int.flatten().map_or_else(|| text.into(), Value::Int)
}

/// The index after the bracket that closes the one at `start`.
fn end_of_bracket_group(text: &[u8], start: usize) -> Result<usize> {
    let mut closers = Vec::new();
    for (index, &byte) in text.iter().enumerate().skip(start) {
        match byte {
            b'{' => closers.push(b'}'),
            b'[' => closers.push(b']'),
            b'(' => closers.push(b')'),
            b'}' | b']' | b')' if closers.pop() != Some(byte) => break,
            _ => {}
        }
        if closers.is_empty() {
            return Ok(index + 1);
        }
    }
    Err(unsupported!("the brackets in {}", BStr::new(text)))
}

/// `<(name)`, `<@(name)`, `<!(command)` and so on.
struct Reference {
    start: usize,
    open: usize,
    is_command: bool,
    is_list: bool,
    is_array: bool,
    is_supported: bool,
}

/// `<(!?@?|\|)([-a-zA-Z0-9_.]+)?\((\s*\[?).*?\)`
fn find_references(text: &[u8], phase: u8) -> Vec<Reference> {
    let mut found = Vec::new();
    let mut from = 0;
    while let Some(start) = strings::index_of_char_pos(text, phase, from) {
        from = start + 1;
        let mut at = from;
        let mut skips = |byte: u8| {
            let sees = text.get(at) == Some(&byte);
            at += usize::from(sees);
            sees
        };
        let is_file_list = skips(b'|');
        let is_command = !is_file_list && skips(b'!');
        let is_list = !is_file_list && skips(b'@');
        let command_string = span(&text[at..], |it| is_word(*it) || matches!(it, b'-' | b'.'));
        let open = at + command_string;
        if text.get(open) != Some(&b'(') {
            continue;
        }
        let spaces = span(&text[open + 1..], u8::is_ascii_whitespace);
        let Some(close) = strings::index_of_any_pos(text, b")\n", open + 1 + spaces) else {
            continue;
        };
        if text[close] == b'\n' {
            continue;
        }
        found.push(Reference {
            start,
            open,
            is_command,
            is_list,
            is_array: spaces > 0 || text[open + 1] == b'[',
            is_supported: !is_file_list && !(is_command && command_string > 0),
        });
        from = close + 1;
    }
    found
}

#[derive(Default)]
struct Variables<'a> {
    /// The last of a name counts. The value of the ones that are `None` is not known here.
    own: Vec<(Text, Value)>,
    outer: Option<&'a Variables<'a>>,
}

impl<'a> Variables<'a> {
    fn find(&self, name: &[u8]) -> Option<&Value> {
        core::iter::successors(Some(self), |it| it.outer)
            .find_map(|it| it.own.iter().rev().find(|(key, _)| **key == *name))
            .map(|(_, value)| value)
    }

    fn get(&self, name: &[u8]) -> Result<Option<Value>> {
        match self.find(name) {
            Some(Value::None) => Err(unsupported!("the variable {}", BStr::new(name))),
            value => Ok(value.cloned()),
        }
    }

    fn automatic(dict: &Dict, outer: &'a Variables<'a>) -> Self {
        let own = (dict.entries().into_iter())
            .filter(|(_, value)| !matches!(value, Value::Dict(_)))
            .map(|(key, value)| ([b"_", &*key].concat().into(), value));
        Self {
            own: own.collect(),
            outer: Some(outer),
        }
    }

    fn with_declared(mut self, dict: &Dict, is_variables: bool) -> Result<Self> {
        for (key, value) in dict.dict(b"variables")?.entries() {
            if let Value::Dict(_) = value {
                continue;
            }
            let Some(name) = key.strip_suffix(b"%") else {
                self.own.push((key, value));
                continue;
            };
            if self.find(name).is_none() {
                let set_here = dict.get(name).filter(|_| is_variables);
                self.own.push((name.into(), set_here.unwrap_or(value)));
            }
        }
        Ok(self)
    }
}

/// By directory and command.
type CommandResults = Map<(Text, Text), Text>;

struct Expansion<'a> {
    host: &'a Host,
    /// `<` is expanded when a file is loaded, `>` after targets got their dependencies' settings, `^` last.
    phase: u8,
    build_file: &'a BStr,
    command_results: &'a mut CommandResults,
    depth: usize,
}

/// Python's recursion limit.
const MAX_DEPTH: usize = 1000;

impl Expansion<'_> {
    fn value_of(&self, variables: &Variables<'_>, name: &[u8]) -> Result<Option<Value>> {
        match variables.get(name)? {
            Some(value) if name == b"python" => self.host.check_python(value).map(Some),
            value => Ok(value),
        }
    }

    fn run_command(&mut self, contents: Text, is_array: bool) -> Result<Text> {
        let (host, build_file) = (self.host, self.build_file);
        let key = (dirname(build_file).into(), contents);
        if let Some(result) = self.command_results.get(&key) {
            return Ok(result.clone());
        }
        let (cwd, contents) = (host.path(&key.0), &key.1);
        let (exit, stdout) = if is_array {
            let argv = evaluate_literal(contents, &format!("in {build_file}"))?;
            let argv = argv.expect_list()?.texts()?;
            let program = argv.first().and_then(|name| host.which(name, &cwd));
            let program = program.ok_or_else(|| {
                gyp_error!("No such program while executing command '{contents}' in {build_file}")
            })?;
            let argv: Vec<&[u8]> = argv.iter().map(|arg| &**arg).collect();
            host.capture(&program, &argv, &cwd)?
        } else if let Some(stdout) = lookups::output_of(host, contents, &cwd) {
            (Exit::Code(0), stdout)
        } else if let Some(files) = contents.strip_prefix(b"cat ").filter(|_| cfg!(windows)) {
            host.capture_shell(&[b"type ", files].concat(), &cwd)?
        } else {
            host.capture_shell(contents, &cwd)?
        };
        // gyp takes the output of a command that a signal ended.
        if let Exit::Code(code @ 1..) = exit {
            return Err(gyp_error!(
                "Call to '{contents}' returned exit status {code} while in {build_file}"
            ));
        }
        let result = Text::from(strings::trim_unicode_whitespace_end(&stdout));
        self.command_results.insert(key, result.clone());
        Ok(result)
    }

    fn expand_variables(&mut self, input: &[u8], variables: &Variables<'_>) -> Result<Value> {
        check_limits()?;
        if self.depth == MAX_DEPTH {
            return Err(unsupported!("nesting or recursion this deep"));
        }
        self.depth += 1;
        let expanded = self.expand_references(input, variables);
        self.depth -= 1;
        expanded
    }

    fn expand_references(&mut self, input: &[u8], variables: &Variables<'_>) -> Result<Value> {
        let build_file = self.build_file;
        spend(input.len());
        let mut output = input.to_vec();
        for reference in find_references(input, self.phase).iter().rev() {
            let end = end_of_bracket_group(&output, reference.open)?;
            if !reference.is_supported {
                let text = BStr::new(&output[reference.start..end]);
                return Err(unsupported!("{text} in {build_file}"));
            }
            let contents =
                self.expand_variables(&output[reference.open + 1..end - 1], variables)?;
            let contents = Text::from(strings::trim_unicode_whitespace(&contents.expect_scalar()?));

            let replacement = if reference.is_command {
                Value::Str(self.run_command(contents.clone(), reference.is_array)?)
            } else if let Some(value) = self.value_of(variables, &contents)? {
                value
            } else if contents.ends_with(b"!") || contents.ends_with(b"/") {
                Value::List(List::default())
            } else {
                return Err(gyp_error!("Undefined variable {contents} in {build_file}"));
            };

            let is_valid = match &replacement {
                Value::List(list) => {
                    contents.ends_with(b"/") || list.items().iter().all(|it| it.scalar().is_some())
                }
                other => other.scalar().is_some(),
            };
            if !is_valid {
                return Err(gyp_error!(
                    "Variable {contents} must expand to a string or list of strings in {build_file}"
                ));
            }
            if let Value::List(list) = &replacement {
                self.process_list(list, variables)?;
            }

            if reference.is_list && reference.start == 0 && end == output.len() {
                let items = match &replacement {
                    Value::List(list) => list.items(),
                    scalar => {
                        List::from_iter(shell::split_words(&scalar.expect_scalar()?)?).items()
                    }
                };
                let items = items.into_iter().map(|item| match item.scalar() {
                    Some(text) => self.expand_variables(&text, variables),
                    None => Ok(item),
                });
                return Ok(Value::List(items.collect::<Result<_>>()?));
            }
            let encoded = match &replacement {
                Value::List(list) => shell::encode_list(&list.texts()?).into(),
                scalar => scalar.expect_scalar()?,
            };
            output.splice(reference.start..end, encoded.iter().copied());
            spend(output.len());
        }
        if output == input {
            return Ok(canonical_int(input));
        }
        self.expand_variables(&output, variables)
    }

    fn expand_to_scalar(&mut self, input: &Text, variables: &Variables<'_>) -> Result<Value> {
        match self.expand_variables(input, variables)? {
            Value::List(_) => Err(gyp_error!(
                "{input} expands to a list where {} needs a string",
                self.build_file
            )),
            scalar => Ok(scalar),
        }
    }

    fn eval_condition(
        &mut self,
        condition: &List,
        variables: &Variables<'_>,
    ) -> Result<Option<Dict>> {
        let build_file = self.build_file;
        for (index, pair) in condition.items().chunks(2).enumerate() {
            if let (Value::Dict(otherwise), 1..) = (&pair[0], index) {
                return Ok(Some(otherwise.clone()));
            }
            let expression = pair[0].expect_scalar()?;
            let Some(Value::Dict(then)) = pair.get(1) else {
                return Err(gyp_error!(
                    "The condition {expression} in {build_file} must be followed by a dictionary"
                ));
            };
            let expanded = self
                .expand_to_scalar(&expression, variables)?
                .expect_scalar()?;
            let place = format!("while evaluating condition '{expanded}' in {build_file}");
            if evaluate(&expanded, &|name| self.value_of(variables, name), &place)?.is_truthy() {
                return Ok(Some(then.clone()));
            }
        }
        Ok(None)
    }

    fn process_dict(
        &mut self,
        dict: &Dict,
        outer: &Variables<'_>,
        is_variables: bool,
    ) -> Result<()> {
        check_limits()?;
        let mut variables = Variables::automatic(dict, outer);
        if let Some(Value::Dict(declared)) = dict.get(b"variables") {
            variables.own.extend(declared.entries());
            self.process_dict(&declared, &variables, true)?;
        }
        let variables = variables.with_declared(dict, is_variables)?;
        for (key, value) in dict.entries() {
            if let Value::Str(text) = value {
                dict.set(&key, self.expand_to_scalar(&text, &variables)?);
            }
        }

        let conditions_key: Option<&[u8]> = match self.phase {
            b'<' => Some(b"conditions"),
            b'>' => Some(b"target_conditions"),
            _ => None,
        };
        if let Some(conditions) = conditions_key.and_then(|key| dict.remove(key)) {
            let variables = Variables::automatic(dict, outer).with_declared(dict, is_variables)?;
            for condition in conditions.expect_list()?.items() {
                if let Some(chosen) = self.eval_condition(&condition.expect_list()?, &variables)? {
                    self.process_dict(&chosen, &variables, false)?;
                    Merge::new(self.host, self.build_file, self.build_file).dicts(dict, &chosen)?;
                }
            }
        }

        let variables = Variables::automatic(dict, outer).with_declared(dict, is_variables)?;
        for (key, value) in dict.entries() {
            match value {
                _ if *key == *b"variables" => {}
                Value::Dict(dict) => self.process_dict(&dict, &variables, false)?,
                Value::List(list) => self.process_list(&list, &variables)?,
                _ => {}
            }
        }
        Ok(())
    }

    fn process_list(&mut self, list: &List, variables: &Variables<'_>) -> Result<()> {
        check_limits()?;
        let mut index = 0;
        while let Some(item) = list.get(index) {
            index += 1;
            match item {
                Value::Dict(dict) => self.process_dict(&dict, variables, false)?,
                Value::List(list) => self.process_list(&list, variables)?,
                Value::Str(text) => {
                    let expanded = match self.expand_variables(&text, variables)? {
                        Value::List(items) => items.items(),
                        scalar => vec![scalar],
                    };
                    let next = index - 1 + expanded.len();
                    list.splice(index - 1, index, expanded);
                    index = next;
                }
                _ => {}
            }
        }
        Ok(())
    }
}

fn process_list_filters(value: &Value) -> Result<()> {
    check_limits()?;
    let dict = match value {
        Value::List(list) => return list.items().iter().try_for_each(process_list_filters),
        Value::Dict(dict) => dict,
        _ => return Ok(()),
    };
    let filters: Vec<Text> = (dict.entries().into_iter().map(|(key, _)| key))
        .filter(|key| key.ends_with(b"!") || key.ends_with(b"/"))
        .collect();
    for key in unique(filters.iter().map(|filter| &filter[..filter.len() - 1])) {
        let Some(list) = dict.get(key) else { continue };
        let list = list.expect_list()?.items();
        let texts: Vec<Text> = list
            .iter()
            .map(Value::expect_scalar)
            .collect::<Result<_>>()?;
        let mut excluded: Set<Text> = dict.texts(&[key, b"!"].concat())?.into_iter().collect();
        for filter in dict.items(&[key, b"/"].concat())? {
            let Ok([action, pattern]) = <[_; 2]>::try_from(filter.expect_list()?.texts()?) else {
                return Err(unsupported!(
                    "a filter without two items in {}/",
                    BStr::new(key)
                ));
            };
            if !matches!(&*action, b"exclude" | b"include") {
                return Err(gyp_error!(
                    "Unrecognized action {action} in {}/",
                    BStr::new(key)
                ));
            }
            // With `u`, an escape that only Python knows is an error instead of matching a letter.
            let regex = (pattern.is_ascii() && texts.iter().all(|text| text.is_ascii()))
                .then(|| {
                    bun_yarr::Compiled::new(
                        bun_yarr::Text::Latin1(&pattern),
                        bun_yarr::flags::UNICODE,
                    )
                })
                .and_then(Result::ok)
                .ok_or_else(|| unsupported!("the regular expression {pattern}"))?;
            let mut offsets = vec![0; regex.offsets_len()];
            for text in &texts {
                if !regex.exec(bun_yarr::Text::Latin1(text), 0, &mut offsets) {
                    continue;
                }
                if *action == *b"exclude" {
                    excluded.insert(text.clone());
                } else {
                    excluded.remove(text);
                }
            }
        }
        let (removed, kept): (Vec<_>, Vec<_>) =
            (list.into_iter().zip(&texts)).partition(|(_, text)| excluded.contains(*text));
        dict.set(key, Value::List(kept.into_iter().map(|it| it.0).collect()));
        if !removed.is_empty() {
            let removed = removed.into_iter().map(|it| it.0);
            dict.set(
                &[key, b"_excluded"].concat(),
                Value::List(removed.collect()),
            );
        }
    }
    for filter in filters {
        dict.remove(&filter);
    }
    (dict.entries().iter()).try_for_each(|(_, value)| process_list_filters(value))
}

/// Without a cross compiler there is only the `target` toolset.
fn process_toolsets(dict: &Dict) -> Result<()> {
    check_limits()?;
    for target in dict.dicts(b"targets")? {
        if target.remove(b"toolsets").is_some() || !target.has(b"toolset") {
            target.set(b"toolset", "target");
        }
    }
    for condition in dict.items(b"conditions")? {
        for item in condition.expect_list()?.items() {
            if let Value::Dict(branch) = item {
                process_toolsets(&branch)?;
            }
        }
    }
    Ok(())
}

fn is_configuration_key(key: &[u8]) -> bool {
    let key = match key {
        [base @ .., b'=' | b'+' | b'?' | b'!' | b'/'] => base,
        key => key,
    };
    !matches!(
        key,
        b"actions"
            | b"configurations"
            | b"copies"
            | b"default_configuration"
            | b"dependencies"
            | b"dependencies_original"
            | b"libraries"
            | b"postbuilds"
            | b"product_dir"
            | b"product_extension"
            | b"product_name"
            | b"product_prefix"
            | b"rules"
            | b"run_as"
            | b"sources"
            | b"standalone_static_library"
            | b"suppress_wildcard"
            | b"target_name"
            | b"toolset"
            | b"toolsets"
            | b"type"
            | b"variables"
    ) && !generator::is_non_configuration_key(key)
}

fn merge_with_inheritance(
    merge: &Merge<'_>,
    configurations: &Dict,
    to: &Dict,
    name: &Text,
    visited: &[Text],
) -> Result<()> {
    check_limits()?;
    if visited.contains(name) {
        return Ok(());
    }
    let Some(Value::Dict(configuration)) = configurations.get(name) else {
        return Err(gyp_error!("Configuration '{name}' not found"));
    };
    let visited = [visited, core::slice::from_ref(name)].concat();
    for parent in configuration.texts(b"inherit_from")? {
        merge_with_inheritance(merge, configurations, to, &parent, &visited)?;
    }
    merge.dicts(to, &configuration)
}

fn set_up_configurations(host: &Host, target: &Dict, build_file: &[u8]) -> Result<()> {
    let configurations = target.dict(b"configurations")?;
    let mut moved = target.entries();
    moved.retain(|(key, _)| is_configuration_key(key));
    let merge = Merge::new(host, build_file, build_file);
    let merged = Dict::default();
    for (name, own) in configurations.entries() {
        if own.expect_dict()?.is_truthy(b"abstract") {
            continue;
        }
        let configuration = Dict::default();
        for (key, value) in &moved {
            configuration.set(key, value.deep_copy()?);
        }
        merge_with_inheritance(&merge, &configurations, &configuration, &name, &[])?;
        merged.set(&name, Value::Dict(configuration));
    }
    for (key, _) in moved {
        target.remove(&key);
    }
    target.set(b"configurations", Value::Dict(merged));
    Ok(())
}

struct Loader<'a> {
    host: &'a Host,
    /// What `-I` names: merged into every .gyp file.
    includes: &'a [Text],
    /// The path and the contents of an include that is not on disk.
    builtin: (&'a [u8], Dict),
    /// The path of an include, and variables that it has although they are not on disk.
    in_memory: (&'a [u8], Dict),
    variables: Variables<'static>,
    command_results: CommandResults,
    files: Dict,
    targets_of: Dict,
}

impl Loader<'_> {
    fn load_one_build_file(&mut self, path: &[u8], forced_includes: &[Text]) -> Result<Dict> {
        if path == self.builtin.0 {
            return Ok(self.builtin.1.clone());
        }
        let shown = BStr::new(path);
        match self.files.get(path) {
            Some(Value::Dict(data)) => return Ok(data),
            Some(_) => return Err(unsupported!("the cycle of includes at {shown}")),
            None => {}
        }
        if !self.host.exists(path) {
            let cwd = BStr::new(&self.host.cwd);
            return Err(gyp_error!("{shown} not found (cwd: {cwd})"));
        }
        let source = strings::replace_owned(&read_file(&self.host.path(path))?, b"\r\n", b"\n");
        let Value::Dict(data) = evaluate_literal(&source, &format!("in {shown}"))? else {
            return Err(gyp_error!("{shown} does not evaluate to a dictionary"));
        };
        if path == self.in_memory.0 {
            let variables = data.dict(b"variables")?;
            variables.extend(&self.in_memory.1);
            data.set(b"variables", Value::Dict(variables));
        }
        self.files.set(path, Value::None);
        if !data.is_truthy(b"skip_includes") {
            self.load_includes(&Value::Dict(data.clone()), path, forced_includes)?;
        }
        self.files.set(path, Value::Dict(data.clone()));
        Ok(data)
    }

    fn load_includes(&mut self, value: &Value, path: &[u8], forced: &[Text]) -> Result<()> {
        check_limits()?;
        let children = match value {
            Value::List(list) => list.items(),
            Value::Dict(dict) => {
                let own = dict.texts(b"includes")?.into_iter();
                let own = own.map(|include| normpath(&join_path(dirname(path), &include)).into());
                dict.remove(b"includes");
                for include in forced.iter().cloned().chain(own) {
                    let included = self.load_one_build_file(&include, &[])?;
                    Merge::new(self.host, path, &include).dicts(dict, &included)?;
                }
                dict.entries().into_iter().map(|(_, value)| value).collect()
            }
            _ => return Ok(()),
        };
        (children.iter()).try_for_each(|child| self.load_includes(child, path, &[]))
    }

    fn resolve_target(&self, build_file: &[u8], dependency: &[u8]) -> Text {
        let (file, name) = strings::rsplit_once_char(dependency, b':').unwrap_or((b"", dependency));
        let name = strings::rsplit_once_char(name, b'#').map_or(name, |(name, _)| name);
        if file.is_empty() {
            return [build_file, b":", name].concat().into();
        }
        let mut file = normpath(&join_path(dirname(build_file), file));
        if !bun_paths::is_absolute(&file) {
            file = self.host.relative_path(&file, b".");
        }
        [&file, b":".as_slice(), name].concat().into()
    }

    fn process(&mut self, dict: &Dict, phase: u8, build_file: &[u8]) -> Result<()> {
        let mut expansion = Expansion {
            host: self.host,
            phase,
            build_file: BStr::new(build_file),
            command_results: &mut self.command_results,
            depth: 0,
        };
        expansion.process_dict(dict, &self.variables, false)
    }

    fn load_target_build_file(&mut self, path: &[u8]) -> Result<()> {
        check_limits()?;
        // The later phases see the value that the last call leaves here.
        let mut depth = self.host.relative_path(b".", dirname(path));
        strings::replace_char_in_place(&mut depth, b'\\', b'/');
        if depth.is_empty() {
            depth.push(b'.');
        }
        self.variables.own.push(("DEPTH".into(), depth.into()));
        if self.targets_of.has(path) {
            return Ok(());
        }
        let data = self.load_one_build_file(path, self.includes)?;
        data.set(b"_DEPTH", ".");
        process_toolsets(&data)?;
        self.process(&data, b'<', path)?;
        process_toolsets(&data)?;
        if data.has(b"make_global_settings") {
            return Err(unsupported!("make_global_settings in {}", BStr::new(path)));
        }
        if !data.has(b"targets") {
            return Err(gyp_error!(
                "Unable to find targets in build file {}",
                BStr::new(path)
            ));
        }

        let defaults = data.dict(b"target_defaults")?;
        let mut targets = Vec::new();
        for target in data.dicts(b"targets")? {
            let merged = defaults.deep_copy()?;
            Merge::new(self.host, path, path).dicts(&merged, &target)?;
            targets.push(merged);
        }
        let list = targets.iter().cloned().map(Value::Dict);
        self.targets_of.set(path, Value::List(list.collect()));
        for target in targets {
            for dependency in target.texts(b"dependencies")? {
                self.load_target_build_file(build_file_of(
                    &self.resolve_target(path, &dependency),
                ))?;
            }
        }
        Ok(())
    }

    fn qualify_dependencies(&self, targets: &Targets, name: &Text, target: &Dict) -> Result<()> {
        let declares = |dependency: &Text, variable: &[u8]| -> Result<bool> {
            Ok(targets
                .get(dependency)?
                .dict(b"variables")?
                .is_truthy(variable))
        };
        let is_none = target.text(b"type")?.is_some_and(|it| *it == *b"none");
        let sections = Dict::default();
        for section in [b"dependencies".as_slice(), b"export_dependent_settings"] {
            // gyp qualifies the items of `dependencies/` as if they were names, which fails.
            for key in [section, &[section, b"!"].concat()] {
                if let Some(list) = target.remove(key) {
                    let list = list.expect_list()?.texts()?;
                    let list = list
                        .iter()
                        .map(|it| self.resolve_target(build_file_of(name), it));
                    sections.set(key, Value::List(list.collect()));
                }
            }
            if !sections.has(section) {
                continue;
            }
            let mut expanded = Vec::new();
            for dependency in sections.texts(section)? {
                if dependency == *name && declares(&dependency, b"prune_self_dependency")? {
                    continue;
                }
                let Some(file) = dependency.strip_suffix(b":*") else {
                    expanded.push(dependency);
                    continue;
                };
                for other in self.targets_of.dicts(file)? {
                    if !other.is_nonzero(b"suppress_wildcard")? {
                        let other = other.required_text("target_name")?;
                        expanded.push([file, b":", &other].concat().into());
                    }
                }
            }
            let kept = List::default();
            for dependency in expanded {
                if !is_none || !declares(&dependency, b"link_dependency")? {
                    kept.push(dependency.into());
                }
            }
            sections.set(section, Value::List(kept));
        }
        process_list_filters(&Value::Dict(sections.clone()))?;
        for (key, list) in sections.entries() {
            let list = unique(list.expect_list()?.texts()?);
            target.set(&key, Value::List(List::from_iter(list)));
        }
        Ok(())
    }
}

#[derive(Default)]
struct Targets {
    names: Vec<Text>,
    by_name: Map<Text, Dict>,
    /// Stays as it was written while `dependencies` is adjusted.
    graph: Map<Text, Vec<Text>>,
}

impl Targets {
    fn get(&self, name: &Text) -> Result<&Dict> {
        (self.by_name.get(name)).ok_or_else(|| gyp_error!("Dependency '{name}' not found"))
    }

    fn type_of(&self, name: &Text) -> Result<Text> {
        self.get(name)?.required_text("type")
    }

    fn direct(&self, name: &Text) -> &[Text] {
        self.graph.get(name).map_or(&[], Vec::as_slice)
    }

    /// Of the last one in `path`.
    fn deep(&self, path: &mut Vec<Text>, found: &mut Vec<Text>) -> Result<()> {
        check_limits()?;
        for dependency in self.direct(&path[path.len() - 1]) {
            self.get(dependency)?;
            let is_cycle = path.contains(dependency);
            if !is_cycle && found.contains(dependency) {
                continue;
            }
            path.push(dependency.clone());
            if is_cycle {
                let names: Vec<&[u8]> = path.iter().map(|it| &**it).collect();
                let names = names.join(b" -> ".as_slice());
                return Err(gyp_error!(
                    "Cycle in dependency graph: {}",
                    BStr::new(&names)
                ));
            }
            self.deep(path, found)?;
            found.extend(path.pop());
        }
        Ok(())
    }

    fn deep_dependencies(&self, name: &Text) -> Result<Vec<Text>> {
        let mut found = Vec::new();
        self.deep(&mut vec![name.clone()], &mut found)?;
        spend(size_of_val(&found[..]));
        Ok(found)
    }

    fn direct_and_imported_dependencies(&self, name: &Text) -> Result<Vec<Text>> {
        let mut found = self.direct(name).to_vec();
        let mut index = 0;
        while let Some(dependency) = found.get(index) {
            index += 1;
            let mut imported = self.get(dependency)?.texts(b"export_dependent_settings")?;
            imported.retain(|it| !found.contains(it));
            found.splice(index..index, imported);
        }
        Ok(found)
    }

    fn link(&self, name: &Text, with_shared: bool, found: &mut Vec<Text>) -> Result<()> {
        check_limits()?;
        let is_initial = found.is_empty();
        let kind = self.type_of(name)?;
        let is_shared = *kind == *b"shared_library";
        let is_linkable = is_shared || matches!(&*kind, b"executable" | b"loadable_module");
        if (is_initial && !is_linkable)
            || (!is_initial && is_linkable && !(is_shared && with_shared))
            || found.contains(name)
        {
            return Ok(());
        }
        found.push(name.clone());
        let traverse = self.get(name)?.get(b"dependencies_traverse");
        let stops = *kind == *b"none" && traverse.is_some_and(|it| !it.is_truthy());
        if !stops && (is_initial || !is_linkable) {
            for dependency in self.direct(name) {
                self.link(dependency, with_shared, found)?;
            }
        }
        Ok(())
    }

    fn link_dependencies(&self, name: &Text, with_shared_libraries: bool) -> Result<Vec<Text>> {
        let mut found = Vec::new();
        self.link(name, with_shared_libraries, &mut found)?;
        Ok(found)
    }

    fn dependencies_for_link_settings(&self, name: &Text) -> Result<Vec<Text>> {
        let allows = (self.get(name)?).get(b"allow_sharedlib_linksettings_propagation");
        self.link_dependencies(name, allows.is_none_or(|it| it.is_truthy()))
    }

    /// A static library is not linked, so whatever links it links its static dependencies in its place.
    fn adjust_static_library_dependencies(&self, name: &Text) -> Result<()> {
        let target = self.get(name)?;
        let direct = self.direct(name);
        let adjusted = List::default();
        if *self.type_of(name)? == *b"static_library" {
            let original = direct.iter().cloned().collect();
            target.set(b"dependencies_original", Value::List(original));
            for dependency in self.direct_and_imported_dependencies(name)? {
                let keeps = match &*self.type_of(&dependency)? {
                    b"static_library" => self.get(&dependency)?.is_truthy(b"hard_dependency"),
                    _ => direct.contains(&dependency),
                };
                if keeps {
                    adjusted.push(dependency.into());
                }
            }
        } else {
            let linked = self.link_dependencies(name, true)?;
            for dependency in unique(direct.iter().cloned().chain(linked)) {
                if dependency != *name {
                    adjusted.push(dependency.into());
                }
            }
        }
        target.set(b"dependencies", Value::List(adjusted));
        Ok(())
    }
}

/// The targets of binding.gyp, and what they depend on.
pub(crate) fn needed_targets(targets: &Dict) -> Result<Vec<Text>> {
    let mut needed: Vec<Text> = (targets.entries().into_iter().map(|(name, _)| name))
        .filter(|name| build_file_of(name) == b"binding.gyp")
        .collect();
    let mut index = 0;
    while let Some(name) = needed.get(index) {
        index += 1;
        let target = targets.dict(name)?;
        for dependency in [
            target.texts(b"dependencies")?,
            target.texts(b"dependencies_original")?,
        ]
        .concat()
        {
            if !needed.contains(&dependency) {
                needed.push(dependency);
            }
        }
    }
    Ok(needed)
}

pub(crate) fn load(
    host: &Host,
    variables: &Dict,
    includes: &[Text],
    builtin: (&[u8], Dict),
    in_memory: (&[u8], Dict),
) -> Result<Loaded> {
    let mut loader = Loader {
        host,
        includes,
        builtin,
        in_memory,
        variables: Variables {
            own: variables.entries(),
            outer: None,
        },
        command_results: CommandResults::default(),
        files: Dict::default(),
        targets_of: Dict::default(),
    };
    loader.load_target_build_file(b"binding.gyp")?;

    let mut targets = Targets::default();
    for (path, list) in loader.targets_of.entries() {
        for target in list.expect_list()?.items() {
            let target = target.expect_dict()?;
            let target_name = target.required_text("target_name")?;
            let name = Text::from([&path, b":".as_slice(), &target_name].concat());
            if *target.required_text("toolset")? != *b"target" {
                return Err(unsupported!("the toolset of target {target_name}"));
            }
            if targets.by_name.insert(name.clone(), target).is_some() {
                return Err(gyp_error!("Duplicate target definitions for {name}"));
            }
            targets.names.push(name);
        }
    }
    for name in &targets.names {
        loader.qualify_dependencies(&targets, name, targets.get(name)?)?;
    }
    for name in &targets.names {
        let dependencies = targets.get(name)?.texts(b"dependencies")?;
        targets.graph.insert(name.clone(), dependencies);
    }

    let mut flat_list = Vec::new();
    for name in &targets.names {
        flat_list.extend(targets.deep_dependencies(name)?);
        flat_list.push(name.clone());
    }
    let flat_list = unique(flat_list);

    type DependenciesOf = fn(&Targets, &Text) -> Result<Vec<Text>>;
    let settings: [(&[u8], DependenciesOf); 3] = [
        (b"all_dependent_settings", Targets::deep_dependencies),
        (
            b"direct_dependent_settings",
            Targets::direct_and_imported_dependencies,
        ),
        (b"link_settings", Targets::dependencies_for_link_settings),
    ];
    for (key, dependencies_of) in settings {
        for name in &flat_list {
            for dependency in dependencies_of(&targets, name)? {
                if let Some(Value::Dict(settings)) = targets.get(&dependency)?.get(key) {
                    Merge::new(host, build_file_of(name), build_file_of(&dependency))
                        .dicts(targets.get(name)?, &settings)?;
                }
            }
        }
        for target in targets.by_name.values() {
            target.remove(key);
        }
    }
    for name in &targets.names {
        targets.adjust_static_library_dependencies(name)?;
    }

    let result = Dict::default();
    for name in &flat_list {
        let target = targets.get(name)?;
        loader.process(target, b'>', build_file_of(name))?;
        set_up_configurations(host, target, build_file_of(name))?;
        process_list_filters(&Value::Dict(target.clone()))?;
        loader.process(target, b'^', build_file_of(name))?;
        generator::merge_settings_of_file(&loader.files.dict(build_file_of(name))?, target)?;
        result.set(name, Value::Dict(target.clone()));
    }
    Ok(Loaded {
        targets: result,
        files: (loader.files.entries().into_iter().map(|(path, _)| path)).collect(),
    })
}
