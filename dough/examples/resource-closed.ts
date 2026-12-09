"use dough";
import { Descriptor, sys } from "dough";

class Socket {
  onData: () => void = () => {};
  constructor(private fd: Descriptor | null) {}

  close(): void {
    const fd = this.fd;
    this.fd = null;
    fd?.[Symbol.dispose]();
  }

  answer(): void {
    const fd = this.fd;
    if (fd === null) return;
    this.onData();
    sys.write(fd, new Uint8Array(1));
  }
}

const socket = new Socket(null);
socket.onData = () => socket.close();
socket.answer();
