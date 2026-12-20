import { esc, quando, politica } from '../api/_lib/entrega.mjs';
import { segundos, valorFinal, pendente } from './dados.mjs';

export function recibo(p, { horas, vendedor = {} } = {}) {
  const $ = n => `${p.moeda} ${n.toFixed(2)}`;
  const s = segundos(p);
  const pag = (nome, valor, tx, data) => `<tr><td>${nome}</td><td>${$(valor)}</td><td>${data ? `Paid ${esc(data)}` : 'Pending'}</td><td>${esc(tx)}</td></tr>`;
  const entregas = p.entregas.map(e => `<h3>${e.tipo === 'final' ? 'Final delivery' : 'Preview'} · ${esc(quando(e.data))}</h3><ul>${e.arquivos.map(a => `<li>${esc(a.nome)} (${a.tamanho} bytes)<br>SHA-256 <code>${esc(a.sha256)}</code></li>`).join('')}</ul>`).join('');
  return `<!doctype html><meta charset="utf-8"><title>Receipt #${p.id} ${esc(p.cliente)}</title><style>body{font:14px/1.5 system-ui;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#111;background:#fff}h1{margin:0}table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #ccc;padding:6px 4px}code{word-break:break-all;font-size:12px}small{color:#555}</style>
<h1>NeruDev</h1><p>${[vendedor.nome, vendedor.contato, vendedor.documento].filter(Boolean).map(esc).join(' · ')}</p><p>Service receipt #${p.id}<br><small>This is not a tax invoice.</small></p>
<p><strong>${esc(p.cliente)}</strong> ${esc(p.email)}<br>Order: <span style="white-space:pre-line">${esc(p.titulo)}</span>${p.tipo ? ` · ${esc(p.tipo.replace('Animação', 'Animation').replace('Modelagem', 'Modeling'))}` : ''}<br>Opened: ${esc(p.criado.slice(0, 10))}${p.prazo ? ` · Due: ${esc(p.prazo)}` : ''}</p>
<h2>Scope</h2><p style="white-space:pre-wrap">${esc(p.descricao)}</p>
<h2>Payments</h2><table>${pag('Upfront', p.sinalValor, p.sinalTransacao, p.sinalPagoEm)}${pag('Final', valorFinal(p), p.finalTransacao, p.finalPagoEm)}<tr><td><strong>Total</strong></td><td><strong>${$(p.total)}</strong></td><td colspan="2">Outstanding: ${$(pendente(p))}</td></tr></table>
${horas ? `<p>Time worked: ${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}min · Revisions: ${p.revisoes}</p>` : ''}
<h2>Terms</h2><ul>${politica(p.revisoesMax).slice(0, -1).map(t => `<li>${t}</li>`).join('')}</ul>
<h2>Deliveries</h2>${entregas || '<p>None yet</p>'}`;
}
