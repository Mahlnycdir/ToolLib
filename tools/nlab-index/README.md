# Seitenliste des nLab

Loom liest nLab-Seiten aus der Kopie, die das nLab selbst auf GitHub veröffentlicht (`ncatlab/nlab-content-html`). Die Ordner dort heißen nach Nummern. `vendor/nlab/pages.txt` sagt, welche Nummer zu welchem Namen gehört, mit allen Weiterleitungen (aus `ncatlab/nlab-content`).

Neue Seiten findet Loom selbst, höchstens einmal am Tag und nur, wenn ein Name fehlt. Ihre Weiterleitungen kennt es erst mit einer neuen Liste. Ein- bis zweimal im Jahr reicht:

```
git clone --depth 1 https://github.com/ncatlab/nlab-content-html
git clone --depth 1 https://github.com/ncatlab/nlab-content
node build.mjs nlab-content-html nlab-content ../../vendor/nlab/pages.txt
```

Die beiden Kopien außerhalb von ToolLib anlegen (je rund 1 GB) und danach löschen. Dann `NLAB_AT` in `app/services/nlab.js` auf das gemeldete Datum setzen.

Nutzung laut nLab: Verwenden und Weitergeben ist frei und erwünscht, wenn die Quelle genannt wird (Startseite des nLab). Loom nennt sie bei jeder Seite mit Link auf das Original.
