// After web/build.ps1. Set MERLIN_DISK to the owner's ProDOS Disk 1 for
// the actual editor, assembler, and standalone DOS BRUN round trip.
import assert from "node:assert/strict";
import fs from "node:fs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import { buildGlue, convert, demo, launch } from "./port-merlin.mjs";

const { prg, symbols } = buildGlue();
const merlinText = text => Buffer.from(text, "ascii").map(c => c | 0x80);
const program = " XC\r ORG $0800\r BRA START\r NOP\rSTART LDA #$CF\r JSR $FDED\r LDA #$CB\r JSR $FDED\r RTS\r";
const expected = Buffer.from("8001eaa9cf20edfda9cb20edfd60", "hex");

async function machine(files, options) {
  const session = await harness.boot({ sd: buildSparseFat32({ MERLIN: files }, options) });
  const { vm } = session;
  const screen = () => session.textScreen().join("\n");
  const read = (addr, n) => Buffer.from(Array.from({ length: n }, (_, i) => vm.peek(addr + i)));
  function run(cycles) {
    while (cycles > 0) {
      const n = vm.runCycles(Math.min(cycles, 100000));
      if (vm.breakpointHit()) return;
      assert.ok(n > 0, `stopped at $${vm.pc().toString(16)}`);
      cycles -= n;
    }
  }
  function type(keys, cycles = 300000) {
    for (const ch of keys) {
      vm.keyDown(ch.charCodeAt(0));
      run(150000);
    }
    run(cycles);
    return screen();
  }
  const open = () => assert.match(type(`BRUN ${launch} 0800\r`, 22000000), /MERLIN-8 V2\.58[\s\S]*COMMAND:/);
  assert.match(type("CD MERLIN\r", 2000000), /OK/);
  return { vm, read, run, type, open };
}

// Root files only: ignore subdirectories but never apply a patch to an
// unknown version. ProDOS-order seedling plus a subdirectory entry.
const disk = Buffer.alloc(143360);
const root = disk.subarray(1024);
root[4] = 0xf1;
root[5] = 65;
root[0x23] = 39;
root[0x24] = 13;
root[0x27] = 6;
root[43] = 0xd1;
root[44] = 66;
root[82] = 0x1d;
root.write("MERLIN.SYSTEM", 83);
root[82 + 17] = 8;
root[82 + 21] = 32;
assert.throws(() => convert(disk), /expected Merlin-8 v2.58/);

// Exercise the real guest file services independently of the owner disk.
// Seed only the editor's text and end pointer. Stop at the entry to the
// omitted editor after loading, rather than simulating Merlin itself.
for (const options of [{}, { sectorsPerCluster: 64, totalSectors: 4300000 }]) {
  // On the 512-byte fixture only cluster 127 is left in the first
  // FAT sector. The new two-cluster chain must start in the next one.
  const guard = Buffer.alloc(85 * 512, 0x5a);
  const { vm, type, open, read } = await machine({
    [launch]: prg, "KEEP.S": guard, "BAD.S": Buffer.from("not Merlin"), "DEMO.S": demo,
  }, options);
  open();
  assert.match(type("R"), /USE ASM THEN Q/);
  assert.match(type(" SNOPE\r", 3000000), /EMPTY SOURCE/);
  const source = merlinText("* COMMENT\r".repeat(51) + " A\r");
  vm.loadData(0x4001, source);
  vm.poke(0x0e, (0x4001 + source.length) & 255);
  vm.poke(0x0f, (0x4001 + source.length) >> 8);
  assert.match(type(" SKEEP\r", 3000000), /NAME IN USE/);
  assert.match(type(" S123456789"), /USE 1-8/);
  assert.match(type(" LNONE\r", 3000000), /SOURCE NOT FOUND/);
  assert.match(type(" LBAD\r", 3000000), /INVALID OR TOO LARGE/);
  assert.match(type(" LDEMO\r", 3000000), /REPLACE CURRENT SOURCE/);
  assert.match(type("N"), /COMMAND:/);
  assert.deepEqual(read(0x4001, source.length), source);
  assert.match(type("Ssource\r", 6000000), /SAVED/);
  type(" QY", 1000000);
  assert.match(type("DIR\r", 3000000), /SOURCE +S +\$00000201/);
  type("BLOAD KEEP.S 0800\r", 42000000);
  assert.deepEqual(read(0x800, guard.length), guard);
  vm.loadData(0x4001, Buffer.alloc(source.length));
  open();
  vm.addBreakpoint(0xe2f8);
  type("LSOURCE\r", 5000000);
  assert.equal(vm.pc(), 0xe2f8);
  assert.deepEqual(read(0x4001, source.length + 1), Buffer.concat([source, Buffer.of(255)]));
  assert.equal(read(0x0e, 2).readUInt16LE(), 0x4001 + source.length);
  vm.delete();
  console.log(`PASS EXEC saves and reloads 513 bytes, ${options.sectorsPerCluster ?? 1} sector(s)/cluster`);
}

{
  const files = { [launch]: prg };
  for (let i = 0; i < 12; i++) files[`TEST${i}`] = Buffer.of(i);
  const { vm, type, open } = await machine(files);
  open();
  const line = merlinText(" RTS\r");
  vm.loadData(0x4001, line);
  vm.poke(0x0e, 1 + line.length);
  assert.match(type("SLAST\r", 4000000), /SAVED/);
  assert.match(type(" SEXTRA\r", 4000000), /NO SPACE/);
  type(" QY", 1000000);
  assert.match(type("DIR\r", 4000000), /LAST +S +\$00000005/);
  vm.delete();
  console.log("PASS final directory slot and full-directory refusal");
}

// The WASM harness seeds both BASIC ROM and the underlying RAM. Remove
// that accidental safety net: BSAVE must still work after both exits.
for (const exit of ["Q", "R"]) {
  const { vm, type, open, read } = await machine({ [launch]: prg });
  vm.loadData(0x9000, Buffer.alloc(0x3000, 0xdb));
  vm.poke(0, 0xff);
  open();
  assert.equal(vm.peek(0), 0);
  if (exit === "R") {
    // Stand in only for the unavailable ASM result: print K, map BASIC,
    // then RTS. A return address inside the BASIC window cannot work.
    const code = Buffer.from("a9cb20edfd2c06c060", "hex");
    vm.loadData(0x8000, code);
    vm.poke(symbols.VALID, 1);
    vm.loadData(0xe4, Buffer.of(code.length, 0, 0xff, 7));
    assert.match(type("R"), /RUN NEEDS ORG/);
    vm.loadData(0xe6, Buffer.of(1, 0x80));
    assert.match(type(" R"), /RUN NEEDS ORG/);
    vm.loadData(0xe6, Buffer.of(0, 8));
    assert.match(type(" OKEY0800\r", 6000000), /SAVED/);
    assert.match(type(" RY", 1000000), /^K\n>/);
    assert.deepEqual(read(0x800, code.length), code);
    type("BLOAD KEY0800.PRG 3000\r", 3000000);
    assert.deepEqual(read(0x3000, code.length), code);
  } else {
    assert.match(type("QY", 1000000), /\n>/);
  }
  type("BSAVE AFTER.BIN 0800 0100\r", 5000000);
  assert.match(type("DIR\r", 3000000), /AFTER +BIN +\$00000100/);
  assert.equal(vm.romVisible(0x9000), false);
  assert.equal(vm.romVisible(0xd000), true);
  assert.equal(vm.peek(0xcafe), 0);
  vm.writeBus(0x9000, 0x42);
  assert.equal(vm.readBus(0x9000), 0x42, "DOS returns with RAM writable");
  vm.delete();
  console.log(`PASS ${exit}: DOS BSAVE and writable RAM after exit`);
}

if (process.env.MERLIN_DISK) {
  const disk1 = fs.readFileSync(process.env.MERLIN_DISK);
  const { vm, read, run, type, open } = await machine({ [launch]: convert(disk1), "DEMO.S": demo });
  open();
  assert.match(type("EA\r" + program + "\rASM\r", 2000000), /14 bytes, Errors: 0/);
  assert.deepEqual(read(0x8000, expected.length), expected);
  assert.match(type("Q\r"), /ORG \$0800 +LENGTH \$000E/);
  assert.match(type("SHELLO\r", 4000000), /SAVED/);
  assert.match(type(" OHI0800\r", 4000000), /SAVED/);
  vm.reset();
  run(3000000);
  type("CD MERLIN\r", 2000000);
  vm.loadData(0x800, Buffer.alloc(expected.length));
  assert.match(type("BRUN HI0800.PRG 0800\r", 3000000), /0800\nOK\n>/);
  assert.deepEqual(read(0x800, expected.length), expected);
  open();
  assert.match(type("LHELLO\r", 4000000), /Editor/);
  assert.match(type("L\r"), /START +LDA +#\$CF/);
  type("R 7\r LDA #$CE\r\r");
  assert.match(type("ASM\r", 2000000), /14 bytes, Errors: 0/);
  assert.match(type("Q\rRY", 1000000), /^ON\n>/);
  open();
  type("LDEMO\r", 4000000);
  assert.match(type("ASM\r", 2000000), /14 bytes, Errors: 0/);
  assert.deepEqual(read(0x8000, expected.length), expected);
  assert.match(type("A\r NOP\r\rQ\rR"), /USE ASM THEN Q/);
  assert.match(type(" EMON\r"), /NOT SUPPORTED/);
  assert.deepEqual(read(0x4001, demo.length), demo);
  assert.match(type(" ENEW\rA\r JMP MISSING\r\rASM\r", 1000000), /Unknown label/);
  assert.match(type("\r", 3000000), /Errors: 1/);
  assert.match(type("Q\rO"), /USE ASM THEN Q/);
  assert.match(type(" ENEW\rA\r OBJ $4000\r RTS\r\rASM\r", 1000000), /NOT SUPPORTED/);
  const large = n => type(` ENEW\rA\r ORG $0800\r LST OFF\r DS ${n},$42\r\rASM\r`, 18000000);
  assert.match(large(12289), /OBJECT EXCEEDS 12K/);
  assert.match(large(12288), /12288 bytes, Errors: 0/);
  assert.match(type("Q\rOBIG0800\r", 15000000), /SAVED/);
  type(" QY", 1000000);
  type("BLOAD BIG0800.PRG 2000\r", 14000000);
  assert.deepEqual(read(0x2000, 12288), Buffer.alloc(12288, 0x42));
  vm.delete();
  console.log("PASS Merlin-8: type, XC, assemble, save, reset, BRUN, reload, replace, run, diagnostics and 12K limit");
} else {
  console.log("SKIP original Merlin-8 (set MERLIN_DISK to ProDOS Disk 1)");
}
