// Local conversion only. Neither the supplied disk nor the output belongs in Git.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { readDos33Image } from "./ultima2/dos33.mjs";
import { CLOCK_SCALE, scaleLatch } from "./ultima5/music.mjs";
import { buildWozFromDsk } from "./wozgen.mjs";

const fingerprint = "617cb7bb913ce08b5b98db0b95e277d94620bd841cfd128c28bffdaeeb4d2e42";

// Make a data-only DOS 3.3 volume. Each score or object fits a single T/S list.
export function songDisk(files) {
  const disk = Buffer.alloc(35 * 4096);
  disk.write("MCS85SD1");
  const vtoc = disk.subarray(17 * 4096, 17 * 4096 + 256);
  vtoc.set([17, 15, 3], 1);
  vtoc[6] = 254;
  vtoc[0x27] = 122;
  vtoc.set([17, 1, 0, 0, 35, 16, 0, 1], 0x30);
  for (let t = 1; t < 35; t++) if (t !== 17) vtoc.writeUInt16LE(0xffff, 0x38 + 4 * t);
  for (let s = 15; s > 1; s--) disk.set([17, s - 1], (17 * 16 + s) * 256 + 1);
  let next = 18 * 16;
  function allocate(entry, offset) {
    if (next === 35 * 16) next = 16;
    const t = next >> 4, s = next & 15;
    if (t === 17) throw new Error("song disk full");
    entry.set([t, s], offset);
    vtoc[0x38 + t * 4 + (s < 8 ? 1 : 0)] &= ~(1 << (s & 7));
    const start = next++ * 256;
    return disk.subarray(start, start + 256);
  }
  let index = 0;
  for (const song of files.filter(f => f.addr === 0x4000)) {
    const object = files.find(f => f.name === song.name + ".OBJ");
    if (object?.addr !== 0x7400) throw new Error(`missing object for ${song.name}`);
    for (const f of [song, object]) {
      if (index >= 105 || f.name.length > 30 || f.data.length > 122 * 256 - 4)
        throw new Error(`cannot catalog ${f.name}`);
      const at = (17 * 16 + 15 - Math.floor(index / 7)) * 256 + 11 + 35 * (index % 7);
      const entry = disk.subarray(at, at + 35);
      const list = allocate(entry, 0);
      entry[2] = 4;
      entry.set(Buffer.from(f.name.padEnd(30)).map(b => b | 0x80), 3);
      const raw = Buffer.alloc(4 + f.data.length);
      raw.writeUInt16LE(f.addr);
      raw.writeUInt16LE(f.data.length, 2);
      raw.set(f.data, 4);
      entry.writeUInt16LE(1 + Math.ceil(raw.length / 256), 33);
      for (let off = 0; off < raw.length; off += 256)
        allocate(list, 12 + off / 128).set(raw.subarray(off, off + 256));
      index++;
    }
  }
  return disk;
}

async function capture(disk) {
  const { vm } = await harness.boot();
  try {
    vm.writeBus(0xc007, 0);
    if (!vm.insertDisk(0, buildWozFromDsk(disk))) throw new Error("cannot mount MCS");
    vm.setPC(0xc600);
    function until(pc) {
      vm.addBreakpoint(pc);
      for (let i = 0; i < 400; i++) {
        vm.run(50000);
        vm.drainAudio();
        if (vm.breakpointHit()) {
          vm.removeBreakpoint(pc);
          return;
        }
      }
      throw new Error(`MCS setup missed $${pc.toString(16)} at $${vm.pc().toString(16)}`);
    }
    until(0xa3c2);
    // Any non-Return cycles a menu. Keyboard is second, Mockingboard fifth.
    const keys = "\r \r    \r\r";
    for (let index = 0; index < keys.length; index++) {
      vm.keyDown(keys.charCodeAt(index));
      vm.step();
      until(index === keys.length - 1 ? 0x0827 : 0xa78a);
    }
    return Buffer.from(Array.from({ length: 0xb800 }, (_, i) => vm.peek(i)));
  } finally {
    vm.delete();
  }
}

