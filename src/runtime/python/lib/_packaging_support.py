"""Called when the tools that install and build packages have been imported."""
import functools, os, shlex, sys, sysconfig


def accept_stable_abi(tags):
    generic_tags = tags.generic_tags

    @functools.wraps(generic_tags)
    def with_stable_abi(interpreter=None, abis=None, platforms=None, **options):
        platforms = list(platforms or tags.platform_tags())
        yield from generic_tags(interpreter, abis, platforms, **options)
        if abis is None and interpreter in (None, tags.interpreter_name() + tags.interpreter_version()):
            for minor in range(sys.version_info.minor, 1, -1):
                yield from (tags.Tag(f"cp3{minor}", "abi3t", platform) for platform in platforms)

    tags.generic_tags = with_stable_abi


def wrap_compilers():
    wrapper = sys.base_prefix + "/libexec/compile"
    if os.access(wrapper, os.X_OK) and os.environ.get("RUSTC_WRAPPER") != wrapper:
        for name in "CC", "CXX":
            os.environ[name] = f"{shlex.quote(wrapper)} {os.environ.get(name) or sysconfig.get_config_var(name)}"
        os.environ["_PYTHON_RUSTC_WRAPPER"] = os.environ.get("RUSTC_WRAPPER", "")
        os.environ["RUSTC_WRAPPER"] = wrapper
