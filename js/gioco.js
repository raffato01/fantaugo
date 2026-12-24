'use strict';

const pagina = document.getElementById('pagina');
let dati = null;
let bozza = null;       // squadra che il giocatore sta componendo
let senzaRete = false;

// Sul telefono restano l'ultimo stato ricevuto e le scelte non ancora salvate.
const STATO = 'fantaugo_stato';
const BOZZA = 'fantaugo_bozza';
const LETTO = 'fantaugo_regolamento';   // chi ha gia' letto il regolamento qui
let regolamento = false;
const leggi = (chiave) => {
  try { return JSON.parse(localStorage.getItem(chiave)); } catch { return null; }
};
const scrivi = (chiave, valore) => localStorage.setItem(chiave, JSON.stringify(valore));

async function esci() {
  if (dati?.config.fase === 'aperte' && !salvata() && bozza.azioni.size
    && !confirm('Hai scelte non salvate. Uscire lo stesso?')) return;
  try { await conToken('esci'); } catch { /* si esce comunque */ }
  impostaToken(null);
  localStorage.removeItem(STATO);
  localStorage.removeItem(BOZZA);
  dati = null;
  bozza = null;
  regolamento = false;
  mostra();
}

// Prende i dati nuovi. Con le iscrizioni aperte recupera le scelte in sospeso.
function usa(nuovi) {
  dati = nuovi;
  if (dati.config.fase === 'aperte' && leggi(LETTO) !== dati.io.id) regolamento = true;
  const sospesa = leggi(BOZZA);
  const base = dati.config.fase === 'aperte' && sospesa?.utente === dati.io.id ? sospesa : dati.squadra;
  const ids = new Set(dati.azioni.map((a) => a.id));
  bozza = {
    nome: base?.nome || '',
    azioni: new Set((base?.azioni || []).filter((id) => ids.has(id))),
    jolly: ids.has(base?.jolly) ? base.jolly : null,
  };
  mostra();
}

async function carica() {
  try {
    const nuovi = await conToken('stato');
    senzaRete = false;
    scrivi(STATO, nuovi);
    usa(nuovi);
  } catch (err) {
    const ultimo = dati || leggi(STATO);
    if (!err.rete || !ultimo) throw err;
    senzaRete = true;
    usa(ultimo);
  }
}

function salvata() {
  const s = dati.squadra;
  return !!s && s.nome === bozza.nome.trim() && s.jolly === bozza.jolly
    && s.azioni.length === bozza.azioni.size && s.azioni.every((id) => bozza.azioni.has(id));
}

function ricorda() {
  if (salvata()) localStorage.removeItem(BOZZA);
  else scrivi(BOZZA, { utente: dati.io.id, nome: bozza.nome, azioni: [...bozza.azioni], jolly: bozza.jolly });
}

function gestisci(err) {
  if (err.sessione) {
    impostaToken(null);
    localStorage.removeItem(STATO);
    dati = null;
    mostra();
    avviso('Sessione scaduta: entra di nuovo.', true);
    return;
  }
  if (!dati) mostra();
  avviso(err.message, true);
}

// Ridisegna la pagina lasciando il cursore da tastiera dov'era.
function mostra() {
  const fuoco = document.activeElement?.dataset?.k;
  const inRegole = !!dati && regolamento;
  document.getElementById('esci').hidden = !dati;
  document.getElementById('regolamento').hidden = !dati || inRegole;
  document.body.className = dati?.config.fase === 'aperte' && !inRegole ? '' : 'notte';
  const viste = { aperte: vistaScelta, chiuse: vistaAttesa, pubblicata: vistaFinale };
  let vista;
  if (inRegole) vista = vistaRegolamento();
  else vista = dati ? viste[dati.config.fase]() : vistaAccesso();
  if (dati?.config.fase === 'aperte') ricorda();
  pagina.replaceChildren(...[
    senzaRete && h('p', { class: 'rete', role: 'status' }, 'Senza connessione: vedi gli ultimi dati ricevuti.'),
    ...vista.flat(),
    invitoInstalla(),
  ].filter(Boolean));
  if (fuoco) document.querySelector(`[data-k="${fuoco}"]`)?.focus({ preventScroll: true });
}

// ------------------------------------------------- Installazione sul telefono

let installa = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installa = e;
  aggiornaInvito();
});
window.addEventListener('appinstalled', () => { installa = null; aggiornaInvito(); });

const eApp = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const eIphone = /iPhone|iPad|iPod/.test(navigator.userAgent);

function invitoInstalla() {
  if (eApp) return null;
  if (installa) {
    return h('p', { class: 'installa' }, h('button', {
      type: 'button',
      onclick: async () => {
        const invito = installa;
        installa = null;
        await invito.prompt();
        aggiornaInvito();
      },
    }, "Installa l'app sul telefono"));
  }
  if (!eIphone) return null;
  return h('p', { class: 'installa' }, "Per averla come app: apri questa pagina in Safari, tocca Condividi e poi \"Aggiungi alla schermata Home\".");
}

// Cambia solo l'invito: ridisegnare tutto cancellerebbe l'accesso in corso.
function aggiornaInvito() {
  document.querySelector('.installa')?.remove();
  const invito = invitoInstalla();
  if (invito) pagina.append(invito);
}

function vistaAccesso() {
  return [
    h('div', { class: 'insegna' }, scalinata(['La sera di Natale', 'cosa farà Ugo', 'durante la messa?']
      .map((riga) => ({ classe: 'acceso', contenuto: h('span', {}, riga) })), 3, true)),
    moduloAccesso(async (r) => {
      if (r.admin) location.href = 'admin.html';
      else await carica();
    }),
  ];
}

// Il regolamento: si apre da solo la prima volta, poi dal tasto in alto.
// I numeri vengono dalle regole impostate dall'admin.
function vistaRegolamento() {
  const { budget, dimensione, moltiplicatore, fase } = dati.config;
  const conJolly = moltiplicatore > 1;
  const conMalus = dati.azioni.some((a) => a.punti < 0);
  const voce = (titolo, ...testi) => [h('h3', {}, titolo), ...testi.filter(Boolean).map((t) => h('p', {}, t))];
  return [h('section', { class: 'regolamento' },
    h('h2', {}, 'Regolamento'),
    h('p', {}, 'La sera di Natale Ugo dice messa. Tu devi indovinare cosa farà.'),
    voce('La squadra',
      `Hai ${plurale(budget, 'ugo', 'ughi')} per comprare fino a ${plurale(dimensione, 'azione', 'azioni')} dall'elenco${conMalus ? ', con almeno un malus' : ''}. Puoi anche prenderne meno. Gli ughi che avanzano non valgono punti.`),
    voce('I bonus', 'Se Ugo fa un\'azione che hai scelto, guadagni i suoi punti. Se non la fa, prendi zero.'),
    conMalus && voce('I malus',
      'Ne devi prendere almeno uno. Se Ugo lo fa, perdi i suoi punti. Se non lo fa, non perdi niente.',
      'Quindi scegli quello che secondo te Ugo non farà.'),
    conJolly && voce('Il jolly',
      `Una delle tue azioni è il jolly e vale ×${moltiplicatore}. Per sceglierlo tocca un'azione nella scalinata: sale in cima, sotto la cometa.`,
      conMalus && 'Se metti il jolly su un malus, si moltiplicano i punti che perdi.'),
    esempio(conJolly ? moltiplicatore : 1),
    voce('Salvare',
      'Dai un nome alla squadra e tocca "Salva squadra". Vale solo quando in basso leggi "Squadra salvata", e per salvare serve internet: fallo a casa.',
      'Puoi cambiarla quante volte vuoi, finché non si chiudono le squadre all\'inizio della messa. Conta l\'ultima che hai salvato.'),
    voce('Durante la messa',
      'Contano le azioni che Ugo fa dall\'inizio della messa alla benedizione finale, avvisi compresi. Ogni azione conta una volta sola, anche se la ripete.',
      'Non si può suggerire a Ugo cosa fare, né aiutarlo a farlo.',
      'Se c\'è un dubbio decide chi organizza, e la decisione è definitiva.'),
    voce('Chi vince',
      'A fine serata la classifica compare qui, con le squadre di tutti. Vince chi ha più punti. A parità di punti si vince insieme.'),
    h('button', {
      type: 'button',
      class: 'principale',
      onclick: () => {
        scrivi(LETTO, dati.io.id);
        regolamento = false;
        mostra();
        scrollTo(0, 0);
      },
    }, fase === 'aperte' ? 'Ho capito, vai alla squadra' : 'Torna al gioco'))];
}

// Un conto d'esempio con azioni vere dell'elenco.
function esempio(moltiplicatore) {
  const bonus = dati.azioni.filter((a) => a.punti > 0);
  const malus = dati.azioni.find((a) => a.punti < 0);
  if (bonus.length < 3 || !malus) return null;
  const [primo, secondo] = [bonus[Math.floor(bonus.length / 2)], bonus[bonus.length - 1]];
  const punti = primo.punti * moltiplicatore;
  const riga = (nome, nota, n, classe) => h('li', { class: classe },
    h('span', {}, nome, nota && h('small', {}, nota)), h('b', {}, n === 0 ? '0' : segno(n)));
  return [
    h('h3', {}, 'Un esempio'),
    h('ul', { class: 'rosa' },
      riga(primo.nome, moltiplicatore > 1 ? `Lo fa, ed è il jolly: ${primo.punti} × ${moltiplicatore}` : 'Lo fa', punti),
      riga(secondo.nome, 'Non lo fa', 0),
      riga(malus.nome, 'Malus, e lo fa', malus.punti),
      riga('Totale', null, punti + malus.punti, 'totale')),
  ];
}

const scelte = () => dati.azioni.filter((a) => bozza.azioni.has(a.id));
// Vero finche' manca il malus obbligatorio.
const mancaMalus = () => dati.azioni.some((a) => a.punti < 0) && !scelte().some((a) => a.punti < 0);
const speso = () => scelte().reduce((s, a) => s + a.costo, 0);

// La scalinata del festival: un gradino per azione, sempre piu' larghi verso
// il basso. In cima c'e' la cometa, accesa quando c'e' il jolly.
function scalinata(gradini, quanti, accesa) {
  return h('div', { class: 'scalinata' },
    h('span', { class: accesa ? 'cometa accesa' : 'cometa', 'aria-hidden': 'true' }),
    h('ol', {}, Array.from({ length: quanti }, (_, i) => {
      const g = gradini[i];
      const li = h('li', { class: g ? g.classe : null }, g ? g.contenuto : null);
      li.style.width = `${60 + (40 * (i + 1)) / quanti}%`;
      return li;
    })));
}

function miaScalinata(modificabile) {
  const conJolly = dati.config.moltiplicatore > 1;
  const jolly = (a) => conJolly && a.id === bozza.jolly;
  const prese = scelte().sort((a, b) => jolly(b) - jolly(a));
  const gradini = prese.map((a) => ({
    classe: jolly(a) ? 'acceso jolly' : 'acceso',
    contenuto: modificabile && conJolly
      ? h('button', {
        type: 'button',
        'data-k': `g${a.id}`,
        'aria-pressed': String(jolly(a)),
        'aria-label': `${a.nome}: ${jolly(a) ? 'jolly' : 'scegli come jolly'}`,
        onclick: () => { bozza.jolly = a.id; mostra(); },
      }, a.nome)
      : h('span', {}, a.nome, jolly(a) ? h('span', { class: 'nascosto' }, ' (jolly)') : null),
  }));
  return scalinata(gradini, modificabile ? Math.max(dati.config.dimensione, prese.length) : prese.length, prese.some(jolly));
}

async function salva(e) {
  const bottone = e.currentTarget;
  if (!bozza.nome.trim()) {
    avviso('Dai un nome alla squadra.', true);
    document.getElementById('nome-squadra').focus();
    return;
  }
  bottone.disabled = true;
  bottone.textContent = 'Salvo...';
  try {
    dati.squadra = await conToken('salva_squadra', {
      p_nome: bozza.nome, p_azioni: [...bozza.azioni], p_jolly: bozza.jolly,
    });
    senzaRete = false;
    scrivi(STATO, dati);
    avviso('Squadra salvata');
  } catch (err) {
    if (err.rete) {
      senzaRete = true;
      avviso('Non salvata: manca la connessione. Le scelte restano sul telefono, riprova tra poco.', true);
    } else {
      gestisci(err);
      if (!err.sessione) await carica().catch(gestisci);
    }
  }
  mostra();
}

// Barra in basso: ughi rimasti, cosa manca, salvataggio.
function barra() {
  const { budget, dimensione, moltiplicatore } = dati.config;
  const resto = budget - speso();
  const posti = dimensione - bozza.azioni.size;
  let manca = null;
  if (!bozza.azioni.size) manca = 'Scegli la prima azione';
  else if (posti < 0) manca = `Togli ${plurale(-posti, 'azione', 'azioni')}`;
  else if (resto < 0) manca = `Hai speso ${plurale(-resto, 'ugo', 'ughi')} di troppo`;
  else if (mancaMalus()) manca = posti > 0 ? 'Ti manca un malus' : 'Ti manca un malus: togli un bonus';
  else if (moltiplicatore > 1 && !bozza.azioni.has(bozza.jolly)) manca = 'Tocca un gradino: sarà il jolly';
  const ok = !manca && salvata();
  let stato = manca;
  if (ok) stato = 'Squadra salvata';
  else if (!manca) stato = posti > 0 ? `Da salvare. ${posti === 1 ? 'Hai ancora un posto' : `Hai ancora ${posti} posti`}` : 'Da salvare';
  return h('div', { class: 'barra' },
    h('div', {}, h('b', {}, plurale(resto, 'ugo', 'ughi')), h('small', { role: 'status' }, stato)),
    h('button', { class: 'principale', type: 'button', disabled: !!manca || ok, onclick: salva }, ok ? 'Salvata' : 'Salva squadra'));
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
        'data-k': `a${a.id}`,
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
  return [
    h('section', { class: 'scena' },
      h('h2', {}, 'Cosa farà Ugo a messa?'),
      h('p', {}, `Scegli fino a ${plurale(dimensione, 'azione', 'azioni')}, almeno una tra i malus. Se Ugo le fa, i punti sono tuoi.`,
        moltiplicatore > 1 ? ` Tocca un gradino per farne il jolly: sale in cima e vale ×${moltiplicatore}.` : ''),
      miaScalinata(true)),
    h('label', { for: 'nome-squadra' }, 'Nome della squadra'),
    h('input', {
      id: 'nome-squadra', 'data-k': 'nome', maxlength: 40, autocomplete: 'off', enterkeyhint: 'done', value: bozza.nome, placeholder: 'Es. Gli Ughi Volanti',
      oninput: (e) => {
        bozza.nome = e.target.value;
        ricorda();
        document.querySelector('.barra').replaceWith(barra());
      },
      onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    }),
    !dati.azioni.length && h('p', { class: 'vuoto' }, 'Le azioni non sono ancora state inserite. Torna più tardi.'),
    elencoScelta('Bonus', 'Se Ugo li fa, guadagni punti.', dati.azioni.filter((a) => a.punti > 0), resto, manca ? posti - 1 : posti),
    elencoScelta('Malus', 'Prendine almeno uno: scegli quello che secondo te Ugo NON farà. Se lo fa, perdi i punti.', dati.azioni.filter((a) => a.punti < 0), resto, posti),
    barra(),
  ].flat();
}

function vistaAttesa() {
  return [
    h('h2', {}, dati.squadra ? dati.squadra.nome : 'Squadre chiuse'),
    h('p', {}, 'Tieni d\'occhio Ugo. La classifica compare qui a fine serata.'),
    dati.squadra
      ? miaScalinata(false)
      : h('p', { class: 'vuoto' }, 'Non hai salvato una squadra in tempo.'),
  ];
}

function vistaFinale() {
  const mia = dati.classifica.find((r) => r.utente === dati.io.id);
  const fatte = dati.azioni.filter((a) => a.fatta);
  const primi = dati.classifica.filter((r) => r.posizione === 1);
  return [
    primi.length > 0 && h('section', { class: 'vincitore' },
      h('span', { class: 'cometa accesa', 'aria-hidden': 'true' }),
      h('p', {}, primi.length === 1 ? 'Vince' : 'Vincono a pari merito'),
      h('h2', {}, primi.map((r) => r.squadra).join(', ')),
      h('p', {}, `${primi.map((r) => r.giocatore).join(', ')}, ${plurale(primi[0].punti, 'punto', 'punti')}`)),
    mia && mia.posizione > 1 && h('p', {}, `Tu sei al ${mia.posizione}º posto con ${plurale(mia.punti, 'punto', 'punti')}.`),
    tabellaClassifica(dati.classifica, dati.azioni, dati.config.moltiplicatore, dati.io.id),
    h('h3', {}, 'Cosa ha fatto Ugo'),
    fatte.length
      ? h('ul', { class: 'rosa' }, fatte.map((a) => h('li', {}, h('span', {}, a.nome),
        h('b', { class: a.punti > 0 ? 'su' : 'giu' }, segno(a.punti)))))
      : h('p', { class: 'vuoto' }, 'Nessuna delle azioni in elenco.'),
  ];
}

// Ogni 20 secondi, e quando si riapre l'app, controlla se e' cambiato qualcosa.
let controllando = false;
async function controlla() {
  if (!dati || document.hidden || controllando) return;
  controllando = true;
  try {
    const nuovi = await conToken('stato');
    if (dati && (senzaRete || JSON.stringify(nuovi) !== JSON.stringify(dati))) {
      senzaRete = false;
      scrivi(STATO, nuovi);
      usa(nuovi);
    }
  } catch (err) {
    if (err.sessione) gestisci(err);
    else if (err.rete && dati && !senzaRete) {
      senzaRete = true;
      mostra();
    }
  } finally {
    controllando = false;
  }
}
setInterval(controlla, 20000);
document.addEventListener('visibilitychange', controlla);
window.addEventListener('online', controlla);

document.getElementById('esci').addEventListener('click', esci);
document.getElementById('regolamento').addEventListener('click', () => {
  regolamento = true;
  mostra();
  scrollTo(0, 0);
});
if (token) {
  const ultimo = leggi(STATO);
  if (ultimo) usa(ultimo);
  else pagina.replaceChildren(h('p', { class: 'nota' }, 'Un momento...'));
  carica().catch(gestisci);
} else mostra();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* il sito funziona anche senza */ });
