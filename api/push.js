const crypto = require("crypto");
const b64u = b => Buffer.from(b).toString("base64url");
const unb64u = s => Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64");
const hmac = (k, d) => crypto.createHmac("sha256", k).update(d).digest();
const HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /\.push\.services\.mozilla\.com$/];

function vapidJwt(endpoint) {
  const pub = unb64u(process.env.VAPID_PUBLIC_KEY);
  const key = crypto.createPrivateKey({ format: "jwk", key: {
    kty: "EC", crv: "P-256",
    x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)),
    d: process.env.VAPID_PRIVATE_KEY } });
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:sac.ajudante@gmail.com" }));
  const sig = crypto.sign("sha256", Buffer.from(head + "." + body), { key, dsaEncoding: "ieee-p1363" });
  return head + "." + body + "." + b64u(sig);
}

function encrypt(sub, payload) {
  const uaPub = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const ecdh = crypto.createECDH("prime256v1"); ecdh.generateKeys();
  const asPub = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPub);
  const ikm = hmac(hmac(auth, shared),
    Buffer.concat([Buffer.from("WebPush: info\0"), uaPub, asPub, Buffer.from([1])]));
  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: aes128gcm\0"), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: nonce\0"), Buffer.from([1])])).subarray(0, 12);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const ct = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])),
    cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, ct]);
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY)
    return res.status(503).json({ error: "vapid not configured" });
  const { subs, title, body, itemId, listId } = req.body || {};
  if (!Array.isArray(subs) || !subs.length || subs.length > 4 || !title || !body)
    return res.status(400).json({ error: "bad request" });
  const payload = JSON.stringify({ title: String(title).slice(0, 120),
    body: String(body).slice(0, 200), itemId: String(itemId || ""), listId: String(listId || "") });
  let sent = 0; const results = [];
  for (const sub of subs) {
    try {
      const u = new URL(sub.endpoint);
      if (u.protocol !== "https:" || !HOSTS.some(r => r.test(u.hostname))) throw new Error("host");
      const r = await fetch(sub.endpoint, { method: "POST",
        headers: { "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
          TTL: "86400", Urgency: "high",
          Authorization: `vapid t=${vapidJwt(sub.endpoint)}, k=${process.env.VAPID_PUBLIC_KEY}` },
        body: encrypt(sub, payload) });
      results.push(r.status); if (r.status >= 200 && r.status < 300) sent++;
    } catch (e) { results.push(0); }
  }
  res.status(200).json({ sent, results });
};
