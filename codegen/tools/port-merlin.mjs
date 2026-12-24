// Local Merlin-8 v2.58 conversion. The owner's program never enters the repo.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assemble } from "./asm6502.mjs";
import { readProdosImage } from "./ultima5/prodos.mjs";

const source = name => fs.readFileSync(new URL(`../patches/${name}.s`, import.meta.url), "utf8");
const sha = data => createHash("sha256").update(data).digest("hex");
const systemHash = "19f8102aa632426c111868c82ce069751d019cdd3d23347c90dec98aca1c0d39";
export const launch = "MER0800.PRG";
export const demo = Buffer.from([
  " XC", " ORG $0800", " BRA START", " NOP", "START LDA #$CF", " JSR $FDED",
  " LDA #$CB", " JSR $FDED", " RTS", "",
].join("\r"), "ascii").map(c => c | 0x80);

export function buildGlue() {
  // The assembler's $DFFF tag is 5; the editor ends in RTS ($60).
  const irq = assemble("BANKSIG_VALUE = 5\nSHIM_DISK = 0\n" + source("wizardry1/resident"));
  const resident = irq.bytes.slice(0, irq.symbols.DISK_ENTRY - irq.org);
  const back = assemble(source("merlin/return"));
  const exec = assemble(`CALL = ${back.symbols.CALL}\nDOS = ${back.symbols.DOS}\n` + source("merlin/exec"));
  const loader = assemble(`IRQ = ${irq.symbols.IRQ_ENTRY}\nSTART = ${exec.symbols.START}\n` + source("merlin/loader"));
  if (loader.org !== 0x800 || loader.bytes.length > 256 || irq.symbols.NMI_ENTRY !== 0xcf00 ||
      irq.org !== 0xcf00 || !resident.length || irq.org + resident.length > back.org ||
      back.org + back.bytes.length > 0xd000 ||
      exec.org !== 0xb200 || exec.org + exec.bytes.length > 0xbe00) throw new Error("Merlin loader layout overflow");
  const prg = Buffer.alloc(0x4e32 - 0x800);
  prg.set(loader.bytes);
  prg.set(resident, 0x100);
  prg.set(back.bytes, 0x100 + back.org - irq.org);
  prg.set(exec.bytes, 0x200);
  return { prg, symbols: exec.symbols };
}

export function convert(disk) {
  const { files } = readProdosImage(disk, { rootFilesOnly: true });
  const sys = files.find(f => f.name === "MERLIN.SYSTEM");
  if (!sys || sha(sys.data) !== systemHash) throw new Error("expected Merlin-8 v2.58 ProDOS Disk 1 MERLIN.SYSTEM");

  const { prg, symbols } = buildGlue();
  // Two consecutive $D000 banks, then common $E000-$F831. The original
  // loader and ProDOS file layer are not part of the resulting program.
  const image = Buffer.from(sys.data.subarray(0x10c4));
  const asm = image.subarray(0, 0x1000);
  const editor = image.subarray(0x1000);
  const jump = a => [0x4c, a & 255, a >> 8];
  const call = a => [0x20, a & 255, a >> 8];
  const patch = (bank, addr, before, after) => {
    const offset = addr - 0xd000;
    if (bank.subarray(offset, offset + after.length).toString("hex") !== before)
      throw new Error(`unexpected Merlin bytes at $${addr.toString(16)}`);
    bank.set(after, offset);
  };
  patch(asm, 0xdfff, "c4", [5]);
  // 40 columns, source start/limit/end, two symbol columns, no Update
  // prompt, narrower tabs, three listing bytes, no slot bell.
  patch(editor, 0xe009, "83010900aa0109de04af0e141f0805",
    [0, 1, 0x40, 0, 0x70, 1, 0x40, 0xde, 2, 0, 10, 15, 25, 3, 0x45]);
  patch(editor, 0xe1b4, "2c80c0", jump(symbols.MENU));
  patch(editor, 0xe1cf, "d88d04", jump(symbols.MENU));
  patch(editor, 0xd156, "ad0002", call(symbols.COMMAND));
  patch(editor, 0xf5ef, "85e8a98d", [...call(symbols.FINISH), 0xea]);
  patch(asm, 0xde40, "20dab6", [0xea, 0xea, 0xea]); // original callback was RTS in the removed file layer
  // 3RIC has no auxiliary RAM. Cap symbols before source (including
  // room for the last record); check each store before writing object RAM.
  patch(asm, 0xd776, "c4e2e5e3", [0xc9, 0x3f, 0xea, 0xea]);
  patch(asm, 0xd5c5, "8d05c081ec8d04c0", [...call(symbols.EMIT), ...jump(0xd5cd), 0xea, 0xea]);
  patch(editor, 0xeb29, "a5e0d0", jump(symbols.UNSUPPORTED)); // OBJ
  patch(editor, 0xeb49, "a502d0", jump(symbols.UNSUPPORTED)); // REL
  patch(editor, 0xe021, "4c76e5", jump(symbols.UNSUPPORTED)); // PUT
  patch(editor, 0xe024, "4c84e3", jump(symbols.UNSUPPORTED)); // SAV
  // Entries point one byte before a Merlin command script. Its zero
  // terminator switches the interpreter back to native code at the next byte.
  const disabled = { LINK: 0xd60b, USER: 0xd8f3, MON: 0xdc96, PR: 0xd5fd,
    VIDEO: 0xd59a, PRINTER: 0xd6d9, GET: 0xd571, SWAP: 0xd507 };
  for (const [command, handler] of Object.entries(disabled)) {
    const key = Buffer.alloc(3);
    key.writeUInt16LE(handler - 1, 1);
    const entry = editor.subarray(0x2bc, 0x3d6).indexOf(key);
    if (entry < 0) throw new Error(`missing editor entry ${command}`);
    editor.writeUInt16LE(symbols.DISABLED_COMMAND - 1, 0x2bc + entry + 1);
  }
  prg.set(image, 0x1600 - 0x800);
  return prg;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [disk, out] = process.argv.slice(2);
  if (!disk || !out) throw new Error("usage: node codegen/tools/port-merlin.mjs <disk-1.dsk> <output-dir>");
  const prg = convert(fs.readFileSync(disk));
  const folder = path.join(out, "MERLIN");
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, launch), prg, { flag: "wx" });
  fs.writeFileSync(path.join(folder, "DEMO.S"), demo, { flag: "wx" });
  console.log(`Copy ${folder} to the SD card. CD MERLIN then BRUN ${launch} 0800`);
}
