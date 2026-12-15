package main

import (
	"encoding/binary"
	"errors"
	"image"
	"image/color"
)

/* ---------- BLP2 ---------- */
func decodeBLP(d []byte) (image.Image, error) {
	if len(d) < 148 || string(d[:4]) != "BLP2" {
		return nil, errors.New("no es BLP2")
	}
	comp, alphaDepth, alphaType := d[8], d[9], d[10]
	w := int(binary.LittleEndian.Uint32(d[12:]))
	h := int(binary.LittleEndian.Uint32(d[16:]))
	off := int(binary.LittleEndian.Uint32(d[20:]))
	size := int(binary.LittleEndian.Uint32(d[84:]))
	if w <= 0 || h <= 0 || w > 4096 || h > 4096 || off+size > len(d) {
		return nil, errors.New("BLP dañado")
	}
	px := d[off : off+size]
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	switch comp {
	case 1: // paleta
		pal := d[148 : 148+1024]
		n := w * h
		if len(px) < n {
			return nil, errors.New("BLP corto")
		}
		for i := 0; i < n; i++ {
			c := pal[int(px[i])*4:]
			a := byte(255)
			switch alphaDepth {
			case 1:
				if i/8+n < len(px) && px[n+i/8]>>(uint(i)%8)&1 == 0 {
					a = 0
				}
			case 4:
				if n+i/2 < len(px) {
					v := px[n+i/2] >> (uint(i%2) * 4) & 0xF
					a = v * 17
				}
			case 8:
				if n+i < len(px) {
					a = px[n+i]
				}
			}
			img.Pix[i*4], img.Pix[i*4+1], img.Pix[i*4+2], img.Pix[i*4+3] = c[2], c[1], c[0], a
		}
	case 2: // DXT
		mode := 1
		if alphaDepth > 1 {
			if alphaType == 7 {
				mode = 5
			} else {
				mode = 3
			}
		}
		decodeDXT(img, px, w, h, mode, alphaDepth)
	case 3: // BGRA
		for i := 0; i < w*h && i*4+3 < len(px); i++ {
			img.Pix[i*4], img.Pix[i*4+1], img.Pix[i*4+2], img.Pix[i*4+3] = px[i*4+2], px[i*4+1], px[i*4], px[i*4+3]
		}
	default:
		return nil, errors.New("BLP no soportado")
	}
	return img, nil
}

func c565(v uint16) [3]int {
	r, g, b := int(v>>11&31), int(v>>5&63), int(v&31)
	return [3]int{r<<3 | r>>2, g<<2 | g>>4, b<<3 | b>>2}
}

func decodeDXT(img *image.NRGBA, d []byte, w, h, mode int, alphaDepth byte) {
	bsz := 8
	if mode != 1 {
		bsz = 16
	}
	bw, bh := (w+3)/4, (h+3)/4
	for by := 0; by < bh; by++ {
		for bx := 0; bx < bw; bx++ {
			o := (by*bw + bx) * bsz
			if o+bsz > len(d) {
				return
			}
			blk := d[o : o+bsz]
			var alpha [16]byte
			for i := range alpha {
				alpha[i] = 255
			}
			cb := blk
			if mode == 3 {
				for i := 0; i < 16; i++ {
					v := blk[i/2] >> (uint(i%2) * 4) & 0xF
					alpha[i] = v * 17
				}
				cb = blk[8:]
			} else if mode == 5 {
				a0, a1 := int(blk[0]), int(blk[1])
				var t [8]int
				t[0], t[1] = a0, a1
				if a0 > a1 {
					for k := 1; k < 7; k++ {
						t[k+1] = ((7-k)*a0 + k*a1) / 7
					}
				} else {
					for k := 1; k < 5; k++ {
						t[k+1] = ((5-k)*a0 + k*a1) / 5
					}
					t[6], t[7] = 0, 255
				}
				bits := uint64(0)
				for k := 0; k < 6; k++ {
					bits |= uint64(blk[2+k]) << (8 * uint(k))
				}
				for i := 0; i < 16; i++ {
					alpha[i] = byte(t[bits>>(3*uint(i))&7])
				}
				cb = blk[8:]
			}
			c0v, c1v := binary.LittleEndian.Uint16(cb), binary.LittleEndian.Uint16(cb[2:])
			c0, c1 := c565(c0v), c565(c1v)
			var pal [4][4]int
			pal[0] = [4]int{c0[0], c0[1], c0[2], 255}
			pal[1] = [4]int{c1[0], c1[1], c1[2], 255}
			if c0v > c1v || mode != 1 {
				for k := 0; k < 3; k++ {
					pal[2][k] = (2*c0[k] + c1[k]) / 3
					pal[3][k] = (c0[k] + 2*c1[k]) / 3
				}
				pal[2][3], pal[3][3] = 255, 255
			} else {
				for k := 0; k < 3; k++ {
					pal[2][k] = (c0[k] + c1[k]) / 2
				}
				pal[2][3] = 255
				if alphaDepth > 0 {
					pal[3] = [4]int{0, 0, 0, 0}
				} else {
					pal[3] = [4]int{0, 0, 0, 255}
				}
			}
			idx := binary.LittleEndian.Uint32(cb[4:])
			for i := 0; i < 16; i++ {
				x, y := bx*4+i%4, by*4+i/4
				if x >= w || y >= h {
					continue
				}
				p := pal[idx>>(2*uint(i))&3]
				a := byte(p[3])
				if mode != 1 {
					a = alpha[i]
				}
				o := (y*w + x) * 4
				img.Pix[o], img.Pix[o+1], img.Pix[o+2], img.Pix[o+3] = byte(p[0]), byte(p[1]), byte(p[2]), a
			}
		}
	}
}

