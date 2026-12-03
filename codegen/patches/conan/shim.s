; Conan for 3RIC - SD-card replacement for DOS 3.3 RWTS at $BD00.
;
; Callers enter the way DOS does: A/Y = the IOB, JSR $BD00 (or JSR $B7B5,
; which does that). The IOB is the usual one: +2 drive, +4 track, +5 sector,
; +8/+9 buffer, +$0C command (0 seek, 1 read, 2 write), +$0D status.
; Track and sector are DOS 3.3 logical, the sector order of the .dsk images.
;
; The Disk II select is bit 0 of the drive byte: odd is CONAN1.DSK, even is
; CONAN2.DSK. The picture prompt at $89E7 is patched to JSR flip_wait, which
; waits for a key and rewrites sh_side so later reads come from CONAN2. A
; 256-byte sector is one half of SD sector base+(T*16+S)/2.
; sd_readsector / sd_writesector ($E1B9 / $E21C) move 512 bytes between the
; card (LBA in $B0-$B3) and ($B8). A write is a read-modify-write. $B0-$B9
; are saved. Y is preserved. The game leaves ROM mapped.

SD_READ     = $E1B9
SD_WRITE    = $E21C
SDBUF       = $C800
PORT_BASE   = $CFF0
; Scratch beside the loader's LBA table. The game never addresses $Cxxx as RAM.
WHICH       = $CFD0
HALF        = $CFD1
IDX         = $CFD2
ZSAVE       = $CFD4

        .org $BD00

shim_entry:
        sty $48
        sta $49
        phy
        ldx #9
sh_save:
        lda $B0,x
        sta ZSAVE,x
        dex
        bpl sh_save
        ldy #2
        lda ($48),y
        lsr a
        bcc sh_d2
sh_side:
        lda #0
        bra sh_set
sh_d2:
        lda #4
sh_set:
        sta WHICH
        ldy #$0C
        lda ($48),y
        beq sh_ok
        cmp #3
        bcs sh_bad
        jsr locate
        bcs sh_bad
        jsr add_base
        jsr read_card
        jsr point_buf
        lda HALF
        clc
        adc #>SDBUF
        sta sh_rd+2
        sta sh_wr+2
        ldy #$0C
        lda ($48),y
        cmp #2
        beq sh_w0
        ldy #0
sh_rd:
        lda SDBUF,y
        sta ($B8),y
        iny
        bne sh_rd
        bra sh_ok
sh_w0:
        ldy #0
sh_w:
        lda ($B8),y
sh_wr:
        sta SDBUF,y
        iny
        bne sh_w
        jsr write_card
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
        lda ZSAVE,x
        sta $B0,x
        dex
        bpl sh_rest
        pla
        ply
        cmp #1
        rts

; Carry set when the track or sector is out of range. idx = (T*16+S)/2.
locate:
        ldy #4
        lda ($48),y
        cmp #35
        bcs loc_no
        asl a
        asl a
        asl a
        asl a
        sta IDX
        lda #0
        rol a
        sta IDX+1
        ldy #5
        lda ($48),y
        cmp #16
        bcs loc_no
        clc
        adc IDX
        sta IDX
        bcc loc_h
        inc IDX+1
loc_h:
        lda IDX
        and #1
        sta HALF
        lsr IDX+1
        ror IDX
        clc
        rts
loc_no:
        sec
        rts

point_buf:
        ldy #8
        lda ($48),y
        sta $B8
        iny
        lda ($48),y
        sta $B9
        rts

add_base:
        ldx WHICH
        clc
        lda IDX
        adc PORT_BASE,x
        sta $B0
        lda IDX+1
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

shim_end:

; The side-2 prompt. Sits at $BE00, which the game never loads over: boot
; fills it with RWTS the shim replaces, and no later read uses the page.
; Rewrites the odd-drive select, then waits for a key the way $89E7 did.
        .org $BE00
flip_wait:
        lda #4
        sta sh_side+1
flip_spin:
        lda $C000
        bpl flip_spin
        bit $C010
        rts

; The SNES-to-joystick adapter latches buttons only when $C070 is read.
; These replace the game's button loads and leave A/X/Y and the flags as
; the load itself would have.
joy_a:
        bit $C070
        lda $C061
        rts
joy_x:
        bit $C070
        ldx $C061
        rts
joy_y:
        bit $C070
        ldy $C061
        rts
flip_end:
