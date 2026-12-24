'use strict';

const pagina = document.getElementById('pagina');
const FASI = {
  aperte: { nome: 'Iscrizioni aperte', conferma: 'Riaprire le iscrizioni? I giocatori potranno cambiare squadra.' },
  chiuse: { nome: 'Squadre chiuse', conferma: 'Chiudere le squadre? I giocatori non potranno più modificarle.' },
  pubblicata: { nome: 'Classifica pubblicata', conferma: 'Pubblicare la classifica? Tutti i giocatori la vedranno subito.' },
};
let dati = null;
let scheda = 'Serata';
// Il database conosce solo le password cifrate. Per poter ristampare i biglietti
// questo dispositivo ne tiene una copia, cancellata quando si esce.
const BIGLIETTI = 'fantaugo_biglietti';
let credenziali = [];
try { credenziali = JSON.parse(localStorage.getItem(BIGLIETTI)) || []; } catch { /* copia illeggibile */ }
let bigliettiAperti = false;

function tieni(elenco) {
  credenziali = elenco;
  try {
    if (elenco.length) localStorage.setItem(BIGLIETTI, JSON.stringify(elenco));
    else localStorage.removeItem(BIGLIETTI);
  } catch { /* restano in memoria */ }
}

function aggiungiBiglietti(nuovi) {
  const cambiati = new Set(nuovi.map((c) => c.username));
  tieni([...credenziali.filter((c) => !cambiati.has(c.username)), ...nuovi].sort((a, b) => a.nome.localeCompare(b.nome, 'it')));
  bigliettiAperti = true;
}

function gestisci(err) {
  if (err.sessione || err.message === 'Serve un account admin.') {
    impostaToken(null);
    dati = null;
    bigliettiAperti = false;
    mostra();
    avviso(err.sessione ? 'Sessione scaduta: entra di nuovo.' : err.message, true);
  } else avviso(err.message, true);
}

async function carica() {
  dati = await conToken('admin_stato');
  const esistenti = new Set(dati.utenti.map((u) => u.username));
  if (credenziali.some((c) => !esistenti.has(c.username))) tieni(credenziali.filter((c) => esistenti.has(c.username)));
  mostra();
}

// Esegue un'operazione, ricarica i dati e segnala l'esito. Una alla volta.
let occupato = false;
async function fai(funzione, parametri, messaggio) {
  if (occupato) return false;
  occupato = true;
  pagina.setAttribute('aria-busy', 'true');
  try {
    const r = await conToken(funzione, parametri);
    if (Array.isArray(r)) aggiungiBiglietti(r);
    else if (r?.password) aggiungiBiglietti([r]);
    await carica();
    avviso(messaggio);
    return true;
  } catch (err) {
    gestisci(err);
    return false;
  } finally {
    occupato = false;
    pagina.removeAttribute('aria-busy');
  }
}

function mostra() {
  document.getElementById('esci').hidden = !dati;
  if (!dati) {
    pagina.replaceChildren(h('h2', {}, 'Area admin'), moduloAccesso(async () => {
      try { await carica(); } catch (err) { gestisci(err); }
    }));
    return;
  }
  const viste = {
    Serata: vistaSerata,
    'Bonus e malus': vistaAzioni,
    Account: vistaAccount,
    Classifica: vistaClassifica,
    Regole: vistaRegole,
  };
  pagina.replaceChildren(
    h('nav', { class: 'schede' }, Object.keys(viste).map((s) => h('button', {
      type: 'button',
      'aria-current': s === scheda ? 'page' : null,
      onclick: () => { scheda = s; mostra(); },
    }, s))),
    ...viste[scheda]().flat().filter(Boolean));
}

const numero = (testo) => {
  const t = String(testo).trim().replace('−', '-');
  return /^[+-]?\d+$/.test(t) ? Number(t) : NaN;
};

// ---------------------------------------------------------------- Serata

function segnaAzioni(titolo, azioni) {
  if (!azioni.length) return null;
  return [
    h('h3', {}, titolo),
    h('div', { class: 'azioni' }, azioni.map((a) => h('button', {
      type: 'button',
      class: a.punti > 0 ? 'su' : 'giu',
      'aria-pressed': String(a.fatta),
      onclick: () => fai('admin_segna', { p_id: a.id, p_fatta: !a.fatta }, a.fatta ? `Tolta: ${a.nome}` : `Fatta: ${a.nome}`),
    }, h('span', {}, a.fatta ? '✓ ' : '', a.nome), h('b', {}, segno(a.punti))))),
  ];
}

