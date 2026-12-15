package main

import (
	"bytes"
	"compress/bzip2"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"io"
	"os"
	"strings"
	"sync"
)

var cryptTable [0x500]uint32

func init() {
	seed := uint32(0x00100001)
	for i := 0; i < 0x100; i++ {
		idx := i
		for j := 0; j < 5; j++ {
			seed = (seed*125 + 3) % 0x2AAAAB
			a := (seed & 0xFFFF) << 16
			seed = (seed*125 + 3) % 0x2AAAAB
			b := seed & 0xFFFF
			cryptTable[idx] = a | b
			idx += 0x100
		}
	}
}

func hashStr(s string, t uint32) uint32 {
	s1, s2 := uint32(0x7FED7FED), uint32(0xEEEEEEEE)
	for _, ch := range []byte(strings.ToUpper(s)) {
		s1 = cryptTable[(t<<8)+uint32(ch)] ^ (s1 + s2)
		s2 = uint32(ch) + s1 + s2 + (s2 << 5) + 3
	}
	return s1
}

func decrypt(data []byte, key uint32) {
	s2 := uint32(0xEEEEEEEE)
	for i := 0; i+4 <= len(data); i += 4 {
		s2 += cryptTable[0x400+(key&0xFF)]
		v := binary.LittleEndian.Uint32(data[i:])
		ch := v ^ (key + s2)
		key = ((^key << 0x15) + 0x11111111) | (key >> 0x0B)
		s2 = ch + s2 + (s2 << 5) + 3
		binary.LittleEndian.PutUint32(data[i:], ch)
	}
}

type MPQ struct {
	mu    sync.Mutex
	f     *os.File
	ssize uint32
	ht    []byte
	bt    []byte
	hcnt  uint32
}

func OpenMPQ(path string) (*MPQ, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	hdr := make([]byte, 44)
	if _, err := io.ReadFull(f, hdr[:32]); err != nil {
		f.Close()
		return nil, err
	}
	if string(hdr[:4]) != "MPQ\x1a" {
		f.Close()
		return nil, errors.New("no es MPQ")
	}
	ver := binary.LittleEndian.Uint16(hdr[12:])
	bs := binary.LittleEndian.Uint16(hdr[14:])
	hpos := uint64(binary.LittleEndian.Uint32(hdr[16:]))
	bpos := uint64(binary.LittleEndian.Uint32(hdr[20:]))
	hcnt := binary.LittleEndian.Uint32(hdr[24:])
	bcnt := binary.LittleEndian.Uint32(hdr[28:])
	if ver >= 1 {
		io.ReadFull(f, hdr[32:44])
		hpos |= uint64(binary.LittleEndian.Uint16(hdr[40:])) << 32
		bpos |= uint64(binary.LittleEndian.Uint16(hdr[42:])) << 32
	}
	m := &MPQ{f: f, ssize: 512 << bs, hcnt: hcnt}
	m.ht = make([]byte, hcnt*16)
	m.bt = make([]byte, bcnt*16)
	if _, err := f.ReadAt(m.ht, int64(hpos)); err != nil {
		f.Close()
		return nil, err
	}
	if _, err := f.ReadAt(m.bt, int64(bpos)); err != nil {
		f.Close()
		return nil, err
	}
	decrypt(m.ht, hashStr("(hash table)", 3))
	decrypt(m.bt, hashStr("(block table)", 3))
	return m, nil
}

func (m *MPQ) find(name string) int {
	if m.hcnt == 0 {
		return -1
	}
	a, b := hashStr(name, 1), hashStr(name, 2)
	i := hashStr(name, 0) % m.hcnt
	for n := uint32(0); n < m.hcnt; n++ {
		e := m.ht[i*16:]
		ha, hb := binary.LittleEndian.Uint32(e), binary.LittleEndian.Uint32(e[4:])
		bi := binary.LittleEndian.Uint32(e[12:])
		if bi == 0xFFFFFFFF {
			return -1
		}
		if ha == a && hb == b && bi != 0xFFFFFFFE {
			return int(bi)
		}
		i = (i + 1) % m.hcnt
	}
	return -1
}

func unpack(d []byte, size int) ([]byte, error) {
	if len(d) == size {
		return d, nil
	}
	if len(d) == 0 {
		return nil, errors.New("vacío")
	}
	mask := d[0]
	d = d[1:]
	var r io.Reader
	switch {
	case mask&0x10 != 0:
		r = bzip2.NewReader(bytes.NewReader(d))
	case mask&0x02 != 0:
		zr, err := zlib.NewReader(bytes.NewReader(d))
		if err != nil {
			return nil, err
		}
		r = zr
	default:
		return nil, errors.New("compresión no soportada")
	}
	out := make([]byte, 0, size)
	buf := bytes.NewBuffer(out)
	_, err := io.Copy(buf, r)
	return buf.Bytes(), err
}

func (m *MPQ) Read(name string) ([]byte, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	bi := m.find(name)
	if bi < 0 {
		return nil, os.ErrNotExist
	}
	e := m.bt[bi*16:]
	off := binary.LittleEndian.Uint32(e)
	csize := binary.LittleEndian.Uint32(e[4:])
	fsize := binary.LittleEndian.Uint32(e[8:])
	flags := binary.LittleEndian.Uint32(e[12:])
	if flags&0x80000000 == 0 {
		return nil, os.ErrNotExist
	}
	raw := make([]byte, csize)
	if _, err := m.f.ReadAt(raw, int64(off)); err != nil && err != io.EOF {
		return nil, err
	}
	var key uint32
	enc := flags&0x10000 != 0
	if enc {
		base := name[strings.LastIndexAny(name, "\\/")+1:]
		key = hashStr(base, 3)
		if flags&0x20000 != 0 {
			key = (key + off) ^ fsize
		}
	}
	comp := flags&0x200 != 0 || flags&0x100 != 0
	if flags&0x01000000 != 0 { // single unit
		if enc {
			decrypt(raw, key)
		}
		if comp {
			return unpack(raw, int(fsize))
		}
		return raw, nil
	}
	if !comp {
		return raw, nil
	}
	n := (fsize + m.ssize - 1) / m.ssize
	if uint32(len(raw)) < (n+1)*4 {
		return nil, errors.New("tabla de sectores rota")
	}
	ot := make([]byte, (n+1)*4)
	copy(ot, raw)
	if enc {
		decrypt(ot, key-1)
	}
	out := make([]byte, 0, fsize)
	for i := uint32(0); i < n; i++ {
		a, b := binary.LittleEndian.Uint32(ot[i*4:]), binary.LittleEndian.Uint32(ot[i*4+4:])
		if a > b || b > uint32(len(raw)) {
			return nil, errors.New("sector fuera de rango")
		}
		d := append([]byte(nil), raw[a:b]...)
		if enc {
			decrypt(d, key+i)
		}
		size := m.ssize
		if rest := fsize - i*m.ssize; rest < size {
			size = rest
		}
		u, err := unpack(d, int(size))
		if err != nil {
			return nil, err
		}
		out = append(out, u...)
	}
	return out, nil
}
