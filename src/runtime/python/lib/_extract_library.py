"""The dynamic linker only loads real files, and looks for their dependencies next to them."""
import os
import sys
import tempfile
from functools import cache


@cache
def destination():
    status = os.stat(sys.executable)
    parent = f'{tempfile.gettempdir()}/bun-python-{os.getuid()}'
    os.makedirs(parent, 0o700, True)
    if (owner := os.lstat(parent)).st_uid != os.getuid() or owner.st_mode & 0o22:
        parent = tempfile.mkdtemp()
    result = f'{parent}/{status.st_ino:x}-{status.st_mtime_ns:x}'
    if not os.path.exists(result):
        draft = tempfile.mkdtemp(dir=parent)
        for root in '/$bunfs/root', '/$bunfs/python/lib/python3.15/site-packages':
            for directory, _, names in os.walk(root):
                for name in names:
                    if {'so', 'dylib'} & {*name.split('.')[1:]}:
                        os.makedirs(draft + directory[7:], exist_ok=True)
                        with open(f'{directory}/{name}', 'rb') as source, open(f'{draft}{directory[7:]}/{name}', 'wb') as copy:
                            copy.write(source.read())
        try:
            os.rename(draft, result)
        except OSError:
            return draft
    return result


def extract(path):
    return os.fsencode(destination() + path[7:])
