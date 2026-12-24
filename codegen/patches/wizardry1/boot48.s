; RTSTRP.APPLE ($9200-$BEFF): check the BIOS bodies and table, then
; replace the common entry after LDY #op / STY $03AC.
BIOS_BODY   = $AF31

enter_runtime:
        ldx #rt_sig_end-rt_sig-1
rt_chk:
        lda $AF28,x
        cmp rt_sig,x
        bne wrong_bios
        dex
        bpl rt_chk
        ldx #5
jt_chk:
        lda $BDC5,x
        cmp jt_sig,x
        bne wrong_bios
        dex
        bpl jt_chk
        lda #$4C                ; JMP disk_entry
        sta BIOS_BODY
        lda #<DISK_ENTRY
        sta BIOS_BODY+1
        lda #>DISK_ENTRY
        sta BIOS_BODY+2

        ldx #$FF
        txs
        ldx #$60                ; boot slot 6, as the Pascal boot block leaves it
        lda $C082
        jmp ($BEFE)
wrong_bios:
        jmp bad_rt

rt_sig:     .byte $A0,$02,$D0,$02,$A0,$01,$8C,$AC,$03,$68,$85,$C0
rt_sig_end:
jt_sig:     .byte $4C,$28,$AF,$4C,$2C,$AF
