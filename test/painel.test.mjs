import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrir, novo, atualizar, cronometro, ajustar, segundos, pendente } from '../painel/dados.mjs';
import { criar } from '../painel/servidor.mjs';
import { recibo } from '../painel/recibo.mjs';
import { entrega } from '../api/_lib/entrega.mjs';

const t = s => new Date(Date.UTC(2026, 11, 19, 12, 0, s));
const pasta = () => mkdtempSync(join(tmpdir(), 'painel-'));

test('cronometro soma sessoes e so um pedido corre por vez', () => {
  const e = { seq: 0, pedidos: [] };
  const a = novo(e, { cliente: 'A', titulo: 'x' }), b = novo(e, { cliente: 'B', titulo: 'y' });
  cronometro(e, a.id, 'iniciar', t(0));
  cronometro(e, a.id, 'iniciar', t(5));
  cronometro(e, b.id, 'iniciar', t(10));
  assert.equal(segundos(a, t(100)), 10);
  cronometro(e, b.id, 'pausar', t(40));
  ajustar(b, 2, t(50));
  assert.equal(segundos(b, t(100)), 150);
  ajustar(b, -60, t(60));
  assert.equal(segundos(b, t(100)), 0);
});
test('validacao e saldo', () => {
  const e = { seq: 0, pedidos: [] };
  assert.throws(() => novo(e, { cliente: ' ', titulo: 'x' }));
  const p = novo(e, { cliente: 'A', titulo: 'x' });
  atualizar(p, { total: '120', sinalValor: '60', sinalPagoEm: '2026-12-01', id: 99 });
  assert.equal(p.id, 1);
  assert.equal(pendente(p), 60);
  atualizar(p, { finalPagoEm: '2026-12-10' });
  assert.equal(pendente(p), 0);
  assert.throws(() => atualizar(p, { total: '-1' }));
  assert.throws(() => atualizar(p, { total: 'abc' }));
  assert.throws(() => atualizar(p, { status: 'xx' }));
});
test('gravacao mantem copia e nao sobrescreve arquivo corrompido', () => {
  const d = pasta(), banco = abrir(d);
  banco.salvar({ seq: 1, pedidos: [] });
  banco.salvar({ seq: 2, pedidos: [] });
  assert.equal(JSON.parse(readFileSync(join(d, 'painel.json.bak'))).seq, 1);
  writeFileSync(join(d, 'painel.json'), '{quebrado');
  assert.throws(() => banco.ler());
});

