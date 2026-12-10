// Backend für den Rhönrad-Vereinsmanager (Cloudflare Worker + Durable Object).
// Ein einziges Durable Object ("main") hält den gemeinsamen Zustand. Es verarbeitet
// Anfragen nacheinander, darum sind "Prüfen und Vergeben" bei Sponsoren und Trainern atomar.
import { DurableObject } from 'cloudflare:workers';

const IDLE_MS = 14 * 24 * 3600 * 1000; // nach 14 Tagen Inaktivität werden Sponsoren/Trainer frei
const MIN_FREE_COACHES = 8;
const VN = ['Lea','Mia','Noah','Luca','Elin','Jana','Nico','Sven','Aline','Fabienne','Timo','Ronja','Laura','Jonas','Selina','Mattia','Livia','Gian','Nora','Simon','Alina','Jael','Levin','Annika','Marco','Sara','Reto','Corinne'];
const NN = ['Meier','Brunner','Keller','Huber','Frei','Steiner','Graf','Baumann','Zürcher','Lüthi','Wyss','Moser','Gerber','Ammann','Kälin','Hofer','Roth','Bühler','Suter','Widmer','Arnold'];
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
    const st = (await this.ctx.storage.get('state')) || { players: {}, sponsors: {}, coaches: [], nextCoach: 1 };
    const now = Date.now();
    // Sponsoren und Trainer von inaktiven Spielern wieder freigeben
    for (const [pid, p] of Object.entries(st.players)) {
      if (now - p.seen > IDLE_MS) this.releaseAll(st, pid);
    }
    while (st.coaches.filter(c => !c.owner).length < MIN_FREE_COACHES) st.coaches.push(newCoach(st));
    return st;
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
      clubs: Object.values(st.players).filter(p => now - p.seen < IDLE_MS).length
    };
  }

  async fetch(req) {
    const url = new URL(req.url), path = url.pathname.replace(/^\/api\//, '');
    let body = {};
    if (req.method === 'POST') { try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400); } }
    const pid = str(req.method === 'POST' ? body.pid : url.searchParams.get('pid'), 64);
    if (!/^[A-Za-z0-9-]{8,64}$/.test(pid)) return json({ error: 'pid fehlt' }, 400);

    const st = await this.state();
    const me = st.players[pid] || (st.players[pid] = { club: 'Verein', seen: 0 });
    me.seen = Date.now();
    let out;

    switch (req.method + ' ' + path) {
      case 'POST hello': {
        if (body.club) me.club = str(body.club, 40);
        // Bestehende Spielstände: was der Spieler schon hat, für ihn reservieren (falls frei)
        const hold = body.hold || {};
        (hold.sponsors || []).slice(0, 5).forEach(n => { n = str(n, 60); if (n && !st.sponsors[n]) st.sponsors[n] = pid; });
        (hold.coaches || []).slice(0, 5).forEach(id => { const c = st.coaches.find(x => x.id === id); if (c && !c.owner) c.owner = pid; });
        out = json({ ok: true, ...this.market(st, pid) });
        break;
      }
      case 'GET market':
        out = json({ ok: true, ...this.market(st, pid) });
        break;
      case 'POST claim': {
        const id = str(body.id, 60);
        if (body.kind === 'sponsor') {
          if (st.sponsors[id] && st.sponsors[id] !== pid) { out = json({ ok: false, error: 'vergeben' }, 409); break; }
          st.sponsors[id] = pid;
          out = json({ ok: true });
        } else if (body.kind === 'coach') {
          const c = st.coaches.find(x => x.id === id);
          if (!c || (c.owner && c.owner !== pid)) { out = json({ ok: false, error: 'vergeben' }, 409); break; }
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
        if (!others.length) { out = json({ ok: true, to: null }); break; }
        const to = pick(others);
        st.inbox = st.inbox || {};
        st.inbox[to] = [...(st.inbox[to] || []), { a, from: me.club }].slice(-10);
        out = json({ ok: true, to: st.players[to].club });
        break;
      }
      case 'POST results': {
        // Ergebnis eines Wettkampfs ablegen. Pro Verein und Wettkampf zählt nur das letzte Ergebnis.
        const id = str(body.id, 40);
        if (!/^[a-z0-9-]{1,40}$/.test(id)) { out = json({ error: 'id' }, 400); break; }
        const key = 'r:' + id, list = ((await this.ctx.storage.get(key)) || []).filter(e => e.pid !== pid);
        (Array.isArray(body.entries) ? body.entries : []).slice(0, 3).forEach(e => {
          const t = +e.t;
          if (Number.isFinite(t) && t >= 0 && t < 100) list.push({ pid, club: me.club, n: str(e.n, 40), t: Math.round(t * 100) / 100, s: Math.floor(+body.season) || 1, at: Date.now() });
        });
        await this.ctx.storage.put(key, list.slice(-60));
        out = json({ ok: true });
        break;
      }
      case 'GET results': {
        const id = str(url.searchParams.get('id'), 40);
        const list = /^[a-z0-9-]{1,40}$/.test(id) ? ((await this.ctx.storage.get('r:' + id)) || []) : [];
        out = json({ ok: true, entries: list.map(({ pid: p, ...e }) => ({ ...e, me: p === pid })).sort((a, b) => b.t - a.t) });
        break;
      }
      default:
        out = json({ error: 'not found' }, 404);
    }
    await this.ctx.storage.put('state', st);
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
