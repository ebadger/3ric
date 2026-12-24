; Jungle Hunt for 3RIC — loader, RWTS shim, pads and frame pacing ($B000).
;
; The cracked DOS 3.3 disk's HELLO BLOADs two stubs. They read the game in
; three runs (logical sector order of the .dsk) and jump to $0A00:
;
;   track $21 sector $00, 32 sectors, $2000   sector counts up
;   track $19 sector $0F, 23 sectors, $0A00   sector counts down (replaces $2000)
;   track $1B sector $0F, 25 sectors, $6000
;
; Play then calls DOS 3.3 RWTS at $B7B5 (A/Y = IOB) to pull later tracks.
; There is no RWTS on 3RIC. shim reads that one sector from JUNGLE.DSK.
; The IOB is the usual one: +4 track, +5 sector, +8/+9 buffer, +$0C command
; (0 seek, 1 read), +$0D status. DOS logical sectors are the .dsk order.
; A 256-byte sector is one half of SD sector base+(T*16+S)/2.
;
; The ROM's sd_readsector uses zero page $B0-$B9. The game swaps its own
; zero page out around the RWTS call and saves whatever RWTS left, so those
; ten bytes are restored. The shim uses no other zero page.
;
; $FB6F is SETPWRC on an Apple II and the middle of the monitor multiply
; here, so the boot JSR is removed. Reset is pointed at $0A00.
;
; Keyboard is the game's own $C000 path (A/Z, arrows, Space). A SNES pad
; is clocked on VIA1 port B, not through PTRIG, and feeds the same
; left/right/up/down/button bytes while a direction or button is held.
; Each frame is stretched on Mockingboard Timer 1 so play matches a
; 1.023 MHz Apple II. Speaker delays still run at the 3RIC clock.

SETVID      = $FE93
COUT        = $FDED
COUT1       = $FDF0
DOS_HOOK    = $03EA
MUTE_OUTPUT = $CE09
SD_READ     = $E1B9
FAT_START   = $CC00
DATA_START  = $CC04
FILE_CL     = $CC18
FAT_SPC     = $CC32
SDBUF       = $C800
CTRL_D      = $84
CR          = $8D
VIA1_ORB    = $C200
KBD         = $C000
MB_T1CL     = $C404
MB_T1CH     = $C405
MB_ACR      = $C40B
MB_IFR      = $C40D
MB_IER      = $C40E
NBUTTONS    = 12
BT_B        = 0
BT_Y        = 1
BT_SELECT   = 2
BT_START    = 3
BT_UP       = 4
BT_DOWN     = 5
BT_LEFT     = 6
BT_RIGHT    = 7
BT_A        = 8
BT_X        = 9

        .org $B000

loader:
        cld
        lda COUT
        cmp #$6C                ; COUT is JMP ($0036) on this ROM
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
        bcc add_ok
        inc sum+1
add_ok:
        rts

rom_ok:
        lda $36
        sta savecsw
        lda $37
        sta savecsw+1
        jsr DOS_HOOK
        ldx #3                  ; a missing FLOAD leaves the previous file's cluster
zcl:
        stz FILE_CL,x
        dex
        bpl zcl
        ldx #0
cmd:
        lda loadcmd,x
        beq cmd_cr
        jsr COUT
        inx
        bne cmd
cmd_cr:
        lda #CR
        jsr COUT
        stz MUTE_OUTPUT
        lda savecsw
        sta $36
        lda savecsw+1
        sta $37
        ldx #3
keep:
        lda FILE_CL,x
        sta clus,x
        lda FAT_START,x
        sta fatstart,x
        lda DATA_START,x
        sta datastart,x
        dex
        bpl keep
        lda FAT_SPC
        sta spc
        lda clus+1
        ora clus+2
        ora clus+3
        bne have_file
        lda clus
        cmp #2
        bcs have_file
        ldx #msg_missing-msgs
        jmp fail
have_file:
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
mul:
        lsr a
        beq mul_done
        asl base
        rol base+1
        rol base+2
        rol base+3
        bra mul
mul_done:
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
        jsr walk_chain          ; before the byte check, so a gap is not "not found"
        bcs bad_frag
        jsr read_base
        ldy #0
cmp_l:
        lda SDBUF,y
        cmp $2000,y
        bne bad_place
        iny
        bne cmp_l
        jmp load_game
bad_place:
        ldx #msg_place-msgs
        jmp fail
bad_frag:
        ldx #msg_frag-msgs
        jmp fail

; Three runs. dir 0: sector counts down and wraps to $0F on the next track.
; dir 1: sector counts up and wraps to 0. `runs` is 5 bytes each.
load_game:
        ldy #0
run:
        lda runs,y
        sta trk
        iny
        lda runs,y
        sta sec
        iny
        lda runs,y
        beq runs_done
        sta count
        iny
        lda runs,y
        sta page
        iny
        lda runs,y
        sta dir
        iny
        sty ridx
sector:
        stz dest
        lda page
        sta dest+1
        jsr read_apple
        inc page
        dec count
        beq run_next
        lda dir
        bne sec_up
        dec sec
        bpl sector
        lda #$0F
        sta sec
        inc trk
        bra sector
sec_up:
        inc sec
        lda sec
        cmp #$10
        bcc sector
        stz sec
        inc trk
        bra sector
run_next:
        ldy ridx
        bra run
runs_done:
        jsr check_game
        jsr patch_game
        jsr timer_init
        jmp $0A00

; checks: address lo, address hi, expected byte. 0,0 ends the list.
check_game:
        ldy #0
cg_loop:
        lda checks,y
        iny
        ora checks,y
        beq cg_ok
        lda checks-1,y
        sta cg_cmp+1
        lda checks,y
        sta cg_cmp+2
        iny
        lda checks,y
        iny
cg_cmp:
        cmp $FFFF
        bne bad_disk
        bra cg_loop
cg_ok:
        rts
bad_disk:
        ldx #msg_disk-msgs
        jmp fail

checks:
        .byte $8E,$0A,$4C, $8F,$0A,$76, $90,$0A,$0A
        .byte $70,$0A,$20, $71,$0A,$6F, $72,$0A,$FB
        .byte $67,$0A,$A6, $6C,$0A,$FA
        .byte $2C,$1D,$20, $2D,$1D,$B5, $2E,$1D,$B7
        .byte $00,$60,$B9, $01,$60,$0E, $02,$60,$60
        .byte $66,$67,$AD, $69,$67,$30, $6B,$67,$60
        .byte $F9,$64,$20, $FA,$64,$1E, $1B,$65,$1E
        .byte $39,$65,$AD, $3A,$65,$61, $44,$65,$AD
        .byte $D1,$0B,$AD
        .byte $D9,$69,$CA
        .byte 0,0

patch_game:
        lda #<pace
        sta $0A8F
        lda #>pace
        sta $0A90
        lda #$EA                ; $FB6F is not SETPWRC on this ROM
        sta $0A70
        sta $0A71
        sta $0A72
        lda #$00                ; reset vector $0A00
        sta $0A67
        lda #$0A
        sta $0A6C
        lda #<shim
        sta $1D2D
        lda #>shim
        sta $1D2E
        lda #$20
        sta $6766
        lda #<pad_mix
        sta $6767
        lda #>pad_mix
        sta $6768
        lda #$B0                ; BCS +1 over the RTS, into the key handler
        sta $6769
        lda #$01
        sta $676A
        lda #$60
        sta $676B
        lda #<pad_axis
        sta $64FA
        sta $651B
        lda #>pad_axis
        sta $64FB
        sta $651C
        lda #$20
        sta $6539
        sta $6544
        sta $0BD1
        sta $168A
        sta $1804
        sta $68E6
        lda #<btn0
        sta $653A
        sta $0BD2
        sta $168B
        sta $1805
        sta $68E7
        lda #>btn0
        sta $653B
        sta $0BD3
        sta $168C
        sta $1806
        sta $68E8
        lda #<btn1
        sta $6545
        lda #>btn1
        sta $6546
        rts

fail:
        phx                     ; SETVID and COUT1 do not keep X
        jsr SETVID
        lda #CR
        jsr COUT1
        plx
fail_msg:
        lda msgs,x
        beq fail_end
        ora #$80
        jsr COUT1
        inx
        bne fail_msg
fail_end:
        lda #CR
        jsr COUT1
        brk

; --- one DOS sector -------------------------------------------------------
; trk, sec, dest set. 256 bytes land at dest. base is the file's first SD sector.

read_apple:
        lda trk
        sta idx
        stz idx+1
        ldx #4
ra_shl:
        asl idx
        rol idx+1
        dex
        bne ra_shl
        clc
        lda idx
        adc sec
        sta idx
        bcc ra_half
        inc idx+1
ra_half:
        lda idx
        and #1
        sta half
        lsr idx+1
        ror idx
        clc
        lda base
        adc idx
        sta $B0
        lda base+1
        adc idx+1
        sta $B1
        lda base+2
        adc #0
        sta $B2
        lda base+3
        adc #0
        sta $B3
        lda #<SDBUF
        sta $B8
        lda #>SDBUF
        sta $B9
        jsr SD_READ
        lda #>SDBUF
        clc
        adc half
        sta cp_lda+2
        lda dest
        sta $B8
        lda dest+1
        sta $B9
        ldy #0
cp_lda:
        lda SDBUF,y
        sta ($B8),y
        iny
        bne cp_lda
        rts

read_base:
        ldx #3
rb:
        lda base,x
        sta $B0,x
        dex
        bpl rb
        lda #<SDBUF
        sta $B8
        lda #>SDBUF
        sta $B9
        jmp SD_READ

walk_chain:
        lda #$FF
        sta fatsec
        sta fatsec+1
        sta fatsec+2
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
        sta $B0,x
        dex
        bpl fe_set
        lda #<SDBUF
        sta $B8
        lda #>SDBUF
        sta $B9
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
        sta entry,y
        inx
        iny
        cpy #4
        bne fe_copy
        lda entry+3
        and #$0F
        sta entry+3
        rts

; --- RWTS ------------------------------------------------------------------
; A/Y = IOB, as JSR $B7B5. Seek and read succeed; anything else returns $40.

shim:
        php
        sei
        sty iob
        sta iob+1
        ldx #9
sh_save:
        lda $B0,x
        sta zsave,x
        dex
        bpl sh_save
        lda $06                 ; IOB indirect; the game keeps this in its DOS zero page
        sta z06
        lda $07
        sta z07
        jsr point_iob
        ldy #$0C
        lda ($06),y
        beq sh_ok
        cmp #1
        bne sh_bad
        ldy #4
        lda ($06),y
        cmp #35
        bcs sh_bad
        sta trk
        ldy #5
        lda ($06),y
        cmp #16
        bcs sh_bad
        sta sec
        ldy #8
        lda ($06),y
        sta dest
        iny
        lda ($06),y
        sta dest+1
        jsr read_apple
sh_ok:
        lda #0
        bra sh_sta
sh_bad:
        lda #$40
sh_sta:
        pha
        jsr point_iob
        ldy #$0D
        pla
        sta ($06),y
        pha
        ldx #9
sh_rest:
        lda zsave,x
        sta $B0,x
        dex
        bpl sh_rest
        lda z06
        sta $06
        lda z07
        sta $07
        pla
        plp
        rts

point_iob:
        lda iob
        sta $06
        lda iob+1
        sta $07
        rts

; --- pads ------------------------------------------------------------------
; No key is waiting. Sample the pads; if Start or Select just went down,
; hand that to the game as Space or Esc (carry set, A = the key). Otherwise
; carry clear. A held pad writes $D4/$D5/$D6/$D7, and the release frame
; writes the center so a keyboard latch is left alone once the pad is idle.

pad_mix:
        lda KBD
        bpl pm_pad
        sec
        rts
pm_pad:
        jsr pad_read
        lda now+BT_START
        beq pm_start_up
        lda start_was
        bne pm_sel
        lda #1
        sta start_was
        lda #$A0
        sta KBD
        sec
        rts
pm_start_up:
        stz start_was
pm_sel:
        lda now+BT_SELECT
        beq pm_sel_up
        lda sel_was
        bne pm_axes
        lda #1
        sta sel_was
        lda #$9B
        sta KBD
        sec
        rts
pm_sel_up:
        stz sel_was
pm_axes:
        jsr pad_active
        bne pm_down
        lda pad_live
        beq pm_idle
        stz pad_live
        bra pm_store
pm_down:
        sta pad_live
pm_store:
        jsr game_axis
        lda vx
        sta $D5
        lda vy
        sta $D4
        lda btn_a
        sta $D6
        lda btn_b
        sta $D7
pm_idle:
        clc
        rts

; X = 0 or 1, the paddle PREAD was about to read. Y comes back as a paddle
; count: $00 one end, $80 center, $FF the other. The game's own compares
; ($3C / $BE) turn those into $FF / 0 / 1.
pad_axis:
        phx
        jsr pad_read
        jsr game_axis
        plx
        cpx #0
        beq pa_x
        ldy vy_raw
        rts
pa_x:
        ldy vx_raw
        rts

btn0:
        phx
        phy
        jsr pad_read
        ply
        plx
        lda btn_a
        rts

btn1:
        phx
        phy
        jsr pad_read
        ply
        plx
        lda btn_b
        rts

; now[] filled, both pads ORed. btn_a / btn_b are $00 or $80.
pad_read:
        phx
        phy
        stz VIA1_ORB
        lda #$40
        sta VIA1_ORB
        ldx #0
pr_bit:
        stz VIA1_ORB
        nop
        nop
        nop
        nop
        nop
        lda VIA1_ORB
        eor #$FF
        and #$30
        sta now,x
        lda #$80
        sta VIA1_ORB
        inx
        cpx #NBUTTONS
        bne pr_bit
        stz VIA1_ORB
        ldx #BT_LEFT
        jsr raw_axis
        sty vx_raw
        ldx #BT_UP
        jsr raw_axis
        sty vy_raw
        lda #0
        sta btn_a
        sta btn_b
        lda now+BT_B
        ora now+BT_A
        ora now+BT_X
        beq pr_b0
        lda #$80
        sta btn_a
pr_b0:
        lda now+BT_Y
        beq pr_done
        lda #$80
        sta btn_b
pr_done:
        ply
        plx
        rts

; X = the low button of an axis, X+1 the high one. Y = $00 / $80 / $FF.
raw_axis:
        lda now,x
        beq ra_not
        lda now+1,x
        bne ra_mid
        ldy #0
        rts
ra_not:
        lda now+1,x
        beq ra_mid
        ldy #$FF
        rts
ra_mid:
        ldy #$80
        rts

; vx/vy are the game's $FF / 0 / 1. vx_raw/vy_raw stay as paddle counts.
game_axis:
        lda vx_raw
        jsr raw_to_game
        sta vx
        lda vy_raw
        jsr raw_to_game
        sta vy
        rts

raw_to_game:
        beq rt_low
        cmp #$FF
        beq rt_high
        lda #0
        rts
rt_low:
        lda #$FF
        rts
rt_high:
        lda #1
        rts

; A nonzero when a direction or a face button is down.
pad_active:
        lda now+BT_UP
        ora now+BT_DOWN
        ora now+BT_LEFT
        ora now+BT_RIGHT
        ora now+BT_B
        ora now+BT_A
        ora now+BT_X
        ora now+BT_Y
        rts

; --- frame pace ------------------------------------------------------------
; One frame just finished ($0A8E). Stretch it by 138/256 so the whole frame
; matches the Apple II clock. Timer 1 free-runs and is polled; its interrupts
; stay off. Without a counting timer the frame is not padded.

pace:
        bit have_timer
        bpl pace_go
        jsr delta
        jsr scale
        jsr burn
        jsr snap
pace_go:
        jmp $0A76

timer_init:
        lda #$7F
        sta MB_IER
        sta MB_IFR
        lda #$40
        sta MB_ACR
        lda #$FF
        sta $C406               ; T1 latch low, then the high write loads $FFFF
        sta MB_T1CH
        stz have_timer
        jsr snap
        ldx #20
ti_wait:
        dex
        bne ti_wait
        jsr delta
        lda el+1
        bne ti_off
        lda el
        cmp #40
        bcc ti_off
        cmp #220
        bcs ti_off
        lda #$80
        sta have_timer
ti_off:
        jsr snap
        rts

snap:
        lda MB_T1CH
        sta mark+1
        lda MB_T1CL
        sta mark
        lda MB_T1CH
        cmp mark+1
        bne snap
        rts

delta:
        lda MB_T1CH
        sta nowt+1
        lda MB_T1CL
        sta nowt
        lda MB_T1CH
        cmp nowt+1
        bne delta
        sec
        lda mark
        sbc nowt
        sta el
        lda mark+1
        sbc nowt+1
        sta el+1
        rts

scale:
        ldx #1
        jsr shr
        lda t
        sta extra
        lda t+1
        sta extra+1
        ldx #5
        jsr shr
        jsr add_t
        ldx #7
        jsr shr
add_t:
        clc
        lda extra
        adc t
        sta extra
        lda extra+1
        adc t+1
        sta extra+1
        rts

shr:
        lda el
        sta t
        lda el+1
        sta t+1
shr_l:
        lsr t+1
        ror t
        dex
        bne shr_l
        rts

burn:
        lda extra
        ora extra+1
        beq burn_out
        sec
        lda extra
        sbc #35
        sta extra
        lda extra+1
        sbc #0
        sta extra+1
        bcs burn
burn_out:
        rts

runs:
        .byte $21,$00,32,$20,1
        .byte $19,$0F,23,$0A,0
        .byte $1B,$0F,25,$60,0
        .byte 0,0,0

loadcmd:
        .byte CTRL_D
        .asciiz "FLOAD JUNGLE.DSK 2000 0000 00FF"

msgs:
msg_rom:     .byte "JUNGLE NEEDS THE 3RIC ROM",0
msg_missing: .byte "JUNGLE.DSK IS MISSING",0
msg_place:   .byte "JUNGLE.DSK NOT FOUND",0
msg_frag:    .byte "JUNGLE.DSK IS FRAGMENTED",0
msg_disk:    .byte "NOT THIS JUNGLE HUNT",0

sum:        .word 0
savecsw:    .word 0
spc:        .byte 0
clus:       .res 4
base:       .res 4
fatstart:   .res 4
datastart:  .res 4
entry:      .res 4
fatsec:     .res 4
tmp:        .res 4
left:       .word 0
trk:        .byte 0
sec:        .byte 0
page:       .byte 0
count:      .byte 0
dir:        .byte 0
ridx:       .byte 0
idx:        .word 0
half:       .byte 0
dest:       .word 0
iob:        .word 0
z06:        .byte 0
z07:        .byte 0
zsave:      .res 10
have_timer: .byte 0
mark:       .word 0
nowt:       .word 0
el:         .word 0
t:          .word 0
extra:      .word 0
now:        .res NBUTTONS
vx_raw:     .byte 0
vy_raw:     .byte 0
vx:         .byte 0
vy:         .byte 0
btn_a:      .byte 0
btn_b:      .byte 0
start_was:  .byte 0
sel_was:    .byte 0
pad_live:   .byte 0

resident_end:
