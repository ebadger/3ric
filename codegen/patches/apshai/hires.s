; Temple of Apshai hi-res statements. Loaded at $F200, in the zero-filled
; gap above the NMI proxy. The ROM supplies HGR, HPLOT and DRAW; this file
; only parses Applesoft syntax and calls them. Statement handlers are entered
; with TXTPTR on the first character after the token (the dispatcher did the
; CHRGET). FRMEVL rewinds one character, which is why a handler can call it
; immediately.

.org $F200

TXTTAB_LO = $6A
TXTTAB_HI = $6B
CHRGET    = $00B2
CHRGOT    = $00B8
FRMEVL    = $D992
GETADR    = $E349
GETBYT    = $E2EF
SYNERR    = $DAE3
HPOSN     = $F411
HPLOT0    = $F457
HGLIN     = $F53A
DRAW1     = $F605
HGR       = $F3E2
COLORTBL  = $F6F6
SHAPE     = $E8
SHAPEL    = $1A
ROT       = $F9
SCALE     = $E7
COLOR     = $E4
XLO       = $0380
XHI       = $0381
YLO       = $0382
SHAPE_NO  = $0383
TOKEN_TO  = $9D
TOKEN_AT  = $C5

peek_hook:
        ldy $54
        bne peek_mem
        lda $53
        cmp #103
        bne peek_104
        lda TXTTAB_LO
        rts
peek_104:
        cmp #104
        bne peek_mem
        lda TXTTAB_HI
        rts
peek_mem:
        cpy #$C0
        bne peek_load
        lda $53
        cmp #$10
        bne peek_load
        lda $C000
        stz $C000
        rts
peek_load:
        ldy #$00
        lda ($53),y
        rts

poke_hook:
        lda $54
        bne poke_io
        lda $53
        cmp #103
        bne poke_104
        stx TXTTAB_LO
        rts
poke_104:
        cmp #104
        bne poke_store
        stx TXTTAB_HI
        rts
poke_io:
        cmp #$C0
        bne poke_store
        lda $53
        cmp #$10
        bne poke_store
        stz $C000
        rts
poke_store:
        txa
        ldy #$00
        sta ($53),y
        rts

stmt_rem:
        ldy #$00
rem_scan:
        lda ($B9),y
        beq rem_end
        iny
        bne rem_scan
rem_end:
        tya
        clc
        adc $B9
        sta $B9
        bcc rem_rts
        inc $BA
rem_rts:
        rts

stmt_hgr:
        jmp HGR

stmt_hcolor:
        jsr GETBYT
        cpx #$08
        bcc color_ok
        jmp SYNERR
color_ok:
        lda COLORTBL,x
        sta COLOR
        rts

stmt_rot:
        jsr GETBYT
        stx ROT
        rts

stmt_scale:
        jsr GETBYT
        stx SCALE
        rts

stmt_hplot:
        cmp #TOKEN_TO
        beq hplot_to
        jsr pair
        jsr plot_saved
hplot_next:
        cmp #TOKEN_TO
        bne hplot_done
hplot_to:
        jsr CHRGET
        jsr pair
        lda XLO
        ldx XHI
        ldy YLO
        jsr HGLIN
        jsr CHRGOT
        bra hplot_next
hplot_done:
        rts

stmt_draw_at:
        jsr GETBYT
        stx SHAPE_NO
        cmp #TOKEN_AT
        bne draw_go
        jsr CHRGET
        jsr pair
        lda YLO
        ldx XLO
        ldy XHI
        jsr HPOSN
draw_go:
        lda SHAPE
        sta SHAPEL
        lda SHAPE+1
        sta SHAPEL+1
        ldx SHAPE_NO
        jsr shape_lookup
        bcs hplot_done
        lda ROT
        jsr DRAW1
        jmp CHRGOT

shape_lookup:
        txa
        ldx #$00
        cmp (SHAPEL,x)
        beq shape_ok
        bcs shape_bad
shape_ok:
        asl
        bcc shape_idx
        inc SHAPEL+1
        clc
shape_idx:
        tay
        lda (SHAPEL),y
        adc SHAPEL
        tax
        iny
        lda (SHAPEL),y
        adc SHAPE+1
        sta SHAPEL+1
        stx SHAPEL
        clc
        rts
shape_bad:
        sec
        rts

pair:
        jsr FRMEVL
        jsr GETADR
        lda $53
        sta XLO
        lda $54
        sta XHI
        jsr CHRGOT
        cmp #','
        beq pair_comma
        jmp SYNERR
pair_comma:
        jsr CHRGET
        jsr FRMEVL
        jsr GETADR
        lda $53
        sta YLO
        jmp CHRGOT

plot_saved:
        lda YLO
        ldx XLO
        ldy XHI
        jsr HPLOT0
        jmp CHRGOT
