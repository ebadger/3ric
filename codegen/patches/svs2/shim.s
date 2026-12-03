; Spy vs Spy II for 3RIC - SD reader and SNES keys.
;
; The second-stage loader at $4000 is the game's own. It seeks with the
; Disk II phase lines and reads nibbles from $C08C. Those routines are
; replaced: $4053, $4059 and $41AF are RTS (written by the loader), $4089
; is the RTS below, and $4100 reads logical sectors from SVS2.DSK.
;
; $4100's contract is the game's: $EC track, $ED sector, ($13) buffer,
; $08 pages. Sectors count down and wrap to the next track, as the nibble
; reader did. A 256-byte sector is one half of SD sector
; base+((T*16)+S)/2. The ROM's sd_readsector ($E1B9) needs ROM mapped and
; uses $B0-$B9, which are saved. Bank 1 is restored before the return.
; The code ends before the game's sector table at $41D8.
;
; The three keyboard reads ($66F2 action, $66FE escape, $6746 direction)
; are patched to the routines at $408A. A typed key wins. Otherwise the
; D-pad sends the game's own keys (A left, Z right, K up, L down), B sends
; Ctrl-R (the action key), Y sends Q (the trap key) and Start sends Esc.
; Pads are clocked on VIA1 port B, not through $C070.

PADPORT     = $C200
KBD         = $C000
SD_READ     = $E1B9
SDBUF       = $C800
PORT_BASE   = $CFF0

        .org $405A

; Bit clear = pressed. CMP #$30 leaves carry set when the data pins are
; idle, and that carry is rotated in. Eight rotates, then four clocks so
; the pads finish the 12-bit frame. Ends before the seek entry at $4089.
scan:
        lda #$40
        sta PADPORT
        stz cur
        ldy #8
scan8:
        stz PADPORT
        lda PADPORT
        and #$30
        cmp #$30
        rol cur
        lda #$80
        sta PADPORT
        dey
        bne scan8
        ldy #4
scan4:
        stz PADPORT
        lda #$80
        sta PADPORT
        dey
        bne scan4
        rts

        .org $4089

        rts                     ; the seek at $4089

; Y and N come out as LDY $C000 would. A and X are preserved.
; cur bit 7..0 after eight rotates, clear when pressed:
; B Y Select Start Up Down Left Right.
pad_action:
        ldx #0                  ; B -> Ctrl-R
        bra pad_one
pad_esc:
        ldx #1                  ; Start -> Esc
pad_one:
        pha
        phx
        jsr scan
        lda KBD
        bmi pad_key
        lda cur
        and one_mask,x
        bne pad_none
        lda one_key,x
        bra pad_out
pad_dir:
        pha
        phx
        jsr scan
        lda KBD
        bmi pad_key
        ldx #4
dir_loop:
        lda cur
        and dir_mask,x
        beq dir_hit
        dex
        bpl dir_loop
pad_none:
        lda #0
        bra pad_out
dir_hit:
        lda dir_key,x
        bra pad_out
pad_key:
        tax
        txa
pad_out:
        sta keytmp
        plx
        pla
        ldy keytmp
        rts

one_mask: .byte $80,$10
one_key:  .byte $92,$9B
dir_mask: .byte $40,$04,$08,$01,$02
dir_key:  .byte $D1,$CC,$CB,$DA,$C1
pad_end:

; The game JSRs $41AF to recalibrate. That byte has to stay an RTS, so the
; sector reader's exit and its saved zero page live in the gap below $4100.
        .org $40E0
restore_zp:
        ldx #9
rs_zp:
        lda zsave,x
        sta $B0,x
        dex
        bpl rs_zp
        rts
keytmp: .byte 0
cur:    .byte 0
half:   .byte 0
idx:    .word 0
zsave:  .res 10

        .org $4100

read_pages:
        php
        sei
        ldx #9
sv_zp:
        lda $B0,x
        sta zsave,x
        dex
        bpl sv_zp
rd_page:
        lda $08
        bne rd_body
        jmp rd_done
rd_body:
        stz idx+1
        lda $EC
        asl a
        asl a
        rol idx+1
        asl a
        rol idx+1
        asl a
        rol idx+1
        clc
        adc $ED
        sta idx
        bcc rd_half
        inc idx+1
rd_half:
        lda idx
        and #1
        sta half
        lsr idx+1
        ror idx
        clc
        lda PORT_BASE
        adc idx
        sta $B0
        lda PORT_BASE+1
        adc idx+1
        sta $B1
        lda PORT_BASE+2
        adc #0
        sta $B2
        lda PORT_BASE+3
        adc #0
        sta $B3
        bit $C082
        bit $C082
        lda #<SDBUF
        sta $B8
        lda #>SDBUF
        sta $B9
        jsr SD_READ
        bit $C08B
        bit $C08B
        lda #>SDBUF
        clc
        adc half
        sta rd_src+2
        lda $13
        sta rd_dst+1
        lda $14
        sta rd_dst+2
        ldy #0
rd_src:
        lda SDBUF,y
rd_dst:
        sta $FF00,y
        iny
        bne rd_src
        dec $08
        beq rd_done
        inc $14
        dec $ED
        bmi rd_wrap
        jmp rd_page
rd_wrap:
        lda #$0F
        sta $ED
        inc $EC
        jmp rd_page
rd_done:
        jsr restore_zp
        plp
        rts

        .org $41AF
        rts
shim_end:
