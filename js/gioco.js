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
  const ids = new Set(dati.concorrenti.map((c) => c.id));
  bozza = {
    nome: dati.squadra?.nome || '',
    membri: new Set((dati.squadra?.membri || []).filter((id) => ids.has(id))),
    capitano: dati.squadra?.capitano ?? null,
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
      h('p', { class: 'invito' }, 'Componi la tua squadra, scegli il capitano e aspetta la fine della serata.'),
      moduloAccesso(async (r) => {
        if (r.admin) location.href = 'admin.html';
        else await carica();
      }));
    return;
  }
  const viste = { aperte: vistaScelta, chiuse: vistaAttesa, pubblicata: vistaFinale };
  pagina.replaceChildren(...viste[dati.config.fase]().flat().filter(Boolean));
}

const scelti = () => dati.concorrenti.filter((c) => bozza.membri.has(c.id));
const speso = () => scelti().reduce((s, c) => s + c.costo, 0);

// Il palco: un riflettore per ogni posto in squadra, acceso quando e' occupato.
function palco(modificabile) {
  const posti = scelti();
  const vuoti = Math.max(0, dati.config.dimensione - posti.length);
  return h('div', { class: 'palco' },
    posti.map((c) => {
      const cap = c.id === bozza.capitano;
      const classe = cap ? 'posto-palco acceso capitano' : 'posto-palco acceso';
      const dentro = [h('span', { class: 'faro' }, cap ? 'C' : ''), h('span', { class: 'nome' }, c.nome)];
      if (!modificabile) return h('div', { class: classe }, dentro);
      return h('button', {
        class: classe,
        type: 'button',
        'aria-pressed': String(cap),
        'aria-label': `${c.nome}: ${cap ? 'capitano' : 'nomina capitano'}`,
        onclick: () => { bozza.capitano = c.id; mostra(); },
      }, dentro);
    }),
    Array.from({ length: vuoti }, () => h('div', { class: 'posto-palco' },
      h('span', { class: 'faro' }), h('span', { class: 'nome' }, 'libero'))));
}

function elencoBonus() {
  if (!dati.bonus.length) return null;
  return h('details', { class: 'regole' }, h('summary', {}, 'Bonus e malus'),
    h('ul', { class: 'lista-bonus' }, dati.bonus.map((b) => h('li', {}, h('span', {}, b.nome),
      h('b', { class: b.punti > 0 ? 'su' : 'giu' }, segno(b.punti))))));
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
      p_nome: bozza.nome, p_membri: [...bozza.membri], p_capitano: bozza.capitano,
    });
    avviso('Squadra salvata. Puoi cambiarla finché le iscrizioni sono aperte.');
  } catch (err) {
    gestisci(err);
  }
  bottone.disabled = false;
}

function vistaScelta() {
  const { budget, dimensione, moltiplicatore } = dati.config;
  const resto = budget - speso();
  const mancano = dimensione - bozza.membri.size;
  const capOk = bozza.membri.has(bozza.capitano);
  let stato = 'Pronta da salvare';
  if (mancano > 0) stato = `Scegli ancora ${plurale(mancano, 'concorrente', 'concorrenti')}`;
  else if (mancano < 0) stato = `Togli ${plurale(-mancano, 'concorrente', 'concorrenti')}`;
  else if (resto < 0) stato = `Hai speso ${plurale(-resto, 'ugo', 'ughi')} di troppo`;
  else if (!capOk) stato = 'Tocca un nome sul palco per farlo capitano';

  return [
    h('h2', {}, `Ciao ${dati.io.nome}`),
    h('p', {}, `Scegli ${plurale(dimensione, 'concorrente', 'concorrenti')} con ${plurale(budget, 'ugo', 'ughi')}. I punti del capitano valgono ×${moltiplicatore}, anche i malus.`),
    palco(true),
    h('label', { for: 'nome-squadra' }, 'Nome della squadra'),
    h('input', {
      id: 'nome-squadra', maxlength: 40, value: bozza.nome, placeholder: 'Es. Gli Ughi Volanti',
      oninput: (e) => { bozza.nome = e.target.value; },
    }),
    h('h3', {}, 'Concorrenti'),
    dati.concorrenti.length
      ? h('ul', { class: 'concorrenti' }, dati.concorrenti.map((c) => {
        const preso = bozza.membri.has(c.id);
        return h('li', {}, h('button', {
          type: 'button',
          class: preso ? 'preso' : null,
          'aria-pressed': String(preso),
          disabled: !preso && (mancano <= 0 || c.costo > resto),
          onclick: () => {
            if (preso) {
              bozza.membri.delete(c.id);
              if (bozza.capitano === c.id) bozza.capitano = null;
            } else bozza.membri.add(c.id);
            mostra();
          },
        }, h('span', { class: 'chi' }, h('strong', {}, c.nome), c.descrizione ? h('small', {}, c.descrizione) : null),
        h('span', { class: 'costo' }, c.costo)));
      }))
      : h('p', { class: 'vuoto' }, 'I concorrenti non sono ancora stati inseriti. Torna più tardi.'),
    elencoBonus(),
    h('div', { class: 'barra' },
      h('div', {}, h('b', {}, plurale(resto, 'ugo', 'ughi')), h('small', { role: 'status' }, stato)),
      h('button', {
        class: 'principale', type: 'button', disabled: mancano !== 0 || resto < 0 || !capOk, onclick: salva,
      }, 'Salva squadra')),
  ];
}

function vistaAttesa() {
  return [
    h('h2', {}, 'Le squadre sono chiuse'),
    h('p', {}, 'Goditi la serata: la classifica compare qui quando viene pubblicata.'),
    dati.squadra
      ? [h('h3', {}, dati.squadra.nome), palco(false)]
      : h('p', { class: 'vuoto' }, 'Non hai salvato una squadra in tempo.'),
    elencoBonus(),
  ];
}

function vistaFinale() {
  const mia = dati.classifica.find((r) => r.utente === dati.io.id);
  const ordinati = [...dati.concorrenti].sort((a, b) => b.punti - a.punti);
  return [
    h('h2', {}, 'Classifica finale'),
    mia && h('p', { class: 'mio-posto' }, h('b', {}, `${mia.posizione}º`), ` posto con ${plurale(mia.punti, 'punto', 'punti')}`),
    tabellaClassifica(dati.classifica, dati.concorrenti, dati.config.moltiplicatore, dati.io.id),
    h('h3', {}, 'Punti dei concorrenti'),
    h('ol', { class: 'classifica' }, ordinati.map((c) => h('li', {}, h('details', {},
      h('summary', {}, h('span', { class: 'chi' }, h('strong', {}, c.nome)), h('span', { class: 'punti' }, segno(c.punti))),
      h('ul', { class: 'rosa' }, c.azioni.length
        ? c.azioni.map((a) => h('li', {}, h('span', {}, a.nome), h('b', {}, segno(a.punti))))
        : h('li', {}, 'Nessun bonus o malus')))))),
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
