import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, truncateSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { novoPedido, comprovante, apagar, listar } from '../cli/pedido.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ent-'));
const arq = join(dir, 'a.zip');
writeFileSync(arq, 'abc');
const dados = { cliente: "O'Brien <x>", email: 'c@ex.com', transacao: 'TX9' };
// Um dos testes cria um arquivo de 1 GB: sem isto ele se acumula no disco.
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
function loja() {
  const m = new Map(), enviados = [], apagados = [];
  return {
    m, enviados, apagados,
    del: async caminhos => { apagados.push(...caminhos); },
    get: async p => m.get(p) ?? null,
    put: async (p, v) => { m.set(p, v); },
    list: async prefixo => [...m.keys()].filter(k => k.startsWith(prefixo)),
    upload: async p => { enviados.push(p); },
  };
}

test('cria pedido com hash e texto de e-mail', async () => {
  const s = loja();
  const r = await novoPedido({ ...dados, arquivos: [arq, arq] }, s, 'https://s.example');
  const p = JSON.parse(s.m.get(`pedidos/${r.token}.json`));
  assert.match(r.token, /^[\w-]{22}$/);
  assert.match(p.chave, /^[\w-]{22}$/);
  assert.equal(r.prova, `https://s.example/c/${r.token}/${p.chave}`);
  assert.ok(!r.email.includes(p.chave));
  assert.equal(p.arquivos[0].sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.deepEqual(s.enviados, [`arquivos/${r.token}/1/a.zip`, `arquivos/${r.token}/2/a.zip`]);
  assert.equal(p.cliente, "O'Brien <x>");
  assert.ok(r.email.includes(`https://s.example/p/${r.token}`) && r.email.includes(p.arquivos[0].sha256));
});
test('upload que falha nao grava pedido', async () => {
  const s = loja();
  let n = 0;
  s.upload = async () => { if (++n === 2) throw new Error('rede'); };
  await assert.rejects(novoPedido({ ...dados, arquivos: [arq, arq] }, s, 'u'));
  assert.equal(s.m.size, 0);
});
test('entrada invalida nao envia nada', async () => {
  const s = loja();
  const grande = join(dir, 'g.bin');
  writeFileSync(grande, '');
  truncateSync(grande, 1024 ** 3 + 1);
  for (const o of [{ arquivos: [join(dir, 'nao')] }, { arquivos: [grande] }, { arquivos: [] },
    { arquivos: [arq], email: 'x@' }, { arquivos: [arq], transacao: '' }])
    await assert.rejects(novoPedido({ ...dados, ...o }, s, 'u'));
  assert.equal(s.enviados.length, 0);
});
test('comprovante traz pedido, hashes e eventos', async () => {
  const s = loja();
  const { token } = await novoPedido({ ...dados, arquivos: [arq] }, s, 'u');
  s.m.set(`eventos/${token}/2.json`, JSON.stringify({ quando: '2026-12-19T15:00:00.000Z', tipos: ['aceitou', 'baixou'], ip: '203.0.113.9', pais: 'BR', navegador: 'UA', arquivo: 'a.zip' }));
  const html = await comprovante(token, s);
  for (const t of ['O&#39;Brien &lt;x&gt;', 'TX9', 'c@ex.com', 'ba7816bf', '203.0.113.9', '2026-12-19T15:00:00.000Z', '12:00:00', 'download started', 'automated email scanners'])
    assert.ok(html.includes(t), t);
  await assert.rejects(comprovante('nao-existe', s));
});
test('nome com # ? % nao quebra o endereco do arquivo', async () => {
  const s = loja();
  const local = join(dir, 'v#2 100%.zip');
  writeFileSync(local, 'abc');
  const { token } = await novoPedido({ ...dados, arquivos: [local] }, s, 'u');
  assert.equal(s.enviados[0], `arquivos/${token}/1/v_2_100_.zip`);
});
test('pathname no Blob e so ASCII; nome original preservado', async () => {
  const s = loja();
  const local = join(dir, 'animação final ✓.zip');
  writeFileSync(local, 'abc');
  const { token } = await novoPedido({ ...dados, arquivos: [local] }, s, 'u');
  assert.equal(s.enviados[0], `arquivos/${token}/1/animacao_final__.zip`);
  assert.equal(JSON.parse(s.m.get(`pedidos/${token}.json`)).arquivos[0].nome, 'animação final ✓.zip');
});
const baixou = (s, token) => s.m.set(`eventos/${token}/1.json`, JSON.stringify({ quando: '2026-12-19T15:00:00.000Z', tipos: ['aceitou', 'baixou'] }));
test('apagar remove so os arquivos; pedido e registros ficam', async () => {
  const s = loja();
  const { token } = await novoPedido({ ...dados, arquivos: [arq, arq] }, s, 'u');
  baixou(s, token);
  await apagar(token, s);
  assert.deepEqual(s.apagados, [`arquivos/${token}/1/a.zip`, `arquivos/${token}/2/a.zip`]);
  assert.ok(JSON.parse(s.m.get(`pedidos/${token}.json`)).apagado);
  assert.ok(s.m.has(`eventos/${token}/1.json`));
  assert.ok((await comprovante(token, s)).includes('Files removed from the server'));
});
test('apagar recusa pedido nao baixado, salvo --forcar', async () => {
  const s = loja();
  const { token } = await novoPedido({ ...dados, arquivos: [arq] }, s, 'u');
  await assert.rejects(apagar(token, s), /--forcar/);
  assert.equal(s.apagados.length, 0);
  await apagar(token, s, { forcar: true });
  assert.equal(s.apagados.length, 1);
});
test('listar mostra tamanho ocupado e se foi baixado', async () => {
  const s = loja();
  const { token } = await novoPedido({ ...dados, arquivos: [arq] }, s, 'u');
  const [antes] = await listar(s);
  assert.deepEqual([antes.token, antes.bytes, antes.baixado], [token, 3, false]);
  baixou(s, token);
  await apagar(token, s);
  const [depois] = await listar(s);
  assert.deepEqual([depois.bytes, depois.baixado], [0, true]);
});
test('pedido grava os termos e o e-mail os leva ao cliente', async () => {
  const s = loja();
  const r = await novoPedido({ ...dados, arquivos: [arq], resumo: { revisoesMax: 3 } }, s, 'u');
  const { termos } = JSON.parse(s.m.get(`pedidos/${r.token}.json`));
  for (const t of ['Upfront payment is non-refundable.', 'No refunds after delivery of the final files.', 'Revisions included: 3.']) assert.ok(termos.includes(t) && r.email.includes(t), t);
});
