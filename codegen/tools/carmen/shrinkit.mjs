// The three pinned ShrinkIt archives use NuFX v3, stored and LZW/2 threads.
// See https://ciderpress2.com/formatdoc/NuLZW-notes.html
function expand(src, size) {
  const out = Buffer.alloc(Math.ceil(size / 4096) * 4096);
  const dict = Array.from({ length: 256 }, (_, n) => Buffer.of(n));
  let pos = 2, next = 257, prev;
  for (let base = 0; base < size; base += 4096) {
    const header = src.readUInt16LE(pos);
    const length = header & 0x1fff;
    if (!length || length > 4096) throw new Error("bad ShrinkIt chunk size");
    const chunk = Buffer.alloc(length);
    if (header & 0x8000) {
      const end = pos + src.readUInt16LE(pos + 2);
      pos += 4;
      let bits = 0, value = 0, used = 0;
      while (used < length) {
        const width = next < 511 ? 9 : next < 1023 ? 10 : next < 2047 ? 11 : 12;
        while (bits < width) {
          if (pos >= end) throw new Error("short ShrinkIt chunk");
          value |= src.readUInt8(pos++) << bits;
          bits += 8;
        }
        const code = value & ((1 << width) - 1);
        bits -= width;
        value >>>= width;
        if (code === 256) {
          next = 257;
          prev = undefined;
          continue;
        }
        if (code > next || (code === next && !prev)) throw new Error("bad ShrinkIt code");
        const entry = code === next ? Buffer.concat([prev, prev.subarray(0, 1)]) : dict[code];
        if (prev) dict[next++] = Buffer.concat([prev, entry.subarray(0, 1)]);
        chunk.set(entry, used);
        used += entry.length;
        prev = entry;
      }
      if (pos !== end) throw new Error("wrong ShrinkIt chunk length");
    } else {
      pos += 2;
      if (src.copy(chunk, 0, pos, pos + length) !== length) throw new Error("short stored chunk");
      pos += length;
      next = 257;
      prev = undefined;
    }
    if (length === 4096) out.set(chunk, base);
    else {
      let dst = base;
      for (let i = 0; i < length; i++) {
        if (chunk[i] !== src[1]) out[dst++] = chunk[i];
        else {
          const byte = chunk.readUInt8(++i), count = chunk.readUInt8(++i) + 1;
          out.fill(byte, dst, dst + count);
          dst += count;
        }
      }
      if (dst !== base + 4096) throw new Error("wrong ShrinkIt run length");
    }
  }
  return out.subarray(0, size);
}

// Only called after verifying the entire input against the edition digest.
export function unpack(archive) {
  const files = new Map();
  let pos = 48;
  for (let n = archive.readUInt32LE(8); n; n--) {
    const count = archive.readUInt32LE(pos + 10);
    const blocks = archive.readUInt32LE(pos + 26);
    pos += archive.readUInt16LE(pos + 6);
    const len = archive.readUInt16LE(pos - 2);
    let name = archive.toString("ascii", pos, pos + len);
    pos += len;
    let data = pos + count * 16;
    for (let j = 0; j < count; j++, pos += 16) {
      const cls = archive.readUInt16LE(pos), fmt = archive.readUInt16LE(pos + 2);
      const kind = archive.readUInt16LE(pos + 4);
      const size = cls === 2 && kind === 1 ? blocks * 512 : archive.readUInt32LE(pos + 8);
      const packed = archive.readUInt32LE(pos + 12);
      const src = archive.subarray(data, data + packed);
      data += packed;
      if (cls === 3) name = src.toString("ascii", 0, size);
      if (cls !== 2) continue;
      if (fmt !== 0 && fmt !== 3) throw new Error(`${name}: unsupported ShrinkIt format ${fmt}`);
      const bytes = fmt === 3 ? expand(src, size) : src;
      let crc = 0xffff;
      for (const byte of bytes) {
        crc ^= byte << 8;
        for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
      }
      if (crc !== archive.readUInt16LE(pos + 6)) throw new Error(`${name}: ShrinkIt CRC mismatch`);
      files.set(name, bytes);
    }
    pos = data;
  }
  return files;
}
