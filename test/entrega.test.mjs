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
