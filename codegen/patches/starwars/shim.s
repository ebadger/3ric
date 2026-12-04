; Star Wars for 3RIC - SD RWTS replacement.
;
; The DOS wrapper at $B7B5 calls $BD00 with Y/A pointing at the IOB. The
; converter redirects that call here. The original IOB contract is kept:
; +4 track, +5 sector, +8/+9 buffer, +$0C command and +$0D status.

SD_READ     = $E1B9
SD_WRITE    = $E21C
SDBUF       = $C800
PORT_BASE   = $CFF0

        .org $CB20

rwts_entry:
        sty $48
        sta $49
        sta iob+1
        sty iob
        ldx #9
rw_save:
        lda $B0,x
        sta zsave,x
        dex
        bpl rw_save
        ldy #$0C
        lda ($48),y
        bne rw_cmd
        jmp rw_ok
rw_fail:
        jmp rw_bad
rw_cmd:
        cmp #3
        bcs rw_fail
        ldy #4
        lda ($48),y
        cmp #35
        bcs rw_fail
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
        bcs rw_fail
        clc
        adc idx
        sta idx
        bcc rw_half
        inc idx+1
rw_half:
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
        bit $C082
        bit $C082
        jsr SD_READ
        bit $C082
        bit $C082
        lda iob
        sta $48
        lda iob+1
        sta $49
        lda half
        clc
        adc #>SDBUF
        sta rw_rd+2
        sta rw_wr+2
        ldy #8
        lda ($48),y
        sta $B8
        iny
        lda ($48),y
        sta $B9
        ldy #$0C
        lda ($48),y
        cmp #2
        beq rw_write
        ldy #0
rw_rd:
        lda SDBUF,y
        sta ($B8),y
        iny
        bne rw_rd
        bra rw_ok
rw_write:
        ldy #0
rw_wl:
        lda ($B8),y
rw_wr:
        sta SDBUF,y
        iny
        bne rw_wl
        lda #<SDBUF
        sta $B8
        lda #>SDBUF
        sta $B9
        bit $C082
        bit $C082
        jsr SD_WRITE
        bit $C082
        bit $C082
        lda iob
        sta $48
        lda iob+1
        sta $49
rw_ok:
        lda #0
        bra rw_done
rw_bad:
        lda #$40
rw_done:
        ldy #$0D
        sta ($48),y
        pha
        ldx #9
rw_rest:
        lda zsave,x
        sta $B0,x
        dex
        bpl rw_rest
        pla
        cmp #1
        rts

half:   .byte 0
idx:    .word 0
iob:    .word 0
zsave:  .res 10
rwts_end:
