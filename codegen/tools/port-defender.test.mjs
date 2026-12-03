// node codegen/tools/port-defender.test.mjs
//
// Assembles the loader and checks the patch sites against a synthetic image.
// Set DEFENDER_DSK to the original disk to build the real PRG and, when
// web/badger6502.js is present, play it to the title, into a game, and move.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GAME_ORG, GAME_SIZE, GAME_SHA256, RES_ORG,
  gameImage, defenderFile, applyPatches, defenderPatches, buildResident, buildPrg, convert,
} from "./port-defender.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const hex = (n) => n.toString(16).toUpperCase();

{
  const resident = buildResident();
  assert.ok(resident.end <= 0xc000);
  assert.ok(resident.symbols.READKEY >= RES_ORG && resident.symbols.PACE > resident.symbols.READKEY);
  const image = new Uint8Array(GAME_SIZE);
  const patches = defenderPatches(resident.symbols);
  for (const p of patches) image.set(p.before, p.at - GAME_ORG);
  applyPatches(image, patches);
  for (const p of patches) {
    for (let i = 0; i < p.after.length; i++) assert.equal(image[p.at - GAME_ORG + i], p.after[i]);
  }
  assert.equal(image[0x6b39 - GAME_ORG], 0x00);
  assert.equal(image[0x793a - GAME_ORG], 0xea);
  assert.equal(image[0x465d - GAME_ORG], 0xea, "fire test leaves the compare flags");
  const bad = new Uint8Array(GAME_SIZE);
  for (const p of patches) bad.set(p.before, p.at - GAME_ORG);
  bad[0x4565 - GAME_ORG] ^= 0xff;
  assert.throws(() => applyPatches(bad, patches), /unexpected bytes at \$4565/);

  const planted = new Uint8Array(GAME_SIZE);
  for (const p of patches) planted.set(p.before, p.at - GAME_ORG);
  const { prg, loader } = buildPrg(planted);
  assert.equal(prg.length, loader.bytes.length + GAME_SIZE);
  assert.equal(prg[0], 0xd8, "loader starts with CLD");
  assert.ok(loader.gameSrc > 0x0800 && loader.gameSrc < GAME_ORG);
  assert.equal(loader.head + loader.tail, GAME_SIZE);
  const pace = prg.subarray(loader.bytes.length + (0x4565 - GAME_ORG), loader.bytes.length + (0x4568 - GAME_ORG));
  assert.equal(pace[0], 0x4c);
  assert.equal(pace[1] | (pace[2] << 8), resident.symbols.PACE);
  console.log(`PASS loader $${hex(loader.bytes.length)} bytes, resident $${hex(resident.bytes.length)} at $${hex(RES_ORG)}, image $${hex(loader.gameSrc)}`);
}

const dskPath = process.env.DEFENDER_DSK;
if (!dskPath) {
  console.log("skip disk play (set DEFENDER_DSK to the Defender disk)");
} else {
  const dsk = new Uint8Array(fs.readFileSync(dskPath));
  const file = defenderFile(dsk);
  const image = gameImage(file);
  assert.equal(image.length, GAME_SIZE);
  const crypto = await import("node:crypto");
  assert.equal(crypto.createHash("sha256").update(image).digest("hex"), GAME_SHA256);
  const prg = convert(dsk);

  const wasm = path.join(root, "web", "badger6502.js");
  if (!fs.existsSync(wasm)) {
    console.log("PASS disk image and PRG; skip play (web/badger6502.js not built)");
  } else {
    const harness = (await import("./harness.cjs")).default;
    const s = await harness.boot();
    const vm = s.vm;
    s.load(prg, 0x0800);
    vm.setPC(0x0800);

    const hit = (addr, budget) => {
      vm.addBreakpoint(addr);
      let used = 0;
      let ok = false;
      while (used < budget) {
        used += vm.runCycles(Math.min(200000, budget - used));
        if (vm.breakpointHit() && vm.pc() === addr) { ok = true; break; }
      }
      vm.removeBreakpoint(addr);
      return ok ? used : 0;
    };

    const started = hit(0x4000, 5_000_000);
    assert.ok(started, "loader did not reach $4000");
    assert.equal(vm.peek(0x4000), 0xad);
    assert.equal(vm.peek(0x4002), 0xc0);
    assert.equal(vm.peek(0x6b39), 0x00, "joystick mode starts off");
    assert.equal(vm.peek(0x793a), 0xea, "CLI patched");
    // Resident entry is readkey: it begins with LDA $C000.
    assert.equal(vm.peek(0xb800), 0xad);
    assert.equal(vm.peek(0xb801), 0x00);
    assert.equal(vm.peek(0xb802), 0xc0);

    vm.runCycles(1); // step off the breakpoint
    const title = hit(0x4088, 80_000_000);
    assert.ok(title, `title loop not reached (pc $${hex(vm.pc())})`);
    assert.equal(vm.textMode(), 0, "hi-res graphics");
    // $4088 starts by clearing the page. Pixels are up by the key poll.
    const drawnAt = hit(0x40c9, 40_000_000);
    assert.ok(drawnAt, `title was not drawn (pc $${hex(vm.pc())})`);
    let drawn = 0;
    for (let a = 0x2000; a < 0x4000; a += 17) drawn |= vm.peek(a);
    assert.ok(drawn !== 0, "hi-res page was drawn");

    // The attract screen polls at $40B0. Skip the arrival and the interval
    // that still includes the breakpoint stop.
    const marks = [];
    vm.addBreakpoint(0x40b0);
    let watched = 0;
    while (marks.length < 4 && watched < 8_000_000) {
      watched += vm.runCycles(8_000_000 - watched);
      if (!(vm.breakpointHit() && vm.pc() === 0x40b0)) break;
      marks.push(watched);
      vm.removeBreakpoint(0x40b0);
      vm.runCycles(1);
      vm.addBreakpoint(0x40b0);
    }
    vm.removeBreakpoint(0x40b0);
    const frame = marks[marks.length - 1] - marks[marks.length - 2];
    assert.equal(vm.peek(buildResident().symbols.HAVE_TIMER), 0x80, "the pace timer is running");
    // The attract poll is a short key check. Paced, one pass is a couple of
    // thousand cycles; a redraw or a stuck loop falls outside this.
    assert.ok(frame > 1000 && frame < 20000, `title poll ${frame} cycles`);

    vm.keyDown(0x0d);
    const playing = hit(0x4568, 40_000_000);
    assert.ok(playing, `return did not start a game (pc $${hex(vm.pc())})`);
    const y0 = vm.peek(0xc4);
    assert.equal(y0, 0x78, "ship starts mid-screen");

    vm.keyDown(0x41); // A, climb
    let climbed = false;
    for (let i = 0; i < 30; i++) {
      vm.run(80_000);
      if (vm.peek(0xc4) < y0) { climbed = true; break; }
    }
    assert.ok(climbed, `A did not climb ($C4 stayed $${hex(vm.peek(0xc4))})`);

    // Pad: face left and fire while the keyboard is idle.
    vm.poke(0xc000, 0);
    const SNES_B = 1 << 0;
    const SNES_LEFT = 1 << 6;
    vm.setGamepadState(0, SNES_B | SNES_LEFT);
    let faced = false;
    let fired = false;
    for (let i = 0; i < 40; i++) {
      vm.run(80_000);
      if (vm.peek(0xc5) === 0xff) faced = true;
      if (vm.peek(0xe0) === 0xc6 || vm.peek(0xe0) === 0x01) fired = true;
      if (faced && fired) break;
    }
    assert.ok(faced, `pad left did not face the ship ($C5=$${hex(vm.peek(0xc5))})`);
    assert.ok(fired, `pad B did not fire ($E0=$${hex(vm.peek(0xe0))})`);
    console.log(`PASS play: title poll ${frame}, A climbs $${hex(y0)} -> $${hex(vm.peek(0xc4))}, pad faces and fires`);
  }
}
