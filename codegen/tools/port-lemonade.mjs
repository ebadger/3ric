// Build the 3RIC edition of Lemonade Stand (Apple, 1979; Charlie Kellner /
// Bob Jamison, MECC) from its DOS 3.3 disk.
//
//   node codegen/tools/port-lemonade.mjs <lemonade_stand.dsk[.gz]> <LEMONADE.PRG>
//
// The program is Applesoft. 3RIC's ROM BASIC already speaks the same floats
// and has lo-res graphics as `PLT G/C/P/H/V`, so the converter retokenizes
// LEMONADE into that dialect, turns HOME/HTAB/VTAB/CALL into monitor calls
// through USR, and wraps it in a loader. At the ROM DOS prompt:
//     BRUN LEMONADE.PRG 0800
//
// The game bytes stay local. This file is the converter only.

import fs from "node:fs";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { readCatalog } from "./port-dirtbike.mjs";
import { assemble } from "./asm6502.mjs";

export const DISK_SHA256 = "8bbecd5defb22e716a7d0bca366ca89ee5b19f42d006470064ac473131cf5e35";
export const ROM_SHA256 = "fcea03683b77b7f113e6d8f0064ea8edbd6c75b04b472ec5c84de1c3a9f86435";

const PROG_BASE = 0x0801;
const PROG_LIMIT = 0x3600; // the game pokes its lightning routine here
const LOMEM = 0x3700;
const MEMSIZ = 0x9000;
const USR = 0x0320;

// Applesoft statement/operator/function token -> 3RIC MSBASIC token.
// Statements that 3RIC spells differently (GR, HOME, CALL, ...) are rewritten
// before this table is consulted.
const TOKEN = new Map([
  [0x80, 0x80], [0x81, 0x81], [0x82, 0x82], [0x83, 0x83], [0x84, 0x84],
  [0x86, 0x85], [0x87, 0x86], [0x89, 0x8e], [0xab, 0x88], [0xad, 0x8a],
  [0xae, 0x8b], [0xb0, 0x8c], [0xb1, 0x8d], [0xb4, 0x90], [0xb9, 0x95],
  [0xba, 0x96], [0xbe, 0x9a], [0xc0, 0x9c], [0xc1, 0x9d], [0xc4, 0xa0],
  [0xc6, 0xa1], [0xc7, 0xa2], [0xc8, 0xa3], [0xc9, 0xa4], [0xca, 0xa5],
  [0xcb, 0xa6], [0xcc, 0xa7], [0xcd, 0xa8], [0xce, 0xa9], [0xcf, 0xaa],
  [0xd0, 0xab], [0xd1, 0xac], [0xd3, 0xae], [0xd6, 0xb1], [0xdb, 0xb4],
  [0xdd, 0xb6], [0xe2, 0xbb], [0xe4, 0xbd], [0xe5, 0xbe], [0xe6, 0xbf],
  [0xe7, 0xc0], [0xe8, 0xc1],
]);

const isStmt = (b) => b >= 0x80 && b <= 0xbf;

const digits = (n) => [...String(n)].map((c) => c.charCodeAt(0));

/** `A=USR(n)` with n a signed integer. Minus is the MSBASIC token. */
function usrOf(n) {
  const body = n < 0 ? [0xa4, ...digits(-n)] : digits(n);
  return [0x41, 0xab, 0xb0, 0x28, ...body, 0x29];
}

/** `POKEaddr,(expr)-1`, or `POKEaddr,n` when the coordinate is a literal. */
function pokeCoord(addr, raw, mapped) {
  const lit = literal(raw);
  if (lit !== null) return [0x95, ...digits(addr), 0x2c, ...digits(lit - 1)];
  return [0x95, ...digits(addr), 0x2c, 0x28, ...mapped, 0x29, 0xa4, 0x31];
}

// 3RIC's PLT statement keeps its three arguments at $0300-$0302, which is
// where this program's speaker routine lives. Shift that routine up by 64.
const TONE_SHIFT = 64;
const TONE_LO = new Set([777, 785, 788]);

function readLiteral(bytes, i) {
  let j = i;
  while (j < bytes.length && bytes[j] === 0x20) j++;
  if (j >= bytes.length || bytes[j] < 0x30 || bytes[j] > 0x39) return null;
  let n = 0;
  while (j < bytes.length && bytes[j] >= 0x30 && bytes[j] <= 0x39) {
    n = n * 10 + (bytes[j] - 0x30);
    j++;
  }
  return { n, end: j };
}

function literal(raw) {
  let s = "";
  for (const b of raw) {
    if (b === 0x20) continue;
    if (b < 0x30 || b > 0x39) return null;
    s += String.fromCharCode(b);
  }
  return s ? Number(s) : null;
}

function mapExpr(bytes, line) {
  const out = [];
  let quote = false;
  for (const b of bytes) {
    if (quote) {
      out.push(b);
      if (b === 0x22) quote = false;
      continue;
    }
    if (b === 0x22) { quote = true; out.push(b); continue; }
    if (b === 0xc5) { out.push(0x2c); continue; } // AT -> comma, for HLIN/VLIN
    if (b >= 0x80) {
      const m = TOKEN.get(b);
      if (m === undefined) throw new Error(`line ${line}: unmapped token $${b.toString(16)} in expression`);
      out.push(m);
    } else out.push(b);
  }
  return out;
}

function readExpr(bytes, i) {
  const start = i;
  let quote = false;
  while (i < bytes.length) {
    const b = bytes[i];
    if (quote) { if (b === 0x22) quote = false; i++; continue; }
    if (b === 0x22) { quote = true; i++; continue; }
    if (b === 0x3a || isStmt(b)) break;
    i++;
  }
  return { raw: bytes.slice(start, i), end: i };
}

/**
 * One Applesoft line body (no link, no line number, no terminating 0)
 * -> MSBASIC line body.
 */
export function rewriteLine(bytes, line) {
  const out = [];
  let i = 0;
  let quote = false;
  while (i < bytes.length) {
    const b = bytes[i];
    if (quote) {
      out.push(b);
      if (b === 0x22) quote = false;
      i++;
      continue;
    }
    if (b === 0x22) { quote = true; out.push(b); i++; continue; }
    if (b === 0xb2) return trimColons(out); // REM eats the rest of the line
    if (b === 0x83) { // DATA: the payload is raw text, not tokens
      out.push(0x83);
      i++;
      while (i < bytes.length && bytes[i] !== 0x3a) out.push(bytes[i++]);
      continue;
    }
    if (b === 0x97) { out.push(...usrOf(-936)); i++; continue; }          // HOME = $FC58
    if (b === 0x88) { out.push(0x87, 0x47); i++; continue; }               // GR -> PLT G
    if (b === 0x8a || b === 0x8b || b === 0xa4) {                          // PR# / IN# / LOMEM:
      i = readExpr(bytes, i + 1).end;
      continue;
    }
    if (b === 0x8c) {                                                      // CALL expr
      const e = readExpr(bytes, i + 1);
      const lit = literal(e.raw);
      if (lit === 770) out.push(...usrOf(770 + TONE_SHIFT));
      else out.push(...usrOfExpr(mapExpr(e.raw, line)));
      i = e.end;
      continue;
    }
    if (b === 0xb9) {                                                      // POKE, maybe the tone routine
      const addr = readLiteral(bytes, i + 1);
      if (addr && addr.n >= 768 && addr.n <= 792) {
        out.push(0x95, ...digits(addr.n + TONE_SHIFT));
        i = addr.end;
        if (bytes[i] === 0x2c && TONE_LO.has(addr.n)) {
          const val = readLiteral(bytes, i + 1);
          if (val) {
            out.push(0x2c, ...digits(val.n + TONE_SHIFT));
            i = val.end;
          }
        }
        continue;
      }
    }
    if (b === 0x8d || b === 0x8e || b === 0x8f || b === 0xa0) {            // PLOT HLIN VLIN COLOR=
      const e = readExpr(bytes, i + 1);
      const letter = { 0x8d: 0x50, 0x8e: 0x48, 0x8f: 0x56, 0xa0: 0x43 }[b];
      out.push(0x87, letter, ...mapExpr(e.raw, line));
      i = e.end;
      continue;
    }
    if (b === 0x96 || b === 0xa2) {                                        // HTAB / VTAB
      const e = readExpr(bytes, i + 1);
      const expr = mapExpr(e.raw, line);
      const addr = b === 0x96 ? 36 : 37;
      out.push(...pokeCoord(addr, e.raw, expr));
      if (b === 0x96) out.push(0x3a, ...pokeCoord(80, e.raw, expr, line)); // CH and POSX
      else out.push(0x3a, ...usrOf(-990));                                // VTABZ $FC22
      i = e.end;
      continue;
    }
    if (b === 0xe4) {                                                      // STR$(x) -> MID$(STR$(x),2)
      const e = readExpr(bytes, i + 1);
      out.push(0xc3, 0x28, 0xbd, ...mapExpr(e.raw, line), 0x2c, 0x32, 0x29);
      i = e.end;
      continue;
    }
    if (b >= 0x80) {
      const m = TOKEN.get(b);
      if (m === undefined) throw new Error(`line ${line}: unmapped token $${b.toString(16)}`);
      out.push(m);
      i++;
      continue;
    }
    out.push(b);
    i++;
  }
  return trimColons(out);
}

function usrOfExpr(expr) {
  return [0x41, 0xab, 0xb0, 0x28, ...expr, 0x29];
}

function trimColons(bytes) {
  let a = 0;
  let b = bytes.length;
  while (a < b && bytes[a] === 0x3a) a++;
  while (b > a && bytes[b - 1] === 0x3a) b--;
  return bytes.slice(a, b);
}

/** Applesoft memory image (links + terminating 00 00) -> MSBASIC image at $0801. */
export function rewriteProgram(image) {
  const lines = [];
  let pos = 0;
  while (pos + 4 <= image.length) {
    const next = image[pos] | (image[pos + 1] << 8);
    if (next === 0) break;
    const line = image[pos + 2] | (image[pos + 3] << 8);
    let p = pos + 4;
    while (p < image.length && image[p] !== 0) p++;
    if (p >= image.length) throw new Error(`line ${line}: unterminated`);
    lines.push({ line, body: rewriteLine(image.subarray(pos + 4, p), line) });
    pos = p + 1;
  }
  let addr = PROG_BASE;
  const out = [];
  for (const { line, body } of lines) {
    const next = addr + 4 + body.length + 1;
    out.push(next & 255, next >> 8, line & 255, line >> 8, ...body, 0);
    addr = next;
  }
  out.push(0, 0);
  if (addr + 2 > PROG_LIMIT) {
    throw new Error(`retokenized program ends at $${(addr + 2).toString(16)}, over the $${PROG_LIMIT.toString(16)} routine`);
  }
  return { bytes: Uint8Array.from(out), end: addr };
}

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

export function readDisk(buf) {
  const img = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf;
  if (sha256(img) !== DISK_SHA256) throw new Error(`not the Lemonade Stand disk (SHA-256 ${sha256(img)})`);
  const file = readCatalog(img).find((f) => f.name === "LEMONADE" && f.type === 2);
  if (!file) throw new Error("catalog has no Applesoft file LEMONADE");
  const len = file.raw[0] | (file.raw[1] << 8);
  if (len + 2 > file.raw.length) throw new Error("LEMONADE length exceeds its sectors");
  return rewriteProgram(file.raw.subarray(2, 2 + len));
}

function usrStub() {
  const { bytes } = assemble(`
        .org $0320
        jsr $9d11
        lda $a4
        sta vec
        lda $a3
        sta vec+1
        jsr do
        lda #0
        tay
        jsr $9ee4
        rts
do:     jmp (vec)
vec:    .word 0
`);
  return bytes;
}

function asmLoader(org, progSrc, progLen, usr) {
  const usrBytes = [...usr].join(",");
  return assemble(`
        .org $${org.toString(16)}
        bit $c006
        lda $e000
        cmp #$4c
        bne bad
        lda $e001
        cmp #$34
        bne bad
        lda $e002
        cmp #$b2
        bne bad
        lda $b405
        cmp #$4c
        bne bad
        lda $b406
        cmp #$da
        bne bad
        lda $b407
        cmp #$b4
        bne bad
        jmp copy
bad:    ldx #0
bad1:   lda msg,x
        beq bad2
        ora #$80
        jsr $fded
        inx
        bne bad1
bad2:   brk
msg:    .byte "3RIC ROM MISMATCH", 0

copy:   lda #<${progSrc}
        sta $06
        lda #>${progSrc}
        sta $07
        lda #<${PROG_BASE}
        sta $08
        lda #>${PROG_BASE}
        sta $09
        lda #<${progLen}
        sta $04
        lda #>${progLen}
        sta $05
        ldy #0
cloop:  lda $04
        ora $05
        beq cdone
        lda ($06),y
        sta ($08),y
        inc $06
        bne cs1
        inc $07
cs1:    inc $08
        bne cd1
        inc $09
cd1:    lda $04
        bne cl1
        dec $05
cl1:    dec $04
        bra cloop
cdone:  stz $0800

        ldx #$ff
        stx $79
        ldx #$fb
        txs
        lda #$34
        ldy #$b2
        sta $01
        sty $02
        sta $04
        sty $05
        lda #$11
        ldy #$9d
        sta $06
        sty $07
        lda #$e4
        ldy #$9e
        sta $08
        sty $09
        lda #$4c
        sta $00
        sta $03
        sta $93
        sta $0a
        lda #$ba
        ldy #$b4
        sta $0b
        sty $0c
        lda #40
        sta $51
        lda #$0e
        sta $52
        ldx #$1c
chr:    lda $b20f,x
        sta $b1,x
        dex
        bne chr
        lda #3
        sta $92
        txa
        sta $a7
        sta $57
        sta $17
        lda #1
        sta $01fc
        sta $01fd
        ldx #$58
        stx $55

        ldy #${usr.length - 1}
usr:    lda uimg,y
        sta $${USR.toString(16)},y
        dey
        bpl usr
        lda #$4c
        sta $0a
        lda #<$${USR.toString(16)}
        sta $0b
        lda #>$${USR.toString(16)}
        sta $0c

        lda #$01
        sta $6a
        lda #$08
        sta $6b
        lda #0
        sta $76
        sta $72
        sta $6c
        lda #$90
        sta $77
        sta $73
        lda #$37
        sta $6d
        jsr $92d9
        stz $b9
        lda #$08
        sta $ba
        jmp $940d
uimg:   .byte ${usrBytes}
`);
}

function asmStub(src, len, dest) {
  return assemble(`
        .org $0800
        lda #<${len}
        sta $00
        lda #>${len}
        sta $01
        lda #<${src}
        sta $02
        lda #>${src}
        sta $03
        lda #<${dest}
        sta $04
        lda #>${dest}
        sta $05
        ldy #0
sloop:  lda $00
        ora $01
        beq sgo
        lda ($02),y
        sta ($04),y
        inc $02
        bne ss
        inc $03
ss:     inc $04
        bne sd
        inc $05
sd:     lda $00
        bne sl
        dec $01
sl:     dec $00
        bra sloop
sgo:    jmp ${dest}
`);
}

export function buildPrg(program) {
  const usr = usrStub();
  if (usr.length > 48) throw new Error("USR stub grew into the tone routine");
  let loader = asmLoader(0x3800, 0, program.length, usr);
  let stub = asmStub(0, loader.bytes.length, 0x3800);
  const progSrc = 0x0800 + stub.bytes.length + loader.bytes.length;
  // The program image sits in memory until it is copied. Keep the running
  // loader above that image and above the copied program.
  const loaderOrg = (Math.max(progSrc + program.length, PROG_BASE + program.length) + 0x110) & ~0xff;
  const loader2 = asmLoader(loaderOrg, progSrc, program.length, usr);
  const stub2 = asmStub(0x0800 + stub.bytes.length, loader2.bytes.length, loaderOrg);
  if (loader2.bytes.length !== loader.bytes.length || stub2.bytes.length !== stub.bytes.length) {
    throw new Error("loader size changed when addresses were filled in");
  }
  loader = loader2;
  stub = stub2;
  const prg = new Uint8Array(stub.bytes.length + loader.bytes.length + program.length);
  prg.set(stub.bytes, 0);
  prg.set(loader.bytes, stub.bytes.length);
  prg.set(program, stub.bytes.length + loader.bytes.length);
  if (loaderOrg < progSrc + program.length) throw new Error("loader overlaps the program image");
  return { prg, progSrc, loaderOrg };
}

export function convert(disk) {
  const { bytes, end } = readDisk(disk);
  const built = buildPrg(bytes);
  return { ...built, program: bytes, programEnd: end, lomem: LOMEM, memsiz: MEMSIZ };
}

function main() {
  const [diskPath, outPath] = process.argv.slice(2);
  if (!diskPath || !outPath) {
    console.error("usage: node codegen/tools/port-lemonade.mjs <lemonade_stand.dsk[.gz]> <LEMONADE.PRG>");
    process.exit(1);
  }
  const built = convert(fs.readFileSync(diskPath));
  fs.writeFileSync(outPath, built.prg);
  console.log(`LEMONADE.PRG ${built.prg.length} bytes, program $${PROG_BASE.toString(16)}-$${built.programEnd.toString(16)}`);
  console.log("BRUN LEMONADE.PRG 0800");
}

if (process.argv[1] && process.argv[1].endsWith("port-lemonade.mjs")) main();
