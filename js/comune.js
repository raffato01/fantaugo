// Funzioni condivise da sito e pagina admin.
'use strict';

const CHIAVE_TOKEN = 'fantaugo_token';
let token = localStorage.getItem(CHIAVE_TOKEN);

function impostaToken(t) {
  token = t;
  if (t) localStorage.setItem(CHIAVE_TOKEN, t);
  else localStorage.removeItem(CHIAVE_TOKEN);
}

async function chiama(funzione, parametri = {}) {
  const { url, chiave } = window.FANTA_CONFIG;
  if (!url) throw new Error('Il sito non è ancora collegato al database.');
  let risposta;
  try {
    risposta = await fetch(`${url}/rest/v1/rpc/${funzione}`, {
      method: 'POST',
      headers: { apikey: chiave, 'Content-Type': 'application/json' },
      body: JSON.stringify(parametri),
    });
  } catch {
    throw new Error('Connessione assente. Controlla internet e riprova.');
  }
  const testo = await risposta.text();
  let dati = null;
  try { dati = testo ? JSON.parse(testo) : null; } catch { /* risposta non JSON */ }
  if (!risposta.ok) {
    const messaggio = dati?.message || 'Qualcosa non ha funzionato. Riprova.';
    const errore = new Error(messaggio);
    errore.sessione = messaggio === 'SESSIONE_SCADUTA';
    throw errore;
  }
  return dati;
}

const conToken = (funzione, parametri = {}) => chiama(funzione, { p_token: token, ...parametri });

// Crea elementi senza innerHTML: i nomi scritti dai giocatori restano testo.
function h(tag, attributi = {}, ...figli) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attributi || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...figli.flat(Infinity).filter((f) => f !== null && f !== undefined && f !== false));
  return el;
}

function avviso(testo, errore = false) {
  const box = document.getElementById('avviso');
  box.textContent = testo;
  box.className = errore ? 'visibile errore' : 'visibile';
  clearTimeout(avviso.timer);
  avviso.timer = setTimeout(() => { box.className = ''; }, errore ? 6000 : 3000);
}

const segno = (n) => (n > 0 ? `+${n}` : String(n));
const plurale = (n, uno, tanti) => `${n} ${n === 1 ? uno : tanti}`;

function moduloAccesso(dopo) {
  const utente = h('input', { id: 'utente', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true });
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const bottone = h('button', { class: 'principale' }, 'Entra');
  return h('form', {
    class: 'accesso',
    onsubmit: async (e) => {
      e.preventDefault();
      bottone.disabled = true;
      try {
        const r = await chiama('accedi', { p_username: utente.value, p_password: password.value });
        if (r.errore) throw new Error(r.errore);
        impostaToken(r.token);
        await dopo(r);
      } catch (err) {
        avviso(err.message, true);
      } finally {
        bottone.disabled = false;
      }
    },
  },
  h('label', { for: 'utente' }, 'Nome utente'), utente,
  h('label', { for: 'password' }, 'Password'), password,
  bottone);
}

function tabellaClassifica(classifica, azioni, moltiplicatore, mioId) {
  const perId = new Map(azioni.map((a) => [a.id, a]));
  if (!classifica.length) return h('p', { class: 'vuoto' }, 'Nessuna squadra iscritta.');
  return h('ol', { class: 'classifica' }, classifica.map((r) => h('li', { class: r.utente === mioId ? 'mia' : null },
    h('details', {},
      h('summary', {},
        h('span', { class: 'posto' }, r.posizione),
        h('span', { class: 'chi' }, h('strong', {}, r.squadra), h('small', {}, r.giocatore)),
        h('span', { class: 'punti' }, r.punti)),
      h('ul', { class: 'rosa' }, r.scelte.azioni.map((id) => {
        const a = perId.get(id);
        const jolly = id === r.scelte.jolly && moltiplicatore > 1;
        return h('li', { class: a.fatta ? null : 'mancata' },
          h('span', {}, a.nome, jolly ? h('em', {}, ` jolly ×${moltiplicatore}`) : null),
          h('b', {}, a.fatta ? segno(a.punti * (jolly ? moltiplicatore : 1)) : 'non fatta'));
      }))))));
}

// "costa 20 ughi" per chi si paga, "ti dà 10 ughi" per chi regala ughi.
const prezzo = (costo) => (costo < 0 ? `ti dà ${plurale(-costo, 'ugo', 'ughi')}` : `costa ${plurale(costo, 'ugo', 'ughi')}`);
