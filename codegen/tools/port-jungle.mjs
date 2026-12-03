// Build the 3RIC SD-card edition of Jungle Hunt from its Apple II disk.
//
//   node codegen/tools/port-jungle.mjs <jungle.dsk> <output-dir>
//
// Writes <output-dir>/JUNGLE/: JUNGLE.PRG and JUNGLE.DSK (the original 140 KB
// image, DOS order). Copy the folder to the card, then at the ROM DOS prompt:
//     CD JUNGLE    then    BRUN JUNGLE.PRG 0800
//
// The disk this port was written against is the cracked Atarisoft release
// ("KRACKED BY MR.KRAC-MAN"): HELLO BLOADs two stubs that read the game by
// track and sector, and play calls DOS 3.3 RWTS for later tracks. The PRG
// reads those same sectors from JUNGLE.DSK and replaces RWTS. The disk image
// and the generated folder contain the game; keep them local. This repository
// holds only the tool and the glue.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const patchDir = path.join(root, "codegen", "patches", "jungle");

export const FOLDER = "JUNGLE";
export const DSK_BYTES = 143360;
export const SD_SECTORS = 280;
export const GAME_LO = 0x0a00;
export const GAME_HI = 0x7900;             // image checked through $78FF
// SHA-256 of the $0A00-$78FF boot image this port was written against.
export const GAME_SHA256 = "22f5a714c5798dc5a4f5c3035d3e99bbedc701a1225f4604dcf0c3d7614c9612";
// track, first sector, count, page, dir (0 = sector down, 1 = sector up).
export const BOOT_RUNS = [
  [0x21, 0x00, 32, 0x20, 1],   // first: tracks $21-$22 at $2000; $2000 is replaced below
  [0x19, 0x0f, 23, 0x0a, 0],
  [0x1b, 0x0f, 25, 0x60, 0],
];

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

export function readDisk(bytes) {
  let b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(zlib.gunzipSync(b));
  if (b.length !== DSK_BYTES) throw new Error(`not a 140 KB DOS-order disk image (${b.length} bytes)`);
  return b;
}

export function readRom() {
  return new Uint8Array(fs.readFileSync(path.join(root, "emulator", "Data", "badger6502.bin"))).subarray(0, 0x10000);
}

export function sdRoutineSum(rom) {
  let sum = 0;
  for (let a = 0xe141; a <= 0xe279; a++) sum = (sum + rom[a]) & 0xffff;
  return sum;
}

/** The sectors the stubs read, in the order they are stored. */
export function bootSectors() {
  const out = [];
  for (const [track0, sector0, count, page0, dir] of BOOT_RUNS) {
    let track = track0, sector = sector0, page = page0;
    for (let n = 0; n < count; n++) {
      out.push({ track, sector, page });
      page += 1;
      if (dir) {
        sector += 1;
        if (sector === 16) { sector = 0; track += 1; }
      } else {
        sector -= 1;
        if (sector < 0) { sector = 15; track += 1; }
      }
    }
  }
  return out;
}

/** Memory as the cracked boot leaves it at JMP $0A00. Unloaded bytes stay 0. */
export function loadBoot(dsk) {
  const mem = new Uint8Array(0x10000);
  for (const { track, sector, page } of bootSectors()) {
    const off = (track * 16 + sector) * 256;
    mem.set(dsk.subarray(off, off + 256), page * 256);
  }
  return mem;
}

/** Write the boot image back into those sectors. Other sectors are untouched. */
export function storeBoot(dsk, mem) {
  for (const { track, sector, page } of bootSectors()) {
    const off = (track * 16 + sector) * 256;
    dsk.set(mem.subarray(page * 256, page * 256 + 256), off);
  }
}

export function gameImage(mem) {
  return mem.subarray(GAME_LO, GAME_HI);
}

function asmText(bytes) {
  const lines = [];
  for (let i = 0; i < bytes.length; i += 16)
    lines.push("        .byte " + Array.from(bytes.slice(i, i + 16), (b) => "$" + b.toString(16).padStart(2, "0")).join(","));
  return lines.join("\n");
}

const src = (name) => fs.readFileSync(path.join(patchDir, name), "utf8");

export function buildGlue(rom) {
  const resident = assemble(`SDSUM = $${sdRoutineSum(rom).toString(16)}\n` + src("resident.s"));
  const r = resident.symbols;
  if (resident.org !== 0xb000 || r.LOADER !== 0xb000) throw new Error("resident org");
  if (r.RESIDENT_END > 0xc000) throw new Error(`resident ends at $${r.RESIDENT_END.toString(16)}`);
  const len = r.RESIDENT_END - 0xb000;
  const stub = assemble(`RES_LEN = ${len}\n` + src("stub.s") + `\n${asmText(resident.bytes.slice(0, len))}\n`);
  if (stub.org !== 0x0800) throw new Error("stub org");
  if (stub.bytes.length !== (stub.symbols.RES_IMAGE - 0x0800) + len) throw new Error("stub image length");
  return { resident, stub, prg: stub.bytes };
}

const SIG = [
  [0x0a8e, [0x4c, 0x76, 0x0a]],
  [0x0a70, [0x20, 0x6f, 0xfb]],
  [0x1d2c, [0x20, 0xb5, 0xb7]],
  [0x6000, [0xb9, 0x0e, 0x60]],
  [0x6766, [0xad, 0x00, 0xc0]],
  [0x69d9, [0xca, 0xd5, 0xce, 0xc7, 0xcc, 0xc5]],
];

export function assertGame(mem) {
  for (const [addr, bytes] of SIG) {
    for (let i = 0; i < bytes.length; i++) {
      if (mem[addr + i] !== bytes[i])
        throw new Error(`not this Jungle Hunt ($${addr.toString(16)} is $${mem[addr + i].toString(16)})`);
    }
  }
}

export function buildFolder(disk, rom) {
  const dsk = readDisk(disk);
  const mem = loadBoot(dsk);
  assertGame(mem);
  const image = gameImage(mem);
  const glue = buildGlue(rom);
  return {
    knownRelease: sha256(image) === GAME_SHA256,
    files: {
      "JUNGLE.PRG": glue.prg,
      "JUNGLE.DSK": dsk,
    },
  };
}

function main() {
  const [dskPath, outDir] = process.argv.slice(2);
  if (!dskPath || !outDir) {
    console.error("usage: node codegen/tools/port-jungle.mjs <jungle.dsk> <output-dir>");
    process.exit(2);
  }
  const { files, knownRelease } = buildFolder(fs.readFileSync(dskPath), readRom());
  const dir = path.join(outDir, FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes);
  console.log(`wrote ${dir}`);
  console.log(knownRelease ? "disk matches this port" : "warning: not the disk this port was written against; the boot signature matched");
  console.log("on the machine: CD JUNGLE    then    BRUN JUNGLE.PRG 0800");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
