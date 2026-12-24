; Sargon III for 3RIC - SD-card replacement for the DOS 3.3 RWTS at $BD00.
;
; Both of the game's entries arrive with Y = IOB low, A = IOB high.
; $B7B5 is PHP / SEI / JSR $BD00 and turns the carry into the usual
; RWTS return. $03D9 is JMP $BD00, which the boot's copy of logical
; sector 2 plants at $0300, and the file code calls it immediately
; after JSR $03E3 (LDA #$B7 / LDY #$E8 / RTS, the IOB at $B7E8).
;
; The IOB is the DOS 3.3 one: +4 track, +5 sector, +8/+9 buffer,
; +$0C command (0 seek, 1 read, 2 write), +$0D status. Track and
; sector are logical, which is the .dsk order. One drive: the drive
; byte is ignored, so a "insert game disk" prompt still addresses
; SARGON.DSK. Format returns status $40 and does not erase the image.
;
; A 256-byte sector is one half of SD sector base+(T*16+S)/2. The
; loader stored that base at $CFF0. $B0-$B9 and $48/$49 are saved.
; The game leaves ROM mapped; $9000-$BFFF is the BASIC overlay turned
; off by the loader, and the shim never banks.

SD_READ     = $E1B9
SD_WRITE    = $E21C
SDBUF       = $C800
PORT_BASE   = $CFF0

        .org $BD00

shim_entry:
        php
        sei
        sty $48
        sta $49
        sta iob+1
        sty iob
        ldx #9
sh_save:
        lda $B0,x
        sta zsave,x
        dex
        bpl sh_save
        ldy #$0C
        lda ($48),y
        bne sh_cmd
        jmp sh_ok
sh_fail:
        jmp sh_bad
sh_cmd:
        cmp #3
        bcs sh_fail             ; format and anything above write
        ldy #4
        lda ($48),y
        cmp #35
        bcs sh_fail
        asl a
        asl a
        asl a
        asl a
        sta idx
        lda #0
        rol a
        sta idx+1
        ldy #5
        lda ($48),y
        cmp #16
        bcs sh_fail
        clc
        adc idx
        sta idx
        bcc sh_half
        inc idx+1
sh_half:
        lda idx
        and #1
        sta half
        lsr idx+1
        ror idx
        clc
        lda idx
        adc PORT_BASE
        sta $B0
        lda idx+1
        adc PORT_BASE+1
        sta $B1
        lda #0
        adc PORT_BASE+2
        sta $B2
        lda #0
        adc PORT_BASE+3
        sta $B3
        lda #<SDBUF
        sta $B8
        lda #>SDBUF
        sta $B9
        jsr SD_READ
        lda iob
        sta $48
        lda iob+1
        sta $49
        lda half
        clc
        adc #>SDBUF
        sta sh_rd+2
        sta sh_wr+2
        ldy #8
        lda ($48),y
        sta $B8
        iny
        lda ($48),y
        sta $B9
        ldy #$0C
        lda ($48),y
        cmp #2
        beq sh_write
        ldy #0
sh_rd:
        lda SDBUF,y
        sta ($B8),y
        iny
        bne sh_rd
        bra sh_ok
sh_write:
        ldy #0
sh_wl:
        lda ($B8),y
sh_wr:
        sta SDBUF,y
        iny
        bne sh_wl
        lda #<SDBUF
        sta $B8
        lda #>SDBUF
        sta $B9
        jsr SD_WRITE
        lda iob
        sta $48
        lda iob+1
        sta $49
sh_ok:
        lda #0
        bra sh_done
sh_bad:
        lda #$40
sh_done:
        ldy #$0D
        sta ($48),y
        pha
        ldx #9
sh_rest:
        lda zsave,x
        sta $B0,x
        dex
        bpl sh_rest
        pla
        plp
        cmp #1                  ; carry set when the status byte is $40
        rts

half:   .byte 0
idx:    .word 0
iob:    .word 0
zsave:  .res 10
shim_end:
