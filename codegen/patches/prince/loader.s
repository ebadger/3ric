; POP0800.PRG. BRUN leaves the current directory mounted. Only this stage
; calls FAT32; after it, the renderer needs random access to single sectors.
OPEN_CD     = $ECEA
FIND        = $E9A0
OPEN_ENTRY  = $E7B4
SEEK        = $E3EB
READ        = $E1B9
LBA         = $B0
BUF         = $B8
NAME        = $CD70
NEXT        = $CC0C
SIZE        = $CC10
PREV        = $CC2C
SPC         = $CC32
DATA_LBA    = $CFF0
SAVE_LBA    = $CFF4

        .org $0800
        sei
        cld
        ldx #0
        ldy #0
        txa
sum:    clc
rom:    adc $E100,x
        bcc added
        iny
added:  inx
        bne sum
        inc rom+2
        bne sum
        cmp #<ROMSUM
        bne bad_rom
        cpy #>ROMSUM
        beq verified
bad_rom:
        ldx #0
        bra fail
bad_file:
        ldx #file_msg-messages
        bra fail
fragmented:
        ldx #chain_msg-messages
fail:   lda messages,x
        beq stopped
        ora #$80
        jsr $FDF0
        inx
        bra fail
stopped:
        bra stopped

verified:
        stz $CAFE
        bit $C007
        ldx #0
copy:   lda res_image,x
        sta $CF00,x
        inx
        bne copy
        lda SPC
        beq bad_file
        dec a
        and SPC
        bne bad_file

        ldx #0
        jsr open
        bcs bad_file
        lda remaining
        cmp #1
        bne bad_file
        lda remaining+1
        bne bad_file
        bit NEXT+3
        bpl bad_file
        ldx #3
keep_save:
        lda LBA,x
        sta SAVE_LBA,x
        dex
        bpl keep_save
        jsr header
        ldx #7
check_save:
        lda $9000,x
        cmp save_id,x
        bne bad_file
        dex
        bpl check_save

        ldx #11
        jsr open
        bcs bad_file
        lda remaining
        cmp #<SECTORS
        bne bad_file
        lda remaining+1
        cmp #>SECTORS
        bne bad_file
        ldx #3
keep_data:
        lda LBA,x
        sta DATA_LBA,x
        dex
        bpl keep_data

; SEEK returns this cluster in PREV, its FAT successor in NEXT, and marks
; end-of-chain by copying the low EOC byte into NEXT+3. SEC reuses a cached
; FAT sector, so this costs one read per 128 clusters, not per cluster.
chain:  sec
        lda remaining
        sbc SPC
        sta remaining
        lda remaining+1
        sbc #0
        sta remaining+1
        bcc last
        ora remaining
        beq last
        inc PREV
        bne compare
        inc PREV+1
        bne compare
        inc PREV+2
        bne compare
        inc PREV+3
compare:
        ldx #3
consecutive:
        lda PREV,x
        cmp NEXT,x
        bne bad_chain
        dex
        bpl consecutive
        sec
        jsr SEEK
        bra chain
bad_chain:
        jmp fragmented
last:   bit NEXT+3
        bpl bad_chain
        ldx #3
first:  lda DATA_LBA,x
        sta LBA,x
        dex
        bpl first
        jsr header
        ldx #7
check:  lda $9000,x
        cmp data_id,x
        bne bad_data
        dex
        bpl check

        bit $C010
        jsr advance
        ldx #$40
        lda #$60
        jsr load
        bit $C052
        bit $C055
        bit $C057
        bit $C050
        ldx #$60
        lda #$90
        jsr load
        bit $C081               ; read ROM, write bank 2 and shared high RAM
        bit $C081
        ldx #$D0
        lda #0
        jsr load
        bit $C089               ; read ROM, write bank 1
        bit $C089
        ldx #$D0
        lda #$E0
        jsr load
        bit $C082
        ldx #tail_end-tail-1
move:   lda tail,x
        sta $9000,x
        dex
        bpl move
        jmp $9000
bad_data:
        jmp bad_file

; Return the open file's first LBA and its exact length in sectors.
open:   lda #$18                ; exclude directories and volume labels
        cpx #0
        bne attr_mask
        ora #1                  ; never write a read-only save file
attr_mask:
        sta attrs+1
        ldy #0
name_loop:
        lda names,x
        sta NAME,y
        inx
        iny
        cpy #11
        bne name_loop
        jsr OPEN_CD
        jsr FIND
        bcs not_found
        ldy #11
        lda (BUF),y
attrs:  and #$18
        bne not_found
        jsr OPEN_ENTRY
        lda SIZE
        ora SIZE+3
        bne not_found
        lda SIZE+2
        lsr a
        sta remaining+1
        lda SIZE+1
        ror a                   ; carry rejects a partial last sector
        sta remaining
        rts
not_found:
        sec
        rts
header: stz BUF
        lda #$90
        sta BUF+1
        jmp READ
load:   sta limit
        stx BUF+1
block:  jsr READ
        jsr advance
        inc BUF+1
        inc BUF+1
        lda BUF+1
        cmp limit
        bne block
        rts
advance:
        inc LBA
        bne advanced
        inc LBA+1
        bne advanced
        inc LBA+2
        bne advanced
        inc LBA+3
advanced:
        rts

; Position-independent: the last run, $0400-$3FFF, overwrites this PRG.
tail:   lda #4
        sta BUF+1
more:   jsr READ
        inc LBA
        bne next_block
        inc LBA+1
        bne next_block
        inc LBA+2
        bne next_block
        inc LBA+3
next_block:
        inc BUF+1
        inc BUF+1
        lda BUF+1
        cmp #$40
        bne more
        bit $C083
        bit $C083
        jmp ENTER
tail_end:
limit:      .byte 0
remaining:  .word 0
names:      .text "PRINCE  SAVPRINCE  DAT"
save_id:    .text "POPSAVE1"
data_id:    .text "3RICPOP1"
messages:   .byte 13, "WRONG 3RIC ROM", 13, 0
file_msg:   .byte 13, "CHECK PRINCE.DAT AND PRINCE.SAV", 13, 0
chain_msg:  .byte 13, "NEED CONTIGUOUS PRINCE.DAT", 13, 0
res_image:
