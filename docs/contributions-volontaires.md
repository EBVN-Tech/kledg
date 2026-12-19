# Contributions volontaires en nature

Il n'y a pas encore de guide d'utilisation de cette fonctionnalité sur le site. Cette page décrit son fonctionnement technique : code, règles, limites d'implémentation.

Une association valorise hors bilan le bénévolat, les dons et les prestations reçus gratuitement, dans les comptes de classe 8 (comptes 86 et 87). Le règlement ANC 2018-06 les présente au pied du compte de résultat (art. 211-3, deux colonnes de totaux égaux), en deux tableaux dont les lignes sont fixées par l'art. 422-1. Ces montants ne changent pas l'excédent ou le déficit : ils ne sont ni des produits ni des charges.

Cette page couvre ce que le compte de résultat affiche, la saisie des contributions et le contrôle de clôture. Les notes d'annexe sont décrites avec leur propre fonctionnalité.

## Au compte de résultat

Le bloc est hors de la disposition modifiable du compte de résultat. `buildIncomeStatement` ne place que les classes 6 et 7 ; les dispositions enregistrées, `classifyLayout`, les empreintes de disposition et l'éditeur de disposition ne changent pas.

- `lib/reports/statements/volunteer-contributions.ts` (pur, sans accès à la base) : `buildVolunteerContributions` lit les soldes de classe 8 déjà renvoyés par `loadStatementAccounts` (écritures validées de l'exercice, journal de clôture CL exclu, comme le reste de l'état) et rend le bloc, ou `null`. `compareVolunteerContributions` met N et N-1 en regard, ligne par ligne (par côté et par libellé), pour l'écran et le PDF.
- `generateIncomeStatement` (`lib/reports/income-statement/generate-income-statement.service.ts`) joint le bloc dans `IncomeStatementData.volunteerContributions` quand la forme juridique est une association (`statementModelOf(legalType) === 'anc-2018-06'`). Pour une société, la valeur est `null`, quels que soient ses soldes de classe 8.

### Lignes

Montants en centimes. Chaque ligne lit un compte et ses sous-comptes ; un sous-compte (8641) va sur la ligne dont le préfixe listé est le plus long (864).

| Côté | Ligne | Compte | Solde |
|---|---|---|---|
| Par catégorie | Dons en nature | 870 | crédit moins débit |
| Par catégorie | Prestations en nature | 871 | crédit moins débit |
| Par catégorie | Bénévolat | 875 | crédit moins débit |
| Par destination | Secours en nature | 860 | débit moins crédit |
| Par destination | Mises à disposition gratuite de biens | 861 | débit moins crédit |
| Par destination | Prestations en nature | 862 | débit moins crédit |
| Par destination | Personnel bénévole | 864 | débit moins crédit |

Chaque côté a une ligne `Total`. Les intitulés des lignes sont ceux de l'ANC ; « Par catégorie » (crédité par nature) et « Par destination » (débité par emploi) sont les mots de Kledg pour les deux côtés (art. 211-1).

Sources : règlement ANC 2018-06, art. 211-3 (classe 8 au pied du compte de résultat), art. 422-1 (lignes du bloc), art. 410-2 (un bloc sans montant est omis), art. 320-2 (comptes).

### Cas particuliers

- **Compte hors liste.** Un solde sur un compte 86 ou 87 sans ligne propre (8651, 872) est compté dans le `Total` de son côté, et le bloc porte un avertissement qui nomme le compte : `Compte 8651 sans ligne dans ce bloc, son solde est compté dans le total.` L'écran, le PDF et l'Excel l'affichent.
- **Bloc vide.** Quand tous les soldes 86 et 87 de l'exercice sont à zéro, le bloc est `null` et rien ne s'affiche (art. 410-2). Si seul l'exercice N-1 a des montants, le bloc s'affiche avec N à zéro.
- **N-1.** La colonne N-1 de l'écran reprend le compte de résultat de l'exercice précédent (`usePreviousStatement`). Sans exercice précédent ou si son chargement échoue, les cellules N-1 restent vides ; si N-1 est chargé sans bloc, elles valent `0,00 €`.

### Écran, PDF, Excel

- Page `app/(company)/[companyId]/reports/income-statement/page.tsx` : une carte « Contributions volontaires en nature » sous « Excédent ou déficit », deux tableaux (`StatementTable`) avec les colonnes « Exercice N » et « Exercice N-1 ». « Masquer les lignes à zéro » s'applique aux lignes (jamais aux `Total`) et son compteur les inclut.
- PDF (`lib/pdf/templates/income-statement-pdf.tsx`) : le bloc est imprimé après le résultat, en un seul morceau, avec N et N-1.
- Excel (`generate-excel-export.service.ts`) : les lignes sont sous « RÉSULTAT NET » dans la feuille « Résultat », après une ligne vide. Comme les autres feuilles de cet export, elle n'a que la colonne N.

