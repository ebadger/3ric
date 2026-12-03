; Shamus for 3RIC - loader (SHAM0800.PRG). From the ROM DOS prompt, in the
; folder that holds SHAM0800.PRG, SNAP.BIN and GAME.BIN:
;
;     BRUN SHAM0800.PRG 0800
;
; SNAP.BIN is the disk's SHAMUS binary (load $0800, $3700 bytes): the
; language-card image and the $FA00 trampoline. GAME.BIN is S.OBJ (load
; $0A00, $8C00 bytes). The trampoline copies that image into place and
; enters it at $8234. A 256-byte FLOAD learns each file's first cluster;
; the bytes themselves come from sd_readsector, which is much faster than
; FLOAD of the whole file. The code below $0A00 survives GAME.BIN landing
; on the body.
;
; The converter prepends SDSUM, NMI_ENTRY, IRQ_ENTRY, BANK2_ON, BANK1_ON
; and RES_LEN, and appends res_image.

COUT        = $FDED
SETVID      = $FE93
SETKBD      = $FE89
DOS_HOOK    = $03EA
MUTE_OUTPUT = $CE09
BANK        = $CFF0
SD_READ     = $E1B9
ZLBA        = $B0
ZBUF        = $B8
FAT_START   = $CC00
DATA_START  = $CC04
FILE_CL     = $CC18
FAT_SPC     = $CC32
SDBUF       = $C800
CTRL_D      = $84
CR          = $8D
SNAP_SECS   = 28                ; $3700 bytes, rounded up to SD sectors
GAME_SECS   = 70                ; $8C00 bytes, exact
GAME_LOAD   = $0A00
ENTRY       = $8234

        .org $0800

        jmp body

; Read `left` SD sectors from `lba` to `dest`. Used for both files; the
; game's copy runs from here so it is not overwritten by GAME.BIN.
load_game:
        lda $C082               ; ROM, so sd_readsector at $E1B9 is the ROM
        lda $C082
        lda #<GAME_LOAD
        sta dest
        lda #>GAME_LOAD
        sta dest+1
        lda #<GAME_SECS
        sta left
        lda #>GAME_SECS
        sta left+1
        ldx #3
lg_lba:
        lda game_lba,x
        sta lba,x
        dex
        bpl lg_lba
        jsr read_sectors
        stz MUTE_OUTPUT
        jsr SETVID
        jsr SETKBD
        lda GAME_LOAD
        beq miss_game
        cmp #$FF
        bne bad_game
        lda ENTRY
        cmp #$C6
        bne bad_game
        lda #1
        sta BANK
        bit $C007
        lda $C08B               ; bank 1, where the trampoline and vectors are
        lda $C08B
        jmp $FA00
miss_game:
        ldx #msg_game-msgs
        bra tail_fail
bad_game:
        ldx #msg_game2-msgs
tail_fail:
        jsr say
hung:   bra hung

say:
        lda msgs,x
        beq say_done
        jsr COUT
        inx
        bne say
say_done:
        rts

read_sectors:
        lda left
        ora left+1
        beq rs_done
        ldx #3
rs_set:
        lda lba,x
        sta ZLBA,x
        dex
        bpl rs_set
        lda #<SDBUF
        sta ZBUF
        lda #>SDBUF
        sta ZBUF+1
        jsr SD_READ
        lda dest
        sta $06
        lda dest+1
        sta $07
        ldy #0
rs_lo:
        lda SDBUF,y
        sta ($06),y
        iny
        bne rs_lo
        inc $07
        ldy #0
rs_hi:
        lda SDBUF+$100,y
        sta ($06),y
        iny
        bne rs_hi
        inc $07
        lda $06
        sta dest
        lda $07
        sta dest+1
        inc lba
        bne rs_dec
        inc lba+1
        bne rs_dec
        inc lba+2
        bne rs_dec
        inc lba+3
rs_dec:
        lda left
        bne rs_dl
        dec left+1
rs_dl:
        dec left
        bra read_sectors
rs_done:
        rts

game_lba: .res 4
lba:      .res 4
dest:     .res 2
left:     .res 2
msgs:
msg_game:  .byte CR, "GAME.BIN IS MISSING", CR, 0
msg_game2: .byte CR, "GAME.BIN IS NOT THIS SHAMUS", CR, 0
tail_end:

        .res $0A00-tail_end

body:
        cld
        lda COUT
        cmp #$6C
        bne bad_rom
        lda COUT+1
        cmp #$36
        bne bad_rom
        lda DOS_HOOK
        cmp #$20
        bne bad_rom
        stz sum
        stz sum+1
        ldx #0
sum_lo:
        lda $E141,x
        jsr add_sum
        inx
        bne sum_lo
sum_hi:
        lda $E241,x
        jsr add_sum
        inx
        cpx #$39
        bne sum_hi
        lda sum
        cmp #<SDSUM
        bne bad_rom
        lda sum+1
        cmp #>SDSUM
        beq rom_ok
bad_rom:
        ldx #0
br_loop:
        lda msg_rom,x
        beq br_hung
        ora #$80
        jsr $FDF0
        inx
        bne br_loop
br_hung:
        bra br_hung

add_sum:
        clc
        adc sum
        sta sum
        bcc as_done
        inc sum+1
as_done:
        rts

rom_ok:
        bit $C007
        jsr DOS_HOOK
        lda #$80
        sta MUTE_OUTPUT
        jsr fload_snap
        lda $2000
        bne snap_nz
        ldx #msg_snap-body_msgs
        jmp body_fail
snap_nz:
        cmp #$AD
        beq snap_clus
        ldx #msg_snap2-body_msgs
        jmp body_fail
snap_clus:
        ldx #3
vol_copy:
        lda FAT_START,x
        sta fatstart,x
        lda DATA_START,x
        sta datastart,x
        dex
        bpl vol_copy
        lda FAT_SPC
        bne spc_ok
        ldx #msg_frag-body_msgs
        jmp body_fail
spc_ok:
        sta spc
        jsr take_clus
        lda #<SNAP_SECS
        sta need
        lda #>SNAP_SECS
        sta need+1
        jsr place_file
        bcc snap_read
        ldx #msg_frag-body_msgs
        jmp body_fail
snap_read:
        lda #$00
        sta dest
        lda #$40
        sta dest+1
        lda #<SNAP_SECS
        sta left
        lda #>SNAP_SECS
        sta left+1
        jsr read_sectors
        ldy #5
sig_loop:
        lda $7600,y
        cmp sig,y
        bne snap_bad
        dey
        bpl sig_loop
        ldy #5
site_loop:
        lda $7622,y
        cmp site,y
        bne snap_bad
        dey
        bpl site_loop
        bra snap_ok
snap_bad:
        ldx #msg_snap2-body_msgs
        jmp body_fail
snap_ok:
        lda #$20
        sta $7600
        lda #<BANK2_ON
        sta $7601
        lda #>BANK2_ON
        sta $7602
        lda #$EA
        sta $7603
        sta $7604
        sta $7605
        lda #$20
        sta $7622
        lda #<BANK1_ON
        sta $7623
        lda #>BANK1_ON
        sta $7624
        lda #$EA
        sta $7625
        sta $7626
        sta $7627

        lda $C083
        lda $C083
        lda #$00
        sta $00
        lda #$42
        sta $01
        lda #$00
        sta $02
        lda #$D0
        sta $03
        ldx #$0A
        jsr copy_pages
        lda $C08B
        lda $C08B
        lda #$00
        sta $00
        lda #$4C
        sta $01
        lda #$00
        sta $02
        lda #$D0
        sta $03
        ldx #$2B
        jsr copy_pages
        lda $C081
        lda $C081
        lda #$00
        sta $00
        lda #$FB
        sta $01
        lda #$00
        sta $02
        lda #$40
        sta $03
        ldx #$05
        jsr copy_pages
        lda $C08B
        lda $C08B
        lda #$00
        sta $00
        lda #$40
        sta $01
        lda #$00
        sta $02
        lda #$FB
        sta $03
        ldx #$05
        jsr copy_pages
        ldy #0
res_copy:
        lda res_image,y
        sta $CF00,y
        iny
        cpy #RES_LEN
        bne res_copy
        lda #<NMI_ENTRY
        sta $FFFA
        lda #>NMI_ENTRY
        sta $FFFB
        lda #<IRQ_ENTRY
        sta $FFFE
        lda #>IRQ_ENTRY
        sta $FFFF
        lda $C082               ; DOS and sd_readsector need the ROM at $E000
        lda $C082

        jsr fload_game
        lda $2100
        bne game_nz
        ldx #msg_gameb-body_msgs
        jmp body_fail
game_nz:
        cmp #$FF
        beq game_clus
        ldx #msg_gameb2-body_msgs
        jmp body_fail
game_clus:
        jsr take_clus
        lda #<GAME_SECS
        sta need
        lda #>GAME_SECS
        sta need+1
        jsr place_file
        bcc game_keep
        ldx #msg_frag-body_msgs
        jmp body_fail
game_keep:
        ldx #3
keep_lba:
        lda lba,x
        sta game_lba,x
        dex
        bpl keep_lba
        jmp load_game

; FLOAD 256 bytes. Leaves the ROM's cluster variables ready for take_clus.
fload_snap:
        ldy #0
fs_loop:
        lda snap_line,y
        beq fs_done
        jsr COUT
        iny
        bne fs_loop
fs_done:
        rts

fload_game:
        ldy #0
fg_loop:
        lda game_line,y
        beq fg_done
        jsr COUT
        iny
        bne fg_loop
fg_done:
        rts

take_clus:
        ldx #3
tc_loop:
        lda FILE_CL,x
        sta clus,x
        dex
        bpl tc_loop
        rts

; clus -> lba of the first SD sector. Carry set if the file is missing,
; too short or not one contiguous run of `need` sectors.
place_file:
        lda clus+1
        ora clus+2
        ora clus+3
        bne pf_have
        lda clus
        cmp #2
        bcs pf_have
        sec
        rts
pf_have:
        ldx #3
pf_save:
        lda clus,x
        sta saved,x
        dex
        bpl pf_save
        sec
        lda clus
        sbc #2
        sta base
        lda clus+1
        sbc #0
        sta base+1
        lda clus+2
        sbc #0
        sta base+2
        lda clus+3
        sbc #0
        sta base+3
        lda spc
pf_mul:
        lsr a
        beq pf_mdone
        asl base
        rol base+1
        rol base+2
        rol base+3
        bra pf_mul
pf_mdone:
        clc
        lda base
        adc datastart
        sta lba
        lda base+1
        adc datastart+1
        sta lba+1
        lda base+2
        adc datastart+2
        sta lba+2
        lda base+3
        adc datastart+3
        sta lba+3
        lda need
        sta left
        lda need+1
        sta left+1
        jsr walk_chain
        ldx #3
pf_restore:
        lda saved,x
        sta clus,x
        dex
        bpl pf_restore
        rts

walk_chain:
        lda #$FF
        sta fatsec+3
wc_loop:
        sec
        lda left
        sbc spc
        sta left
        lda left+1
        sbc #0
        sta left+1
        bcc wc_last
        ora left
        beq wc_last
        jsr fat_clus
        inc clus
        bne wc_cmp
        inc clus+1
        bne wc_cmp
        inc clus+2
        bne wc_cmp
        inc clus+3
wc_cmp:
        ldx #3
wc_c:
        lda nxt,x
        cmp clus,x
        bne wc_bad
        dex
        bpl wc_c
        bra wc_loop
wc_last:
        jsr fat_clus
        lda nxt+3
        cmp #$0F
        bne wc_bad
        lda nxt+2
        and nxt+1
        cmp #$FF
        bne wc_bad
        lda nxt
        cmp #$F8
        bcc wc_bad
        clc
        rts
wc_bad:
        sec
        rts

fat_clus:
        lda clus
        asl a
        lda clus+1
        rol a
        sta tmp
        lda clus+2
        rol a
        sta tmp+1
        lda clus+3
        rol a
        sta tmp+2
        clc
        lda fatstart
        adc tmp
        sta tmp
        lda fatstart+1
        adc tmp+1
        sta tmp+1
        lda fatstart+2
        adc tmp+2
        sta tmp+2
        lda fatstart+3
        adc #0
        sta tmp+3
        ldx #3
fe_same:
        lda tmp,x
        cmp fatsec,x
        bne fe_read
        dex
        bpl fe_same
        bra fe_pick
fe_read:
        ldx #3
fe_set:
        lda tmp,x
        sta fatsec,x
        sta ZLBA,x
        dex
        bpl fe_set
        lda #<SDBUF
        sta ZBUF
        lda #>SDBUF
        sta ZBUF+1
        jsr SD_READ
fe_pick:
        lda clus
        and #$7F
        asl a
        asl a
        tax
        lda #>SDBUF
        adc #0
        sta fe_get+2
        ldy #0
fe_copy:
fe_get:
        lda SDBUF,x
        sta nxt,y
        inx
        iny
        cpy #4
        bne fe_copy
        lda nxt+3
        and #$0F
        sta nxt+3
        rts

copy_pages:
        ldy #0
cp_byte:
        lda ($00),y
        sta ($02),y
        iny
        bne cp_byte
        inc $01
        inc $03
        dex
        bne cp_byte
        rts

body_fail:
        phx
        stz MUTE_OUTPUT
        jsr SETVID
        plx
bf_loop:
        lda body_msgs,x
        beq bf_hung
        jsr COUT
        inx
        bne bf_loop
bf_hung:
        bra bf_hung

snap_line:
        .byte CTRL_D
        .text "FLOAD SNAP.BIN 2000 0000 00FF"
        .byte CR, 0
game_line:
        .byte CTRL_D
        .text "FLOAD GAME.BIN 2100 0000 00FF"
        .byte CR, 0
sig:    .byte $AD, $83, $C0, $AD, $83, $C0
site:   .byte $AD, $8B, $C0, $AD, $8B, $C0
msg_rom: .byte $8D
        .text "SHAM0800.PRG NEEDS THE 3RIC ROM"
        .byte $8D, 0
body_msgs:
msg_snap:   .byte CR, "SNAP.BIN IS MISSING", CR, 0
msg_snap2:  .byte CR, "SNAP.BIN IS NOT THIS SHAMUS", CR, 0
msg_frag:   .byte CR, "SHAMUS FILES ARE FRAGMENTED", CR, 0
msg_gameb:  .byte CR, "GAME.BIN IS MISSING", CR, 0
msg_gameb2: .byte CR, "GAME.BIN IS NOT THIS SHAMUS", CR, 0

sum:        .word 0
saved:      .res 4
clus:       .res 4
base:       .res 4
nxt:        .res 4
fatsec:     .res 4
tmp:        .res 4
fatstart:   .res 4
datastart:  .res 4
spc:        .byte 0
need:       .word 0
