; Star Wars for 3RIC - SD RWTS replacement.
;
; The DOS wrapper at $B7B5 calls $BD00 with Y/A pointing at the IOB. The
; converter redirects that call here. The original IOB contract is kept:
; +4 track, +5 sector, +8/+9 buffer, +$0C command and +$0D status.

SD_READ     = $E1B9
SD_WRITE    = $E21C
SDBUF       = $C800
PORT_BASE   = $CFF0

        .org $CC40

rwts_entry:
        sty $48
        sta $49
        pha                     ; stack: IOB high
        phy                     ; stack: IOB low
        lda #0
        cmp $DE00
        bne rw_lc
        pha
        bra rw_save
rw_lc:
        lda #1
        pha                     ; stack: incoming LC-mode flag
rw_save:
        ldx #9
rw_save_b:
        lda $B0,x
        pha                     ; stack: B9..B0
        dex
        bpl rw_save_b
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
        sta $B0
        stz $B1
        ldx #4
rw_shift:
        asl $B0
        rol $B1
        dex
        bne rw_shift
        ldy #5
        lda ($48),y
        cmp #16
        bcs rw_fail
        clc
        adc $B0
        sta $B0
        bcc rw_half
        inc $B1
rw_half:
        lsr $B1
        ror $B0
        clc
        lda $B0
        adc PORT_BASE
        sta $B0
        lda $B1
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
        tsx
        lda $010B,x
        bne rw_read_lc
        bit $C082
        bit $C082
        bra rw_read_iob
rw_read_lc:
        bit $C08B
        bit $C08B
rw_read_iob:
        tsx
        lda $010C,x
        sta $48
        lda $010D,x
        sta $49
        ldy #5
        lda ($48),y
        and #1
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
        tsx
        lda $010B,x
        bne rw_write_lc
        bit $C082
        bit $C082
        bra rw_write_iob
rw_write_lc:
        bit $C08B
        bit $C08B
rw_write_iob:
        tsx
        lda $010C,x
        sta $48
        lda $010D,x
        sta $49
rw_ok:
        lda #0
        bra rw_done
rw_bad:
        lda #$40
rw_done:
        tay
        ldx #0
rw_rest:
        pla
        sta $B0,x
        inx
        cpx #10
        bne rw_rest
        pla                     ; incoming LC-mode flag
        pla                     ; IOB low
        pla                     ; IOB high
        tya
        ldy #$0D
        sta ($48),y
        cmp #1
        rts
rwts_end:
