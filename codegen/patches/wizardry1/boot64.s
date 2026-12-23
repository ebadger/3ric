; SYSTEM.INTERP: $8C00-$BBFF -> bank 2 and high RAM, $BC00-$BFFF
; already in place. Its floppy routines straddle the live video tables.
enter_runtime:
        stz PTR
        lda #>RT_LOAD
        sta PTR+1
        stz SUM1
        stz SUM2
        ldx #RT_PAGES
        ldy #0
check_page:
        lda (PTR),y
        clc
        adc SUM1
        adc #0
        sta SUM1
        clc
        adc SUM2
        adc #0
        sta SUM2
        iny
        bne check_page
        inc PTR+1
        dex
        bne check_page
        lda SUM1
        cmp #RT_SUM1
        bne wrong_interp
        lda SUM2
        cmp #RT_SUM2
        beq pack_map
wrong_interp:
        jmp bad_rt

; Pack the checked FAT chain before replacing it with the interpreter.
; Six parallel arrays of 128 entries at $E2B0-$E5AF: first logical block
; and first LBA of each contiguous run. TABP still points past CLTAB.
pack_map:
        lda $C08B
        lda $C08B
        lda #<CLTAB
        sta PTR
        lda #>CLTAB
        sta PTR+1
        stz NLEFT               ; current logical block
        stz NLEFT+1
        ldx #$FF
        bra new_run
check_next:
        ldy #3
compare_lba:
        lda (PTR),y
        cmp LBA,y
        bne new_run
        dey
        bpl compare_lba
        bra advance
new_run:
        inx
        bpl room
        ldx #msg_frag-msgs
        jmp fail
room:
        lda NLEFT
        sta RUNS,x
        lda NLEFT+1
        sta RUNS+$80,x
        ldy #0
        lda (PTR),y
        sta RUNS+$100,x
        iny
        lda (PTR),y
        sta RUNS+$180,x
        iny
        lda (PTR),y
        sta RUNS+$200,x
        iny
        lda (PTR),y
        sta RUNS+$280,x
advance:
        clc
        lda NLEFT
        adc SPC
        sta NLEFT
        bcc no_carry
        inc NLEFT+1
no_carry:
        clc
        phx
        ldx #4
        ldy #0
        lda SPC
expected_lba:
        adc (PTR),y
        sta LBA,y
        iny
        lda #0
        dex
        bne expected_lba
        plx
        clc
        lda PTR
        adc #4
        sta PTR
        bcc test_end
        inc PTR+1
test_end:
        lda PTR
        cmp TABP
        bne check_next
        lda PTR+1
        cmp TABP+1
        bne check_next
        stx LAST_RUN
        lda #$4C
        sta SL_MAP
        lda #<MAP_RUN
        sta SL_MAP+1
        lda #>MAP_RUN
        sta SL_MAP+2

; ROM reads keep the NMI vector valid throughout installation. Leave
; $E000-$E260 for the shim and $E291-$E5B0 for its holes and map.
        lda $C081
        lda $C081
        ldx #$61
video:
        lda $9E00,x
        sta $E200,x
        inx
        cpx #$91
        bne video
        ldx #$B1
dispatch:
        lda $A100,x
        sta $E500,x
        inx
        bne dispatch
        lda #>RT_LOAD
        ldy #$D0
        ldx #16
        jsr install
        lda #$A2
        ldy #$E6
        ldx #26
        jsr install

        lda #$4C
        sta DISK_BODY
        lda #<INTERP_DISK
        sta DISK_BODY+1
        lda #>INTERP_DISK
        sta DISK_BODY+2
        lda #BANK2SIG_VALUE     ; bank 1 holds font data, not a spare page
        sta $DFFF
        jsr install_vectors

        lda #$60                ; slot 6, drive 1, no auxiliary RAM
        sta $FB
        sta $FC67
        stz $FC75
        stz $FA
        stz $FC
        stz $FE
        lda #5
        sta $FBE4
        stz $FC24
        lda #$C6
        sta $F3
        lda #$DE
        sta $F6
        lda #$BC
        sta $F7
        lda $C080
        jmp $BC00

install:
        sta PTR+1
        sty DST+1
        stz PTR
        stz DST
        ldy #0
install_byte:
        lda (PTR),y
        sta (DST),y
        iny
        bne install_byte
        inc PTR+1
        inc DST+1
        dex
        bne install_byte
        rts
