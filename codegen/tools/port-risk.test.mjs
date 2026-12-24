// Run after web/build.ps1. Set RISK_DSK for the original game's keyboard path.
import assert from "node:assert/strict";
import fs from "node:fs";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { blankSaves, buildFolder, buildLoader } from "./port-risk.mjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";

const read = (vm, addr, n) => Buffer.from(Array.from({ length: n }, (_, i) => vm.peekMapped(addr + i)));
function type(vm, text, cycles = 150000) {
  for (const c of text) {
    vm.keyDown(c.charCodeAt(0));
    vm.runCycles(cycles);
  }
}
function launch(vm) {
  type(vm, "CD RISK\r");
  vm.runCycles(1000000);
  type(vm, "BRUN RISK0800.PRG 0800\r");
}
function until(vm, pc) {
  if (vm.pc() === pc) vm.step();
  vm.addBreakpoint(pc);
  vm.runCycles(25000000);
  vm.clearBreakpoints();
  assert.equal(vm.pc(), pc, `expected $${pc.toString(16)}, at $${vm.pc().toString(16)}: ${vm.drainOutput()}`);
}

// A synthetic RISK.SYSTEM loops over one inline MLI call. Only the command
// and parameters change between requests; the ROM loads the entire port.
const stub = assemble(`
        .org $2000
        cli
        bit $C083
        bit $C083
        lda #$5A
        sta $D370
        bit $C08B
        bit $C08B
        lda #$42
        sta $B8
        ldx #$A1
        ldy #$B2
call:   jsr $BF00
verb:   .byte 0
        .word $2300
        jmp call
`);
const prg = buildLoader();
function synthetic() {
  const game = Buffer.alloc(212 * 512);
  game.write("RISK3RIC14");
  game.set(assemble(".org $1E00\nlda #$A5\nsta $40\nrts").bytes, 512);
  game.set(stub.bytes, 2 * 512);
  game[211 * 512] = 0x5c;
  game[game.length - 1] = 0xc5;
  const saves = blankSaves();
  for (let i = 0; i < 31; i++) saves.write(`\x03N${String(i).padStart(2, "0")}`, 512 + i * 16);
  return { "RISK0800.PRG": prg, "RISK.BIN": game, "SAVES.DAT": saves };
}

assert.throws(() => buildFolder(Buffer.alloc(143360)), /Risk v1\.4/);
for (const [sectorsPerCluster, totalSectors] of [[1, 131072], [8, 600000], [64, 4300000]]) {
  const files = ["RISK.BIN", "SAVES.DAT"];
  const sd = buildSparseFat32({ RISK: synthetic() }, {
    sectorsPerCluster, totalSectors, fragment: files, reservedBits: files,
  });
  const { vm } = await harness.boot({ sd });
  launch(vm);
  until(vm, 0x0800);
  vm.runCycles(50);
  for (const via of [0xc400, 0xc480]) {
    vm.writeBus(via + 14, 0xc0);
    vm.writeBus(via + 4, 4);
    vm.writeBus(via + 5, 0);
  }
  vm.runCycles(30);
  assert.ok(vm.irqAsserted(), "Mockingboard interrupt pending during load");
  until(vm, stub.symbols.CALL);
  assert.equal(vm.irqAsserted(), false, "no pending IRQ after the game's CLI");
  assert.equal(vm.readBus(0xc102) & 2, 2, "serial receiver IRQ disabled");
  assert.equal(vm.peek(0x40), 0xa5, "Y ran before RISK.SYSTEM");
  vm.writeBus(0xc40e, 0xc0); // re-enable the expired T1 during play
  assert.ok(vm.irqAsserted());
  vm.step();
  until(vm, stub.symbols.CALL);
  assert.equal(vm.status() & 4, 4, "stray IRQ masked on return to game");
  vm.writeBus(0xc40e, 0x7f);

  function mli(cmd, params, error = 0) {
    vm.poke(stub.symbols.VERB, cmd);
    params.forEach((v, i) => vm.poke(0x2300 + i, v));
    until(vm, stub.symbols.CALL);
    assert.equal(vm.regA(), error, `MLI $${cmd.toString(16)}`);
    assert.equal(vm.status() & 1, Number(error !== 0));
    assert.deepEqual([vm.regX(), vm.regY(), vm.peek(0xb8)], [0xa1, 0xb2, 0x42]);
  }
  const block = [3, 0x60, 0, 0x30, 211, 0];
  mli(0x80, block);
  assert.deepEqual([vm.peek(0x3000), vm.peek(0x31ff)], [0x5c, 0xc5]);
  assert.equal(vm.peekMapped(0xd370), 1);
  vm.readBus(0xc083);
  vm.readBus(0xc083);
  assert.equal(vm.peekMapped(0xd370), 0x5a, "bank 2 graphics survived");
  mli(0x80, [3, 0x60, 0, 0x30, 212, 0], 0x27);
  mli(0x81, block, 1);

  function path(name) {
    vm.poke(0x2400, name.length);
    for (let i = 0; i < name.length; i++) vm.poke(0x2401 + i, name.charCodeAt(i));
  }
  const open = [3, 0, 0x24, 0, 0xb0, 0], close = [1, 1], data = [4, 1, 0, 8, 0, 6, 0, 0];
  path("/R/SAVED/LAST");
  mli(0xc0, [7, 0, 0x24]);
  mli(0xc8, open);
  assert.equal(vm.peek(0x2305), 1);
  const state = Buffer.from(Array.from({ length: 1536 }, (_, i) => (i * 7 + (i >> 8)) & 255));
  state.forEach((b, i) => vm.poke(0x0800 + i, b));
  mli(0xcb, data);
  mli(0xcc, close);
  path("/R/SAVED/FULL");
  mli(0xc0, [7, 0, 0x24], 0x48);
  path("/R/SAVED");
  mli(0xc8, open);
  mli(0xca, [4, 1, 0, 0x90, 0xff, 0xff, 0, 0]);
  mli(0xcc, close);
  assert.equal(vm.peek(0x9025), 32);
  assert.equal(read(vm, 0x9404 + 6 * 39 + 1, 4).toString(), "LAST", "third directory block");
  path("/R/SAVED/LAST");
  mli(0xc8, open);
  state.forEach((_, i) => vm.poke(0x0800 + i, 0));
  mli(0xca, data);
  assert.deepEqual(read(vm, 0x0800, 1536), state, "last three sectors read back");
  mli(0xcc, close);
  mli(0xc1, [1, 0, 0x24]);
  mli(0xc8, open, 0x46);

  // An aborted creation must not republish the deleted slot under a new
  // name when the next save flushes the directory.
  path("/R/SAVED/BROKEN");
  mli(0xc0, [7, 0, 0x24]);
  mli(0xc8, open);
  mli(0xcb, [4, 1, 0, 8, 0, 5, 0, 0], 0x27);
  mli(0xca, data, 0x27);
  mli(0xcc, close);
  path("/R/SAVED/NEXT");
  mli(0xc0, [7, 0, 0x24]);
  mli(0xc8, open);
  mli(0xcb, data);
  mli(0xcc, close);
  vm.reset();
  vm.runCycles(3000000);
  launch(vm);
  until(vm, stub.symbols.CALL);
  path("/R/SAVED/BROKEN");
  mli(0xc8, open, 0x46);
  path("/R/SAVED/NEXT");
  mli(0xc8, open);
  // A software break must reach BREAK with its original B bit and PC,
  // not the hardware IRQ dispatch through Risk's restart vector.
  for (let a = 0x36; a <= 0x39; a++) vm.poke(a, 0); // Y clears CSW and KSW
  vm.poke(stub.symbols.CALL, 0);
  vm.addBreakpoint(0xfa8f);
  until(vm, 0xfa92);
  const frame = 0x0101 + vm.sp();
  assert.ok(vm.peek(frame) & 0x10);
  assert.equal(read(vm, frame + 1, 2).readUInt16LE(), stub.symbols.CALL + 2);
  until(vm, 0xfd1b);
  assert.equal(vm.textMode(), 1);
  assert.match(read(vm, 0x480, 40).map((b) => b & 127).toString(), /A=00 X=A1 Y=B2/);
  vm.delete();
  console.log(`PASS Risk: blocks, banks and last save slot, fragmented ${sectorsPerCluster * 512}-byte clusters`);
}

async function refusal(files, expected, changeCard, beforeLaunch) {
  const sd = Buffer.from(buildSparseFat32({ RISK: files }));
  if (changeCard) {
    const entry = sd.indexOf("SAVES   DAT "); // 11-byte name + archive attribute
    assert.ok(entry > 0);
    changeCard(sd, entry);
  }
  const session = await harness.boot({ sd });
  const { vm } = session;
  if (beforeLaunch) beforeLaunch(vm);
  launch(vm);
  vm.runCycles(14000000);
  assert.match(vm.drainOutput() + session.textScreen().join("\n"), expected);
  assert.notEqual(vm.peek(0x40), 0xa5, "must not launch the game");
  vm.delete();
}
const wrongGame = synthetic(), badNames = synthetic();
wrongGame["RISK.BIN"][0] ^= 1;
badNames["SAVES.DAT"][512] = 16;
await refusal({ "RISK0800.PRG": prg }, /RISK\.BIN MISSING OR INVALID/);
await refusal(wrongGame, /RISK\.BIN MISSING OR INVALID/);
await refusal(badNames, /CHECK SAVES/);
await refusal(synthetic(), /CHECK SAVES/, (sd, e) => sd[e + 11] |= 1); // read-only
await refusal(synthetic(), /CHECK SAVES/, (sd, e) => sd[e + 28] = 1); // wrong byte length
await refusal(synthetic(), /CHECK SAVES/, (sd, e) => sd[e + 26]++); // chain one cluster short
await refusal(synthetic(), /CHECK SAVES/, (sd, e) => sd[e + 21] = 1); // past the FAT
await refusal(synthetic(), /CHECK SAVES/, (sd, e) => {
  // End the FAT32 volume just before the last save sector. The FAT still
  // contains its EOC entry, but the cluster is now in the FAT's padding.
  const boot = sd.indexOf("MSWIN4.1") - 3;
  assert.ok(boot > 0);
  const data = sd.readUInt16LE(boot + 14) + sd[boot + 16] * sd.readUInt32LE(boot + 36);
  const lastCluster = sd.readUInt16LE(e + 26) + 97;
  sd.writeUInt32LE(data + lastCluster - 2, boot + 32);
});
const shared = synthetic();
// Give the game's last 98 blocks valid save metadata. Even the right tag
// and chain length must not authorize a write into RISK.BIN.
shared["RISK.BIN"].set(shared["SAVES.DAT"], 114 * 512);
await refusal(shared, /CHECK SAVES/, (sd, e) => {
  const game = sd.indexOf("RISK    BIN ");
  assert.ok(game > 0);
  sd.writeUInt16LE(sd.readUInt16LE(game + 26) + 114, e + 26);
});
await refusal(synthetic(), /NEEDS THE 3RIC ROM/, null, (vm) => vm.poke(0xe20a, vm.peek(0xe20a) ^ 1));
console.log("PASS Risk: wrong disk, ROM and invalid card files refused");

if (process.env.RISK_DSK) {
  const files = buildFolder(fs.readFileSync(process.env.RISK_DSK));
  const { vm } = await harness.boot({ sd: buildSparseFat32({ RISK: files }) });
  const menu = 0x5cc2, map = 0x6f38, input = 0x603b;
  function line(row) {
    const bytes = read(vm, 0x400 + harness.TEXT_SCANLINES[row], 40);
    return bytes.map((v) => v < 32 ? v + 64 : v & 127).toString("ascii");
  }
  function enter(next) {
    vm.keyDown(13);
    until(vm, next);
  }
  function title() {
    launch(vm);
    until(vm, 0x61f4);
    vm.runCycles(1500000);
    assert.equal(vm.textMode(), 0);
    assert.ok(new Set(read(vm, 0x2000, 8192)).size > 10, "hi-res title");
    enter(menu);
  }
  title();
  assert.match(line(1), /RISK +CONFIGURATION/);
  enter(menu);
  assert.match(line(22), /START GAME/);
  vm.writeBus(0xc40e, 0xc0);
  vm.writeBus(0xc404, 4);
  vm.writeBus(0xc405, 0);
  vm.runCycles(10000);
  assert.ok(vm.irqAsserted() && (vm.status() & 4), "menu with ROM selected masks IRQ");
  vm.writeBus(0xc40e, 0x7f);
  enter(menu);
  assert.match(line(1), /RISK GAME OPTIONS/);
  enter(0x7058);
  type(vm, "2\rA\rB\r", 240000);
  vm.runCycles(1000000);
  type(vm, "\r\r", 1500000); // colors
  type(vm, "NN", 1000000);   // no roll, choose territories manually
  assert.match(line(21), /A, PICK A TERRITORY/);
  type(vm, "\x08".repeat(12) + "\r", 180000);
  until(vm, map);
  assert.match(line(21), /B, PICK A TERRITORY/);
  const world = read(vm, 0x0c00, 84);
  assert.equal(world[40], 1, "A owns the selected territory");
  assert.equal(world[42 + 40], 1, "one army placed");

  vm.keyDown(6);              // Ctrl-F
  until(vm, menu);
  assert.match(line(16), /FORMAT DISABLED/);
  type(vm, "6");
  enter(menu);
  assert.match(line(1), /FILE +MANAGEMENT/);
  type(vm, "1");
  enter(input);
  type(vm, "TEST");
  enter(menu);
  type(vm, "7");             // save configuration
  enter(menu);
  enter(map);                // Done
  type(vm, "\x11", 3000000); // Ctrl-Q
  assert.match(vm.drainOutput(), /3RIC 6502 OS[\s\S]*>/);
  assert.equal(vm.peek(0x0c28), 0, "quit cleared the board");
  title();
  assert.match(line(22), /START GAME/, "saved configuration skipped setup");
  type(vm, "\x0b");          // Up: Restore Game
  enter(input);
  assert.match(line(4), /TEST/);
  type(vm, "TEST");
  enter(map);
  assert.match(line(21), /B, PICK A TERRITORY/);
  assert.deepEqual(read(vm, 0x0c00, 84), world, "ownership and armies survived a DOS relaunch");
  vm.delete();
  console.log("PASS Risk v1.4: title, two-player claim, save, configuration, quit and restore");
}
