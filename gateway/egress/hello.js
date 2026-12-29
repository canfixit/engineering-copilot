// SPDX-License-Identifier: Apache-2.0
// Reads the name in a TLS ClientHello, RFC 8446 section 4.1.2 and RFC 6066 section 3. It is the last thing that a
// client says before everything is encrypted. Whatever is unusual is refused, not understood.
const HANDSHAKE = 22, CLIENT_HELLO = 1, SERVER_NAME = 0, ENCRYPTED_HELLO = 0xfe0d;

/** Takes `data` apart from the front. Reading more than there is throws. */
function reader(data) {
  let at = 0;
  const number = (bytes) => { at += bytes; return data.readUIntBE(at - bytes, bytes); };
  const take = (size) => {
    if (at + size > data.length) throw new Error("Too short");
    at += size;
    return data.subarray(at - size, at);
  };
  /** A part that has its length in front, in this many bytes. */
  const part = (bytes) => take(number(bytes));
  return { number, take, part, done: () => at === data.length };
}

function nameOf(record) {
  const message = reader(record);
  if (message.number(1) !== CLIENT_HELLO) return null;
  const hello = reader(message.part(3));
  if (!message.done()) return null;
  hello.take(2 + 32); // Version and random.
  hello.part(1); // Session.
  hello.part(2); // Ciphers.
  hello.part(1); // Compression.
  const extensions = reader(hello.part(2));
  if (!hello.done()) return null;
  let name = null;
  while (!extensions.done()) {
    const type = extensions.number(2);
    const content = extensions.part(2);
    // The name that counts would be another one, which nobody here can read.
    if (type === ENCRYPTED_HELLO) return null;
    if (type !== SERVER_NAME) continue;
    if (name !== null) return null;
    const list = reader(content);
    const names = reader(list.part(2));
    if (!list.done() || names.number(1) !== 0) return null;
    name = names.part(2).toString("latin1");
    if (!names.done()) return null;
  }
  return name;
}

/** The name that a client asks for, undefined if more bytes are needed, or null if it does not say it plainly in one record. */
export function nameIn(data) {
  if (data.length > 0 && data[0] !== HANDSHAKE) return null;
  if (data.length > 1 && data[1] !== 3) return null;
  if (data.length < 5) return undefined;
  const size = data.readUInt16BE(3);
  if (size > 16_384) return null;
  if (data.length < 5 + size) return undefined;
  try {
    return nameOf(data.subarray(5, 5 + size));
  } catch {
    return null;
  }
}
