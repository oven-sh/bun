"""Runs a compiler. Code that uses fields which only the objects of CPython have is made to call functions instead."""
import os, sys

# By field: how to read, and how to write.
FIELDS = {
    "ob_type": ("(Py_TYPE)(@)", "_Py_SetType"),
    "ob_refcnt": ("(Py_REFCNT)(@)", "_Py_SetRefcnt"),
    "ob_size": ("(Py_SIZE)(@)", "_Py_SET_SIZE_impl"),
    "ob_item": ("_PySequence_ItemAddress(@, 0)", None),
    "ob_fval": ("PyFloat_AsDouble(@)", None),
    "ob_start": ("PyByteArray_AsString(@)", None),
    "ob_bytes": ("PyByteArray_AsString(@)", None),
    "allocated": ("(Py_SIZE)(@)", None),
    "ma_used": ("PyDict_Size(@)", None),
    "used": ("PySet_Size(@)", None),
    "length": ("_PyUnicode_Length(@)", None),
    "hash": ("_PyUnicode_CachedHash(@)", None),
    "utf8": ("((void)@, (char *)0)", None),
    "utf8_length": ("((void)@, (Py_ssize_t)0)", None),
    "ob_hash": ("((void)@, (Py_hash_t)-1)", "(void)"),
    **{name: (f"_PyObject_FromField(#_{name})", None) for name in """
        im_func im_self m_self m_module ob_ref func tzinfo start stop step context cause code value obj""".split()},
    **{name: (f"{'_PyObject_FromField' * (name != 'written')}(*(__typeof__(#_{name}) *)_PyException_Field(@, __builtin_offsetof(__typeof__($), _{name})))", None)
       for name in "msg excs excs_str myerrno strerror filename filename2 written".split()},
    **{"func_" + name.lower(): (f"PyFunction_Get{name}(@)", None) for name in ("Code", "Module", "Annotations")},
    **{"co_" + name: (f'_PyObject_BorrowAttr(@, "co_{name}")', None) for name in ("consts", "names", "linetable", "exceptiontable")},
}
INITIALIZERS = {"ob_type": "_ob_type", "ob_size": "_ob_size", "ob_refcnt": "_ob_word = 2 + 0 *", "ob_refcnt_full": "_ob_word = 2 + 0 *", "ob_flags": "_ob_word = 2 + 0 *"}
COMPLAINT = (r"^.*?:(\d+):(\d+): error: (?=.*\b_?(?:Py[A-Z]|object\b|longobject\b))"
             r".*?(?:no member named|field designator|has no non-static data member named) '(\w+)'")


def matching(text, i, step):
    """The bracket that belongs to the one at i."""
    depth = 0
    while True:
        depth += (text[i] in "([{") - (text[i] in ")]}")
        if not depth:
            return i
        i += step


def start_of_operand(text, end):
    """Of the postfix expression that ends there."""
    import re
    while True:
        end = len(text[:end].rstrip())
        if text[end - 1] in ")]":
            start = matching(text, end - 1, -1)
            before = text[max(start - 300, 0):start]
            if cast := re.search(r"\w+\s*<[\w\s:*&]*>\s*$", before):
                before, start = before[:cast.start()], start - len(cast[0])
            elif text[start] == "[" or re.search(r"(\]|\b(?!(?:return|else|do|case|sizeof)\b)\w+)\s*$", before):
                end = start
                continue
        else:
            start = end - len(re.search(r"\w*$", text[max(end - 300, 0):end])[0])
            before = text[max(start - 300, 0):start]
        if not (link := re.search(r"(->|\.|::)\s*$", before)):
            return start
        end = start - len(link[0])


def rewrite(lines, line, column, field):
    import re
    first = max(line - 40, 0)
    text = "\n".join(lines[first:line + 40])
    masked = re.sub(r"""("(\\.|[^"\\\n])*"|'(\\.|[^'\\\n])*')""", lambda m: "_" * len(m[0]), text)
    at = sum(len(l) + 1 for l in lines[first:line]) + column
    access = min(re.finditer(rf"(->|\.)\s*{field}\b", masked), key=lambda m: abs(m.start() - at), default=None)
    if not access:
        return False
    start, end = start_of_operand(masked, access.start()), access.end()
    operand = text[start:access.start()]
    if operand.strip()[:1] in ("", "."):
        new = INITIALIZERS.get(field)
        start, end = end - len(field), masked.index("=", end) + 1 if new and "=" in new else end
    elif field in FIELDS:
        read, write = FIELDS[field]
        target = f"((PyObject *){'&' * (access[1] == '.')}({operand}))"
        new = re.sub("[#@$]", lambda m: {"#": operand + access[1], "@": target, "$": "*" * (access[1] != ".") + operand}[m[0]], read)
        if field == "ob_item" and masked[end] == "[" and re.match(r"\s*=(?!=)", masked[(close := matching(masked, end, 1)) + 1:]):
            write, target, end = "_PySequence_InitItem", f"{target}, {text[end + 1:close]}", close + 1
        before, after = re.search(r"(\+\+|--)\s*$", masked[:start]), re.match(r"\s*(\+\+|--|[-+]?=(?!=))", masked[end:])
        if field == "ob_refcnt" and (step := before or after) and step[1][1:] in ("+", "-"):
            start, end = (before.start(), end) if before else (start, end + after.end())
            new = f"_Py_AddToRefcnt({target}, {step[1][0]}1, {int(not before)})"
        elif after and not write:
            new = new.removeprefix("_PyObject_FromField") if "#" in read else None
        elif after:
            value = end = end + after.end()
            while masked[end] not in ",;)]}":
                end = matching(masked, end, 1) + 1
            new = f"{write}({'(PyVarObject *)' * (field == 'ob_size')}{target}, {new + after[1][0] if after[1] != '=' else ''}({text[value:end]}))"
    else:
        return False
    if new:
        new = new.replace("\n", " ") + "\n" * text.count("\n", start, end)
        lines[first:line + 40] = (text[:start] + new + text[end:]).split("\n")
    return bool(new)


