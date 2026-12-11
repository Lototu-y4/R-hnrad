// Backend für den Rhönrad-Vereinsmanager (Cloudflare Worker + Durable Object).
// Ein einziges Durable Object ("main") hält den gemeinsamen Zustand. Es verarbeitet
// Anfragen nacheinander, darum sind "Prüfen und Vergeben" bei Sponsoren und Trainern atomar.
import { DurableObject } from 'cloudflare:workers';

const IDLE_MS = 14 * 24 * 3600 * 1000; // nach 14 Tagen Inaktivität werden Sponsoren/Trainer frei
// Generation der Spielwelt. Weicht die gespeicherte Generation davon ab, löscht der Server beim
// ersten Aufruf einmalig alle Daten, und jeder Browser setzt seinen Spielstand beim Verbinden zurück.
// Für einen weiteren Neustart der Liga einfach diesen Wert ändern und neu deployen.
const GEN = '2026-12-12b';
const FEED_MAX = 40;
// Gemeinsame Uhr: Eine Spielwoche dauert für alle Vereine WEEK_MS. Ist niemand online, steht die Uhr still.
// Wettkämpfe finden dadurch bei allen gleichzeitig statt, nämlich am Ende ihrer Woche.
const SEASON = 24;
const WEEK_MS = 60 * 1000;
const ONLINE_MS = 90 * 1000;
const SEEN_EVERY = 30 * 1000;
const MIN_FREE_COACHES = 8;
const VN = ['Lea','Mia','Noah','Luca','Elin','Jana','Nico','Sven','Aline','Fabienne','Timo','Ronja','Laura','Jonas','Selina','Mattia','Livia','Gian','Nora','Simon','Alina','Jael','Levin','Annika','Marco','Sara','Reto','Corinne','Elias','Lena','Matteo','Emma','Leon','Lara','Julian','Chiara','Nils','Zoe','Andrin','Melina','Dario','Amélie','Samuel','Lia','Florian','Seraina','Yannick','Noemi','Raphael','Elena','Silvan','Flurina','Cédric','Valentina','Joel','Tamara','Fabio','Ladina','Robin','Mara','Pascal','Nadja','Luana','Ramon','Jasmin','Kilian','Svenja','Moritz','Vanessa','Dominik','Ilaria','Severin','Maja','Jan','Carla','Benjamin','Ursina','Lars','Nina','Adrian'];
const NN = ['Meier','Brunner','Keller','Huber','Frei','Steiner','Graf','Baumann','Zürcher','Lüthi','Wyss','Moser','Gerber','Ammann','Kälin','Hofer','Roth','Bühler','Suter','Widmer','Arnold','Müller','Schmid','Fischer','Weber','Schneider','Meyer','Bachmann','Gasser','Zimmermann','Bucher','Bieri','Marti','Hess','Kaufmann','Studer','Lehmann','Schär','Egli','Hug','Vogel','Schwarz','Wenger','Aebischer','Rüegg','Imhof','Bösch','Locher','Furrer','Stalder','Gisler','Odermatt','Christen','Berger','Wüthrich','Kunz','Sutter','Zbinden','Leuenberger','Rohner','Hählen','Ritter','Tanner','Kessler','Cavelti','Caduff','Rossi','Bianchi','Favre','Rochat'];
const FOC = ['all','gerade','spirale','sprung'];

const pick = a => a[Math.floor(Math.random() * a.length)];
const rint = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});

function newCoach(st) {
  const r = Math.random(), lv = r < .5 ? 1 : r < .85 ? 2 : 3;
  return {
    id: 'k' + (st.nextCoach++), n: pick(VN) + ' ' + pick(NN), lv, foc: pick(FOC),
    sal: lv === 1 ? rint(6, 10) * 10 : lv === 2 ? rint(18, 26) * 10 : rint(42, 55) * 10, owner: null
  };
}

