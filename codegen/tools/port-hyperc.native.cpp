// Native ROM/SPI/PS2 acceptance for the owner-supplied Hyper C distribution.
#include "SDCard.h"
#include "vm.h"
#include <algorithm>
#include <array>
#include <fstream>
#include <iostream>
#include <iterator>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace
{
    void require(bool ok, const std::string& message)
    {
        if (!ok) throw std::runtime_error(message);
    }

    struct Machine
    {
        SDCard sd;
        std::unique_ptr<VM> vm = std::make_unique<VM>(false);
        CPU* cpu = vm->GetCPU();
        uint64_t cycles = 0, next = 0;
        uint16_t input;
        std::string serial;
        unsigned phase = 0, bit = 0, commands = 0, interrupts = 0, installChecks = 0;
        bool clock = true;
        std::array<uint8_t, 11> bits{};
        struct Frame { uint16_t pc; uint8_t a, x, y, sp, p; bool basic; };
        std::vector<Frame> frames;

        void pins(bool data, bool high)
        {
            vm->GetVIA1()->SetPortAInputBits(0xc0, (data ? 0x80 : 0) | (high ? 0x40 : 0));
            if (clock && !high) vm->SignalVIA1Pin(VIA::CA2);
            clock = high;
        }

        // The real ROM's bidirectional Caps Lock LED exchange, with a keyboard
        // peer clocking the host command, line ACK and $FA reply.
        void peer()
        {
            const auto ddr = vm->GetVIA1()->ReadRegister(VIA::DDRA);
            if (!phase)
            {
                if ((ddr & 0xc0) != 0x80 || vm->GetVIA1()->GetPortAOutput() & 0x80) return;
                bit = 0; pins(true, false); phase = 1; next = cycles + 80;
            }
            if (cycles < next) return;
            switch (phase)
            {
            case 1: pins(true, true); phase = 2; next += 80; break;
            case 2:
                pins(true, false);
                bits[bit++] = (vm->GetVIA1()->GetPortAOutput() >> 7) & 1;
                if (bit == bits.size())
                {
                    require(!bits[0] && bits[10], "invalid keyboard host frame");
                    uint8_t parity = bits[9];
                    for (int i = 1; i < 9; i++) parity ^= bits[i];
                    require(parity == 1, "invalid keyboard host parity");
                    ++commands;
                }
                phase = bit == bits.size() ? 3 : 1; next += 80; break;
            case 3:
                if (ddr & 0x80) break;
                pins(false, false); phase = 4; next = cycles + 80; break;
            case 4:
                pins(true, true);
                bits = {0, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1};
                bit = 0; phase = 5; next = cycles + 320; break;
            case 5: pins(bits[bit] != 0, false); phase = 6; next += 80; break;
            case 6:
                pins(bits[bit] != 0, true);
                phase = ++bit == bits.size() ? 7 : 5; next += 80; break;
            case 7: pins(true, true); phase = 0; break;
            }
        }

        void step()
        {
            peer();
            const Frame before{cpu->PC, cpu->A, cpu->X, cpu->Y, cpu->SP, cpu->flags.reg, vm->IsROMVisible(0x9000)};
            const bool executing = vm->WillExecuteCurrentInstruction();
            cycles += vm->Step();
            if (!executing && cpu->PC == 0xf1bb && cpu->SP == uint8_t(before.sp - 3))
                frames.push_back(before);
            else if (!frames.empty() && cpu->PC == frames.back().pc && cpu->SP == frames.back().sp)
            {
                const Frame f = frames.back();
                require(f.a == cpu->A && f.x == cpu->X && f.y == cpu->Y, "NMI corrupted A/X/Y");
                require((f.p & 0xcf) == (cpu->flags.reg & 0xcf), "NMI corrupted flags");
                const bool exitWindow = f.pc >= 0xf1c6 && f.pc <= 0xf1cd;
                require(exitWindow || f.basic == vm->IsROMVisible(0x9000), "NMI changed BASIC banking");
                frames.pop_back();
                ++interrupts;
            }
        }

        void run(uint64_t budget)
        {
            const uint64_t end = cycles + budget;
            while (cycles < end) step();
        }

        std::string screen()
        {
            std::string text;
            for (int r = 0; r < 24; r++)
            {
                const int base = 0x400 + (r & 7) * 128 + (r >> 3) * 40;
                for (int c = 0; c < 40; c++) text += char(vm->PeekData(base + c) & 0x7f);
                text += '\n';
            }
            return text;
        }

        void waitInput()
        {
            const uint64_t deadline = cycles + 3000000000ULL;
            while (cpu->PC != input && cycles < deadline) step();
            require(cpu->PC == input, "Hyper C did not return to input:\n" + screen());
        }

        void scan(uint8_t code)
        {
            std::array<uint8_t, 11> frame{};
            uint8_t parity = 1;
            for (int i = 0; i < 8; i++) { frame[i + 1] = (code >> i) & 1; parity ^= frame[i + 1]; }
            frame[9] = parity; frame[10] = 1;
            for (const auto value : frame)
            {
                pins(value != 0, false); run(80);
                pins(value != 0, true); run(80);
            }
            run(160);
        }

        void key(uint8_t code)
        {
            scan(code); run(12000);
            scan(0xf0); scan(code); run(12000);
        }

        void type(const std::string& text)
        {
            constexpr uint8_t letters[] = {
                0x1c,0x32,0x21,0x23,0x24,0x2b,0x34,0x33,0x43,0x3b,0x42,0x4b,0x3a,
                0x31,0x44,0x4d,0x15,0x2d,0x1b,0x2c,0x3c,0x2a,0x1d,0x22,0x35,0x1a };
            for (const char c : text)
            {
                waitInput();
                if (c >= 'a' && c <= 'z') key(letters[c - 'a']);
                else if (c == ' ') key(0x29);
                else if (c == '.') key(0x49);
                else if (c == '\r') key(0x5a);
                else throw std::runtime_error("unmapped test character");
            }
            waitInput();
        }
    };
}

