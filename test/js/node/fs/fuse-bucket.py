# A mount of a bucket. A file is uploaded whole, so it can only be written once it was truncated.
# Mountpoint for Amazon S3 says so in open(), as for /open-*. rclone says so in write().
# /never-* refuses every write. Prints each upload.
import errno, os, stat
import fuse

fuse.fuse_python_api = (0, 2)

opened = []


class Upload:
    def __init__(self, path):
        self.path = path
        self.data = None


class Bucket(fuse.Fuse):
    def getattr(self, path):
        st = fuse.Stat()
        st.st_mode = stat.S_IFDIR | 0o755 if path == "/" else stat.S_IFREG | 0o644
        st.st_nlink = 1
        st.st_size = len("old and long")
        return st

    def open(self, path, flags):
        if path.startswith("/open-") and not flags & os.O_TRUNC:
            return -errno.EPERM
        upload = Upload(path)
        opened.append(upload)
        if flags & os.O_TRUNC:
            self.truncate(path, 0)
        return upload

    # As in rclone, it reaches every descriptor of the file.
    def truncate(self, path, size):
        for upload in opened:
            if upload.path == path and size == 0:
                upload.data = b""

    def write(self, path, data, offset, upload):
        if upload.data is None or path.startswith("/never-"):
            return -errno.EPERM
        upload.data += data
        return len(data)

    def flush(self, path, upload):
        opened.remove(upload)
        if upload.data is not None:
            print(path, upload.data, flush=True)


server = Bucket(dash_s_do="setsingle")
server.parse(errex=1)
server.main()
