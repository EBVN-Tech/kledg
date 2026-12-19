# Fonds dédiés

Cette page décrit le fonctionnement technique du suivi des fonds dédiés d'une association : code, règles de calcul, API, droits et limites. Le guide d'utilisation est sur le site, pas ici. Elle couvre l'axe, les soldes et la préparation des écritures de report et d'utilisation à la clôture ; les contributions volontaires en nature et les notes d'annexe sont dans d'autres pages de l'epic.

Code : `lib/dedicated-funds`, page `/fonds-dedies` (`components/features/dedicated-funds`), routes `GET /api/dedicated-funds`, `POST /api/dedicated-funds/axis` et `POST /api/dedicated-funds/entries`.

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

## À la clôture

Pour chaque projet, la page propose un report de la part non utilisée ou l'utilisation du fonds, et prépare l'écriture en brouillon. Le trésorier corrige le montant, puis vérifie et valide l'écriture depuis sa fiche : la page ne valide jamais.

Sources : ANC 2018-06 art. 132-1 (la part non utilisée va en 19x par le débit de 689), art. 132-2 et sa fiche IR3 (le montant est la part non consommée de l'exercice, ou de la part d'une convention pluriannuelle rattachée à l'exercice : d'où une proposition que le trésorier corrige), art. 132-3 (les utilisations sont créditées en 789 à mesure que le projet est réalisé), art. 320-2 (comptes). Elles sont citées dans `lib/dedicated-funds/proposal.ts`.

### Proposition

`proposeClosureEntry` (`proposal.ts`, calcul pur) lit, pour une étiquette, le résultat analytique R de l'exercice, les ressources étiquetées de l'exercice par nature (74 donne 194, 755 donne 195, 754 donne 196, le don manuel 75411 compris) et le fonds A à l'ouverture :

- R positif : un report de min(R, ressources étiquetées), sur la nature de la ressource ;
- R négatif : une utilisation de min(-R, A), sur la nature du fonds ; sans fonds, pas de proposition ;
- R nul : pas de proposition ;
- une écriture porte une seule nature : des ressources (report) ou un fonds (utilisation) de natures différentes n'ont pas de proposition, ni un R positif sans ressource 74, 755 ou 754 étiquetée.

Chaque absence de proposition a sa raison en français, donnée par `proposal.ts` (une étiquette sans aucune ligne de classe 6 ou 7 sur l'exercice n'a pas de raison : la page affiche « - »). `checkClosureAmount` refuse un montant nul ou négatif, un report au-dessus des ressources étiquetées de l'exercice et une utilisation au-dessus du fonds à l'ouverture ; la boîte de dialogue et l'API ont le même texte.

`getDedicatedFunds` ajoute à chaque fonds `closure` : la proposition, les écritures 689x et 789x de l'exercice étiquetées sur le fonds (brouillons et validées) et l'entrée de calcul. Elle n'y met pas de proposition quand l'exercice est clôturé, quand l'étiquette ou l'axe est archivé (le service refuserait la ligne) ou quand l'exercice a déjà une écriture pour ce fonds ; `fiscalYear.closed` porte l'état de l'exercice.

### Écriture

`prepareFundEntry` (`prepare-fund-entry.service.ts`) crée une écriture en brouillon dans le journal OD, datée du dernier jour de l'exercice :

| Type | Libellé | Lignes |
| --- | --- | --- |
| Report | `Report en fonds dédiés : <étiquette>` | débit 689x, crédit 19x |
| Utilisation | `Utilisation de fonds dédiés : <étiquette>` | débit 19x, crédit 789x |

La ligne 689x ou 789x est étiquetée à 100 % sur le fonds, par le code des écritures créées avec leurs étiquettes (`createEntryInTx`, donc avec la ligne d'audit `ANALYTIC_ALLOCATIONS_UPDATE`) ; l'action `PREPARE_DEDICATED_FUND_ENTRY` est aussi consignée. Les comptes et le journal OD manquants sont créés comme dans `prepareYearEndEntries`, avec les libellés officiels de `anc-2018-06-overrides.ts`. Le montant corrigé est celui de l'écriture : pas de nouvelle table.

- Idempotent : un exercice qui a déjà une ligne 689x ou 789x étiquetée sur le fonds (brouillon ou validée) ne reçoit rien et la réponse est l'écriture existante (`created: false`). Une fois le brouillon supprimé, la proposition revient.
- Elle passe sous le verrou de la ligne de l'exercice (`lockFiscalYearRow`) : deux demandes simultanées créent une seule écriture. Un exercice clôturé est refusé (`ClosedFiscalYearError`, 409).
- 400 pour un montant refusé ou une nature introuvable (même texte que la page), 404 pour une étiquette ou un exercice d'une autre société, 409 pour une société qui n'est pas une association et pour une étiquette ou un axe archivé.
- Le solde de clôture du fonds ne change qu'à la validation du brouillon : `getDedicatedFunds` ne lit que les écritures validées.

## API et droits

| Route | Droit | Réponse |
| --- | --- | --- |
| `GET /api/dedicated-funds?companyId=&fiscalYearId=` | `reports:read` | `unsupportedReason` (société qui n'est pas une association), exercices (le plus récent d'abord), rapport de l'exercice demandé, à défaut l'exercice actif |
| `POST /api/dedicated-funds/axis` | `ledger:manage` (comme créer un axe) | `{ axis, created }` |
| `POST /api/dedicated-funds/entries` `{ companyId, fiscalYearId, tagId, kind: 'report' \| 'utilisation', amountCents }` | `entries:create` | `{ entryId, created, status, kind, amountCents }`, 201 à la création, 200 quand l'écriture existait |

Un exercice d'une autre société répond 404. Les routes sont hors du serveur MCP (`lib/mcp/route-coverage.ts`) : le trésorier corrige le montant proposé et vérifie le brouillon dans Kledg.

## Page

`/fonds-dedies`, entrée « Fonds dédiés » du groupe États, après « Résultat analytique », pour les associations seulement (fonction de navigation `association`, `lib/companies/nav-features.ts`). Elle n'est ni dans le mode Standard ni dans le mode simple. L'URL reste accessible à une société, qui reçoit le refus « Fonds dédiés non applicables » avec la raison de l'API.

États, dans l'ordre où la page les teste : chargement (squelette), erreur (« Réessayer » relance cette seule requête), société sans droit aux fonds dédiés, aucun exercice, aucun axe (création en un clic, sans boîte de dialogue ; sans `ledger:manage` le bouton est désactivé et une note le dit), axe sans étiquette (« Aucun projet suivi »), tableau. Un axe archivé ajoute une alerte au-dessus du tableau ; les soldes restent lisibles.

Le tableau a huit colonnes (Projet, Nature, À l'ouverture, Reports, Utilisations, À la clôture, Résultat de l'exercice, Écriture de clôture). Une étiquette de plusieurs natures montre une ligne « dont » par nature sous sa ligne. Une clôture négative porte le badge « Solde négatif ». Sous 1024 px de largeur de conteneur, chaque projet devient une carte (`funds-layout.ts`) et la colonne « Écriture de clôture » en est la dernière ligne.

La colonne « Écriture de clôture » montre, pour chaque projet, le premier cas qui s'applique : les écritures de l'exercice (« Report de X » ou « Utilisation de X », le badge Brouillon ou Validée, le lien « Voir l'écriture », et pour un brouillon « Le solde se met à jour à la validation. »), « Exercice clôturé », « Projet archivé : ... », la proposition avec le bouton « Préparer l'écriture », la raison de l'absence de proposition, ou « - ». Le bouton ouvre une boîte de dialogue (`fund-entry-dialog.tsx`) : le montant prérempli avec la proposition, son maximum, et le récapitulatif de l'écriture (journal, date, libellé, comptes, débit et crédit) qui suit le montant. Un montant refusé s'affiche sous le champ sans requête ; une erreur de l'API s'affiche dans la boîte, qui reste ouverte. Au succès la boîte se ferme, le tableau est relu et le focus va sur le lien de l'écriture. Sans `entries:create` le bouton est désactivé et une note le dit une fois au-dessus du tableau.

## Limites

- La proposition lit le résultat de l'exercice du projet : une convention pluriannuelle dont seule une part se rattache à l'exercice se corrige à la main dans la boîte de dialogue (art. 132-2, IR3). Les transferts entre fonds, les remboursements aux financeurs (art. 132-3 et 132-4) et l'étalement d'un fonds sur l'amortissement d'une immobilisation ne sont pas proposés.
- Une étiquette dont les ressources ou le fonds relèvent de plusieurs natures n'a pas de proposition : créez une étiquette par financement, ou passez l'écriture depuis la page des écritures.

- Un fonds qui existait avant l'arrivée de l'association dans Kledg (solde repris à l'ouverture sur 194 à 196) ne peut pas recevoir d'étiquette, les lignes de classe 1 n'étant pas étiquetables : son solde reste dans la ligne « Sans étiquette ».
- La ligne « Sans étiquette » dépend de l'écriture d'ouverture : tant que l'exercice n'a pas reçu le report des soldes de l'exercice précédent, le solde des comptes 19x ne contient que ses propres mouvements.
- La page ne dit pas quel axe est l'axe des fonds une fois renommé : `purpose` n'est pas exposé par `AnalyticAxisView`.