export class Hub extends DurableObject {
  async state() {
    // Generation: GEN aus dem Code, nach einem Zurücksetzen im Spiel mit angehängtem Zeitstempel (GEN#…)
    this.gen = await this.ctx.storage.get('gen');
    if (String(this.gen || '').split('#')[0] !== GEN) {
      await this.ctx.storage.deleteAll();
      await this.ctx.storage.put('gen', GEN);
      this.gen = GEN;
    }
    const st = (await this.ctx.storage.get('state')) || { players: {}, sponsors: {}, coaches: [], nextCoach: 1 };
    const now = Date.now();
    // Sponsoren und Trainer von inaktiven Spielern wieder freigeben
    for (const [pid, p] of Object.entries(st.players)) {
      if (now - p.seen > IDLE_MS) this.releaseAll(st, pid);
    }
    while (st.coaches.filter(c => !c.owner).length < MIN_FREE_COACHES) st.coaches.push(newCoach(st));
    st.feed = st.feed || [];
    st.comps = st.comps || {};
    st.clock = st.clock || { season: 1, week: 1, at: Date.now(), last: Date.now() };
    return st;
  }
  online(st, now) {
    return Object.entries(st.players).filter(([, p]) => now - p.seen < ONLINE_MS).map(([pid]) => pid);
  }
  comp(st, season, id, week) {
    const key = season + '-' + id;
    if (!st.comps[key]) {
      st.comps[key] = { season, week, ready: {}, first: 0, started: 0, parts: [], done: [] };
      const keys = Object.keys(st.comps);
      if (keys.length > 30) delete st.comps[keys[0]];
    }
    return st.comps[key];
  }
  // Die Uhr weiterstellen. War länger niemand online, wird die Pause nicht mitgezählt.
  tick(st, now) {
    const k = st.clock;
    let dirty = false;
    // Pausiert: die Uhr steht, die Restzeit der Woche bleibt erhalten
    if (k.paused) {
      k.at = now - (WEEK_MS - k.left);
      if (now - k.last > 20000) { k.last = now; dirty = true; }
      return dirty;
    }
    if (now - k.last > ONLINE_MS) { k.at += now - k.last; dirty = true; }
    while (now - k.at >= WEEK_MS) {
      k.at += WEEK_MS; k.week++;
      if (k.week > SEASON) { k.week = 1; k.season++; }
      dirty = true;
    }
    if (dirty || now - k.last > 20000) { k.last = now; dirty = true; }
    return dirty;
  }
  clock(st, now) {
    const k = st.clock;
    return { clock: { season: k.season, week: k.week, at: k.at, len: WEEK_MS, paused: !!k.paused, by: k.by || '' }, now, online: this.online(st, now).length, gen: this.gen };
  }
  // Aktivitäten der Vereine, für alle sichtbar (neueste zuerst)
  log(st, pid, t) {
    st.feed.unshift({ pid, at: Date.now(), t: str(t, 160) });
    st.feed = st.feed.slice(0, FEED_MAX);
  }
  // Vom Client gemeldeter Vereinsstand, nur Zahlen in plausiblen Grenzen
  status(me, s) {
    if (!s || typeof s !== 'object') return;
    const n = (v, lo, hi) => { v = Math.round(+v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0; };
    me.st = {
      season: n(s.season, 1, 999), week: n(s.week, 1, 24), prestige: n(s.prestige, 0, 100), money: n(s.money, -1e6, 1e7),
      ath: n(s.ath, 0, 12), wheels: n(s.wheels, 0, 30), coaches: n(s.coaches, 0, 3), sponsors: n(s.sponsors, 0, 3),
      champ: n(s.champ, 0, 999), best: Math.round(Math.min(99, Math.max(0, +s.best || 0)) * 100) / 100
    };
  }
  releaseAll(st, pid) {
    for (const [n, o] of Object.entries(st.sponsors)) if (o === pid) delete st.sponsors[n];
    st.coaches.forEach(c => { if (c.owner === pid) c.owner = null; });
  }
  market(st, pid) {
    const now = Date.now();
    // Wechselwillige Turner, die diesem Spieler zugeteilt wurden, werden einmalig ausgeliefert
    const inbox = (st.inbox && st.inbox[pid]) || [];
    if (st.inbox) delete st.inbox[pid];
    return {
      inbox,
      taken: Object.entries(st.sponsors).filter(([, o]) => o !== pid).map(([n]) => n),
      coaches: st.coaches.filter(c => !c.owner).map(({ owner, ...c }) => c),
      clubs: Object.values(st.players).filter(p => now - p.seen < IDLE_MS).length,
      gen: this.gen
    };
  }

  async fetch(req) {
    const url = new URL(req.url), path = url.pathname.replace(/^\/api\//, '');
    let body = {};
    if (req.method === 'POST') { try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400); } }
    const pid = str(req.method === 'POST' ? body.pid : url.searchParams.get('pid'), 64);
    if (!/^[A-Za-z0-9-]{8,64}$/.test(pid)) return json({ error: 'pid fehlt' }, 400);

    const st = await this.state();
    const now = Date.now();
    const isNew = !st.players[pid];
    const me = st.players[pid] || (st.players[pid] = { club: 'Verein', seen: 0 });
    let dirty = isNew || req.method === 'POST';
    if (now - me.seen > SEEN_EVERY) { me.seen = now; dirty = true; }
    if (this.tick(st, now)) dirty = true;
    let out;

    switch (req.method + ' ' + path) {
      case 'POST hello': {
        if (body.club) {
          const old = me.club, club = str(body.club, 40);
          me.club = club;
          const DEF = 'RRV Schulhaus Matte';
          if (club !== DEF && (isNew || old === DEF || old === 'Verein')) this.log(st, pid, `Neuer Verein in der Liga: ${club}`);
          else if (old !== club && club !== DEF && old !== DEF && old !== 'Verein') this.log(st, pid, `${old} heisst jetzt ${club}`);
        }
        this.status(me, body.status);
        me.seen = now;
        // Bestehende Spielstände: was der Spieler schon hat, für ihn reservieren (falls frei)
        const hold = body.hold || {};
        (hold.sponsors || []).slice(0, 5).forEach(n => { n = str(n, 60); if (n && !st.sponsors[n]) st.sponsors[n] = pid; });
        (hold.coaches || []).slice(0, 5).forEach(id => { const c = st.coaches.find(x => x.id === id); if (c && !c.owner) c.owner = pid; });
        out = json({ ok: true, ...this.market(st, pid), ...this.clock(st, now) });
        break;
      }
      case 'GET market':
        me.seen = now; dirty = true;
        out = json({ ok: true, ...this.market(st, pid), ...this.clock(st, now) });
        break;
      case 'POST pause': {
        // Pause und Fortsetzen gelten für alle Vereine
        const k = st.clock;
        if (body.pause && !k.paused) {
          k.paused = true; k.left = Math.max(1000, WEEK_MS - (now - k.at)); k.by = me.club;
          this.log(st, pid, `${me.club} hat das Spiel pausiert`);
        } else if (!body.pause && k.paused) {
          k.paused = false; k.at = now - (WEEK_MS - k.left); k.last = now; k.by = '';
          this.log(st, pid, `${me.club} hat das Spiel fortgesetzt`);
        }
        out = json({ ok: true, ...this.clock(st, now) });
        break;
      }
      case 'POST reset': {
        // Spiel für alle zurücksetzen: alle Daten weg, neue Generation. Die Browser löschen dann ihre Spielstände.
        if (body.confirm !== 'zuruecksetzen') { out = json({ error: 'confirm' }, 400); break; }
        await this.ctx.storage.deleteAll();
        this.gen = GEN + '#' + now;
        await this.ctx.storage.put('gen', this.gen);
        return json({ ok: true, gen: this.gen });
      }
      case 'GET clock':
        out = json({ ok: true, ...this.clock(st, now) });
        break;
      case 'POST status':
        this.status(me, body.status);
        if (body.season_end) this.log(st, pid, `${me.club} hat Saison ${me.st?.season - 1 || 1} abgeschlossen`);
        out = json({ ok: true });
        break;
      case 'GET clubs': {
        const now = Date.now();
        const clubs = Object.entries(st.players).filter(([, p]) => now - p.seen < IDLE_MS && p.club !== 'Verein')
          .map(([p, v]) => ({ club: v.club, seen: v.seen, st: v.st || null, me: p === pid }))
          .sort((a, b) => (b.st?.prestige || 0) - (a.st?.prestige || 0));
        const feed = st.feed.map(({ pid: p, ...e }) => ({ ...e, me: p === pid }));
        out = json({ ok: true, clubs, feed, now });
        break;
      }
      case 'POST claim': {
        const id = str(body.id, 60);
        if (body.kind === 'sponsor') {
          if (st.sponsors[id] && st.sponsors[id] !== pid) { out = json({ ok: false, error: 'vergeben' }, 409); break; }
          if (st.sponsors[id] !== pid) this.log(st, pid, `${me.club} hat den Sponsor ${id} unter Vertrag genommen`);
          st.sponsors[id] = pid;
          out = json({ ok: true });
        } else if (body.kind === 'coach') {
          const c = st.coaches.find(x => x.id === id);
          if (!c || (c.owner && c.owner !== pid)) { out = json({ ok: false, error: 'vergeben' }, 409); break; }
          if (c.owner !== pid) this.log(st, pid, `${me.club} hat ${c.n} (Trainer Stufe ${c.lv}) eingestellt`);
          c.owner = pid;
          const { owner, ...coach } = c;
          out = json({ ok: true, coach });
        } else out = json({ error: 'kind' }, 400);
        break;
      }
      case 'POST release': {
        const id = str(body.id, 60);
        if (body.kind === 'sponsor' && st.sponsors[id] === pid) delete st.sponsors[id];
        if (body.kind === 'coach') { const c = st.coaches.find(x => x.id === id && x.owner === pid); if (c) c.owner = null; }
        out = json({ ok: true });
        break;
      }
      case 'POST release-all':
        this.releaseAll(st, pid);
        out = json({ ok: true });
        break;
      case 'POST transfer': {
        // Turner mit tiefer Moral wechselt zu einem zufälligen anderen aktiven Spieler
        const a = body.a, size = JSON.stringify(a || '').length;
        if (!a || typeof a !== 'object' || size > 3000) { out = json({ error: 'athlet' }, 400); break; }
        const now = Date.now();
        const others = Object.entries(st.players).filter(([p, v]) => p !== pid && now - v.seen < 7 * 24 * 3600 * 1000).map(([p]) => p);
        const an = str(a.n, 40) || 'Ein Mitglied';
        if (!others.length) { this.log(st, pid, `${an} hat ${me.club} verlassen`); out = json({ ok: true, to: null }); break; }
        const to = pick(others);
        this.log(st, pid, `${an} möchte von ${me.club} zu ${st.players[to].club} wechseln`);
        st.inbox = st.inbox || {};
        st.inbox[to] = [...(st.inbox[to] || []), { a, from: me.club }].slice(-10);
        out = json({ ok: true, to: st.players[to].club });
        break;
      }
      case 'POST results': {
        // Ergebnis eines Wettkampfs ablegen. Pro Verein und Wettkampf zählt nur das letzte Ergebnis.
        const id = str(body.id, 40);
        if (!/^[a-z0-9-]{1,40}$/.test(id)) { out = json({ error: 'id' }, 400); break; }
        const season = Math.floor(+body.season) || 1;
        const key = 'r:' + id, list = ((await this.ctx.storage.get(key)) || []).filter(e => !(e.pid === pid && e.s === season));
        const k = this.comp(st, season, id, Math.floor(+body.week) || 0);
        if (!k.done.includes(pid)) k.done.push(pid);
        (Array.isArray(body.entries) ? body.entries : []).slice(0, 3).forEach(e => {
          const t = +e.t;
          if (Number.isFinite(t) && t >= 0 && t < 100) list.push({ pid, club: me.club, n: str(e.n, 40), t: Math.round(t * 100) / 100, s: season, at: now });
        });
        await this.ctx.storage.put(key, list.slice(-90));
        const mine = list.filter(e => e.pid === pid && e.s === season).sort((x, y) => y.t - x.t)[0];
        if (mine && !body.early) this.log(st, pid, `${me.club} am Wettkampf ${str(body.cn, 40) || id}: bestes Resultat ${mine.t.toFixed(2)} (${mine.n})${body.rank ? `, Platz ${Math.floor(+body.rank)}` : ''}`);
        out = json({ ok: true });
        break;
      }
      case 'GET results': {
        const id = str(url.searchParams.get('id'), 40);
        const season = Math.floor(+url.searchParams.get('season')) || 0;
        let list = /^[a-z0-9-]{1,40}$/.test(id) ? ((await this.ctx.storage.get('r:' + id)) || []) : [];
        if (season) list = list.filter(e => e.s === season);
        // Teilnehmer des gemeinsamen Starts, deren Resultat noch fehlt
        const k = st.comps[season + '-' + id];
        // Vereine online in derselben Woche, deren Resultat (oder Abmeldung) noch fehlt
        const waiting = k ? this.online(st, now).filter(p => p !== pid && !k.done.includes(p) && st.players[p].st?.season === season && st.players[p].st?.week === k.week).length : 0;
        out = json({ ok: true, waiting, entries: list.map(({ pid: p, ...e }) => ({ ...e, me: p === pid })).sort((a, b) => b.t - a.t) });
        break;
      }
      default:
        out = json({ error: 'not found' }, 404);
    }
    if (dirty || !['GET clock', 'GET results', 'GET clubs'].includes(req.method + ' ' + path)) await this.ctx.storage.put('state', st);
    return out;
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      return env.HUB.get(env.HUB.idFromName('main')).fetch(req);
    }
    return env.ASSETS.fetch(req);
  }
};
