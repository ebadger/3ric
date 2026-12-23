// Convert the owner's Apple II Wizardry I-V disks for the 3RIC ROM DOS.
//   node codegen/tools/port-wizardry.mjs all <parent-of-wizardry_I-through-V> <out>
//   node codegen/tools/port-wizardry.mjs <1-5> <disk-dir> <out> [ancestor.vol]
// Keep the disks and generated games local. The .VOL files contain the saves.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { assemble } from "./asm6502.mjs";
import { buildFromDisks, buildLoader, loadDisks, PATCHES } from "./port-wizardry1.mjs";
import { BLOCK, VOLUME_BLOCKS, readDirectory, toBlocks } from "./wizardry1/pascal.mjs";

const editions = ["I", "II", "III", "IV", "V"];
// SHA-256 over the concatenated, block-ordered sides (boot first, then by disk ID).
const releases = [
  "c7b4c3c60c828167c4ca44c658f0c25088e0a2a3b99b0d287e4180d54cda7518",
  "052908f114ab73fec611a4a17c1955c0b385a3ddea44ba8a06ed92faebea6be3",
  "3fc51fbf61c8f92b75463824b0f526ac534d33637beba617c291b6281570f048",
  "465c2c3496b381ad1373c698e24e8ae1103696ce671ea74df3bf48bb49510418",
  "3a4d828dc0fb55842e70db6774ed8ee9ed79d667c96fa07d953b9fce39cceedf",
];
const badE = "21eebe0d54e877ad19471d719af25624ec185df5f651a2b4647d1d04e201997a";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const word = (b, at) => b[at] | (b[at + 1] << 8);

function verifyRelease(n, sides) {
  if (sha(Buffer.concat(sides)) !== releases[n - 1])
    throw new Error(`unexpected Wizardry ${editions[n - 1]} disk set (different release or damaged image)`);
}

// The same Disk II timing procedure as I at different p-code locations.
// Jump to EXIT after reading the serial; II also invokes it from SPECIALS.
const knight = [
  { ...PATCHES[0], offset: 0x48, after: [0xb9, 0x5d, 0xd7, 5, 0xcc, 0x81, 10],
    target: { offset: 0xa7, bytes: [1, 5, 0x9e, 4] } },
  { ...PATCHES[1], offset: 0x828 },
];
const legacy = [
  { file: "WIZUTIL.CODE", segment: "WIZBOOT", offset: 0x4d,
    before: [1, 0xcc, 4, 5, 0xcc, 0x81, 12], after: [0xb9, 0x5f, 0xd7, 5, 0xcc, 0x81, 12],
    target: { offset: 0xae, bytes: [1, 3, 0x9e, 4] } },
  // SPECIALS looks at only the first three directory entries. SYSTEM.CHARSET
  // is now the fourth. LDCI 277; UJP past the lookup, to the original store.
  { file: "WIZARDRY.CODE", segment: "SPECIALS", offset: 0x53a,
    before: [4, 0xa6, 14, 0x53, 0x59], after: [0xc7, 0x15, 1, 0xb9, 0x11],
    target: { offset: 0x550, bytes: [0xcc, 3, 4, 0xa5] } },
  // The SD copy is already the duplicate. Re-read block 5 for the second
  // probe instead of overwriting the combined volume's protected directory.
  { file: "WIZARDRY.CODE", segment: "SPECIALS", offset: 0x8a8,
    before: [5, 0, 0x9e, 6, 0, 0, 0xce, 16], after: [5, 0, 0x9e, 5, 0, 0, 0xce, 16] },
];

function roster(volume, scenarioBlock) {
  const data = readDirectory(volume)?.files.find(f => f.name === "SCENARIO.DATA");
  if (!data || !scenarioBlock.includes(data.first)) throw new Error("unexpected Wizardry scenario volume");
  const start = data.first * BLOCK;
  const first = data.first + word(volume, start + 100);
  if (word(volume, start + 68) !== 20 || first < data.first + 2 || first + 10 > data.next)
    throw new Error("invalid scenario roster layout");
  // Twenty 208-byte records, four per 1 KB I/O window, not a packed array.
  return Array.from({ length: 20 }, (_, i) => {
    const at = first * BLOCK + (i >> 2) * 1024 + (i & 3) * 208;
    return volume.subarray(at, at + 208);
  });
}

export function copyAncestors(source, destination) {
  const from = roster(source, [149, 148]), to = roster(destination, [160]);
  if (to.some(c => word(c, 40) !== 7)) throw new Error("the Legacy roster is not empty");
  const eligible = from.filter(c => c[0] && c[0] <= 15 && !word(c, 32) && !word(c, 40));
  if (!eligible.length) throw new Error("no living characters in the castle for the Rite of Passage");
  eligible.forEach((c, i) => to[i].set(c));
}

function readSides(n, dir) {
  const count = n === 4 ? 6 : 9;
  const sides = new Map();
  for (const file of fs.readdirSync(dir).sort()) {
    if (!/\.(dsk|do|po|dsz)(\.gz)?$/i.test(file)) continue;
    let raw = fs.readFileSync(path.join(dir, file));
    if (raw[0] === 0x1f && raw[1] === 0x8b) raw = gunzipSync(raw, { maxOutputLength: BLOCK * VOLUME_BLOCKS });
    const blocks = toBlocks(raw, /\.po(\.gz)?$/i.test(file) ? "po" : "do");
    if (n === 5 && sha(blocks) === badE) continue;
    const id = word(blocks, 2 * BLOCK - 2);
    if (id < 1 || id > count || sides.has(id)) throw new Error(`${file}: unexpected or duplicate side ${id}`);
    sides.set(id, blocks);
  }
  const ordered = Array.from({ length: count }, (_, i) => {
    if (!sides.has(i + 1)) {
      const label = n === 5 && i === 4 ? "E (use wizardry_5_e_fixed.dsk.gz)" : i + 1;
      throw new Error(`missing Wizardry ${editions[n - 1]} side ${label}`);
    }
    return sides.get(i + 1);
  });
  verifyRelease(n, ordered);
  return ordered;
}

// SYSTEM.RELOC describes a sparse logical volume, not a concatenation.
// Each side has a list of (logical start, physical start, block count).
export function joinSides(sides) {
  const table = sides[0].subarray(6 * BLOCK, 10 * BLOCK);
  const mapped = new Map();
  let pos = 2;
  for (const [i, disk] of sides.entries()) {
    const count = word(table, pos + 2);
    if (word(table, pos) !== i + 1 || !count || pos + 4 + count * 6 > table.length)
      throw new Error(`invalid SYSTEM.RELOC header for side ${i + 1}`);
    pos += 4;
    for (let j = 0; j < count; j++, pos += 6) {
      const first = word(table, pos), physical = word(table, pos + 2), length = word(table, pos + 4);
      if (!length || physical + length > VOLUME_BLOCKS || first + length > word(sides[0], 2 * BLOCK + 14))
        throw new Error(`invalid SYSTEM.RELOC extent on side ${i + 1}`);
      for (let k = 0; k < length; k++) {
        const block = first + k;
        if (i && block < 2) continue; // side-specific boot and ID
        const at = (physical + k) * BLOCK;
        const bytes = disk.subarray(at, at + BLOCK);
        if (mapped.has(block) && Buffer.compare(mapped.get(block), bytes) !== 0)
          throw new Error(`conflicting copies of logical block ${block} on side ${i + 1}`);
        mapped.set(block, bytes);
      }
    }
  }
  const total = Math.max(...mapped.keys()) + 1;
  const blocks = Buffer.alloc(total * BLOCK), holes = [];
  for (let b = 0; b < total; b++) {
    if (mapped.has(b)) blocks.set(mapped.get(b), b * BLOCK);
    else holes.push(b); // the BIOS must report 8, not return manufactured data
  }
  return { blocks, holes };
}

// IV's bootstrap ends with a call at $BFFD. When Leave Game returns,
// the next p-code fetch would be from the keyboard at $C000. Catch only
// that continuation, and switch to ROM from always-visible RAM.
function patchWerdnaExit(rt) {
  const exit = assemble(`
        .org $DF43
        lda $9F
        cmp #$C0
        bne resume
        lda $9E
        bne resume
        ldx #end-reset-1
copy:   lda reset,x
        sta $0200,x
        dex
        bpl copy
        jmp $0200
resume: jmp $009D
reset:  sei
        lda $C082
        jmp ($FFFC)
end:`);
  const offset = exit.org - 0xd000;
  if (rt.subarray(0x67a, 0x67d).toString("hex") !== "4c9d00" || rt.subarray(offset, offset + exit.bytes.length).some(Boolean))
    throw new Error("unexpected IV return dispatcher or bank-2 workspace");
  rt.set(exit.bytes, offset);
  rt.set([0x4c, exit.org & 255, exit.org >> 8], 0x67a);
}

function buildInterp(name, { blocks, holes }, { rtBlock, diskBody, reloc, writable }) {
  const bytes = blocks.subarray(rtBlock * BLOCK, (rtBlock + 26) * BLOCK);
  // The whole set was fingerprinted before joining. Keep the original Pascal
  // dispatcher but never translate a logical request to a floppy a second time.
  if (bytes[reloc - 0xd000] !== 0x24 || bytes[reloc - 0xd000 + 2] !== 0x10
      || bytes[diskBody - 0xd000] !== 0x86 || bytes[0x300b] !== 0x20)
    throw new Error(`${name}: unexpected SYSTEM.INTERP`);
  bytes[reloc - 0xd000 + 2] = 0x80; // BPL -> BRA to the direct BIOS call
  bytes.set([0xa2, 16, 0x60], diskBody - 0xd000 + 0x4e); // no physical format
  bytes.fill(0xea, 0x300b, 0x300e); // the loader installed unit 4, no slot scan
  if (name === "WIZ4") patchWerdnaExit(bytes);
  const { prg } = buildLoader({ name, volBlocks: blocks.length / BLOCK, rtBlock, writable,
    dirSig: blocks.subarray(2 * BLOCK, 2 * BLOCK + 26), interp: { bytes, diskBody, holes } });
  return { [`${name}0800.PRG`]: prg, [`${name}.VOL`]: blocks };
}

export function buildGame(n, dir, ancestor) {
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new Error("expected a Wizardry number from 1 to 5");
  const name = `WIZ${n}`;
  if (n <= 3) {
    const disks = loadDisks(dir);
    verifyRelease(n, [disks.boot.blocks, disks.scenario.blocks]);
    const files = buildFromDisks(disks, {}, { name, patches: [PATCHES, knight, legacy][n - 1], addressSuffix: true });
    if (n === 3) {
      if (!ancestor) throw new Error("Wizardry III needs WIZ1.VOL or WIZ2.VOL for its empty roster");
      copyAncestors(ancestor, files["WIZ3.VOL"]);
    }
    return files;
  }
  const sides = readSides(n, dir);
  if (n === 5) {
    const files = buildInterp(name, joinSides(sides), {
      rtBlock: 10, diskBody: 0xe5c6, reloc: 0xf9ae,
      writable: [[0, 1], [36, 46], [294, 296], [400, 402]], // probe, PLAYER.DATA, DRAGON header, BOLTAC.INFO
    });
    const sheet = path.join(dir, "wizardry_5_codes.txt.gz");
    if (fs.existsSync(sheet)) files["CODES.TXT"] = gunzipSync(fs.readFileSync(sheet), { maxOutputLength: 64 * 1024 });
    return files;
  }
  // IV's sixth side is a standalone animation player, not part of SYSTEM.RELOC.
  return {
    ...buildInterp(name, joinSides(sides.slice(0, 5)), {
      rtBlock: 10, diskBody: 0xe5c6, reloc: 0xf907, writable: [[0, 1], [44, 68]], // probe, WERDNA.DATA
    }),
    ...buildInterp("ANIM", { blocks: sides[5], holes: [] }, {
      rtBlock: 214, diskBody: 0xe5cf, reloc: 0xf49d, writable: [],
    }),
  };
}

export function buildSeries(parent) {
  const tree = {};
  for (const [i, roman] of editions.entries())
    tree[`WIZ${i + 1}`] = buildGame(i + 1, path.join(parent, `wizardry_${roman}`), tree.WIZ1?.["WIZ1.VOL"]);
  return tree;
}

export function writeGames(tree, out) {
  for (const name of Object.keys(tree)) {
    if (fs.existsSync(path.join(out, name))) throw new Error(`${name} already exists; refusing to overwrite saves`);
  }
  fs.mkdirSync(out, { recursive: true });
  for (const [name, files] of Object.entries(tree)) {
    const dir = path.join(out, name);
    fs.mkdirSync(dir);
    for (const [file, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), bytes, { flag: "wx" });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [game, dir, out, ancestor] = process.argv.slice(2);
  if (!/^(all|[1-5])$/.test(game) || !dir || !out || (game === "3") !== !!ancestor || process.argv.length > 6) {
    console.error("usage: node codegen/tools/port-wizardry.mjs <all|1-5> <disk-dir> <out> [WIZ1.VOL or WIZ2.VOL for 3]");
    process.exit(2);
  }
  const tree = game === "all" ? buildSeries(dir)
    : { [`WIZ${game}`]: buildGame(Number(game), dir, ancestor && fs.readFileSync(ancestor)) };
  writeGames(tree, out);
  for (const name of Object.keys(tree)) console.log(`${path.join(out, name)}: CD ${name} then BRUN ${name}0800.PRG 0800`);
}
