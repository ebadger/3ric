// Build the 3RIC SD-card edition of Shamus from its Apple II disk.
//
//   node codegen/tools/port-shamus.mjs <shamus.dsk> <output-dir>
//
// Writes <output-dir>/SHAMUS/: SHAM0800.PRG, SNAP.BIN, GAME.BIN.
// Copy the folder to the card, then at the ROM DOS prompt:
//   CD SHAMUS
//   BRUN SHAM0800.PRG 0800
// Gzipped images (.dsk.gz) are accepted.
//
// The disk image and the generated folder contain the copyrighted game;
// keep them local. This repository holds only the tool and the glue.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const patchDir = path.join(root, "codegen", "patches", "shamus");

export const FOLDER = "SHAMUS";
export const PRG_NAME = "SHAM0800.PRG";
export const DSK_BYTES = 143360;
export const DISK_SHA256 = "4294763c5f6cafd977f45b1d888c85f930835e0e7c421d69a6fc301f871ab79e";
export const SNAP_LOAD = 0x0800;
export const SNAP_LEN = 0x3700;
export const GAME_LOAD = 0x0a00;
export const GAME_LEN = 0x8c00;
export const ENTRY = 0x8234;
export const TRAMPOLINE_AT = 0x3e00;

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

export function readDisk(bytes) {
  let b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(zlib.gunzipSync(b));
  if (b.length !== DSK_BYTES) throw new Error(`not a 140 KB DOS-order disk image (${b.length} bytes)`);
  return b;
}

function sector(dsk, t, s) {
  const off = (t * 16 + s) * 256;
  return dsk.subarray(off, off + 256);
}

/** DOS 3.3 file bytes, including the length the catalog claims. */
function readDosFile(dsk, name) {
  const want = name.toUpperCase();
  let t = 17, s = 15, guard = 0;
  while (t && guard++ < 40) {
    const dir = sector(dsk, t, s);
    for (let i = 0; i < 7; i++) {
      const e = dir.subarray(0x0b + i * 0x23, 0x0b + (i + 1) * 0x23);
      if (e[0] === 0 || e[0] === 0xff) continue;
      const found = String.fromCharCode(...[...e.subarray(3, 33)].map((c) => c & 0x7f)).trim();
      if (found !== want) continue;
      const parts = [];
      let tt = e[0], ss = e[1], g2 = 0;
      while ((tt || ss) && g2++ < 40) {
        const ts = sector(dsk, tt, ss);
        for (let j = 0x0c; j < 256; j += 2) {
          if (ts[j] || ts[j + 1]) parts.push(sector(dsk, ts[j], ts[j + 1]));
        }
        tt = ts[1]; ss = ts[2];
      }
      const raw = new Uint8Array(parts.length * 256);
      parts.forEach((p, n) => raw.set(p, n * 256));
      const load = raw[0] | (raw[1] << 8);
      const len = raw[2] | (raw[3] << 8);
      return { load, len, data: raw.subarray(4, 4 + len) };
    }
    t = dir[1]; s = dir[2];
  }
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

export function buildGlue(rom) {
  const resident = assemble(src("resident.s"));
  const r = resident.symbols;
  if (resident.org !== 0xcf00) throw new Error("resident org");
  const resLen = r.RESIDENT_END - 0xcf00;
  if (resLen <= 0 || resLen > 255) throw new Error(`resident length ${resLen} does not fit one page`);
  if (r.RESIDENT_END > 0xcff0) throw new Error("resident overlaps BANK at $CFF0");
  const loader = assemble(
    `SDSUM = $${sdRoutineSum(rom).toString(16)}\n`
    + `NMI_ENTRY = $${r.NMI_ENTRY.toString(16)}\nIRQ_ENTRY = $${r.IRQ_ENTRY.toString(16)}\n`
    + `BANK2_ON = $${r.BANK2_ON.toString(16)}\nBANK1_ON = $${r.BANK1_ON.toString(16)}\n`
    + `RES_LEN = ${resLen}\n`
    + src("loader.s")
    + `\nres_image:\n${asmText(resident.bytes.slice(0, resLen))}\nloader_end:\n`);
  if (loader.org !== 0x0800) throw new Error("loader org");
  const s = loader.symbols;
  if (s.TAIL_END > 0x0a00) throw new Error(`loader tail ends at $${s.TAIL_END.toString(16)}, over the game at $0A00`);
  if (s.BODY !== 0x0a00) throw new Error(`loader body is at $${s.BODY.toString(16)}`);
  if (s.LOADER_END > 0x4000) throw new Error("loader overlaps the snapshot buffer at $4000");
  return { resident, loader, prg: loader.bytes };
}

/**
 * The boot disk. Returns the card folder. knownRelease is false when the
 * image is not the disk this port was written against; the SHAMUS and S.OBJ
 * headers and the trampoline sites still have to match.
 */
export function buildFolder(diskBytes, rom) {
  const dsk = readDisk(diskBytes);
  const snap = readDosFile(dsk, "SHAMUS");
  const game = readDosFile(dsk, "S.OBJ");
  if (!snap || !game) throw new Error("disk catalog has no SHAMUS or S.OBJ");
  if (snap.load !== SNAP_LOAD || snap.len !== SNAP_LEN || snap.data.length !== SNAP_LEN)
    throw new Error(`SHAMUS binary is $${snap.load.toString(16)}/$${snap.len.toString(16)}, not $800/$3700`);
  if (game.load !== GAME_LOAD || game.len !== GAME_LEN || game.data.length !== GAME_LEN)
    throw new Error(`S.OBJ is $${game.load.toString(16)}/$${game.len.toString(16)}, not $A00/$8C00`);
  if (snap.data[0] !== 0xad || snap.data[TRAMPOLINE_AT - SNAP_LOAD] !== 0xad)
    throw new Error("SHAMUS binary does not start with the language-card trampoline");
  if (game.data[ENTRY - GAME_LOAD] !== 0xc6)
    throw new Error("S.OBJ entry at $8234 is not this Shamus");
  const glue = buildGlue(rom);
  return {
    knownRelease: sha256(dsk) === DISK_SHA256,
    files: {
      [PRG_NAME]: glue.prg,
      "SNAP.BIN": snap.data,
      "GAME.BIN": game.data,
    },
  };
}

function main() {
  const [disk, outDir] = process.argv.slice(2);
  if (!disk || !outDir) {
    console.error("usage: node codegen/tools/port-shamus.mjs <shamus.dsk> <output-dir>");
    process.exit(2);
  }
  const { files, knownRelease } = buildFolder(fs.readFileSync(disk), readRom());
  const dir = path.join(outDir, FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes);
  console.log(`wrote ${dir}`);
  console.log(knownRelease ? "disk matches this port" : "warning: not the disk this port was written against; the Shamus headers matched");
  console.log("on the machine: CD SHAMUS    then    BRUN SHAM0800.PRG 0800");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();

export const TRAMPOLINE_HEX = "ad83c0ad83c0a0008c15fa8c15faa20ab900d0990001c8d0f7ee12faee15facad0eead8bc0ad8bc0bd00d09d0096e8d0f7ee2afaee2dfaa9c0cd2dfad0eaa9b24c5afaa2249a18a9012924f00138a227a005ad10c0a9004c3482c9b1f045c9b8d006ad53c04c85fac9b2f031c9b3f024c9b4f01ac9b5f022c9b6f009c9b7f002d021ad55c0ad50c0ad56c04ca3faad50c0ad57c0ad55c04ca3faad53c0ad50c0ad57c04c43faad83c0ad83c0a200a00abd000a9d00d0e8d0f7ee0c08ee0f0888d0eead8bc0ad8bc0bd00149d00d0e8d0f7ee2408ee2708ad2408c93fd0eaad81c0a9018db6aa208efda000b98008f00620edfdc8d0f5a000b98808f00620edfd";
export function trampolinePage() {
  const o = new Uint8Array(256);
  for (let i = 0; i < 256; i++) o[i] = parseInt(TRAMPOLINE_HEX.slice(i * 2, i * 2 + 2), 16);
  return o;
}
