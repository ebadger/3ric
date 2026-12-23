// Run after web/build.ps1. WIZARDRY_DISKS points at the parent of the five
// original disk folders. The default tests use only synthetic media.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import { BLOCK, VOLUME_BLOCKS, readDirectory } from "./wizardry1/pascal.mjs";
import { buildLoader } from "./port-wizardry1.mjs";
import { buildSeries, copyAncestors, joinSides, writeGames } from "./port-wizardry.mjs";

{
  const a = Buffer.alloc(BLOCK * VOLUME_BLOCKS), b = Buffer.alloc(a.length);
  a.writeUInt16LE(600, 2 * BLOCK + 14);
  // Two copies of block 10. Block 11 is absent; 12 lives on side 2.
  [2, 1, 2, 0, 0, 10, 10, 19, 1, 2, 3, 0, 0, 2, 10, 3, 1, 12, 4, 1]
    .forEach((w, i) => a.writeUInt16LE(w, 6 * BLOCK + 2 * i));
  a[19 * BLOCK] = b[3 * BLOCK] = 42;
  b[BLOCK] = 2;
  b[4 * BLOCK] = 77;
  const { blocks, holes } = joinSides([a, b]);
  assert.equal(blocks[BLOCK], 0, "keep the boot side's ID");
  assert.equal(blocks[10 * BLOCK], 42);
  assert.equal(blocks[12 * BLOCK], 77);
  assert.deepEqual(holes, [11]);
  b[3 * BLOCK] ^= 1;
  assert.throws(() => joinSides([a, b]), /conflicting copies/);
  a.writeUInt16LE(280, 6 * BLOCK + 8);
  assert.throws(() => joinSides([a, b]), /invalid SYSTEM.RELOC extent/);
}

function scenario(first) {
  const v = Buffer.alloc(280 * BLOCK);
  const d = v.subarray(2 * BLOCK);
  d[2] = 6;
  d[6] = 1;
  d[7] = 65;
  d.writeUInt16LE(280, 14);
  d[16] = 1;
  d.writeUInt16LE(first, 26);
  d.writeUInt16LE(267, 28);
  d[32] = 13;
  d.write("SCENARIO.DATA", 33);
  v.writeUInt16LE(20, first * BLOCK + 68);
  v.writeUInt16LE(12, first * BLOCK + 100);
  const record = i => (first + 12) * BLOCK + (i >> 2) * 1024 + (i & 3) * 208;
  for (let i = 0; i < 20; i++) v[record(i) + 40] = 7;
  return { v, record };
}

{
  const source = scenario(149), target = scenario(160);
  assert.throws(() => copyAncestors(source.v, target.v), /no living characters/);
  for (let i = 0; i < 7; i++) {
    const at = source.record(i);
    source.v.set([1, 65 + i], at);
    source.v[at + 40] = i === 1 ? 5 : 0;
    source.v[at + 32] = i === 2 ? 1 : 0;
    source.v[at + 207] = i;
  }
  const original = Buffer.from(source.v);
  copyAncestors(source.v, target.v);
  assert.deepEqual(source.v, original);
  assert.deepEqual([0, 1, 2, 3, 4].map(i => target.v[target.record(i) + 207]), [0, 3, 4, 5, 6]);
  assert.equal(target.v[target.record(5) + 40], 7);
  assert.throws(() => copyAncestors(source.v, target.v), /not empty/);
}

{
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "3ric-wizardry-"));
  try {
    const files = { "WIZ5.VOL": Buffer.from([42]) };
    writeGames({ WIZ5: files }, out);
    assert.throws(() => writeGames({ WIZ1: {}, WIZ5: { "WIZ5.VOL": Buffer.from([0]) } }, out), /overwrite saves/);
    assert.deepEqual(fs.readdirSync(out), ["WIZ5"]);
    assert.deepEqual(fs.readFileSync(path.join(out, "WIZ5", "WIZ5.VOL")), files["WIZ5.VOL"]);
  } finally {
    fs.rmSync(out, { recursive: true });
  }
  console.log("PASS relocation, duplicate conflicts, ancestor transfer and save preservation");
}

function launch(vm, folder, name = folder) {
  for (const line of [`CD ${folder}\r`, `BRUN ${name}0800.PRG 0800\r`]) {
    for (const ch of line) { vm.keyDown(ch.charCodeAt(0)); vm.runCycles(360000); }
    vm.runCycles(2000000);
  }
}

// A synthetic SYSTEM.INTERP second stage. The actual loader has to get it
// to $BC00, install the block entry under ROM and preserve the video table.
{
  const vol = Buffer.alloc(707 * BLOCK);
  for (let i = 0; i < vol.length; i++) vol[i] = (i * 7 + (i >> 9) * 3 + (i >> 17)) & 255;
  const rt = vol.subarray(10 * BLOCK, 36 * BLOCK);
  rt[0] = 0xa2;
  const calls = [
    [0, 351, 1024, 0x5000], [0, 352, 101, 0x5400], [0, 706, 512, 0x5600],
    [0, 296, 512, 0x5800], [0, 707, 512, 0x5800], [0, 0, 512, 0x5800, 5],
    [1, 0, 512, 0x5000], [1, 0, 1024, 0x5000], [1, 45, 1024, 0x5000],
    [0, 45, 512, 0x5a00], [1, 294, 512, 0x5000], [0, 294, 512, 0x5c00],
    [1, 36, 513, 0x5000], [1, 65535, 1024, 0x5000], [0, 351, 512, 0xd000],
  ];
  const stage = assemble(`
        .org $BC00
        ldx #$FF
        txs
        lda $E261
        sta $4010
        lda #$55
        sta $5465
        ldy #0
next:
        phy
        ldx offset,y
        ldy #5
copy:   lda args+1,x
        sta $30,y
        dex
        dey
        bpl copy
        lda args+1,x
        sta $2D
        lda args,x
        tax
        jsr $E5C6
        ply
        txa
        sta $4000,y
        iny
        cpy #${calls.length - 1}
        bne check
        lda $C08B
        lda $C08B
check:  cpy #${calls.length}
        bne next
        bit $C010
        lda $D000
        sta $4011
        lda $C080
        lda $D000
        sta $4012
        lda #$FF
        sta $401F
stop:   bra stop
offset: .byte ${calls.map((_, i) => i * 8 + 6).join(",")}
args:
${calls.map(([op, block, count, buffer, unit = 4]) => `        .byte ${op},${unit}\n        .word ${buffer},${count},${block}`).join("\n")}`);
  rt.set(stage.bytes, 0x3000);
  const built = buildLoader({ name: "WIZ5", volBlocks: 707, rtBlock: 10, dirSig: vol.subarray(1024, 1050),
    writable: [[0, 1], [36, 46], [294, 296]], interp: { bytes: rt, diskBody: 0xe5c6, holes: [296] } });
  const tree = { WIZ5: { "WIZ50800.PRG": built.prg, "WIZ5.VOL": vol } };
  const opts = { sectorsPerCluster: 8, totalSectors: 600000, fragment: ["WIZ5.VOL"], reservedBits: ["WIZ5.VOL"] };
  const { vm } = await harness.boot({ sd: buildSparseFat32(tree, opts) });
  launch(vm, "WIZ5");
  vm.runCycles(18000000);
  assert.equal(vm.peek(0x401f), 0xff, "second stage finished");
  const read = (at, length) => Buffer.from(Array.from({ length }, (_, i) => vm.peek(at + i)));
  assert.deepEqual([...read(0x4000, calls.length)], [0, 0, 0, 8, 8, 9, 0, 16, 16, 0, 0, 0, 16, 16, 0]);
  const expected = (b, length = BLOCK) => vol.subarray(b * BLOCK, b * BLOCK + length);
  assert.deepEqual(read(0x5000, 1024), expected(351, 1024), "cross the FAT gap");
  assert.deepEqual(read(0x5400, 101), expected(352, 101));
  assert.equal(vm.peek(0x5465), 0x55);
  assert.deepEqual(read(0x5600, BLOCK), expected(706));
  assert.deepEqual(read(0x5a00, BLOCK), expected(45), "no part of an out-of-window write reached the card");
  assert.deepEqual(read(0x5c00, BLOCK), expected(351), "second save area round trip");
  assert.deepEqual([...read(0x4010, 3)], [rt[0x1261], expected(351)[0], rt[0]], "video table, bank 1, bank 2");
  vol[10 * BLOCK] ^= 1;
  const bad = await harness.boot({ sd: buildSparseFat32(tree) });
  launch(bad.vm, "WIZ5");
  bad.vm.runCycles(15000000);
  assert.match(bad.textScreen().join("\n"), /SYSTEM.INTERP UNEXPECTED/);
  console.log("PASS SYSTEM.INTERP: FAT runs, partial reads, holes, drive, protected writes, bank restore and bad runtime");
}

// Decode the visible 40-column display, including the games' own hi-res
// fonts. III stores each glyph bottom-up; IV and V store it top-down.
function reader(vm, volume, n) {
  const first = [null, null, null, 277, 36, 404][n]; // SYSTEM.CHARSET / 200.CHARSET
  const chars = new Map();
  for (let ch = 32; first && ch < 127; ch++) {
    const at = first * BLOCK + ch * 8;
    const glyph = Array.from(volume.subarray(at, at + 8), v => v & 127);
    chars.set((n === 3 ? glyph.reverse() : glyph).join(), String.fromCharCode(ch));
  }
  return () => harness.TEXT_SCANLINES.map(row => Array.from({ length: 40 }, (_, x) => {
    if (vm.textMode()) {
      const c = vm.peek(0x400 + row + x) & 127;
      return String.fromCharCode(c < 32 ? c + 64 : c);
    }
    const base = vm.gfxPage() ? 0x4000 : 0x2000;
    const pixels = Array.from({ length: 8 }, (_, i) => vm.peek(base + row + x + i * 1024) & 127);
    return chars.get(pixels.join()) ?? " ";
  }).join("").trimEnd()).join("\n");
}

async function play(tree, n, options) {
  const name = `WIZ${n}`, vol = tree[name][`${name}.VOL`];
  const { vm } = await harness.boot({ sd: buildSparseFat32(tree, options) });
  const screen = reader(vm, vol, n);
  const run = cycles => vm.runCycles(cycles);
  function until(text) {
    for (let i = 0; i < 120; i++) {
      run(1000000);
      if (screen().includes(text)) { run(1000000); return; }
    }
    assert.fail(`${name} did not reach "${text}" (PC $${vm.pc().toString(16)}):\n${screen()}`);
  }
  function type(keys, expected) {
    for (const ch of keys) {
      for (let i = 0; i < 100 && (vm.peek(0xc000) & 128); i++) run(100000);
      assert.equal(vm.peek(0xc000) & 128, 0, `${name} stopped accepting keys`);
      vm.keyDown(ch.charCodeAt(0));
      run(500000);
    }
    if (expected) until(expected);
  }
  function restart() {
    vm.resetSD();
    vm.reset();
    run(4000000);
    launch(vm, name);
  }
  launch(vm, name);
  if (n <= 3) {
    run(42000000);
    assert.ok(!vm.textMode(), `${name} title graphics`);
    type(n === 2 ? "\r" : " ", "S)TART GAME");
    type("S", "SCENARIO MASTER");
    type("\r", n === 3 ? "PLACE DUPLICATE" : "MASTER/DUPLICATE");
    type("\r", "G)ILGAMESH");
    // Use a live, in-castle character from these particular disks.
    const data = readDirectory(vol).files.find(f => f.name === "SCENARIO.DATA").first * BLOCK;
    const record = data + (vol[data + 100] * BLOCK) + (n === 2 ? 208 : 0);
    const who = String.fromCharCode(...vol.subarray(record + 1, record + 1 + vol[record]));
    if (n === 3) {
      type("E", "T)RAINING GROUNDS");
      type("T", "NAME >");
      type(who + "\r", "PASSWORD");
      type("\r", "R)ITE OF PASSAGE");
      type("R", "DECENDANT");
      type("\r", "SELECT ALIGNMENT");
      type("A", "R)ITE OF PASSAGE");
      type("L", "NAME >");
      type("\r", "G)ILGAMESH");
    }
    type("G", "A)DD");
    type("A", "WHO WILL JOIN");
    type(who + "\r", "ENTER PASSWORD");
    type("\r", `1 ${who}`);
    type(n === 3 ? "L" : "\r", "E)DGE OF TOWN");
    type("E", "M)AZE");
    type("M", "CAMP");
    type("L");
    run(24000000);
    assert.ok(!vm.textMode(), `${name} entered the hi-res maze`);
    if (n === 3) until("STAIRS GOING DOWN");
    console.log(`PASS ${name}: original title, scenario, party, camp and maze`);
  } else if (n === 4) {
    until("S)tart Game");
    type("S", "M)OVE SAVE GAMES");
    type("\r", "Play which Save Game");
    type("\r", "prison tomb");
    type("\r", "C)amp S)tatus");
    type("C", "WERDNA L");
    type("L", "C)amp S)tatus");
    type("Q", "Quit This Expedition");
    type("Y", "Save to which Save Game");
    type("1", "M)OVE SAVE GAMES");
    type("L", "3RIC 6502 OS");
    type("DIR\r", "<DIR> WIZ4");
    launch(vm, name);
    until("S)tart Game");
    type("S", "M)OVE SAVE GAMES");
    type("\r", "Play which Save Game");
    type("1", "C)amp S)tatus");
    assert.match(screen(), /WERDNA/);
    console.log("PASS WIZ4: new game, camp, save slot, Leave Game to DOS, BRUN and resume");
  } else {
    const training = () => {
      until("S)tart Game");
      type("S", "G)ILGAMESH");
      type("E", "T)RAINING");
      type("T", "C)REATE A CHARACTER");
    };
    training();
    type("C", "Enter a name");
    type("PORT\r", "Enter password");
    type("\r", "Choose race");
    type("A", "Choose alignment");
    type("A", "Bonus");
    type("++++++++++\r".repeat(4) + "\x1b", "Select class");
    type("A", "Keep this character");
    type("Y", "R)OSTER OF CHARACTERS");
    restart();
    training();
    type("R", "PORT ");
    assert.match(screen(), /G-FIG/);
    console.log("PASS WIZ5: castle, character creation, save and roster after reboot");
  }
  vm.delete();
}

if (process.env.WIZARDRY_DISKS) {
  const tree = buildSeries(process.env.WIZARDRY_DISKS);
  for (let n = 1; n <= 5; n++)
    await play(tree, n, n === 4 ? { sectorsPerCluster: 64, totalSectors: 4300000, fragment: ["WIZ4.VOL"] } : {});
  const { vm } = await harness.boot({ sd: buildSparseFat32(tree) });
  launch(vm, "WIZ4", "ANIM");
  vm.runCycles(68000000);
  assert.ok(!vm.textMode() && vm.sdReadCount() > 200);
  const frame = vm.renderFrame().slice();
  vm.runCycles(65000000);
  assert.notDeepEqual(vm.renderFrame(), frame);
  console.log("PASS IV side 6: standalone animation player advances");
} else {
  console.log("SKIP original games (set WIZARDRY_DISKS to the parent of wizardry_I through wizardry_V)");
}
