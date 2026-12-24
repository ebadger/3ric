// Where in the USA Is Carmen Sandiego? for 3RIC DOS.
// node codegen/tools/port-carmenusa.mjs <disk-folder> <output-dir>
// Both the source disks and the resulting CARMEN folder stay local.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { assemble } from "./asm6502.mjs";
import { fletcher } from "./port-wizardry1.mjs";

const patches = new URL("../patches/", import.meta.url);
const frontHashes = [
  "39b6d3082fb669fa47fe8f59b768b37b046ba83b3e4db2b05809e79918624d22",
  "84d6f5cafe948c1194dab3a2ab06dcf1121c559a3c97c53de3484ee3aa211c30",
];
const backHash = "4e8b2277b4fd0bd1cb94034d4a6ba46dfd18b117382b76670c83004ecbbb21c2";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const diskSize = 35 * 16 * 256;

export function loadDisks(dir) {
  const images = new Map();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.dsk(?:\.gz)?$/i.test(entry.name)) continue;
    const file = path.join(dir, entry.name);
    const compressed = /\.gz$/i.test(entry.name);
    if (!compressed && fs.statSync(file).size !== diskSize) continue;
    let disk = fs.readFileSync(file);
    if (compressed) {
      try {
        disk = gunzipSync(disk, { maxOutputLength: diskSize });
      } catch (err) {
        if (!["Z_DATA_ERROR", "Z_BUF_ERROR", "ERR_BUFFER_TOO_LARGE"].includes(err.code)) throw err;
        console.warn(`Skipping ${entry.name}: ${err.message}`);
        continue;
      }
    }
    const id = hash(disk);
    if (id === backHash || frontHashes.includes(id)) images.set(id, disk);
  }
  // The supplied pairs differ only in the roster and saved cases. Prefer carmenusa1.
  const front = images.get(frontHashes[0]) ?? images.get(frontHashes[1]);
  const back = images.get(backHash);
  if (!front || !back) throw new Error("Need the matching Carmen USA program and location disks (.dsk or .dsk.gz)");
  return { front, back };
}

// Logical page numbers in the two files' shared sector table.
const frontPage = (track, sector) => 2 + (track - 6) * 16 + 15 - sector;
const locations = frontPage(22, 11); // The theft list ends at T22/S12.
const saveHeader = locations + 35 * 18;
const records = saveHeader + 2;
const end = records + 20;
const table = 0xb800;
const sym = (name, value) => `${name} = $${value.toString(16)}\n`;
const source = file => fs.readFileSync(new URL(file, patches), "utf8");

export function buildLoader() {
  // Both banks already have distinct final bytes ($00 in bank 1, $CC in bank 2).
  // Only install Wizardry's keyboard/interrupt prefix, not its Pascal BIOS.
  const resident = assemble("BANKSIG_VALUE = 0\nSHIM_DISK = $E000\n" + source("wizardry1/resident.s"));
  const r = resident.symbols;
  const entries = [r.NMI_ENTRY, r.IRQ_ENTRY, r.RAM_MODE];
  if (resident.org !== 0xcf00 || r.DISK_ENTRY > 0xd000 ||
      !entries.every(pc => pc >= resident.org && pc < r.DISK_ENTRY))
    throw new Error("Bad interrupt resident layout");
  const interrupts = resident.bytes.slice(0, r.DISK_ENTRY - resident.org);
  const layout = sym("TABLE", table) + sym("SAVE_HEADER", saveHeader) + sym("RECORDS", records)
    + sym("END_PAGE", end) + sym("NMI_ENTRY", r.NMI_ENTRY) + sym("IRQ_ENTRY", r.IRQ_ENTRY)
    + sym("LOCATIONS", locations) + sym("RAM_MODE", r.RAM_MODE);
  const shim = assemble(layout + source("carmenusa/shim.s") + "\ntracks:\n.word "
    + Array.from({ length: 35 }, (_, t) => locations + 18 * t).join(",") + "\n");
  if (shim.org !== 0xb000 || shim.org + shim.bytes.length > table || table + 2 * end > 0xc000)
    throw new Error("Disk shim or sector table exceeds the old floppy workspace");
  const rom = fs.readFileSync(new URL("../../emulator/Data/badger6502.bin", import.meta.url));
  const [lo, hi] = fletcher(rom.subarray(0xe100, 0xf200));
  const loader = assemble(layout + sym("SUM1", lo) + sym("SUM2", hi) + sym("START_GAME", shim.symbols.START_GAME)
    + source("carmenusa/loader.s"));
  if (loader.org !== 0x800 || loader.bytes.length > 0x400) throw new Error("Loader overlaps resident images");
  const prg = new Uint8Array(0xd00);
  prg.set(loader.bytes);
  prg.set(interrupts, 0x400);
  prg.set(shim.bytes, 0x500);
  return { prg, shim, loader };
}

function sector(disk, track, s) {
  const offset = (16 * track + s) * 256;
  return disk.subarray(offset, offset + 256);
}

export function buildFolder({ front, back }) {
  if (!frontHashes.includes(hash(front)) || hash(back) !== backHash)
    throw new Error("Unsupported Carmen USA disk revision");
  const { prg, shim } = buildLoader();
  const data = Buffer.alloc(saveHeader * 256);
  data.write("CARMEN01");
  for (let p = 2; p < locations; p++) {
    const n = p - 2;
    data.set(sector(front, 6 + (n >> 4), 15 - (n & 15)), p * 256);
  }

  // The IIe boot copies 68 descending sectors starting at T22/S2 to AUX $1000.
  // The location reader treats AUX pages 2*t and 2*t+1 as sectors 16 and 17.
  for (let t = 0; t < 35; t++) {
    const offset = (locations + t * 18) * 256;
    data.set(back.subarray(t * 4096, (t + 1) * 4096), offset);
    for (let s = 0; s < 2 && t < 34; s++) {
      const n = 13 + 2 * t + s;
      data.set(sector(front, 22 + (n >> 4), 15 - (n & 15)), offset + 4096 + 256 * s);
    }
  }
  const save = Buffer.alloc((end - saveHeader) * 256);
  save.write("CARECS01");
  save.set(sector(front, 0, 7), 512);
  save.set(sector(front, 0, 8), 768);
  for (let n = 0; n < 18; n++)
    save.set(sector(front, 33 + (n >> 4), 15 - (n & 15)), 1024 + 256 * n);

  function patch(base, org, pc, before, after) {
    const at = base * 256 + pc - org;
    if (before.length !== after.length || !data.subarray(at, at + before.length).equals(Buffer.from(before)))
      throw new Error(`Unexpected Carmen USA code at $${pc.toString(16)}`);
    data.set(after, at);
  }
  const opening = (pc, ...args) => patch(frontPage(6, 1), 0x6000, pc, ...args);
  const game = (pc, ...args) => patch(frontPage(14, 8), 0x6700, pc, ...args);
  const upper = (pc, ...args) => patch(frontPage(9, 2), 0xd000, pc, ...args);
  const nop3 = [0xea, 0xea, 0xea];
  const motorOff = [0x9d, 0x88, 0xc0];
  const next = shim.symbols.PLAY;
  opening(0x6795, [0x4c, 0, 0x1e], [0x4c, next & 255, next >> 8]);
  opening(0x605a, motorOff, nop3);
  game(0x6716, motorOff, nop3);
  game(0x785e, motorOff, nop3);
  game(0x74d9, [0x8d, 0xe9, 0xc0], nop3);
  game(0x86d8, Buffer.from("Insert si"), Buffer.from("Press \x81.\0", "latin1"));
  // Both files are checked at BRUN. Keep the front disk's $FF marker, not
  // the request to insert it or the subsequent Disk II motor access.
  upper(0xde7c, [0x20, 0, 0xb0, 0, 0], [0xa9, 0x38, 0x85, 0xff, 0x60]);
  // Keyboard only: skip paddle calibration, floating buttons and the $C070 loop.
  opening(0x600f, [0xad, 0x61, 0xc0], [0x4c, 0x1c, 0x60]);
  game(0x6759, [0xad, 0x61, 0xc0], [0x4c, 0x63, 0x67]);
  upper(0xdaa9, [0x4c, 0x94, 0xdb], [0x4c, 0x74, 0xda]);
  upper(0xe518, [0xad, 0x61, 0xc0], [0xa9, 0, 0xea]);
  upper(0xd267, Buffer.from("or "), Buffer.from("to\0"));
  upper(0xe3dd, [0xad, 0x23, 0xc0], [0xad, 0x05, 0xc2]); // VIA T1 high, no flag clear
  return { "CARM0800.PRG": prg, "USA.DAT": data, "RECORDS.SAV": save };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, out] = process.argv.slice(2);
  if (!dir || !out) throw new Error("usage: node codegen/tools/port-carmenusa.mjs <disk-folder> <output-dir>");
  const files = buildFolder(loadDisks(dir));
  const dest = path.join(out, "CARMEN");
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(dest); // Never replace a card's detective records.
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dest, name), bytes, { flag: "wx" });
  console.log(`Wrote ${dest}\nCD CARMEN\nBRUN CARM0800.PRG 0800`);
}
