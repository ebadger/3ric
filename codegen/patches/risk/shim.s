; Risk v1.4's ProDOS subset. The global page remains visible across ROM
; calls. The two sector maps are read-only once the loader has built them.
LBA         = $B0
PARAM       = $B4
ROW         = $B6
BUF         = $B8
PTR         = $BA
SECTOR      = $BC
LEFT        = $BD
SLOT        = $BE
NAMELEN     = $BF
STAGING     = $C800
CATALOG     = $F800             ; SAVES.DAT sector 1: 32 x (length + 15)
HEADER      = $FA00             ; SAVES.DAT sector 0
HAS_CONFIG  = HEADER+$10
CONFIG      = HEADER+$20
CFG_SLOT    = 32
DIR_SLOT    = 33
NO_FILE     = $46
IO_ERROR    = $27
READ        = $CA
WRITE       = $CB

        .org $BF00
        lda $DFFF               ; keep the caller's bank across the MLI
        bit $C08B
        bit $C08B
        jmp mli
read_card:
        bit $C089               ; ROM reads, LC writes for the two cached sectors
        bit $C089
        jsr $E1B9
        bra card_done
write_card:
        bit $C082
        jsr $E21C
card_done:
        bit $C08B
        bit $C08B
        rts
        .org $BF30
        .byte $60               ; DEVNUM: slot 6 drive 1
irq_entry:
        pha
        phx
        tsx
        lda $0103,x
        bit #$10
        bne software_break
        ora #4                  ; mask a stray IRQ instead of restarting via $03FE
        sta $0103,x
        plx
        pla
        rti
software_break:
        phy
        bit $C082               ; ROM must see the original frame, including B
        jsr $FE84               ; reset text attributes and the window
        jsr $FB2F
        jsr $FE93               ; Y cleared the output and keyboard vectors
        jsr $FE89
        jsr $FC58
        ply
        plx
        pla
        jmp ($FFFE)
        .org $BF98
        .byte $60               ; 64 KB: don't cache modules on a RAM disk
launch:
        bit $C082
        ; Risk executes CLI, but its IRQ vector restarts the game. The
        ; keyboard uses NMI. ROM reset reinitializes the serial port on quit.
        lda #$7F
        sta $C40E
        sta $C48E
        lda $C102
        ora #2
        sta $C102
        bit $C100
        ldx #0                  ; RISK.SYSTEM copies four pages past its EOF
workspace:
        stz $2A00,x
        stz $2B00,x
        stz $2C00,x
        stz $2D00,x
        inx
        bne workspace
        ldx #$FF
        txs
        jsr $1E00               ; Y initializes the vectors and $D6
        jmp $2000               ; RISK.SYSTEM
page_end:

        .org $E000
start_game:
        stz BUF
        lda #$40
        sta BUF+1
        ldx #0
        jsr game_sector
        ldx #save_tag-game_tag-1
check_game:
        lda $4000,x
        cmp game_tag,x
        bne wrong_game
        dex
        bpl check_game
        lda #>HEADER
        sta BUF+1
        ldx #0
        jsr save_lba
        jsr read_card
        ldx #tags_end-save_tag-1
check_saves:
        lda HEADER,x
        cmp save_tag,x
        bne wrong_save
        dex
        bpl check_saves
        lda HAS_CONFIG
        cmp #2
        bcs wrong_save
        lda #>CATALOG
        sta BUF+1
        ldx #1
        jsr save_lba
        jsr read_card
        ldx #31
check_names:
        jsr slot_row
        lda (ROW)
        cmp #16
        bcs wrong_save
        dex
        bpl check_names
        lda #$1E
        sta BUF+1
        ldx #1
startup:
        phx
        jsr game_sector
        inc BUF+1
        inc BUF+1
        plx
        inx
        cpx #7
        bne startup
        jmp launch
wrong_game:
        clc
        rts
wrong_save:
        sec
        rts

; JSR $BF00 / command / parameter address. Preserve X, Y and the game's
; zero page (in particular the random number seed at $B8/$B9).
mli:
        sta caller
        php
        sei
        cld
        pla
        sta saved_p
        stx saved_x
        sty saved_y
        ldx #15
push_zp:
        lda $B0,x
        sta zsave,x
        dex
        bpl push_zp
        pla
        sta PTR
        pla
        sta PTR+1
        ldy #1
        lda (PTR),y
        sta cmd
        iny
        lda (PTR),y
        sta PARAM
        iny
        lda (PTR),y
        sta PARAM+1
        tya
        clc
        adc PTR
        tay
        lda PTR+1
        adc #0
        pha
        phy
        jsr dispatch
        sta result
        ldx #15
pop_zp:
        lda zsave,x
        sta $B0,x
        dex
        bpl pop_zp
        lda caller
        cmp #SIG_BANK1
        beq resume
        bit $C083
        bit $C083
resume:
        lda saved_p
        pha
        plp
        ldx saved_x
        ldy saved_y
        lda result
        beq success
        sec
        rts
success:
        clc
        rts

dispatch:
        lda cmd
        cmp #$80
        beq read_block
        cmp #$82                ; GET_TIME: no clock, $BF90-$BF93 stay zero
        beq ok
        cmp #$C0                ; CREATE
        beq path_op
        cmp #$C1                ; DESTROY
        beq path_op
        cmp #$C4                ; GET_FILE_INFO
        beq path_op
        cmp #$C8                ; OPEN
        beq path_op
        cmp #READ
        beq ref_op
        cmp #WRITE
        beq ref_op
        cmp #$CC                ; CLOSE
        beq ref_op
        lda #1                  ; bad call, including raw WRITE_BLOCK
        rts
ref_op: jmp transfer
path_op:
        jmp file

; $B513 reads page-aligned blocks below its own code. Its status check
; belongs to ProDOS bank 1, NOT the game's graphics routines in bank 2.
read_block:
        ldy #1
        lda (PARAM),y
        cmp #$60
        bne bad_io
        iny
        lda (PARAM),y
        bne bad_io
        sta BUF
        iny
        lda (PARAM),y
        cmp #8
        bcc bad_io
        cmp #$B3
        bcs bad_io
        sta BUF+1
        iny
        lda (PARAM),y
        cmp #8
        bcc bad_io
        cmp #GAME_BLOCKS
        bcs bad_io
        tax
        iny
        lda (PARAM),y
        bne bad_io
        jsr game_sector
        lda #1
        sta $D370
ok:     lda #0
        rts
bad_io: lda #IO_ERROR
        rts

game_sector:
        lda GAME_MAP,x
        sta LBA
        lda GAME_MAP+$100,x
        sta LBA+1
        lda GAME_MAP+$200,x
        sta LBA+2
        lda GAME_MAP+$300,x
        sta LBA+3
        jmp read_card
save_lba:
        lda SAVE_MAP,x
        sta LBA
        lda SAVE_MAP+$100,x
        sta LBA+1
        lda SAVE_MAP+$200,x
        sta LBA+2
        lda SAVE_MAP+$300,x
        sta LBA+3
        rts

; Only the save volume exists at file level. Slot numbers are local to
; the adapter; no user-entered name ever becomes a FAT path or an LBA.
file:
        lda active              ; Risk opens just one file at a time
        bmi available
        lda #$42
        rts
available:
        jsr lookup
        ldx cmd
        cpx #$C8
        beq open
        cpx #$C0
        beq create
        cmp #0
        bne file_end
        lda SLOT
        cmp #DIR_SLOT
        beq wrong_type
        cpx #$C1
        beq destroy
        ; GET_FILE_INFO: Risk reads aux address and block count only.
        jsr file_type
        ldy #5
        lda addr_lo,x
        sta (PARAM),y
        iny
        lda addr_hi,x
        sta (PARAM),y
        ldy #8
        lda blocks,x
        sta (PARAM),y
        iny
        lda #0
        sta (PARAM),y
file_end:
        rts
wrong_type:
        lda #$4A
        rts
open:
        cmp #0
        beq existing
        cmp #NO_FILE
        bne file_end
        ldx SLOT
        bmi file_end
        cpx pending
        bne file_end
        cpx #CFG_SLOT
        beq set_active
        ldy NAMELEN
        cpy new_name
        bne file_end
match_new:
        lda (PTR),y
        and #$7F
        cmp new_name,y
        bne no_match
        dey
        bne match_new
        bra set_active
no_match:
        lda #NO_FILE
        rts
existing:
        lda #$FF
        sta pending
set_active:
        lda SLOT
        sta active
        ldy #5
        lda #1
        sta (PARAM),y
        lda #0
        rts
destroy:
        cmp #CFG_SLOT
        bne delete_name
        stz HAS_CONFIG
        jmp commit_config
delete_name:
        lda #0
        sta (ROW)
        jmp commit_names
create:
        cmp #0
        beq duplicate
        cmp #NO_FILE
        bne file_end
        ldx SLOT
        cpx #$FF
        beq full
        stx pending             ; CREATE is private until WRITE succeeds
        cpx #CFG_SLOT
        bne create_name
        lda #0
        rts
create_name:
        lda NAMELEN
        sta new_name
        tay
set_name:
        lda (PTR),y
        and #$7F
        sta new_name,y
        dey
        bne set_name
        tya
        rts
duplicate:
        lda #$47
        rts
full:   lda #$48
        rts

; Return SLOT = matching slot or first empty slot ($FF if full).
lookup:
        ldy #1
        lda (PARAM),y
        sta PTR
        iny
        lda (PARAM),y
        sta PTR+1
        lda (PTR)
        cmp #14
        bne saved_path
        ldy #14
cfg_cmp:
        lda (PTR),y
        cmp cfg_path-1,y
        bne saved_path
        dey
        bne cfg_cmp
        lda #CFG_SLOT
        sta SLOT
        lda HAS_CONFIG
        bne found
        bra missing
saved_path:
        ldy #8
dir_cmp:
        lda (PTR),y
        cmp dir_path-1,y
        bne bad_name
        dey
        bne dir_cmp
        lda (PTR)
        cmp #8
        bne child
        lda #DIR_SLOT
        sta SLOT
        bra found
child:  sec
        sbc #9
        beq bad_name
        cmp #16
        bcs bad_name
        sta NAMELEN
        clc
        lda PTR
        adc #9
        sta PTR
        bcc check_slash
        inc PTR+1
check_slash:
        lda (PTR)
        cmp #'/'
        bne bad_name
        lda #$FF
        sta SLOT
        ldx #0
find_row:
        jsr slot_row
        lda (ROW)
        bne compare
        lda SLOT
        bpl next_row
        stx SLOT
        bra next_row
compare:
        cmp NAMELEN
        bne next_row
        tay
char_cmp:
        lda (PTR),y             ; the game sets bit 7 on typed names
        and #$7F
        cmp (ROW),y
        bne next_row
        dey
        bne char_cmp
        stx SLOT
found:  lda #0
        rts
next_row:
        inx
        cpx #32
        bne find_row
missing:
        lda #NO_FILE
        rts
bad_name:
        lda #$40
        rts

slot_row:
        txa
        asl a
        asl a
        asl a
        asl a
        sta ROW
        lda #>CATALOG
        adc #0
        sta ROW+1
        rts

; File type 0: saved game; 1: configuration; 2: directory.
file_type:
        ldx #0
        lda SLOT
        cmp #CFG_SLOT
        bcc type_done
        sbc #(CFG_SLOT-1)
        tax
type_done:
        rts
transfer:
        ldy #1
        lda (PARAM),y
        cmp #1
        bne bad_ref
        lda active
        bmi bad_ref
        sta SLOT
        lda cmd
        cmp #$CC
        bne data_op
        lda #$FF
        sta active
        sta pending             ; discard a creation with no successful write
        lda #0
        rts
bad_ref:
        lda #$43
        rts
bad_transfer:
        lda #IO_ERROR
        rts
data_op:
        jsr file_type
        ldy #2
        lda (PARAM),y
        cmp addr_lo,x
        bne bad_transfer
        sta BUF
        iny
        lda (PARAM),y
        cmp addr_hi,x
        bne bad_transfer
        sta BUF+1
        iny
        lda (PARAM),y
        cmp len_lo,x
        iny
        lda (PARAM),y
        sbc len_hi,x
        bcc bad_transfer
        lda cmd
        cmp #WRITE
        beq check_write
        lda pending
        bpl bad_transfer        ; never read a deleted slot's old bytes
        bra count_out
check_write:
        cpx #2
        beq bad_transfer
        lda (PARAM),y
        cmp len_hi,x
        bne bad_transfer
        dey
        lda (PARAM),y
        cmp len_lo,x
        bne bad_transfer
count_out:
        ldy #6
        lda len_lo,x
        sta (PARAM),y
        iny
        lda len_hi,x
        sta (PARAM),y
        cpx #2
        beq list
        cpx #1
        beq config_io
        lda SLOT                ; 0..31 -> sectors 2..97, three per game
        asl a
        adc SLOT
        inc a
        inc a
        sta SECTOR
        lda #3
        sta LEFT
game_io:
        ldx SECTOR
        cpx #SAVE_BLOCKS
        bcs bad_transfer
        jsr save_lba
        lda cmd
        cmp #WRITE
        beq write_game
        jsr read_card
        bra advance
write_game:
        jsr write_card
advance:
        inc BUF+1
        inc BUF+1
        inc SECTOR
        dec LEFT
        bne game_io
        ldx pending
        bmi done                ; no index change when rewriting an open file
        jsr slot_row
        ldy new_name
publish:
        lda new_name,y
        sta (ROW),y
        dey
        bpl publish
        lda #$FF
        sta pending
        jmp commit_names
done:   lda #0
        rts
list:   jmp directory
config_io:
        ldy #21
        lda cmd
        cmp #WRITE
        beq save_config
load_config:
        lda CONFIG,y
        sta (BUF),y
        dey
        bpl load_config
        bra done
save_config:
        lda (BUF),y
        sta CONFIG,y
        dey
        bpl save_config
        lda #1
        sta HAS_CONFIG
        lda #$FF
        sta pending
commit_config:
        ldx #0
        lda #>HEADER
        bra commit
commit_names:
        ldx #1
        lda #>CATALOG
commit:
        sta PTR+1
        stz PTR
        jsr save_lba
        ldy #0                  ; LC is hidden while the ROM writes a sector
copy:
        lda (PTR),y
        sta STAGING,y
        inc PTR+1
        lda (PTR),y
        sta STAGING+$100,y
        dec PTR+1
        iny
        bne copy
        stz BUF
        lda #>STAGING
        sta BUF+1
        jsr write_card
        bra done

; READ /R/SAVED: three ProDOS directory blocks at $9000. Risk traverses
; the 39-byte records, skipping the four link bytes at each block start.
directory:
        ldy #0
        lda #0
clear:
        sta $9000,y
        sta $9100,y
        sta $9200,y
        sta $9300,y
        sta $9400,y
        sta $9500,y
        iny
        bne clear
        lda #39
        sta $9023
        lda #13
        sta $9024
        lda #$2B
        sta BUF
        ldx #0
dir_row:
        jsr slot_row
        lda (ROW)
        beq dir_next
        inc $9025
        tay
        ora #$20
        sta (BUF)
dir_name:
        lda (ROW),y
        sta (BUF),y
        dey
        bne dir_name
        clc
        lda BUF
        adc #39
        bcc dir_low
        inc BUF+1
dir_low:
        cmp #$FF                ; 4 + 13 * 39 = 511
        bne dir_set
        inc BUF+1
        lda #4
dir_set:
        sta BUF
dir_next:
        inx
        cpx #32
        bne dir_row
        lda #0
        rts

addr_lo:  .byte 0,$C0,0
addr_hi:  .byte $08,$BC,$90
len_lo:   .byte 0,22,0
len_hi:   .byte 6,0,6
blocks:   .byte 3,1
cfg_path: .text "/R/RISK.CONFIG"
dir_path: .text "/R/SAVED"
active:   .byte $FF
pending:  .byte $FF
new_name: .res 16
caller:   .byte 0
saved_x:  .byte 0
saved_y:  .byte 0
saved_p:  .byte 0
result:   .byte 0
cmd:      .byte 0
zsave:    .res 16