function vistaSerata() {
  const fatte = dati.azioni.filter((a) => a.fatta).length;
  return [
    h('div', { class: 'fasi' }, Object.entries(FASI).map(([id, f]) => h('button', {
      type: 'button',
      'aria-pressed': String(id === dati.config.fase),
      onclick: () => {
        if (id !== dati.config.fase && confirm(f.conferma)) fai('admin_fase', { p_fase: id }, f.nome);
      },
    }, f.nome))),
    h('h2', {}, 'Cosa ha fatto Ugo?'),
    dati.azioni.length
      ? h('p', { class: 'nota' }, `Tocca un'azione quando la fa. Toccala di nuovo per toglierla. Segnate: ${fatte} su ${dati.azioni.length}.`)
      : h('p', { class: 'vuoto' }, 'Aggiungi prima le azioni in Bonus e malus.'),
    segnaAzioni('Bonus', dati.azioni.filter((a) => a.punti > 0)),
    segnaAzioni('Malus', dati.azioni.filter((a) => a.punti < 0)),
    fatte > 0 && h('p', {}, h('button', {
      type: 'button',
      class: 'pericolo',
      onclick: () => {
        if (confirm('Togliere il segno a TUTTE le azioni?')) fai('admin_azzera_punti', {}, 'Azioni azzerate');
      },
    }, 'Azzera tutte le azioni')),
  ].flat();
}

// --------------------------------------------------------- Bonus e malus

// Riquadro per incollare piu' righe "azione ; punti ; costo". Le righe non riuscite
// restano nel riquadro, da correggere.
function incolla(id, etichetta, esempio, salva) {
  const area = h('textarea', { id, rows: 6, placeholder: esempio });
  const aggiungi = async (e) => {
    const righe = area.value.split('\n').map((r) => r.trim()).filter(Boolean);
    if (!righe.length || occupato) return;
    occupato = true;
    e.currentTarget.disabled = true;
    const scartate = [];
    try {
      for (const riga of righe) {
        const m = riga.match(/^(.*?)\s*[;\t]\s*([+\-−]?\d+)\s*[;\t]\s*([+\-−]?\d+)$/);
        try {
          if (!m) throw new Error('formato');
          await salva(m[1].trim(), numero(m[2]), numero(m[3]));
        } catch (err) {
          if (err.sessione) throw err;
          scartate.push(riga);
        }
      }
      await carica();
      const fatte = righe.length - scartate.length;
      if (scartate.length) {
        const nuova = document.getElementById(id);
        nuova.value = scartate.join('\n');
        nuova.closest('details').open = true;
        avviso(`Aggiunte: ${fatte}. Da correggere: ${scartate.length}, sono rimaste nel riquadro.`, true);
      } else avviso(`Aggiunte: ${fatte}`);
    } catch (err) {
      gestisci(err);
    } finally {
      occupato = false;
    }
  };
  return h('details', { class: 'regole' }, h('summary', {}, etichetta),
    h('label', { for: id }, 'Una riga per azione, con i punti e virgola: azione ; punti ; costo'), area,
    h('button', { type: 'button', class: 'principale', onclick: aggiungi }, 'Aggiungi tutte'));
}

function rigaAzione(a) {
  const nome = h('input', { value: a?.nome || '', placeholder: 'Azione', 'aria-label': 'Azione', required: true });
  const punti = h('input', { value: a ? segno(a.punti) : '', placeholder: 'Punti', 'aria-label': 'Punti', class: 'corto', required: true });
  const costo = h('input', { value: a ? String(a.costo) : '', placeholder: 'Costo', 'aria-label': 'Costo in ughi', class: 'corto', required: true });
  return h('form', {
    class: 'riga-modulo',
    onsubmit: (e) => {
      e.preventDefault();
      const [p, c] = [numero(punti.value), numero(costo.value)];
      if (!p || !(c >= 0)) avviso('Scrivi numeri interi, per esempio +10 punti e 20 di costo. Il costo non può essere negativo.', true);
      else fai('admin_salva_azione', { p_id: a?.id ?? null, p_nome: nome.value, p_punti: p, p_costo: c }, 'Azione salvata');
    },
  }, nome, punti, costo, h('button', {}, a ? 'Salva' : 'Aggiungi'),
  a && h('button', {
    type: 'button',
    class: 'pericolo',
    onclick: () => {
      if (confirm(`Eliminare "${a.nome}"? Sparisce anche dalle squadre che l'hanno scelta.`)) fai('admin_elimina_azione', { p_id: a.id }, 'Azione eliminata');
    },
  }, 'Elimina'));
}

function vistaAzioni() {
  const gruppo = (titolo, azioni) => azioni.length > 0 && [h('h3', {}, titolo), h('div', {}, azioni.map(rigaAzione))];
  return [
    h('h2', {}, 'Bonus e malus'),
    h('p', { class: 'nota' }, 'Per ogni azione: punti, poi costo in ughi. Punti negativi per i malus. Ogni squadra deve scegliere almeno un malus.'),
    dati.utenti.some((u) => u.squadra)
      && h('p', { class: 'nota' }, 'Ci sono già squadre salvate. Se cambi i costi, controlla in Account quelle da rifare.'),
    rigaAzione(null),
    incolla('molte-azioni', 'Incolla molte azioni insieme', 'Saluta gli scout ; 10 ; 25\nPerde il segno sul libro ; -10 ; 10',
      (nome, punti, costo) => conToken('admin_salva_azione', { p_id: null, p_nome: nome, p_punti: punti, p_costo: costo })),
    gruppo('Bonus', dati.azioni.filter((a) => a.punti > 0)),
    gruppo('Malus', dati.azioni.filter((a) => a.punti < 0)),
  ].flat();
}

// --------------------------------------------------------------- Account

function problema(u) {
  if (!u.squadra) return 'Squadra da fare';
  const costi = new Map(dati.azioni.map((a) => [a.id, a.costo]));
  const { azioni, jolly } = u.squadra;
  const { budget, dimensione, moltiplicatore } = dati.config;
  const spesa = azioni.reduce((s, id) => s + costi.get(id), 0);
  const malus = new Set(dati.azioni.filter((a) => a.punti < 0).map((a) => a.id));
  const haMalus = !malus.size || azioni.some((id) => malus.has(id));
  const valida = haMalus && azioni.length > 0 && azioni.length <= dimensione && spesa <= budget && (jolly !== null || moltiplicatore === 1);
  return valida ? null : 'Squadra da rifare';
}

function riquadroCredenziali() {
  const indirizzo = new URL('./', location.href).href;
  return h('section', { class: 'credenziali' },
    h('h3', {}, 'Credenziali da consegnare'),
    h('p', {}, 'Restano salvate solo su questo dispositivo, finché non premi Esci. Da un altro dispositivo si possono solo rigenerare.'),
    h('div', { class: 'biglietti' }, credenziali.map((c) => h('div', { class: 'biglietto' },
      h('strong', {}, c.nome),
      h('span', {}, 'Utente: ', h('code', {}, c.username)),
      h('span', {}, 'Password: ', h('code', {}, c.password)),
      h('small', {}, indirizzo)))),
    h('div', { class: 'comandi' },
      h('button', { type: 'button', class: 'principale', onclick: () => window.print() }, 'Stampa i biglietti'),
      h('button', {
        type: 'button',
        onclick: async () => {
          const testo = credenziali.map((c) => `${c.nome}: utente ${c.username}, password ${c.password}`).join('\n');
          try {
            await navigator.clipboard.writeText(testo);
            avviso('Credenziali copiate');
          } catch {
            avviso('Copia non riuscita: usa la stampa.', true);
          }
        },
      }, 'Copia tutto'),
      h('button', {
        type: 'button',
        onclick: () => { bigliettiAperti = false; mostra(); },
      }, 'Nascondi')));
}

function rigaAccount(u) {
  return h('li', {},
    h('span', {}, h('strong', {}, u.nome), ` ${u.username}`, h('small', {}, problema(u) || u.squadra.nome)),
    h('button', {
      type: 'button',
      onclick: () => {
        if (!confirm(`Creare una nuova password per ${u.nome}? Quella vecchia smette di funzionare.`)) return;
        fai('admin_nuova_password', { p_id: u.id }, 'Nuova password creata');
      },
    }, 'Nuova password'),
    h('button', {
      type: 'button',
      class: 'pericolo',
      onclick: () => {
        if (confirm(`Eliminare l'account di ${u.nome} e la sua squadra?`)) fai('admin_elimina_account', { p_id: u.id }, 'Account eliminato');
      },
    }, 'Elimina'));
}

// Ristampa dei biglietti salvati qui e password nuove per tutti.
function comandiBiglietti(giocatori) {
  if (!giocatori.length) return null;
  const senza = giocatori.length - credenziali.length;
  return [
    h('div', { class: 'comandi' },
      credenziali.length > 0 && !bigliettiAperti && h('button', {
        type: 'button',
        class: 'principale',
        onclick: () => { bigliettiAperti = true; mostra(); },
      }, 'Ristampa i biglietti'),
      h('button', {
        type: 'button',
        class: 'pericolo',
        onclick: () => {
          if (confirm(`Creare password nuove per tutti e ${giocatori.length} i giocatori? Quelle già consegnate smettono di funzionare e chi è dentro deve rientrare. Le squadre restano.`)) {
            fai('admin_rigenera_password', {}, 'Password rigenerate: stampa i biglietti');
          }
        },
      }, 'Rigenera tutte le password')),
    senza > 0 && h('p', { class: 'nota' }, `Su questo dispositivo ${senza === 1 ? 'manca il biglietto di 1 giocatore' : `mancano i biglietti di ${senza} giocatori`}. Per averli bisogna rigenerare le password.`),
  ];
}

function vistaAccount() {
  const nomi = h('textarea', { id: 'nomi', rows: 6, placeholder: 'Marco Rossi\nGiulia Bianchi' });
  const giocatori = dati.utenti.filter((u) => !u.admin);
  const pronte = giocatori.filter((u) => !problema(u)).length;
  return [
    h('h2', {}, 'Account'),
    bigliettiAperti && credenziali.length > 0 && riquadroCredenziali(),
    comandiBiglietti(giocatori),
    h('label', { for: 'nomi' }, 'Un nome per riga: utente e password si creano da soli'),
    nomi,
    h('button', {
      type: 'button',
      class: 'principale',
      onclick: () => {
        const elenco = nomi.value.split('\n').map((n) => n.trim()).filter(Boolean);
        if (elenco.length) fai('admin_crea_account', { p_nomi: elenco }, 'Account creati');
      },
    }, 'Crea account'),
    h('h3', {}, `${plurale(giocatori.length, 'giocatore', 'giocatori')}, ${plurale(pronte, 'squadra pronta', 'squadre pronte')}`),
    h('ul', { class: 'righe' }, giocatori.map(rigaAccount)),
  ].flat();
}

// ---------------------------------------------------- Classifica e regole

function vistaClassifica() {
  return [
    h('h2', {}, 'Classifica'),
    h('p', { class: 'nota' }, dati.config.fase === 'pubblicata'
      ? 'I giocatori la stanno vedendo.'
      : 'La vedi solo tu. Per mostrarla ai giocatori, pubblicala dalla scheda Serata.'),
    tabellaClassifica(dati.classifica, dati.azioni, dati.config.moltiplicatore, null),
  ];
}

function vistaRegole() {
  const campo = (id, valore) => h('input', { id, inputmode: 'numeric', value: String(valore), required: true });
  const budget = campo('budget', dati.config.budget);
  const dim = campo('dim', dati.config.dimensione);
  const molt = campo('molt', dati.config.moltiplicatore);
  return [
    h('h2', {}, 'Regole'),
    h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const [b, d, m] = [budget, dim, molt].map((i) => numero(i.value));
        if (b >= 1 && d >= 1 && d <= 20 && m >= 1 && m <= 5) {
          fai('admin_config', { p_budget: b, p_dimensione: d, p_moltiplicatore: m }, 'Regole salvate');
        } else avviso('Controlla i numeri inseriti.', true);
      },
    },
    h('label', { for: 'budget' }, 'Ughi a disposizione di ogni squadra'), budget,
    h('label', { for: 'dim' }, 'Azioni che si possono scegliere al massimo (da 1 a 20)'), dim,
    h('label', { for: 'molt' }, 'Moltiplicatore del jolly (da 1 a 5, 1 = niente jolly)'), molt,
    h('button', { class: 'principale' }, 'Salva regole')),
    h('p', { class: 'nota' }, 'Decidile prima di distribuire gli account: se le cambi dopo, alcune squadre potrebbero essere da rifare.'),
  ];
}

document.getElementById('esci').addEventListener('click', async () => {
  if (credenziali.length && !confirm('Uscendo si cancellano i biglietti salvati su questo dispositivo. Uscire?')) return;
  try { await conToken('esci'); } catch { /* si esce comunque */ }
  impostaToken(null);
  dati = null;
  tieni([]);
  bigliettiAperti = false;
  mostra();
});

mostra();
if (token) carica().catch(gestisci);
