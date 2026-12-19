import { timingSafeEqual } from 'node:crypto';
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
  .replace(/&#60;/g, '&lt;').replace(/&#62;/g, '&gt;');
export const quando = iso => `${iso} (UTC) · ${new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (Brasília)`;
// 43 = links antigos.
export const TOKEN = /^(?:[\w-]{22}|[\w-]{43})$/;
const ROBO = /bot\b|bot\/|crawler|spider|facebookexternalhit|whatsapp|slack-imgproxy|preview/i;
const SITE = 'https://nerudev.vercel.app';

const TERMOS = [
  'Recebi acesso aos arquivos deste pedido. Sei que meu IP, navegador e a data de acesso são registrados e podem ser usados como prova de entrega.',
  'I received access to the files of this order. I understand that my IP address, browser and access time are recorded and may be used as proof of delivery.',
];
const OG = `<meta property="og:type" content="website"><meta property="og:title" content="NeruDev · sua entrega / your delivery"><meta property="og:description" content="Arquivos do seu pedido / Your order files"><meta property="og:image" content="${SITE}/assets/og-banner.png"><meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#1A1714">`;
const CSS = `:root{color-scheme:dark;--paper:oklch(12.5% .008 55);--card:oklch(16% .009 55);--ink:oklch(92% .012 78);--ink2:oklch(80% .012 75);--rule:oklch(29% .01 55);--accent:oklch(73% .15 58)}
*{box-sizing:border-box}body{margin:0;padding:40px 20px 64px;background:var(--paper);color:var(--ink);font:300 16px/1.55 Barlow,system-ui,sans-serif}main{max-width:40rem;margin:0 auto}
.marca{color:var(--accent);font-weight:400;letter-spacing:.18em;text-transform:uppercase;font-size:.8125rem}h1,h2{font-family:"Sofia Sans Extra Condensed",sans-serif;font-weight:400;line-height:1.05;margin:8px 0}h1{font-size:clamp(2.5rem,9vw,3.75rem)}h2{font-size:1.75rem}
.card{background:var(--card);border:1px solid var(--rule);padding:20px;margin:16px 0}.card strong{font-weight:400;font-size:1.125rem;word-break:break-all}small{color:var(--ink2)}code{word-break:break-all;font-size:.75rem}ul{padding-left:18px}
label{display:flex;gap:10px;margin:16px 0;align-items:center}input[type=checkbox]{width:18px;height:18px;accent-color:var(--accent)}button{width:100%;padding:14px;border:0;background:var(--accent);color:var(--paper);font:400 1.125rem Barlow,sans-serif;cursor:pointer}button:hover,button:focus-visible{filter:brightness(1.12);outline:2px solid var(--ink);outline-offset:2px}details{color:var(--ink2);font-size:.75rem}`;
const resposta = (status, corpo) => new Response(
  `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>NeruDev · Entrega / Delivery</title>${OG}<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sofia+Sans+Extra+Condensed:wght@400&family=Barlow:wght@300;400&display=swap"><style>${CSS}</style><main><div class="marca">NeruDev</div>${corpo}</main>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
function ficha(r) {
  if (!r) return '';
  const linha = (nome, v, pago) => `<li>${nome}: ${esc(r.moeda)} ${Number(v).toFixed(2)} · ${pago ? 'pago / paid' : 'pendente / pending'}</li>`;
  return `<h2>${esc(r.titulo)}</h2><p>${r.tipo === 'final' ? 'Entrega final / Final delivery' : 'Prévia / Preview'} · situação na data desta entrega / status on the delivery date</p><ul>${linha('Sinal / Upfront', r.sinal, r.sinalPago)}${linha('Final', r.final, r.finalPago)}</ul>`;
}
const nada = () => resposta(404, '<p>Pedido não encontrado. / Order not found.</p>');

export async function entrega(request, loja) {
  const url = new URL(request.url);
  const [, rota, doCaminho, chaveDoCaminho] = url.pathname.match(/^\/([pc])\/([^/]+)(?:\/([^/]+))?/) ?? [];
  const token = url.searchParams.get('token') ?? doCaminho;
  const chave = url.searchParams.get('chave') ?? (rota === 'c' ? chaveDoCaminho ?? '' : null);
  if (!TOKEN.test(token ?? '')) return nada();
  const bruto = await loja.get(`pedidos/${token}.json`);
  if (!bruto) return nada();
  const pedido = JSON.parse(bruto);
  if (request.method === 'HEAD') return new Response(null, { headers: { 'cache-control': 'no-store' } });
  // Comprovante: quem abre é o vendedor ou o PayPal, nunca registra evento.
  if (chave !== null) {
    if (request.method !== 'GET' || !confere(chave, pedido.chave)) return nada();
    return new Response(await comprovante(token, loja), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  }
  // Robô de prévia de link (Discord etc.) não é o cliente: só o cartão, sem dados e sem registro.
  if (request.method === 'GET' && ROBO.test(request.headers.get('user-agent') ?? '')) return resposta(200, '<h1>Entrega / Delivery</h1>');

  const registrar = (tipos, extra) => {
    const agora = new Date().toISOString();
    return loja.put(`eventos/${token}/${agora.replace(/:/g, '-')}-${crypto.randomUUID()}.json`, JSON.stringify({
      quando: agora, tipos, ...extra,
      ip: request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? '',
      pais: request.headers.get('x-vercel-ip-country') ?? '',
      navegador: request.headers.get('user-agent') ?? '',
    }));
  };

  if (request.method === 'POST') {
    if (pedido.apagado) return resposta(410, '<p>Arquivos removidos. Fale com o vendedor. / Files removed. Contact the seller.</p>');
    const form = await request.formData();
    const i = String(form.get('arquivo') ?? '');
    const arquivo = /^\d+$/.test(i) ? pedido.arquivos[i] : undefined;
    if (!arquivo) return nada();
    if (form.get('aceito') !== 'sim') return resposta(400, '<p>Marque o aceite para baixar. / Accept the terms to download.</p>');
    const destino = await loja.sign(arquivo.caminho);
    // O registro vem antes da entrega: sem prova, sem arquivo.
    await registrar(['aceitou', 'baixou'], { arquivo: arquivo.nome, sha256: arquivo.sha256 });
    return new Response(null, { status: 303, headers: { location: destino, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  }

  // shortcut: cada abertura gasta 1 operação de escrita do Blob (2.000/mês no Hobby); agrupar se chegar perto.
  await registrar(['abriu']);
  if (pedido.apagado) return resposta(200, '<h1>Entrega / Delivery</h1><p>Arquivos removidos. Fale com o vendedor.<br>Files removed. Contact the seller.</p>');
  const itens = pedido.arquivos.map((a, i) => `<form class="card" method="post" action="/p/${token}"><strong>${esc(a.nome)}</strong><br><small>${(a.tamanho / 1048576).toFixed(2)} MB</small><input type="hidden" name="arquivo" value="${i}">
<label><input type="checkbox" name="aceito" value="sim" required> Li e aceito os termos / I accept the terms</label><button>Baixar / Download</button><details><summary>SHA-256</summary><code>${esc(a.sha256)}</code></details></form>`).join('');
  return resposta(200, `<h1>Seus arquivos / Your files</h1><p>Pedido de ${esc(pedido.cliente)} · <small>PayPal ${esc(pedido.transacao)}</small></p>${itens}${ficha(pedido.resumo)}<p><small>${TERMOS[0]}</small></p><p lang="en"><small>${TERMOS[1]}</small></p>`);
}

const confere = (dada, certa) => !!certa && dada.length === certa.length && timingSafeEqual(Buffer.from(dada), Buffer.from(certa));

export async function comprovante(token, loja) {
  const bruto = TOKEN.test(token ?? '') && await loja.get(`pedidos/${token}.json`);
  if (!bruto) throw new Error(`Pedido não encontrado: ${token}`);
  const p = JSON.parse(bruto);
  const v = p.vendedor ?? {}, r = p.resumo;
  const eventos = await eventosDe(token, loja);
  const NOMES = { abriu: 'abriu a página / opened', aceitou: 'aceitou os termos / accepted terms', baixou: 'download iniciado / download started' };
  const linhas = eventos.map(e => `<tr><td>${esc(quando(e.quando))}</td><td>${e.tipos.map(t => NOMES[t]).join('; ')} ${esc(e.arquivo)}</td><td>${esc(e.ip)} ${esc(e.pais)}</td><td>${esc(e.navegador)}</td></tr>`).join('');
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Comprovante ${esc(p.transacao)}</title><style>body{font:13px system-ui;margin:1.5rem}td,th{border:1px solid #999;padding:4px;vertical-align:top}table{border-collapse:collapse;display:block;overflow-x:auto}code{word-break:break-all}</style>
<h1>Comprovante de entrega digital / Proof of digital delivery</h1>
<p>Vendedor / Seller: ${['NeruDev', v.nome !== 'NeruDev' && v.nome, v.contato].filter(Boolean).map(esc).join(' · ')}</p>
<p>Cliente / Buyer: ${esc(p.cliente)} &lt;${esc(p.email)}&gt;<br>PayPal transaction: ${esc(p.transacao)}<br>Pedido criado / Order created: ${esc(quando(p.criado))}</p>
${r ? `<h2>${esc(r.titulo)}</h2><p>${r.tipo === 'final' ? 'Entrega final / Final delivery' : 'Prévia / Preview'}. Pagamentos na data da entrega / Payments on the delivery date: Sinal / Upfront ${esc(r.moeda)} ${Number(r.sinal).toFixed(2)} (${r.sinalPago ? 'pago / paid' : 'pendente / pending'}); Final ${esc(r.moeda)} ${Number(r.final).toFixed(2)} (${r.finalPago ? 'pago / paid' : 'pendente / pending'})</p>` : ''}
<h2>Arquivos / Files</h2><ul>${p.arquivos.map(a => `<li>${esc(a.nome)}, ${a.tamanho} bytes, SHA-256 <code>${esc(a.sha256)}</code></li>`).join('')}</ul>
${p.apagado ? `<p>Arquivos removidos do servidor em / Files removed from the server on ${esc(quando(p.apagado))}</p>` : ''}
<h2>Registro de acesso / Access log</h2><table><tr><th>Data / Time</th><th>Evento / Event</th><th>IP</th><th>Navegador / Browser</th></tr>${linhas || '<tr><td colspan="4">Nenhum acesso registrado / No access recorded</td></tr>'}</table>
<p>Observação: aberturas podem incluir verificadores automáticos de e-mail; "download iniciado" exige o clique no botão após o aceite.<br>Note: openings may include automated email scanners; "download started" requires pressing the button after accepting.</p>`;
}

export async function eventosDe(token, loja) {
  const caminhos = (await loja.list(`eventos/${token}/`)).sort();
  return Promise.all(caminhos.map(async c => JSON.parse(await loja.get(c))));
}
