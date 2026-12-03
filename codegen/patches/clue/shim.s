; Clue Master Detective for 3RIC - ProDOS READ_BLOCK / WRITE_BLOCK.
;
; The crack's loader (copied to $B800) and the relocated game call
; JSR $BF00 / .byte cmd / .word params. cmd $80 reads one ProDOS block and
; $81 writes one. The unit byte's high bit selects the image: clear is
; CLUE1.DSK (the program disk, slot 6 drive 1, $60), set is CLUE2.DSK
; (drive 2, $B0), which is where the game writes a module back and then
; reads it. A unit of 0 uses $BF30.
;
; A ProDOS block is two DOS-order sectors, DOS_FIRST/DOS_SECOND[block & 7]
; on track block/8. Each sector is one half of SD sector
; base+(track*16+sector)/2. A write reads that SD sector, replaces one
; half, and writes it back, so the other half survives.
;
; The body is in language-card RAM ($E000 is common to both banks and the
; game never loads it). Card calls go through the trampoline at $CFA0,
; because mapping ROM hides this code. On the way out, $D370 is set
; to 1 in both banks: the loader treats a read as failed unless that byte
; is 1, and it is the cracked ProDOS driver's status, not game data.
; $B0-$BF and $FE/$FF are saved. X and Y are preserved.

SDBUF       = $C800
PORT_BASE   = $CFF0
PORT_DISK   = $CFF8
LC_SOFT     = $CFF9
E_IO        = $27
E_BADCALL   = $01

        .org $E000

mli:
        stx savx
        sty savy
        php
        pla
        sta savedp
        sei
        lda $FE
        sta savefe
        lda $FF
        sta saveff
        pla
        sta $FE
        pla
        sta $FF
        ldy #1
        lda ($FE),y
        sta cmd
        iny
        lda ($FE),y
        sta par
        iny
        lda ($FE),y
        sta par+1
        tya                     ; Y = 3; return past the inline bytes
        clc
        adc $FE
        tay
        lda $FF
        adc #0
        pha
        phy
        ldx #15
sv:
        lda $B0,x
        sta zsave,x
        dex
        bpl sv
        lda cmd
        cmp #$80
        beq cmd_read
        cmp #$81
        beq cmd_write
        lda #E_BADCALL
        sta result
        bra mli_out
cmd_write:
        lda #1
        .byte $2C               ; BIT skips the LDA #0, leaving A = 1
cmd_read:
        lda #0
        sta writing
        jsr xfer
mli_out:
        ldx #15
rs:
        lda zsave,x
        sta $B0,x
        dex
        bpl rs
        lda savefe
        sta $FE
        lda saveff
        sta $FF
        lda savedp
        pha
        plp
        ldx savx
        ldy savy
        lda result
        beq mli_ok
        sec
        rts
mli_ok:
        clc
        rts

xfer:
        lda #0
        sta result
        lda par
        sta $B0
        lda par+1
        sta $B1
        ldy #1
        lda ($B0),y
        bne unit_have
        lda $BF30
unit_have:
        and #$80
        beq unit_front
        lda #1
unit_front:
        sta PORT_DISK
        ldy #2
        lda ($B0),y
        sta dest
        iny
        lda ($B0),y
        sta dest+1
        ldy #4
        lda ($B0),y
        sta blk
        iny
        lda ($B0),y
        sta blk+1
        cmp #2
        bcs xfer_bad
        cmp #1
        bne xfer_range
        lda blk
        cmp #$18                ; block >= $118 (280) does not fit a 140 KB disk
        bcs xfer_bad
xfer_range:
        lda blk
        and #7
        sta hidx
        lda blk
        sta tmp
        lda blk+1
        sta tmp+1
        lsr tmp+1
        ror tmp
        lsr tmp+1
        ror tmp
        lsr tmp+1
        ror tmp
        lda tmp
        sta trk
        ldx hidx
        lda dos1,x
        sta sec
        jsr one_half
        bcs xfer_done
        ldx hidx
        lda dos2,x
        sta sec
        jsr one_half
        bcs xfer_done
        jsr mark_ok
        lda #0
        sta result
xfer_done:
        rts
xfer_bad:
        lda #E_IO
        sta result
        bra xfer_done

one_half:
        jsr sector_lba
        lda #<SDBUF
        sta $B8
        lda #>SDBUF
        sta $B9
        jsr TRAMP_READ
        lda writing
        bne half_write
        lda half
        clc
        adc #>SDBUF
        sta rd_src+2
        lda dest
        sta $B8
        lda dest+1
        sta $B9
        ldy #0
rd_src:
        lda SDBUF,y
        sta ($B8),y
        iny
        bne rd_src
        inc dest+1
        clc
        rts
half_write:
        lda half
        clc
        adc #>SDBUF
        sta wr_dst+2
        lda dest
        sta $B8
        lda dest+1
        sta $B9
        ldy #0
wr_src:
        lda ($B8),y
wr_dst:
        sta SDBUF,y
        iny
        bne wr_src
        lda #<SDBUF
        sta $B8
        lda #>SDBUF
        sta $B9
        jsr TRAMP_WRITE
        inc dest+1
        clc
        rts

; $D370 = 1 in bank 1 and bank 2, then leave bank 2 mapped.
mark_ok:
        bit $C08B
        bit $C08B
        lda #1
        sta $D370
        bit $C083
        bit $C083
        lda #1
        sta $D370
        lda #$83
        sta LC_SOFT
        rts

sector_lba:
        lda trk
        sta idx
        stz idx+1
        ldx #4
sl_sh:
        asl idx
        rol idx+1
        dex
        bne sl_sh
        clc
        lda idx
        adc sec
        sta idx
        bcc sl_half
        inc idx+1
sl_half:
        lda idx
        and #1
        sta half
        lsr idx+1
        ror idx
        lda PORT_DISK
        asl a
        asl a
        tax
        clc
        lda idx
        adc PORT_BASE,x
        sta $B0
        lda idx+1
        adc PORT_BASE+1,x
        sta $B1
        lda #0
        adc PORT_BASE+2,x
        sta $B2
        lda #0
        adc PORT_BASE+3,x
        sta $B3
        rts

dos1:   .byte 0,13,11,9,7,5,3,1
dos2:   .byte 14,12,10,8,6,4,2,15
zsave:  .res 16

savx:   .byte 0
savy:   .byte 0
savedp: .byte 0
savefe: .byte 0
saveff: .byte 0
cmd:    .byte 0
result: .byte 0
writing:.byte 0
par:    .word 0
dest:   .word 0
blk:    .word 0
trk:    .byte 0
sec:    .byte 0
hidx:   .byte 0
half:   .byte 0
idx:    .word 0
tmp:    .word 0
shim_end:
