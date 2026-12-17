//! <https://github.com/nodejs/node-gyp/blob/v13.1.0/lib/process-release.js> and
//! <https://github.com/nodejs/node-gyp/blob/v13.1.0/lib/install.js>

use core::time::Duration;

use bstr::BStr;
use bun_core::{MutableString, ZStr, strings, zstr};
use bun_http::ssl_config::{Builder, global_registry};
use bun_paths::{Path, basename};
use bun_sys::{Dir, E, File, O};
use bun_url::{URL, whatwg};

use crate::error::{Error, Result, gyp_error, unsupported};
use crate::host::{Host, read_file};
use crate::options::Options;
use crate::python::span;
use crate::value::Dict;

/// The directory is shared with the node-gyp package, which has this number in its package.json.
const INSTALL_VERSION: u32 = 11;

pub(crate) struct Release {
    pub(crate) version: Vec<u8>,
    pub(crate) name: Vec<u8>,
    tarball_url: Vec<u8>,
    is_pre: bool,
}

/// Without the `v` and the build metadata, and what follows the `-`.
fn parse_version(text: &[u8]) -> Option<(&[u8], Option<&[u8]>)> {
    let is_identifier = |text: &[u8]| {
        !text.is_empty()
            && (text.iter()).all(|it| it.is_ascii_alphanumeric() || matches!(it, b'.' | b'-'))
    };
    let text = text.strip_prefix(b"v").unwrap_or(text);
    let (version, build) = strings::split_once_char(text, b'+').unzip();
    let version = version.unwrap_or(text);
    let (numbers, prerelease) = strings::split_once_char(version, b'-').unzip();
    let numbers = numbers.unwrap_or(version);
    let is_valid = strings::count_char(numbers, b'.') == 2
        && strings::split(numbers, b".")
            .all(|it| !it.is_empty() && it.iter().all(u8::is_ascii_digit))
        && prerelease.is_none_or(is_identifier)
        && build.is_none_or(is_identifier);
    is_valid.then_some((version, prerelease))
}

/// `runtime` has what node-gyp reads from the `process` that it runs in.
pub(crate) fn release_of(host: &Host, options: &Options, runtime: &Dict) -> Result<Release> {
    let runtime_version = runtime.required_text("version")?;
    let requested = (options.text(b"target")).unwrap_or_else(|| runtime_version.to_vec());
    let parsed = parse_version(requested.trim_ascii());
    let requested = BStr::new(&requested);
    if parsed.is_none() && options.text(b"nodedir").is_none() {
        return Err(gyp_error!("Invalid version number: {requested}"));
    }
    let is_old = |version: &[u8]| matches!(version, [b'0'..=b'3', b'.', ..]);
    let Some((version, prerelease)) = parsed.filter(|(version, _)| !is_old(version)) else {
        return Err(unsupported!("the target {requested}"));
    };

    let own = match runtime_version.strip_prefix(b"v") {
        Some(own) if own == version => runtime.dict(b"release")?,
        _ => Dict::default(),
    };
    let name = own.text(b"name")?.unwrap_or_else(|| "node".into());
    let dist_url = (options.text(b"dist-url"))
        .or_else(|| options.text(b"disturl"))
        .or_else(|| host.non_empty_env(b"NODEJS_ORG_MIRROR").map(<[u8]>::to_vec));
    let tarball_url = match (dist_url, own.text(b"headersUrl")?) {
        (None, Some(url)) if !url.is_empty() => url.to_vec(),
        (dist_url, _) => {
            let base = dist_url.as_deref().unwrap_or(b"https://nodejs.org/dist");
            let suffix: &[u8] = if prerelease.is_none() {
                b"-headers.tar.gz"
            } else {
                b".tar.gz"
            };
            let base = strings::trim_right(base, b"/");
            [base, b"/v", version, b"/", &name, b"-v", version, suffix].concat()
        }
    };
    Ok(Release {
        version: version.to_vec(),
        name: name.to_vec(),
        tarball_url,
        is_pre: prerelease.is_some_and(|it| it == b"pre" || it.starts_with(b"pre.")),
    })
}

/// The variables that select a proxy, as undici's `EnvHttpProxyAgent` gets them.
fn network_environment(host: &Host, options: &Options) -> bun_dotenv::Loader {
    let mut env = bun_dotenv::Loader::init_with_map(host.env.clone_with_allocator());
    let proxies = match (options.text(b"proxy"), env.proxy_env_for_both_schemes()) {
        (Some(proxy), _) => [Some(proxy.clone()), Some(proxy)],
        (None, [http, https]) => [http, https.or(http)].map(|it| it.map(<[u8]>::to_vec)),
    };
    let [http, https] = proxies;
    let no_proxy = options.text(b"noproxy");
    for (name, value) in [
        ("http_proxy", http),
        ("https_proxy", https),
        ("no_proxy", no_proxy),
    ] {
        if let Some(value) = value {
            env.map.put(name.as_bytes(), &value);
        }
    }
    env
}

/// The default certificate store only reads the environment of the process.
pub fn certificate_variable_from_file(env: &bun_dotenv::Map) -> Option<&'static ZStr> {
    [
        zstr!("NODE_EXTRA_CA_CERTS"),
        zstr!("NODE_USE_SYSTEM_CA"),
        zstr!("SSL_CERT_DIR"),
        zstr!("SSL_CERT_FILE"),
    ]
    .into_iter()
    .find(|name| env.get(name) != bun_core::getenv_z(name))
}

/// The URL of a mirror can have credentials in any part, so no message has it.
fn download(
    host: &Host,
    options: &Options,
    mut url: whatwg::Parsed,
    name: &BStr,
) -> Result<Vec<u8>> {
    let mut headers = bun_http::HeaderBuilder::default();
    let authorization =
        bun_http::async_http::basic_authorization(&URL::parse(&url.href().to_utf8()));
    if let Some(authorization) = &authorization {
        headers.count("Authorization", authorization);
        bun_core::handle_oom(headers.allocate());
        headers.append("Authorization", authorization);
    }
    url.remove_credentials();
    url.remove_fragment_identifier();
    let href = url.href().to_owned_slice();
    let env = network_environment(host, options);
    let reject_unauthorized = env.get_tls_reject_unauthorized();
    if let Some(name) = certificate_variable_from_file(&host.env) {
        return Err(unsupported!(
            "${} in a .env file",
            BStr::new(name.as_bytes())
        ));
    }
    let certificates = match options.text(b"cafile") {
        Some(path) => Some([read_file(&host.path(&path))?.into()]),
        None => None,
    };
    let mut tls = Builder::default();
    // The default context of `bun install` trusts the certificates for the registry.
    tls.requires_custom_request_ctx = true;
    let tls = tls.build(
        reject_unauthorized,
        None,
        certificates.as_ref().map(|it| &it[..]),
    );
    let tls = global_registry::intern(tls);

    host.print_stderr(format_args!("Downloading {name}"));
    let mut retries_left = 3;
    loop {
        let request = bun_http::AsyncHTTP::init(
            bun_http::Method::GET,
            URL::parse(&href).into(),
            bun_core::handle_oom(headers.entries.clone()),
            headers.content.written_slice().into(),
            b"",
            bun_http::FetchRedirect::Follow,
            bun_http::async_http::Options {
                proxy_settings: bun_http::ProxySettings::from_env(&env),
                reject_unauthorized: Some(reject_unauthorized),
                tls_props: Some(tls.clone()),
                ..Default::default()
            },
        );
        let mut body = MutableString::default();
        let reason = match request.send_sync(&mut body).map(|it| it.status_code()) {
            Ok(200) => return Ok(body.list),
            Ok(status) => {
                if status < 500 {
                    retries_left = 0;
                }
                format!("status {status}")
            }
            Err(err @ (bun_http::Error::Cert(_) | bun_http::Error::UnsupportedProxyProtocol)) => {
                let message = format!("Could not download {name}: {}", err.name());
                return Err(Error::Client(message));
            }
            Err(err) => err.name().to_owned(),
        };
        if retries_left == 0 {
            return Err(gyp_error!("Could not download {name}: {reason}"));
        }
        std::thread::sleep(Duration::from_millis(600 / (retries_left * retries_left)));
        retries_left -= 1;
    }
}

