/* Turns a WeakAuras displays table into compact records used by the viewer.
   Port of the Python extractor: icons, bars, texts, textures, groups, dynamic groups,
   custom text samples, talent trees, persistent auras and trigger summaries. */
(function (G) {
  'use strict';

  /* ---------- spell -> icon table (WotLK) ---------- */
  let SP = null;
  function setSpells(json) {
    const byid = new Map();
    let id = 0;
    for (const part of json.ids.split(',')) {
      if (!part) continue;
      const [d, ic] = part.split(':');
      id += +d;
      byid.set(id, +ic);
    }
    SP = { icons: json.icons, byid, byname: json.names };
  }
  function spellIcon(c) {
    if (!SP) return null;
    const s = String(c).trim();
    if (/^\d+$/.test(s)) { const k = SP.byid.get(+s); return k == null ? null : SP.icons[k]; }
    const k = SP.byname[s.toLowerCase()];
    return k == null ? null : SP.icons[k];
  }

  /* ---------- helpers ---------- */
  const isObj = v => v && typeof v === 'object';
  const keysSorted = o => Object.keys(o).sort((a, b) => String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
  function lst(x) {
    if (isObj(x)) return keysSorted(x).map(k => x[k]).filter(v => v !== null && v !== undefined && v !== '');
    if (x === null || x === undefined || x === '') return [];
    return [x];
  }
  const r3 = v => Math.round(v * 1000) / 1000;
  function col(c, dv) {
    if (!isObj(c)) return dv === undefined ? null : dv;
    return ['1', '2', '3', '4'].map(k => r3(c[k] === undefined || c[k] === null ? 1 : +c[k]));
  }
  function num(v, dv = 0) { const n = Number(v); return Number.isFinite(n) && v !== null && v !== '' && typeof v !== 'boolean' ? Math.round(n * 100) / 100 : dv; }
  function short(p) {
    if (typeof p === 'number') return String(p);
    if (typeof p !== 'string' || !p) return null;
    return p.replace(/\//g, '\\').split('\\').pop();
  }
  const has = (o, k) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
  const uniq = a => [...new Set(a)];

  const CLS = { WARRIOR: 'Guerrero', PALADIN: 'Paladín', HUNTER: 'Cazador', ROGUE: 'Pícaro', PRIEST: 'Sacerdote', DEATHKNIGHT: 'Caballero de la Muerte', SHAMAN: 'Chamán', MAGE: 'Mago', WARLOCK: 'Brujo', DRUID: 'Druida' };
  const isIntKey = k => /^\d+$/.test(k);
  const trigList = v => { const T = v.triggers; if (!isObj(T)) return []; return keysSorted(T).filter(isIntKey).map(k => T[k]).filter(isObj); };

  function trig(v) {
    const out = [];
    for (const t of trigList(v)) {
      const tr = t.trigger || {};
      const ty = tr.type;
      if (ty === 'custom') { out.push('Personalizado (código Lua' + (tr.custom_type ? ', ' + tr.custom_type : '') + (tr.events ? ': ' + tr.events : '') + ')'); continue; }
      const names = [...lst(tr.auranames), ...lst(tr.names), ...lst(tr.auraspellids)].map(String);
      if (tr.use_spellName && tr.spellName) names.push(String(tr.realSpellName || tr.spellName));
      if (tr.use_itemName && tr.itemName) names.push('objeto ' + tr.itemName);
      let s = ty || '?';
      if (ty === 'aura' || ty === 'aura2') s = 'Aura (' + (tr.debuffType === 'HARMFUL' ? 'debuff' : 'buff') + ' en ' + (tr.unit || '?') + ')';
      else if (tr.event) s = String(tr.event) + (tr.use_unit && tr.unit ? ' (' + tr.unit + ')' : '');
      if (names.length) s += ': ' + uniq(names).join(', ').slice(0, 160);
      out.push(s);
    }
    return out;
  }
  function load(v) {
    const l = v.load || {}, out = [];
    if (l.use_never) out.push('Nunca (desactivada)');
    const c = l.class || {};
    if (l.use_class === true && c.single) out.push('Clase: ' + (CLS[c.single] || c.single));
    else if (l.use_class === false && isObj(c.multi) && Object.keys(c.multi).length) out.push('Clase: ' + Object.keys(c.multi).filter(k => c.multi[k]).map(k => CLS[k] || k).join(', '));
    if (l.use_zoneIds && l.zoneIds) out.push('Zonas: ' + String(l.zoneIds).slice(0, 80));
    if (l.use_zone && l.zone) out.push('Zona: ' + String(l.zone).slice(0, 80));
    if (l.use_combat !== undefined && l.use_combat !== null) out.push(l.use_combat ? 'En combate' : 'Fuera de combate');
    if (l.use_ingroup) out.push('En grupo/banda');
    return out;
  }
  function auto(v) {
    for (const t of trigList(v)) {
      const tr = t.trigger || {};
      const c = [...lst(tr.auraspellids), ...lst(tr.auranames), ...lst(tr.names), ...lst(tr.spellIds)];
      if (tr.use_spellName || tr.spellName) c.push(tr.spellName, tr.realSpellName);
      for (const x of c) { if (x === null || x === undefined || x === '' || x === 0) continue; const ic = spellIcon(x); if (ic) return ic; }
    }
    return null;
  }
  function cgrow(code) {
    const g = (re, dv) => { const m = re.exec(code); return m ? parseFloat(m[1]) : dv; };
    if (code.includes('y_offset') && code.includes('space * i'))
      return { t: 'lin', sp: g(/space\s*=\s*(-?[\d.]+)/, 22), y0: g(/y_offset\s*=\s*(-?[\d.]+)/, 0), max: Math.trunc(g(/const\s*=\s*(\d+)/, 20)) };
    if (code.includes('elemPerRow')) {
      const m = /spaceHorisontal,\s*spaceVertical\s*=\s*(-?[\d.]+),\s*(-?[\d.]+)/.exec(code), m2 = /horizontalGrow,\s*verticalGrow\s*=\s*(-?[\d.]+),\s*(-?[\d.]+)/.exec(code);
      return { t: 'rows', n: Math.trunc(g(/elemPerRow\s*=\s*(\d+)/, 8)), sh: m ? +m[1] : 0, sv: m ? +m[2] : 0, hg: m2 ? +m2[1] : 1, vg: m2 ? +m2[2] : -1 };
    }
    if (code.includes('maxIconsFirstRow'))
      return { t: 'rows', n: Math.trunc(g(/maxIconsFirstRow\s*=\s*(\d+)/, 7)), sh: g(/spacing\s*=\s*(-?[\d.]+)/, -1), sv: g(/spacing\s*=\s*(-?[\d.]+)/, -1), hg: 1, vg: -1, max: Math.trunc(g(/maxVisibleIcons\s*=\s*(\d+)/, 15)) };
    if (code.includes('-162') && code.includes('36')) return { t: 'rows', n: 8, fx: 36, fy: 36, hg: 1, vg: -1, max: 16 };
    return { t: 'rows', n: 8, sh: 2, sv: 2, hg: 1, vg: -1 };
  }
  const SPECID = { 62: 1, 63: 2, 64: 3, 65: 1, 66: 2, 70: 3, 71: 1, 72: 2, 73: 3, 102: 1, 103: 2, 104: 2, 105: 3, 250: 1, 251: 2, 252: 3, 253: 1, 254: 2, 255: 3, 256: 1, 257: 2, 258: 3, 259: 1, 260: 2, 261: 3, 262: 1, 263: 2, 264: 3, 265: 1, 266: 2, 267: 3 };
  function specs(v) {
    const l = v.load || {};
    const pick = (opt, use) => {
      let vals;
      if (use === true) vals = isObj(opt) ? [opt.single] : [];
      else if (use === false) vals = isObj(opt) && isObj(opt.multi) ? Object.keys(opt.multi).filter(k => opt.multi[k]).map(Number) : [];
      else return null;
      return vals.filter(x => typeof x === 'number' && Number.isFinite(x));
    };
    let tabs = null;
    const t = pick(l.talent, l.use_talent);
    if (t && t.length) tabs = new Set(t.map(x => Math.floor((x - 1) / 40) + 1));
    const c = pick(l.class_and_spec, l.use_class_and_spec);
    if (c && c.length) {
      const cs = new Set(c.map(x => SPECID[x]).filter(Boolean));
      if (!tabs) tabs = cs;
      else { const inter = new Set([...tabs].filter(x => cs.has(x))); if (inter.size) tabs = inter; }
    }
    return tabs && tabs.size ? [...tabs].sort() : null;
  }
  function lclass(v) {
    const l = v.load || {}, c = l.class || {};
    if (l.use_class === true && c.single) return [c.single];
    if (l.use_class === false) { const a = isObj(c.multi) ? Object.keys(c.multi).filter(k => c.multi[k]) : []; return a.length ? a : null; }
    return null;
  }
  function persistent(v) {
    for (const t of trigList(v)) {
      const tr = t.trigger || {}, ty = tr.type, ev = tr.event, so = tr.genericShowOn;
      if ((ty === 'spell' || ty === 'item') && (so === 'showAlways' || so === 'showOnReady')) return true;
      if (ty === 'aura2' && tr.matchesShowOn === 'showAlways') return true;
      if (ty === 'unit' && ['Power', 'Health', 'Conditions', 'Unit Characteristics'].includes(ev) && so !== 'showOnCooldown') return true;
    }
    return false;
  }

  /* ---------- custom text (Lua) sample evaluator ---------- */
  const KW = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while']);
  const TOK = /\s+|--\[(=*)\[[\s\S]*?\]\1\]|--[^\n]*|\[(=*)\[([\s\S]*?)\]\2\]|"((?:\\.|[^"\\\n])*)"|'((?:\\.|[^'\\\n])*)'|(0x[0-9a-fA-F]+|\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+)|([A-Za-z_]\w*)|(\.\.\.|\.\.|==|~=|<=|>=|[-+*/%^#<>=(){}\[\];:,.])/g;
  const unesc = s => s.replace(/\\(n|t|\\|"|'|\d{1,3})/g, (m, c) => ({ n: '\n', t: '\t', '\\': '\\', '"': '"', "'": "'" })[c] || String.fromCharCode(+c));
  function tokenize(src) {
    const out = []; let m; TOK.lastIndex = 0;
    while ((m = TOK.exec(src))) {
      if (m[0] === '') { TOK.lastIndex++; continue; }
      if (m[3] !== undefined) out.push(['s', m[3]]);
      else if (m[4] !== undefined) out.push(['s', unesc(m[4])]);
      else if (m[5] !== undefined) out.push(['s', unesc(m[5])]);
      else if (m[6]) out.push(['n', m[6]]);
      else if (m[7]) out.push([KW.has(m[7]) ? 'k' : 'id', m[7]]);
      else if (m[8]) out.push(['p', m[8]]);
    }
    return out;
  }
  function sample(name) {
    const n = name.toLowerCase(), any = a => a.some(x => n.includes(x));
    if (n.includes('size') || ['w', 'h', 'width', 'height'].includes(n)) return '0';
    if (any(['name', 'unit', 'player', 'target', 'who', 'caster', 'dest', 'src'])) return 'Jugador';
    if (any(['time', 'rem', 'dur', 'expir', 'cd', 'timer', 'left', 'sec', 'progress'])) return '8.5';
    if (any(['count', 'stack', 'num', 'charge', 'amount'])) return '3';
    if (any(['hp', 'health', 'perc', 'pct', 'power', 'mana', 'value'])) return '75';
    if (any(['icon', 'tex'])) return '@ICON@';
    if (any(['color', 'colour'])) return '';
    return '…';
  }
  const isOpen = t => t[0] === 'p' && '({['.includes(t[1]);
  const isClose = t => t[0] === 'p' && ')}]'.includes(t[1]);
  function matching(t, i) { let d = 0; for (let j = i; j < t.length; j++) { if (isOpen(t[j])) d++; else if (isClose(t[j])) { d--; if (d === 0) return j; } } return t.length - 1; }
  function splitTop(toks, sep) {
    const parts = [[]]; let d = 0;
    for (const t of toks) {
      if (isOpen(t)) d++; else if (isClose(t)) d--;
      if (d === 0 && t[1] === sep && (t[0] === 'k' || t[0] === 'p')) { parts.push([]); continue; }
      parts[parts.length - 1].push(t);
    }
    return parts;
  }
  function fmt(f, vals) {
    let k = 0;
    return f.replace(/%%|%([-0-9.]*)([sdfgx])/g, (m, w, c) => {
      if (m === '%%') return '%';
      const v = vals[k++] ?? '';
      if (c === 'd' || c === 'f') { const n = parseFloat(v); if (!isNaN(n)) { const p = /\.(\d+)/.exec(w || ''); return c === 'd' ? String(Math.trunc(n)) : n.toFixed(p ? +p[1] : 6); } }
      return String(v);
    });
  }
  function Ev() { this.locs = {}; }
  Ev.prototype.num = function (toks) {
    for (const t of toks) if (t[0] === 'id') { const v = sample(t[1]); if (v !== '…') return v; }
    return '5';
  };
  Ev.prototype.ev = function (toks, lvl = 0) {
    if (lvl > 8 || !toks.length) return '';
    if (toks[0][1] === 'not') return '';
    const ors = splitTop(toks, 'or');
    if (ors.length > 1) { for (const o of ors) { const v = this.ev(o, lvl + 1); if (v !== '' && v != null) return v; } return ''; }
    const ands = splitTop(toks, 'and');
    if (ands.length > 1) return this.ev(ands[ands.length - 1], lvl + 1);
    const cat = splitTop(toks, '..');
    if (cat.length > 1) return cat.map(c => String(this.ev(c, lvl + 1))).join('');
    if (toks.slice(1).some(t => t[0] === 'p' && '+-*/%^'.includes(t[1]) && t[1].length === 1)) return this.num(toks);
    const t = toks;
    if (t[0][0] === 'p' && t[0][1] === '(' && t[t.length - 1][1] === ')' && matching(t, 0) === t.length - 1) return this.ev(t.slice(1, -1), lvl + 1);
    if (t.length === 1) {
      const [k, v] = t[0];
      if (k === 's' || k === 'n') return v;
      if (v === 'nil' || v === 'false') return '';
      if (v === 'true') return 'true';
      if (has(this.locs, v)) return this.ev(this.locs[v], lvl + 1);
      return sample(v);
    }
    if (t[0][0] === 'p' && t[0][1] === '#') return '3';
    const name = []; let i = 0;
    while (i < t.length && (t[i][0] === 'id' || (t[i][0] === 'p' && (t[i][1] === '.' || t[i][1] === ':')))) { name.push(t[i][1]); i++; }
    const fname = name.join('');
    if (i < t.length && t[i][0] === 'p' && t[i][1] === '(') {
      const j = matching(t, i), args = splitTop(t.slice(i + 1, j), ',');
      const fl = fname.toLowerCase().split('.').pop().split(':').pop();
      if (fl === 'format' && args[0] && args[0].length) return fmt(String(this.ev(args[0], lvl + 1)), args.slice(1).map(a => this.ev(a, lvl + 1)));
      if (['tostring', 'tonumber', 'floor', 'ceil', 'abs', 'upper', 'lower', 'round'].includes(fl) && args[0] && args[0].length) {
        const v = this.ev(args[0], lvl + 1);
        if (['floor', 'ceil', 'round'].includes(fl)) { const n = parseFloat(v); return isNaN(n) ? v : String(Math.trunc(n)); }
        if (fl === 'upper') return String(v).toUpperCase();
        return v;
      }
      if (fl === 'unitname' || fl === 'getunitname') return 'Jugador';
      if (fl === 'gettime') return '8.5';
      if (fl === 'sub') return '…';
      return sample(fl);
    }
    if (name.length) return sample(name[name.length - 1]);
    return '…';
  };
  function sEnd(toks, j) {
    let d = 0; const start = j;
    while (j < toks.length) {
      const t = toks[j];
      if (isOpen(t)) d++;
      else if (isClose(t)) d--;
      else if (d === 0 && j > start && t[0] === 'k' && ['local', 'return', 'if', 'for', 'while', 'end', 'else', 'elseif', 'do', 'repeat', 'until', 'function'].includes(t[1])) break;
      else if (d === 0 && j > start && t[0] === 'id' && ['s', 'n', 'id'].includes(toks[j - 1][0]) && !['and', 'or', 'not', '.'].includes(toks[j - 1][1])) break;
      j++;
    }
    return j;
  }
  function customText(src) {
    const toks = tokenize(src || '');
    const start = toks.findIndex(t => t[0] === 'k' && t[1] === 'function');
    if (start < 0) return null;
    let i = start + 1;
    while (i < toks.length && toks[i][1] !== ')') i++;
    i++;
    const ev = new Ev();
    let blk = 0, fn = 0; const rets = [];
    while (i < toks.length) {
      const [k, v] = toks[i];
      if (k === 'k' && v === 'function') { fn++; blk++; }
      else if (k === 'k' && ['if', 'while', 'for', 'repeat'].includes(v)) {
        blk++;
        const stop = { if: 'then', while: 'do', for: 'do' }[v];
        if (stop) { let j = i + 1, d = 0; while (j < toks.length && !(toks[j][0] === 'k' && toks[j][1] === stop && d === 0)) { if (toks[j][0] === 'p' && '({'.includes(toks[j][1])) d++; else if (toks[j][0] === 'p' && ')}'.includes(toks[j][1])) d--; j++; } i = j; }
      }
      else if (k === 'k' && v === 'do') blk++;
      else if (k === 'k' && (v === 'end' || v === 'until')) { if (blk === 0) break; blk--; if (fn > 0 && blk < fn) fn--; }
      else if (k === 'k' && v === 'local' && fn === 0) {
        let j = i + 1; const names = [];
        while (j < toks.length && toks[j][0] === 'id') { names.push(toks[j][1]); j++; }
        if (j < toks.length && toks[j][1] === '=' && names.length) { const e = sEnd(toks, j + 1); if (!has(ev.locs, names[0])) ev.locs[names[0]] = toks.slice(j + 1, e); i = e - 1; }
      }
      else if (k === 'id' && fn === 0 && i + 1 < toks.length && toks[i + 1][1] === '=') { const e = sEnd(toks, i + 2); ev.locs[v] = toks.slice(i + 2, e); i = e - 1; }
      else if (k === 'k' && v === 'return' && fn === 0) {
        let e = i + 1, d = 0;
        while (e < toks.length) { if (isOpen(toks[e])) d++; else if (isClose(toks[e])) d--; if (d === 0 && toks[e][0] === 'k' && ['end', 'else', 'elseif', 'until'].includes(toks[e][1])) break; e++; }
        rets.push([blk, toks.slice(i + 1, e)]); i = e - 1;
      }
      i++;
    }
    if (!rets.length) return [];
    let best = null;
    for (const [, rt] of rets.slice().sort((a, b) => a[0] - b[0])) {
      const vals = (rt.length ? splitTop(rt, ',').map(p => ev.ev(p)) : []).map(x => x == null ? '' : String(x));
      if (vals.some(x => x.trim())) return vals;
      if (!best) best = vals;
    }
    return best || [];
  }

  /* ---------- main ---------- */
  function extract(displays) {
    const ids = Object.keys(displays).filter(k => isObj(displays[k]));
    const ix = new Map(ids.map((k, i) => [k, i]));
    const recs = [];
    for (const k of ids) {
      const v = displays[k], t = v.regionType || 'icon';
      const r = { n: String(v.id || k), t, x: num(v.xOffset), y: num(v.yOffset), ap: v.anchorPoint || 'CENTER', sp: v.selfPoint || 'CENTER', af: v.anchorFrameType || 'SCREEN' };
      if (v.parent && ix.has(v.parent)) r.p = ix.get(v.parent);
      if (has(v, 'width')) r.w = num(v.width, 32);
      if (has(v, 'height')) r.h = num(v.height, 32);
      if (v.anchorFrameFrame && r.af !== 'SCREEN') r.ff = v.anchorFrameFrame;
      if (v.scale !== undefined && v.scale !== null && v.scale !== 1) r.sc = num(v.scale, 1);
      if (v.alpha !== undefined && v.alpha !== null && v.alpha !== 1) r.al = num(v.alpha, 1);
      const ch = lst(v.controlledChildren).filter(c => ix.has(c)).map(c => ix.get(c));
      if (ch.length) r.c = ch;
      if (t === 'icon') {
        r.ic = short(v.displayIcon || auto(v)); r.col = col(v.color);
        if (v.desaturate) r.ds = 1;
      } else if (t === 'aurabar') {
        r.bc = col(v.barColor, [1, 0, 0, 1]); r.bg = col(v.backgroundColor, [0, 0, 0, .5]); r.or = v.orientation || 'HORIZONTAL';
        if (v.inverse) r.inv = 1;
        if (v.icon) { r.bi = v.icon_side || 'LEFT'; r.ic = short(v.displayIcon || auto(v)); }
      } else if (t === 'progresstexture') {
        r.fg = col(v.foregroundColor, [1, 1, 1, 1]); r.bg = col(v.backgroundColor, [.5, .5, .5, .5]); r.or = v.orientation || 'HORIZONTAL'; r.tex = typeof v.foregroundTexture === 'string' ? v.foregroundTexture : short(v.foregroundTexture);
        if (v.inverse) r.inv = 1;
      } else if (t === 'texture') {
        r.tex = typeof v.texture === 'number' ? String(v.texture) : v.texture; r.col = col(v.color, [1, 1, 1, 1]); r.rot = num(v.rotation);
        if (v.mirror) r.mir = 1;
        if (v.blendMode === 'ADD') r.bm = 1;
      } else if (t === 'text') {
        r.txt = v.displayText || ''; r.col = col(v.color, [1, 1, 1, 1]); r.fs = num(v.fontSize, 12); r.ju = v.justify || 'LEFT'; r.ol = v.outline || 'OUTLINE';
      } else if (t === 'group' || t === 'dynamicgroup') {
        if (v.border && v.borderBackdrop && v.borderBackdrop !== 'None')
          r.bd = [col(v.backdropColor), col(v.borderColor), num(v.borderSize, 2), num(v.borderOffset, 4)];
        if (t === 'dynamicgroup') {
          r.gr = v.grow || 'DOWN'; r.aln = v.align || 'CENTER'; r.sp2 = num(v.space, 2);
          r.gw = Math.trunc(num(v.gridWidth, 5)); r.gt = v.gridType || 'RD'; r.rs = num(v.rowSpace, 1); r.cs = num(v.columnSpace, 1); r.rad = num(v.radius, 200); r.stg = num(v.stagger, 0); r.arc = num(v.arcLength, 360); r.rot2 = num(v.rotation, 0);
          if (v.fullCircle) r.full = 1;
          if (v.useLimit) r.lim = Math.trunc(num(v.limit, 5));
          if (r.gr === 'CUSTOM') r.cg = cgrow(v.customGrow || '');
        }
      }
      const subs = [];
      for (const s of lst(v.subRegions)) {
        if (!isObj(s)) continue;
        if (s.type === 'subtext' && s.text_visible !== false && String(s.text_text || '').trim())
          subs.push({ k: 't', tx: s.text_text, col: col(s.text_color, [1, 1, 1, 1]), fs: num(s.text_fontSize, 12), ap: s.anchor_point || 'CENTER', dx: num(has(s, 'text_anchorXOffset') ? s.text_anchorXOffset : s.anchorXOffset), dy: num(has(s, 'text_anchorYOffset') ? s.text_anchorYOffset : s.anchorYOffset), ol: s.text_fontType || 'OUTLINE' });
        else if (s.type === 'subborder' && s.border_visible)
          subs.push({ k: 'b', sz: num(s.border_size, 1), col: col(s.border_color, [0, 0, 0, 1]), of: num(s.border_offset) });
      }
      if (subs.length) r.s = subs;
      if (v.customText) { try { r.ct = customText(v.customText) || []; } catch (e) { r.ct = ['…']; } }
      if (persistent(v)) r.pe = 1;
      const sp = specs(v); if (sp) r.tb = sp;
      const lc = lclass(v); if (lc) r.cl = lc;
      const i = {}, tr = trig(v), lo = load(v);
      if (tr.length) i.tr = tr;
      if (lo.length) i.lo = lo;
      if (v.url) i.url = String(v.url);
      if (v.desc) i.de = String(v.desc).slice(0, 300);
      if (Object.keys(i).length) r.i = i;
      recs.push(r);
    }
    return recs;
  }

  G.WAExtract = { extract, setSpells, customText, ids: d => Object.keys(d).filter(k => isObj(d[k])) };
})(typeof window !== 'undefined' ? window : globalThis);
