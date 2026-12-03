// Build the 3RIC edition of Rio Raid from its Apple II disk.
//
//   node codegen/tools/port-rio.mjs <rio_dos33_7.dsk> <RIO.PRG>
//
// The disk is DOS 3.3: an Applesoft HELLO that prints the banner and
// BRUNs the binary RIO ("RIO RAID", Thiago Franca, 2026). RIO loads at
// $0C00, copies $2000-$5DFF to $6000 and jumps there. It never calls RWTS.
// The PRG is that $6000 image plus a loader, played from the ROM DOS:
//
//     BRUN RIO.PRG 0800
//
// Copy RIO.PRG to the micro-SD card (any folder) and run it from that
// folder. The game bytes stay in the PRG you build locally; this repository
// does not contain them.
//
// On 3RIC the ROM's $FBB3 is a II+ ($EA), so the game's IIe key-repeat path
// stays off. hold_keys (loader.s) refreshes A/D/arrows/fire from the ROM's
// PS/2 KEYSTATE table while those keys are down. The browser injects $C000
// directly and repeats keys on its own, which the game already reads.
// The boot paddle probe is forced off: an open paddle reads 255 and the
// game would start in joystick mode. Press J to use the original paddle
// reader. Each frame is stretched with Mockingboard Timer 1 so play matches
// a 1.023 MHz Apple II. Speaker delays still run at the 3RIC clock, so
// shots and explosions are a little higher and shorter.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";
import { readCatalog, binary } from "./port-dirtbike.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const loaderPath = path.join(root, "codegen", "patches", "rio", "loader.s");

export const GAME_ORG = 0x6000;
export const GAME_SIZE = 0x3e00;          // what the disk stub copies, $2000 -> $6000
export const LOAD_ADDR = 0x0c00;
export const LOAD_LEN = 0x51ba;
export const IMAGE_SRC = 0x0a50;          // where the loader's PRG keeps the image
// SHA-256 of the $3E00 image (file bytes, zero-padded past the BLOAD length).
export const GAME_SHA256 = "780560483f8f1d3f3d063ecd2714eade623e1e1db6f817e2fb8f5f2b24b2739a";

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

/** The $6000 image: bytes the stub copies from $2000, zero-padded to $3E00. */
export function gameImage(file) {
  const b = binary(file);
  if (b.addr !== LOAD_ADDR || b.len !== LOAD_LEN) {
    throw new Error(`${file.name}: expected BLOAD $${LOAD_ADDR.toString(16)} / $${LOAD_LEN.toString(16)}, got $${b.addr.toString(16)} / $${b.len.toString(16)}`);
  }
  const body = b.body;
  if (body[0] !== 0xd8 || body[1] !== 0x78 || body[2] !== 0x2c || body[0x25] !== 0x4c || body[0x26] !== 0x00 || body[0x27] !== 0x60) {
    throw new Error(`${file.name}: not the Rio Raid relocating stub`);
  }
  const image = new Uint8Array(GAME_SIZE);
  const src = body.subarray(0x2000 - LOAD_ADDR);
  image.set(src.subarray(0, Math.min(src.length, GAME_SIZE)));
  if (sha256(image) !== GAME_SHA256) {
    throw new Error(`${file.name}: game image SHA-256 ${sha256(image)} is not the Rio Raid this port was written against`);
  }
  return image;
}

/** Patch `image` (logical base GAME_ORG). `before` is checked. */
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

export function rioPatches(hold, pace) {
  const jmp = (addr) => [0x4c, addr & 255, addr >> 8];
  return [
    {
      at: 0x624e,
      before: [0x4c, 0x05, 0x63],
      after: jmp(hold),
      why: "no-key path refreshes held PS/2 keys",
    },
    {
      at: 0x612c,
      before: [0x4c, 0x98, 0x60],
      after: jmp(pace),
      why: "stretch each frame to Apple II speed",
    },
    {
      at: 0x63aa,
      before: [0xa2, 0x00, 0x20, 0x98, 0x63, 0xc9],
      after: [0xa9, 0x00, 0x8d, 0x0e, 0x9e, 0x60],
      why: "do not enter joystick mode when the paddle reads 255",
    },
  ];
}

/** Assemble the loader. The image is not included. */
export function buildLoader() {
  const src = fs.readFileSync(loaderPath, "utf8");
  const { org, bytes, symbols } = assemble(src);
  if (org !== 0x0800) throw new Error(`loader org $${org.toString(16)}`);
  if (bytes.length !== IMAGE_SRC - org) throw new Error(`loader is ${bytes.length} bytes; it must end at $${IMAGE_SRC.toString(16)}`);
  const hold = symbols.HOLD_KEYS;
  const pace = symbols.PACE;
  if (hold == null || hold < org || hold >= IMAGE_SRC) throw new Error("hold_keys is not in the loader");
  if (pace == null || pace < org || pace >= IMAGE_SRC) throw new Error("pace is not in the loader");
  return { bytes, symbols, hold, pace };
}

/** Patched image + loader PRG. `image` is the unpatched $3E00 bytes. */
export function buildPrg(image) {
  if (image.length !== GAME_SIZE) throw new Error("image size");
  const { bytes, hold, pace } = buildLoader();
  const patched = applyPatches(new Uint8Array(image), rioPatches(hold, pace));
  const prg = new Uint8Array(bytes.length + patched.length);
  prg.set(bytes, 0);
  prg.set(patched, bytes.length);
  return prg;
}

/** Read the disk and return the PRG. */
export function convert(dsk) {
  const files = readCatalog(dsk);
  const rio = files.find((f) => f.name === "RIO");
  const hello = files.find((f) => f.name === "HELLO");
  if (!rio || !hello) throw new Error("disk has no HELLO and RIO");
  if (hello.type !== 2) throw new Error("HELLO is not Applesoft");
  return buildPrg(gameImage(rio));
}

function main() {
  const [, , dskPath, outPath] = process.argv;
  if (!dskPath || !outPath) {
    console.error("usage: node codegen/tools/port-rio.mjs <rio.dsk> <RIO.PRG>");
    process.exit(2);
  }
  const dsk = fs.readFileSync(dskPath);
  const prg = convert(new Uint8Array(dsk));
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, prg);
  console.log(`wrote ${prg.length} bytes to ${outPath}`);
  console.log("on the machine: BRUN RIO.PRG 0800");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
