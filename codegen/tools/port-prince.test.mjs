// After web\build.ps1: node codegen\tools\port-prince.test.mjs
// PRINCE_DISK adds the owner's image. No game assets are test fixtures.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import { buildFolder, buildGlue, packProgram, FOLDER, PRG } from "./port-prince.mjs";

const FRAME = 0x218f;
const glue = buildGlue(300);
const r = glue.runtime.symbols;
const stopped = glue.loader.symbols.STOPPED;

async function boot(files, options = {}) {
  const s = await harness.boot({ sd: buildSparseFat32({ [FOLDER]: files }, options) });
  const vm = s.vm;
  const peek = a => vm.peekMapped(a);
  const bytes = (a, n) => Buffer.from(Array.from({ length: n }, (_, i) => peek(a + i)));
  function until(...addresses) {
    vm.clearBreakpoints();
    let cycles = vm.step();
    for (const pc of [...addresses, r.DISK_ERROR]) vm.addBreakpoint(pc);
    while (cycles < 60_000_000 && !vm.breakpointHit()) cycles += vm.run(200_000);
    if (!vm.breakpointHit() || !addresses.includes(vm.pc()))
      assert.fail(`expected ${addresses.map(a => a.toString(16))}, at $${vm.pc().toString(16)}: ${vm.drainOutput()}`);
    return cycles;
  }
  function brun() {
    vm.clearBreakpoints();
    for (const c of `CD ${FOLDER}\rBRUN ${PRG} 0800`) {
      vm.keyDown(c.charCodeAt(0));
      vm.run(c === "\r" ? 800_000 : 70_000);
    }
    vm.keyDown(13);
    until(0x0800);
    until(stopped, 0x9000);
    // The same PC as wait_key also occurs in the ROM's FAT32 implementation.
    if (vm.pc() !== stopped) until(r.WAIT_KEY);
  }
  brun();
  return { s, vm, peek, bytes, until, brun };
}

// Replace the proprietary program with a small client of its real $04xx
// gates. Use the last stage and a sprite beyond sector 255 of the file.
function synthetic() {
  const game = Buffer.alloc(65536), bank = Buffer.alloc(4096);
  const probe = assemble(`
        .org $2000
        jmp probe
        .org $6000
probe:
        lda #$A6
        sta $B0
        lda #14
        sta $03F4
        jsr $0460
        bit $C08B
        bit $C08B
        lda #2
        sta $12
        lda #$60
        sta $08
        lda #1
        sta $04
        jsr $D400
        ldy #2
        lda ($04),y
        sta $0200
        bit $C083
        bit $C083
        lda #14
        sta $B6F0
        lda $0200
        sta $B6F1
        jsr $04AB
        stz $B6F0
        stz $B6F1
        jsr $04AE
done:   bra done
  `);
  for (const { pc, bytes } of probe.listing) game.set(bytes, pc);
  game[0x20ad] = game[0x0ca0] = 0x60; // no game initializer or title song
  bank[0xfff] = 0xa5;
  const data = Buffer.alloc(300 * 512), save = Buffer.alloc(512);
  data.write("3RICPOP1");
  save.write("POPSAVE1");
  data.set(packProgram(game, bank, glue), 17 * 512);
  const level = (r.LEVEL + 13 * 7) * 512;
  data.set([21, 197], level);
  data[level + 1024] = 0x42;
  data[level + 1024 + 2303] = 0x79;
  data.set([1, 1, 0xeb], (r.ART + 21) * 512 + 394);
  return { files: { [PRG]: glue.prg, "PRINCE.DAT": data, "PRINCE.SAV": save }, done: probe.symbols.DONE };
}

assert.throws(() => buildFolder(Buffer.alloc(819200)), /IIc\+/);
const large = { sectorsPerCluster: 8, totalSectors: 1048576, reservedBits: ["PRINCE.DAT"] };
for (const options of [{}, large]) {
  const { files, done } = synthetic();
  const { vm, until, peek } = await boot(files, options);
  vm.keyDown(13);
  until(done);
  assert.deepEqual([peek(0xb700), peek(0xbfff)], [0x42, 0x79]);
  assert.equal(peek(0x0200), 0xeb, "sprite in the second half of a high sector");
  assert.deepEqual([peek(0xb6f0), peek(0xb6f1)], [14, 0xeb], "save read-back");
  assert.equal(peek(0xb0), 0xa6, "ROM sector calls must restore the game's zero page");
  vm.delete();
}
for (const failure of ["missing", "short", "wrong save", "fragmented"]) {
  const { files } = synthetic();
  if (failure === "missing") delete files["PRINCE.DAT"];
  if (failure === "short") files["PRINCE.DAT"] = files["PRINCE.DAT"].subarray(0, -1);
  if (failure === "wrong save") files["PRINCE.SAV"][0] = 0;
  const { vm, s } = await boot(files, failure === "fragmented" ? { fragment: ["PRINCE.DAT"] } : {});
  assert.equal(vm.pc(), stopped);
  assert.match(s.textScreen().join("\n"), failure === "fragmented" ? /CONTIGUOUS/ : /CHECK PRINCE/);
  vm.delete();
}
console.log("PASS Prince: DOS loader, two FAT layouts, stage, sprite, save and card refusals");

if (process.env.PRINCE_DISK) {
  const image = fs.readFileSync(process.env.PRINCE_DISK);
  const files = buildFolder(image);
  const { vm, until, peek, bytes, brun } = await boot(files);
  // Reference frames from the two-bank original. Exclude only HGR screen holes.
  function screenHash() {
    const hash = createHash("sha256");
    for (let a = 0x4000; a < 0x6000; a += 128) hash.update(bytes(a, 120));
    return hash.digest("hex");
  }
  assert.equal(vm.pc(), r.WAIT_KEY);
  vm.enableAudio(22050);
  let audible = 0;
  for (let i = 0; i < 400 && peek(r.PLAYING); i++) {
    until(r.WAIT_KEY);
    if (vm.drainAudio().some(sample => sample > 0.03)) audible++;
  }
  assert.ok(audible > 100 && !peek(r.PLAYING), "title cue should sound, then finish");
  vm.setGamepadState(1, 8);
  until(FRAME);
  vm.setGamepadState(1, 0);
  assert.equal(screenHash(), "e9a1b17e66258c0437804f576e6f66209be1b82bb8a7e8e174ca333fe196acb2");
  for (let i = 0; i < 128; i++) {
    if (i === 18) assert.equal(screenHash(), "0ebf45e52cc2ad9bd6cf915e1a2fd030e9b0d9aed0e68b0a6c8f4ce3fca5439b");
    if (i === 19) vm.setGamepadState(1, 128);
    if (i === 90) vm.setGamepadState(1, 64);
    until(FRAME);
  }
  vm.setGamepadState(1, 0);
  assert.deepEqual([peek(0xcb), peek(0xce)], [2, 2], "through the loose floor, down one life");
  vm.keyDown(1); // Ctrl-A
  until(FRAME);
  assert.equal(peek(0xcb), 1);
  for (let i = 0; i < 55; i++) until(FRAME);
  let cycles = 0;
  for (let i = 0; i < 48; i++) cycles += until(FRAME);
  assert.ok(Math.abs(cycles / 48 - 130200) < 1500, `warm frame cost: ${cycles / 48}`);
  const x = peek(0x51);
  vm.keyDown(76); // L
  for (let i = 0; i < 8; i++) until(FRAME);
  assert.ok(peek(0x51) > x);
  // Use the release's own early-level command, not a RAM edit.
  for (const n of [2, 3]) {
    for (const c of "SKIP") { vm.keyDown(c.charCodeAt(0)); until(FRAME); }
    assert.equal(peek(0x03f4), n);
  }
  vm.keyDown(7); // Ctrl-G
  until(r.SAVE);
  const record = bytes(0xb6f0, 16);
  until(FRAME);
  vm.keyDown(81); // Q
  until(r.QUIT);
  vm.clearBreakpoints();
  vm.run(3_000_000);
  assert.match(vm.drainOutput(), /3RIC 6502 OS[^>]*>$/);
  brun();
  vm.keyDown(12); // Ctrl-L
  until(FRAME);
  assert.equal(peek(0x03f4), 3);
  assert.deepEqual(bytes(0xb6f0, 16), record);
  vm.delete();
  console.log("PASS Prince disk: title PCM, exact opening and landing, pad, clock, keyboard, level change, save/BRUN/resume");

  // Stage a separate final-level save and play to the ending with pad 1.
  const save = Buffer.from(files["PRINCE.SAV"]);
  save.set([14, 4], 16);
  const last = await boot({ ...files, "PRINCE.SAV": save }, large);
  last.vm.keyDown(12);
  for (let i = 0; i < 260; i++) {
    last.until(FRAME, r.STORY);
    if (last.vm.pc() === r.STORY) break;
    if (i === 21) last.vm.setGamepadState(0, 128);
    if (i === 44) last.vm.setGamepadState(0, 64);
  }
  assert.deepEqual([last.peek(0x03f4), last.peek(0xcb)], [14, 5]);
  last.vm.setGamepadState(0, 0);
  last.until(r.VICTORY);
  last.until(r.END_WAIT);
  last.vm.keyDown(13);
  last.until(r.WAIT_KEY);
  last.vm.delete();
  console.log("PASS Prince disk: staged last level, palace gates, reunion, closing card and title");
}