/* ---------- TGA ---------- */
func decodeTGA(d []byte) (image.Image, error) {
	if len(d) < 18 {
		return nil, errors.New("TGA corto")
	}
	idLen, cmType, typ := int(d[0]), d[1], d[2]
	cmLen := int(binary.LittleEndian.Uint16(d[5:]))
	cmBits := int(d[7])
	w, h := int(binary.LittleEndian.Uint16(d[12:])), int(binary.LittleEndian.Uint16(d[14:]))
	bpp, desc := int(d[16]), d[17]
	if w == 0 || h == 0 || w > 4096 || h > 4096 {
		return nil, errors.New("TGA dañado")
	}
	p := 18 + idLen
	if cmType == 1 {
		p += cmLen * ((cmBits + 7) / 8)
	}
	gray := typ == 3 || typ == 11
	rle := typ >= 9
	if !(typ == 2 || typ == 3 || typ == 10 || typ == 11) {
		return nil, errors.New("TGA no soportado")
	}
	bp := bpp / 8
	n := w * h
	raw := make([]byte, n*bp)
	if !rle {
		if p+len(raw) > len(d) {
			return nil, errors.New("TGA corto")
		}
		copy(raw, d[p:])
	} else {
		o := 0
		for o < len(raw) && p < len(d) {
			hd := int(d[p])
			p++
			cnt := hd&0x7F + 1
			if hd&0x80 != 0 {
				if p+bp > len(d) {
					break
				}
				for k := 0; k < cnt && o < len(raw); k++ {
					copy(raw[o:], d[p:p+bp])
					o += bp
				}
				p += bp
			} else {
				l := cnt * bp
				if p+l > len(d) {
					l = len(d) - p
				}
				copy(raw[o:], d[p:p+l])
				o += l
				p += l
			}
		}
	}
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	top := desc&0x20 != 0
	for y := 0; y < h; y++ {
		sy := y
		if !top {
			sy = h - 1 - y
		}
		for x := 0; x < w; x++ {
			s := raw[(sy*w+x)*bp:]
			var c color.NRGBA
			switch {
			case gray && bp == 1:
				c = color.NRGBA{s[0], s[0], s[0], 255}
			case gray && bp == 2:
				c = color.NRGBA{s[0], s[0], s[0], s[1]}
			case bp == 3:
				c = color.NRGBA{s[2], s[1], s[0], 255}
			case bp == 4:
				c = color.NRGBA{s[2], s[1], s[0], s[3]}
			case bp == 2:
				v := binary.LittleEndian.Uint16(s)
				r, g, b := byte(v>>10&31), byte(v>>5&31), byte(v&31)
				c = color.NRGBA{r<<3 | r>>2, g<<3 | g>>2, b<<3 | b>>2, 255}
			}
			img.SetNRGBA(x, y, c)
		}
	}
	return img, nil
}
