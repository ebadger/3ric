// Build the 3RIC SD-card edition of Clue Master Detective from its disks.
//
//   node codegen/tools/port-clue.mjs <front.dsk> <back.dsk> <output-dir>
//
// The front image is the ProDOS volume /CLUE (CLUE.SYSTEM plus the blocks the
// crack loader reads). The back image is drive 2: this crack writes a module
// there and reads it back. Either order. Writes <output-dir>/CLUE/:
// CLUE.PRG, CLUE1.DSK (front) and CLUE2.DSK (drive 2). Copy the folder to
// the card, then at the ROM DOS prompt: CD CLUE, BRUN CLUE.PRG 0800.
//
// The disk images and the generated folder contain the copyrighted game;
// keep them local. This repository holds only the tool and the glue.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";
import { readProdosImage } from "./ultima5/prodos.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const patchDir = path.join(root, "codegen", "patches", "clue");

export const FOLDER = "CLUE";
export const DSK_BYTES = 143360;
export const SD_SECTORS = 280;
export const FRONT_SHA256 = "46ebd6539b187c28f4b9217d13d175205c088829b65de0f09de7654fda86442e";
export const BACK_SHA256 = "9efebb1621f26c1ff8f4d5aeaed596bf3ff17cd1fecb4c38e8b16435ac34299d";
export const SYSTEM_SHA256 = "715276cedd6e3b616b4fc2a4074e021c1830420d7443355b9948fb0b6350453c";
// CLUE.SYSTEM's data blocks, in file order. The loader reads these fixed
// blocks; a release that stores the file elsewhere is refused.
export const SYS_BLOCKS = [272, 274, 275, 276, 277];
export const DOS_FIRST = [0, 13, 11, 9, 7, 5, 3, 1];
export const DOS_SECOND = [14, 12, 10, 8, 6, 4, 2, 15];

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

export function readDisk(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length !== DSK_BYTES) throw new Error(`not a 140 KB DOS-order disk image (${b.length} bytes)`);
  return b;
}

export function readBlock(image, block) {
  if (block < 0 || block >= SD_SECTORS) throw new Error(`block ${block} out of range`);
  const track = block >> 3, half = block & 7, out = new Uint8Array(512);
  const base = track * 4096;
  out.set(image.subarray(base + DOS_FIRST[half] * 256, base + DOS_FIRST[half] * 256 + 256), 0);
  out.set(image.subarray(base + DOS_SECOND[half] * 256, base + DOS_SECOND[half] * 256 + 256), 256);
  return out;
}

export function writeBlock(image, block, data) {
  const track = block >> 3, half = block & 7;
  const base = track * 4096;
  image.set(data.subarray(0, 256), base + DOS_FIRST[half] * 256);
  image.set(data.subarray(256, 512), base + DOS_SECOND[half] * 256);
}

/** Data-block numbers of CLUE.SYSTEM, in file order. */
export function systemBlocks(image) {
  const word = (b, o) => b[o] | (b[o + 1] << 8);
  const dir = readBlock(image, 2);
  if (word(dir, 0) !== 0 || (dir[4] >> 4) !== 0xf) return null;
  for (let i = 1; i < 13; i++) {
    const e = dir.subarray(4 + i * 39, 4 + i * 39 + 39);
    const storage = e[0] >> 4;
    if (storage === 0) continue;
    const name = String.fromCharCode(...e.subarray(1, 1 + (e[0] & 15)));
    if (name !== "CLUE.SYSTEM") continue;
    const key = word(e, 0x11);
    const eof = e[0x15] | (e[0x16] << 8) | (e[0x17] << 16);
    if (storage !== 2) return null;
    const index = readBlock(image, key);
    const blocks = [];
    for (let n = 0; n * 512 < eof; n++) {
      const ptr = index[n] | (index[256 + n] << 8);
      if (ptr) blocks.push(ptr);
    }
    return blocks;
  }
  return null;
}

/** "front", "back" or null. The back of this pair is the quiz volume MASTER. */
export function identifyDisk(dsk) {
  try {
    const v = readProdosImage(dsk);
    if (v.volume === "CLUE") return "front";
    if (v.volume === "MASTER") return "back";
  } catch { /* not ProDOS */ }
  return null;
}

export function readRom() {
  return new Uint8Array(fs.readFileSync(path.join(root, "emulator", "Data", "badger6502.bin"))).subarray(0, 0x10000);
}

export function sdRoutineSum(rom) {
  let sum = 0;
  for (let a = 0xe141; a <= 0xe279; a++) sum = (sum + rom[a]) & 0xffff;
  return sum;
}

function asmText(bytes) {
  const lines = [];
  for (let i = 0; i < bytes.length; i += 16)
    lines.push("        .byte " + Array.from(bytes.slice(i, i + 16), (b) => "$" + b.toString(16).padStart(2, "0")).join(","));
  return lines.join("\n");
}

const src = (name) => fs.readFileSync(path.join(patchDir, name), "utf8");

/** Assemble the trampoline, the block shim, the NMI forwarder and the loader. */
export function buildGlue(rom) {
  const tramp = assemble(src("trampoline.s"));
  const t = tramp.symbols;
  if (tramp.org !== 0xcfa0 || t.READ_CARD !== 0xcfa0) throw new Error("trampoline org");
  if (t.TRAMP_END > 0xcff0) throw new Error("trampoline runs into the disk state at $CFF0");
  const shim = assemble(
    `TRAMP_READ = $${t.READ_CARD.toString(16)}\nTRAMP_WRITE = $${t.WRITE_CARD.toString(16)}\n`
    + src("shim.s"));
  const s = shim.symbols;
  if (shim.org !== 0xe000 || s.MLI !== 0xe000) throw new Error("shim org");
  if (s.SHIM_END > 0xf000) throw new Error(`shim ends at $${s.SHIM_END.toString(16)}`);
  const resident = assemble(src("resident.s"));
  const r = resident.symbols;
  if (resident.org !== 0xcf00 || r.RESIDENT_END > 0xcff0) throw new Error("resident overlaps the disk state at $CFF0");
  if (t.READ_CARD < r.RESIDENT_END) throw new Error("trampoline overlaps the resident");
  const shimLen = s.SHIM_END - 0xe000;
  const resLen = r.RESIDENT_END - 0xcf00;
  const trampLen = t.TRAMP_END - t.READ_CARD;
  if (resLen > 255 || trampLen > 255) throw new Error("resident or trampoline exceeds one page");
  const loader = assemble(
    `SDSUM = $${sdRoutineSum(rom).toString(16)}\n`
    + `NMI_ENTRY = $${r.NMI_ENTRY.toString(16)}\nIRQ_ENTRY = $${r.IRQ_ENTRY.toString(16)}\n`
    + `SHIM_LEN = ${shimLen}\nRES_LEN = ${resLen}\nTRAMP_LEN = ${trampLen}\n`
    + src("loader.s")
    + `\ntramp_image:\n${asmText(tramp.bytes.slice(0, trampLen))}\n`
    + `shim_image:\n${asmText(shim.bytes.slice(0, shimLen))}\n`
    + `res_image:\n${asmText(resident.bytes.slice(0, resLen))}\nloader_end:\n`);
  if (loader.org !== 0x0800) throw new Error("loader org");
  if (loader.symbols.LOADER_END > 0x2000)
    throw new Error("loader runs into CLUE.SYSTEM at $2000");
  return { tramp, shim, resident, loader, prg: loader.bytes };
}

/**
 * Front and drive-2 images, in either order. knownRelease is false when
 * they are not the images this port was written against. The front disk's
 * CLUE.SYSTEM must still sit on SYS_BLOCKS.
 */
export function buildFolder(diskA, diskB, rom) {
  const a = readDisk(diskA), b = readDisk(diskB);
  const idA = identifyDisk(a), idB = identifyDisk(b);
  const front = idA === "front" ? a : idB === "front" ? b : null;
  const back = front === a ? b : front === b ? a : null;
  if (!front || !back || idA === idB) throw new Error("need the Clue program disk and the drive-2 disk");
  const blocks = systemBlocks(front);
  if (!blocks || blocks.join() !== SYS_BLOCKS.join())
    throw new Error("CLUE.SYSTEM is not at the blocks this port loads");
  const sys = readProdosImage(front).files.find((f) => f.name === "CLUE.SYSTEM");
  if (!sys || sys.data[0] !== 0xd8 || sys.data[1] !== 0xa2 || sys.data[0x11b] !== 0xc3)
    throw new Error("CLUE.SYSTEM does not match this crack");
  const glue = buildGlue(rom);
  return {
    knownRelease: sha256(front) === FRONT_SHA256 && sha256(back) === BACK_SHA256 && sha256(sys.data) === SYSTEM_SHA256,
    files: {
      "CLUE.PRG": glue.prg,
      "CLUE1.DSK": front,
      "CLUE2.DSK": back,
    },
  };
}

function main() {
  const [p1, p2, outDir] = process.argv.slice(2);
  if (!p1 || !p2 || !outDir) {
    console.error("usage: node codegen/tools/port-clue.mjs <front.dsk> <back.dsk> <output-dir>");
    process.exit(2);
  }
  const { files, knownRelease } = buildFolder(fs.readFileSync(p1), fs.readFileSync(p2), readRom());
  const dir = path.join(outDir, FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes);
  console.log(`wrote ${dir}`);
  console.log(knownRelease ? "both disks match this port" : "warning: not the disks this port was written against; CLUE.SYSTEM matched");
  console.log("on the machine: CD CLUE    then    BRUN CLUE.PRG 0800");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
