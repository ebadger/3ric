// Build the 3RIC edition of Defender from its Apple II disk.
//
//   node codegen/tools/port-defender.mjs <defender.dsk> <DEFENDER.PRG>
//
// The disk is DOS 3.3. HELLO runs the binary ("BN ...", this DOS's BRUN)
// which loads at $4000 for $4000 bytes and never calls RWTS again. The PRG
// is that image plus a loader, played from the ROM DOS:
//
//     BRUN DEFENDER.PRG 0800
//
// Copy DEFENDER.PRG to the micro-SD card (any folder) and run it from that
// folder. The game bytes stay in the PRG you build locally; this repository
// does not contain them.
//
// The binary fills $0800-$08FF, so the hooks live at $B800, which the game
// leaves alone. Joystick mode starts off: an open paddle reads 255 and would
// hold the ship hard over. P still toggles the original paddle reader.
// The game's CLI is removed so IRQs stay masked; PS/2 arrives by NMI.
// SNES pads are clocked on VIA1 port B (no $C070 scan). The title attract
// poll, the title redraw, and each gameplay slice are stretched with
// Mockingboard Timer 1 so play matches a 1.023 MHz Apple II. Speaker clicks
// still run at the 3RIC clock, so the sounds are a little higher and shorter.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";
import { readCatalog, binary } from "./port-dirtbike.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const patchDir = path.join(root, "codegen", "patches", "defender");

export const GAME_ORG = 0x4000;
export const GAME_SIZE = 0x4000;
export const RES_ORG = 0xb800;
// SHA-256 of the $4000 bytes BLOAD stores. The patch sites belong to this image.
export const GAME_SHA256 = "c12c1ddae3b04b0676d2c73e3dffa8756cdc9581017570f796cd1489d8b7296a";

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

function asmText(bytes) {
  const lines = [];
  for (let i = 0; i < bytes.length; i += 16) {
    lines.push("        .byte " + Array.from(bytes.slice(i, i + 16), (b) => "$" + b.toString(16).padStart(2, "0")).join(","));
  }
  return lines.join("\n");
}

/** The BLOAD image. Refuses a different release. */
export function gameImage(file) {
  const b = binary(file);
  if (b.addr !== GAME_ORG || b.len !== GAME_SIZE) {
    throw new Error(`${file.name}: expected BLOAD $${GAME_ORG.toString(16)} / $${GAME_SIZE.toString(16)}, got $${b.addr.toString(16)} / $${b.len.toString(16)}`);
  }
  if (b.body.length !== GAME_SIZE) throw new Error(`${file.name}: short image`);
  if (b.body[0] !== 0xad || b.body[1] !== 0x50 || b.body[2] !== 0xc0) {
    throw new Error(`${file.name}: $4000 is not the Defender entry`);
  }
  const hash = sha256(b.body);
  if (hash !== GAME_SHA256) throw new Error(`${file.name}: game image SHA-256 ${hash} is not the Defender this port was written against`);
  return b.body;
}

/** The binary file on a Defender disk. */
export function defenderFile(dsk) {
  const files = readCatalog(dsk);
  const hit = files.filter((f) => f.type === 4).find((f) => {
    try {
      const b = binary(f);
      return b.addr === GAME_ORG && b.len === GAME_SIZE;
    } catch {
      return false;
    }
  });
  if (!hit) throw new Error("catalog has no $4000/$4000 binary");
  return hit;
}

export function applyPatches(image, patches) {
  for (const p of patches) {
    const off = p.at - GAME_ORG;
    if (off < 0 || off + p.before.length > image.length) throw new Error(`patch $${p.at.toString(16)} is outside the image`);
    for (let i = 0; i < p.before.length; i++) {
      if (image[off + i] !== p.before[i]) {
        throw new Error(`unexpected bytes at $${p.at.toString(16)} (${p.why})`);
      }
    }
    image.set(p.after, off);
  }
  return image;
}

