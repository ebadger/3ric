; Front L (attract/scores) and G (play) share $DE00. Only dispatch from
; permanent RAM. The game's restart and stage changes are jumps, not calls.
STAGE       = $FF14
FAT_SIZE    = $CC10
FAT_END     = $CC35
FAT_OFFSET  = $CC3B
FAT_NAME    = $CD70
DEST        = $BC
ENTRY       = $B8
SOURCE      = $06
TARGET      = $08

        .org $BB00
dispatch:
        cld
        ldx #$FF
        txs
        stz KEY_TICKS
        bit $C054
        lda STAGE
        bne stage_load
        stz playing
        ldx #TITLE
        jsr read_file
        lda #$80
        ldy #$DE
        ldx #9
        jsr copy_pages
        jsr $E6BD              ; L copies the converted $6000 title to page 1
        bit $C052
        bit $C057
        bit $C050
        jmp $DE00

stage_load:
        lda playing
        bne next_stage
        inc playing
        stz $0300
        stz $0301
        stz $0302
        stz $0303
        stz $FFE2
        stz $FFE3
        lda #2
        sta $FFD5
        ldx #GAME
        jsr read_file
        ldx #ACTORS
        jsr read_file
next_stage:
        ldx #ENEMIES
        jsr load_cast
        lda STAGE
        clc
        adc #LEVEL1-1
        tax
        jsr read_file
        ; Stage the room maps and spawn list in the not-yet-drawn cache.
        ; The 128 converted tiles stay at $1800. G still reads bank 1 $DF00.
        lda #$0E
        ldy #$9E
        ldx #10
        jsr copy_pages
        lda $C08B
        lda $C08B
        ldx #0
spawns:
        lda $0D00,x
        sta $DF00,x
        inx
        cpx #$FF               ; leave the resident's $DFFF signature alone
        bne spawns
        lda $C083
        lda $C083
        jmp $DE00

; Only the boss is spawned in the last room. Its frames reuse the ordinary
; extra enemies' slots, not the player and shared actors (IDs 0-89).
boss:
        lda STAGE
        clc
        adc #BOSS1-1
        tax
load_cast:
        jsr read_file
        ldx #31
cast_table:
        lda $9D00,x
        sta $D900+90,x
        lda $9D20,x
        sta $DA00+90,x
        lda $9D40,x
        sta $DB00+90,x
        lda $9D60,x
        sta $DC00+90,x
        lda $9D80,x
        sta $DD00+90,x
        dex
        bpl cast_table
        rts

; A/Y = source/destination page, X = page count.
copy_pages:
        sta SOURCE+1
        sty TARGET+1
        stz SOURCE
        stz TARGET
        ldy #0
copy_byte:
        lda (SOURCE),y
        sta (TARGET),y
        iny
        bne copy_byte
        inc SOURCE+1
        inc TARGET+1
        dex
        bne copy_byte
        rts

; Use FLOAD's FAT32 calls directly. All loads are whole pages and read-only.
; X indexes the converter's file table. $B0-$BF belongs to DOS throughout.
read_file:
        stx file_id
        lda $C081
        lda $C081
        jsr $ECEA
        ldx file_id
        ldy name_at,x
        ldx #0
copy_name:
        lda names,y
        sta FAT_NAME,x
        iny
        inx
        cpx #11
        bne copy_name
        jsr $E9A0
        bcs invalid
        ldy #11
        lda (ENTRY),y
        and #$18
        bne invalid
        jsr $E7B4
        lda FAT_SIZE
        ora FAT_SIZE+2
        ora FAT_SIZE+3
        bne invalid
        ldx file_id
        lda FAT_SIZE+1
        cmp pages,x
        beq size_ok
invalid:
        jmp load_error
size_ok:
        dec a
        sta FAT_END+1
        lda #$FF
        sta FAT_END            ; last offset is inclusive
        stz FAT_OFFSET
        stz FAT_OFFSET+1
        stz DEST
        lda starts,x
        sta DEST+1
        jsr $EB69
        lda $C083
        lda $C083
        ; A short read can return carry clear. Check the actual destination,
        ; including the newly mapped language-card code, before using it.
        ldx file_id
        lda starts,x
        sta SOURCE+1
        stz SOURCE
        stz sum
        stz sum2
        lda pages,x
        tax
        ldy #0
sum_loop:
        lda (SOURCE),y
        clc
        adc sum
        sta sum
        clc
        adc sum2
        sta sum2
        iny
        bne sum_loop
        inc SOURCE+1
        dex
        bne sum_loop
        lda DEST
        bne load_error
        lda DEST+1
        cmp SOURCE+1
        bne load_error
        ldx file_id
        lda sum
        cmp sums,x
        bne load_error
        lda sum2
        cmp sums2,x
        bne load_error
        rts

load_error:
        bit $C082
        bit $C054
        bit $C051
        ldx #0
        lda #$A0
clear_text:
        sta $0400,x
        sta $0500,x
        sta $0600,x
        sta $0700,x
        inx
        bne clear_text
show_error:
        lda message,x
        ora #$80
        sta $0400,x
        inx
        cpx #message_end-message
        bne show_error
        ldx file_id
        ldy name_at,x
        ldx #0
show_name:
        lda names,y
        ora #$80
        sta $0480,x
        iny
        inx
        cpx #11
        bne show_name
stopped:
        bra stopped
message: .byte "BAD DUDES: CHECK SD FILE"
message_end:
playing: .byte 0
file_id: .byte 0
sum:     .byte 0
sum2:    .byte 0
