import { esc, quando } from '../api/_lib/entrega.mjs';
import { segundos, valorFinal, pendente } from './dados.mjs';

export function recibo(p, { horas, vendedor = {} } = {}) {
  const $ = n => `${p.moeda} ${n.toFixed(2)}`;
  const s = segundos(p);
  const pag = (nome, valor, tx, data) => `<tr><td>${nome}</td><td>${$(valor)}</td><td>${data ? `Pago / Paid ${esc(data)}` : 'Pendente / Pending'}</td><td>${esc(tx)}</td></tr>`;
  const entregas = p.entregas.map(e => `<h3>${e.tipo === 'final' ? 'Entrega final / Final delivery' : 'Prévia / Preview'} · ${esc(quando(e.data))}</h3><ul>${e.arquivos.map(a => `<li>${esc(a.nome)} (${a.tamanho} bytes)<br>SHA-256 <code>${esc(a.sha256)}</code></li>`).join('')}</ul>`).join('');
  return `<!doctype html><meta charset="utf-8"><title>Recibo #${p.id} ${esc(p.cliente)}</title><style>body{font:14px/1.5 system-ui;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#111;background:#fff}h1{margin:0}table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #ccc;padding:6px 4px}code{word-break:break-all;font-size:12px}small{color:#555}</style>
<h1>NeruDev</h1><p>${[vendedor.nome, vendedor.contato, vendedor.documento].filter(Boolean).map(esc).join(' · ')}</p><p>Recibo de serviço / Service receipt #${p.id}<br><small>Este documento não é documento fiscal. / This is not a tax invoice.</small></p>
<p><strong>${esc(p.cliente)}</strong> ${esc(p.email)}<br>Pedido / Order: ${esc(p.titulo)} ${esc(p.tipo)}<br>Aberto / Opened: ${esc(p.criado.slice(0, 10))}${p.prazo ? ` · Prazo / Due: ${esc(p.prazo)}` : ''}</p>
<h2>Escopo / Scope</h2><p style="white-space:pre-wrap">${esc(p.descricao)}</p>
<h2>Pagamentos / Payments</h2><table>${pag('Sinal / Upfront', p.sinalValor, p.sinalTransacao, p.sinalPagoEm)}${pag('Final', valorFinal(p), p.finalTransacao, p.finalPagoEm)}<tr><td><strong>Total</strong></td><td><strong>${$(p.total)}</strong></td><td colspan="2">Em aberto / Outstanding: ${$(pendente(p))}</td></tr></table>
${horas ? `<p>Tempo trabalhado / Time worked: ${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}min · Revisões / Revisions: ${p.revisoes}</p>` : ''}
<h2>Entregas / Deliveries</h2>${entregas || '<p>Nenhuma ainda / None yet</p>'}`;
}
