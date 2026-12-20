// Provas juntadas pelo vendedor. Ficam só no PC: conversas do cliente não vão para a internet.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { esc, quando, comprovante } from '../api/_lib/entrega.mjs';
import { recibo } from './recibo.mjs';

export const CATEGORIAS = { pedido: 'Order request', atendimento: 'Communication', pagamento: 'Payment', aprovacao: 'Preview approval', entrega: 'Delivery', confirmacao: 'Buyer confirmation', uso: 'Buyer using the work' };
export const IMAGENS = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

export const caminhoDe = (dir, pedido, prova) => join(dir, 'provas', String(pedido.id), `${prova.id}-${prova.arquivo.nome}`);

function campos({ categoria, descricao, data, link, texto }, temArquivo) {
  if (!Object.hasOwn(CATEGORIAS, categoria)) throw new Error('Escolha a categoria.');
  const c = { categoria, descricao: String(descricao ?? '').trim(), data: String(data ?? '').trim(), link: String(link ?? '').trim(), texto: String(texto ?? '').trim() };
  if (c.data && !/^\d{4}-\d{2}-\d{2}$/.test(c.data)) throw new Error('Data inválida.');
  if (c.link && !/^https?:\/\//i.test(c.link)) throw new Error('O link precisa começar com http.');
  if (!temArquivo && !c.texto && !c.link) throw new Error('Junte um arquivo, um texto ou um link.');
  return c;
}

// A data de inclusão e o arquivo não mudam; a edição fica registrada no dossiê.
export const editarProva = (prova, corpo) => Object.assign(prova, campos(corpo, !!prova.arquivo), { editada: new Date().toISOString() });

export async function criarProva(dir, tmp, pedidoId, corpo) {
  const { ref } = corpo;
  const prova = { id: randomUUID(), ...campos(corpo, !!ref), adicionada: new Date().toISOString() };
  if (ref) {
    if (!/^[0-9a-f-]{36}$/.test(ref)) throw new Error('Arquivo inválido.');
    const [nome] = readdirSync(join(tmp, ref)), origem = join(tmp, ref, nome);
    const h = createHash('sha256');
    for await (const pedaco of createReadStream(origem)) h.update(pedaco);
    prova.arquivo = { nome, tamanho: statSync(origem).size, sha256: h.digest('hex') };
    mkdirSync(join(dir, 'provas', String(pedidoId)), { recursive: true });
    renameSync(origem, caminhoDe(dir, { id: pedidoId }, prova));
  }
  return prova;
}

export function descartar(dir, pedido, prova) {
  if (!prova.arquivo) return;
  mkdirSync(join(dir, 'provas', 'lixeira'), { recursive: true });
  renameSync(caminhoDe(dir, pedido, prova), join(dir, 'provas', 'lixeira', `${prova.id}-${prova.arquivo.nome}`));
}

// Tira o cabeçalho e o estilo de um documento nosso para embutir o conteúdo.
const corpo = html => html.slice(html.indexOf('</style>') + '</style>'.length);

export async function dossie(dir, p, vendedor, loja) {
  const dia = i => i.data || i.adicionada.slice(0, 10);
  const itens = [...(p.provas ?? [])].sort((a, b) => dia(a).localeCompare(dia(b)) || a.adicionada.localeCompare(b.adicionada)).map((i, n) => {
    const tipo = i.arquivo && IMAGENS[extname(i.arquivo.nome).toLowerCase()];
    return `<article><h3>${n + 1}. ${CATEGORIAS[i.categoria]} · ${esc(dia(i))}</h3>${i.descricao ? `<p>${esc(i.descricao)}</p>` : ''}${i.texto ? `<blockquote>${esc(i.texto)}</blockquote>` : ''}${i.link ? `<p>Source: ${esc(i.link)}</p>` : ''}${i.arquivo ? `<p>File: ${esc(i.arquivo.nome)} (${i.arquivo.tamanho} bytes)<br>SHA-256 <code>${i.arquivo.sha256}</code></p>` : ''}${tipo ? `<img alt="" src="data:${tipo};base64,${readFileSync(caminhoDe(dir, p, i)).toString('base64')}">` : ''}<p><small>Added to this file on ${esc(quando(i.adicionada))}${i.editada ? `<br>Last edited on ${esc(quando(i.editada))}` : ''}</small></p></article>`;
  }).join('');
  const acessos = await Promise.all(p.entregas.map(async e => {
    try { return corpo(await comprovante(e.token, loja)); }
    catch (erro) { return `<p><strong>ACCESS LOG NOT LOADED for delivery ${esc(e.data)}: ${esc(erro.message)}</strong></p>`; }
  }));
  return `<!doctype html><meta charset="utf-8"><title>Evidence #${p.id} ${esc(p.cliente)}</title><style>body{font:13px/1.5 system-ui;max-width:52rem;margin:1.5rem auto;padding:0 1rem;color:#111;background:#fff}article{border-top:1px solid #999;break-inside:avoid}img{max-width:100%;max-height:22cm}blockquote{white-space:pre-wrap;border-left:3px solid #999;margin:0;padding-left:10px}code{word-break:break-all}td,th{border:1px solid #999;padding:4px;vertical-align:top}table{border-collapse:collapse;width:100%}section{break-before:page}</style>
<h1>Evidence file, order #${p.id}</h1><p>Buyer: ${esc(p.cliente)} &lt;${esc(p.email)}&gt;<br>Order: <span style="white-space:pre-line">${esc(p.titulo)}</span><br>PayPal transactions: ${esc([p.sinalTransacao, p.finalTransacao].filter(Boolean).join(', '))}</p>
<h2>Evidence collected by the seller</h2>${itens || '<p>None.</p>'}
${acessos.map(a => `<section>${a}</section>`).join('')}
<section>${corpo(recibo(p, { vendedor }))}</section>`;
}
