//! What the run did not compile, such as tests and other configurations, is only known as text.

use std::path::{Path, PathBuf};
use std::process::Command;

use crate::ir::{Func, Span};
use crate::{FastMap, FastSet, Location, World, parallel};

#[derive(Clone, Copy, PartialEq)]
pub enum Form {
    /// `.name`, or `name` in `Owner { .. }`.
    Field,
    /// `Owner::name(..)`
    Payload,
    Item,
}

/// What a finding is about. It only stands if compiled code accounts for every mention.
pub struct Subject {
    pub form: Form,
    pub owner: String,
    pub name: String,
    pub declared: Location,
    /// A file of the package that has the declaration.
    pub home: String,
}

type Spans = FastMap<String, Vec<(u32, u32)>>;

#[derive(Default)]
pub struct Text {
    root: PathBuf,
    /// The functions of each file.
    compiled: Spans,
    /// For each name, the compiled code that uses something of that name.
    touched: FastMap<String, Spans>,
    /// A name, and a macro whose compiled code uses something of that name.
    expanded: FastSet<(String, String)>,
    /// The names of the types and of their variants.
    types: FastSet<String>,
    /// For a file outside the workspace, a file of the crate that includes it.
    homes: FastMap<String, String>,
}

/// The text with spaces in place of strings, comments other than examples, and `use` items that
/// keep the names.
fn code(mut text: Vec<u8>) -> Vec<u8> {
    let find = |text: &[u8], from: usize, end: &[u8]| {
        let rest = text.get(from..).unwrap_or_default();
        let found = rest.windows(end.len()).position(|it| it == end);
        found.map_or(text.len(), |it| from + it + end.len())
    };
    let (mut at, mut is_example) = (0, false);
    while at < text.len() {
        let starts_word = at == 0 || !is_word(text[at - 1]);
        let end = match text[at..] {
            [b'/', b'/', next, ..] => {
                let end = find(&text, at, b"\n");
                let is_doc = matches!(next, b'/' | b'!');
                let is_fence = is_doc && has(&text[at..end], b"```");
                is_example ^= is_fence;
                match is_example && is_doc && !is_fence {
                    true => at + 3,
                    false => end,
                }
            }
            [b'\n', ref rest @ ..] if is_example => {
                is_example = rest.trim_ascii_start().starts_with(b"//");
                at
            }
            [b'/', b'*', ..] => find(&text, at + 2, b"*/"),
            [b'u', b's', b'e', b' ', ..] if starts_word => {
                let end = find(&text, at, b";");
                if has(&text[at..end], b" as ") {
                    at
                } else {
                    end
                }
            }
            [b'\'', b'\\', _, ..] => find(&text, at + 3, b"'"),
            [b'\'', _, b'\'', ..] => at + 3,
            [b'r', b'"' | b'#', ..] if starts_word || matches!(text[at - 1], b'b' | b'c') => {
                let hashes = text[at + 1..].iter().take_while(|&&it| it == b'#').count();
                let end = [b"\"", &text[at + 1..at + 1 + hashes]].concat();
                match text.get(at + 1 + hashes) {
                    Some(b'"') => find(&text, at + 2 + hashes, &end),
                    _ => at + 2,
                }
            }
            [b'"', ..] => {
                let mut end = at + 1;
                while let Some(&byte) = text.get(end).filter(|&&it| it != b'"') {
                    end += if byte == b'\\' { 2 } else { 1 };
                }
                text.len().min(end + 1)
            }
            _ => at,
        };
        text[at..end].fill(b' ');
        at = end.max(at + 1);
    }
    text
}

fn has(text: &[u8], part: &[u8]) -> bool {
    text.windows(part.len()).any(|it| it == part)
}

fn is_word(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_' || byte >= 0x80
}

/// The text without its last word, and the word.
fn last_word(text: &[u8]) -> (&[u8], &[u8]) {
    let text = text.trim_ascii_end();
    let len = text.iter().rev().take_while(|&&it| is_word(it)).count();
    text.split_at(text.len() - len)
}

/// The bracket that is still open at the end of the text, and what comes before it.
fn opened(text: &[u8]) -> (u8, &[u8]) {
    let mut depth = 0;
    for (at, &byte) in text.iter().enumerate().rev() {
        match byte {
            b'}' | b')' | b']' => depth += 1,
            b'{' | b'(' | b'[' if depth == 0 => return (byte, text[..at].trim_ascii_end()),
            b'{' | b'(' | b'[' => depth -= 1,
            _ => {}
        }
    }
    (0, b"")
}

/// The macro whose definition is still open at the end of the text.
fn defined_macro(mut text: &[u8]) -> &[u8] {
    let is_head = |it| last_word(it).0.trim_ascii_end().ends_with(b"macro_rules!");
    while !text.is_empty() && !is_head(text) {
        text = opened(text).1;
    }
    last_word(text).1
}

fn words(text: &[u8]) -> impl Iterator<Item = (usize, &[u8])> {
    text.split(|&it| !is_word(it)).scan(0, |next, word| {
        let at = std::mem::replace(next, *next + word.len() + 1);
        Some((at, word))
    })
}

/// The end of the text that belongs to the item, field or statement that follows, back to `ends`.
fn lead<'a>(text: &'a [u8], ends: &[u8]) -> &'a [u8] {
    let mut depth = 0;
    let start = text.iter().rposition(|it| {
        depth += i32::from(*it == b']') - i32::from(*it == b'[');
        depth == 0 && ends.contains(it)
    });
    &text[start.map_or(0, |it| it + 1)..]
}

/// The start of the text, up to where the expression ends.
fn expression(text: &[u8]) -> &[u8] {
    let mut depth = 0;
    let end = text.iter().position(|it| {
        depth += i32::from(b"{([".contains(it)) - i32::from(b"})]".contains(it));
        depth < 0 || (depth == 0 && b",;".contains(it))
    });
    &text[..end.unwrap_or(text.len())]
}

/// Whether the `cfg` attributes in the text, if any, only ask about the target.
fn is_for_every_build(text: &[u8]) -> bool {
    let known = ["", "not", "any", "all", "unix", "windows"].map(str::as_bytes);
    let is_target = |it: &[u8]| known.contains(&it) || it.starts_with(b"target_");
    let asks = (0..text.len()).filter_map(|it| text[it..].strip_prefix(b"#[cfg("));
    (asks.map(expression)).all(|it| words(it).all(|it| is_target(it.1)))
}

/// Whether the body has all the code that the text of the function has, and is what every build
/// for the target gets.
pub fn is_all_compiled(world: &World, func: &Func) -> bool {
    let text = std::fs::read(world.root.join(world.str(func.span.file))).map(code);
    let (text, Span { lo, hi, .. }) = (text.unwrap_or_default(), func.span);
    let (Some(body), Some((mut outside, part))) = (
        world.body(func.def),
        (text.get(..hi as usize)).and_then(|it| it.split_at_checked(lo as usize)),
    ) else {
        return false;
    };
    while !outside.is_empty() && is_for_every_build(lead(outside, b"{};")) {
        outside = opened(outside).1;
    }
    let spans =
        (body.blocks.iter()).flat_map(|it| it.stmts.iter().map(|it| it.span).chain([it.span]));
    let starts = Vec::from_iter(spans.map(|it| it.lo.wrapping_sub(lo) as usize));
    let is_compiled = |at: usize| {
        let (start, len) = match part[at..] {
            [b'{', ref rest @ ..] => (at + 1, expression(rest).len()),
            [b'=', b'>', ref rest @ ..] => (at + 2, expression(rest).len()),
            [b'&', b'&', ref rest @ ..] | [b'|', b'|', ref rest @ ..] => (
                at + 2,
                rest.iter().take_while(|it| !b"{;".contains(it)).count(),
            ),
            _ => return true,
        };
        !part[start..start + len].iter().any(|it| b"=(".contains(it))
            || starts.iter().any(|it| (start..start + len).contains(it))
            || has(lead(&part[..at], b"{};"), b"#[cfg(")
    };
    outside.is_empty() && is_for_every_build(part) && (0..part.len()).all(is_compiled)
}

fn covers(spans: Option<&Spans>, file: &str, at: usize) -> bool {
    let mut spans = spans.and_then(|it| it.get(file)).into_iter().flatten();
    spans.any(|it| it.0 as usize <= at && at < it.1 as usize)
}

/// The path of each entry from the root, and whether it is a directory.
fn entries(root: &Path, dir: &Path) -> impl Iterator<Item = (PathBuf, bool)> {
    let all = std::fs::read_dir(root.join(dir)).into_iter().flatten();
    let is_dir = |it: &std::fs::DirEntry| it.file_type().is_ok_and(|it| it.is_dir());
    (all.flatten()).map(move |it| (dir.join(it.file_name()), is_dir(&it)))
}

fn walk(root: &Path, dir: &Path, files: &mut FastSet<String>) {
    for (path, is_dir) in entries(root, dir) {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        if name.ends_with(".rs") {
            files.insert(path.to_string_lossy().into_owned());
        } else if is_dir && !name.starts_with('.') && !matches!(&*name, "target" | "node_modules") {
            walk(root, &path, files);
        }
    }
}

/// The files that every checkout has, if git knows the workspace.
fn tracked(root: &Path) -> Option<FastSet<PathBuf>> {
    let mut git = Command::new("git");
    git.args(["ls-files", "-z", "--", "*.rs", "Cargo.toml"]);
    let listed = String::from_utf8(git.current_dir(root).output().ok()?.stdout).ok()?;
    let files = FastSet::from_iter(listed.split_terminator('\0').map(PathBuf::from));
    files.contains(Path::new("Cargo.toml")).then_some(files)
}

impl Text {
    pub fn add(&mut self, world: &World) {
        self.root.clone_from(&world.root);
        let mut spans: FastMap<_, Vec<_>> = FastMap::default();
        for func in world.funcs() {
            let of = (func.span.file, world.def(func.def).krate);
            (spans.entry(of).or_default()).push((func.span.lo, func.span.hi));
        }
        let is_inside = |file| Path::new(world.str(file)).is_relative();
        let homes = spans.keys().filter(|it| is_inside(it.0));
        let homes = FastMap::from_iter(homes.map(|it| (it.1, it.0)));
        for ((file, krate), spans) in spans {
            if let Some(&home) = homes.get(&krate).filter(|_| !is_inside(file)) {
                (self.homes).insert(world.str(file).into(), world.str(home).into());
            }
            let known = self.compiled.entry(world.str(file).into());
            known.or_default().extend(spans);
        }
        let variants = world.adts().flat_map(|it| &it.variants);
        let names =
            (variants.map(|it| it.name)).chain(world.adts().map(|it| world.def(it.def).name));
        let names = FastSet::from_iter(names).into_iter();
        self.types.extend(names.map(|it| world.str(it).to_string()));
    }

    /// The code at `spans` uses something of the name.
    pub fn touch(&mut self, world: &World, name: &str, file: &str, spans: &[Span]) {
        let by = FastSet::from_iter(spans.iter().flat_map(|&it| world.macros(it)));
        (self.expanded).extend(by.into_iter().map(|it| (name.into(), it.into())));
        let files = self.touched.entry(name.into()).or_default();
        let known = files.entry(file.into()).or_default();
        known.extend(spans.iter().map(|it| (it.lo, it.hi)));
    }

    fn is_accounted_for(&self, it: &Subject, file: &str, text: &[u8], at: usize) -> bool {
        let before = text[..at].trim_ascii_end();
        let after = text[at + it.name.len()..].trim_ascii_start();
        let touches = |at| {
            [&it.name, ""]
                .iter()
                .any(|it| covers(self.touched.get(*it), file, at))
        };
        let is_touched = || {
            let value = matches!(after, [b':' | b'=', next, ..] if *next != b'=');
            touches(at)
                && !has(lead(before, b"{},;"), b"#[cfg")
                && !(value && has(expression(after), b"cfg"))
        };
        let is_compiled = || covers(Some(&self.compiled), file, at);
        let is_owner = |word: &[u8]| word == it.owner.as_bytes() || word == b"Self";
        let is_known = |word| self.types.contains(&*String::from_utf8_lossy(word));
        let declares = |text| {
            let head = lead(text, b"{};");
            has(head, b"struct ") || has(head, b"enum ")
        };
        if file == it.declared.file && (it.declared.lo..it.declared.hi).contains(&(at as u32)) {
            let outside = Some(opened(before).1).filter(|it| declares(it));
            let outside = outside.unwrap_or_else(|| opened(opened(before).1).1);
            let leads = [lead(before, b"{},;"), lead(outside, b"{};")];
            return !(leads.iter()).any(|it| has(it, b"cfg_attr") || has(it, b"dead_code"));
        }
        match it.form {
            Form::Item => is_touched(),
            Form::Field if after.starts_with(b"(") || after.starts_with(b"::") => true,
            Form::Field if before.ends_with(b".") && !before.ends_with(b"..") => is_touched(),
            Form::Field => {
                let (bracket, outside) = opened(before);
                if let Some(called) = outside.strip_suffix(b"!").map(|it| last_word(it).1) {
                    let takes_values = ["assert", "print", "format", "write", "panic", "vec"];
                    let defined = String::from_utf8_lossy(defined_macro(outside)).into_owned();
                    return takes_values.iter().any(|it| has(called, it.as_bytes()))
                        || is_compiled()
                        || self.expanded.contains(&(it.name.clone(), defined));
                }
                let path = lead(outside, b"{};=(");
                let arguments = path.windows(3).position(|it| it == b"::<");
                let of = last_word(&path[..arguments.unwrap_or(path.len())]).1;
                let value = after.strip_prefix(b":").map(<[u8]>::trim_ascii_start);
                let is_type = of.first().is_some_and(u8::is_ascii_uppercase);
                let starts = ["{", ",", "]", "ref", "mut"];
                bracket != b'{'
                    || !starts.iter().any(|it| before.ends_with(it.as_bytes()))
                    || !matches!(after, [b':' | b',' | b'}', ..])
                    || matches!(value, Some([b'_', next, ..]) if !is_word(*next))
                    || is_touched()
                    || !(is_owner(of) || (is_type && !is_known(of) && !declares(outside)))
            }
            Form::Payload => {
                let len = after.iter().position(|&it| it == b')').unwrap_or(0);
                let of = before.strip_suffix(b"::").map(|it| last_word(it).1);
                of.is_some_and(|it| !is_owner(it) && is_known(it))
                    || (of.is_none() && declares(opened(before).1))
                    || after[..len].iter().all(|it| b"(_,. ".contains(it))
                    || (is_compiled() && (at..text.len() - after.len() + len).any(touches))
            }
        }
    }

    /// For each subject, whether code that was not compiled can make the finding untrue.
    pub fn in_doubt(&self, subjects: &[&Subject]) -> Vec<bool> {
        let mut files = FastSet::from_iter(self.compiled.keys().cloned());
        let has_root = !self.root.as_os_str().is_empty();
        let paths = (files.iter().map(Path::new)).filter(|it| has_root && it.is_relative());
        let manifest = std::fs::read_to_string(self.root.join("Cargo.toml")).unwrap_or_default();
        let named = manifest.split('"').skip(1).step_by(2).filter(|_| has_root);
        let members = Vec::from_iter(named.flat_map(|it| match it.strip_suffix("/*") {
            Some(dir) => Vec::from_iter(entries(&self.root, Path::new(dir)).map(|it| it.0)),
            None => vec![PathBuf::from(it)],
        }));
        let dirs = paths.flat_map(|it| it.ancestors().skip(1));
        let dirs = FastSet::from_iter(dirs.chain(members.iter().map(PathBuf::as_path)));
        let packages = Packages::new(&self.root, dirs);
        let mut on_disk = FastSet::default();
        (packages.0.keys()).for_each(|it| walk(&self.root, it, &mut on_disk));
        if let Some(tracked) = tracked(&self.root) {
            on_disk.retain(|it| tracked.contains(Path::new(it)));
        }
        files.extend(on_disk);
        let mut named: FastMap<&[u8], Vec<usize>> = FastMap::default();
        for (n, it) in subjects.iter().enumerate() {
            named.entry(it.name.as_bytes()).or_default().push(n);
        }
        let found = parallel(&Vec::from_iter(&files), |&file| {
            let raw = std::fs::read(self.root.join(file)).unwrap_or_default();
            let home = self.homes.get(file).unwrap_or(file);
            let seen = words(&raw).filter_map(|it| named.get(it.1)).flatten();
            let mut seen = FastSet::from_iter(seen.copied());
            seen.retain(|&n| packages.can_see(home, &subjects[n].home));
            let (text, mut found) = (code(if seen.is_empty() { Vec::new() } else { raw }), vec![]);
            for (at, word) in words(&text) {
                for &n in named.get(word).into_iter().flatten() {
                    if seen.contains(&n) && !self.is_accounted_for(subjects[n], file, &text, at) {
                        seen.remove(&n);
                        found.push(n);
                    }
                }
            }
            found
        });
        let mut in_doubt = vec![false; subjects.len()];
        (found.into_iter().flatten()).for_each(|it| in_doubt[it] = true);
        in_doubt
    }
}

/// For the directory of each package, its own and those of the packages that it can depend on.
struct Packages(FastMap<PathBuf, FastSet<PathBuf>>);

impl Packages {
    fn new(root: &Path, dirs: FastSet<&Path>) -> Packages {
        let read = |dir: &Path| std::fs::read_to_string(root.join(dir).join("Cargo.toml")).ok();
        let manifests = dirs.into_iter().filter_map(|it| Some((it, read(it)?)));
        let manifests = Vec::from_iter(manifests.filter(|it| it.1.contains("[package]")));
        let name = |text: &str| Some(text.split_once("\nname")?.1.split('"').nth(1)?.to_string());
        let names = Vec::from_iter(manifests.iter().filter_map(|it| Some((name(&it.1)?, it.0))));
        let mut direct = FastMap::default();
        for (dir, text) in &manifests {
            let words = text.split(|it: char| !it.is_alphanumeric() && it != '_' && it != '-');
            let words = FastSet::from_iter(words);
            let named = names.iter().filter(|it| words.contains(&*it.0));
            direct.insert(*dir, Vec::from_iter(named.map(|it| it.1)));
        }
        let reach = |&dir| {
            let (mut seen, mut queue) = (FastSet::default(), vec![dir]);
            while let Some(it) = queue.pop() {
                if seen.insert(Path::to_path_buf(it)) {
                    queue.extend(direct.get(it).into_iter().flatten());
                }
            }
            (Path::to_path_buf(dir), seen)
        };
        Packages(direct.keys().map(reach).collect())
    }

    fn can_see(&self, from: &str, file: &str) -> bool {
        let package = |file| (Path::new(file).ancestors()).find_map(|it| self.0.get_key_value(it));
        (package(from).zip(package(file))).is_none_or(|(from, to)| from.1.contains(to.0))
    }
}

#[test]
fn only_code_is_left() {
    let left = |text: &str| String::from_utf8(code(text.into())).map(|it| it.replace(' ', ""));
    let text =
        "a /* b */ 'c' '\\'' \"d\\\"\" r#\"e\"# 'f // g\nuse h;\n/// ```\n/// i\n/// ```\n/// j";
    assert_eq!(left(text).as_deref(), Ok("a'f\ni\n"));
    let text = "/// ```\n/// a // b\n/// c\n/// ```\n/// d\n/// ```\n/// e\n/// ```\n";
    assert_eq!(left(text).as_deref(), Ok("ac\ne\n"));
    assert_eq!(left("/// ```\n/// a\nb\n/// c\n").as_deref(), Ok("a\nb\n"));
    for cut in ["/*", "//", "\"\\", "r#", "r#\"", "'\\", "'", "use "] {
        assert!(left(cut).is_ok());
    }
}