fn download_verified(host: &Host, options: &Options, tarball_url: &[u8]) -> Result<Vec<u8>> {
    let sums_name = "SHASUMS256.txt";
    let url = whatwg::Parsed::from_utf8(tarball_url).filter(|url| url.is_http_or_https());
    let sums_url = (url.as_deref()).and_then(|url| {
        whatwg::Parsed::from_string_with_base(&bun_core::String::static_(sums_name), Some(url))
    });
    let Some((url, sums_url)) = url.zip(sums_url) else {
        return Err(gyp_error!(
            "The URL to download the headers from is not a valid http: or https: URL"
        ));
    };
    let name = BStr::new(basename(tarball_url));
    let tarball = download(host, options, url, name)?;
    let sums = download(host, options, sums_url, BStr::new(sums_name))?;

    let expected = strings::split(&sums, b"\n").find_map(|line| {
        let mut fields = strings::tokenize_any(line, b" \t\r");
        let (sum, file) = fields.next().zip(fields.next())?;
        (file.strip_prefix(b"./").unwrap_or(file) == name).then_some(sum)
    });
    let mut digest = [0; 32];
    bun_sha_hmac::sha::SHA256::hash(&tarball, &mut digest);
    let actual = bun_core::fmt::bytes_to_hex_lower_string(&digest);
    match expected {
        Some(expected) if expected == actual.as_bytes() => Ok(tarball),
        Some(expected) => Err(gyp_error!(
            "{name} has the checksum {actual}, but {sums_name} has {}",
            BStr::new(expected)
        )),
        None => Err(gyp_error!("{sums_name} has no checksum for {name}")),
    }
}

/// The paths are without their first component.
fn read_headers(tarball: &[u8]) -> Result<Vec<(Vec<u8>, Vec<u8>)>> {
    let invalid = |err: bun_tar::Error| gyp_error!("Could not read the headers tarball: {err}");
    let options = bun_tar::Options::for_host(bun_tar::Dialect::General);
    let mut decoder = bun_tar::MemoryDecoder::new(tarball, options).map_err(invalid)?;
    // About five times as much as Node.js has.
    let mut room = 256 << 20;
    let mut files = Vec::new();
    while let Some(entry) = decoder.next_entry().map_err(invalid)? {
        let path = entry.path();
        if entry.kind() != bun_sys::FileKind::File
            || !(path.ends_with(b".h") || path.ends_with(b".gypi"))
        {
            continue;
        }
        if strings::split(path, b"/").any(|component| component == b"..") {
            let path = BStr::new(path);
            return Err(gyp_error!(
                "The headers tarball has an entry outside of it: {path}"
            ));
        }
        let Some((_, path)) = strings::split_once_char(path, b'/') else {
            continue;
        };
        let (path, mut contents) = (path.to_vec(), Vec::new());
        decoder.read_data(room, &mut contents).map_err(invalid)?;
        room -= contents.len();
        if room == 0 {
            return Err(gyp_error!("The headers tarball is too large"));
        }
        files.push((path, contents));
    }
    if files.is_empty() {
        return Err(gyp_error!("The headers tarball has no headers"));
    }
    Ok(files)
}

/// Another install can be compiling against the same directory.
fn write_atomically(directory: &Dir, path: &Path, contents: &[u8]) -> bun_sys::Maybe<()> {
    let mut temporary = Path::from(path.as_bytes());
    write!(temporary, ".{:x}", bun_core::fast_random());
    let flags = O::WRONLY | O::CREAT | O::EXCL | O::CLOEXEC;
    let written = File::make_openat(directory, &temporary, flags, 0o666)?.write_all(contents);
    written
        .and_then(|()| bun_sys::renameat(directory, &temporary, directory, path))
        .inspect_err(|_| _ = bun_sys::unlinkat(directory, &temporary))
}

fn unpack(files: &[(Vec<u8>, Vec<u8>)], base: &Dir, directory: &[u8]) -> bun_sys::Maybe<()> {
    let marker = Path::from_parts(&[directory, b"installVersion"]);
    match bun_sys::unlinkat(base, &marker) {
        Err(err) if err.get_errno() != E::ENOENT => return Err(err),
        _ => {}
    }
    for (path, contents) in files {
        write_atomically(base, &Path::from_parts(&[directory, path]), contents)?;
    }
    write_atomically(base, &marker, format!("{INSTALL_VERSION}\n").as_bytes())
}

/// Returns the directory that has `include/node`.
pub(crate) fn ensure_headers(host: &Host, options: &Options, release: &Release) -> Result<Vec<u8>> {
    if release.is_pre {
        return Err(gyp_error!(
            "\"pre\" versions of node cannot be installed, use the --nodedir flag instead"
        ));
    }
    let dev_dir = match (
        options.text(b"devdir"),
        host.non_empty_env(b"XDG_CACHE_HOME"),
    ) {
        (Some(dev_dir), _) => host.resolve(&[&host.expand_home(&dev_dir)?]),
        (None, Some(cache)) => host.resolve(&[cache, b"node-gyp"]),
        (None, None) => host.resolve(&[host.home()?, b".cache/node-gyp"]),
    };
    let version_dir = match &release.name[..] {
        b"node" => release.version.clone(),
        name => [name, b"-", &release.version].concat(),
    };
    let directory = host.resolve(&[&dev_dir, &version_dir]);
    let tarball = options.text(b"tarball");
    let is_installed = || {
        let marker = read_file(&Path::from_parts(&[
            &directory,
            b"installVersion".as_slice(),
        ]));
        tarball.is_none()
            && marker.is_ok_and(|text| {
                let digits = &text[..span(&text, u8::is_ascii_digit)];
                bun_core::fmt::parse_decimal(digits).is_some_and(|it: u32| it >= INSTALL_VERSION)
            })
    };
    if is_installed() {
        return Ok(directory.to_vec());
    }

    // Only saves the builds that start together from all downloading.
    let lock = bun_sys::mkdir_recursive(&dev_dir).and_then(|()| Dir::open(&dev_dir));
    if let Ok(lock) = &lock
        && bun_sys::flock(lock.fd(), bun_sys::FileLockMode::Exclusive, false).is_ok()
        && is_installed()
    {
        return Ok(directory.to_vec());
    }

    let files = read_headers(&match &tarball {
        Some(path) => read_file(&host.path(path))?,
        None => download_verified(host, options, &release.tarball_url)?,
    })?;
    match lock.and_then(|dev_dir| unpack(&files, &dev_dir, &version_dir)) {
        Err(err) if matches!(err.get_errno(), E::EACCES | E::EROFS) => {
            // node-gyp uses $TMPDIR/.node-gyp, where another user can have put headers.
            let relative = Path::from_parts(&[b"build/node-gyp".as_slice(), &version_dir]);
            let local = host.path(&relative);
            host.print_stderr(format_args!(
                "warn: {} is not writable, so the headers go into {}",
                bun_core::fmt::quote(&dev_dir),
                bun_core::fmt::quote(&local),
            ));
            unpack(&files, &Dir::open(&host.cwd)?, &relative)?;
            Ok(local.to_vec())
        }
        result => result.map(|()| directory.to_vec()).map_err(Error::Sys),
    }
}
