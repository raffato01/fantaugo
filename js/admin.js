'use strict';

const pagina = document.getElementById('pagina');
const FASI = {
  aperte: { nome: 'Iscrizioni aperte', conferma: 'Riaprire le iscrizioni? I giocatori potranno cambiare squadra.' },
  chiuse: { nome: 'Squadre chiuse', conferma: 'Chiudere le squadre? I giocatori non potranno più modificarle.' },
  pubblicata: { nome: 'Classifica pubblicata', conferma: 'Pubblicare la classifica? Tutti i giocatori la vedranno subito.' },
};
let dati = null;
let scheda = 'Serata';
let scelto = null;      // concorrente a cui si stanno dando punti
let credenziali = [];   // password appena create, tenute solo in memoria

function gestisci(err) {
  if (err.sessione || err.message === 'Serve un account admin.') {
    impostaToken(null);
    dati = null;
    credenziali = [];
    mostra();
    avviso(err.sessione ? 'Sessione scaduta: entra di nuovo.' : err.message, true);
  } else avviso(err.message, true);
}

async function carica() {
  dati = await conToken('admin_stato');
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
    if (Array.isArray(r)) credenziali.push(...r);
    else if (r?.password) credenziali.push(r);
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
    Concorrenti: vistaConcorrenti,
    'Bonus e malus': vistaBonus,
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

function vistaSerata() {
  const c = dati.concorrenti.find((x) => x.id === scelto);
  return [
    h('div', { class: 'fasi' }, Object.entries(FASI).map(([id, f]) => h('button', {
      type: 'button',
      'aria-pressed': String(id === dati.config.fase),
      onclick: () => {
        if (id !== dati.config.fase && confirm(f.conferma)) fai('admin_fase', { p_fase: id }, f.nome);
      },
    }, f.nome))),
    h('h2', {}, 'Assegna i punti'),
    dati.concorrenti.length
      ? h('div', { class: 'pillole' }, [...dati.concorrenti].sort((a, b) => a.nome.localeCompare(b.nome)).map((x) => h('button', {
        type: 'button',
        'aria-pressed': String(x.id === scelto),
        onclick: () => { scelto = x.id; mostra(); },
      }, x.nome, h('b', {}, segno(x.punti)))))
      : h('p', { class: 'vuoto' }, 'Aggiungi prima i concorrenti.'),
    c && h('h3', {}, `Cosa ha fatto ${c.nome}?`),
    c && !dati.bonus.length && h('p', { class: 'vuoto' }, 'Aggiungi prima bonus e malus.'),
    c && h('div', { class: 'azioni' }, dati.bonus.map((b) => h('button', {
      type: 'button',
      class: b.punti > 0 ? 'su' : 'giu',
      onclick: () => fai('admin_assegna', { p_concorrente: c.id, p_bonus: b.id }, `${c.nome}: ${b.nome} ${segno(b.punti)}`),
    }, h('span', {}, b.nome), h('b', {}, segno(b.punti))))),
    h('h3', {}, 'Ultime assegnazioni'),
    dati.assegnazioni.length
      ? h('ul', { class: 'righe' }, dati.assegnazioni.map((a) => h('li', {},
        h('span', {}, h('strong', {}, a.concorrente), ` ${a.bonus}`),
        h('b', {}, segno(a.punti)),
        h('button', { type: 'button', onclick: () => fai('admin_annulla', { p_id: a.id }, 'Assegnazione annullata') }, 'Annulla'))))
      : h('p', { class: 'vuoto' }, 'Ancora nessun punto assegnato.'),
    dati.assegnazioni.length > 0 && h('button', {
      type: 'button',
      class: 'pericolo',
      onclick: () => {
        if (confirm('Cancellare TUTTI i punti assegnati? Non si può annullare.')) fai('admin_azzera_punti', {}, 'Punti azzerati');
      },
    }, 'Azzera tutti i punti'),
  ];
}

// ---------------------------------------------------- Concorrenti e bonus

// Riquadro per incollare piu' righe "nome ; numero". Le righe non riuscite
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
        const m = riga.match(/^(.*?)\s*[;\t]\s*([+\-−]?\d+)$/);
        try {
          if (!m) throw new Error('formato');
          await salva(m[1].trim(), numero(m[2]));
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
    h('label', { for: id }, 'Una riga per voce: nome, punto e virgola, numero'), area,
    h('button', { type: 'button', class: 'principale', onclick: aggiungi }, 'Aggiungi tutte'));
}

function bottoniRiga(esiste, domanda, elimina) {
  return [
    h('button', {}, esiste ? 'Salva' : 'Aggiungi'),
    esiste && h('button', { type: 'button', class: 'pericolo', onclick: () => { if (confirm(domanda)) elimina(); } }, 'Elimina'),
  ];
}

function rigaConcorrente(c) {
  const nome = h('input', { value: c?.nome || '', placeholder: 'Nome', 'aria-label': 'Nome', required: true });
  const descr = h('input', { value: c?.descrizione || '', placeholder: 'Descrizione (facoltativa)', 'aria-label': 'Descrizione' });
  const costo = h('input', { value: c ? String(c.costo) : '', placeholder: 'Costo', 'aria-label': 'Costo in ughi', inputmode: 'numeric', class: 'corto', required: true });
  return h('form', {
    class: 'riga-modulo',
    onsubmit: (e) => {
      e.preventDefault();
      const n = numero(costo.value);
      if (!(n >= 0)) avviso('Il costo deve essere un numero intero.', true);
      else fai('admin_salva_concorrente', { p_id: c?.id ?? null, p_nome: nome.value, p_descrizione: descr.value, p_costo: n }, 'Concorrente salvato');
    },
  }, nome, descr, costo, bottoniRiga(!!c, `Eliminare ${c?.nome}? Sparisce anche dalle squadre che lo hanno scelto, con i suoi punti.`,
    () => fai('admin_elimina_concorrente', { p_id: c.id }, 'Concorrente eliminato')));
}

function vistaConcorrenti() {
  return [
    h('h2', {}, 'Concorrenti'),
    dati.utenti.some((u) => u.squadra)
      && h('p', { class: 'nota' }, 'Ci sono già squadre salvate. Se cambi i costi, controlla in Account quelle da rifare.'),
    rigaConcorrente(null),
    incolla('molti-concorrenti', 'Aggiungi molti concorrenti insieme', 'Marco ; 20\nGiulia ; 35',
      (nome, costo) => conToken('admin_salva_concorrente', { p_id: null, p_nome: nome, p_descrizione: '', p_costo: costo })),
    h('div', {}, dati.concorrenti.map(rigaConcorrente)),
  ];
}

function rigaBonus(b) {
  const nome = h('input', { value: b?.nome || '', placeholder: 'Azione', 'aria-label': 'Azione', required: true });
  const punti = h('input', { value: b ? segno(b.punti) : '', placeholder: 'Punti', 'aria-label': 'Punti', class: 'corto', required: true });
  return h('form', {
    class: 'riga-modulo',
    onsubmit: (e) => {
      e.preventDefault();
      const n = numero(punti.value);
      if (!n) avviso('Scrivi i punti come +10 o -5.', true);
      else fai('admin_salva_bonus', { p_id: b?.id ?? null, p_nome: nome.value, p_punti: n }, 'Azione salvata');
    },
  }, nome, punti, bottoniRiga(!!b, `Eliminare "${b?.nome}"? Si perdono anche i punti già assegnati con questa azione.`,
    () => fai('admin_elimina_bonus', { p_id: b.id }, 'Azione eliminata')));
}

function vistaBonus() {
  return [
    h('h2', {}, 'Bonus e malus'),
    h('p', { class: 'nota' }, 'Punti positivi per i bonus, negativi per i malus. Se cambi i punti di un\'azione, si aggiornano anche quelli già assegnati.'),
    rigaBonus(null),
    incolla('molti-bonus', 'Incolla tutto l\'elenco insieme', 'Fa cantare il pubblico ; 10\nDimentica le parole ; -5',
      (nome, punti) => conToken('admin_salva_bonus', { p_id: null, p_nome: nome, p_punti: punti })),
    h('div', {}, dati.bonus.map(rigaBonus)),
  ];
}

// --------------------------------------------------------------- Account

function problema(u) {
  if (!u.squadra) return 'Squadra da fare';
  const costi = new Map(dati.concorrenti.map((c) => [c.id, c.costo]));
  const { membri, capitano } = u.squadra;
  const spesa = membri.reduce((s, id) => s + costi.get(id), 0);
  const valida = membri.length === dati.config.dimensione && spesa <= dati.config.budget && capitano !== null;
  return valida ? null : 'Squadra da rifare';
}

function riquadroCredenziali() {
  const indirizzo = new URL('./', location.href).href;
  return h('section', { class: 'credenziali' },
    h('h3', {}, 'Credenziali da consegnare'),
    h('p', {}, 'Stampale o copiale adesso: se chiudi o ricarichi la pagina, le password non si possono più rivedere, solo rigenerare.'),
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
        onclick: () => {
          if (confirm('Le hai salvate? Non si potranno più rivedere.')) { credenziali = []; mostra(); }
        },
      }, 'Nascondi')));
}

function rigaAccount(u) {
  const dimentica = () => { credenziali = credenziali.filter((c) => c.username !== u.username); };
  return h('li', {},
    h('span', {}, h('strong', {}, u.nome), ` ${u.username}`, h('small', {}, problema(u) || u.squadra.nome)),
    h('button', {
      type: 'button',
      onclick: () => {
        if (!confirm(`Creare una nuova password per ${u.nome}? Quella vecchia smette di funzionare.`)) return;
        dimentica();
        fai('admin_nuova_password', { p_id: u.id }, 'Nuova password creata');
      },
    }, 'Nuova password'),
    h('button', {
      type: 'button',
      class: 'pericolo',
      onclick: async () => {
        if (!confirm(`Eliminare l'account di ${u.nome} e la sua squadra?`)) return;
        if (await fai('admin_elimina_account', { p_id: u.id }, 'Account eliminato')) { dimentica(); mostra(); }
      },
    }, 'Elimina'));
}

function vistaAccount() {
  const nomi = h('textarea', { id: 'nomi', rows: 6, placeholder: 'Marco Rossi\nGiulia Bianchi' });
  const giocatori = dati.utenti.filter((u) => !u.admin);
  const pronte = giocatori.filter((u) => !problema(u)).length;
  return [
    h('h2', {}, 'Account'),
    credenziali.length > 0 && riquadroCredenziali(),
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
  ];
}

// ---------------------------------------------------- Classifica e regole

function vistaClassifica() {
  return [
    h('h2', {}, 'Classifica'),
    h('p', { class: 'nota' }, dati.config.fase === 'pubblicata'
      ? 'I giocatori la stanno vedendo.'
      : 'La vedi solo tu. Per mostrarla ai giocatori, pubblicala dalla scheda Serata.'),
    tabellaClassifica(dati.classifica, dati.concorrenti, dati.config.moltiplicatore, null),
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
    h('label', { for: 'dim' }, 'Concorrenti per squadra (da 1 a 20)'), dim,
    h('label', { for: 'molt' }, 'Moltiplicatore del capitano (da 1 a 5)'), molt,
    h('button', { class: 'principale' }, 'Salva regole')),
    h('p', { class: 'nota' }, 'Decidile prima di distribuire gli account: se le cambi dopo, alcune squadre potrebbero essere da rifare.'),
  ];
}

document.getElementById('esci').addEventListener('click', async () => {
  if (credenziali.length && !confirm('Le password appena create non si potranno più rivedere. Uscire?')) return;
  try { await conToken('esci'); } catch { /* si esce comunque */ }
  impostaToken(null);
  dati = null;
  credenziali = [];
  mostra();
});
window.addEventListener('beforeunload', (e) => { if (credenziali.length) e.preventDefault(); });

mostra();
if (token) carica().catch(gestisci);
