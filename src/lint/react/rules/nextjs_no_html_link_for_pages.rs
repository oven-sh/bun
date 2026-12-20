use crate::jsx::{get_jsx_attribute_name, get_string_literal_prop_value, has_jsx_prop};
use bun_core::strings;
use bun_lint::modules::Modules;
use bun_lint::paths::{self, PathKind};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint::utils::eslint_utils::{StaticValue, find_variable_of, get_property_name, get_static_value};
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::{SmallVec, smallvec};
use std::borrow::Cow;
use std::sync::{LazyLock, OnceLock};

/// Prevents the usage of `<a>` elements to navigate between Next.js pages.
pub struct NoHtmlLinkForPages {
    /// The package's option. `None`: the `pages` and `src/pages` of each root directory.
    pages_directories: Option<Vec<Box<[u8]>>>,
    /// What the package finds on disk when it creates the rule. Only a candidate `<a href>` under an ESLint config
    /// asks for it, and the first one reads the directories.
    routes: OnceLock<Box<Routes>>,
}

const NO_HTML_LINK_FOR_PAGES: &Message = &Message::new("", "Do not use `<a>` elements to navigate between Next.js pages.");
const PACKAGE_NO_HTML_LINK_FOR_PAGES: &Message = &Message::new(
    "",
    "Do not use an `<a>` element to navigate to `{{hrefPath}}`. Use `<Link />` from `next/link` instead. See: https://nextjs.org/docs/messages/no-html-link-for-pages",
);

/// The pages of one working directory and `settings.next.rootDir`.
struct Routes {
    cwd: Box<[u8]>,
    root_dir: Option<Json>,
    /// `allUrlRegex`
    urls: Vec<Route>,
    /// The same for the files whose working directory or setting is another.
    next: OnceLock<Box<Routes>>,
}

struct Route {
    /// ASCII text that everything `regex` matches starts with, so that few links are tested against it.
    prefix: Box<[u8]>,
    regex: Regex,
    /// How many of `allUrlRegex` have this source. Before 16.5 the package reports once for each that matches.
    count: u32,
}

/// A normalized URL. Few are longer.
type Url = SmallVec<[u8; 64]>;

/// What turns the path of a page into a regular expression.
static DYNAMIC_SEGMENTS: LazyLock<Regex> = LazyLock::new(|| Regex::literal(r"/\[.*\]/g"));

impl Rule for NoHtmlLinkForPages {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "no-html-link-for-pages", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    type State<'a> = ();

    fn new(options: &Options) -> Self {
        let strings = |directories: &[Json]| directories.iter().filter_map(Json::as_str).map(Box::from).collect();
        let pages_directories = match options.get(0) {
            Some(Json::String(directory)) if !directory.is_empty() => Some(vec![Box::from(&directory[..])]),
            Some(Json::Array(directories)) => Some(strings(directories)),
            _ => None,
        };
        NoHtmlLinkForPages { pages_directories, routes: OnceLock::new() }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        file.mentions("href").then_some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Jsx(jsx) = e.kind() else {
            return;
        };
        if !jsx.tag().is_some_and(|it| it.is_ident("a")) {
            return;
        }
        if cx.language().follows_package() {
            self.check_as_package(jsx, cx);
            return;
        }
        let has_target_blank = jsx.attrs().iter().any(|it| {
            get_jsx_attribute_name(it).is_some_and(|name| name == b"target")
                && get_string_literal_prop_value(it).is_some_and(|value| value == b"_blank")
        });
        if !has_target_blank
            && has_jsx_prop(jsx, "download").is_none()
            && has_jsx_prop(jsx, "href").and_then(get_string_literal_prop_value).is_some_and(is_internal_page_link)
        {
            cx.report(jsx.opening_span(), NO_HTML_LINK_FOR_PAGES).first_label("Replace with `<Link>` from `next/link`");
        }
    }
}

fn is_internal_page_link(href: &[u8]) -> bool {
    const OTHERS: [&[u8]; 8] = [b"http://", b"https://", b"//", b"mailto:", b"tel:", b"ftp:", b"file:", b"#"];
    if href.is_empty() || OTHERS.iter().any(|it| href.starts_with(it)) {
        return false;
    }
    let first_segment = strings::split_once_char(href, b'/').map_or(href, |it| it.0);
    !strings::contains_char(first_segment, b':')
}

impl NoHtmlLinkForPages {
    /// The package's listener, for an `<a>`. No check of it depends on another, so those that only look at the element
    /// come first.
    fn check_as_package<'a>(&self, jsx: Jsx<'a>, cx: &mut Cx<'a, Self>) {
        if cx.language().next_plugin < (16, 5, 0) {
            self.check_as_package_before_16_5(jsx, cx);
            return;
        }
        let Some(href) = has_jsx_prop(jsx, "href").and_then(|it| it.value()) else {
            return;
        };
        if has_jsx_prop(jsx, "download").is_some() {
            return;
        }
        let Some(routes) = self.routes(cx.file()) else {
            return;
        };
        let urls = &routes.urls;
        if urls.is_empty() {
            return;
        }
        let is_blank =
            |target: Expr<'a>| attribute_value(target).is_some_and(|value| value.as_str() == Some(b"_blank"));
        if has_jsx_prop(jsx, "target").and_then(|it| it.value()).is_some_and(is_blank) {
            return;
        }
        for value in href_values(href) {
            // `normalizeURL` returns `undefined` for an empty string, and the package goes on with that.
            let href_path = normalize_url(&value).unwrap_or_else(|| Url::from_slice(b"undefined"));
            if !is_outgoing(&href_path)
                && urls.iter().any(|it| href_path.starts_with(&it.prefix) && it.regex.test(&href_path))
            {
                cx.report(jsx.opening_span(), PACKAGE_NO_HTML_LINK_FOR_PAGES).data("hrefPath", href_path.to_vec());
                break;
            }
        }
    }

    /// The listener of the package before 16.5. It only reads an `href` and a `target` that are string literals, and
    /// it reports once for each of `allUrlRegex` that the link matches.
    fn check_as_package_before_16_5<'a>(&self, jsx: Jsx<'a>, cx: &mut Cx<'a, Self>) {
        let literal = |value: Expr<'a>| match value.kind() {
            ExprKind::String(text) if value.jsx_container_span().is_none() => Some(text.bytes()),
            _ => None,
        };
        // The package throws for an `href` or a `target` without a value.
        let Some(href) = has_jsx_prop(jsx, "href").and_then(|it| it.value()).and_then(literal) else {
            return;
        };
        let is_blank = |target: Prop<'a>| target.value().is_none_or(|value| literal(value) == Some(b"_blank"));
        if has_jsx_prop(jsx, "target").is_some_and(is_blank) || has_jsx_prop(jsx, "download").is_some() {
            return;
        }
        let Some(routes) = self.routes(cx.file()) else {
            return;
        };
        let href_path = normalize_url(href);
        let href_path = href_path.as_deref().unwrap_or(b"undefined");
        if is_outgoing(href_path) {
            return;
        }
        // The path is normalized once more for the test, which makes `undefined` of an empty one too.
        let tested = if href_path.is_empty() { b"undefined" } else { href_path };
        let matching = routes.urls.iter().filter(|it| tested.starts_with(&it.prefix) && it.regex.test(tested));
        for _ in 0..matching.map(|it| it.count).sum() {
            cx.report(jsx.opening_span(), PACKAGE_NO_HTML_LINK_FOR_PAGES).data("hrefPath", href_path.to_vec());
        }
    }

    /// `None` if the file is linted on its own, so the working directory is unknown.
    fn routes<'a>(&self, file: &'a File<'a>) -> Option<&Routes> {
        let modules = file.modules()?;
        let root_dir = file.settings().get(b"next").and_then(|it| it.get(b"rootDir"));
        let mut slot = &self.routes;
        loop {
            let mut is_new = false;
            let routes = slot.get_or_init(|| {
                is_new = true;
                Box::new(Routes {
                    cwd: modules.cwd().into(),
                    root_dir: root_dir.cloned(),
                    urls: self.urls(modules, root_dir),
                    next: OnceLock::new(),
                })
            });
            if is_new || (*routes.cwd == *modules.cwd() && routes.root_dir.as_ref() == root_dir) {
                return Some(routes);
            }
            slot = &routes.next;
        }
    }

    /// What the package's `create` does before it listens. Empty if there's no directory of pages.
    fn urls(&self, modules: &dyn Modules, root_dir: Option<&Json>) -> Vec<Route> {
        let Some(roots) = root_directories(modules, root_dir) else {
            return Vec::new();
        };
        let in_roots = |first: &[u8], second: &[u8]| -> Vec<Vec<u8>> {
            let both = |root: &Vec<u8>| [paths::join_normalized(root, first), paths::join_normalized(root, second)];
            roots.iter().flat_map(both).collect()
        };
        let pages_directories = match &self.pages_directories {
            Some(directories) => directories.iter().map(|it| it.to_vec()).collect(),
            None => in_roots(b"pages", b"src/pages"),
        };
        // `fs.existsSync(directory)`. A directory is spelled as the package has it, and what's relative is in the
        // working directory. Upstream throws if it's a file, which has no pages here.
        let found = |directory: &[u8]| {
            let path = paths::resolve(modules.cwd(), directory);
            (!directory.is_empty() && modules.exists(&path)).then_some(path)
        };
        let (mut by_source, mut routes) = (FxHashMap::default(), Vec::new());
        // The pages and the routes of the app are each a `Set` of URLs. Two of them can still make the same source.
        let mut add = |urls: &[Vec<u8>]| {
            let mut seen = FxHashSet::default();
            for url in urls.iter().filter(|url| seen.insert(&url[..])) {
                let url_reg = [b"^", &url[..], b"$"].concat();
                let source = DYNAMIC_SEGMENTS.replace(&url_reg, br"((?!.+?\..+?).*?)").into_owned();
                // Upstream throws for a page whose name makes no regular expression. Here it matches nothing.
                let index = *by_source.entry(source).or_insert_with_key(|source| {
                    let regex = Regex::from_bytes(source, b"").ok()?;
                    routes.push(Route { prefix: literal_prefix(source).into(), regex, count: 0 });
                    Some(routes.len() - 1)
                });
                if let Some(route) = index.and_then(|it| routes.get_mut(it)) {
                    route.count += 1;
                }
            }
        };
        let mut urls = Vec::new();
        for path in pages_directories.iter().filter_map(|it| found(it)) {
            parse_url_for_pages(modules, b"/".to_vec(), path, &mut urls);
        }
        for url in &mut urls {
            *url = normalize_url(url).unwrap_or_default().to_vec();
        }
        add(&urls);
        urls.clear();
        for path in in_roots(b"app", b"src/app").iter().filter_map(|it| found(it)) {
            parse_url_for_app_dir(modules, &path, &mut urls);
        }
        for url in &mut urls {
            *url = normalize_app_path(url);
        }
        add(&urls);
        routes
    }
}

/// `/^(https?:\/\/|\/\/)/.test(href_path)`
fn is_outgoing(href_path: &[u8]) -> bool {
    [&b"http://"[..], b"https://", b"//"].iter().any(|it| href_path.starts_with(it))
}

/// `getRootDirs`. `None` where fast-glob throws: for an empty pattern.
fn root_directories(modules: &dyn Modules, root_dir: Option<&Json>) -> Option<Vec<Vec<u8>>> {
    let patterns = match root_dir {
        Some(pattern @ Json::String(_)) => std::slice::from_ref(pattern),
        Some(Json::Array(patterns)) => &patterns[..],
        _ => return Some(vec![modules.cwd().to_vec()]),
    };
    let mut roots = Vec::new();
    for pattern in patterns.iter().filter_map(Json::as_str) {
        if pattern.is_empty() {
            return None;
        }
        crate::fast_glob::process_root_dir(modules, pattern, &mut roots);
    }
    Some(roots)
}

/// The name without the extension that `/(\.(j|t)sx?)$/` matches.
fn page_name(name: &[u8]) -> Option<&[u8]> {
    let extensions: [&[u8]; 4] = [b".js", b".jsx", b".ts", b".tsx"];
    extensions.iter().find_map(|it| name.strip_suffix(*it))
}

/// `parseUrlForPages`. The order of the URLs doesn't matter.
fn parse_url_for_pages(modules: &dyn Modules, url_prefix: Vec<u8>, directory: Vec<u8>, urls: &mut Vec<Vec<u8>>) {
    let mut pending = vec![(url_prefix, directory)];
    while let Some((url_prefix, directory)) = pending.pop() {
        for entry in modules.read_directory(&directory) {
            if let Some(page) = page_name(&entry.name) {
                if page == b"index" {
                    urls.push(url_prefix.clone());
                }
                urls.push([&url_prefix[..], page].concat());
            } else if entry.kind == PathKind::Directory && entry.link.is_none() {
                let url_prefix = [&url_prefix[..], &entry.name[..], b"/"].concat();
                pending.push((url_prefix, paths::join(&directory, &entry.name)));
            }
        }
    }
}

/// `parseUrlForAppDir`. Like upstream, it reads the directories in `directory` as directories of `pages`.
fn parse_url_for_app_dir(modules: &dyn Modules, directory: &[u8], urls: &mut Vec<Vec<u8>>) {
    for entry in modules.read_directory(directory) {
        match page_name(&entry.name) {
            Some(b"page") => urls.push(b"/".to_vec()),
            Some(b"layout") => {}
            Some(page) => urls.push([b"/", page].concat()),
            None if entry.kind == PathKind::Directory && entry.link.is_none() => {
                let url_prefix = [b"/", &entry.name[..], b"/"].concat();
                parse_url_for_pages(modules, url_prefix, paths::join(directory, &entry.name), urls);
            }
            None => {}
        }
    }
}

/// `normalizeURL`. `None` is the `undefined` it returns for an empty string.
fn normalize_url(url: &[u8]) -> Option<Url> {
    if url.is_empty() {
        return None;
    }
    let url = strings::index_of_char_usize(url, b'?').map_or(url, |at| &url[..at]);
    let url = strings::index_of_char_usize(url, b'#').map_or(url, |at| &url[..at]);
    // `url.replace(/(\/index\.html)$/, "/")`
    let url = url.strip_suffix(b"index.html").filter(|it| it.ends_with(b"/")).unwrap_or(url);
    let mut normalized = Url::from_slice(url);
    if !url.is_empty() && !url.ends_with(b"/") {
        normalized.push(b'/');
    }
    Some(normalized)
}

/// `normalizeAppPath`
fn normalize_app_path(route: &[u8]) -> Vec<u8> {
    let mut pathname = Vec::with_capacity(route.len());
    let mut segments = strings::split(route, b"/").peekable();
    while let Some(segment) = segments.next() {
        let is_group = segment.starts_with(b"(") && segment.ends_with(b")");
        let is_leaf = matches!(segment, b"page" | b"route") && segments.peek().is_none();
        if !segment.is_empty() && !is_group && !segment.starts_with(b"@") && !is_leaf {
            pathname.push(b'/');
            pathname.extend_from_slice(segment);
        }
    }
    if pathname.is_empty() {
        pathname.push(b'/');
    }
    pathname
}

/// The text after the `^` of `source`, the source of a regular expression without flags, that every match starts
/// with. It ends before the first character that can mean something else than itself, and before the one that a
/// quantifier there applies to. Empty if an alternative may not start with the `^`.
fn literal_prefix(source: &[u8]) -> &[u8] {
    let Some(rest) = source.strip_prefix(b"^").filter(|_| !strings::contains_char(source, b'|')) else {
        return b"";
    };
    let is_literal = |byte: &&u8| byte.is_ascii() && !strings::contains_char(br"\^$.*+?()[]{}", **byte);
    let len = rest.iter().take_while(is_literal).count();
    let is_quantified = matches!(rest.get(len), Some(b'*' | b'+' | b'?' | b'{'));
    &rest[..len.saturating_sub(usize::from(is_quantified))]
}

/// `getStaticValue` of what follows the `=` of an attribute: of the `Literal`, or of the expression in the braces.
fn attribute_value<'a>(value: Expr<'a>) -> Option<StaticValue<'a>> {
    if value.jsx_container_span().is_some() {
        return get_static_value(value, Some(value.file().scope())).filter(|_| !value.is_missing());
    }
    match value.kind() {
        ExprKind::String(text) => Some(StaticValue::string(text.bytes())),
        _ => None,
    }
}

/// `getHrefValues` of what follows `href=`, without the values that aren't strings: the value if it's constant,
/// otherwise what the first parameter of an inline `map` callback stands for, over a constant array.
fn href_values<'a>(node: Expr<'a>) -> SmallVec<[Cow<'a, [u8]>; 1]> {
    let string = |value: StaticValue<'a>| match value {
        StaticValue::String(text) => Some(text),
        _ => None,
    };
    if let Some(constant) = attribute_value(node) {
        return string(constant).into_iter().collect();
    }
    let scope = Some(node.file().scope());
    // `item?.href` is a `ChainExpression`, and what follows the `=` without braces is no expression.
    let is_member = node.jsx_container_span().is_some() && !node.is_chain_root();
    let identifier = node.object().filter(|_| is_member).unwrap_or(node);
    if identifier.tag() != ExprTag::Ident {
        return smallvec![];
    }
    let Some(variable) = find_variable_of(identifier) else {
        return smallvec![];
    };
    let mut definitions = variable.declarations();
    let (Some(Declaration::Param(name)), None) = (definitions.next(), definitions.next()) else {
        return smallvec![];
    };
    let Node::Param(parameter) = name.parent() else {
        return smallvec![];
    };
    let Node::Func(callback) = Node::Param(parameter).parent() else {
        return smallvec![];
    };
    // typescript-estree has `this` among the parameters, and a default or a `...` is a node around the name.
    let is_first = callback.this_param().is_none()
        && callback.params().first() == Some(parameter)
        && parameter.default().is_none()
        && !parameter.is_rest();
    // The function of a method is the value of the property, and no argument.
    let call = match callback.owner() {
        Node::Expr(function) if is_first => match function.parent() {
            Node::Expr(call) => call.as_call().filter(|call| call.args().first() == Some(function)),
            _ => None,
        },
        _ => None,
    };
    let callee = call.map(|it| it.callee()).filter(|it| !it.is_chain_root());
    let Some(array) = callee.and_then(|callee| {
        let is_map = get_property_name(callee, scope).is_some_and(|it| *it == *b"map");
        callee.object().filter(|_| is_map)
    }) else {
        return smallvec![];
    };
    // Nothing is inferred if the callback assigns to its parameter, changes it or passes it on. Only what JSX reads
    // directly counts.
    let is_read_by_jsx = |reference: Reference<'a>| {
        let Some(identifier) = reference.expr().filter(|_| reference.is_read_only()) else {
            return false;
        };
        let member = match identifier.parent() {
            Node::Expr(parent) if parent.object() == Some(identifier) => Some(parent),
            _ => None,
        };
        match member {
            Some(member) => member.jsx_container_span().is_some() && !member.is_chain_root(),
            None => identifier.jsx_container_span().is_some(),
        }
    };
    if !variable.references().all(is_read_by_jsx) {
        return smallvec![];
    }
    let Some(StaticValue::Array(items)) = get_static_value(array, scope) else {
        return smallvec![];
    };
    if node == identifier {
        return items.into_iter().filter_map(string).collect();
    }
    let Some(property) = get_property_name(node, scope) else {
        return smallvec![];
    };
    items.iter().filter_map(|item| own_string_property(item, &property)).collect()
}

/// `Object.prototype.hasOwnProperty.call(item, property) ? item[property] : undefined`, if that's a string.
fn own_string_property<'a>(item: &StaticValue<'a>, property: &[u8]) -> Option<Cow<'a, [u8]>> {
    let character = |text: &[u8]| Some(Cow::Owned(char_at(text, array_index(property)?)?));
    let value = match item {
        StaticValue::Object(properties) => &properties.iter().find(|it| it.0.as_str() == Some(property))?.1,
        StaticValue::Array(items) => items.get(array_index(property)?)?,
        StaticValue::String(text) => return character(text),
        StaticValue::Wrapper(wrapped) => return character(wrapped.as_str()?),
        _ => return None,
    };
    match value {
        StaticValue::String(text) => Some(text.clone()),
        _ => None,
    }
}

/// The index that `name` is as the name of a property of an array or of a string.
fn array_index(name: &[u8]) -> Option<usize> {
    let is_canonical = name == b"0" || (!name.starts_with(b"0") && name.iter().all(u8::is_ascii_digit));
    if !is_canonical || name.is_empty() {
        return None;
    }
    let mut digits = name.iter();
    digits.try_fold(0_usize, |index, digit| index.checked_mul(10)?.checked_add(usize::from(digit - b'0')))
}

/// `text[index]`: one UTF-16 code unit.
fn char_at(text: &[u8], index: usize) -> Option<Vec<u8>> {
    let mut at = 0;
    for (_, code_point) in strings::wtf8_codepoints(text) {
        let len = strings::codepoint_len_utf16(code_point) as usize;
        if index < at + len {
            let unit = match (len, index - at) {
                (1, _) => code_point,
                (_, 0) => 0xD800 + ((code_point - 0x1_0000) >> 10),
                _ => 0xDC00 + ((code_point - 0x1_0000) & 0x3FF),
            };
            let mut unit_text = Vec::with_capacity(3);
            strings::push_codepoint_wtf8(&mut unit_text, unit);
            return Some(unit_text);
        }
        at += len;
    }
    None
}
