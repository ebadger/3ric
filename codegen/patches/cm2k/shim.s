; Chessmaster 2000 for 3RIC - SD-card replacement for the game's RWTS.
;
; The game enters DOS 3.3 RWTS with A/Y = the IOB and JMP $1C00 (the caller
; of the $8F62 wrapper did the JSR, so RWTS returns with RTS). The IOB is
; the usual one: +4 track, +5 sector, +8/+9 buffer, +$0C command
; (0 seek, 1 read, 2 write), +$0D status. Track and sector are DOS 3.3
; logical, which is the sector order of the .dsk images.
;
; CM2K1.DSK and CM2K2.DSK are the original 140 KB images. The loader proved
; each contiguous and stored its first SD sector at PORT_BASE. A 256-byte
; sector is one half of SD sector base+(T*16+S)/2. The ROM's
; sd_readsector/sd_writesector move 512 bytes between the card (LBA in
; $B0-$B3) and ($B8). A write is a read-modify-write of that sector.
;
; The game is one drive: PORT_DISK is which image is inserted. The loader
; points the "press a key" of the insert-disk prompt at TOGGLE, which swaps
; the image and returns a key so the game's own retry reads the other disk.
;
; Disk calls happen both with language-card RAM mapped (the $D000 load, and
; play) and with ROM mapped ($C081, the printer path). $E000 in RAM is never
; the ROM byte after the game's 64K test, so the byte there says which one
; is mapped. RAM is always bank 2 ($C083); the loaded program never touches
; bank 1. ROM zero page $B0-$B9 is saved.

SD_READ     = $E1B9
SD_WRITE    = $E21C
SDBUF       = $C800
PORT_BASE   = $CFF0
PORT_DISK   = $CFF8

        .org $1C00

shim_entry:
        php
        sei
        sty $48                 ; IOB pointer, as the RWTS this replaces did
        sta $49
        ldx #9
sh_save:
        lda $B0,x
        sta zsave,x
        dex
        bpl sh_save
        lda $E000               ; RAM (bank 2) or ROM?
        sta seen
        bit $C082
        bit $C082
        lda $E000
        cmp seen
        bne sh_ram
        lda #$81                ; ROM reads, writes still on ($C081)
        bra sh_mode
sh_ram:
        lda #$83                ; bank 2 read/write
sh_mode:
        sta lcmode
        ldy #$0C
        lda ($48),y
        beq sh_okj              ; seek
        cmp #3
        bcs sh_badj             ; format and anything else fail
        ldy #4
        lda ($48),y
        cmp #35
        bcs sh_badj
        asl a
        asl a
        asl a
        asl a                   ; T*16, bit 8 in carry
        sta idx
        lda #0
        rol a
        sta idx+1
        ldy #5
        lda ($48),y
        cmp #16
        bcs sh_badj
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
        jsr add_base
        jsr read_card
        lda half
        clc
        adc #>SDBUF
        sta sh_rd+2
        sta sh_wr+2
        jsr point_buf
        ldy #$0C
        lda ($48),y
        cmp #2
        beq sh_write
        jsr lc_on
        ldy #0
sh_rd:
        lda SDBUF,y
        sta ($B8),y
        iny
        bne sh_rd
        bra sh_okj
sh_write:
        jsr lc_on               ; the caller's buffer may be language-card RAM
        ldy #0
sh_wl:
        lda ($B8),y
sh_wr:
        sta SDBUF,y
        iny
        bne sh_wl
        jsr rom_on
        jsr write_card
sh_okj:
        lda #0
        bra sh_done
sh_badj:
        lda #$40                ; DOS RWTS drive error
sh_done:
        pha
        ldy #$0D
        pla
        sta ($48),y
        pha
        jsr lc_on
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

; The insert-disk prompt's key wait. Swap images and hand back Space.
toggle:
        lda PORT_DISK
        eor #1
        sta PORT_DISK
        lda #$A0
        rts

; ($B8) = IOB buffer. Uses Y.
point_buf:
        ldy #8
        lda ($48),y
        sta $B8
        iny
        lda ($48),y
        sta $B9
        rts

; Map LC the way the call arrived. $C082 is already selected around SD calls.
lc_on:
        ldx lcmode
        lda $C000,x
        lda $C000,x
        rts

rom_on:
        bit $C082
        bit $C082
        rts

; $B0-$B3 = PORT_BASE[PORT_DISK] + idx. idx is the 512-byte sector in the image.
add_base:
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

read_card:
        lda #<SDBUF
        sta $B8
        lda #>SDBUF
        sta $B9
        jmp SD_READ

write_card:
        lda #<SDBUF
        sta $B8
        lda #>SDBUF
        sta $B9
        jmp SD_WRITE

seen:       .byte 0
half:       .byte 0
idx:        .word 0
lcmode:     .byte 0
zsave:      .res 10
shim_end:
