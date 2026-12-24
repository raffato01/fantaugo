# Fanta Ugo

I giocatori comprano con gli "ughi" le azioni che Ugo potrebbe fare alla messa di
Natale e prendono i punti di quelle che fa davvero.

Sito statico per GitHub Pages, con database su Supabase (piano gratuito).

- `index.html`: accesso, scelta della squadra, classifica finale
- `admin.html`: gestione della serata, solo per l'account admin
- `supabase/schema.sql`: tutto il database
- `js/config.js`: indirizzo e chiave pubblica del database

## Messa online

1. Crea un progetto su supabase.com.
2. Apri **SQL Editor**, incolla tutto `supabase/schema.sql` ed esegui.
3. Sempre nell'SQL Editor crea l'admin, con una password tua di almeno 10 caratteri:

   ```sql
   select fanta.imposta_admin('NOME', 'PASSWORD');
   ```

   Lo stesso comando serve a cambiarla. Non salvarla nei file del sito: sono pubblici.
4. Copia in `js/config.js` l'indirizzo del progetto (`https://....supabase.co`) e la
   chiave **publishable**. Mai la chiave `secret` o `service_role`.
5. Carica la cartella in un repository GitHub e attiva **Settings > Pages**, ramo `main`.

## Prima della serata

Dalla pagina admin, in quest'ordine:

1. **Regole**: ughi per squadra, numero massimo di azioni, moltiplicatore del jolly.
2. **Bonus e malus**: correggi la bozza. Ogni azione ha punti e costo, e ogni
   squadra deve scegliere almeno un malus. Si può incollare un elenco, una riga per
   azione (`azione ; punti ; costo`).
3. **Account**: un nome per riga, poi stampa i biglietti. Si ristampano dallo stesso
   dispositivo finché non premi Esci; altrimenti c'è **Rigenera tutte le password**.

## Durante la serata

1. **Squadre chiuse** quando si comincia.
2. Tocca ogni azione che Ugo fa. Conta una volta sola; toccala di nuovo per toglierla.
3. Controlla la **Classifica**, che fino a quel momento vedi solo tu.
4. **Classifica pubblicata**: compare sui telefoni entro circa 20 secondi.

I progetti gratuiti di Supabase vanno in pausa dopo circa una settimana senza uso:
in quel caso si riattivano dal sito di Supabase.

## Aggiornare il sito

Quando cambi un file in `js/`, `css/`, `img/` o `fonts/`, aumenta lo stesso numero in
tre punti: `?v=` in `index.html`, `?v=` in `admin.html` e `VERSIONE` in `sw.js`.
Altrimenti i telefoni continuano a usare i file vecchi.
