// node codegen/tools/port-risk32.mjs <RISK.DSK> <output-dir>
// Copy the resulting RISK32 folder to FAT32. CD RISK32, BRUN RISK0800.PRG 0800.
// Both the input and the generated game are local, not repository assets.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assemble } from "./asm6502.mjs";
import { readProdosImage } from "./ultima5/prodos.mjs";

const DISK_SHA256 = "79bfa0ab748b1d6d58b18135de285436bb3f3be13a93ca4e16747d1f6039c52f";
const FIRST = 8, END = 212;   // ProDOS block range of the 32 overlays
const GAME_SECTORS = 1 + END - FIRST, SAVE_SECTORS = 2 + 32 * 3;
const GAME_TAG = "3RICR14G", SAVE_TAG = "3RICR14S";
const ORG = 0x0800, RES = 0x0f00, SHIM = 0x1000, INIT = 0x1f00, SYS = 0x2000;
export const PRG = "RISK0800.PRG";

const source = (name) => fs.readFileSync(new URL(`../patches/${name}.s`, import.meta.url), "utf8");
const equates = (values) => Object.entries(values).map(([name, value]) => `${name} = ${value}\n`).join("");

// RISK.SYSTEM and its initializer are added by buildFolder. Keeping them
// separate lets the same BRUN path run a synthetic program in the tests.
export function buildGlue() {
  const resident = assemble(source("clue/resident"));
  const bridge = assemble(source("clue/trampoline") + `
return_to_dos:
        bit $C082
        jmp ($FFFC)
`);
  const r = resident.symbols, b = bridge.symbols;
  if (resident.org !== 0xcf00 || resident.org + resident.bytes.length > bridge.org
      || bridge.org + bridge.bytes.length > r.LC_SOFT || b.LC_SOFT !== r.LC_SOFT)
    throw new Error("Risk resident, ROM bridge and bank state must fit in $CF00-$CFFF");
  const layout = equates({ GAME_TABLE: 0xf000, SAVE_TABLE: 0xf400, GAME_SECTORS, SAVE_SECTORS });
  const shim = assemble(layout + equates({
    READ_CARD: b.READ_CARD, WRITE_CARD: b.WRITE_CARD, RETURN_TO_DOS: b.RETURN_TO_DOS,
  }) + source("risk32/shim"));
  const pages = Math.ceil(shim.bytes.length / 256);
  if (shim.org !== 0xe000 || SHIM + pages * 256 > INIT) throw new Error("Risk shim overlaps initializer");
  const loader = assemble(layout + equates({
    RES_IMAGE: RES, SHIM_IMAGE: SHIM, SHIM_PAGES: pages, INIT, SYS,
    NMI_ENTRY: r.NMI_ENTRY, IRQ_ENTRY: r.IRQ_ENTRY, LC_SOFT: r.LC_SOFT,
    RETURN_TO_DOS: b.RETURN_TO_DOS, READ_GAME: shim.symbols.READ_GAME, READ_SAVE: shim.symbols.READ_SAVE,
  }) + source("risk32/loader") + `\ngame_tag: .text "${GAME_TAG}"\nsave_tag: .text "${SAVE_TAG}"\n`);
  if (loader.org !== ORG || ORG + loader.bytes.length > RES) throw new Error("Risk loader overlaps resident");

  const prg = Buffer.alloc(SYS + 0xa00 - ORG);
  prg.set(loader.bytes);
  prg.set(resident.bytes, RES - ORG);
  prg.set(bridge.bytes, RES - ORG + bridge.org - resident.org);
  prg.set(shim.bytes, SHIM - ORG);
  const game = Buffer.alloc(GAME_SECTORS * 512), saves = Buffer.alloc(SAVE_SECTORS * 512);
  game.write(GAME_TAG);
  saves.write(SAVE_TAG);
  return { files: { [PRG]: prg, "RISK.BIN": game, "SAVES.BIN": saves }, shim: shim.symbols };
}