def compile_c(command):
    import re, subprocess
    run = lambda *arguments: subprocess.run(arguments, stderr=subprocess.PIPE, env={**os.environ, "LC_ALL": "C"}, encoding="latin-1")
    complaints = lambda result: re.findall(COMPLAINT, re.sub("\33\\[.*?[mK]", "", result.stderr), re.M)
    command.append("-D_Py_HIDE_FIELDS")
    result = run(*command)
    sources = [argument for argument in command if re.fullmatch(r"[^-].*\.(c|cc|cpp|cxx|C|m|mm)", argument)]
    if result.returncode and complaints(result) and len(sources) == 1 and "-o" in command and "fatal error" not in result.stderr:
        output = command.index("-o") + 1
        is_c = sources[0].endswith((".c", ".m")) and not command[0].endswith("++")
        expanded = command[output] + (".i" if is_c else ".ii")
        target = ["-MT", command[output]] * (("-MD" in command or "-MMD" in command) and "-MT" not in command and "-MQ" not in command)
        run(*command[:output], expanded, *command[output + 1:], "-E", "-P", *target).check_returncode()
        skipped = {i + 1 for i, argument in enumerate(command) if argument in ("-MF", "-MT", "-MQ", "-include", "-x")}
        command = [expanded if argument in sources else argument for i, argument in enumerate(command)
                   if i not in skipped and i + 1 not in skipped and argument not in ("-MD", "-MMD")]
        command += ["-w", "-ferror-limit=0" if "generated." in result.stderr else "-fmax-errors=0"]
        with open(expanded, encoding="latin-1") as file:
            lines = file.read().split("\n")
        while (result := run(*command)).returncode:
            places = {int(line): (int(column), field) for line, column, field in complaints(result)}
            if not sum(rewrite(lines, line - 1, *place) for line, place in places.items()):
                break
            with open(expanded, "w", encoding="latin-1") as file:
                file.write("\n".join(lines))
    sys.stderr.buffer.write(result.stderr.encode("latin-1"))
    sys.exit(result.returncode)


def adapt_crate(command, name):
    """PyO3 always builds for abi3t, but types show their fields."""
    import re, shutil
    root = next(i for i, argument in enumerate(command) if argument.endswith("src/lib.rs"))
    copy = f"{command[command.index('--out-dir') + 1]}/{name}-{os.environ['CARGO_PKG_VERSION']}"
    shutil.copytree(os.environ["CARGO_MANIFEST_DIR"], copy, dirs_exist_ok=True)
    command[root] = copy + "/src/lib.rs"
    def edit(path, *changes):
        with open(f"{copy}/src/{path}", encoding="utf-8") as file:
            text = file.read()
        for change in changes:
            text = re.sub(*change, text)
        with open(f"{copy}/src/{path}", "w", encoding="utf-8") as file:
            file.write(text)
        return text
    if name == "pyo3_build_config":
        if "ABI3T" not in edit("impl_.rs", (r'ABI3(?="|_PY)', "!"), (r'CARGO_FEATURE_ABI3T"', 'CARGO_PKG_NAME"')):
            sys.exit("This version of PyO3 does not support abi3t")
    else:
        fields = re.search(r"(?s)pub struct PyTypeObject \{.*?\n(.*?pub tp_mro.*?\n)", edit("cpython/object.rs"))[1]
        fields = re.sub(r"object::PyVarObject", "[isize; 3]", re.sub(r"Py\w+(Methods|Procs)", "core::ffi::c_void", fields))
        fields = re.sub(r"object::|(?<= )(?=Py[A-Z_])", "crate::", fields).replace(" c_char", " core::ffi::c_char").replace("crate::impl_::AtomicCULong", "core::ffi::c_ulong")
        edit("pytypedefs.rs", (r"opaque_struct!\(pub PyTypeObject\);", f"#[repr(C)]\npub struct PyTypeObject {{\n{fields}}}"))


def main():
    command = sys.argv[1:]
    if os.path.basename(command[0]).startswith(("rustc", "clippy")):
        if (name := os.environ.get("CARGO_CRATE_NAME")) in ("pyo3_build_config", "pyo3_ffi"):
            adapt_crate(command, name)
        command[:0] = filter(None, [os.environ.get("_PYTHON_RUSTC_WRAPPER")])
    elif "-c" in command and any(f"{sys.base_prefix}/include/python" in argument for argument in command):
        compile_c(command)
    try:
        os.execv(command[0], command) if "/" in command[0] else os.execvp(command[0], command)
    except OSError as error:
        sys.exit(f"{command[0]}: {error.strerror}")
