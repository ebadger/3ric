// Local Hyper C conversion. Original WSM binaries are supplied by the owner,
// never downloaded or included in this repository.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const patchDir = path.join(root, "codegen", "patches", "hyperc");
export const DISK_SHA256 = "ee05342f31457278b1c98b8354b3bec69416df1e485f4262ba3b183c14ab1675";
export const ROM_SHA256 = "fcea03683b77b7f113e6d8f0064ea8edbd6c75b04b472ec5c84de1c3a9f86435";
const hash = (b) => crypto.createHash("sha256").update(b).digest("hex");
const word = (b, i) => b[i] | b[i + 1] << 8;

/** Read the supported system disk, including its BIN/HDRS/LIBS subdirectories. */
export function readSystem(bytes) {
  const b = bytes[0] === 0x1f && bytes[1] === 0x8b
    ? gunzipSync(bytes, { maxOutputLength: 143360 }) : bytes;
  if (hash(b) !== DISK_SHA256) throw new Error("unsupported Hyper C system disk (SHA-256 mismatch)");
  const first = [0, 13, 11, 9, 7, 5, 3, 1], second = [14, 12, 10, 8, 6, 4, 2, 15];
  const block = (n) => {
    if (n < 0 || n >= 280) throw new Error(`invalid ProDOS block ${n}`);
    const t = n >> 3, h = n & 7;
    return Buffer.concat([first[h], second[h]].map((s) => Buffer.from(b.subarray(t * 4096 + s * 256, t * 4096 + s * 256 + 256))));
  };
  const files = {};
  const seen = new Set();
  const walk = (n, prefix) => {
    let firstBlock = true;
    while (n) {
      if (seen.has(n)) throw new Error("ProDOS directory cycle");
      seen.add(n);
      const d = block(n);
      for (let i = firstBlock ? 1 : 0; i < 13; i++) {
        const e = d.subarray(4 + i * 39, 43 + i * 39), storage = e[0] >> 4;
        if (!storage) continue;
        const name = prefix + e.subarray(1, 1 + (e[0] & 15)).toString("ascii");
        const key = word(e, 17), eof = e[21] | e[22] << 8 | e[23] << 16;
        if (storage === 13) walk(key, `${name}/`);
        else if (storage === 1) files[name] = block(key).subarray(0, eof);
        else if (storage === 2) {
          const index = block(key), chunks = [];
          for (let j = 0; j * 512 < eof; j++) chunks.push(block(index[j] | index[j + 256] << 8));
          files[name] = Buffer.concat(chunks).subarray(0, eof);
        } else throw new Error(`${name}: unsupported ProDOS storage ${storage}`);
      }
      n = word(d, 2);
      firstBlock = false;
    }
  };
  walk(2, "");
  return files;
}

const src = (name) => fs.readFileSync(path.join(patchDir, name), "utf8");
const dataAsm = (b) => Array.from({ length: Math.ceil(b.length / 16) }, (_, i) =>
  ".byte " + Array.from(b.subarray(i * 16, i * 16 + 16), (v) => `$${v.toString(16).padStart(2, "0")}`).join(",")).join("\n");
const replaceString = (bytes, before, after, name) => {
  const needle = Buffer.from(`${before}\0`), at = bytes.indexOf(needle);
  if (after.length > before.length || at < 0 || bytes.indexOf(needle, at + 1) >= 0)
    throw new Error(`${name}: unexpected patch string occurrences`);
  bytes.fill(0, at, at + needle.length);
  bytes.write(after, at, "ascii");
};

export function buildAdapter() {
  const adapter = assemble(src("adapter.s"));
  if (adapter.org !== 0xa000 || adapter.symbols.CODE_END > 0xb800) throw new Error("Hyper C adapter exceeds reserved code RAM");
  return adapter;
}

export function buildFolder(bytes) {
  const files = readSystem(bytes), adapter = buildAdapter(), s = adapter.symbols;
  const opsys = Uint8Array.from(files.OPSYS);
  const patch = (address, before, after) => {
    const offset = address - 0x0800;
    if (Array.from(opsys.subarray(offset, offset + before.length)).join() !== before.join())
      throw new Error(`OPSYS patch preimage differs at $${address.toString(16)}`);
    opsys.set(after, offset);
  };
  patch(0x1bc5, [0xad, 0x10, 0xc0], [0x60, 0xea, 0xea]); // no slot-3 card on 3RIC
  patch(0x1c78, [0x20, 0, 0xc3], [0x20, s.CON_IN & 255, s.CON_IN >> 8]);
  patch(0x1cf1, [0x4c, 0, 0xc3], [0x4c, s.CON_OUT & 255, s.CON_OUT >> 8]);
  for (let a = 0x08e3; a <= 0x08e6; a++) opsys[a - 0x0800] = 0xff; // adapter RAM, not file buffers
  const rom = fs.readFileSync(path.join(root, "emulator", "Data", "badger6502.bin"));
  if (hash(rom) !== ROM_SHA256) throw new Error("unsupported 3RIC ROM (SHA-256 mismatch)");
  const abiAddresses = [0xe1b9, 0xe21c, 0xe3eb, 0xe575, 0xecea, 0xe9a0, 0xe500,
    0xe948, 0xed14, 0xf1bb, 0xf1c6, 0xf1d0, 0xfa86, 0xfa92, 0xfa9a];
  const abi = abiAddresses.map((address) =>
    `.word $${address.toString(16)}\n${dataAsm(rom.subarray(address, address + 8))}`).join("\n");
  const finish = assemble(src("finish.s"));
  const loader = assemble(`ADAPTER_LEN = ${adapter.bytes.length}\nFINISH_LEN = ${finish.bytes.length}\n`
    + `HOME_CLUSTER = $${s.HOME_CLUSTER.toString(16)}\nINIT = $${s.INIT.toString(16)}\n`
    + src("loader.s") + `\nfinish_image:\n${dataAsm(finish.bytes)}\n`
    + `abi:\n${abi}\n.word 0\n`);
  if (loader.org + loader.bytes.length > 0x1000) throw new Error("Hyper C loader overlaps adapter image");
  const prg = new Uint8Array(0x5800 - 0x0800);
  prg.set(loader.bytes);
  prg.set(adapter.bytes, 0x1000 - 0x0800);
  prg.set(opsys, 0x4000 - 0x0800);
  // The runtime depends on the unchanged ROM's FAT32 and monitor implementation.
  const signature = hash(rom);
  const tree = { "HC0800.PRG": prg };
  for (const [full, data] of Object.entries(files)) {
    if (["C.SYSTEM", "OPSYS"].includes(full)) continue;
    const name = full.split("/").at(-1);
    if (!/^[A-Z0-9]{1,8}(\.[A-Z0-9]{1,3})?$/.test(name) || tree[name]) throw new Error(`ambiguous FAT filename ${full}`);
    const converted = Buffer.from(data);
    if (["ASMCP", "ASM65", "LNK"].includes(name)) {
      for (const [before, after] of [["tmp.trel", "tmp.trl"], ["tmp.drel", "tmp.drl"], ["tmp.data", "tmp.dat"]]) {
        replaceString(converted, before, after, name);
      }
    }
    if (name === "ED") {
      for (const [before, after] of [
        ["Edit: F)ind, I)nsert, M)ark, Q)uit, X)chg, <Esc>; ", "I F M Q X Esc; "],
        [" Bytes Free", "B free"],
        ["Find: A)ll replace, F)ind next, R)eplace, <Esc> exits", "Find: A F R Esc"],
      ]) {
        replaceString(converted, before, after, name);
      }
    }
    tree[name] = converted;
  }
  tree["HELLO.C"] = Buffer.from('main()\r{\r    printf("HELLO FROM 3RIC\\r");\r    return(0);\r}\r', "ascii");
  return { tree, adapter, romSha256: signature };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error("usage: node codegen\\tools\\port-hyperc.mjs <system.dsk[.gz]> <new-output-folder>");
  const { tree } = buildFolder(fs.readFileSync(input));
  fs.mkdirSync(output); // refuse existing work/source folders
  for (const [name, bytes] of Object.entries(tree)) fs.writeFileSync(path.join(output, name), bytes, { flag: "wx" });
  console.log(`Created ${output}\nCopy this folder to the SD card. CD into it, then BRUN HC0800.PRG 0800.`);
}
