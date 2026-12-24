import assert from "node:assert/strict";
import fs from "node:fs";
import { assemble } from "./asm6502.mjs";
import { buildAdapter, buildFolder, readSystem } from "./port-hyperc.mjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import harness from "./harness.cjs";

assert.throws(() => readSystem(new Uint8Array(143360)), /SHA-256/);
const adapter = buildAdapter();

function encodeSparse(sectors, total) {
  const saved = Buffer.alloc(16 + sectors.size * 516);
  saved.write("SDSP");
  saved.writeUInt32LE(512, 4);
  saved.writeUInt32LE(total, 8);
  saved.writeUInt32LE(sectors.size, 12);
  [...sectors].sort((a, b) => a[0] - b[0]).forEach(([lba, bytes], i) => {
    saved.writeUInt32LE(lba, 16 + i * 516);
    bytes.copy(saved, 20 + i * 516);
  });
  return saved;
}

function prepareFixture(tree, options, hostEmpty) {
  const fixture = { ...tree, "HIDDEN.C": Buffer.alloc(0), "GHOST.C": Buffer.alloc(0) };
  const disk = Buffer.from(buildSparseFat32({ TEST: fixture }, options)), sectors = new Map();
  for (let i = 16; i < disk.length; i += 516)
    sectors.set(disk.readUInt32LE(i), Buffer.from(disk.subarray(i + 4, i + 516)));
  const part = sectors.get(0).readUInt32LE(0x1c6), bs = sectors.get(part);
  const fat = part + bs.readUInt16LE(14), fatSize = bs.readUInt32LE(36);
  const sector = (lba) => {
    if (!sectors.has(lba)) sectors.set(lba, Buffer.alloc(512));
    return sectors.get(lba);
  };
  const setFat = (cl, value) => {
    for (let copy = 0; copy < 2; copy++)
      sector(fat + copy * fatSize + Math.floor(cl / 128)).writeUInt32LE(value, (cl % 128) * 4);
  };
  for (const [name, bytes] of Object.entries(fixture)) {
    const [base, ext = ""] = name.split(".");
    const key = Buffer.from(base.padEnd(8) + ext.padEnd(3));
    for (const s of sectors.values()) {
      const at = s.indexOf(key);
      if (at < 0 || at % 32 !== 0) continue;
      if (name === "RO.C") s[at + 11] |= 1;
      if (bytes.length === 0 && (hostEmpty.includes(name) || name === "HIDDEN.C" || name === "GHOST.C")) {
        const cl = s.readUInt16LE(at + 26) | s.readUInt16LE(at + 20) << 16;
        s.writeUInt16LE(0, at + 26);
        s.writeUInt16LE(0, at + 20);
        setFat(cl, 0);
      }
      if (name === "HIDDEN.C") s[at] = 0;
      break;
    }
  }
  // Bad-cluster reservations model a card whose first 300 clusters are occupied,
  // without inventing file data or making the snapshot walk unrelated files.
  for (let cl = 2; cl <= 300; cl++)
    if (sector(fat + Math.floor(cl / 128)).readUInt32LE((cl % 128) * 4) === 0)
      setFat(cl, 0x0ffffff7);
  for (let cl = 2; cl <= 400; cl++) {
    const value = sector(fat + Math.floor(cl / 128)).readUInt32LE((cl % 128) * 4);
    setFat(cl, ((value & 0x0fffffff) | (cl % 15 + 1) << 28) >>> 0);
  }
  return encodeSparse(sectors, disk.readUInt32LE(8));
}

function driver(session) {
  const vm = session.vm;
  const screen = () => session.textScreen().join("\n");
  vm.setKeyboardCaseSensitive(true);
  const run = (cycles = 2e6) => {
    for (let n = 0; n < cycles;) n += vm.runCycles(Math.min(100000, cycles - n));
  };
  const until = (pc, maxCycles = 3000e6) => {
    vm.clearBreakpoints();
    vm.addBreakpoint(pc);
    for (let n = 0; n < maxCycles;) {
      n += vm.runCycles(100000);
      if (vm.breakpointHit()) {
        vm.clearBreakpoints();
        return;
      }
    }
    assert.fail(`input/operation timed out at $${vm.pc().toString(16)}:\n${screen()}`);
  };
  const type = (text, { dos = false, finish = true } = {}) => {
    for (const c of text) {
      if (!dos) until(adapter.symbols.CON_IN);
      else assert.equal(vm.peek(0xc000) & 0x80, 0, "previous DOS key consumed");
      vm.keyDown(c.charCodeAt(0));
      run(dos ? 200000 : 1000);
    }
    if (dos) run();
    else if (finish) until(adapter.symbols.CON_IN);
  };
  const execute = (source) => {
    const code = assemble(`.org $0800\nldx #$FF\ntxs\n${source}\nstop: jmp stop\n`);
    vm.loadData(code.org, code.bytes);
    vm.setPC(code.org);
    until(code.symbols.STOP, 20e6);
  };
  const mli = (command, params, expected = 0) => {
    vm.loadData(0x1000, Uint8Array.from(params));
    const addresses = [...Array.from({ length: 16 }, (_, i) => 0xb0 + i),
      ...Array.from({ length: 16 }, (_, i) => 0xd0 + i)];
    for (const a of addresses) vm.poke(a, (a * 3) & 255);
    execute(`ldx #$53\nldy #$64\njsr $BF00\n.byte ${command}\n.word $1000`);
    assert.equal(vm.regA(), expected, `MLI $${command.toString(16)} result`);
    assert.equal(vm.status() & 1, expected ? 1 : 0, "MLI carry matches error");
    assert.equal(vm.regX(), 0x53);
    assert.equal(vm.regY(), 0x64);
    for (const a of addresses) assert.equal(vm.peek(a), (a * 3) & 255, `MLI preserves $${a.toString(16)}`);
    return Uint8Array.from(params, (_, i) => vm.peek(0x1000 + i));
  };
  const pathname = (name, address = 0x1100) => {
    vm.loadData(address, Buffer.concat([Buffer.from([name.length]), Buffer.from(name)]));
    return [address & 255, address >> 8];
  };
  const open = (name, expected = 0) => mli(0xc8, [3, ...pathname(name), 0, 0x40, 0], expected)[5];
  const close = (ref = 0) => mli(0xcc, [1, ref]);
  const create = (name, expected = 0) => mli(0xc0, [7, ...pathname(name), 0xc3, 4, 0, 0, 1, 0, 0, 0, 0], expected);
  const read = (ref, count, expected = 0) => {
    const p = mli(0xca, [4, ref, 0, 0x20, count & 255, count >> 8, 0, 0], expected);
    return Buffer.from(Array.from({ length: p[6] | p[7] << 8 }, (_, i) => vm.peek(0x2000 + i)));
  };
  const write = (ref, bytes, expected = 0) => {
    vm.loadData(0x2000, bytes);
    return mli(0xcb, [4, ref, 0, 0x20, bytes.length & 255, bytes.length >> 8, 0xa5, 0x5a], expected);
  };
  const position = (command, ref, n, expected = 0) =>
    mli(command, [2, ref, n & 255, (n >> 8) & 255, n >> 16], expected);
  const remove = (name, expected = 0) => mli(0xc1, [1, ...pathname(name)], expected);
  return { vm, run, until, type, screen, execute, mli, pathname, open, close, create, read, write, position, remove };
}

// Read the changed card back through the guest ROM and actual SPI bus, not an
// adapter/host file mock. Preserve untouched sparse sectors for a fresh VM boot.
function snapshot(d, original) {
  const sectors = new Map(), total = Buffer.from(original).readUInt32LE(8);
  const disk = Buffer.from(original);
  for (let i = 16; i < disk.length; i += 516) sectors.set(disk.readUInt32LE(i), null);
  const get = (lba) => {
    if (!sectors.get(lba)) {
      assert.ok(lba >= 0 && lba < total, `sector ${lba} within card`);
      for (let i = 0; i < 4; i++) d.vm.poke(0xb0 + i, (lba >>> (8 * i)) & 255);
      d.execute("lda #0\nsta $B8\nlda #$20\nsta $B9\njsr $E1B9");
      assert.equal(d.vm.regA(), 0x14, "ROM SDREAD completed");
      sectors.set(lba, Buffer.from(Array.from({ length: 512 }, (_, i) => d.vm.peek(0x2000 + i))));
    }
    return sectors.get(lba);
  };
  const part = get(0).readUInt32LE(0x1c6), bs = get(part);
  const spc = bs[13], fat = part + bs.readUInt16LE(14), fatSize = bs.readUInt32LE(36);
  const data = fat + 2 * fatSize;
  const fatEntry = (cl) => {
    const offset = Math.floor(cl / 128), f = get(fat + offset);
    assert.deepEqual(f, get(fat + fatSize + offset), "both FATs agree");
    return f.readUInt32LE((cl % 128) * 4);
  };
  const chain = (first) => {
    const chunks = [], seen = new Set();
    for (let cl = first; cl >= 2 && cl < 0x0ffffff8;) {
      assert.ok(!seen.has(cl), "no FAT cycles");
      seen.add(cl);
      for (let i = 0; i < spc; i++) chunks.push(get(data + (cl - 2) * spc + i));
      cl = fatEntry(cl) & 0x0fffffff;
    }
    return Buffer.concat(chunks);
  };
  const directory = (first) => {
    const out = {}, bytes = chain(first);
    for (let i = 0; i < bytes.length && bytes[i]; i += 32) {
      const e = bytes.subarray(i, i + 32);
      if (e[0] === 0xe5 || e[11] & 8 || e[0] === 0x2e) continue;
      const name = e.toString("ascii", 0, 8).trimEnd();
      const ext = e.toString("ascii", 8, 11).trimEnd();
      const cl = (e.readUInt16LE(20) << 16) | e.readUInt16LE(26);
      out[name + (ext ? "." + ext : "")] = e[11] & 16 ? directory(cl)
        : chain(cl).subarray(0, e.readUInt32LE(28));
    }
    return out;
  };
  const tree = directory(bs.readUInt32LE(44));
  for (const lba of sectors.keys()) get(lba);
  return { tree, saved: encodeSparse(sectors, total), fatEntry };
}

const original = Buffer.from(Array.from({ length: 1703 }, (_, i) => (i * 43) & 255));
for (const options of [{ fragment: ["ORIG.BIN"], reservedBits: ["ORIG.BIN"] },
  { sectorsPerCluster: 8, totalSectors: 600000, directoryEnd: 31 },
  { sectorsPerCluster: 8, totalSectors: 600000, directoryEnd: 127 }]) {
  const tree = { "ORIG.BIN": original, "RO.C": Buffer.from("read only\r"), "EMPTY.C": Buffer.alloc(0) };
  for (const n of [0, 256, 512, 513]) tree[`SIZE${n}.C`] = Buffer.alloc(n);
  for (let i = 0; i < 8; i++) tree[`FD${i}.C`] = Buffer.from([i]);
  const hostEmpty = ["EMPTY.C"];
  if (options.sectorsPerCluster === 8) {
    for (let i = 0; i < options.directoryEnd - 17; i++) {
      const name = `F${String(i).padStart(3, "0")}.C`;
      tree[name] = Buffer.alloc(0);
      hostEmpty.push(name);
    }
  }
  const sparse = prepareFixture(tree, options, hostEmpty);
  const session = await harness.boot({ sd: sparse }), d = driver(session), { vm } = d;
  d.type("CD TEST\r", { dos: true });
  vm.loadData(adapter.org, adapter.bytes);
  for (let i = 0; i < 4; i++) vm.poke(adapter.symbols.HOME_CLUSTER + i, vm.peek(0xcc20 + i));
  d.execute(`stz $CAFE\nbit $C007\njsr $${adapter.symbols.INIT.toString(16)}`);
  assert.equal(vm.status() & 1, 0, "adapter initialized");
  for (const name of ["/CSYS/", "/csys/"]) d.mli(0xc6, [1, ...d.pathname(name)]);
  for (const name of ["/UNKNOWN/", "", "/"]) d.mli(0xc6, [1, ...d.pathname(name)], 0x44);
  d.mli(0xc7, [1, 0, 0x13]);
  assert.equal(vm.peek(0x1300), 6);
  assert.equal(Buffer.from(Array.from({ length: 6 }, (_, i) => vm.peek(0x1301 + i))).toString(), "/CSYS/");
  for (const [name, storage, blocks, access] of [
    ["SIZE0.C", 1, 0, 0xc3], ["SIZE256.C", 1, 1, 0xc3], ["SIZE512.C", 1, 1, 0xc3],
    ["SIZE513.C", 2, 3, 0xc3], ["RO.C", 1, 1, 1],
  ]) {
    const p = d.mli(0xc4, [10, ...d.pathname(name), ...new Array(15).fill(0xa5)]);
    assert.equal(p[3], access, `${name} access`);
    assert.equal(p[7], storage, `${name} storage`);
    assert.equal(p[8] | p[9] << 8, blocks, `${name} ProDOS block count`);
  }
  let ref = d.open("/csys/bin/orig.bin");
  assert.deepEqual(d.read(ref, original.length + 10), original, "fragmented/multisector read");
  assert.equal(d.read(ref, 1, 0x4c).length, 0, "EOF error with zero actual bytes");
  d.open("ORIG.BIN", 0x50);
  d.remove("ORIG.BIN", 0x50);
  d.close(ref);
  d.open("/UNKNOWN/ORIG.BIN", 0x44);
  d.open("toolongname.c", 0x40);
  d.open("BAD.CCCC", 0x40);
  d.open("MISSING.C", 0x46);
  ref = d.open("RO.C");
  assert.equal(d.read(ref, 4).toString(), "read");
  assert.deepEqual(d.write(ref, Buffer.from("bad"), 0x4e).subarray(6), Uint8Array.of(0, 0), "failed write reports no transferred bytes");
  d.position(0xd0, ref, 0, 0x4e);
  d.position(0xce, ref, 0);
  assert.equal(d.read(ref, 100).toString(), "read only\r");
  d.close();
  const outer = d.open("FD0.C");
  vm.poke(0xbf94, 1);
  const inner = d.open("FD1.C");
  d.close();
  assert.deepEqual(d.read(outer, 1), Buffer.from([0]), "level-one close keeps outer command files");
  d.read(inner, 1, 0x43);
  d.close(outer);
  vm.poke(0xbf94, 0);
  ref = d.open("EMPTY.C");
  assert.equal(d.read(ref, 1, 0x4c).length, 0);
  const allocReads = vm.sdReadCount();
  d.write(ref, Buffer.from("allocated on write\r"));
  assert.ok(vm.sdReadCount() - allocReads < 40, "allocation skips 300 occupied clusters without 300 SPI reads");
  d.close();
  for (let i = 0; i < 8; i++) d.open(`FD${i}.C`);
  d.open("RO.C", 0x42);
  d.close();
  d.create("NEW.C");
  d.open("GHOST.C", 0x46);
  d.create("NEW.C", 0x47);
  ref = d.open("NEW.C");
  const content = Buffer.from("first\r" + "x".repeat(options.sectorsPerCluster === 8 ? 8591 : 1591) + "\rlast\r");
  d.write(ref, content);
  d.mli(0xcd, [1, ref]);
  assert.deepEqual(snapshot(d, sparse).tree.TEST["NEW.C"], content, "FLUSH persists bytes and EOF before CLOSE");
  d.position(0xce, ref, content.length + 1, 0x4d);
  d.close(ref);
  ref = d.open("RO.C");
  assert.equal(d.read(ref, 100).toString(), "read only\r", "descriptor reuse invalidates cached bytes");
  d.close(ref);
  ref = d.open("NEW.C");
  d.mli(0xc9, [3, ref, 0x7f, 13]);
  assert.equal(d.read(ref, 100).toString(), "first\r", "newline-aware read");
  d.mli(0xc9, [3, ref, 0, 0]);
  d.position(0xce, ref, 510);
  assert.deepEqual(d.read(ref, 800), content.subarray(510, 1310), "seek across sector/cluster boundary");
  d.position(0xd0, ref, 8);
  const mark = d.mli(0xcf, [2, ref, 0, 0, 0]);
  assert.equal(mark[2], 8, "truncate clamps a mark beyond the new EOF");
  d.position(0xce, ref, 0);
  assert.deepEqual(d.read(ref, 100), content.subarray(0, 8), "truncated data");
  d.position(0xd0, ref, 9, 0x4d);
  d.close();
  d.mli(0xc2, [2, ...d.pathname("NEW.C"), ...d.pathname("RENAMED.C", 0x1200)]);
  d.open("NEW.C", 0x46);
  d.remove("RENAMED.C");
  // Force cursor wrap; the one-sector and nearly-full 4 KiB directories grow.
  vm.loadData(adapter.symbols.NEXTALLOC, Uint8Array.from(
    Array.from({ length: 4 }, (_, i) => vm.peek(adapter.symbols.MAXCLUSTER + i))));
  for (let i = 0; i < 24; i++) d.create(`NEW${i}.C`);
  const max = Array.from({ length: 4 }, (_, i) => vm.peek(adapter.symbols.MAXCLUSTER + i));
  vm.loadData(adapter.symbols.MAXCLUSTER, Uint8Array.of(2, 0, 0, 0));
  d.create("FULL.C", 0x48);
  vm.loadData(adapter.symbols.MAXCLUSTER, Uint8Array.from(max));
  d.open("FULL.C", 0x46);
  d.mli(0xc0, [7, ...d.pathname("SUBDIR"), 0xc3, 0x0f, 0, 0, 0x0d, 0, 0, 0, 0], 0x4b);
  d.open("SUBDIR", 0x46);
  const card = snapshot(d, sparse);
  assert.equal(card.tree.TEST["GHOST.C"], undefined, "stale entries remain hidden after creating over an end marker");
  for (let cl = 2; cl <= 400; cl++)
    assert.equal(card.fatEntry(cl) >>> 28, cl % 15 + 1, `cluster ${cl} reserved FAT bits survive writes`);
  for (const [name, bytes] of Object.entries(tree)) {
    if (name !== "EMPTY.C") assert.deepEqual(card.tree.TEST[name], bytes, `${name} survives directory growth`);
  }
  assert.deepEqual(card.tree.TEST["ORIG.BIN"], original, "original file unchanged");
  assert.equal(card.tree.TEST["RO.C"].toString(), "read only\r");
  assert.equal(card.tree.TEST["EMPTY.C"].toString(), "allocated on write\r");
  for (let i = 0; i < 24; i++) assert.equal(card.tree.TEST[`NEW${i}.C`].length, 0);
  const mbr = Buffer.from(sparse.subarray(20, 532));
  const setMbr = (bytes) => {
    vm.loadData(0x2000, bytes);
    for (let i = 0; i < 4; i++) vm.poke(0xb0 + i, 0);
    d.execute("lda #0\nsta $B8\nlda #$20\nsta $B9\njsr $E21C");
    d.execute(`jsr $${adapter.symbols.INIT.toString(16)}`);
    assert.equal(vm.regA(), 0x27, "invalid MBR/partition geometry is rejected");
    assert.equal(vm.status() & 1, 1);
  };
  let badMbr = Buffer.from(mbr);
  badMbr[510] = 0;
  setMbr(badMbr);
  badMbr = Buffer.from(mbr);
  badMbr[0x1c2] = 0x83;
  setMbr(badMbr);
  badMbr = Buffer.from(mbr);
  badMbr.writeUInt32LE(0xfffffff0, 0x1c6);
  badMbr.writeUInt32LE(0x100, 0x1ca);
  setMbr(badMbr);
  badMbr = Buffer.from(mbr);
  badMbr.writeUInt32LE(1, 0x1ca);
  setMbr(badMbr);
  badMbr = Buffer.from(mbr);
  const dataStart = Array.from({ length: 4 }, (_, i) => vm.peek(0xcc04 + i))
    .reduce((n, byte, i) => n + byte * 2 ** (i * 8), 0);
  badMbr.writeUInt32LE(dataStart - mbr.readUInt32LE(0x1c6), 0x1ca);
  setMbr(badMbr);
  badMbr = Buffer.from(mbr);
  badMbr.writeUInt32LE(0x00ffffff, 0x1ca);
  setMbr(badMbr);
  vm.loadData(0x2000, mbr);
  for (let i = 0; i < 4; i++) vm.poke(0xb0 + i, 0);
  d.execute("lda #0\nsta $B8\nlda #$20\nsta $B9\njsr $E21C");
  vm.poke(0xcc32, 3);
  d.execute(`jsr $${adapter.symbols.INIT.toString(16)}`);
  assert.equal(vm.regA(), 0x27, "invalid SD geometry returns a boot error without using an MLI unwind frame");
  assert.equal(vm.status() & 1, 1);
  vm.delete();
  console.log(`PASS FAT32 adapter: ${options.sectorsPerCluster || 1} sectors/cluster, end entry ${options.directoryEnd || 17}`);
}

if (process.env.HYPERC_DISK) {
  const { tree } = buildFolder(fs.readFileSync(process.env.HYPERC_DISK));
  const sparse = buildSparseFat32({ HYPERC: tree });
  let session = await harness.boot({ sd: sparse }), d = driver(session);
  const launch = () => {
    d.type("CD HYPERC\r", { dos: true });
    d.type("BRUN HC0800.PRG 0800\r", { dos: true });
    d.until(adapter.symbols.CON_IN);
  };
  launch();
  const protectedByte = d.vm.peekMapped(0xd000);
  d.vm.writeBus(0xd000, protectedByte ^ 255);
  assert.equal(d.vm.peekMapped(0xd000), protectedByte, "shadow firmware is read-only while Hyper C runs");
  assert.match(d.screen(), /Welcome to WSM/);
  d.type("cc hello\r");
  assert.match(d.screen(), /Pass 2\.\.\./);
  d.type("hello\r");
  assert.match(d.screen(), /HELLO FROM 3RIC/);
  d.type("ed work.c\r");
  assert.match(d.screen(), /can't open: work.c/);
  d.type("\ri");
  const source = 'main()\r{\rprintf("SAVED C FILE\\r");\rreturn(0);\r}\r';
  d.type(source + "\x1b");
  assert.match(d.screen(), /main\(\)/, "editor status does not overwrite the first source line");
  d.type("qsyq");
  d.type("cc work\r");
  d.type("work\r");
  assert.match(d.screen(), /SAVED C FILE/);
  d.type("bye\r", { finish: false });
  d.run(10e6);
  assert.match(d.vm.drainOutput(), />/, "bye returns to real 3RIC DOS");
  const card = snapshot(d, sparse), files = card.tree.HYPERC;
  assert.equal(files["WORK.C"].toString(), source + "\r", "editor serializes its final empty line to the ordinary FAT file");
  assert.equal(files.WORK.readUInt16LE(0), 0x0100, "linked Hyper C executable");
  for (const [name, bytes] of Object.entries(tree))
    assert.deepEqual(files[name], Buffer.from(bytes), `${name} survives the compiler unchanged`);
  for (const name of ["WORK.P", "WORK.S", "WORK.O", "TMP.TRL", "TMP.DRL", "TMP.DAT"])
    assert.equal(files[name], undefined, `temporary ${name} removed`);
  d.vm.delete();
  session = await harness.boot({ sd: card.saved });
  d = driver(session);
  launch();
  d.type("ed work.c\r");
  assert.match(d.screen(), /main\(\)/, "source reopens after a fresh VM/card boot");
  d.type("qq");
  d.type("work\r");
  assert.match(d.screen(), /SAVED C FILE/, "saved executable runs after a fresh boot");
  d.type("bye\r", { finish: false });
  d.run(10e6);
  d.vm.loadData(0x0800, tree["HC0800.PRG"]);
  d.vm.poke(0xfa9c, d.vm.peek(0xfa9c) ^ 1);
  d.vm.drainOutput();
  d.vm.setPC(0x0800);
  d.run(10e6);
  assert.match(d.vm.drainOutput(), /HYPER C: UNSUPPORTED ROM OR SD CARD/, "runtime ROM ABI mismatch is visible");
  d.vm.delete();
  console.log("PASS owner-supplied Hyper C: create/save/compile/run, FAT contents, fresh-VM persistence");
} else {
  console.log("SKIP original Hyper C editor/compiler (set HYPERC_DISK to the owner-supplied system disk)");
}
