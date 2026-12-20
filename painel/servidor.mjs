// Painel local: node painel/servidor.mjs  (só atende este computador)
import http from 'node:http';
import { exec } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { novoPedido, comprovante, apagar } from '../cli/pedido.mjs';
import { abrir, novo, atualizar, achar, cronometro, ajustar, segundos, valorFinal, pendente } from './dados.mjs';
import { recibo } from './recibo.mjs';
import { criarProva, editarProva, descartar, dossie, caminhoDe, IMAGENS } from './provas.mjs';

const HTML = fileURLToPath(new URL('index.html', import.meta.url));

export function criar({ dir, loja, url }) {
  const banco = abrir(dir);
  const tmp = join(dir, 'tmp');
  mkdirSync(tmp, { recursive: true });

  const vista = p => ({ ...p, segundos: segundos(p), correndo: p.sessoes.some(s => !s.fim), valorFinal: valorFinal(p), pendente: pendente(p) });
  // Sem await entre ler e salvar: duas requisições não se atropelam.
  const mudar = fn => { const e = banco.ler(); const p = fn(e); banco.salvar(e); return vista(p); };
  const json = async req => { let t = ''; for await (const c of req) { t += c; if (t.length > 1e5) throw new Error('Pedido grande demais.'); } return JSON.parse(t || '{}'); };

  async function entregar(id, { tipo, refs, forcar }) {
    const p = achar(banco.ler(), id);
    if (!['previa', 'final'].includes(tipo)) throw new Error('Tipo de entrega inválido.');
    if (tipo === 'final' && p.total <= 0 && !forcar) throw new Error('Defina o valor total antes da entrega final.');
    if (tipo === 'final' && pendente(p) > 0 && !forcar) throw new Error(`PAGAMENTO_PENDENTE: faltam ${p.moeda} ${pendente(p).toFixed(2)}.`);
    const transacao = tipo === 'final' ? p.finalTransacao || p.sinalTransacao : p.sinalTransacao || p.finalTransacao;
    if (!transacao) throw new Error('Preencha o ID da transação do PayPal.');
    const pastas = (refs ?? []).map(r => { if (!/^[0-9a-f-]{36}$/.test(r)) throw new Error('Arquivo inválido.'); return join(tmp, r); });
    const arquivos = pastas.map(d => join(d, readdirSync(d)[0]));
    const resumo = { titulo: p.titulo, tipo, moeda: p.moeda, total: p.total, sinal: p.sinalValor, sinalPago: !!p.sinalPagoEm, final: valorFinal(p), finalPago: !!p.finalPagoEm,
      escopo: p.descricao, sinalTx: p.sinalTransacao, sinalData: p.sinalPagoEm, finalTx: p.finalTransacao, finalData: p.finalPagoEm, aprovacao: p.aprovacao, revisoesMax: p.revisoesMax };
    const { nome, contato } = banco.ler().vendedor ?? {};
    const r = await novoPedido({ arquivos, cliente: p.cliente, email: p.email, transacao, resumo, vendedor: { nome, contato }, discord: p.discord }, loja, url);
    const pedido = mudar(e => {
      const atual = achar(e, id);
      atual.entregas.push({ token: r.token, prova: r.prova, tipo, transacao, data: new Date().toISOString(), arquivos: r.arquivos.map(({ nome, tamanho, sha256 }) => ({ nome, tamanho, sha256 })) });
      if (atual.status !== 'cancelado') atual.status = tipo === 'final' ? 'entregue' : 'previa';
      return atual;
    });
    for (const d of pastas) rmSync(d, { recursive: true, force: true });
    return { email: r.email, link: `${url}/p/${r.token}`, pedido };
  }

  const dona = (id, token) => {
    const e = achar(banco.ler(), id).entregas.find(e => e.token === token);
    if (!e) throw new Error('Entrega não encontrada.');
    return e;
  };

  const provaDe = (p, id) => {
    const i = (p.provas ?? []).find(i => i.id === id);
    if (!i) throw new Error('Prova não encontrada.');
    return i;
  };

  return http.createServer(async (req, res) => {
    const enviar = (status, corpo, tipo = 'application/json') => res.writeHead(status, { 'content-type': `${tipo}; charset=utf-8`, 'cache-control': 'no-store' }).end(tipo === 'application/json' ? JSON.stringify(corpo) : corpo);
    try {
      // Só localhost: barra páginas de fora (DNS rebinding e CSRF).
      if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '') || (req.method !== 'GET' && req.headers['x-painel'] !== '1')) return enviar(403, { erro: 'Negado.' });
      const u = new URL(req.url, 'http://localhost');
      const [a, b, c, d] = u.pathname.split('/').filter(Boolean);
      if (req.method === 'GET') {
        if (!a) return enviar(200, readFileSync(HTML, 'utf8'), 'text/html');
        if (a === 'api' && b === 'estado') { const e = banco.ler(); return enviar(200, { pedidos: e.pedidos.map(vista), vendedor: e.vendedor ?? {}, url }); }
        if (a === 'recibo') { const e = banco.ler(); return enviar(200, recibo(achar(e, b), { horas: u.searchParams.get('horas') === '1', vendedor: e.vendedor }), 'text/html'); }
        if (a === 'dossie') { const e = banco.ler(); return enviar(200, await dossie(dir, achar(e, b), e.vendedor, loja), 'text/html'); }
        if (a === 'prova') {
          const p = achar(banco.ler(), b), i = provaDe(p, c);
          if (!i.arquivo) throw new Error('Essa prova não tem arquivo.');
          // Só imagem abre no navegador; o resto é baixado, para nada rodar na origem do painel.
          const tipo = IMAGENS[extname(i.arquivo.nome).toLowerCase()];
          return res.writeHead(200, { 'content-type': tipo ?? 'application/octet-stream', 'content-disposition': tipo ? 'inline' : 'attachment', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' }).end(readFileSync(caminhoDe(dir, p, i)));
        }
        if (a === 'comprovante') return enviar(200, await comprovante(dona(b, c).token, loja), 'text/html');
      }
      if (req.method === 'POST' && a === 'api') {
        if (b === 'upload') {
          const ref = randomUUID(), pasta = join(tmp, ref);
          mkdirSync(pasta);
          await pipeline(req, createWriteStream(join(pasta, basename(u.searchParams.get('nome') || 'arquivo'))));
          return enviar(200, { ref });
        }
        if (b === 'vendedor') {
          const corpo = await json(req), e = banco.ler();
          e.vendedor = Object.fromEntries(['nome', 'contato', 'documento'].map(k => [k, String(corpo[k] ?? '').trim()]));
          banco.salvar(e);
          return enviar(200, e.vendedor);
        }
        if (b === 'pedido') {
          const corpo = await json(req);
          if (!c) return enviar(200, mudar(e => novo(e, corpo)));
          if (!d) return enviar(200, mudar(e => atualizar(achar(e, c), corpo)));
          if (d === 'timer') return enviar(200, mudar(e => cronometro(e, c, corpo.acao)));
          if (d === 'ajuste') return enviar(200, mudar(e => ajustar(achar(e, c), corpo.minutos)));
          if (d === 'entregar') return enviar(200, await entregar(c, corpo));
          if (d === 'prova') {
            const { id } = achar(banco.ler(), c);
            const prova = await criarProva(dir, tmp, id, corpo);
            return enviar(200, mudar(e => { const p = achar(e, c); (p.provas ??= []).push(prova); return p; }));
          }
          if (d === 'prova-editar') return enviar(200, mudar(e => { const p = achar(e, c); editarProva(provaDe(p, corpo.prova), corpo); return p; }));
          if (d === 'prova-remover') return enviar(200, mudar(e => {
            const p = achar(e, c), i = provaDe(p, corpo.prova);
            descartar(dir, p, i);
            p.provas = p.provas.filter(x => x !== i);
            return p;
          }));
          if (d === 'apagar') {
            const { token } = dona(c, corpo.token);
            mkdirSync(join(dir, 'comprovantes'), { recursive: true });
            writeFileSync(join(dir, 'comprovantes', `${token}.html`), await comprovante(token, loja));
            await apagar(token, loja, corpo);
            return enviar(200, mudar(e => { const p = achar(e, c); p.entregas.find(x => x.token === token).apagado = new Date().toISOString(); return p; }));
          }
        }
      }
      enviar(404, { erro: 'Não encontrado.' });
    } catch (e) {
      enviar(400, { erro: /No blob credentials/.test(e.message) ? 'Falta o arquivo .env com BLOB_READ_WRITE_TOKEN (veja o README).' : e.message });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.env.ENTREGA_DIR ?? join(homedir(), 'Documents', 'Jobs', 'entrega-comprovada');
  if (existsSync(join(dir, '.env'))) process.loadEnvFile(join(dir, '.env'));
  const { loja } = await import('../api/_lib/blob.mjs');
  criar({ dir, loja, url: process.env.ENTREGA_URL ?? 'https://nerudev.vercel.app' })
    .listen(4590, '127.0.0.1', () => {
      console.log('Painel em http://localhost:4590  (feche esta janela para desligar)');
      // Abre o navegador só depois de o painel estar no ar.
      if (process.argv.includes('--abrir')) exec('start "" http://localhost:4590');
    });
}