export function resident() {
  const rom = fs.readFileSync(new URL("../../emulator/Data/badger6502.bin", import.meta.url));
  if (createHash("sha256").update(rom).digest("hex") !== "fcea03683b77b7f113e6d8f0064ea8edbd6c75b04b472ec5c84de1c3a9f86435")
    throw new Error("unsupported 3RIC ROM for MCS");
  let sum = 0, sum2 = 0;
  for (const byte of rom.subarray(0xe100, 0xee00)) {
    sum = (sum + byte) & 255;
    sum2 = (sum2 + sum) & 255;
  }
  const code = assemble(`ROM_SUM = ${sum}\nROM_SUM2 = ${sum2}\n` +
    fs.readFileSync(new URL("../patches/mcs/resident.s", import.meta.url), "utf8"));
  if (code.org < 0xbc60 || code.symbols.RWTS !== 0xbd00 || code.org + code.bytes.length > 0xc000)
    throw new Error("MCS resident overlaps I/O or misses RWTS");
  return code;
}

export function program(mem, code) {
  const r = code.symbols;
  const prg = Buffer.alloc(code.org + code.bytes.length - 0x0800);
  prg.set(mem.subarray(0x0800));
  prg.set([0x4c, r.BOOT & 255, r.BOOT >> 8]);
  prg.set(code.bytes, code.org - 0x0800);
  prg.set(mem.subarray(0, 256), r.MAP - 0x0800);
  return prg;
}

export async function convert(disk) {
  if (createHash("sha256").update(disk).digest("hex") !== fingerprint)
    throw new Error("expected the 1985 Dr. Encinitas Music Construction Set DSK");
  const { files } = readDos33Image(disk);
  const mem = await capture(disk);
  const code = resident(), r = code.symbols;
  const check = (at, bytes) => {
    if (!mem.subarray(at, at + bytes.length).equals(Buffer.from(bytes)))
      throw new Error(`unexpected MCS image at $${at.toString(16)}`);
  };
  check(0x0800, [0x4c, 9, 8, 0x4c, 1, 0x71]);
  check(0x0827, [0x2c, 0x50, 0xc0, 0x2c, 0x52, 0xc0]);
  check(0x0853, [0x20, 1, 0x71]);
  check(0x09a5, [0x20, 0x15, 0xae]);
  check(0x5f3c, [0xad, 0, 0xc0, 0x8d, 0x10, 0xc0]);
  check(0x7119, [0xad, 0, 0xc0]);
  check(0x8047, [0x20, 0x59, 0x83]);
  check(0x9600, files.find(f => f.name.startsWith("KEYBOARD ONLY")).data);
  check(0x9800, files.find(f => f.name.startsWith("MOCKINGBOARD")).data);
  check(0xb7ae, [0x20, 0, 0xbd]);
  const jump = addr => [0x4c, addr & 255, addr >> 8];
  mem.writeUInt16LE(r.PROMPT, 0x0854);
  mem.set([0x38, 0xea, 0xea], 0x09a5); // FORMAT must not reinitialize the volume.
  mem.set([0x20, r.POLL & 255, r.POLL >> 8, 0xea, 0xea, 0xea], 0x5f3c);
  mem.set([0x20, r.KEY & 255, r.KEY >> 8], 0x7119);
  mem.writeUInt16LE(r.ACTIONS, 0x8048);
  mem.set(jump(r.BUTTON), 0x9603);
  // Don't probe other slots: $C200 is the SD/keyboard VIA on 3RIC.
  mem.set([0xa2, 0xc4, ...jump(0x9883)], 0x9858);
  const latch = scaleLatch(mem[0x989d] | mem[0x98a3] << 8);
  mem[0x989d] = latch & 255;
  mem[0x98a3] = latch >> 8;
  for (let at = 0x9ae2; at < 0x9b72; at += 2)
    mem.writeUInt16LE(Math.round(mem.readUInt16LE(at) * CLOCK_SCALE), at);
  return { "MCS0800.PRG": program(mem, code), "SONGS.DSK": songDisk(files) };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [input, out] = process.argv.slice(2);
  if (!input || !out) throw new Error("usage: node codegen\\tools\\port-mcs.mjs <input.dsk> <output-dir>");
  const files = await convert(fs.readFileSync(input));
  fs.mkdirSync(out, { recursive: true });
  const folder = path.join(out, "MCS");
  fs.mkdirSync(folder);
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), data, { flag: "wx" });
  console.log(`${folder}\nCD MCS\nBRUN MCS0800.PRG 0800`);
}
