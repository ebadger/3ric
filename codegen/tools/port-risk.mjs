// node codegen/tools/port-risk.mjs <RISK.DSK> <output-dir>
// The disk and the generated RISK folder are local only.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assemble } from "./asm6502.mjs";
import { readProdosImage } from "./ultima5/prodos.mjs";

const patches = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches");
const source = (dir, name) => fs.readFileSync(path.join(patches, dir, name), "utf8");
const diskHash = "79bfa0ab748b1d6d58b18135de285436bb3f3be13a93ca4e16747d1f6039c52f";
const gameTag = "RISK3RIC14", saveTag = "RISK3SAV01";
const gameBlocks = 212, saveBlocks = 2 + 32 * 3;

export function buildLoader() {
  const resident = assemble(source("sevencities", "resident.s"));
  const r = resident.symbols;
  if (resident.org !== 0xcf00 || r.RESIDENT_END > 0xd000 || r.BANKSIG !== 0xdfff)
    throw new Error("Risk: incompatible keyboard resident");

  const layout = `
GAME_BLOCKS = ${gameBlocks}
SAVE_BLOCKS = ${saveBlocks}
GAME_MAP    = $F000
SAVE_MAP    = $F400
SIG_BANK1   = ${r.SIG_BANK1}
ROM_IRQ     = ${r.IRQ_ENTRY}
`;
  const shim = assemble(layout + source("risk", "shim.s")
    + `\ngame_tag: .text "${gameTag}"\nsave_tag: .text "${saveTag}"\ntags_end:\n`);
  const s = shim.symbols;
  if (shim.org !== 0xbf00 || s.PAGE_END > 0xc000 || shim.org + shim.bytes.length > s.GAME_MAP)
    throw new Error("Risk: ProDOS adapter exceeds the global page or language card");

  const body = shim.bytes.subarray(0xe000 - shim.org);
  const pages = Math.ceil(body.length / 256);
  const loader = assemble(layout + `
NMI_ENTRY   = ${r.NMI_ENTRY}
IRQ_ENTRY   = ${s.IRQ_ENTRY}
START_GAME  = ${s.START_GAME}
SHIM_PAGES  = ${pages}
` + source("risk", "loader.s"));
  const { RES_SRC, PAGE_SRC, SHIM_SRC } = loader.symbols;
  if (loader.org !== 0x0800 || loader.org + loader.bytes.length > RES_SRC || SHIM_SRC + pages * 256 > 0x1e00)
    throw new Error("Risk: loader overlaps the resident or startup files");

  const prg = new Uint8Array(SHIM_SRC - loader.org + pages * 256);
  prg.set(loader.bytes);
  prg.set(resident.bytes.subarray(0, r.RESIDENT_END - resident.org), RES_SRC - loader.org);
  prg.set(shim.bytes.subarray(0, 256), PAGE_SRC - loader.org);
  prg.set(body, SHIM_SRC - loader.org);
  return prg;
}

export function blankSaves() {
  const saves = Buffer.alloc(saveBlocks * 512);
  saves.write(saveTag);
  return saves;
}

export function buildFolder(disk) {
  if (disk.length !== 143360 || createHash("sha256").update(disk).digest("hex") !== diskHash)
    throw new Error("expected the 140 KB Risk v1.4 DOS-order disk");
  const { files, blocks } = readProdosImage(disk);
  // Keep the original block numbers from the load table at $B780. Replace
  // the floppy boot and catalog with the two startup files, in load order.
  const game = Buffer.from(blocks.subarray(0, gameBlocks * 512));
  game.fill(0, 0, 8 * 512);
  game.write(gameTag);
  game.set(files.find((f) => f.name === "Y").data, 512);
  game.set(files.find((f) => f.name === "RISK.SYSTEM").data, 2 * 512);

  function patch(offset, before, after) {
    if (!game.subarray(offset, offset + before.length).equals(Buffer.from(before)))
      throw new Error(`unexpected Risk code at offset $${offset.toString(16)}`);
    game.set(after, offset);
  }
  // The restart at $B487 selects ROM before jumping to the Disk II PROM.
  patch(2 * 512 + 0x39e, [0x4c, 0x00, 0xc6], [0x6c, 0xfc, 0xff]); // JMP ($FFFC)

  const options = 0x4a * 512 - 0x8100;
  patch(options + 0x832b, [0x2c, 0x70, 0xc0], [0x60]); // no analog paddle timer
  patch(options + 0x8352, [0x85, 0x90, 0xa9, 0xc8], [0x60]); // no slot/VIA probe
  patch(options + 0x8418, [0xae, 0xd0, 0xbc], [0x60]); // keep keyboard selected

  const menu = 0x10 * 512 - 0x8000;
  patch(menu + 0x820d, [0x20, 0x72, 0x5b], [0x60]); // never run the Disk II formatter
  // The menu's CMP $C088,X selects ROM, hiding the adapter's IRQ vector.
  patch(menu + 0x84fe, [0x58, 0xa5, 0x91], [0x78]); // CLI -> SEI
  function label(text) {
    const bytes = Buffer.from(text);
    bytes[bytes.length - 1] |= 0x80;
    return bytes;
  }
  patch(menu + 0x8622, label("6 - FORMAT SAVED GAME DISK"), label("6 - FORMAT DISABLED FOR SD"));

  return { "RISK0800.PRG": buildLoader(), "RISK.BIN": game, "SAVES.DAT": blankSaves() };
}

export function writeFolder(files, outDir) {
  const dir = path.join(outDir, "RISK");
  if (!fs.mkdirSync(dir, { recursive: true }))
    throw new Error(`${dir} already exists; choose a new output directory to protect SAVES.DAT`);
  for (const [name, data] of Object.entries(files))
    fs.writeFileSync(path.join(dir, name), data, { flag: "wx" });
  return dir;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [disk, outDir] = process.argv.slice(2);
  if (!disk || !outDir) {
    console.error("usage: node codegen/tools/port-risk.mjs <RISK.DSK> <output-dir>");
    process.exit(2);
  }
  const dir = writeFolder(buildFolder(fs.readFileSync(disk)), outDir);
  console.log(`Wrote ${dir}. Copy the folder to the card, then CD RISK and BRUN RISK0800.PRG 0800`);
}