export function buildFolder(disk) {
  if (disk.length !== 143360 || createHash("sha256").update(disk).digest("hex") !== DISK_SHA256)
    throw new Error("expected the 140 KB DOS-order Risk v1.4 disk (different image or revision)");
  const { files: catalog, blocks } = readProdosImage(disk);
  const system = catalog.find((f) => f.name === "RISK.SYSTEM").data;
  const init = catalog.find((f) => f.name === "Y").data;
  const { files, shim } = buildGlue();
  const prg = files[PRG], game = files["RISK.BIN"];
  prg.set(init.subarray(0, 17), INIT - ORG);  // Y through its RTS
  prg.set(system, SYS - ORG);
  game.set(blocks.subarray(FIRST * 512, END * 512), 512);

  // Addresses are the game's runtime addresses, not DOS-sector offsets.
  const jmp = (addr) => [0x4c, addr & 255, addr >> 8];
  const jsr = (addr) => [0x20, addr & 255, addr >> 8];
  function patch(bytes, base, addr, before, after) {
    const offset = addr - base;
    if (offset < 0 || before.some((v, i) => bytes[offset + i] !== v))
      throw new Error(`unexpected Risk instruction at $${addr.toString(16)}`);
    bytes.set(after, offset);
  }
  const sys = prg.subarray(SYS - ORG);
  patch(sys, SYS, 0x2005, [0xad, 0xb3, 0xfb], jmp(0x2065)); // skip IIgs ROM probes and vector writes
  patch(sys, SYS, 0x2090, [...jsr(0xbf00), 0x82], jmp(0x2096));   // no ProDOS clock
  const dispatcher = sys.subarray(0x300);
  patch(dispatcher, 0xb400, 0xb487, [0x2c, 0x52, 0xc0], jmp(shim.RETURN_TO_DOS));
  patch(dispatcher, 0xb400, 0xb53f, [0x2c, 0x8b, 0xc0], jmp(shim.LOAD_RUN));

  function overlay(index) {
    const [count, block, page] = dispatcher.subarray(0x380 + index * 3, 0x383 + index * 3);
    const offset = (1 + block - FIRST) * 512;
    return (addr, before, after) => patch(game.subarray(offset, offset + count * 512), page << 8, addr, before, after);
  }
  const setup = overlay(0x0b), common = overlay(0x0c), menu = overlay(2);
  setup(0x817f, jsr(0x8346), jmp(0x818f)); // no mouse-slot or paddle probes
  setup(0x8418, [0xae, 0xd0, 0xbc], [0x60]); // keep the input device on keyboard
  setup(0x8648, jsr(0xbf00), jmp(shim.LOAD_CONFIG));
  common(0x64bc, [0x29, 0x7f, 0x85, 0x10], [...jsr(shim.COMMAND_KEY), 0xea]);
  overlay(1)(0x8586, [0xbc, 0xc3, 0xd4], Buffer.from("<F> OR <CTRL F> FILE").map((c) => c | 0x80));

  // Hook the file operations above ProDOS, retaining Risk's prompts,
  // validation, state packing, directory renderer and restore/redraw logic.
  menu(0x84fb, [0xdd, 0x88, 0xc0], [0x60]); // don't switch banks via CMP $C088,X
  menu(0x89b8, [0x2c, 0x8b, 0xc0], jmp(shim.LIST_GAMES));
  menu(0x8b76, [0xa9, 0, 0x8d], jmp(shim.SAVE_GAME));
  menu(0x8c10, jsr(0xbf00), jmp(shim.RESTORE_GAME));
  menu(0x889d, [...jsr(0xbf00), 0xc1, 0xd7, 0x8b], [...jsr(shim.DELETE_GAME), ...jmp(0x887f)]);
  menu(0x8bc5, jmp(0x8c60), jmp(shim.SAVE_CONFIG));
  const option = Buffer.from("6 - QUIT TO 3RIC DOS");
  option[option.length - 1] |= 0x80;
  menu(0x8622, [0x36, 0x20, 0x2d], option);
  menu(0x820d, jsr(0x5b72), jmp(shim.CONFIRM_QUIT)); // never enter the floppy formatter
  return files;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [disk, out] = process.argv.slice(2);
  if (!disk || !out) {
    console.error("usage: node codegen/tools/port-risk32.mjs <RISK.DSK> <output-dir>");
    process.exit(2);
  }
  const files = buildFolder(fs.readFileSync(disk));
  const folder = path.join(out, "RISK32");
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(folder); // never replace an existing card's saves
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), bytes, { flag: "wx" });
  console.log(`Copy ${folder} to the FAT32 card, then CD RISK32 and BRUN ${PRG} 0800`);
}
