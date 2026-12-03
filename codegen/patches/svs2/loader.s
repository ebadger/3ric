; Spy vs Spy II for 3RIC - loader (SVS2.PRG). From the ROM DOS prompt,
; in the folder that holds SVS2.PRG and SVS2.DSK:
;
;     BRUN SVS2.PRG 0800
;
; The Island Caper side of the disk (the crack's "2" choice). The boot
; sector's nibble reader is not used. This loader reads the same logical
; sectors the menu's loader would: the $1F00 table builder, language-card
; banks, the three program chunks and the title picture. It then stands
; in for the Disk II half of the second-stage loader at $4000 and jumps
; there. That loader pulls the $0B00 overlay through the shim and enters
; the game. Keyboard only ($020A = $FF); the shim feeds the SNES pads in
; as the game's own keys.
;
; The converter prepends SDSUM (the 16-bit sum of the ROM's $E141-$E279),
; SHIM_LEN, RES_LEN, PAD_ACTION, PAD_ESC and PAD_DIR, and appends
; shim_image and res_image.

COUT        = $FDED
SETVID      = $FE93
DOS_HOOK    = $03EA
MUTE_OUTPUT = $CE09
SD_READ     = $E1B9
ZLBA        = $B0
ZBUF        = $B8
FAT_START   = $CC00
DATA_START  = $CC04
FILE_CL     = $CC18
FAT_SPC     = $CC32
SDBUF       = $C800
SCRATCH     = $1E00          ; $1000 is inside this program once the images are appended
PORT_BASE   = $CFF0
SHIM_ORG    = $405A
RES_ORG     = $CF00
CTRL_D      = $84
CR          = $8D

        .org $0800

        cld
        sei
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
        ldx #msg_rom-msgs
        jmp fail

add_sum:
        clc
        adc sum
        sta sum
        bcc as_done
        inc sum+1
as_done:
        rts

rom_ok:
        stz $CAFE               ; NMI exit leaves the BASIC overlay off
        bit $C007               ; $9000-$BFFF is RAM, where the game lives
        lda $36
        sta savecsw
        lda $37
        sta savecsw+1
        jsr DOS_HOOK
        lda #$80
        sta MUTE_OUTPUT
        lda #>SCRATCH
        sta fl_clr+2
        sta cmd_page
        ldy #0
        tya
fl_clr:
        sta SCRATCH,y
        iny
        bne fl_clr
        ldx #3
fl_z:
        stz FILE_CL,x
        dex
        bpl fl_z
        lda #CTRL_D
        jsr COUT
        ldx #0
fl_s1:
        lda s_fload,x
        beq fl_name
        jsr COUT
        inx
        bne fl_s1
fl_name:
        ldx #0
fl_s2:
        lda names,x
        beq fl_addr
        jsr COUT
        inx
        bne fl_s2
fl_addr:
        lda #' '
        jsr COUT
        lda cmd_page
        lsr a
        lsr a
        lsr a
        lsr a
        jsr hexdig
        lda cmd_page
        and #$0F
        jsr hexdig
        ldx #0
fl_s3:
        lda s_range,x
        beq fl_go
        jsr COUT
        inx
        bne fl_s3
fl_go:
        lda #CR
        jsr COUT
        ldx #0
fl_keep:
        lda FILE_CL,x
        sta f_clus,x
        inx
        cpx #4
        bne fl_keep
        ldx #3
fl_vol:
        lda FAT_START,x
        sta fatstart,x
        lda DATA_START,x
        sta datastart,x
        dex
        bpl fl_vol
        lda FAT_SPC
        sta spc
        stz MUTE_OUTPUT
        lda savecsw
        sta $36
        lda savecsw+1
        sta $37

        ldx #0
lc_get:
        lda f_clus,x
        sta clus,x
        inx
        cpx #4
        bne lc_get
        lda clus+1
        ora clus+2
        ora clus+3
        bne lc_have
        lda clus
        cmp #2
        bcs lc_have
        jmp missing
lc_have:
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
lc_mul:
        lsr a
        beq lc_mdone
        asl base
        rol base+1
        rol base+2
        rol base+3
        bra lc_mul
lc_mdone:
        clc
        lda base
        adc datastart
        sta base
        lda base+1
        adc datastart+1
        sta base+1
        lda base+2
        adc datastart+2
        sta base+2
        lda base+3
        adc datastart+3
        sta base+3
        jsr read_base
        ldy #0
lc_cmp:
        lda SDBUF,y
        cmp SCRATCH,y
        beq lc_ok
        jmp bad_place
lc_ok:
        iny
        bne lc_cmp
        jsr walk_chain
        bcc chain_ok
        jmp bad_frag
chain_ok:
        ldx #0
lc_put:
        lda base,x
        sta PORT_BASE,x
        inx
        cpx #4
        bne lc_put

        lda #0                  ; T0 S0 is the boot sector
        sta trk
        sta sec
        lda #<SCRATCH
        sta dest
        lda #>SCRATCH
        sta dest+1
        stz bank
        jsr read_page
        ldx #3
id_boot:
        lda SCRATCH,x
        cmp boot_id,x
        beq *+5
        jmp bad_disk
        dex
        bpl id_boot
        lda #6                  ; the chunk header the menu reads to $BF00
        sta trk
        lda #$0F
        sta sec
        jsr read_page
        ldx #3
id_hdr:
        lda SCRATCH,x
        cmp hdr_id,x
        beq *+5
        jmp bad_disk
        dex
        bpl id_hdr

        ldy #0
run_loop:
        lda runs,y
        bmi runs_done
        sta trk
        iny
        lda runs,y
        sta sec
        iny
        lda runs,y
        sta dest
        iny
        lda runs,y
        sta dest+1
        iny
        lda runs,y
        sta count
        iny
        lda runs,y
        sta bank
        iny
        sty ridx
page_loop:
        jsr read_page
        inc dest+1
        dec sec
        bpl page_more
        lda #$0F
        sta sec
        inc trk
page_more:
        dec count
        bne page_loop
        lda bank
        bpl run_next
        jsr $1F00               ; build the $D000 tables, leaves bank 1
run_next:
        ldy ridx
        bra run_loop
runs_done:
        ldx #5
sig4:
        lda $4000,x
        cmp sig_4000,x
        beq *+5
        jmp bad_disk
        dex
        bpl sig4
        ldx #3
sig41:
        lda $4100,x
        cmp sig_4100,x
        beq *+5
        jmp bad_disk
        dex
        bpl sig41
        lda $4053
        cmp #$A6
        beq *+5
        jmp bad_disk
        lda $4059
        cmp #$A0
        beq *+5
        jmp bad_disk
        lda $4089
        cmp #$A5
        beq *+5
        jmp bad_disk
        lda $41AF
        cmp #$A0
        beq *+5
        jmp bad_disk

        lda #<SHIM_LEN
        sta $04
        lda #>SHIM_LEN
        sta $05
        lda #<shim_image
        sta $00
        lda #>shim_image
        sta $01
        lda #<SHIM_ORG
        sta $02
        lda #>SHIM_ORG
        sta $03
        ldy #0
cs_loop:
        lda ($00),y
        sta ($02),y
        inc $00
        bne cs_hi1
        inc $01
cs_hi1:
        inc $02
        bne cs_hi2
        inc $03
cs_hi2:
        lda $04
        bne cs_dec
        dec $05
cs_dec:
        dec $04
        lda $04
        ora $05
        bne cs_loop

        ldx #0
copy_res:
        lda res_image,x
        sta RES_ORG,x
        inx
        cpx #RES_LEN
        bne copy_res

        lda #$60                ; motor on, motor off, recalibrate
        sta $4053
        sta $4059
        sta $41AF

        lda $66F2
        cmp #$AC
        bne no_pad
        lda $66F3
        cmp #$00
        beq *+5
        jmp bad_disk
        lda $66F4
        cmp #$C0
        beq *+5
        jmp bad_disk
        lda $66FE
        cmp #$AC
        beq *+5
        jmp bad_disk
        lda $6746
        cmp #$AC
        beq *+5
        jmp bad_disk
        lda #$20
        sta $66F2
        lda #<PAD_ACTION
        sta $66F3
        lda #>PAD_ACTION
        sta $66F4
        lda #$20
        sta $66FE
        lda #<PAD_ESC
        sta $66FF
        lda #>PAD_ESC
        sta $6700
        lda #$20
        sta $6746
        lda #<PAD_DIR
        sta $6747
        lda #>PAD_DIR
        sta $6748
no_pad:
        ldx #0
zlow:
        stz $00,x
        stz $0100,x
        inx
        bne zlow
        ldx #9
z209:
        stz $0200,x
        dex
        bpl z209
        ldx #$0B
z2ff:
        stz $0200,x
        inx
        bne z2ff
        lda #$FF                ; keyboard only, the menu's "1"
        sta $020A

        bit $C082               ; the ROM's reset vector, then bank 1 writes
        bit $C082
        lda $FFFC
        sta rst_lo
        lda $FFFD
        sta rst_hi
        bit $C08B               ; the vector page at $E000 is shared by both banks
        bit $C08B
        lda #<NMI_ENTRY
        sta $FFFA
        lda #>NMI_ENTRY
        sta $FFFB
        lda rst_lo
        sta $FFFC
        lda rst_hi
        sta $FFFD
        lda #<IRQ_ENTRY
        sta $FFFE
        lda #>IRQ_ENTRY
        sta $FFFF
        ldx #$D7
        txs
        jmp $4000

bad_place:
        ldx #msg_place-msgs
        bra fail_name
bad_frag:
        ldx #msg_frag-msgs
        bra fail_name
missing:
        ldx #msg_missing-msgs
fail_name:
        phx
        jsr SETVID
        lda #CR
        jsr COUT
        ldx #0
fn_loop:
        lda names,x
        beq fn_done
        ora #$80
        jsr COUT
        inx
        bne fn_loop
fn_done:
        plx
        bra fail_msg
bad_disk:
        ldx #msg_disk-msgs
fail:
        phx
        jsr SETVID
        lda #CR
        jsr COUT
        plx
fail_msg:
        lda msgs,x
        beq fail_end
        ora #$80
        jsr COUT
        inx
        bne fail_msg
fail_end:
        lda #CR
        jsr COUT
        brk

hexdig:
        ora #'0'
        cmp #'9'+1
        bcc hd_out
        adc #6
hd_out:
        jmp COUT

read_base:
        ldx #3
rb_loop:
        lda base,x
        sta ZLBA,x
        dex
        bpl rb_loop
read_lba:
        lda #<SDBUF
        sta ZBUF
        lda #>SDBUF
        sta ZBUF+1
        jmp SD_READ

; One logical sector to (dest). bank: 0 main RAM, 1 bank 1, 2 bank 2.
; Bit 7 asks the caller to JSR $1F00 afterwards; it is ignored here.
read_page:
        stz idx+1
        lda trk
        asl a
        asl a
        rol idx+1
        asl a
        rol idx+1
        asl a
        rol idx+1
        clc
        adc sec
        sta idx
        bcc rp_odd
        inc idx+1
rp_odd:
        lda idx
        and #1
        sta half
        lsr idx+1
        ror idx
        clc
        lda PORT_BASE
        adc idx
        sta ZLBA
        lda PORT_BASE+1
        adc idx+1
        sta ZLBA+1
        lda PORT_BASE+2
        adc #0
        sta ZLBA+2
        lda PORT_BASE+3
        adc #0
        sta ZLBA+3
        bit $C082
        bit $C082
        jsr read_lba
        lda bank
        and #$7F
        beq rp_copy
        cmp #1
        beq rp_b1
        bit $C083
        bit $C083
        bra rp_copy
rp_b1:
        bit $C08B
        bit $C08B
rp_copy:
        lda #>SDBUF
        clc
        adc half
        sta rp_src+2
        lda dest
        sta rp_dst+1
        lda dest+1
        sta rp_dst+2
        ldy #0
rp_src:
        lda SDBUF,y
rp_dst:
        sta $FF00,y
        iny
        bne rp_src
        rts

walk_chain:
        lda #$FF
        sta fatsec+3
        lda #<280
        sta left
        lda #>280
        sta left+1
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
        jsr fat_entry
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
        lda entry,x
        cmp clus,x
        bne wc_bad
        dex
        bpl wc_c
        bra wc_loop
wc_last:
        jsr fat_entry
        lda entry+3
        cmp #$0F
        bne wc_bad
        lda entry+2
        and entry+1
        cmp #$FF
        bne wc_bad
        lda entry
        cmp #$F8
        bcc wc_bad
        clc
        rts
wc_bad:
        sec
        rts

fat_entry:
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
        jsr read_lba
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
        sta entry,y
        inx
        iny
        cpy #4
        bne fe_copy
        lda entry+3
        and #$0F
        sta entry+3
        rts

; track, sector, address, page count, bank. $80 on the bank byte means
; JSR $1F00 after the run. Sectors count down from the one named, wrapping
; to sector $0F of the next track, which is how both of the game's readers
; walk a run.
runs:
        .byte $00,$07, $00,$1F, $01,$80
        .byte $03,$01, $00,$DE, $02,$02
        .byte $03,$0F, $00,$DE, $0E,$01
        .byte $06,$0E, $00,$40, $29,$00
        .byte $09,$0E, $7A,$68, $28,$00
        .byte $0C,$0E, $E7,$8F, $2D,$00
        .byte $13,$0F, $00,$20, $20,$00
        .byte $FF
boot_id:    .byte $01,$2C,$17,$08
hdr_id:     .byte $00,$40,$76,$29
sig_4000:   .byte $A9,$00,$A2,$0B,$A0,$01
sig_4100:   .byte $A6,$ED,$BD,$D8
names:      .byte "SVS2.DSK",0
s_fload:    .asciiz "FLOAD "
s_range:    .asciiz "00 0000 00FF"
msgs:
msg_rom:     .byte "SVS2 NEEDS THE 3RIC ROM (DOS AND SD ROUTINES)",0
msg_missing: .byte " IS MISSING (CD TO THE SVS2 FOLDER)",0
msg_place:   .byte ": CANNOT LOCATE ON THE CARD",0
msg_frag:    .byte " IS FRAGMENTED: COPY THE FOLDER TO A FRESH CARD",0
msg_disk:    .byte "SVS2.DSK IS NOT THIS SPY VS SPY",0

savecsw:    .word 0
sum:        .word 0
cmd_page:   .byte 0
spc:        .byte 0
trk:        .byte 0
sec:        .byte 0
dest:       .word 0
count:      .byte 0
bank:       .byte 0
ridx:       .byte 0
half:       .byte 0
idx:        .word 0
rst_lo:     .byte 0
rst_hi:     .byte 0
fatstart:   .res 4
datastart:  .res 4
f_clus:     .res 4
clus:       .res 4
base:       .res 4
entry:      .res 4
fatsec:     .res 4
tmp:        .res 4
left:       .word 0
loader_end:
