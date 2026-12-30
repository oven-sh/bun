//! What names say about the two values of a `bool`.

use crate::{FastMap, FastSet};

/// Whatever is not the one is the other, so the word is evidence enough. The words in
/// parentheses are too common for that.
const CLOSED: &str = "client/server (file)/directory (file)/dir (file)/folder always/never \
    ascending/descending asc/desc (getter)/(setter) posix/windows (unix)/windows ipv4/ipv6 v4/v6 \
    tcp/udp prefix/postfix lookahead/lookbehind opener/closer leading/trailing \
    forward/backward static/(instance) request/response uppercase/lowercase \
    horizontal/vertical incoming/outgoing inbound/outbound preceding/following reader/writer \
    bigendian/littleendian";

/// The same, after `is_`. On its own, `compress` asks for something.
const CLOSED_AFTER_IS: &str = "send/recv send/receive increment/decrement break/continue \
    enter/exit opening/closing encode/decode encrypt/decrypt compress/decompress \
    (include)/exclude required/(optional) upload/download stdout/stderr stdin/stdout";

/// Opposites only where the code names both.
const OPEN: &str = "read/write import/export imports/exports start/end begin/end first/last \
    open/close error/warning prefix/suffix source/target \
    source/destination left/right array/object get/set and/or \
    before/after map/set line/block key/value big/little input/output strict/loose sync/async \
    pack/unpack absolute/relative declaration/expression statement/expression type/value \
    head/tail head/body forward/reverse front/back http/https development/production dev/prod \
    debug/release top/bottom long/short hard/soft union/intersection \
    method/property inner/outer local/remote local/global public/private old/new text/binary \
    single/double row/column width/height parent/child allow/deny allow/forbid accept/reject \
    success/failure resolve/reject integer/float int/float \
    previous/next prev/next high/low small/large enter/leave upper/lower \
    min/max internal/external starts/ends class/interface";

const FILLERS: &str = "is are was has have in of for the a an to as at on by with from this \
    that it be get uses use should can";

/// A name with one of these says that something is missing, which is what `false` says.
const ABSENT: &str = "no not non none plain normal default other others regular any unknown \
    false true yes nothing without empty off disabled enabled unset all rest";

/// A name that starts with one of these asks for something or describes something.
const VERBS: &str = "has have had should shall can could was were will would uses use needs \
    need must did does do only in with without at seen stays allow allows allowed keep keeps \
    skip skips force forced no not ignore ignores enable enabled disable disabled wants want \
    may might as from to prefers check verify validate finish flush bind";

/// True or false of too many things to stand for one enum.
const QUALITIES: &str = "first last async open closed done visible hidden read written \
    private public relative head";

/// A name with one of these asks a question.
const QUESTIONS: &str = "is are was has can does";

pub fn lists(list: &str, word: &str) -> bool {
    list.split_ascii_whitespace().any(|it| it == word)
}

/// In lower case: `parseHTTPHead` and `PARSE_HTTP_HEAD` are `parse`, `http`, `head`.
pub fn words(name: &str) -> Vec<String> {
    let mut words = vec![String::new()];
    let chars: Vec<char> = name.chars().collect();
    for (n, &it) in chars.iter().enumerate() {
        let before = n.checked_sub(1).and_then(|n| chars.get(n));
        let starts = it.is_ascii_uppercase()
            && before.is_some_and(|before| {
                !before.is_ascii_uppercase()
                    || chars.get(n + 1).is_some_and(char::is_ascii_lowercase)
            });
        if starts || !it.is_ascii_alphanumeric() {
            words.push(String::new());
        }
        if let Some(word) = words.last_mut().filter(|_| it.is_ascii_alphanumeric()) {
            word.push(it.to_ascii_lowercase());
        }
    }
    words.retain(|it| !it.is_empty());
    words
}

/// The words that carry the meaning.
pub fn terms(name: &str) -> Vec<String> {
    let mut words = words(name);
    words.retain(|it| !lists(FILLERS, it));
    words
}

pub fn is_about_truth(name: &str) -> bool {
    let is_truth = |it: &String| it.starts_with("bool") || it.starts_with("truth");
    words(name).iter().any(is_truth)
}

/// What the name asks about, if it is a question.
pub fn asked(name: &str) -> Option<String> {
    let words = words(name);
    let at = words.iter().position(|it| lists(QUESTIONS, it))?;
    Some(words.get(at + 1..)?.concat())
}

/// `require` is like `required`, and `desc` is like `descending`.
pub fn alike(a: &str, b: &str) -> bool {
    let shared = a.bytes().zip(b.bytes()).take_while(|it| it.0 == it.1);
    a == b || shared.count() >= 3.max(a.len().min(b.len()).saturating_sub(2))
}

pub fn share_a_term(a: &[String], b: &[String]) -> bool {
    a.iter().any(|a| b.iter().any(|b| alike(a, b)))
}

/// The terms that only `a` has and those that only `b` has, if each side names a thing of its
/// own. `AsyncFn` and `Fn`, `Safe` and `Unsafe`, `Tls` and `Plain` do not.
pub fn contrast(a: &[String], b: &[String]) -> Option<[Vec<String>; 2]> {
    let without = |a: &[String], b: &[String]| -> Vec<String> {
        a.iter().filter(|it| !b.contains(it)).cloned().collect()
    };
    let (a, b) = (without(a, b), without(b, a));
    let denies = |a: &[String], b: &[String]| {
        let mut bare = (a.iter()).flat_map(|it| [it.strip_prefix("un"), it.strip_prefix("in")]);
        a.iter().any(|it| lists(ABSENT, it)) || bare.any(|it| b.iter().any(|b| Some(&**b) == it))
    };
    (!a.is_empty() && !b.is_empty() && !denies(&a, &b) && !denies(&b, &a)).then_some([a, b])
}

/// What the name of a `bool` says that the value is when it is true.
#[derive(Default)]
pub struct Claim {
    pub words: Vec<String>,
    /// The name has the form `is_<words>`.
    pub is_identity: bool,
}

impl Claim {
    pub fn of(name: &str) -> Claim {
        let words = words(name);
        let text: Vec<&str> = words.iter().map(String::as_str).collect();
        let (skipped, is_identity) = match text[..] {
            ["is", "in", _, ..] => (text.len(), false),
            ["is", "for" | "of" | "on" | "a" | "an" | "like", _, ..] => (2, true),
            ["is", _, ..] => (1, true),
            ["value" | "on" | "it" | "ok" | "set" | "flag"] => (1, false),
            [first, ..] if lists(VERBS, first) => (text.len(), false),
            _ => (0, false),
        };
        Claim {
            words: words.iter().skip(skipped).cloned().collect(),
            is_identity,
        }
    }

    pub fn joined(&self) -> String {
        self.words.concat()
    }

    pub fn is_quality(&self) -> bool {
        lists(QUALITIES, &self.joined())
    }
}

/// An entry of `opposite-names`.
#[derive(Debug, PartialEq, serde::Deserialize)]
#[serde(try_from = "String")]
pub struct Pair(String);

pub struct NotAPair(String);

impl std::fmt::Display for NotAPair {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let entry = &self.0;
        write!(
            f,
            "`{entry}` in `opposite-names` is not two words with a `/` between them"
        )
    }
}

impl TryFrom<String> for Pair {
    type Error = NotAPair;

    fn try_from(entry: String) -> Result<Pair, NotAPair> {
        let is_word = |it: &str| {
            let inner = it.strip_prefix('(').and_then(|it| it.strip_suffix(')'));
            let word = inner.unwrap_or(it);
            !word.is_empty()
                && word
                    .bytes()
                    .all(|it| it.is_ascii_alphanumeric() || it == b'_')
        };
        match entry.split_once('/') {
            Some((a, b)) if is_word(a) && is_word(b) => Ok(Pair(entry)),
            _ => Err(NotAPair(entry)),
        }
    }
}

#[derive(Default)]
pub struct Opposites {
    of: FastMap<String, Vec<String>>,
    decisive: FastSet<String>,
    decisive_after_is: FastSet<String>,
}

impl Opposites {
    /// `own` are the project's pairs, written like those of [`CLOSED`].
    pub fn new(own: &[Pair]) -> Opposites {
        let own = Vec::from_iter(own.iter().map(|it| it.0.as_str()));
        let mut all = Opposites::default();
        all.decisive = all.add(CLOSED);
        all.decisive_after_is = all.add(&format!("{CLOSED_AFTER_IS} {}", own.join(" ")));
        all.add(OPEN);
        all
    }

    /// Returns the words that are not in parentheses.
    fn add(&mut self, pairs: &str) -> FastSet<String> {
        let pairs = (pairs.split_ascii_whitespace()).filter_map(|it| it.split_once('/'));
        let plain = |it: &str| words(it).concat();
        let mut bare = FastSet::default();
        for (word, other) in pairs.flat_map(|(a, b)| [(a, b), (b, a)]) {
            self.of.entry(plain(word)).or_default().push(plain(other));
            bare.extend((!word.starts_with('(')).then(|| plain(word)));
        }
        bare
    }

    pub fn of(&self, word: &str) -> &[String] {
        self.of.get(word).map_or(&[], Vec::as_slice)
    }

    /// Whether the name alone says that there is one other case.
    pub fn is_decisive(&self, claim: &Claim) -> bool {
        let word = claim.joined();
        self.decisive.contains(&word) || claim.is_identity && self.decisive_after_is.contains(&word)
    }

    pub fn between(&self, a: &[String], b: &[String]) -> bool {
        a.iter().any(|a| self.of(a).iter().any(|it| b.contains(it)))
    }
}

#[test]
fn names_split_into_words() {
    assert_eq!(words("parseHTTPHead"), ["parse", "http", "head"]);
    assert_eq!(words("_IS_IPV6"), ["is", "ipv6"]);
    assert_eq!(Claim::of("is_for_server").words, ["server"]);
    assert!(Claim::of("has_server").words.is_empty());
    assert!(contrast(&terms("read_count"), &terms("write_count")).is_some());
    assert!(contrast(&terms("AsyncFn"), &terms("Fn")).is_none());
    assert!(contrast(&terms("Safe"), &terms("Unsafe")).is_none());
}
