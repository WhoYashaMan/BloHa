/*  БлоХа — движок правил. Чистая логика, без картинок.
 *  Работает и в браузере (window.BlohaEngine), и в Node (require).
 *
 *  Состояние (st) — обычный JSON-объект, каждая функция возвращает НОВОЕ состояние
 *  (старое не меняется), поэтому «шаг назад» = просто хранить историю состояний.
 *
 *  Места (seat): 0 синий, 1 красный, 2 жёлтый, 3 зелёный (по часовой).
 *  Позиции фишки (pos):
 *     -1        круг (не заряжена)
 *      0        стартовая позиция (заряжена)
 *      1..56    клетка общего пути (в нумерации ЭТОГО игрока)
 *     57..61    лунки финального домика (61 — самая дальняя)
 *  hid[seat][i] = true: фишка спрятана в оранжевом домике (карман).
 *
 *  Фазы (st.phase):
 *     'roll'  — можно бросать
 *     'move'  — есть допустимые ходы, ходить обязательно (st.moves)
 *     'end'   — все ходы сделаны, прав на бросок нет: нажать «Конец хода»
 *     'over'  — партия закончена (st.places)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BlohaEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const NP = 5, TR = 56, PERIOD = 14;
  const HOME = -1, READY = 0, FIN1 = 57, FIN5 = 61;
  const CROSS_FROM = [7, 21, 35];

  /* ---------- геометрия ---------- */
  // абсолютная клетка 0..55 (общая для всех) <-> номер клетки игрока 1..56
  const absOf = (s, n) => (((n - 1 - PERIOD * s) % TR) + TR) % TR;
  const relOf = (s, a) => ((a + PERIOD * s) % TR) + 1;
  // оранжевые домики: в нумерации любого игрока это клетки 4,10,18,24,32,38,46,52
  const isHomeAbs = a => { const r = a % PERIOD; return r === 3 || r === 9; };
  const HOME_ABS = [...Array(TR).keys()].filter(isHomeAbs);

  /* ---------- комбинации ---------- */
  const COMBO_IDS = {
    '111': 'pyzhi', '333': 'chizhi', '222': 'troynik', '444': 'kroty', '555': 'cvety', '666': 'sotona',
    '244': 'polugaevsky', '455': 'boutonniere', '145': 'govno', '245': 'glina'
  };
  const BEARD = ['123', '234', '345', '456'];
  function classify(dice) {
    const s = [...dice].sort((a, b) => a - b), key = s.join('');
    const cats = s[0] === s[1] || s[1] === s[2];
    const beard = BEARD.includes(key);
    return { key, cats, beard, id: beard ? 'beard' : (COMBO_IDS[key] || (cats ? 'cats' : 'plain')) };
  }

  /* ---------- вспомогательное ---------- */
  const clone = o => JSON.parse(JSON.stringify(o));
  const cloneB = b => ({ seats: b.seats, pos: b.pos.map(a => a.slice()), hid: b.hid.map(a => a.slice()) });
  const ev = (st, type, data) => st.events.push(Object.assign({ type }, data || {}));

  function occupancy(b) {
    const guard = new Array(TR).fill(null), hidden = new Array(TR).fill(null);
    for (const s of b.seats) for (let i = 0; i < NP; i++) {
      const p = b.pos[s][i];
      if (p >= 1 && p <= TR) {
        const a = absOf(s, p);
        if (b.hid[s][i]) hidden[a] = [s, i]; else guard[a] = [s, i];
      }
    }
    return { guard, hidden };
  }
  const laneBusy = (b, s, q) => b.pos[s].includes(q);

  /* ---------- ходы одной фишки одним кубиком ---------- */
  function landing(b, s, i, d, t, o, jump, out) {
    const a = absOf(s, t), g = o.guard[a];
    if (g && g[0] === s) return;                       // своя фишка блокирует
    const eat = g ? { s: g[0], i: g[1] } : null;       // чужого стража можно съесть
    out.push({ t: 'step', i, d, to: t, hide: false, eat, jump });
    if (isHomeAbs(a) && !o.hidden[a]) out.push({ t: 'step', i, d, to: t, hide: true, eat, jump });
  }

  function stepMoves(b, s, i, d, o) {
    const out = [];
    const p = b.pos[s][i], h = b.hid[s][i];
    if (p === HOME) { if (d === 6) out.push({ t: 'charge', i, d }); return out; }
    if (p >= FIN1) {                                    // внутри финала: вперёд, без обгона
      const t = p + d;
      if (t <= FIN5) {
        let ok = true;
        for (let q = p + 1; q <= t; q++) if (laneBusy(b, s, q)) { ok = false; break; }
        if (ok) out.push({ t: 'step', i, d, to: t, hide: false, eat: null, jump: false });
      }
      return out;
    }
    const start = p === READY ? 0 : p;
    if (h && o.guard[absOf(s, p)]) return out;          // спрятанную закрыл страж
    const t = start + d;
    if (t <= FIN5) {
      const passEnd = t <= TR ? t - 1 : TR;
      let ok = true;
      for (let q = start + 1; q <= passEnd; q++) if (o.guard[absOf(s, q)]) { ok = false; break; }
      if (ok && t > TR) {
        for (let q = FIN1; q <= t; q++) if (laneBusy(b, s, q)) { ok = false; break; }
        if (ok) out.push({ t: 'step', i, d, to: t, hide: false, eat: null, jump: false });
      } else if (ok) landing(b, s, i, d, t, o, false, out);
    }
    if (!h && CROSS_FROM.includes(p)) {                 // прыжок по перекрёстку
      if (d === 1) landing(b, s, i, d, p + 14, o, true, out);
      else if (d === 3 && p !== 35) landing(b, s, i, d, p + 28, o, true, out);
    }
    return out;
  }

  function walkMoves(b, s, d) {
    const o = occupancy(b), out = [];
    for (let i = 0; i < NP; i++) out.push(...stepMoves(b, s, i, d, o));
    return out;
  }

  function doMove(b, s, m) {
    switch (m.t) {
      case 'charge': case 'b222': b.pos[s][m.i] = READY; b.hid[s][m.i] = false; break;
      case 'step':
        if (m.eat) { b.pos[m.eat.s][m.eat.i] = HOME; b.hid[m.eat.s][m.eat.i] = false; }
        b.pos[s][m.i] = m.to; b.hid[s][m.i] = !!m.hide; break;
      case 'b444': b.pos[s][m.i] = m.to; b.hid[s][m.i] = true; break;
      case 'b555': b.pos[s][m.i] = m.to; b.hid[s][m.i] = false; break;
    }
  }

  /* ---------- правило максимума ---------- */
  function maxSteps(b, s, dice) {
    let best = 0;
    const seen = new Set();
    for (let k = 0; k < dice.length; k++) {
      const d = dice[k];
      if (seen.has(d)) continue; seen.add(d);
      const rest = dice.filter((_, j) => j !== k);
      for (const m of walkMoves(b, s, d)) {
        const b2 = cloneB(b); doMove(b2, s, m);
        const v = d + maxSteps(b2, s, rest);
        if (v > best) best = v;
      }
    }
    return best;
  }

  function walkLegal(b, s, dice) {
    const M = maxSteps(b, s, dice);
    if (!M) return [];
    const out = [], seen = new Set();
    dice.forEach((d, k) => {
      if (seen.has(d)) return; seen.add(d);
      const rest = dice.filter((_, j) => j !== k);
      for (const m of walkMoves(b, s, d)) {
        const b2 = cloneB(b); doMove(b2, s, m);
        if (d + maxSteps(b2, s, rest) === M) out.push(m);
      }
    });
    return out;
  }

  /* ---------- бонусные действия (222, 444, 555 тратят весь бросок) ---------- */
  function freeLaneSlot(b, s) {
    for (let q = FIN5; q >= FIN1; q--) if (!laneBusy(b, s, q)) return q;
    return 0;
  }
  function bonusMoves(st) {
    const out = [], d = st.dice, s = st.turn;
    if (d.length !== 3 || st.moved > 0 || d[1] !== d[0] || d[2] !== d[0]) return out;
    const k = d[0];
    if (k === 2) {
      for (let i = 0; i < NP; i++) if (st.pos[s][i] === HOME) out.push({ t: 'b222', i });
    } else if (k === 4) {
      const o = occupancy(st);
      for (let i = 0; i < NP; i++) {
        const p = st.pos[s][i];
        if (p >= 1 && p <= TR && st.hid[s][i]) {
          const cur = absOf(s, p);
          for (const a of HOME_ABS) if (a !== cur && !o.hidden[a]) out.push({ t: 'b444', i, to: relOf(s, a) });
        }
      }
    } else if (k === 5) {
      const slot = freeLaneSlot(st, s);
      if (slot) for (let i = 0; i < NP; i++) if (st.pos[s][i] < FIN1) out.push({ t: 'b555', i, to: slot });
    }
    return out;
  }

  const computeMoves = st => walkLegal(st, st.turn, st.dice).concat(bonusMoves(st));
  const sig = m => [m.t, m.i, m.d === undefined ? '' : m.d, m.to === undefined ? '' : m.to,
    m.hide ? 1 : 0, m.jump ? 1 : 0, m.eat ? m.eat.s + ':' + m.eat.i : ''].join('|');

  /* ---------- ход игры ---------- */
  function newGame(seats, opts) {
    seats = (seats || [0, 1, 2, 3]).slice(); opts = opts || {};
    return {
      seats,
      pos: [0, 1, 2, 3].map(s => seats.includes(s) ? Array(NP).fill(HOME) : []),
      hid: [0, 1, 2, 3].map(s => seats.includes(s) ? Array(NP).fill(false) : []),
      turn: opts.first !== undefined ? opts.first : seats[0],
      phase: 'roll', dice: [], rollDice: [], combo: null,
      cats: false, ate: false, moved: 0, polug: 0, moves: [],
      group: null, out: [], places: [], nextPlace: 1, events: []
    };
  }

  function passTurn(st) {
    const s = st.turn, n = st.seats.length;
    if (st.group && st.group.closeSeat === s) {         // круг доигран — раздаём место
      st.places.push({ place: st.nextPlace, seats: st.group.members.slice() });
      st.nextPlace += st.group.members.length;
      ev(st, 'places', { place: st.places[st.places.length - 1].place, seats: st.group.members.slice() });
      st.group = null;
    }
    const active = st.seats.filter(x => !st.out.includes(x));
    if (!st.group && active.length <= 1) {
      if (active.length === 1) {
        st.places.push({ place: st.nextPlace, seats: [active[0]] });
        st.nextPlace++; st.out.push(active[0]);
      }
      st.phase = 'over'; st.dice = []; st.moves = [];
      ev(st, 'over'); return;
    }
    const idx = st.seats.indexOf(s);
    for (let k = 1; k <= n; k++) {
      const c = st.seats[(idx + k) % n];
      if (!st.out.includes(c)) { st.turn = c; break; }
    }
    st.phase = 'roll'; st.dice = []; st.moves = [];
    st.cats = false; st.ate = false; st.moved = 0; st.combo = null; st.rollDice = [];
    ev(st, 'turn', { seat: st.turn });
  }

  function finishPlayer(st) {
    const s = st.turn, n = st.seats.length;
    ev(st, 'win', { seat: s });
    if (!st.group) {
      const idx = st.seats.indexOf(s);
      let close = s;
      for (let k = 1; k < n; k++) {
        const c = st.seats[((idx - k) % n + n) % n];
        if (!st.out.includes(c)) { close = c; break; }
      }
      st.group = { closeSeat: close, members: [s] };
    } else st.group.members.push(s);
    st.out.push(s);
    passTurn(st);
  }

  function concludeRoll(st, skip) {
    st.moves = []; st.dice = [];
    const allIn = st.pos[st.turn].every(p => p >= FIN1);
    if (allIn && !st.cats) { finishPlayer(st); return; }
    if (skip) { passTurn(st); return; }
    if (st.cats || st.ate) { st.phase = 'roll'; ev(st, 'reroll'); return; }
    if (st.moved > 0) { st.phase = 'end'; return; }
    passTurn(st);
  }

  function settle(st) {
    const mv = computeMoves(st);
    if (mv.length) { st.moves = mv; st.phase = 'move'; return; }
    concludeRoll(st, false);
  }

  /* ---------- публичный интерфейс ---------- */
  function roll(st0, dice) {
    if (st0.phase !== 'roll') throw new Error('Бросать нельзя: ход ещё не завершён');
    if (!Array.isArray(dice) || dice.length !== 3 || dice.some(d => !Number.isInteger(d) || d < 1 || d > 6))
      throw new Error('Нужно три кубика 1..6');
    const st = clone(st0); st.events = [];
    const c = classify(dice), s = st.turn;
    st.rollDice = dice.slice(); st.dice = dice.slice();
    st.cats = c.cats; st.ate = false; st.moved = 0; st.combo = c.id; st.moves = [];
    ev(st, 'roll', { dice: dice.slice(), key: c.key, combo: c.id, cats: c.cats });
    if (c.id === 'polugaevsky') { st.polug++; ev(st, 'polug', { n: st.polug, kind: st.polug % 2 ? 'start' : 'end' }); }
    if (c.beard) { ev(st, 'beard'); concludeRoll(st, true); return st; }
    if (c.id === 'sotona') {
      let best = -1;
      for (let i = 0; i < NP; i++) if (st.pos[s][i] >= FIN1 && (best < 0 || st.pos[s][i] > st.pos[s][best])) best = i;
      if (best >= 0) {                                   // Проклятье
        st.pos[s][best] = HOME; st.hid[s][best] = false; st.cats = false;
        ev(st, 'curse', { piece: best });
        concludeRoll(st, true); return st;
      }
      ev(st, 'blessing');                                // Благо
    }
    settle(st);
    return st;
  }

  function legalMoves(st) { return st.phase === 'move' ? st.moves.slice() : []; }

  function applyMove(st0, m) {
    if (st0.phase !== 'move') throw new Error('Сейчас ходить нельзя');
    const key = sig(m);
    const found = st0.moves.find(x => sig(x) === key);
    if (!found) throw new Error('Недопустимый ход: ' + key);
    const st = clone(st0); st.events = [];
    const s = st.turn;
    doMove(st, s, found);
    if (found.t === 'step' || found.t === 'charge') st.dice.splice(st.dice.indexOf(found.d), 1);
    else st.dice = [];
    st.moved++;
    ev(st, 'move', { move: found });
    if (found.hide) ev(st, 'hide', { piece: found.i });
    if (found.eat) { st.ate = true; ev(st, 'eat', { seat: found.eat.s, piece: found.eat.i }); }
    if (found.to >= FIN1) ev(st, 'final', { piece: found.i });
    settle(st);
    return st;
  }

  function endTurn(st0) {
    if (st0.phase !== 'end') throw new Error('Конец хода сейчас недоступен');
    const st = clone(st0); st.events = [];
    passTurn(st);
    return st;
  }

  const canRoll = st => st.phase === 'roll';
  const canEndTurn = st => st.phase === 'end';

  /* ---------- кто ходит первым ---------- */
  // rolls: [{seat, dice:[a,b,c]}] -> {winner} либо {tie:[seats]} (перебрасывают только они)
  function pickFirst(rolls) {
    const sum = r => r.dice.reduce((a, b) => a + b, 0);
    const best = Math.max(...rolls.map(sum));
    const top = rolls.filter(r => sum(r) === best);
    return top.length === 1 ? { winner: top[0].seat } : { tie: top.map(r => r.seat) };
  }
  const rollDice = (rnd) => { rnd = rnd || Math.random; return [0, 1, 2].map(() => 1 + Math.floor(rnd() * 6)); };

  return {
    HOME, READY, FIN1, FIN5, NP, TR, HOME_ABS,
    absOf, relOf, isHomeAbs, classify,
    newGame, roll, legalMoves, applyMove, endTurn, canRoll, canEndTurn,
    pickFirst, rollDice
  };
});