## Saisie

Une association valorise une contribution depuis la page « Contributions en nature » (menu États, après « Fonds dédiés », fonctionnalité `association`). Kledg ne propose ni taux ni barème : la base de valorisation est celle de l'association (IR sous l'art. 431-10 : base vérifiable, méthode appliquée de façon constante), d'où le taux et sa source obligatoires pour le bénévolat.

La valorisation crée une seule écriture en **brouillon** dans le journal OD, du même montant au débit d'un compte 86 et au crédit d'un compte 87 : les deux totaux restent égaux (art. 211-3). L'écriture est la seule trace : les heures, le taux et la source vivent dans son libellé, il n'y a pas de table. Un brouillon ne compte ni dans les totaux de la page ni dans le compte de résultat tant que le trésorier ne l'a pas validé, comme toute écriture. Les comptes 86 et 87 manquants et le journal OD sont créés comme le fait `prepareYearEndEntries`.

| Nature | Crédit (par catégorie) | Débit (par destination) | Montant | Libellé |
|---|---|---|---|---|
| `benevolat` | 875 | 864 (fixe) | heures × taux, arrondi au centime, demi vers le haut | `Bénévolat : 120 h × 15,00 € (SMIC horaire brut 2026)` |
| `prestations` | 871 | 862, au choix 860, 861, 862 ou 864 | saisi | `Prestations en nature : {description}` |
| `dons` | 870 | 860, au choix 860, 861, 862 ou 864 | saisi | `Dons en nature : {description}` |

- `lib/volunteer-contributions/kinds.ts` (pur) : natures, comptes, `parseHoursHundredths`, `valueVolunteerHours` (arithmétique entière : centièmes d'heure × centimes), `volunteerLabel`, bornes (au plus 100 000 h, 9 999,99 € de l'heure, 999 999 999,99 € par écriture, source 120 caractères, description 200).
- `create-volunteer-contribution.service.ts` : `createVolunteerContribution(companyId, input)`. La date par défaut est le dernier jour de l'exercice, l'exercice par défaut est l'exercice ouvert. Refus : société (409, « non gérées »), exercice clôturé (409), exercice d'une autre société (404), compte de destination hors 860, 861, 862 et 864 (400), taux ou source absents pour le bénévolat (400), heures, taux ou montant nuls ou négatifs, plus de deux décimales (400), date hors de l'exercice (400). Ligne d'audit `VOLUNTEER_CONTRIBUTION_CREATE`.
- `list-volunteer-contributions.service.ts` : les écritures de l'exercice qui touchent un compte 86 ou 87 (journal CL exclu), avec leur statut, et les deux totaux. Les totaux ne comptent que les écritures **validées** (86 : débit moins crédit, 87 : crédit moins débit), comme le compte de résultat et le contrôle de clôture ; les brouillons sont listés et comptés à part. La réponse porte l'état clôturé de l'exercice.
- `GET` et `POST /api/volunteer-contributions` : lecture avec `entries:read`, création avec `entries:create`. Routes exclues du serveur MCP (`lib/mcp/route-coverage.ts`).
- Page `app/(company)/[companyId]/contributions-en-nature/page.tsx` et `components/features/volunteer-contributions/` : totaux, avertissement d'écart, bandeau des brouillons, tableau (lien vers chaque écriture), dialogue « Valoriser une contribution » (trois natures, montant calculé à la frappe, libellé en aperçu, confirmation avant d'abandonner une saisie). Les règles de saisie du dialogue (`contribution-form.ts`) reprennent celles de l'API.

## Clôture

Le contrôle de clôture (`validate-fiscal-year-closure.service.ts`) ne dit rien sur les comptes 86 et 87 d'une association quand le total 86 (débit moins crédit) égale le total 87 (crédit moins débit), sur les écritures validées. Quand ils diffèrent, il donne un seul avertissement avec les deux totaux et l'art. 211-3 du règlement ANC 2018-06. Les autres comptes de classe 8 (80, 88, 89) gardent l'avertissement par compte : ils ne sont pas reportés sur l'exercice suivant. Pour une société, le contrôle est inchangé : un solde sur 864 donne l'avertissement par compte.

## Limites

- Le bloc lit les soldes de classe 8 tels que saisis, quelle que soit leur origine : une écriture passée à la main sur un compte 86 ou 87 y figure comme une contribution valorisée. Le contrôle de clôture vérifie que les totaux sont égaux.
- La saisie ne modifie ni ne supprime une contribution : un brouillon se corrige ou se supprime comme toute écriture, une écriture validée par une contre-passation.
- Pas de barème de taux, pas de lien avec les notes de frais ni avec le barème des bénévoles.
- L'export Excel n'a pas de colonne N-1.
