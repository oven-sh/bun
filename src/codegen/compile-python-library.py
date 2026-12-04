# Reads lines of "<file>\t<name at run time>", and writes the size and the contents of a .pyc file for each.
import marshal
import sys
from importlib.util import MAGIC_NUMBER, source_hash

if MAGIC_NUMBER[:2] != int(sys.argv[1]).to_bytes(2, "little"):
    sys.exit(1)
for line in sys.stdin.read().splitlines():
    file, name = line.split("\t")
    with open(file, "rb") as stream:
        source = stream.read()
    code = compile(source, name, "exec", dont_inherit=True, optimize=0)
    unchecked = MAGIC_NUMBER + b"\1\0\0\0" + source_hash(source) + marshal.dumps(code)
    sys.stdout.buffer.write(len(unchecked).to_bytes(4, "little") + unchecked)
