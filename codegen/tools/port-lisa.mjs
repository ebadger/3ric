// Local conversion only: neither the Apple disk nor the resulting PRG is distributed.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { assemble } from "./asm6502.mjs";
import { readDos33Image } from "./ultima2/dos33.mjs";

export const PRG = "LISA0800.PRG";
const source = name => fs.readFileSync(new URL(`../patches/lisa/${name}.s`, import.meta.url), "utf8");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

export function buildGlue() {
  const rom = fs.readFileSync(new URL("../../emulator/Data/badger6502.bin", import.meta.url));
  if (sha(rom) !== "fcea03683b77b7f113e6d8f0064ea8edbd6c75b04b472ec5c84de1c3a9f86435")
    throw new Error("LISA needs the verified 3RIC DOS ROM");
  const resident = assemble(source("resident"));
  const pages = Math.ceil((resident.org + resident.bytes.length - 0x6000) / 256);
  const sum = rom.subarray(0xe100, 0xf200).reduce((a, b) => a + b, 0) & 0xffff;
  const loader = assemble(`PAGES = ${pages}\nROM_SUM = ${sum}\n` + source("loader"));
  if (loader.org !== 0x800 || loader.bytes.length > 256 || resident.org < 0x9e00 || 0x900 + pages * 256 > 0x6000)
    throw new Error("LISA loader/resident overlap");
  return { loader, resident, pages };
}

export function buildPrg(bytes) {
  const disk = bytes[0] === 0x1f && bytes[1] === 0x8b
    ? gunzipSync(bytes, { maxOutputLength: 143360 }) : bytes;
  const file = readDos33Image(disk).files.find(f => f.name === "ASM.CODE");
  if (file?.addr !== 0x6000 || sha(file.data) !== "acd91a6bb1c4fe696dcf41af0377d8a8ed81e6ceb7dcc04702a4757ae7d07bf8")
    throw new Error("expected LISA 2.5D (48K) ASM.CODE");

  const { loader, resident, pages } = buildGlue();
  const image = new Uint8Array(pages * 256);
  image.set(file.data);
  image.set(resident.bytes, resident.org - 0x6000);
  const r = resident.symbols;
  const put = (addr, ...data) => image.set(data, addr - 0x6000);
  const jump = (addr, to) => put(addr, 0x4c, to & 255, to >> 8);
  const call = (addr, to) => put(addr, 0x20, to & 255, to >> 8);
  function command(index, to, key) {
    if (key) put(0x609e + index, key.charCodeAt(0));
    put(0x60c7 + index, to & 255);
    put(0x60d8 + index, to >> 8);
  }
  // The 48K build still touches the Apple language card and DOS 3.3 vectors.
  // Keep the 3RIC monitor and NMI handler visible throughout all three passes.
  for (const addr of [0x60e9, 0x6298, 0x6bef, 0x6bf9, 0x6c00, 0x6c04, 0x6c0a, 0x6c10,
                      0x6c60, 0x6c6b, 0x7670, 0x7676, 0x7698, 0x769e, 0x7769])
    put(addr, 0xea, 0xea, 0xea);
  jump(0x603b, 0x6043);             // no Apple DOS command hooks
  jump(0x6050, 0x6060);
  put(0x7806, 0x60);                // no DOS I/O re-hook
  put(0x888c, 0xea, 0xea, 0xea);
  put(0x88bb, 0x60);                // Ctrl-E: finish insertion without Ctrl-D
  call(0x88ad, r.FIRST_CHAR);
  jump(0x670d, r.WELCOME);
  put(0x601c, 0x38);                // source ceiling / bottom of symbol table
  put(0x6020, 0);                   // no printer pagination
  command(0, r.QUIT);               // BRK
  command(1, r.LOAD_SOURCE);
  command(3, r.SAVE_SOURCE);
  command(4, r.UNSUPPORTED);        // APPEND
  command(8, r.ASSEMBLE);
  command(11, r.WRITE_PRG);
  command(13, r.RUN, "R");
  command(15, r.HELP, "?");
  command(16, r.QUIT, "Q");
  // ICL, DCM, USR and separate storage/phase addresses are not single PRGs.
  for (const addr of [0x6d9f, 0x80bc, 0x73cf, 0x82b5, 0x7f49, 0x8206]) jump(addr, r.UNSUPPORTED);
  jump(0x777c, r.ASM_ERROR);
  jump(0x7ecc, r.SET_ORG);
  jump(0x7f25, r.RESERVE);
  jump(0x82fc, r.EMIT);
  call(0x7fc1, r.DCI_LAST);
  put(0x7fc4, 0xea);

  const prg = new Uint8Array(256 + image.length);
  prg.set(loader.bytes);
  prg.set(image, 256);
  return prg;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [input, out] = process.argv.slice(2);
  if (!input || !out) throw new Error("usage: node port-lisa.mjs <lisa.gz or .dsk> <output-dir>");
  const program = buildPrg(fs.readFileSync(input));
  const dir = path.join(out, "LISA");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, PRG), program, { flag: "wx" });
  console.log(`Copy ${dir} to a FAT32 card. At DOS: CD LISA  then  BRUN ${PRG} 0800`);
}
