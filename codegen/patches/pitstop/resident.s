; Pitstop II for 3RIC. Resident at $B700, which the game's own copy
; into the DOS area stops at $B6FF. The language-card copy at startup
; takes the NMI and IRQ vectors from the patched image and points them
; here, because bank 2 then hides the ROM. PS/2 edges and the $C010
; strobe are handled in place; anything else goes to the ROM handler
; and the bank that was mapped ($C083, or $C08B when $DFFF is $A5) is
; restored. Bank 1's vectors are written by enter_b1, the patch on the
; game's only bank-1 window.
;
; boot replaces HELLO: FLOAD the patched PITSTOP II image at $0800 and
; jump to it. load_pit1 replaces the Ctrl-D BLOAD of PIT1. pad_axis
; replaces both paddle loops so nothing strobes $C070.

RESIDENT    = $B700
VIA_IFR     = $C20D
VIA_PA_NH   = $C20F
VIA1_ORB    = $C200
KBSTATE     = $CE00
KBTEMP      = $CE01
KBD_NONPRINT = $CE19
KBD         = $C000
CSW         = $36
MUTE_OUTPUT = $CE09
NMI_NEST    = $CAFE
LC_ROM      = $C082
BANKSIG     = $DFFF
SIG_BANK1   = $A5
COUT        = $FDED
SETNORM     = $FE84
INIT        = $FB2F
SETVID      = $FE93
SETKBD      = $FE89
DOS_HOOK    = $03EA
DOS_ENTRY   = $EDBC
CTRL_D      = $84               ; the collector compares with the high bit set
CR          = $8D
NBUTTONS    = 12
BT_B        = 0
BT_Y        = 1
BT_START    = 3
BT_UP       = 4
BT_DOWN     = 5
BT_LEFT     = 6
BT_RIGHT    = 7
BT_A        = 8
BT_X        = 9
PAD_LOW     = $20
PAD_MID     = $80
PAD_HIGH    = $E0

        .org RESIDENT

; --- language card interrupts ------------------------------------------------

nmi_entry:
        pha
nmi_dispatch:
        lda VIA_IFR
        lsr a
        bcs ps2_edge
        and #$08
        beq nmi_rom
        bra cb1_clear
ps2_edge:
        lda KBSTATE
        beq ps2_start
        dec a
        beq ps2_data
        dec a
        bne ps2_stop
        inc KBSTATE
        lda KBTEMP
        cmp #$12
        beq ps2_mod
        cmp #$59
        beq ps2_mod
        cmp #$14
        bne ps2_done
ps2_mod:
        sta KBD_NONPRINT
        bra ps2_done
ps2_data:
        lda VIA_PA_NH
        asl a
        ror KBTEMP
        bcc ps2_done
        bra ps2_next
ps2_start:
        lda #$80
        sta KBTEMP
ps2_next:
        inc KBSTATE
ps2_done:
        lda #$01
        bra nmi_ack
ps2_stop:
        lda VIA_IFR
        and #$10
        beq nmi_rom
cb1_clear:
        lda KBD
        and #$7F
        sta KBD
        lda #$10
nmi_ack:
        sta VIA_IFR
nmi_more:
        lda VIA_IFR
        bmi nmi_dispatch
        pla
        rti

nmi_rom:
        phx
        phy
        lda BANKSIG
        cmp #SIG_BANK1
        beq nmi_bank1
        lda #$83
        bra nmi_save
nmi_bank1:
        lda #$8B
nmi_save:
        pha
        lda #>nmi_back
        pha
        lda #<nmi_back
        pha
        lda #$04
        pha
        lda LC_ROM
        jmp ($FFFA)
nmi_back:
        pla
        tax
        lda $C000,x
        lda $C000,x
        ply
        plx
        bra nmi_more

irq_entry:
        pha
        lda BANKSIG
        cmp #SIG_BANK1
        beq irq_bank1
        lda #$83
        bra irq_save
irq_bank1:
        lda #$8B
irq_save:
        pha
        lda #>irq_back
        pha
        lda #<irq_back
        pha
        lda #$04
        pha
        lda LC_ROM
        jmp ($FFFE)
irq_back:
        pla
        phx
        tax
        lda $C000,x
        lda $C000,x
        plx
        pla
        rti

; The game's bank-1 window. Two BIT $C08B, then the signature and vectors
; so an NMI in that window returns here instead of into bank 1's old bytes.
enter_b1:
        bit $C08B
        bit $C08B
        lda #SIG_BANK1
        sta BANKSIG
        lda #<nmi_entry
        sta $FFFA
        lda #>nmi_entry
        sta $FFFB
        lda #<irq_entry
        sta $FFFE
        lda #>irq_entry
        sta $FFFF
        rts

setpwrc:
        lda $03F3
        eor #$A5
        sta $03F4
        rts

; --- boot and the one BLOAD ---------------------------------------------------

boot:
        jsr take_dos
        jsr prime_bank1
        ldx #0
        jsr fload_at
        lda $0800
        cmp #$AD
        bne load_bad
        jsr SETVID
        jsr SETKBD
        ldx #$FF
        txs
        jmp $0800

load_pit1:
        jsr save_zp
        ldx #1
        jsr fload_at
        jsr rest_zp
        lda $3FFD
        cmp #$4C
        bne load_bad
        rts

load_bad:
        ldx #0
bad_loop:
        lda msg_load,x
        beq bad_stop
        jsr COUT1
        inx
        bne bad_loop
bad_stop:
        brk

prime_bank1:
        jsr enter_b1
        bit LC_ROM
        bit LC_ROM
        rts

take_dos:
        lda MUTE_OUTPUT
        pha
        jsr DOS_HOOK
        lda CSW
        sta romcsw
        lda CSW+1
        sta romcsw+1
        pla
        sta MUTE_OUTPUT
        rts

; X = 0 PITMAIN, 1 PIT1. DOS uses $B0-$BF (save_b0). COUT may use
; X and Y, so the index is stacked and the command select is `which`.
fload_at:
        stx which
        jsr save_b0
        lda romcsw
        sta CSW
        lda romcsw+1
        sta CSW+1
        lda #$80
        sta MUTE_OUTPUT
        lda #CTRL_D
        jsr COUT
        ldy #0
fa_send:
        lda cmd_main,y
        ldx which
        beq fa_have
        lda cmd_pit1,y
fa_have:
        cmp #0
        beq fa_cr
        phy
        jsr COUT
        ply
        iny
        bne fa_send
fa_cr:
        lda #CR
        jsr COUT
        stz MUTE_OUTPUT
        jsr SETVID
        jmp rest_b0

save_zp:
        phy
        ldy #0
sz_loop:
        lda $00,y
        sta zpsave,y
        iny
        bne sz_loop
        ply
        rts

rest_zp:
        phy
        ldy #0
rz_loop:
        lda zpsave,y
        sta $00,y
        iny
        bne rz_loop
        ply
        rts

save_b0:
        phy
        ldy #$0F
sb_loop:
        lda $B0,y
        sta bsave,y
        dey
        bpl sb_loop
        ply
        rts

rest_b0:
        phy
        ldy #$0F
rb_loop:
        lda bsave,y
        sta $B0,y
        dey
        bpl rb_loop
        ply
        rts

quit:
        sei
        cld
        ldx #$FF
        txs
        bit LC_ROM
        bit LC_ROM
        stz NMI_NEST
        stz MUTE_OUTPUT
        stz KBD
        cli
        jsr SETNORM
        jsr INIT
        jsr SETVID
        jsr SETKBD
        jsr DOS_HOOK
        jmp DOS_ENTRY

; --- paddles ------------------------------------------------------------------
; X is the paddle the game asked for: 0 player 1, 1 player 2. Y comes back
; as the Apple paddle count. Left is low, right is high, centre is $80,
; which is the game's middle steering bucket.

pad_axis:
        phx
        jsr pad_scan
        plx
        cpx #0
        bne pad_p2
        ldy steer0
        rts
pad_p2:
        ldy steer1
        rts

buttons:
        jsr pad_scan
        lda btn0
        ora btn1
        rts

pad_scan:
        phx
        phy
        stz VIA1_ORB
        lda #$40
        sta VIA1_ORB
        ldx #0
ps_bit:
        stz VIA1_ORB
        nop
        nop
        nop
        nop
        nop
        lda VIA1_ORB
        eor #$FF
        pha
        and #$20
        sta now,x
        pla
        and #$10
        sta now+16,x
        lda #$80
        sta VIA1_ORB
        inx
        cpx #NBUTTONS
        bne ps_bit
        stz VIA1_ORB
        ldx #BT_LEFT
        jsr one_axis
        sta steer0
        ldx #BT_LEFT+16
        jsr one_axis
        sta steer1
        lda now+BT_B
        ora now+BT_X
        ora now+BT_B+16
        ora now+BT_X+16
        beq ps_b0
        lda #$80
ps_b0:
        sta btn0
        lda now+BT_A
        ora now+BT_Y
        ora now+BT_A+16
        ora now+BT_Y+16
        beq ps_b1
        lda #$80
ps_b1:
        sta btn1
        lda now+BT_START
        ora now+BT_START+16
        beq ps_up
        lda held
        bne ps_done
        lda #$A0
        sta held
        bit KBD
        bmi ps_done
        sta KBD
        bra ps_done
ps_up:
        stz held
ps_done:
        ply
        plx
        rts

; X = left button of a pad (X+1 is right). A = paddle count.
one_axis:
        lda now,x
        beq ax_high
        lda now+1,x
        bne ax_mid
        lda #PAD_LOW
        rts
ax_high:
        lda now+1,x
        beq ax_mid
        lda #PAD_HIGH
        rts
ax_mid:
        lda #PAD_MID
        rts

COUT1       = $FDF0
msg_load:   .byte $8D
            .text "PITSTOP FILE MISSING"
            .byte $8D,0
cmd_main:   .text "FLOAD PITMAIN 0800 0000 6BD2"
            .byte 0
cmd_pit1:   .text "FLOAD PIT1 3FFD 0000 5602"
            .byte 0

romcsw:     .word 0
which:      .byte 0
btn0:       .byte 0
btn1:       .byte 0
steer0:     .byte PAD_MID
steer1:     .byte PAD_MID
held:       .byte 0
now:        .res 32
bsave:      .res 16
zpsave:     .res 256

resident_end:
