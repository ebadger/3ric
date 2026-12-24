// After web/build.ps1: node codegen/tools/port-risk32.test.mjs
// Set RISK_DSK to also play the owner-supplied v1.4 disk.
import assert from "node:assert/strict";
import fs from "node:fs";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import { buildFolder, buildGlue, PRG } from "./port-risk32.mjs";

function type(vm, keys) {
  for (const c of keys) {
    vm.keyDown(c.charCodeAt(0));
    vm.runCycles(150_000);
  }
}

function launch(vm) {
  type(vm, "CD RISK32\r");
  vm.runCycles(1_000_000);
  type(vm, "BRUN RISK0800.PRG 0800\r");
}

const { files, shim } = buildGlue();
assert.throws(() => buildFolder(Buffer.alloc(143360)), /different image/);

// Load the last three overlay blocks over the BRUN image, save them in
// the last free slot, replace them with zeros and read them back.
const stub = assemble(`
        .org $2000
        lda #$A5
        sta $D370
        sta $B8
        lda #209
        jsr load
        lda #1
        sta $BCFF
        lda #$C6
        sta $BD00
        jsr ${shim.SAVE_GAME}
        lda #8
        jsr load
        lda #$FF
        sta $BCC0
        lda #$39
        sta $BCD5
        jsr ${shim.SAVE_CONFIG}
        stz $BCD5
        jsr ${shim.LOAD_CONFIG}
        jsr ${shim.RESTORE_GAME}
        jsr ${shim.DELETE_GAME}
        jsr ${shim.READ_INDEX}
done:   bra done
load:   sta $B588
        lda #8
        sta $B587
        lda #3
        sta $24
        jmp ${shim.LOAD_RUN}
`);
files[PRG][0x1f00 - 0x800] = 0x60; // synthetic Y: RTS
files[PRG].set(stub.bytes, stub.org - 0x800);
const tail = files["RISK.BIN"].subarray(-1536);
for (let i = 0; i < tail.length; i++) tail[i] = (i * 13 + (i >> 8)) & 255;
const saves = files["SAVES.BIN"];
for (let i = 0; i < 31; i++) saves.set([2, 65 + (i >> 4), 65 + (i & 15)], 512 + 16 * i);
for (let i = 95; i < 98; i++) saves.fill(i, i * 512, (i + 1) * 512);

for (const options of [{}, { sectorsPerCluster: 8, totalSectors: 600000 },
                       { sectorsPerCluster: 64, totalSectors: 4300000 }]) {
  const names = ["RISK.BIN", "SAVES.BIN"];
  const sd = Buffer.from(buildSparseFat32({ RISK32: files }, { ...options, fragment: names, reservedBits: names }));
  const { vm } = await harness.boot({ sd });
  launch(vm);
  // A round-trip alone could pass with a consistently wrong sector map.
  // Compare every actual ROM write LBA with the original SDSP records.
  const expected = [95, 96, 97, 1, 0, 1].map((n) => {
    const offset = sd.indexOf(saves.subarray(n * 512, (n + 1) * 512));
    assert.ok(offset >= 20 && (offset - 20) % 516 === 0);
    return sd.readUInt32LE(offset - 4);
  });
  vm.addMappedBreakpoint(0xe21c, vm.memoryMapping(0xe21c));
  vm.addBreakpoint(stub.symbols.DONE);
  for (const lba of expected) {
    vm.runCycles(25_000_000);
    assert.equal(vm.pc(), 0xe21c, "sd_writesector");
    assert.equal(Buffer.from([0, 1, 2, 3].map((i) => vm.peek(0xb0 + i))).readUInt32LE(), lba);
    vm.step();
  }
  vm.runCycles(3_000_000);
  assert.equal(vm.pc(), stub.symbols.DONE);
  assert.deepEqual(Buffer.from(Array.from(tail, (_, i) => vm.peek(0x800 + i))), tail);
  assert.equal(vm.peek(0xb8), 0xa5, "random state survived SD calls");
  assert.equal(vm.peekMapped(0xd370), 0xa5, "the map code was not used as ProDOS status");
  assert.equal(vm.peek(0xbcd5), 0x39, "last configuration byte reloaded");
  assert.equal(vm.peek(0xc9f0), 0, "deleted slot 31");
  assert.equal(vm.peek(0xc9e0), 2, "kept slot 30");
  vm.delete();
  console.log(`PASS overlay and save I/O: fragmented files, ${options.sectorsPerCluster ?? 1}-sector clusters`);
}

const card = (changes) => Buffer.from(buildSparseFat32({ RISK32: { ...files, ...changes } }));
async function refused(message, sd, beforeLaunch) {
  const s = await harness.boot({ sd });
  if (beforeLaunch) beforeLaunch(s.vm);
  s.vm.addBreakpoint(0x2000);
  s.vm.addBreakpoint(0xe21c);
  launch(s.vm);
  s.vm.runCycles(20_000_000);
  assert.ok(!s.vm.breakpointHit(), "must neither launch the game nor write the card");
  assert.ok(s.textScreen().join("\n").includes(message), s.textScreen().join("\n"));
  s.vm.delete();
}
await refused("RISK.BIN MISSING", buildSparseFat32({ RISK32: { [PRG]: files[PRG] } }));
await refused("RISK.BIN MISSING", card({ "RISK.BIN": Buffer.alloc(files["RISK.BIN"].length) }));
await refused("SAVES.BIN MISSING", card({ "SAVES.BIN": saves.subarray(0, -1) }));
const badIndex = Buffer.from(saves);
badIndex[512 + 31 * 16] = 16;
await refused("SAVES.BIN MISSING", card({ "SAVES.BIN": badIndex }));
const readOnly = card();
const saveEntry = readOnly.indexOf("SAVES   BIN ");
assert.ok(saveEntry > 0);
readOnly[saveEntry + 11] |= 1;
await refused("SAVES.BIN MISSING", readOnly);
const outside = card();
outside.writeUInt16LE(0x0200, saveEntry + 20);
await refused("SAVES.BIN MISSING", outside);
// Even a matching header and exact chain length must not let a cross-linked
// save write through to the overlays. This fixture has one sector per cluster.
const shared = Buffer.from(files["RISK.BIN"]);
const suffix = shared.length - saves.length;
shared.set(saves, suffix);
const crossed = card({ "RISK.BIN": shared });
const first = crossed.readUInt16LE(crossed.indexOf("RISK    BIN ") + 26);
crossed.writeUInt16LE(first + suffix / 512, saveEntry + 26);
await refused("SAVES.BIN MISSING", crossed);
await refused("NEEDS THE 3RIC ROM", card(), (vm) => vm.poke(0xe244, vm.peek(0xe244) ^ 1));
console.log("PASS refusals: wrong disk, missing/incorrect overlays, invalid or read-only saves, different ROM");

if (process.env.RISK_DSK) {
  const game = buildFolder(fs.readFileSync(process.env.RISK_DSK));
  const s = await harness.boot({ sd: buildSparseFat32({ RISK32: game }) });
  const { vm } = s;
  function title() {
    launch(vm);
    vm.addBreakpoint(0xb40c);
    vm.runCycles(60_000_000);
    assert.equal(vm.pc(), 0xb40c, "intro finished");
    assert.equal(vm.textMode(), 0);
    assert.equal(vm.lores(), 0);
    vm.clearBreakpoints();
    type(vm, " ");
  }
  function expect(text, budget = 15_000_000) {
    let screen;
    for (let t = 0; t < budget; t += 200_000) {
      vm.runCycles(200_000);
      screen = s.textScreen().slice(vm.textMode() ? 0 : 20).join("\n");
      if (screen.includes(text)) return;
    }
    assert.fail(`expected ${text} at $${vm.pc().toString(16)}:\n${screen}`);
  }
  const board = () => Array.from({ length: 42 * 3 }, (_, i) => vm.peek(0xc00 + i));
  title();
  expect("INPUT DEVICE: KEYBOARD");
  type(vm, "\r");
  expect("CREATE GAME");
  type(vm, "\r");
  expect("LEVEL OF DIFFICULTY");
  type(vm, "\r");
  expect("NUMBER OF PLAYERS");
  type(vm, "2\rFOX\rCOMPUTER\r");
  expect("FOX, CHOOSE YOUR COLOR");
  vm.runCycles(1_000_000);
  type(vm, "\r");
  expect("CHOOSE A COLOR FOR COMPUTER");
  vm.runCycles(1_000_000);
  type(vm, "\r");
  expect("ROLL TO SEE");
  type(vm, "N");
  expect("DISTRIBUTE TERRITORIES");
  type(vm, "Y");
  expect("FORTIFY TERRITORIES AT RANDOM", 50_000_000);
  type(vm, "Y");
  expect("WHICH TERRITORY DO YOU WISH TO FORTIFY", 60_000_000);
  const saved = board();
  assert.equal(saved.slice(0, 42).filter((owner) => owner === 1).length, 21);
  assert.equal(vm.peek(0xd67), 2, "computer player");
  type(vm, "F");
  expect("QUIT TO 3RIC DOS");
  type(vm, "1\r");
  expect("SAVE GAME:");
  type(vm, "FIRST\r");
  expect("SAVE CONFIGURATION");
  type(vm, "7\r");
  vm.runCycles(1_000_000);
  type(vm, "6\r");
  expect("QUIT TO 3RIC DOS?");
  type(vm, "Y");
  expect("3RIC 6502 OS/3");
  vm.runCycles(1_000_000);
  title();
  expect("CREATE GAME"); // saved configuration skips setup
  type(vm, "\x0b\r");
  expect("RESTORE GAME:");
  assert.match(s.textScreen()[4], /FIRST/);
  type(vm, "FIRST\r");
  expect("WHICH TERRITORY DO YOU WISH TO FORTIFY");
  assert.deepEqual(board(), saved, "all owners and army counts restored after BRUN");
  type(vm, "\x06");
  expect("DELETE FILE");
  type(vm, "3\r");
  expect("DELETE FILE:");
  type(vm, "FIRST\r");
  vm.runCycles(1_500_000);
  assert.doesNotMatch(s.textScreen()[4], /FIRST/);
  vm.delete();
  console.log("PASS Risk v1.4: play vs COMPUTER, save, configure, quit to DOS, BRUN, restore and delete");
}