int wmain(int argc, wchar_t** argv)
{
    try
    {
        require(argc == 4, "usage: hyperc-native <rom> <card> <con-in-decimal>");
        Machine m;
        m.vm->CallbackReceiveChar = [&](uint8_t c) { m.serial += char(c); };
        m.vm->CallbackDebugString = [](char* text) { throw std::runtime_error(text); };
        m.input = uint16_t(std::stoul(argv[3]));
        std::ifstream file(argv[1], std::ios::binary);
        const std::vector<uint8_t> rom{std::istreambuf_iterator<char>(file), {}};
        require(rom.size() >= 65536, "cannot read system ROM");
        std::copy_n(rom.begin(), 65536, m.vm->GetData());
        std::copy_n(rom.begin() + 0x9000, 0x3000, m.vm->GetBasicRom());
        require(m.sd.LoadImageFile(argv[2]) == 0, "cannot map test card");
        m.vm->CallbackWriteMemory = [&](uint16_t address, uint8_t byte) {
            if ((address == 0xf1bb && byte == 0x4c) || (address == 0xf1bc && byte == 0x9f)
                || (address == 0xf1bd && byte == 0xfa) || (address == 0xf1d5 && byte == 0x4c)
                || (address == 0xf1d6 && byte == 0xab) || (address == 0xf1d7 && byte == 0xfa))
            {
                require(m.vm->IsROMVisible(0xd000), "NMI patch written while live RAM vectors were exposed");
                ++m.installChecks;
                m.vm->SignalVIA1Pin(VIA::CB1);
            }
            if (address != 0xc201 && address != 0xc20f) return;
            const auto reg = m.vm->GetVIA1()->GetPortAOutput();
            m.sd.SetCS(reg & 0x10); m.sd.SetMOSI(reg & 4); m.sd.SetSCK(reg & 8);
            m.vm->GetVIA1()->SetPortAInputBits(2, m.sd.GetMISO() ? 2 : 0);
        };
        m.vm->Reset();
        m.run(5000000);
        for (const char c : std::string("CD HYPERC\rBRUN HC0800.PRG 0800\r"))
        {
            m.vm->WriteData(0xc000, uint8_t(c) | 0x80);
            m.run(2000000);
        }
        m.waitInput();
        require(m.installChecks == 6, "all NMI patch-byte boundaries must be exercised");
        const auto protectedByte = m.vm->ReadData(0xd000);
        m.vm->WriteData(0xd000, protectedByte ^ 0xff);
        require(m.vm->ReadData(0xd000) == protectedByte, "shadow firmware is not write-protected");
        // At this point Hyper C owns the private upper-ROM copy. Both LED
        // transactions must preserve Y, unlike the unwrapped ROM delay loops.
        m.interrupts = 0;
        const auto editorY = m.cpu->Y;
        m.cpu->Y = 0x77;
        m.key(0x58);
        m.run(100000);
        m.key(0x58);
        m.run(100000);
        require(m.commands >= 4, "Caps Lock LED exchanges were not completed");
        require(m.cpu->Y == 0x77, "Caps Lock changed the editor's Y register");
        m.cpu->Y = editorY;
        m.type("cc hello\r");
        require(m.screen().find("Pass 2...") != std::string::npos, "native compiler/linker did not complete:\n" + m.screen());
        m.type("hello\r");
        require(m.screen().find("HELLO FROM 3RIC") != std::string::npos, "native compiled program did not execute:\n" + m.screen());
        require(m.interrupts > 100, "real PS/2 NMIs were not exercised");
        require(!m.vm->IsROMVisible(0x9000) && !m.vm->IsROMVisible(0xd000), "Hyper C banking changed");
        std::cout << "PASS native Hyper C compile/run: " << m.interrupts << " checked PS/2 NMIs, " << m.commands << " LED commands\n";
        return 0;
    }
    catch (const std::exception& e) { std::cerr << "FAIL " << e.what() << '\n'; return 1; }
}
