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
  const r = await entrega(req('POST', { arquivo: '0', aceito: 'sim', nome: 'N', email: 'n@ex.com' }), s);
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
  await assert.rejects(entrega(req('POST', { arquivo: '0', aceito: 'sim', nome: 'N', email: 'n@ex.com' }), s));
});
test('pedido apagado: nao oferece download nem registra baixou', async () => {
  const s = loja();
  const chave = `pedidos/${TOKEN}.json`;
  s.dados.set(chave, JSON.stringify({ ...JSON.parse(s.dados.get(chave)), apagado: '2026-12-19T00:00:00.000Z' }));
  const pagina = await entrega(req('GET'), s);
  assert.ok(!(await pagina.text()).includes('<form'));
  assert.equal((await entrega(req('POST', { arquivo: '0', aceito: 'sim', nome: 'N', email: 'n@ex.com' }), s)).status, 410);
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

const enviar = (s, corpo) => entrega(new Request(`https://s.example/p/${CURTO}`, { method: 'POST', headers: { 'user-agent': 'UA' }, body: new URLSearchParams(corpo) }), s);
const aceite = { arquivo: '0', aceito: 'sim', nome: 'Zed <b>', email: 'Z@ex.com' };

test('download pede nome e e-mail e registra se o e-mail confere', async () => {
  const s = lojaCurta();
  for (const falta of [{ nome: ' ' }, { email: 'nao-e-email' }])
    assert.equal((await enviar(s, { ...aceite, ...falta })).status, 400);
  assert.deepEqual(tipos(s), []);
  assert.equal((await enviar(s, aceite)).status, 303);
  assert.equal((await enviar(s, { ...aceite, email: 'outro@ex.com' })).status, 303);
  assert.deepEqual(eventos(s).map(e => [e.nome, e.emailConfere]).sort(), [['Zed <b>', false], ['Zed <b>', true]]);
});
test('confirmacao de recebimento so depois do download', async () => {
  const s = lojaCurta();
  assert.equal((await enviar(s, { confirmar: 'sim' })).status, 400);
  assert.deepEqual(tipos(s), []);
  await enviar(s, aceite);
  assert.equal((await enviar(s, { confirmar: 'sim' })).status, 200);
  assert.ok(tipos(s).includes('confirmou'));
});
test('termos gravados no pedido aparecem na pagina e no comprovante, com escopo e pagamentos', async () => {
  const s = lojaCurta();
  const chave = `pedidos/${CURTO}.json`, p = JSON.parse(s.dados.get(chave));
  p.termos = ['No refunds <after> delivery.'];
  Object.assign(p.resumo, { escopo: '12 animations <R6>', sinalTx: 'UP1', sinalData: '2026-12-01', finalTx: 'FIN1', finalData: '2026-12-19', aprovacao: 'I approve <ok>' });
  s.dados.set(chave, JSON.stringify(p));
  const pagina = await (await entrega(ver(`/p/${CURTO}`), s)).text();
  for (const t of ['No refunds &lt;after&gt; delivery.', '12 animations &lt;R6&gt;', 'PayPal UP1', 'PayPal FIN1', '2026-12-19', 'Total: USD 100.00']) assert.ok(pagina.includes(t), t);
  assert.ok(!pagina.includes('I approve'));
  await enviar(s, aceite);
  await enviar(s, { confirmar: 'sim' });
  const prova = await (await entrega(ver(`/c/${CURTO}/${CHAVE}`), s)).text();
  for (const t of ['No refunds &lt;after&gt;', '12 animations &lt;R6&gt;', 'UP1', 'FIN1', '2026-12-01', 'I approve &lt;ok&gt;', 'Zed &lt;b&gt;', 'matches the order e-mail', 'confirmed the files were received']) assert.ok(prova.includes(t), t);
});

test('discord: exigido quando o pedido tem, comparado sem @ e sem caixa, e mostrado no comprovante', async () => {
  const s = lojaCurta();
  const chave = `pedidos/${CURTO}.json`;
  s.dados.set(chave, JSON.stringify({ ...JSON.parse(s.dados.get(chave)), discord: '@Zed_01' }));
  const pagina = await (await entrega(ver(`/p/${CURTO}`), s)).text();
  assert.ok(pagina.includes('name="discord"') && pagina.includes('as on your PayPal') && !pagina.includes('Zed_01'));
  assert.equal((await enviar(s, aceite)).status, 400);
  assert.equal((await enviar(s, { ...aceite, discord: 'zed_01' })).status, 303);
  assert.equal(eventos(s).find(e => e.discord).discordConfere, true);
  const prova = await (await entrega(ver(`/c/${CURTO}/${CHAVE}`), s)).text();
  assert.ok(prova.includes('Discord: zed_01 (matches the order)'));
});

test('seguranca: reabrir nao grava de novo; confirmar repetido grava uma vez', async () => {
  const s = lojaCurta();
  let gravacoes = 0;
  const put = s.put;
  s.put = async (...a) => { gravacoes++; return put(...a); };
  for (let i = 0; i < 5; i++) await entrega(ver(`/p/${CURTO}`), s);
  assert.equal(gravacoes, 1);
  await enviar(s, aceite);
  for (let i = 0; i < 5; i++) assert.equal((await enviar(s, { confirmar: 'sim' })).status, 200);
  assert.equal(gravacoes, 3);
});
test('seguranca: corpo que nao e formulario da 400 e nao registra', async () => {
  const s = lojaCurta();
  const r = await entrega(new Request(`https://s.example/p/${CURTO}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' }), s);
  assert.equal(r.status, 400);
  assert.deepEqual(tipos(s), []);
});
test('seguranca: paginas nao podem ser emolduradas nem rodar script, e o download passa na CSP', async () => {
  const s = lojaCurta();
  for (const caminho of [`/p/${CURTO}`, `/c/${CURTO}/${CHAVE}`]) {
    const h = (await entrega(ver(caminho), s)).headers, csp = h.get('content-security-policy');
    assert.equal(h.get('x-frame-options'), 'DENY');
    assert.equal(h.get('x-content-type-options'), 'nosniff');
    for (const t of ["default-src 'none'", "frame-ancestors 'none'", "form-action 'self' https://*.blob.vercel-storage.com"]) assert.ok(csp.includes(t), t);
  }
});

test('vercel.json: cada regra de cabecalho so tem source e pares key/value', async () => {
  const { readFileSync } = await import('node:fs');
  const { headers } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url)));
  for (const r of headers) {
    assert.deepEqual(Object.keys(r), ['source', 'headers']);
    for (const h of r.headers) assert.deepEqual(Object.keys(h), ['key', 'value']);
  }
});
