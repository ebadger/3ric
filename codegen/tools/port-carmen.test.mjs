// After web/build.ps1: node codegen/tools/port-carmen.test.mjs
// CARMEN_DISKS = parent of the four supplied educational game folders.
import assert from "node:assert/strict";
import path from "node:path";
import { Pack, editions } from "./port-carmen.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";

async function boot(name, files, options = {}, beforeRun) {
  const s = await harness.boot({ sd: buildSparseFat32({ [name]: files }, options) });
  const vm = s.vm;
  const run = millions => {
    for (let i = 0; i < millions * 20; i++) vm.run(50000);
  };
  const key = (code, delay = 1) => {
    vm.keyDown(code);
    run(delay);
  };
  const type = (text, delay = 0.5) => {
    for (const ch of text) key(ch.charCodeAt(0), delay);
  };
  const mem = (start, size) => Buffer.from(Array.from({ length: size }, (_, i) => vm.peekMapped(start + i)));
  beforeRun?.(vm);
  type(`CD ${name}\r`, 0.2);
  run(2);
  type("BRUN CARM0800.PRG 0800\r", 0.2);
  function graphics() {
    const pixels = mem(vm.gfxPage() ? 0x4000 : 0x2000, 8192);
    assert.equal(vm.textMode(), 0, s.textScreen().join("\n"));
    assert.equal(vm.lores(), 0);
    assert.ok(new Set(pixels).size > 25, `expected a drawn hires page at PC ${vm.pc().toString(16)}`);
  }
  return { vm, run, key, type, mem, graphics, output: () => vm.drainOutput() + s.textScreen().join("\n") };
}

// Cross a FAT cluster number's low-byte rollover, then change three bytes
// across a sector boundary, and read both sectors back from the card.
const pack = new Pack();
pack.add(Buffer.alloc(131072));
const pattern = Buffer.from(Array.from({ length: 1024 }, (_, i) => (i * 13 + 7) & 255));
const block = pack.add(pattern);
const files = pack.build(`
        .org $d000
start:
        lda #$a5
        sta $b0
        jsr range
        jsr READ
        lda $2411
        sta $80
        lda $2413
        sta $81
        inc $2411
        inc $2412
        inc $2413
        jsr range
        jsr STORE
        lda #4
        sta COUNT+1
        lda #<BLOCK
        ldx #>BLOCK
        ldy #$30
        jsr LOAD_PAGES
        lda $b0
        sta $82
done:   bra done
range:
        lda #$ff
        sta POS
        lda #<(BLOCK+1)
        sta POS+1
        lda #>(BLOCK+1)
        sta POS+2
        lda #$11
        sta ADDR
        lda #$24
        sta ADDR+1
        lda #3
        sta COUNT
        stz COUNT+1
        rts
`, { BLOCK: block, LIMIT: 0xe000 }, block);
const large = { sectorsPerCluster: 64, totalSectors: 4300000 };
for (const options of [{}, large]) {
  const s = await boot("TEST", files, options);
  s.run(6);
  assert.deepEqual(s.mem(0x80, 3), Buffer.of(pattern[511], pattern[513], 0xa5), s.output());
  const expected = Buffer.from(pattern);
  for (let n = 511; n <= 513; n++) expected[n]++;
  assert.deepEqual(s.mem(0x3000, 1024), expected);
  s.vm.delete();
}
console.log("PASS banked SD reads, cross-sector write, preserved neighbors and ZP (512 B / 32 KiB clusters)");

const wrong = Buffer.from(files["CASES.DAT"]);
wrong[0] ^= 1;
for (const [card, opts, error, patch] of [
  [{ "CARM0800.PRG": files["CARM0800.PRG"] }, {}, /CHECK CASES.DAT/],
  [{ ...files, "CASES.DAT": wrong }, {}, /CHECK CASES.DAT/],
  [{ ...files, "CASES.DAT": wrong.subarray(0, -1) }, {}, /CHECK CASES.DAT/],
  [files, { fragment: ["CASES.DAT"] }, /NOT CONTIGUOUS/],
  [files, {}, /WRONG ROM/, vm => vm.poke(0xe21c, vm.peek(0xe21c) ^ 1)],
]) {
  const s = await boot("TEST", card, opts, patch);
  s.run(3);
  assert.match(s.output(), error);
  s.vm.delete();
}
console.log("PASS missing, mismatched, truncated, fragmented and incompatible ROM refusals");

if (process.env.CARMEN_DISKS) {
  async function game(name) {
    const [suffix, build] = editions[name];
    const card = build(path.join(process.env.CARMEN_DISKS, "where_in_" + suffix));
    const s = await boot(name, card, { sectorsPerCluster: 8, totalSectors: 600000 });
    return { ...s, data: card["CASES.DAT"] };
  }
  {
    const { run, key, type, mem, vm, graphics } = await game("WORLD");
    run(16);
    graphics();
    key(32, 16);
    type("ADA");
    key(13, 12);
    key(89, 4);
    key(13, 12);
    assert.ok(mem(0xf700, 256).includes("ADA"));
    const reads = vm.sdReadCount();
    for (let i = 0; i < 4; i++) key(32, 14);
    assert.ok(vm.sdReadCount() >= reads + 8, "first city track");
    graphics();
    vm.delete();
    console.log("PASS World: detective registration, assignment and city");
  }
  {
    const { run, key, type, mem, vm, graphics, data } = await game("EUROPE");
    run(35);
    key(32, 25);
    type("ADA");
    key(13, 12);
    key(89, 4);
    key(13, 24);
    assert.ok(mem(0xc00, 256).includes("ADA"));
    key(32, 20);
    for (let i = 0; i < 6; i++) key(13, 15);
    const city = mem(0x7600, 64);
    assert.ok(new Set(city).size > 12 && data.includes(city), "city text from SIDE.2:DATA");
    graphics();
    vm.delete();
    console.log("PASS Europe: sign-in, briefing and city investigation");
  }
  {
    const { run, key, type, mem, vm, graphics } = await game("TIME");
    run(16);
    key(32, 45);
    key(13, 10);
    for (const delay of [12, 14]) {
      for (let i = 0; i < 3; i++) key(10);
      key(13, delay);
    }
    key(13, 9);
    type("ADA");
    key(13, 9);
    assert.ok(mem(0xbc00, 576).includes(Buffer.of(0xc1, 0xc4, 0xc1)), "Personnel roster");
    for (const delay of [8, 9, 9, 15, 20, 12, 30]) key(13, delay);
    assert.match(mem(0x6cdf, 4).toString("ascii"), /^\d{4}$/, "destination year");
    assert.equal(vm.peek(0x9e7), 0, "last MLI result");
    graphics();
    vm.delete();
    console.log("PASS Time: Personnel, enrollment, briefing and Chronoskimmer launch");
  }
  {
    const { run, key, mem, vm, graphics } = await game("HELL");
    run(5);
    key(10);
    key(13, 6);
    key(13, 5);
    key(13, 4);
    key(13, 3);
    for (const code of [10, 10, 10, 10, 13, 10, 10, 13, 10, 13, 11, 13]) key(code);
    assert.deepEqual(mem(0x6b00, 3), Buffer.of(3, 140, 136), "two moves, call, question");
    assert.equal(vm.peek(0x6b00 + 348), 1, "item awarded");
    assert.equal(vm.peek(0x6b00 + 426), 7, "one question spent");
    graphics();
    key(27);
    for (let i = 0; i < 4; i++) key(11);
    key(13, 9); // save
    for (let i = 0; i < 3; i++) key(11);
    key(13);
    key(89, 3); // confirm restart
    key(11);
    key(13, 5); // second scenario
    key(13, 4);
    assert.equal(vm.peek(0x6b04), 2);
    for (let i = 0; i < 3; i++) key(11);
    key(13);
    key(89, 3);
    key(13, 7); // restore
    assert.deepEqual(mem(0x6b00, 5), Buffer.of(3, 140, 136, 13, 1));
    assert.equal(vm.peek(0x6b00 + 348), 1);
    vm.delete();
    console.log("PASS Hell: both scenarios, movement, conversation, item, save and restore");
  }
} else console.log("SKIP original games (set CARMEN_DISKS to the educational folder)");
