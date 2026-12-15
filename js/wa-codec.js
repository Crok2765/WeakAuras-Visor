/* WeakAuras codec: SavedVariables (Lua) parser, import-string decoder/encoder.
   Lua tables become plain JS objects; numeric keys are kept as their string form ("1","2",...). */
(function (G) {
  'use strict';

  /* ---------- Lua SavedVariables parser ---------- */
  function parseLua(src) {
    let i = 0;
    const n = src.length;
    const ws = () => {
      for (;;) {
        while (i < n && src.charCodeAt(i) <= 32) i++;
        if (src.startsWith('--', i)) {
          const m = /^--\[(=*)\[/.exec(src.slice(i, i + 20));
          if (m) { const end = src.indexOf(']' + m[1] + ']', i); i = end < 0 ? n : end + m[1].length + 2; }
          else { const e = src.indexOf('\n', i); i = e < 0 ? n : e + 1; }
        } else break;
      }
    };
    const str = () => {
      const q = src[i++];
      let out = '';
      while (i < n) {
        const c = src[i++];
        if (c === q) return out;
        if (c === '\\') {
          const d = src[i++];
          if (d === 'n') out += '\n';
          else if (d === 't') out += '\t';
          else if (d === 'r') out += '\r';
          else if (d === '\n') out += '\n';
          else if (d >= '0' && d <= '9') {
            let k = d;
            while (k.length < 3 && src[i] >= '0' && src[i] <= '9') k += src[i++];
            out += String.fromCharCode(+k);
          } else out += d;
        } else out += c;
      }
      return out;
    };
    const longStr = () => {
      const m = /^\[(=*)\[/.exec(src.slice(i, i + 20));
      const close = ']' + m[1] + ']';
      const start = i + m[0].length;
      const end = src.indexOf(close, start);
      i = end + close.length;
      let s = src.slice(start, end);
      if (s[0] === '\n') s = s.slice(1);
      return s;
    };
    const num = () => {
      const m = /^-?(0x[0-9a-fA-F]+|\d*\.?\d+(?:[eE][-+]?\d+)?|inf|nan)/.exec(src.slice(i, i + 40));
      i += m[0].length;
      return Number(m[0]);
    };
    const ident = () => {
      const m = /^[A-Za-z_]\w*/.exec(src.slice(i, i + 200));
      i += m[0].length;
      return m[0];
    };
    function value() {
      ws();
      const c = src[i];
      if (c === '{') return table();
      if (c === '"' || c === "'") return str();
      if (c === '[' && /^\[=*\[/.test(src.slice(i, i + 10))) return longStr();
      if (c === '-' || (c >= '0' && c <= '9') || c === '.') return num();
      const id = ident();
      if (id === 'true') return true;
      if (id === 'false') return false;
      if (id === 'nil') return null;
      return id;
    }
    function table() {
      i++;
      const t = {};
      let idx = 1;
      for (;;) {
        ws();
        if (src[i] === '}') { i++; return t; }
        if (src[i] === '[' && !/^\[=*\[/.test(src.slice(i, i + 10))) {
          i++;
          const k = value();
          ws(); i++; ws(); i++; // ] =
          t[String(k)] = value();
        } else {
          const save = i;
          if (/[A-Za-z_]/.test(src[i])) {
            const id = ident(); ws();
            if (src[i] === '=' && src[i + 1] !== '=') { i++; t[id] = value(); }
            else { i = save; t[String(idx++)] = value(); }
          } else t[String(idx++)] = value();
        }
        ws();
        if (src[i] === ',' || src[i] === ';') i++;
      }
    }
    const out = {};
    for (;;) {
      ws();
      if (i >= n) break;
      const name = ident();
      ws();
      if (src[i] !== '=') break;
      i++;
      out[name] = value();
    }
    return out;
  }

  /* ---------- LibDeflate print encoding ---------- */
  const ALPH = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789()';
  const REV = {};
  for (let k = 0; k < 64; k++) REV[ALPH[k]] = k;
  function decodeForPrint(s) {
    s = s.replace(/^[\s]+|[\s]+$/g, '');
    const out = [];
    let cache = 0, bits = 0;
    for (const ch of s) {
      const v = REV[ch];
      if (v === undefined) throw new Error('Carácter no válido en la cadena');
      cache += v * Math.pow(2, bits);
      bits += 6;
      while (bits >= 8) { out.push(cache & 255); cache = Math.floor(cache / 256); bits -= 8; }
    }
    return new Uint8Array(out);
  }
  function encodeForPrint(bytes) {
    let out = '', cache = 0, bits = 0;
    for (const b of bytes) {
      cache += b * Math.pow(2, bits);
      bits += 8;
      while (bits >= 6) { out += ALPH[cache & 63]; cache = Math.floor(cache / 64); bits -= 6; }
    }
    if (bits > 0) out += ALPH[cache & 63];
    return out;
  }
  async function streamBytes(bytes, stream) {
    const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
    return new Uint8Array(await res.arrayBuffer());
  }
  const inflate = b => streamBytes(b, new DecompressionStream('deflate-raw'));
  const deflate = b => streamBytes(b, new CompressionStream('deflate-raw'));

  /* ---------- LibSerialize ---------- */
  const td = new TextDecoder('utf-8');
  const te = new TextEncoder();
  function lsDeserialize(bytes) {
    let p = 0;
    const strRefs = [], tblRefs = [];
    const byte = () => bytes[p++];
    const int = k => { let v = 0; for (let j = 0; j < k; j++) v = v * 256 + bytes[p++]; return v; };
    const readStr = len => {
      const s = td.decode(bytes.subarray(p, p + len)); p += len;
      if (len > 2) strRefs.push(s);
      return s;
    };
    const readTable = (count) => {
      const t = {}; tblRefs.push(t);
      for (let j = 0; j < count; j++) { const k = obj(); const v = obj(); t[String(k)] = v; }
      return t;
    };
    const readArray = (count) => {
      const t = {}; tblRefs.push(t);
      for (let j = 1; j <= count; j++) t[String(j)] = obj();
      return t;
    };
    const readMixed = (ac, mc) => {
      const t = {}; tblRefs.push(t);
      for (let j = 1; j <= ac; j++) t[String(j)] = obj();
      for (let j = 0; j < mc; j++) { const k = obj(); const v = obj(); t[String(k)] = v; }
      return t;
    };
    function obj() {
      const b = byte();
      if (b & 1) return b >> 1;
      if (b & 2) {
        const typ = (b & 0x0f) >> 2, cnt = b >> 4;
        if (typ === 0) return readStr(cnt);
        if (typ === 1) return readTable(cnt);
        if (typ === 2) return readArray(cnt);
        return readMixed((cnt % 4) + 1, Math.floor(cnt / 4) + 1);
      }
      if ((b & 4)) {
        const packed = byte() * 256 + b;
        return (b & 8) ? -(packed - 12) / 16 : (packed - 4) / 16;
      }
      const t = b >> 3;
      switch (t) {
        case 0: return null;
        case 1: return int(2); case 2: return -int(2);
        case 3: return int(3); case 4: return -int(3);
        case 5: return int(4); case 6: return -int(4);
        case 7: return int(7); case 8: return -int(7);
        case 9: { const dv = new DataView(bytes.buffer, bytes.byteOffset + p, 8); p += 8; return dv.getFloat64(0, false); }
        case 10: { const l = byte(); const s = td.decode(bytes.subarray(p, p + l)); p += l; return Number(s); }
        case 11: { const l = byte(); const s = td.decode(bytes.subarray(p, p + l)); p += l; return -Number(s); }
        case 12: return true; case 13: return false;
        case 14: return readStr(int(1)); case 15: return readStr(int(2)); case 16: return readStr(int(3));
        case 17: return readTable(int(1)); case 18: return readTable(int(2)); case 19: return readTable(int(3));
        case 20: return readArray(int(1)); case 21: return readArray(int(2)); case 22: return readArray(int(3));
        case 23: { const a = int(1), m = int(1); return readMixed(a, m); }
        case 24: { const a = int(2), m = int(2); return readMixed(a, m); }
        case 25: { const a = int(3), m = int(3); return readMixed(a, m); }
        case 26: return strRefs[int(1) - 1]; case 27: return strRefs[int(2) - 1]; case 28: return strRefs[int(3) - 1];
        case 29: return tblRefs[int(1) - 1]; case 30: return tblRefs[int(2) - 1]; case 31: return tblRefs[int(3) - 1];
      }
      throw new Error('Tipo LibSerialize desconocido ' + t);
    }
    const ver = byte();
    if (ver !== 1) throw new Error('Versión de LibSerialize no soportada');
    return obj();
  }

  function lsSerialize(value) {
    const out = [];
    const push = (...b) => { for (const x of b) out.push(x); };
    const intBytes = (v, k) => { const a = []; for (let j = 0; j < k; j++) { a.unshift(v % 256); v = Math.floor(v / 256); } return a; };
    const isNumKey = k => /^-?\d+$/.test(k) && String(Number(k)) === k;
    function writeNum(v) {
      if (Number.isInteger(v) && Math.abs(v) < 2 ** 53) {
        if (v >= 0 && v < 128) { push(v * 2 + 1); return; }
        const a = Math.abs(v), neg = v < 0;
        if (a < 4096) { const p = a * 16 + (neg ? 8 : 0) + 4; push(p % 256, Math.floor(p / 256)); return; }
        const sizes = [[2, 1], [3, 3], [4, 5], [7, 7]];
        for (const [k, t] of sizes) if (a < 2 ** (8 * k)) { push((t + (neg ? 1 : 0)) << 3, ...intBytes(a, k)); return; }
      }
      const buf = new ArrayBuffer(8); new DataView(buf).setFloat64(0, v, false);
      push(9 << 3, ...new Uint8Array(buf));
    }
    function writeStr(s) {
      const b = te.encode(s);
      if (b.length < 16) push((b.length << 4) | 2);
      else if (b.length < 256) push(14 << 3, b.length);
      else if (b.length < 65536) push(15 << 3, ...intBytes(b.length, 2));
      else push(16 << 3, ...intBytes(b.length, 3));
      for (const x of b) out.push(x);
    }
    function key(k) { if (isNumKey(k)) writeNum(Number(k)); else writeStr(k); }
    function obj(v) {
      if (v === null || v === undefined) { push(0); return; }
      if (v === true) { push(12 << 3); return; }
      if (v === false) { push(13 << 3); return; }
      if (typeof v === 'number') { writeNum(v); return; }
      if (typeof v === 'string') { writeStr(v); return; }
      const keys = Object.keys(v).filter(k => v[k] !== null && v[k] !== undefined);
      let arr = 0; while (keys.includes(String(arr + 1))) arr++;
      const rest = keys.filter(k => !(isNumKey(k) && +k >= 1 && +k <= arr));
      if (rest.length === 0) {
        if (arr < 16) push((arr << 4) | 10); else if (arr < 256) push(20 << 3, arr); else push(21 << 3, ...intBytes(arr, 2));
        for (let j = 1; j <= arr; j++) obj(v[String(j)]);
      } else if (arr === 0) {
        const m = rest.length;
        if (m < 16) push((m << 4) | 6); else if (m < 256) push(17 << 3, m); else push(18 << 3, ...intBytes(m, 2));
        for (const k of rest) { key(k); obj(v[k]); }
      } else {
        push(24 << 3, ...intBytes(arr, 2), ...intBytes(rest.length, 2));
        for (let j = 1; j <= arr; j++) obj(v[String(j)]);
        for (const k of rest) { key(k); obj(v[k]); }
      }
    }
    push(1);
    obj(value);
    return new Uint8Array(out);
  }

  /* ---------- AceSerializer (strings that start with a single "!") ---------- */
  function aceDeserialize(s) {
    if (!s.startsWith('^1')) throw new Error('No es una cadena AceSerializer');
    let p = 2;
    const tok = () => {
      if (s[p] !== '^') throw new Error('Formato AceSerializer roto');
      const t = s[p + 1]; p += 2;
      let e = s.indexOf('^', p); if (e < 0) e = s.length;
      const data = s.slice(p, e); p = e;
      return [t, data];
    };
    const unesc = d => d.replace(/~(.)/g, (m, c) => c === '}' ? '^' : c === '|' ? '~' : c === '{' ? '\x7f' : c === 'z' ? '\x1e' : String.fromCharCode(c.charCodeAt(0) - 64));
    function val(t, d) {
      if (t === 'S') return unesc(d);
      if (t === 'N') return Number(d);
      if (t === 'F') { const [t2, d2] = tok(); return Number(d) * Math.pow(2, Number(d2)); }
      if (t === 'B') return true;
      if (t === 'b') return false;
      if (t === 'Z') return null;
      if (t === 'T') {
        const o = {};
        for (;;) {
          const [kt, kd] = tok();
          if (kt === 't') return o;
          const k = val(kt, kd);
          const [vt, vd] = tok();
          o[String(k)] = val(vt, vd);
        }
      }
      throw new Error('Token AceSerializer desconocido ' + t);
    }
    const [t, d] = tok();
    return val(t, d);
  }

  /* ---------- import / export strings ---------- */
  async function decodeImport(str) {
    str = String(str).trim();
    let m = /^!WA:(\d+)!(.+)$/s.exec(str);
    if (m) {
      const bytes = await inflate(decodeForPrint(m[2]));
      return lsDeserialize(bytes);
    }
    if (str[0] === '!') {
      const bytes = await inflate(decodeForPrint(str.slice(1)));
      return aceDeserialize(td.decode(bytes));
    }
    throw new Error('Formato de cadena muy antiguo o no reconocido (debe empezar por !WA:2! o !)');
  }
  async function encodeImport(transmit) {
    const bytes = await deflate(lsSerialize(transmit));
    return '!WA:2!' + encodeForPrint(bytes);
  }

  /* transmit table {m:'d', d:root, c:{1:child,...}} -> displays map keyed by id */
  function displaysFromTransmit(t) {
    if (!t || typeof t !== 'object' || !t.d) throw new Error('La cadena no contiene una WeakAura');
    const out = {};
    out[t.d.id] = t.d;
    if (t.c) for (const k of Object.keys(t.c)) { const c = t.c[k]; if (c && c.id) out[c.id] = c; }
    return out;
  }
  function transmitFromDisplays(displays, rootId) {
    const root = displays[rootId];
    const kids = [];
    const walk = id => {
      const d = displays[id];
      const cc = d && d.controlledChildren;
      if (!cc) return;
      for (const k of Object.keys(cc).sort((a, b) => a - b)) { const c = displays[cc[k]]; if (c) { kids.push(c); walk(c.id); } }
    };
    walk(rootId);
    const t = { m: 'd', d: root, s: '5.0', v: 2000 };
    if (kids.length) { t.c = {}; kids.forEach((c, j) => { t.c[String(j + 1)] = c; }); }
    return t;
  }

  G.WACodec = { parseLua, decodeImport, encodeImport, displaysFromTransmit, transmitFromDisplays, lsSerialize, lsDeserialize, decodeForPrint, encodeForPrint };
})(typeof window !== 'undefined' ? window : globalThis);