// Teste que falha não pode deixar servidor aberto: o processo nunca terminaria.
const abertos = [];
test.afterEach(() => { for (const s of abertos.splice(0)) { s.closeAllConnections(); s.close(); } });
async function servidor() {
  const m = new Map(), dir = pasta();
  const loja = { get: async p => m.get(p) ?? null, put: async (p, v) => { m.set(p, v); }, list: async p => [...m.keys()].filter(k => k.startsWith(p)), del: async () => {}, sign: async () => 'u',
    upload: async (p, s) => { for await (const _ of s); m.set(p, 'arquivo'); } };
  const s = criar({ dir, loja, url: 'https://s.example' });
  abertos.push(s);
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${s.address().port}`;
  const post = (rota, corpo, headers = { 'x-painel': '1' }) => fetch(base + rota, { method: 'POST', headers, body: corpo instanceof Uint8Array ? corpo : JSON.stringify(corpo) });
  return { s, base, post, m, dir, loja };
}

test('api: recusa POST sem cabecalho do painel', async () => {
  const x = await servidor();
  assert.equal((await x.post('/api/pedido', { cliente: 'A', titulo: 'x' }, {})).status, 403);
});
test('api: final so sai pago; entrega grava na ficha e na pagina do cliente', async () => {
  const x = await servidor();
  const p = await (await x.post('/api/pedido', { cliente: 'Ana', titulo: 'Rig <1>' })).json();
  await x.post(`/api/pedido/${p.id}`, { email: 'a@ex.com', total: '100', sinalValor: '40', sinalTransacao: 'S1', sinalPagoEm: '2026-12-01', finalTransacao: 'F1', notas: 'segredo' });
  const { ref } = await (await x.post('/api/upload?nome=..%2F..%2Frig.zip', Buffer.from('abc'))).json();
  const barrado = await x.post(`/api/pedido/${p.id}/entregar`, { tipo: 'final', refs: [ref] });
  assert.equal(barrado.status, 400);
  assert.equal(x.m.size, 0);
  await x.post(`/api/pedido/${p.id}`, { finalPagoEm: '2026-12-19' });
  const r = await (await x.post(`/api/pedido/${p.id}/entregar`, { tipo: 'final', refs: [ref] })).json();
  assert.ok(r.email.includes('https://s.example/p/'));
  assert.match(r.pedido.entregas[0].prova, /^https:\/\/s\.example\/c\//);
  assert.equal(r.pedido.status, 'entregue');
  assert.equal(r.pedido.entregas[0].transacao, 'F1');
  assert.equal(r.pedido.entregas[0].arquivos[0].nome, 'rig.zip');
  assert.deepEqual(readdirSync(join(x.dir, 'tmp')), []);
  const pagina = await (await entrega(new Request(`https://s.example/p/${r.pedido.entregas[0].token}`), x.loja)).text();
  assert.ok(pagina.includes('Rig &lt;1&gt;') && pagina.includes('60.00') && !pagina.includes('segredo'));
});
test('api: ref de upload nao escapa da pasta temporaria', async () => {
  const x = await servidor();
  const p = await (await x.post('/api/pedido', { cliente: 'A', titulo: 'x' })).json();
  await x.post(`/api/pedido/${p.id}`, { email: 'a@ex.com', sinalTransacao: 'S' });
  const r = await x.post(`/api/pedido/${p.id}/entregar`, { tipo: 'previa', refs: ['../painel.json'] });
  assert.equal(r.status, 400);
  assert.equal(x.m.size, 0);
});
test('recibo: escapa, nao e nota fiscal, horas so a pedido', () => {
  const e = { seq: 0, pedidos: [] };
  const p = novo(e, { cliente: '<b>', titulo: 'x' });
  atualizar(p, { total: '50', notas: 'segredo' });
  ajustar(p, 90, t(0));
  const sem = recibo(p, {}), com = recibo(p, { horas: true });
  assert.ok(sem.includes('&lt;b&gt;') && sem.includes('not a tax invoice') && !sem.includes('segredo'));
  assert.ok(!sem.includes('1h 30min') && com.includes('1h 30min'));
});
test('api: pedido sem valor total nao libera final', async () => {
  const x = await servidor();
  const p = await (await x.post('/api/pedido', { cliente: 'A', titulo: 'x' })).json();
  await x.post(`/api/pedido/${p.id}`, { email: 'a@ex.com', finalTransacao: 'F' });
  const { ref } = await (await x.post('/api/upload?nome=a.zip', Buffer.from('a'))).json();
  const r = await x.post(`/api/pedido/${p.id}/entregar`, { tipo: 'final', refs: [ref] });
  assert.equal(r.status, 400);
  assert.match((await r.json()).erro, /valor total/);
  assert.equal(x.m.size, 0);
});
test('dados do vendedor saem no recibo', async () => {
  const x = await servidor();
  const p = await (await x.post('/api/pedido', { cliente: 'A', titulo: 'x' })).json();
  await x.post('/api/vendedor', { nome: 'Fulano <x>', contato: 'f@ex.com', documento: '00.000' });
  const html = await (await fetch(`${x.base}/recibo/${p.id}`)).text();
  assert.ok(html.includes('Fulano &lt;x&gt;') && html.includes('f@ex.com') && html.includes('00.000'));
});
test('provas: arquivo e texto entram no dossie; categoria e ref sao validadas; remover vai para a lixeira', async () => {
  const x = await servidor();
  const p = await (await x.post('/api/pedido', { cliente: 'Ana', titulo: 'Rig' })).json();
  await x.post(`/api/pedido/${p.id}`, { notas: 'segredo interno' });
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const { ref } = await (await x.post('/api/upload?nome=print%20%3C1%3E.png'.replace('%3C1%3E', '1'), png)).json();
  const rota = `/api/pedido/${p.id}/prova`;
  assert.equal((await x.post(rota, { categoria: 'xx', texto: 'a' })).status, 400);
  assert.equal((await x.post(rota, { categoria: 'pedido' })).status, 400);
  assert.equal((await x.post(rota, { categoria: 'pedido', ref: '../painel.json' })).status, 400);
  assert.equal((await x.post(rota, { categoria: 'pedido', texto: 'a', link: 'javascript:alert(1)' })).status, 400);
  await x.post(rota, { categoria: 'entrega', descricao: 'Sent <mail>', data: '2026-12-19', ref });
  const ficha = await (await x.post(rota, { categoria: 'pedido', data: '2026-12-01', texto: 'I want a <rig>', link: 'https://discord.com/channels/1/2/3' })).json();
  assert.equal(ficha.provas.length, 2);
  const arq = ficha.provas.find(i => i.arquivo);
  assert.match(arq.arquivo.sha256, /^[0-9a-f]{64}$/);
  const baixar = await fetch(`${x.base}/prova/${p.id}/${arq.id}`);
  assert.equal(baixar.headers.get('content-type').split(';')[0], 'image/png');
  assert.equal(baixar.headers.get('x-content-type-options'), 'nosniff');
  const dossie = await (await fetch(`${x.base}/dossie/${p.id}`)).text();
  for (const t of ['I want a &lt;rig&gt;', 'Sent &lt;mail&gt;', 'data:image/png;base64,', arq.arquivo.sha256, 'https://discord.com/channels/1/2/3', 'Service receipt']) assert.ok(dossie.includes(t), t);
  assert.ok(dossie.indexOf('I want a') < dossie.indexOf('Sent &lt;mail'), 'ordem por data');
  assert.ok(!dossie.includes('segredo interno'));
  const depois = await (await x.post(`/api/pedido/${p.id}/prova-remover`, { prova: arq.id })).json();
  assert.equal(depois.provas.length, 1);
  assert.equal(readdirSync(join(x.dir, 'provas', 'lixeira')).length, 1);
  assert.equal((await fetch(`${x.base}/prova/${p.id}/${arq.id}`)).status, 400);
});
test('provas: editar troca o texto, marca a edicao, mantem o arquivo e valida', async () => {
  const x = await servidor();
  const p = await (await x.post('/api/pedido', { cliente: 'Ana', titulo: 'Rig' })).json();
  const { ref } = await (await x.post('/api/upload?nome=a.png', Buffer.from('a'))).json();
  const rota = `/api/pedido/${p.id}`;
  const [antes] = (await (await x.post(`${rota}/prova`, { categoria: 'pedido', descricao: 'pedido do cliente', ref })).json()).provas;
  assert.equal((await x.post(`${rota}/prova-editar`, { prova: antes.id, categoria: 'xx' })).status, 400);
  const [depois] = (await (await x.post(`${rota}/prova-editar`, { prova: antes.id, categoria: 'aprovacao', descricao: 'Client request', texto: '', link: '', data: '' })).json()).provas;
  assert.deepEqual([depois.id, depois.categoria, depois.descricao, depois.adicionada, depois.arquivo.sha256], [antes.id, 'aprovacao', 'Client request', antes.adicionada, antes.arquivo.sha256]);
  assert.ok(depois.editada);
  const dossie = await (await fetch(`${x.base}/dossie/${p.id}`)).text();
  assert.ok(dossie.includes('Client request') && dossie.includes('Last edited on'));
  const [t] = (await (await x.post(`${rota}/prova`, { categoria: 'pedido', texto: 'oi' })).json()).provas.slice(-1);
  assert.equal((await x.post(`${rota}/prova-editar`, { prova: t.id, categoria: 'pedido', texto: ' ' })).status, 400, 'nao pode ficar vazia');
});
