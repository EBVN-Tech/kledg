# Fonds dédiés

Cette page décrit le fonctionnement technique du suivi des fonds dédiés d'une association : code, règles de calcul, API, droits et limites. Le guide d'utilisation est sur le site, pas ici. Ce lot ne couvre que l'axe et les soldes ; la proposition des écritures de report et d'utilisation, les contributions volontaires en nature et les notes d'annexe viennent dans les lots suivants de l'epic.

Code : `lib/dedicated-funds`, page `/fonds-dedies` (`components/features/dedicated-funds`), routes `GET /api/dedicated-funds` et `POST /api/dedicated-funds/axis`.

## Sources

Règlement ANC 2018-06 (recueil du secteur non lucratif, version du 1er janvier 2026) :

- art. 132-1 : la part des ressources qu'un financeur a affectées à un projet défini et que l'association n'a pas utilisée à la clôture est portée en fonds dédiés (compte 19x) par le débit d'un compte 689x ;
- art. 132-2 : les ressources concernées sont les subventions d'exploitation, les contributions financières d'autres organismes et les ressources liées à la générosité du public (dons manuels compris) ;
- art. 132-3 : les fonds sont repris en produits (compte 789x) à mesure que le projet est réalisé ;
- art. 320-2 : comptes 194 à 196 (fonds), 6894 à 6896 (reports), 7894 à 7896 (utilisations).

Ces comptes et leurs libellés sont dans `lib/accounting/anc-2018-06-overrides.ts` ; `lib/dedicated-funds/natures.ts` les relie aux trois natures.

| Nature | Ressource | Fonds | Report (débit) | Utilisation (crédit) |
| --- | --- | --- | --- | --- |
| Subventions d'exploitation | 74 | 194 | 6894 | 7894 |
| Contributions financières d'autres organismes | 755 | 195 | 6895 | 7895 |
| Ressources liées à la générosité du public | 754 | 196 | 6896 | 7896 |

## Un fonds est une étiquette

Il n'y a pas de table des fonds (ADR 0004 du projet) : un fonds est une étiquette de l'axe analytique « Fonds dédiés », une par projet ou financement. Les étiquettes se créent, se renomment, s'archivent et se posent sur les lignes de classe 6 et 7 avec les routes et les écrans de la [comptabilité analytique](analytique.md), sans changement.

L'axe est marqué par `analytic_axes.purpose = 'DEDICATED_FUNDS'` (enum `AnalyticAxisPurpose`, colonne nulle pour un axe libre), pas par son nom : un axe renommé reste l'axe des fonds. Un index unique partiel (`analytic_axes_companyId_dedicated_funds_key`, migration `20270124090000_dedicated_funds_axis`) autorise au plus un axe de ce type par société. Prisma ne décrit pas les index partiels dans `schema.prisma` ; `prisma migrate diff` ne les signale pas.

`POST /api/dedicated-funds/axis` (`ensureDedicatedFundsAxis`, `lib/dedicated-funds/funds-axis.service.ts`) :

- crée l'axe « Fonds dédiés » d'une association (201) ;
- est idempotent : un second appel renvoie l'axe existant (200), y compris renommé ;
- marque l'axe déjà nommé « Fonds dédiés » sans usage plutôt que d'en créer un second ;
- refuse une société qui n'est pas une association (409 « Seule une association peut avoir un axe Fonds dédiés. ») ;
- traduit une violation de l'index unique par un 409 « Cette société a déjà un axe Fonds dédiés. » ;
- passe sous le verrou des axes de la société (`kledg:analytic-axes:<société>`) et consigne `ANALYTIC_AXIS_CREATE` (ou `ANALYTIC_AXIS_UPDATE` pour un axe marqué) au journal d'audit.

## Solde d'un fonds

`getDedicatedFunds(companyId, fiscalYearId)` (`get-dedicated-funds.service.ts`, calcul pur dans `compute.ts`) lit les mêmes lignes que le résultat analytique : écritures validées de chaque exercice, écritures de clôture (journal CL) exclues, par `validatedLines` (`lib/reports/ledger/aggregate.ts`), avec la part de chaque ligne reçue par chaque étiquette. Montants en centimes.

Pour une étiquette de l'axe :

