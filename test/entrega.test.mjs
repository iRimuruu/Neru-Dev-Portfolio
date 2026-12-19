import test from 'node:test';
import assert from 'node:assert/strict';
import { entrega } from '../api/_lib/entrega.mjs';

const TOKEN = 'a'.repeat(43);
function loja() {
  const dados = new Map([[`pedidos/${TOKEN}.json`, JSON.stringify({
    cliente: 'Cli <b>', transacao: 'TX1',
    arquivos: [{ nome: 'ani"mação<1>.zip', caminho: 'arquivos/x/1/a.zip', tamanho: 3, sha256: 'abc' }],
  })]]);
  return {
    dados,
    get: async p => dados.get(p) ?? null,
    put: async (p, v) => { dados.set(p, v); },
    sign: async caminho => `https://blob.example/${caminho}?sig=1`,
  };
}
const req = (metodo, corpo, token = TOKEN) => new Request(`https://s.example/p/${token}`, {
  method: metodo,
  headers: { 'x-forwarded-for': '203.0.113.9', 'user-agent': 'UA', 'x-vercel-ip-country': 'BR' },
  body: corpo && new URLSearchParams(corpo),
});
const eventos = s => [...s.dados].filter(([k]) => k.startsWith('eventos/')).map(([, v]) => JSON.parse(v));
const tipos = s => eventos(s).flatMap(e => e.tipos);

test('GET mostra o pedido escapado e registra abriu', async () => {
  const s = loja();
  const r = await entrega(req('GET'), s);
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.ok(html.includes('&lt;1&gt;') && !html.includes('<1>') && !html.includes('<b>'));
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(tipos(s), ['abriu']);
});
test('HEAD nao registra nada', async () => {
  const s = loja();
  await entrega(req('HEAD'), s);
  assert.deepEqual(tipos(s), []);
});
test('POST sem aceite nao entrega', async () => {
  const s = loja();
  assert.equal((await entrega(req('POST', { arquivo: '0' }), s)).status, 400);
  assert.deepEqual(tipos(s), []);
});
test('POST com aceite registra e redireciona', async () => {
  const s = loja();
  const r = await entrega(req('POST', { arquivo: '0', aceito: 'sim' }), s);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), 'https://blob.example/arquivos/x/1/a.zip?sig=1');
  const [e] = eventos(s);
  assert.deepEqual(e.tipos, ['aceitou', 'baixou']);
  assert.deepEqual([e.ip, e.pais, e.navegador, e.sha256], ['203.0.113.9', 'BR', 'UA', 'abc']);
});
test('token errado ou malformado: 404 sem eventos', async () => {
  const s = loja();
  assert.equal((await entrega(req('GET', null, 'b'.repeat(43)), s)).status, 404);
  assert.equal((await entrega(req('GET', null, 'x'), s)).status, 404);
  assert.deepEqual(tipos(s), []);
});
test('arquivo inexistente no pedido: 404', async () => {
  const s = loja();
  assert.equal((await entrega(req('POST', { arquivo: '7', aceito: 'sim' }), s)).status, 404);
  assert.deepEqual(tipos(s), []);
});
test('sem registro nao ha entrega', async () => {
  const s = loja();
  s.put = async () => { throw new Error('cota'); };
  await assert.rejects(entrega(req('POST', { arquivo: '0', aceito: 'sim' }), s));
});
test('pedido apagado: nao oferece download nem registra baixou', async () => {
  const s = loja();
  const chave = `pedidos/${TOKEN}.json`;
  s.dados.set(chave, JSON.stringify({ ...JSON.parse(s.dados.get(chave)), apagado: '2026-12-19T00:00:00.000Z' }));
  const pagina = await entrega(req('GET'), s);
  assert.ok(!(await pagina.text()).includes('<form'));
  assert.equal((await entrega(req('POST', { arquivo: '0', aceito: 'sim' }), s)).status, 410);
  assert.ok(!tipos(s).includes('baixou'));
});

const CURTO = 'c'.repeat(22), CHAVE = 'k'.repeat(22);
function lojaCurta() {
  const s = loja();
  s.dados.set(`pedidos/${CURTO}.json`, JSON.stringify({ cliente: 'Zed Cliente', transacao: 'TX2', email: 'z@ex.com', criado: '2026-12-19T00:00:00.000Z', chave: CHAVE,
    vendedor: { nome: 'Vend <x>', contato: 'v@ex.com' }, resumo: { titulo: 'Rig secreto', tipo: 'final', moeda: 'USD', sinal: 40, sinalPago: true, final: 60, finalPago: true },
    arquivos: [{ nome: 'a.zip', caminho: 'arquivos/c/1/a.zip', tamanho: 3, sha256: 'abc' }] }));
  s.list = async p => [...s.dados.keys()].filter(k => k.startsWith(p));
  return s;
}
const ver = (caminho, ua = 'UA') => new Request(`https://s.example${caminho}`, { headers: { 'user-agent': ua } });

test('link curto abre a pagina', async () => {
  assert.equal((await entrega(ver(`/p/${CURTO}`), lojaCurta())).status, 200);
});
test('robo de previa: cartao sem dados do cliente e sem registro', async () => {
  const s = lojaCurta();
  const html = await (await entrega(ver(`/p/${CURTO}`, 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)'), s)).text();
  assert.deepEqual(tipos(s), []);
  assert.ok(html.includes('og:title') && html.includes('https://nerudev.vercel.app/assets/og-banner.png'));
  assert.ok(!html.includes('Zed') && !html.includes('Rig secreto') && !html.includes('<form'));
});
test('comprovante online: exige a chave, mostra o registro e nao registra', async () => {
  const s = lojaCurta();
  await entrega(ver(`/p/${CURTO}`), s);
  for (const c of [`/c/${CURTO}/${'x'.repeat(22)}`, `/c/${CURTO}/curta`, `/c/${CURTO}`])
    assert.equal((await entrega(ver(c), s)).status, 404, c);
  for (const c of [`/c/${CURTO}/${CHAVE}`, `/api/entrega?token=${CURTO}&chave=${CHAVE}`]) {
    const r = await entrega(ver(c), s);
    const html = await r.text();
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    for (const t of ['noindex', 'TX2', 'z@ex.com', 'Vend &lt;x&gt;', 'v@ex.com', 'Rig secreto', 'USD 60.00', 'opened the page']) assert.ok(html.includes(t), t);
  }
  assert.deepEqual(tipos(s), ['abriu']);
});
