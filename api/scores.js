// Classement mondial de Low Sun : les 100 meilleures parties, dans un ensemble trié Redis (Upstash, offre gratuite, relié au projet).
//   GET  /api/scores                      → { top: [{ n, s, c, t }] }
//   POST /api/scores { n, s, c }          → { rang, top }      (n : pseudo, s : score, c : voitures détruites)
// Aucun secret ne sort d'ici : le jeton reste dans les variables du projet. Sans compte joueur, un score peut être inventé :
// on borne les valeurs et on limite les envois par adresse.
const crypto = require('node:crypto');
const BASE = process.env.KV_REST_API_URL, JETON = process.env.KV_REST_API_TOKEN;
const CLE = 'lowsun:top';

async function redis(cmds) {
  const r = await fetch(BASE + '/pipeline', { method: 'POST', headers: { Authorization: 'Bearer ' + JETON, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds) });
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).map((x) => x.result);
}
function lire(l) {
  const top = [];
  for (let i = 0; i + 1 < l.length; i += 2) { const [n, c, t] = String(l[i]).split('|'); top.push({ n, c: +c || 0, t: +t || 0, s: +l[i + 1] }); }
  return top;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!BASE || !JETON) return res.status(503).json({ erreur: 'classement indisponible' });
  try {
    if (req.method === 'GET') {
      const [l] = await redis([['ZREVRANGE', CLE, 0, 99, 'WITHSCORES']]);
      return res.status(200).json({ top: lire(l || []) });
    }
    if (req.method !== 'POST') return res.status(405).json({ erreur: 'méthode' });
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const n = String(b.n || '').replace(/[^A-Za-z0-9 _.-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 12);
    const s = Math.round(+b.s), c = Math.max(0, Math.min(999, Math.round(+b.c || 0)));
    if (n.length < 2 || !(s > 0) || s > 60000000) return res.status(400).json({ erreur: 'score refusé' });
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
    const qui = crypto.createHash('sha256').update(ip).digest('hex').slice(0, 20);
    const [nb] = await redis([['INCR', 'lowsun:rl:' + qui], ['EXPIRE', 'lowsun:rl:' + qui, 60]]);
    if (nb > 6) return res.status(429).json({ erreur: 'trop d\'envois, attends une minute' });
    const membre = `${n}|${c}|${Date.now()}`;
    // le pseudo réservé « zz-essai » écrit dans un classement à part : il sert à vérifier la chaîne sans salir le vrai
    const cle = n === 'zz-essai' ? 'lowsun:essai' : CLE;
    const [, , rang, l] = await redis([['ZADD', cle, s, membre], ['ZREMRANGEBYRANK', cle, 0, -101], ['ZREVRANK', cle, membre], ['ZREVRANGE', cle, 0, 99, 'WITHSCORES']]);
    return res.status(200).json({ rang: rang === null || rang === undefined ? 0 : rang + 1, top: lire(l || []) });
  } catch (e) {
    return res.status(500).json({ erreur: 'classement en panne' });
  }
};
