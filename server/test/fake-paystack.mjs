import http from 'node:http';
const tx = new Map();
http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const send = (code, j) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
  if (req.headers.authorization !== 'Bearer sk_test_fake') return send(401, { status: false, message: 'Invalid key' });
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/transaction/initialize') {
    const b = JSON.parse(body);
    if (!b.email || !b.reference || b.currency !== 'KES') return send(400, { status: false, message: 'bad init ' + JSON.stringify(b) });
    tx.set(b.reference, { status: 'abandoned', amount: b.amount, currency: b.currency, reference: b.reference, email: b.email });
    return send(200, { status: true, data: { authorization_url: 'https://checkout.paystack.test/' + b.reference, reference: b.reference, access_code: 'x' } });
  }
  let m = u.pathname.match(/^\/transaction\/verify\/(.+)$/);
  if (m) { const t = tx.get(decodeURIComponent(m[1])); return t ? send(200, { status: true, data: { ...t, channel: 'mobile_money', gateway_response: t.status, id: 42 } }) : send(400, { status: false, message: 'Transaction reference not found' }); }
  m = u.pathname.match(/^\/_set\/([^/]+)\/(\w+)(?:\/(\d+))?$/);
  if (m) { const t = tx.get(m[1]); t.status = m[2]; if (m[3]) t.amount = +m[3]; return send(200, { status: true, data: t }); }
  send(404, { status: false, message: 'nope' });
}).listen(8777, () => console.log('fake paystack on 8777'));