export function defenderPatches(r) {
  const lo = (v) => v & 255;
  const hi = (v) => v >> 8;
  const jmp = (v) => [0x4c, lo(v), hi(v)];
  const jsr = (v) => [0x20, lo(v), hi(v)];
  const keys = [0x795e, 0x7991, 0x7a01, 0x7a39].map((at) => ({
    at,
    before: [0xad, 0x00, 0xc0],
    after: jsr(r.READKEY),
    why: "keyboard or SNES pad",
  }));
  return [
    { at: 0x6b39, before: [0x80], after: [0x00], why: "start on the keyboard; an open paddle reads 255" },
    { at: 0x793a, before: [0x58], after: [0xea], why: "leave the startup SEI in force" },
    { at: 0x4565, before: [0xea, 0xea, 0xea], after: jmp(r.PACE), why: "stretch each gameplay slice" },
    { at: 0x40ad, before: [0xea, 0xea, 0xea], after: jmp(r.PACE_POLL), why: "stretch each title attract poll" },
    { at: 0x4102, before: [0x4c, 0x88, 0x40], after: jmp(r.PACE_TITLE), why: "stretch the title redraw" },
    { at: 0x4107, before: [0x4c, 0x88, 0x40], after: jmp(r.PACE_TITLE), why: "stretch the title redraw" },
    ...keys,
    { at: 0x465a, before: [0xa5, 0xe0, 0xc9, 0xc6], after: [...jsr(r.FIREKEY), 0xea], why: "pad fire; BNE sees the compare flags" },
  ];
}

export function buildResident() {
  const src = fs.readFileSync(path.join(patchDir, "resident.s"), "utf8");
  const built = assemble(src);
  if (built.org !== RES_ORG) throw new Error(`resident org $${built.org.toString(16)}`);
  const end = built.symbols.RESIDENT_END;
  if (end == null || end > 0xc000) throw new Error(`resident ends at $${(end ?? 0).toString(16)}`);
  const need = ["READKEY", "FIREKEY", "PACE", "PACE_TITLE", "PACE_POLL", "TIMER_INIT"];
  for (const name of need) {
    const a = built.symbols[name];
    if (a == null || a < RES_ORG || a >= end) throw new Error(`${name} is not in the resident`);
  }
  return { bytes: built.bytes.slice(0, end - RES_ORG), symbols: built.symbols, end };
}

/** Assemble the loader with the resident image inlined. `head`/`tail` size the bounce. */
function assembleLoader(resident, head, tail) {
  const s = resident.symbols;
  const src = fs.readFileSync(path.join(patchDir, "loader.s"), "utf8");
  const prefix =
    `RES_LEN = $${resident.bytes.length.toString(16)}\n` +
    `HEAD = $${head.toString(16)}\n` +
    `TAIL = $${tail.toString(16)}\n` +
    `TIMER_INIT = $${s.TIMER_INIT.toString(16)}\n`;
  return assemble(prefix + src + "\n" + asmText(resident.bytes) + "\ngame_image:\n");
}

export function buildLoader(resident) {
  let built = assembleLoader(resident, 1, 1);
  const gameSrc = built.symbols.GAME_IMAGE;
  if (gameSrc == null) throw new Error("game_image is missing");
  const head = GAME_ORG - gameSrc;
  const tail = gameSrc; // image length is $4000, so the overlap is exactly gameSrc bytes
  if (head <= 0 || tail <= 0 || tail > 0x2800) {
    throw new Error(`image at $${gameSrc.toString(16)} does not fit the bounce (head $${head.toString(16)} tail $${tail.toString(16)})`);
  }
  built = assembleLoader(resident, head, tail);
  if (built.symbols.GAME_IMAGE !== gameSrc) throw new Error("loader size changed when the bounce lengths were filled in");
  if (built.org !== 0x0800) throw new Error("loader org");
  return { bytes: built.bytes, gameSrc, head, tail, symbols: built.symbols };
}

/** Patched image + loader PRG. `image` is the unpatched $4000 bytes. */
export function buildPrg(image) {
  if (image.length !== GAME_SIZE) throw new Error("image size");
  const resident = buildResident();
  const loader = buildLoader(resident);
  const patched = new Uint8Array(image);
  applyPatches(patched, defenderPatches(resident.symbols));
  const prg = new Uint8Array(loader.bytes.length + patched.length);
  prg.set(loader.bytes, 0);
  prg.set(patched, loader.bytes.length);
  return { prg, resident, loader, patched };
}

export function convert(dsk) {
  const file = defenderFile(dsk);
  return buildPrg(gameImage(file)).prg;
}

function main() {
  const [dskPath, outPath] = process.argv.slice(2);
  if (!dskPath || !outPath) {
    console.error("usage: node codegen/tools/port-defender.mjs <defender.dsk> <DEFENDER.PRG>");
    process.exit(2);
  }
  const dsk = new Uint8Array(fs.readFileSync(dskPath));
  const prg = convert(dsk);
  fs.writeFileSync(outPath, prg);
  console.log(`wrote ${outPath} (${prg.length} bytes)`);
  console.log("on the machine: BRUN DEFENDER.PRG 0800");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
