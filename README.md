# Motogo

Kan ik vandaag met de motor? Eén blik 's ochtends: **Go**, **Twijfel** of **No go**.

- **Werkdag:** oordeel over je rit heen en terug. Go als beide go zijn.
- **Vrije dag:** oordeel over de ochtend en de middag. Go als één van beide go is.
- Daaronder de komende 7 dagen; tik erop om die dag te bekijken. Vanaf 4 dagen vooruit staat er "onzeker" bij.

## Wanneer is het no go?

| Voorwaarde | Regel |
|---|---|
| Vorst | Lucht of wegdek 0 °C of kouder |
| Pekel | Gemeenten (zoals Rotterdam, Capelle en Krimpen a/d IJssel) strooien als het wegdek koud **én** vochtig is. Daarom: in de afgelopen 7 dagen een wegdek of lucht van ≤ 0,5 °C met regen, een natte weg of rijp (wegdek kouder dan het dauwpunt), en daarna minder dan 8 mm regen |
| Regen | Regen tijdens de rit, of regenkans 50% of meer (25–50%: opletten) |
| Nat wegdek | Geschatte waterfilm ≥ 0,15 mm (bijna droog is wel go) |
| Wind | Windkracht 6 of meer (instelbaar), of windstoten vanaf 75 km/u |
| Mist | Zicht onder 200 m (instelbaar) |
| Kou | Geen probleem |

**Nat wegdek** is een schatting: de app telt elk uur de regen op en trekt de verdamping eraf (op basis van de verdampingswaarde van de weerdienst, plus wind). Zolang het regent of motregent droogt de weg niet op, en in de winter en bij vochtige lucht gaat het opdrogen trager. De regen van de afgelopen 24 uur wordt gecorrigeerd met wat het dichtstbijzijnde meetstation van [Buienradar](https://www.buienradar.nl/) echt heeft gemeten. **Pekel** is ook een schatting; met de knop "De weg is schoon" zet je de waarschuwing uit tot het volgende strooimoment.

## Gebruiken

1. Open de app in de browser op je telefoon.
2. iPhone: deelknop → **Zet op beginscherm**. Android: menu → **App installeren** / **Toevoegen aan startscherm**.
3. Vul bij Instellingen je woon- en werkplaats en je tijden in. Dit wordt alleen op je eigen telefoon bewaard.

Weerdata: [Open-Meteo](https://open-meteo.com/) (gratis, geen account nodig).

## Online zetten

Cloudflare Workers is gekoppeld aan deze repository (branch `claude/motogo-app`). Elke nieuwe versie die hier binnenkomt, zet Cloudflare automatisch online. De instellingen staan in `wrangler.jsonc`.
