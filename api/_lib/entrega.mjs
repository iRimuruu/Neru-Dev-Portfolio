import { createHash, timingSafeEqual } from 'node:crypto';
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
  .replace(/&#60;/g, '&lt;').replace(/&#62;/g, '&gt;');
export const quando = iso => `${iso} (UTC) · ${new Date(iso).toLocaleString('en-GB', { timeZone: 'America/Sao_Paulo' })} (Brazil, GMT-3)`;
// 43 = links antigos.
export const TOKEN = /^(?:[\w-]{22}|[\w-]{43})$/;
const ROBO = /bot\b|bot\/|crawler|spider|facebookexternalhit|whatsapp|slack-imgproxy|preview/i;
const SITE = 'https://nerudev.vercel.app';

const REGISTRO = 'I received access to the files of this order. I understand that my name, e-mail, Discord username, IP address, browser and access time are recorded and may be used as proof of delivery.';
// Regras do vendedor. Cada pedido grava a sua cópia: o comprovante mostra o texto que o cliente viu.
export const politica = revisoes => ['Upfront payment is non-refundable.', 'No refunds after delivery of the final files.', ...(revisoes >= 0 ? [`Revisions included: ${revisoes}.`] : []), REGISTRO];
const termosDe = pedido => pedido.termos ?? [REGISTRO];
const OG = `<meta property="og:type" content="website"><meta property="og:title" content="NeruDev · your delivery"><meta property="og:description" content="Your order files"><meta property="og:image" content="${SITE}/assets/og-banner.png"><meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#1A1714">`;
const CSS = `:root{color-scheme:dark;--paper:oklch(12.5% .008 55);--card:oklch(16% .009 55);--ink:oklch(92% .012 78);--ink2:oklch(80% .012 75);--rule:oklch(29% .01 55);--accent:oklch(73% .15 58)}
*{box-sizing:border-box}body{margin:0;padding:40px 20px 64px;background:var(--paper);color:var(--ink);font:300 16px/1.55 Barlow,system-ui,sans-serif}main{max-width:40rem;margin:0 auto}
.marca{color:var(--accent);font-weight:400;letter-spacing:.18em;text-transform:uppercase;font-size:.8125rem}h1,h2{font-family:"Sofia Sans Extra Condensed",sans-serif;font-weight:400;line-height:1.05;margin:8px 0}h1{font-size:clamp(2.5rem,9vw,3.75rem)}h2{font-size:1.75rem}
.card{background:var(--card);border:1px solid var(--rule);padding:20px;margin:16px 0}.card strong{font-weight:400;font-size:1.125rem;word-break:break-all}small{color:var(--ink2)}code{word-break:break-all;font-size:.75rem}ul{padding-left:18px}
label{display:flex;gap:10px;margin:16px 0;align-items:center}label.campo{display:block}input:not([type=checkbox]):not([type=hidden]){display:block;width:100%;margin-top:4px;padding:10px;background:var(--paper);color:var(--ink);border:1px solid var(--rule);font:inherit}input[type=checkbox]{width:18px;height:18px;accent-color:var(--accent)}button{width:100%;padding:14px;border:0;background:var(--accent);color:var(--paper);font:400 1.125rem Barlow,sans-serif;cursor:pointer}button:hover,button:focus-visible{filter:brightness(1.12);outline:2px solid var(--ink);outline-offset:2px}details{color:var(--ink2);font-size:.75rem}`;
// Sem script, sem moldura. O blob entra em form-action porque o download é um redirecionamento do formulário.
const CABECALHOS = {
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; form-action 'self' https://*.blob.vercel-storage.com; frame-ancestors 'none'; base-uri 'none'",
};
const resposta = (status, corpo) => new Response(
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>NeruDev · Delivery</title>${OG}<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sofia+Sans+Extra+Condensed:wght@400&family=Barlow:wght@300;400&display=swap"><style>${CSS}</style><main><div class="marca">NeruDev</div>${corpo}</main>`,
  { status, headers: CABECALHOS });
function ficha(r) {
  if (!r) return '';
  return `<h2 style="white-space:pre-line">${esc(r.titulo)}</h2><p>${r.tipo === 'final' ? 'Final delivery' : 'Preview'} · status on the delivery date</p>${r.escopo ? `<p style="white-space:pre-wrap">${esc(r.escopo)}</p>` : ''}<ul>${pagamento('Upfront', r, r.sinal, r.sinalPago, r.sinalTx, r.sinalData)}${pagamento('Final', r, r.final, r.finalPago, r.finalTx, r.finalData)}<li>Total: ${esc(r.moeda)} ${(Number(r.sinal) + Number(r.final)).toFixed(2)}</li></ul>`;
}
const nada = () => resposta(404, '<p>Order not found.</p>');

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
    return new Response(await comprovante(token, loja), { headers: CABECALHOS });
  }
  // Robô de prévia de link (Discord etc.) não é o cliente: só o cartão, sem dados e sem registro.
  if (request.method === 'GET' && ROBO.test(request.headers.get('user-agent') ?? '')) return resposta(200, '<h1>Delivery</h1>');

  const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? '';
  // Com nome fixo, o evento é gravado uma vez só: repetir o pedido não gasta a cota de escrita do Blob.
  const registrar = async (tipos, extra, unico) => {
    const agora = new Date().toISOString();
    const caminho = `eventos/${token}/${unico ?? `${agora.replace(/:/g, '-')}-${crypto.randomUUID()}`}.json`;
    if (unico && await loja.get(caminho)) return;
    await loja.put(caminho, JSON.stringify({
      quando: agora, tipos, ...extra,
      ip,
      pais: request.headers.get('x-vercel-ip-country') ?? '',
      navegador: request.headers.get('user-agent') ?? '',
    }));
  };

  if (request.method === 'POST') {
    if (pedido.apagado) return resposta(410, '<p>Files removed. Contact the seller.</p>');
    const form = await request.formData().catch(() => null);
    if (!form) return resposta(400, '<p>Invalid request.</p>');
    if (form.get('confirmar') === 'sim') {
      if (!(await eventosDe(token, loja)).some(e => e.tipos.includes('baixou'))) return resposta(400, '<p>Download the files first, then confirm.</p>');
      await registrar(['confirmou'], {}, 'confirmou');
      return resposta(200, '<h1>Thank you</h1><p>Your confirmation was recorded.</p>');
    }
    const i = String(form.get('arquivo') ?? '');
    const arquivo = /^\d+$/.test(i) ? pedido.arquivos[i] : undefined;
    if (!arquivo) return nada();
    if (form.get('aceito') !== 'sim') return resposta(400, '<p>Accept the terms to download.</p>');
    const nome = String(form.get('nome') ?? '').trim().slice(0, 100), email = String(form.get('email') ?? '').trim().slice(0, 200);
    if (!nome || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return resposta(400, '<p>Enter your name and PayPal e-mail to download.</p>');
    const discord = String(form.get('discord') ?? '').trim().slice(0, 100);
    if (pedido.discord && !discord) return resposta(400, '<p>Enter your Discord username to download.</p>');
    const destino = await loja.sign(arquivo.caminho);
    // O registro vem antes da entrega: sem prova, sem arquivo.
    await registrar(['aceitou', 'baixou'], { arquivo: arquivo.nome, sha256: arquivo.sha256, nome, email, emailConfere: email.toLowerCase() === String(pedido.email).toLowerCase(), ...(discord && { discord, discordConfere: pedido.discord ? usuario(discord) === usuario(pedido.discord) : null }) });
    return new Response(null, { status: 303, headers: { location: destino, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  }

  // shortcut: cada abertura gasta 1 operação de escrita do Blob (2.000/mês no Hobby); agrupar se chegar perto.
  // Uma abertura por IP por hora.
  await registrar(['abriu'], {}, `${new Date().toISOString().slice(0, 13)}-abriu-${createHash('sha256').update(ip).digest('hex').slice(0, 16)}`);
  if (pedido.apagado) return resposta(200, '<h1>Delivery</h1><p>Files removed. Contact the seller.</p>');
  const itens = pedido.arquivos.map((a, i) => `<form class="card" method="post" action="/p/${token}"><strong>${esc(a.nome)}</strong><br><small>${(a.tamanho / 1048576).toFixed(2)} MB</small><input type="hidden" name="arquivo" value="${i}">
<label class="campo">Full name (as on your PayPal)<input name="nome" autocomplete="name" maxlength="100" required></label><label class="campo">E-mail of your PayPal account<input type="email" name="email" autocomplete="email" maxlength="200" required></label><label class="campo">Discord username<input name="discord" maxlength="100"${pedido.discord ? ' required' : ''}></label><label><input type="checkbox" name="aceito" value="sim" required> I accept the terms</label><button>Download</button><details><summary>SHA-256</summary><code>${esc(a.sha256)}</code></details></form>`).join('');
  return resposta(200, `<h1>Your files</h1><p>Order for ${esc(pedido.cliente)} · <small>PayPal ${esc(pedido.transacao)}</small></p><h2>Terms</h2><ul>${termosDe(pedido).map(t => `<li>${esc(t)}</li>`).join('')}</ul>${itens}<form class="card" method="post" action="/p/${token}"><input type="hidden" name="confirmar" value="sim"><p>After downloading and opening the files:</p><button>I received the files and they work</button></form>${ficha(pedido.resumo)}`);
}

const usuario = s => String(s).trim().replace(/^@/, '').toLowerCase();
const confere = (dada, certa) => !!certa && dada.length === certa.length && timingSafeEqual(Buffer.from(dada), Buffer.from(certa));

export async function comprovante(token, loja) {
  const bruto = TOKEN.test(token ?? '') && await loja.get(`pedidos/${token}.json`);
  if (!bruto) throw new Error(`Pedido não encontrado: ${token}`);
  const p = JSON.parse(bruto);
  const v = p.vendedor ?? {}, r = p.resumo;
  const eventos = await eventosDe(token, loja);
  const NOMES = { abriu: 'opened the page', aceitou: 'accepted the terms', baixou: 'download started', confirmou: 'confirmed the files were received and work' };
  const linhas = eventos.map(e => `<tr><td>${esc(quando(e.quando))}</td><td>${e.tipos.map(t => NOMES[t]).join('; ')} ${esc(e.arquivo)}${e.nome ? `<br>Typed by the buyer: ${esc(e.nome)}, ${esc(e.email)} (${e.emailConfere ? 'matches the order e-mail' : 'differs from the order e-mail'})` : ''}${e.discord ? `<br>Discord: ${esc(e.discord)}${e.discordConfere === null ? '' : ` (${e.discordConfere ? 'matches' : 'differs from'} the order)`}` : ''}</td><td>${esc(e.ip)} ${esc(e.pais)}</td><td>${esc(e.navegador)}</td></tr>`).join('');
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Proof of delivery ${esc(p.transacao)}</title><style>body{font:13px system-ui;margin:1.5rem}td,th{border:1px solid #999;padding:4px;vertical-align:top}table{border-collapse:collapse;display:block;overflow-x:auto}code{word-break:break-all}</style>
<h1>Proof of digital delivery</h1>
<p>Seller: ${['NeruDev', v.nome !== 'NeruDev' && v.nome, v.contato].filter(Boolean).map(esc).join(' · ')}</p>
<p>Buyer: ${esc(p.cliente)} &lt;${esc(p.email)}&gt;<br>PayPal transaction: ${esc(p.transacao)}<br>Order created: ${esc(quando(p.criado))}</p>
${r ? `<h2 style="white-space:pre-line">${esc(r.titulo)}</h2><p>${r.tipo === 'final' ? 'Final delivery' : 'Preview'}</p>${r.escopo ? `<h3>Scope</h3><p style="white-space:pre-wrap">${esc(r.escopo)}</p>` : ''}<h3>Payments on the delivery date</h3><ul>${pagamento('Upfront', r, r.sinal, r.sinalPago, r.sinalTx, r.sinalData)}${pagamento('Final', r, r.final, r.finalPago, r.finalTx, r.finalData)}</ul>${r.aprovacao ? `<h3>Preview approval (recorded by the seller)</h3><p style="white-space:pre-wrap">${esc(r.aprovacao)}</p>` : ''}` : ''}
<h2>Terms shown to the buyer</h2><ul>${termosDe(p).map(t => `<li>${esc(t)}</li>`).join('')}</ul>
<h2>Files</h2><ul>${p.arquivos.map(a => `<li>${esc(a.nome)}, ${a.tamanho} bytes, SHA-256 <code>${esc(a.sha256)}</code></li>`).join('')}</ul>
${p.apagado ? `<p>Files removed from the server on ${esc(quando(p.apagado))}</p>` : ''}
<h2>Access log</h2><table><tr><th>Time</th><th>Event</th><th>IP</th><th>Browser</th></tr>${linhas || '<tr><td colspan="4">No access recorded</td></tr>'}</table>
<p>Note: openings may include automated email scanners; "download started" requires pressing the button after accepting.</p>`;
}

const pagamento = (nome, r, valor, pago, tx, data) => `<li>${nome}: ${esc(r.moeda)} ${Number(valor).toFixed(2)} (${pago ? 'paid' : 'pending'})${data ? ` on ${esc(data)}` : ''}${tx ? `, PayPal ${esc(tx)}` : ''}</li>`;

export async function eventosDe(token, loja) {
  const caminhos = (await loja.list(`eventos/${token}/`)).sort();
  const eventos = await Promise.all(caminhos.map(async c => JSON.parse(await loja.get(c))));
  return eventos.sort((a, b) => a.quando.localeCompare(b.quando));
}
