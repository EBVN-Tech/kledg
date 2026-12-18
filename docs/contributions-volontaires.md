# Contributions volontaires en nature

Il n'y a pas encore de guide d'utilisation de cette fonctionnalité sur le site. Cette page décrit son fonctionnement technique : code, règles, limites d'implémentation.

Une association valorise hors bilan le bénévolat, les dons et les prestations reçus gratuitement, dans les comptes de classe 8 (comptes 86 et 87). Le règlement ANC 2018-06 les présente au pied du compte de résultat (art. 211-3, deux colonnes de totaux égaux), en deux tableaux dont les lignes sont fixées par l'art. 422-1. Ces montants ne changent pas l'excédent ou le déficit : ils ne sont ni des produits ni des charges.

Cette page couvre ce que le compte de résultat affiche. La saisie des contributions, le contrôle de clôture et les notes d'annexe sont décrits avec leurs propres fonctionnalités.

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

## Limites

- Le bloc lit les soldes de classe 8 tels que saisis : Kledg n'en valorise pas encore le contenu et ne vérifie pas ici que les totaux 86 et 87 sont égaux.
- L'export Excel n'a pas de colonne N-1.