- à l'ouverture : les lignes étiquetées 6894 à 6896 moins celles étiquetées 7894 à 7896 de tous les exercices précédents ;
- reports : le débit net des lignes étiquetées 689x de l'exercice ;
- utilisations : le crédit net des lignes étiquetées 789x de l'exercice, en positif ;
- à la clôture : ouverture + reports - utilisations ;
- résultat de l'exercice : les produits étiquetés moins les charges étiquetées (classes 7 et 6, les lignes 689x et 789x comprises).

La nature (194, 195 ou 196) se lit sur les comptes 689x et 789x des lignes étiquetées, tous exercices jusqu'à celui qu'on lit. Une étiquette sans ligne 689x ni 789x n'a pas de nature (« Non déterminée »). Une étiquette dont les lignes relèvent de plusieurs natures est `mixed` et ses montants sont aussi donnés par nature (`byNature`). Une étiquette archivée dont les quatre montants sont nuls n'est pas renvoyée.

### Ligne « Sans étiquette »

Une part des fonds peut ne dépendre d'aucune étiquette : une écriture 689x ou 789x sans étiquette, ou un solde repris à l'ouverture. Pour chaque nature, `untagged` donne cette part, une ligne par nature, omise quand tous ses montants sont nuls :

- à la clôture : le solde des comptes 19x de la nature à la fin de l'exercice (crédit moins débit, écriture d'ouverture comprise, écritures de clôture exclues) moins la somme des étiquettes de cette nature ;
- reports : le débit net de tous les comptes 689x de la nature moins celui des étiquettes ; utilisations : de même sur les comptes 789x ;
- à l'ouverture : déduit (clôture - reports + utilisations), pour que l'identité des colonnes reste vraie.

`totals` additionne les étiquettes et les lignes « Sans étiquette » : sa clôture est le solde des comptes 194 à 196, c'est-à-dire la ligne « Fonds dédiés » du bilan.

## API et droits

| Route | Droit | Réponse |
| --- | --- | --- |
| `GET /api/dedicated-funds?companyId=&fiscalYearId=` | `reports:read` | `unsupportedReason` (société qui n'est pas une association), exercices (le plus récent d'abord), rapport de l'exercice demandé, à défaut l'exercice actif |
| `POST /api/dedicated-funds/axis` | `ledger:manage` (comme créer un axe) | `{ axis, created }` |

Un exercice d'une autre société répond 404. Les routes sont hors du serveur MCP pour l'instant (`lib/mcp/route-coverage.ts`).

## Page

`/fonds-dedies`, entrée « Fonds dédiés » du groupe États, après « Résultat analytique », pour les associations seulement (fonction de navigation `association`, `lib/companies/nav-features.ts`). Elle n'est ni dans le mode Standard ni dans le mode simple. L'URL reste accessible à une société, qui reçoit le refus « Fonds dédiés non applicables » avec la raison de l'API.

États, dans l'ordre où la page les teste : chargement (squelette), erreur (« Réessayer » relance cette seule requête), société sans droit aux fonds dédiés, aucun exercice, aucun axe (création en un clic, sans boîte de dialogue ; sans `ledger:manage` le bouton est désactivé et une note le dit), axe sans étiquette (« Aucun projet suivi »), tableau. Un axe archivé ajoute une alerte au-dessus du tableau ; les soldes restent lisibles.

Le tableau a sept colonnes (Projet, Nature, À l'ouverture, Reports, Utilisations, À la clôture, Résultat de l'exercice). Une étiquette de plusieurs natures montre une ligne « dont » par nature sous sa ligne. Une clôture négative porte le badge « Solde négatif ». Sous 1024 px de largeur de conteneur, chaque projet devient une carte (`funds-layout.ts`).

## Limites

- Un fonds qui existait avant l'arrivée de l'association dans Kledg (solde repris à l'ouverture sur 194 à 196) ne peut pas recevoir d'étiquette, les lignes de classe 1 n'étant pas étiquetables : son solde reste dans la ligne « Sans étiquette ».
- La ligne « Sans étiquette » dépend de l'écriture d'ouverture : tant que l'exercice n'a pas reçu le report des soldes de l'exercice précédent, le solde des comptes 19x ne contient que ses propres mouvements.
- La page ne dit pas quel axe est l'axe des fonds une fois renommé : `purpose` n'est pas exposé par `AnalyticAxisView`.
