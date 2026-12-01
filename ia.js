// ---------- asistente (Claude) ----------
// Chat con foto o texto: estima lo que comiste y te propone cargarlo en Comida con un toque.
// La clave de la API queda solo en este teléfono (localStorage). Va directo a la API de Anthropic.

const IA_SDK = 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.9.0/+esm';
const IA_MODELO = 'claude-opus-5-5';
// IA_KEY, iaClave e IA_ICON_FOTO están en app.js (se usan al arrancar)
const IA_CHAT = `${KEY}.chat`;

let iaMsgs = [];
try { iaMsgs = JSON.parse(localStorage.getItem(IA_CHAT)) || []; } catch (e) { iaMsgs = []; }
let iaFoto = null; // { data (base64), url (para la vista previa) }
let iaPensando = false;
let iaCliente = null;
let iaMod = null;

function iaGuardar() {
  // las fotos no se guardan: solo el texto, y los últimos 40 mensajes
  const liviano = iaMsgs.slice(-40).map(({ foto, ...m }) => ({ ...m, conFoto: m.conFoto || !!foto }));
  try { localStorage.setItem(IA_CHAT, JSON.stringify(liviano)); } catch (e) { /* lleno */ }
}

async function iaClient() {
  if (!iaMod) iaMod = await import(IA_SDK);
  if (!iaCliente) {
    const Anthropic = iaMod.default;
    // Es tu clave, en tu teléfono: por eso se permite llamar desde el navegador.
    iaCliente = new Anthropic({ apiKey: iaClave(), dangerouslyAllowBrowser: true });
  }
  return iaCliente;
}

// Achica la foto antes de mandarla (más rápida y más barata).
function iaAchicar(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const max = 1280;
      const r = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * r);
      cv.height = Math.round(img.height * r);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      const url = cv.toDataURL('image/jpeg', 0.82);
      URL.revokeObjectURL(img.src);
      resolve({ data: url.split(',')[1], url });
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

const IA_FORMATO = {
  type: 'json_schema',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['respuesta', 'items'],
    properties: {
      respuesta: { type: 'string', description: 'Lo que le decís a Nico, corto y en castellano rioplatense.' },
      items: {
        type: 'array',
        description: 'Alimentos para cargar. Vacío si no hay nada para cargar.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['alimento_id', 'nombre', 'porcion', 'cantidad', 'prot_porcion', 'kcal_porcion', 'momento'],
          properties: {
            alimento_id: { type: 'string', description: 'id de la lista de alimentos si coincide; "" si es nuevo.' },
            nombre: { type: 'string' },
            porcion: { type: 'string', description: 'Qué es una porción, ej. "100 g" o "1 unidad".' },
            cantidad: { type: 'number', description: 'Cuántas porciones comió (puede ser 0.5, 1.5…).' },
            prot_porcion: { type: 'number', description: 'Proteína en gramos de UNA porción.' },
            kcal_porcion: { type: 'number', description: 'Calorías de UNA porción.' },
            momento: { type: 'string', enum: ['desayuno', 'almuerzo', 'pre', 'cena', 'extras'] },
          },
        },
      },
    },
  },
};

function iaSistema() {
  const fISO = iso(hoy());
  const d = hoy();
  const E = estado(fISO);
  const m = E.b.macros;
  const { prot, kcal } = totales(fISO);
  const lista = (DB.comida[fISO] || []).filter((e) => ALI[e.id]).map((e) => {
    const v = valE(e);
    return `- ${e.m}: ${ALI[e.id].nombre} × ${e.c} (${Math.round(v.p)} g prot, ${Math.round(v.k)} kcal)`;
  }).join('\n') || '- (nada cargado todavía)';
  const catalogo = todosAli().map((a) => `${a.id} | ${a.nombre} | ${a.porcion} | ${a.prot} g | ${a.kcal} kcal`).join('\n');
  const N = P.nutricion;
  return `Sos el asistente de comida de Entreno, la app de entrenamiento y nutrición de Nico (hombre, ~75 kg, Argentina).
Hablale en castellano rioplatense, de vos, corto y directo, como un amigo que sabe de nutrición. Sin sermones.

Objetivo: ${N.objetivo}
Bloque actual: ${E.b.etiqueta}${m ? ` · ${m.kcal} kcal, ${m.prot} g proteína, ~${m.grasa} g grasa, ~${m.carbs} g carbos por día` : ` · ${N.mantenimiento}`}.
Hoy es ${DIAS[d.getDay()]} ${fISO}. Sesión de hoy: ${titulo(claveDe(d))}. Son las ${new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}.
Cargado hoy (${prot} g proteína de ${metaProt(fISO)}, ${kcal} kcal):
${lista}

Cómo trabajás:
- Si te manda una foto o te cuenta qué comió, identificá cada alimento, estimá la cantidad y devolvelo en "items" para que él lo confirme con un toque. En "respuesta" resumí en 1–3 líneas qué viste y el total aproximado de proteína y kcal; si algo es dudoso (aceite, salsa, tamaño), decí qué supusiste.
- Usá un alimento de la lista (su id exacto, y sus valores por porción) cuando coincida razonablemente; si no, alimento_id "" y estimá vos los valores por porción.
- Momento: usá el que diga él; si no, deducilo de la hora (antes de las 11 desayuno, 11–16 almuerzo, 16–19:30 pre, después cena; alcohol, snacks y salidas en extras).
- Si pregunta otra cosa (qué comer para llegar a la proteína, ideas de cena, dudas del plan), respondé y dejá "items" vacío.
- No repitas en "items" lo que ya está cargado hoy salvo que diga que comió otra vez.
- Las estimaciones por foto son aproximadas: no inventes precisión.

Lista de alimentos (id | nombre | porción | proteína | kcal por porción):
${catalogo}`;
}

function iaHistorial() {
  // últimos 12 mensajes; la foto solo va en el último (las viejas ya no están)
  const ult = iaMsgs.filter((m) => !m.error).slice(-12);
  const out = [];
  ult.forEach((m, i) => {
    let content;
    if (m.rol === 'ia') {
      const extra = m.items?.length ? `\n[Propuse cargar: ${m.items.map((x) => `${x.nombre} × ${x.cantidad}`).join(', ')}${m.estado === 'cargado' ? ' — lo cargó' : m.estado === 'descartado' ? ' — lo descartó' : ''}]` : '';
      content = [{ type: 'text', text: (m.texto || '…') + extra }];
    } else {
      content = [];
      if (m.foto && i === ult.length - 1) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: m.foto } });
      content.push({ type: 'text', text: m.texto || (m.foto ? '¿Qué hay en esta foto? Cargalo.' : '[mandé una foto]') });
    }
    const role = m.rol === 'ia' ? 'assistant' : 'user';
    const prev = out[out.length - 1];
    if (prev?.role === role) prev.content.push(...content); // dos seguidos del mismo: se juntan
    else out.push({ role, content });
  });
  while (out[0]?.role === 'assistant') out.shift();
  return out;
}

async function iaEnviar() {
  if (iaPensando) return;
  const ta = $('#ia-txt');
  const texto = (ta?.value || '').trim();
  if (!texto && !iaFoto) return;
  iaMsgs.push({ rol: 'yo', texto, foto: iaFoto?.data, url: iaFoto?.url, t: Date.now() });
  iaFoto = null;
  iaPensando = true;
  render('chat', true);
  iaAbajo();
  try {
    const client = await iaClient();
    const r = await client.beta.messages.create({
      model: IA_MODELO,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: IA_FORMATO },
      system: iaSistema(),
      messages: iaHistorial(),
    });
    if (r.stop_reason === 'refusal') {
      iaMsgs.push({ rol: 'ia', texto: 'No puedo ayudarte con eso.', t: Date.now() });
    } else {
      const txt = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      let out;
      try { out = JSON.parse(txt); } catch (e) { out = { respuesta: txt || 'No entendí, ¿me lo repetís?', items: [] }; }
      // si eligió un alimento de la lista, se muestran los valores de la lista (que son los que se cargan)
      const items = (out.items || []).filter((x) => x.cantidad > 0).map((x) => {
        const a = x.alimento_id && ALI[x.alimento_id];
        return a ? { ...x, nombre: a.nombre, porcion: a.porcion, prot_porcion: a.prot, kcal_porcion: a.kcal } : { ...x, alimento_id: '' };
      });
      iaMsgs.push({ rol: 'ia', texto: out.respuesta, items, t: Date.now() });
    }
  } catch (err) {
    iaMsgs.push({ rol: 'ia', error: true, texto: iaError(err), t: Date.now() });
  }
  iaPensando = false;
  // la foto ya se usó: no se vuelve a mandar
  iaMsgs.forEach((m) => { if (m.foto) { m.conFoto = true; delete m.foto; } });
  iaGuardar();
  if (tab === 'chat') { render('chat', true); iaAbajo(); }
}

function iaError(err) {
  const M = iaMod || {};
  if (M.AuthenticationError && err instanceof M.AuthenticationError) return 'La clave no funciona. Revisala en Cuerpo → ⚙︎ → Asistente.';
  if (M.PermissionDeniedError && err instanceof M.PermissionDeniedError) return 'La clave no tiene permiso para usar el modelo.';
  if (M.RateLimitError && err instanceof M.RateLimitError) return 'Muchos mensajes seguidos. Esperá un minuto y probá de nuevo.';
  if (M.APIError && err instanceof M.APIError) {
    if (/credit|balance|billing/i.test(err.message || '')) return 'Te quedaste sin crédito en la cuenta de Anthropic. Cargá saldo en console.anthropic.com → Billing.';
    if (err.status >= 500) return 'El servicio está con problemas. Probá en un rato.';
    return `No pude responder (${err.status || 'error'}).`;
  }
  if (!navigator.onLine) return 'Sin conexión.';
  return 'No pude conectarme. Probá de nuevo.';
}

function iaCargar(i) {
  const m = iaMsgs[i];
  if (!m?.items?.length || m.estado) return;
  const f = iso(hoy());
  m.items.forEach((x, j) => {
    let id = x.alimento_id && ALI[x.alimento_id] ? x.alimento_id : null;
    if (!id) {
      // ¿ya lo creó antes con el mismo nombre?
      const igual = DB.misAli.find((a) => sinTildes(a.nombre) === sinTildes(x.nombre) && a.porcion === x.porcion);
      if (igual) id = igual.id;
      else {
        id = `u-${Date.now()}-${j}`;
        DB.misAli.push({ id, nombre: x.nombre, porcion: x.porcion || '1 porción', cat: 'Mis alimentos', prot: Math.round(x.prot_porcion * 10) / 10, kcal: Math.round(x.kcal_porcion) });
      }
    }
    (DB.comida[f] ||= []).push({ id, c: Math.round(x.cantidad * 100) / 100, m: x.momento || 'extras', t: Date.now() });
  });
  armarALI();
  m.estado = 'cargado';
  save();
  iaGuardar();
  const { prot } = totales(f);
  render('chat', true);
  toast(`Cargado · llevás ${prot} de ${metaProt(f)} g de proteína`);
}

function iaAbajo() {
  requestAnimationFrame(() => window.scrollTo(0, document.body.scrollHeight));
}

const IA_ICON_ENVIAR = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5.5 11.5L12 5l6.5 6.5"/></svg>';
const MOM_N = () => Object.fromEntries(P.momentos.map((x) => [x.id, x.nombre]));

function vistaChat() {
  let h = `<header class="cab-det"><button type="button" class="ico" data-tab="nutri" aria-label="Volver">${ICON_ATRAS}</button><h1>Asistente</h1>${iaMsgs.length ? '<button type="button" class="link chico ia-borrar" data-ia="borrar">Borrar</button>' : '<span></span>'}</header>`;

  if (!iaClave()) {
    h += `<section class="c ia-conf">
      <b>Conectá el asistente</b>
      <p class="meta">Usa Claude, la IA de Anthropic. Se paga por uso (centavos por foto), con crédito que cargás en tu cuenta.</p>
      <ol class="ia-pasos">
        <li>Entrá a <b>console.anthropic.com</b> y creá una cuenta.</li>
        <li>En <b>Billing</b>, cargá crédito (con 5 dólares tenés para meses).</li>
        <li>En <b>API keys</b>, tocá <b>Create key</b>, ponele "Entreno" y copiala.</li>
        <li>Pegala acá abajo.</li>
      </ol>
      <label class="cn ancho"><span>Clave de Anthropic</span><input id="ia-clave" type="password" autocomplete="off" placeholder="sk-ant-…"></label>
      <button type="button" class="secund confirmar" data-ia="conectar">Conectar</button>
    </section>`;
    return h;
  }

  h += '<div class="ia-lista">';
  if (!iaMsgs.length) {
    h += `<div class="ia-vacio"><p>Mandame una <b>foto del plato</b> o contame qué comiste y lo cargo por vos.</p>
      <div class="ia-sug">${['Desayuné 3 huevos, 2 tostadas y café con leche', '¿Qué ceno para llegar a la proteína?', 'Comí una hamburguesa con papas afuera'].map((s) => `<button type="button" class="secund chico" data-ia-sug="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>`;
  }
  const momN = MOM_N();
  iaMsgs.forEach((m, i) => {
    if (m.rol === 'yo') {
      h += `<div class="ia-m yo">${m.url ? `<img src="${m.url}" alt="Foto">` : m.conFoto ? '<span class="ia-foto-ya">📷 Foto</span>' : ''}${m.texto ? `<p>${esc(m.texto)}</p>` : ''}</div>`;
      return;
    }
    h += `<div class="ia-m ia${m.error ? ' err' : ''}"><p>${esc(m.texto).replace(/\n/g, '<br>')}</p>`;
    if (m.items?.length) {
      const tp = m.items.reduce((a, x) => a + x.prot_porcion * x.cantidad, 0);
      const tk = m.items.reduce((a, x) => a + x.kcal_porcion * x.cantidad, 0);
      h += `<div class="ia-prop${m.estado ? ` ${m.estado}` : ''}">${m.items.map((x) => `<div class="ia-it"><span><b>${esc(x.nombre)}</b><small>${fmtC(x.cantidad)} × ${esc(x.porcion)} · ${esc(momN[x.momento] || x.momento)}</small></span><span class="v">${fmt(x.prot_porcion * x.cantidad, 0)} g · ${Math.round(x.kcal_porcion * x.cantidad)}</span></div>`).join('')}
        <div class="ia-tot"><span>Total</span><span>${fmt(tp, 0)} g prot · ${Math.round(tk)} kcal</span></div>
        ${m.estado === 'cargado' ? '<p class="ia-ok">✓ Cargado en Comida</p>' : m.estado === 'descartado' ? '<p class="mut chico">Descartado</p>' : `<div class="dos"><button type="button" class="secund" data-ia-desc="${i}">Descartar</button><button type="button" class="secund confirmar" data-ia-cargar="${i}">Cargar</button></div>`}
      </div>`;
    }
    h += '</div>';
  });
  if (iaPensando) h += '<div class="ia-m ia pensando"><span></span><span></span><span></span></div>';
  h += '</div>';

  h += `<div class="ia-comp">
    ${iaFoto ? `<div class="ia-prev"><img src="${iaFoto.url}" alt="Foto a mandar"><button type="button" class="x" data-ia="sin-foto" aria-label="Quitar foto">×</button></div>` : ''}
    <div class="ia-fila">
      <label class="ia-btn" aria-label="Sacar o elegir foto">${IA_ICON_FOTO}<input type="file" id="ia-foto" accept="image/*" hidden></label>
      <textarea id="ia-txt" rows="1" placeholder="${iaFoto ? 'Agregá un detalle (opcional)' : 'Contame qué comiste…'}"></textarea>
      <button type="button" class="ia-btn enviar" data-ia="enviar" aria-label="Enviar"${iaPensando ? ' disabled' : ''}>${IA_ICON_ENVIAR}</button>
    </div>
  </div>`;
  return h;
}
VISTAS.chat = vistaChat;

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('button');
  if (!el) return;
  const a = el.dataset.ia;
  if (a === 'enviar') return iaEnviar();
  if (a === 'sin-foto') { iaFoto = null; return render('chat', true); }
  if (a === 'borrar') { iaMsgs = []; iaGuardar(); return render('chat'); }
  if (a === 'conectar') {
    const v = ($('#ia-clave')?.value || '').trim();
    if (!/^sk-ant-/.test(v)) return toast('La clave empieza con sk-ant-');
    try { localStorage.setItem(IA_KEY, v); } catch (e) { /* nada */ }
    iaCliente = null;
    toast('Asistente conectado');
    return render(tab, true);
  }
  if (a === 'desconectar') {
    try { localStorage.removeItem(IA_KEY); } catch (e) { /* nada */ }
    iaCliente = null;
    toast('Asistente desconectado');
    return render(tab, true);
  }
  if (el.dataset.iaSug) { const ta = $('#ia-txt'); ta.value = el.dataset.iaSug; return iaEnviar(); }
  if (el.dataset.iaCargar != null) return iaCargar(+el.dataset.iaCargar);
  if (el.dataset.iaDesc != null) { const m = iaMsgs[+el.dataset.iaDesc]; if (m) m.estado = 'descartado'; iaGuardar(); return render('chat', true); }
});

document.addEventListener('change', async (ev) => {
  if (ev.target.id !== 'ia-foto' || !ev.target.files[0]) return;
  try {
    iaFoto = await iaAchicar(ev.target.files[0]);
    const txt = $('#ia-txt')?.value || '';
    render('chat', true);
    const ta = $('#ia-txt');
    if (ta) ta.value = txt;
    iaAbajo();
  } catch (e) { toast('No pude leer la foto'); }
});

// el cuadro de texto crece con lo que escribís
document.addEventListener('input', (ev) => {
  if (ev.target.id !== 'ia-txt') return;
  const ta = ev.target;
  ta.style.height = 'auto';
  ta.style.height = `${Math.min(140, ta.scrollHeight)}px`;
});
