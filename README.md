# Fanta Ugo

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
   select fanta.imposta_admin('nomeutente', 'la tua password');
   ```

   Lo stesso comando serve a cambiarla. Non salvarla nei file del sito: sono pubblici.
4. Copia in `js/config.js` l'indirizzo del progetto (`https://....supabase.co`) e la
   chiave **publishable**. Mai la chiave `secret` o `service_role`.
5. Carica la cartella in un repository GitHub e attiva **Settings > Pages**, ramo `main`.

## Prima della serata

Dalla pagina admin, in quest'ordine:

1. **Regole**: ughi per squadra, numero di concorrenti, moltiplicatore del capitano.
2. **Concorrenti**: nome e costo.
3. **Bonus e malus**: si può incollare tutto l'elenco, una riga per voce (`azione ; punti`).
4. **Account**: un nome per riga, poi stampa subito i biglietti con le password.

## Durante la serata

1. **Squadre chiuse** quando si comincia.
2. Tocca un concorrente, poi l'azione che ha fatto. Gli errori si tolgono con **Annulla**.
3. Controlla la **Classifica**, che fino a quel momento vedi solo tu.
4. **Classifica pubblicata**: compare sui telefoni entro circa 20 secondi.

I progetti gratuiti di Supabase vanno in pausa dopo circa una settimana senza uso:
in quel caso si riattivano dal sito di Supabase.
