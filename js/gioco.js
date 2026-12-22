'use strict';

const pagina = document.getElementById('pagina');
let dati = null;
let bozza = null; // squadra che il giocatore sta componendo

async function esci() {
  try { await conToken('esci'); } catch { /* si esce comunque */ }
  impostaToken(null);
  dati = null;
  bozza = null;
  mostra();
}

async function carica() {
  dati = await conToken('stato');
  bozza = {
    nome: dati.squadra?.nome || '',
    azioni: new Set(dati.squadra?.azioni || []),
    jolly: dati.squadra?.jolly ?? null,
  };
  mostra();
}

function gestisci(err) {
  if (err.sessione) {
    impostaToken(null);
    dati = null;
    mostra();
    avviso('Sessione scaduta: entra di nuovo.', true);
  } else avviso(err.message, true);
}

function mostra() {
  document.getElementById('esci').hidden = !dati;
  if (!dati) {
    pagina.replaceChildren(
      h('p', { class: 'invito' }, 'Scommetti su cosa farà Ugo alla messa di Natale: compra le azioni e aspetta la classifica.'),
      moduloAccesso(async (r) => {
        if (r.admin) location.href = 'admin.html';
        else await carica();
      }));
    return;
  }
  const viste = { aperte: vistaScelta, chiuse: vistaAttesa, pubblicata: vistaFinale };
  pagina.replaceChildren(...viste[dati.config.fase]().flat().filter(Boolean));
}

const scelte = () => dati.azioni.filter((a) => bozza.azioni.has(a.id));
// Vero finche' manca il malus obbligatorio.
const mancaMalus = () => dati.azioni.some((a) => a.punti < 0) && !scelte().some((a) => a.punti < 0);
const speso = () => scelte().reduce((s, a) => s + a.costo, 0);

// Il palco: un riflettore per ogni azione che si puo' ancora scegliere.
function palco(modificabile) {
  const prese = scelte();
  const conJolly = dati.config.moltiplicatore > 1;
  const vuoti = modificabile ? Math.max(0, dati.config.dimensione - prese.length) : 0;
  return h('div', { class: 'palco' },
    prese.map((a) => {
      const jolly = conJolly && a.id === bozza.jolly;
      const classe = jolly ? 'posto-palco acceso jolly' : 'posto-palco acceso';
      const dentro = [h('span', { class: 'faro' }, jolly ? 'J' : ''), h('span', { class: 'nome' }, a.nome)];
      if (!modificabile || !conJolly) return h('div', { class: classe }, dentro);
      return h('button', {
        class: classe,
        type: 'button',
        'aria-pressed': String(jolly),
        'aria-label': `${a.nome}: ${jolly ? 'jolly' : 'scegli come jolly'}`,
        onclick: () => { bozza.jolly = a.id; mostra(); },
      }, dentro);
    }),
    Array.from({ length: vuoti }, () => h('div', { class: 'posto-palco' },
      h('span', { class: 'faro' }), h('span', { class: 'nome' }, 'libero'))));
}

async function salva(e) {
  const bottone = e.currentTarget;
  if (!bozza.nome.trim()) {
    avviso('Dai un nome alla squadra.', true);
    document.getElementById('nome-squadra').focus();
    return;
  }
  bottone.disabled = true;
  try {
    dati.squadra = await conToken('salva_squadra', {
      p_nome: bozza.nome, p_azioni: [...bozza.azioni], p_jolly: bozza.jolly,
    });
    avviso('Squadra salvata. Puoi cambiarla finché le iscrizioni sono aperte.');
  } catch (err) {
    gestisci(err);
  }
  bottone.disabled = false;
}

function elencoScelta(titolo, nota, azioni, resto, posti) {
  if (!azioni.length) return null;
  return [
    h('h3', {}, titolo),
    h('p', { class: 'nota' }, nota),
    h('ul', { class: 'azioni-scelta' }, azioni.map((a) => {
      const presa = bozza.azioni.has(a.id);
      return h('li', {}, h('button', {
        type: 'button',
        class: presa ? 'preso' : null,
        'aria-pressed': String(presa),
        disabled: !presa && (posti <= 0 || a.costo > resto),
        onclick: () => {
          if (presa) {
            bozza.azioni.delete(a.id);
            if (bozza.jolly === a.id) bozza.jolly = null;
          } else bozza.azioni.add(a.id);
          mostra();
        },
      }, h('span', { class: 'chi' }, h('strong', {}, a.nome), h('small', {}, `costa ${plurale(a.costo, 'ugo', 'ughi')}`)),
      h('span', { class: a.punti > 0 ? 'costo su' : 'costo giu' }, h('b', {}, segno(a.punti)))));
    })),
  ];
}

function vistaScelta() {
  const { budget, dimensione, moltiplicatore } = dati.config;
  const resto = budget - speso();
  const posti = dimensione - bozza.azioni.size;
  const manca = mancaMalus();
  const jollyOk = moltiplicatore === 1 || bozza.azioni.has(bozza.jolly);
  let stato = posti > 0 ? `Pronta, puoi aggiungerne ancora ${posti}` : 'Pronta da salvare';
  if (!bozza.azioni.size) stato = 'Scegli la prima azione';
  else if (posti < 0) stato = `Togli ${plurale(-posti, 'azione', 'azioni')}`;
  else if (resto < 0) stato = `Hai speso ${plurale(-resto, 'ugo', 'ughi')} di troppo`;
  else if (manca) stato = posti > 0 ? 'Ti manca un malus' : 'Ti manca un malus: togli un bonus';
  else if (!jollyOk) stato = "Tocca un'azione sul palco per farla jolly";

  return [
    h('h2', {}, `Ciao ${dati.io.nome}`),
    h('p', {}, `Cosa farà Ugo alla messa di Natale? Scegli fino a ${plurale(dimensione, 'azione', 'azioni')} con ${plurale(budget, 'ugo', 'ughi')}: se le fa davvero, prendi i loro punti.`),
    dati.azioni.some((a) => a.punti < 0) && h('p', {}, 'Almeno una deve essere un malus: cerca quello che Ugo non farà.'),
    moltiplicatore > 1 && h('p', {}, `L'azione jolly vale ×${moltiplicatore}, anche se è un malus.`),
    palco(true),
    h('label', { for: 'nome-squadra' }, 'Nome della squadra'),
    h('input', {
      id: 'nome-squadra', maxlength: 40, value: bozza.nome, placeholder: 'Es. Gli Ughi Volanti',
      oninput: (e) => { bozza.nome = e.target.value; },
    }),
    !dati.azioni.length && h('p', { class: 'vuoto' }, 'Le azioni non sono ancora state inserite. Torna più tardi.'),
    elencoScelta('Bonus', 'Se Ugo li fa, guadagni punti.', dati.azioni.filter((a) => a.punti > 0), resto, manca ? posti - 1 : posti),
    elencoScelta('Malus', 'Prendine almeno uno. Se Ugo lo fa, perdi punti.', dati.azioni.filter((a) => a.punti < 0), resto, posti),
    h('div', { class: 'barra' },
      h('div', {}, h('b', {}, plurale(resto, 'ugo', 'ughi')), h('small', { role: 'status' }, stato)),
      h('button', {
        class: 'principale', type: 'button', disabled: !bozza.azioni.size || posti < 0 || resto < 0 || manca || !jollyOk, onclick: salva,
      }, 'Salva squadra')),
  ].flat();
}

function vistaAttesa() {
  return [
    h('h2', {}, 'Le squadre sono chiuse'),
    h('p', {}, 'Tieni d\'occhio Ugo: la classifica compare qui quando viene pubblicata.'),
    dati.squadra
      ? [h('h3', {}, dati.squadra.nome), palco(false)]
      : h('p', { class: 'vuoto' }, 'Non hai salvato una squadra in tempo.'),
  ];
}

function vistaFinale() {
  const mia = dati.classifica.find((r) => r.utente === dati.io.id);
  const fatte = dati.azioni.filter((a) => a.fatta);
  return [
    h('h2', {}, 'Classifica finale'),
    mia && h('p', { class: 'mio-posto' }, h('b', {}, `${mia.posizione}º`), ` posto con ${plurale(mia.punti, 'punto', 'punti')}`),
    tabellaClassifica(dati.classifica, dati.azioni, dati.config.moltiplicatore, dati.io.id),
    h('h3', {}, 'Cosa ha fatto Ugo'),
    fatte.length
      ? h('ul', { class: 'rosa' }, fatte.map((a) => h('li', {}, h('span', {}, a.nome),
        h('b', { class: a.punti > 0 ? 'su' : 'giu' }, segno(a.punti)))))
      : h('p', { class: 'vuoto' }, 'Nessuna delle azioni in elenco.'),
  ];
}

// Controlla ogni 20 secondi se la fase e' cambiata, senza toccare la bozza.
async function controlla() {
  if (!dati || document.hidden) return;
  try {
    const nuovi = await conToken('stato');
    if (dati && nuovi.config.fase !== dati.config.fase) await carica();
  } catch (err) {
    if (err.sessione) gestisci(err);
  }
}
setInterval(controlla, 20000);
document.addEventListener('visibilitychange', controlla);

document.getElementById('esci').addEventListener('click', esci);
mostra();
if (token) carica().catch(gestisci);
