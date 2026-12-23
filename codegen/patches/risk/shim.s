; Risk v1.4. Bank 2 holds the game's drawing code at $D000-$DFFF.
; Only the resident ROM bridge leaves this mapping during play.
BUF         = $C800
ENTRY       = $96               ; pointer expected by Risk's name renderer
NAME        = $BCFF             ; length, then high-bit characters
CONFIG      = $BCC0
COUNT       = $FD

        .org $E000

; $B513 has already decoded the overlay table. Block 8 is sector 1
; of RISK.BIN. Leave $D370 alone: here it is code, not ProDOS status.
load_run:
        phx
        phy
        lda $B588
        sec
        sbc #7
        tax
        ldy $B587
run_loop:
        cpx #GAME_SECTORS
        bcs bad_io
        cpy #$08
        bcc bad_io
        cpy #$B3
        bcs bad_io
        jsr read_game
        inx
        iny
        iny
        dec $24
        bne run_loop
        ply
        plx
        lda #1
        sec
        rts

bad_io:
        bit $C051
        bit $C054
        bit $C052
        ldx #0
io_message:
        lda msg_io,x
        ora #$80
        sta $0400,x
        inx
        cpx #msg_end-msg_io
        bne io_message
io_stop:
        bra io_stop
msg_io: .text "RISK: INVALID SD TRANSFER"
msg_end:

; X = sector within the file, Y = destination/source page. The ROM
; uses $B0-$B3 and $B8/$B9, which include Risk's random-number state.
read_game:
        clc
        lda #>GAME_TABLE
        bra transfer
write_save:
        cpx #SAVE_SECTORS
        bcs bad_io
        sec
        bra save_io
read_save:
        cpx #SAVE_SECTORS
        bcs bad_io
        clc
save_io:
        lda #>SAVE_TABLE
transfer:
        sta fetch+2
        sty page
        phx
        phy
        php
        ldy #15
save_zp:
        lda $B0,y
        sta zsave,y
        dey
        bpl save_zp
        stz $B8
        lda page
        sta $B9
        ldy #0
fetch:
        lda GAME_TABLE,x
        sta $B0,y
        inc fetch+2
        iny
        cpy #4
        bne fetch
        plp
        bcs write
        jsr READ_CARD
        bra restore_zp
write:
        jsr WRITE_CARD
restore_zp:
        ldx #15
restore_byte:
        lda zsave,x
        sta $B0,x
        dex
        bpl restore_byte
        ply
        plx
        rts

; The browser reserves Ctrl-F. Text entry uses a different keyboard poll.
command_key:
        and #$7F
        cmp #'F'
        bne key_done
        lda #6
key_done:
        sta $10
        rts

; Risk's own SAVE CONFIGURATION builds 22 bytes, the first $FF when
; valid. Keep the header and all bytes outside the record unchanged.
read_header:
        ldx #0
        ldy #>BUF
        jmp read_save
load_config:
        jsr read_header
        lda BUF+8
        cmp #$FF
        bne no_config
        ldx #21
config_in:
        lda BUF+8,x
        sta CONFIG,x
        dex
        bpl config_in
        stz $BCD0               ; keyboard
        clc
        rts
no_config:
        sec
        rts
save_config:
        jsr read_header
        ldx #21
config_out:
        lda CONFIG,x
        sta BUF+8,x
        dex
        bpl config_out
        ldx #0
        ldy #>BUF
        jmp write_save

; Sector 1 is 32 entries of 16 bytes each. Length zero means free.
read_index:
        ldx #1
        ldy #>BUF
        jsr read_save
        stz slot
        rts
point:
        lda slot
        asl a
        asl a
        asl a
        asl a
        sta ENTRY
        lda #>BUF
        adc #0
        sta ENTRY+1
        lda (ENTRY)
        rts
next_slot:
        inc slot
        lda slot
        cmp #32
        rts
list_games:
        jsr read_index
        stz COUNT
list_loop:
        jsr point
        beq list_next
        jsr $8A7B               ; draw the counted name at row/column COUNT
        inc COUNT
list_next:
        jsr next_slot
        bcc list_loop
        clc
        rts

; On a miss, remember the first empty slot for a new name. Risk supplies
; the same uppercase characters for save, restore and delete.
find_game:
        jsr read_index
        lda #$FF
        sta empty
find_loop:
        jsr point
        bne compare
        lda empty
        bpl find_next
        lda slot
        sta empty
        bra find_next
compare:
        cmp NAME
        bne find_next
        tay
name_loop:
        lda NAME,y
        and #$7F
        cmp (ENTRY),y
        bne find_next
        dey
        bne name_loop
        clc
        rts
find_next:
        jsr next_slot
        bcc find_loop
        rts                     ; carry set

save_game:
        jsr find_game
        bcc put_game
        lda empty
        bmi full
        sta slot
        jsr point
put_game:
        jsr first_sector
put_loop:
        jsr write_save
        jsr advance
        bne put_loop
        ldy NAME                ; publish the name after all three writes
put_name:
        lda NAME,y
        and #$7F
        sta (ENTRY),y
        dey
        bpl put_name
        bra write_index
full:
        jmp $87FA               ; Risk's "please delete a file" prompt
delete_game:
        jsr find_game
        bcs not_found
        lda #0
        sta (ENTRY)
write_index:
        ldx #1
        ldy #>BUF
        jmp write_save
restore_game:
        jsr find_game
        bcs not_found
        jsr first_sector
get_loop:
        jsr read_save
        jsr advance
        bne get_loop
        clc
        rts
not_found:
        jsr $5BB1
        jsr $5B33
        .byte "GAME NOT FOUND - PRESS RETUR",$CE
        jsr $5C23
        sec
        rts
first_sector:
        lda slot
        asl a
        adc slot
        adc #2
        tax
        ldy #$08
        rts
advance:
        inx
        iny
        iny
        cpy #$0E
        rts

confirm_quit:
        jsr $5BAE
        jsr $5B33
        .byte "QUIT TO 3RIC DOS",$BF
        lda $0A7E
        pha
        stz $0A7E               ; don't dispatch another overlay from the prompt
        jsr $5B09               ; yes/no, default no
        pla
        sta $0A7E
        bit $13
        bpl cancel
        jmp RETURN_TO_DOS
cancel:
        rts

page:   .byte 0
slot:   .byte 0
empty:  .byte 0
zsave:  .res 16
