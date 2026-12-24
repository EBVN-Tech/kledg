# Associations (loi 1901)

Cette page décrit le fonctionnement technique du support des associations loi 1901, tel qu'il est fusionné sur `main` : code, règles, limites d'implémentation. Les guides d'utilisation sont sur le site, pas ici.

Kledg crée une association avec sa forme juridique, son SIREN et, si elle en a un, son numéro RNA. Il lui montre un menu sans les modules des sociétés, dit « non soumise » pour l'impôt sur les sociétés, et refuse de calculer ce qu'il ne sait pas encore faire pour une association (approbation des comptes, rémunération, capital). Il crée le plan de comptes du règlement ANC 2018-06, présente un bilan et un compte de résultat à son modèle (avec l'exercice précédent) et comptabilise l'affectation de l'excédent ou du déficit votée par l'assemblée générale (réserves pour projet de l'entité, report à nouveau). Une société existante ne change pas : toute règle ci-dessous est gardée par `legalType === 'ASSOCIATION'`.

## Forme juridique

- `CompanyLegalType.ASSOCIATION` (`prisma/schema.prisma`) et la colonne `companies.rna` (texte nul), ajoutées par la migration `20270122090000_association_legal_form`. `siren` reste obligatoire et unique, comme pour une société.
- `lib/companies/legal-forms.ts` : `ASSOCIATION` est dans `LEGAL_TYPES` et `LEGAL_FORMS` (étiquette « Association ») ; `NAME_TOKENS` retire le mot « Association » du nom affiché (« Association EBVN » s'affiche « EBVN », le nom enregistré ne change pas).
- Codes INSEE : `legalTypeFromNatureJuridique` rattache toute la catégorie 92 (« Association loi 1901 ou assimilé » : 9210, 9220, 9221, 9222, 9223, 9224, 9230, 9240, 9260...) à `ASSOCIATION`. Le code ne fait que préremplir l'assistant : l'utilisateur peut changer la forme. 9240 (congrégation) est rattaché aussi, sans préremplir de régime de culte. Source : nomenclature INSEE des catégories juridiques, catégorie 92.
- Création : l'assistant propose Association (étapes Identité, Exercice et TVA, Vérifier : ni capital, ni impôt sur les sociétés). `CreateCompanySchema` (`lib/companies/company-wizard.ts`) refuse pour une association un régime d'IS, des parts et des associés ; `vatRegime: null` n'est accepté que pour une association. La création passe par `createCompany` (`lib/companies/create-company.service.ts`).

## Numéro RNA

`lib/companies/rna.ts` : forme « W » suivie de 9 chiffres (`RNA_PATTERN`), normalisée avant contrôle (espaces retirés, majuscules : « w123 456 789 » devient « W123456789 »). Il est facultatif et non unique. Une association le saisit à la création et le modifie dans Informations (`PATCH /api/companies/[id]`, `updateCompany` dans `lib/companies/manage-company.service.ts`) ; une chaîne vide ou `null` l'efface. Un RNA d'un autre format est refusé (`RNA_FORMAT_MESSAGE`), et un RNA pour une autre forme aussi (`RNA_ONLY_ASSOCIATION_MESSAGE`).

Limite : un RNA déjà enregistré n'est pas effacé quand la forme quitte `ASSOCIATION` sans que `rna` soit envoyé ; la route PATCH préfixe ses messages d'erreur du nom du champ (`rna : ...`).

## Régime de culte

`companies.worshipRegime` (texte nul, contrainte `companies_worship_regime_check`, migration `20270128090000_worship_regime`) dit sous quelle loi l'association exerce un culte : `law-1905` (association cultuelle, loi du 9 décembre 1905), `law-1907` (association loi 1901 qui exerce aussi un culte, loi du 2 janvier 1907) ou nul, la valeur par défaut. Valeurs, textes affichés et messages : `lib/companies/worship-regime.ts` (module pur).

- Le réglage se choisit sur la page Informations, dans le groupe de boutons radio « Régime de culte », pour une association seulement (« Aucun » par défaut). Choisir le régime de 1907 affiche aussitôt un avertissement : Kledg ne présente pas les activités cultuelles à part. Changer de forme juridique masque le champ sans perdre le choix tant que rien n'est enregistré ; enregistrer une autre forme l'efface. L'assistant de création ne le demande pas. L'outil MCP `update_company_settings` (section `company`) accepte `worshipRegime`, repris du schéma de la route et soumis aux mêmes contrôles ; sa description ne le cite pas.
- `PATCH /api/companies/[id]` enregistre `law-1905`, `law-1907` ou nul (`''` efface) et refuse toute autre valeur, ainsi qu'un régime sur une société qui n'est pas une association (forme envoyée dans l'appel, sinon enregistrée), avec une erreur 400 en français. Quitter la forme `ASSOCIATION` efface le régime, même si l'appel ne l'envoie pas ; un appel sans `worshipRegime` garde celui d'une association.
- `keepsForeignResources(company)` (forme `ASSOCIATION` et régime non nul) est le seul endroit qui décide si les obligations s'appliquent. La fonction de navigation `foreignResources` la suit ; aucune entrée du menu ne l'utilise encore.

Les deux régimes tiennent l'état séparé des avantages et ressources provenant de l'étranger (loi de 1905 art. 21, loi de 1907 art. 4 et 4-1, règlement ANC 2018-06 art. 434-1, ajouté par le règlement ANC 2022-04). Seul le régime de 1907 présente séparément les activités cultuelles (ANC 2018-06 art. 531-1 et 531-2).

Limites : Kledg ne construit pas encore l'état séparé des ressources de l'étranger. Il ne présente pas séparément les activités cultuelles d'une association du régime de 1907 (la page Informations le dit). Le régime d'Alsace-Moselle (code civil local art. 79-V) n'est pas géré.

## Assujettissement à la TVA

Une association à but non lucratif n'est pas assujettie à la TVA (BOI-TVA-CHAMP-30-10-30-10) ; une association qui a une activité lucrative soumise à la TVA l'est.

- Par défaut, non assujettie : l'assistant demande si l'association est assujettie, réponse « non » par défaut. « Non » envoie `vatRegime: null`, et `createCompany` enregistre `isVatExempt = true`, `vatExemptReason = 'Association non assujettie à la TVA'` (`ASSOCIATION_VAT_EXEMPT_REASON`) et `vatRegime = null`. Sans régime de TVA, le moteur d'échéances ne crée aucune échéance de TVA.
- « Oui » : l'utilisateur choisit le régime (franchise, réel simplifié, réel normal) comme une société, et `isVatExempt` reste faux.
- Elle devient ou cesse d'être assujettie par le réglage existant « exonérée de TVA » de la page Informations (`isVatExempt`), et par son régime de TVA. Le menu suit au rafraîchissement de la page (`router.refresh()` après l'enregistrement).

## Menu : fonctions de navigation

`lib/companies/nav-features.ts` (`listNavFeatureRefs`) calcule, pour les sociétés demandées, les références (identifiant et slug) qui ont droit à chaque entrée marquée d'une `feature` dans `components/layout/nav-config.ts` ; `companyNavGroups` (`components/layout/nav-main.tsx`) filtre le menu avec elles. Les fonctions sont des capacités positives :

| Fonction | Entrée | Qui la a |
|---|---|---|
| `shareholders` | Composition du capital, Rémunération et dividendes, Dividendes versés | toute forme sauf association |
| `corporateTax` | Impôt sur les sociétés | toute forme sauf association |
| `liasse` | Liasse fiscale, Frais généraux | toute forme sauf association |
| `vat` | Déclarations de TVA | toute société, et une association assujettie |
| `vatCoefficient` | Coefficient de déduction de TVA | règle inchangée, sauf association non assujettie |
| `payrollTax` | Taxe sur les salaires | l'ancienne règle de `vatCoefficient`, y compris pour une association non assujettie |
| `training` | Bilan pédagogique et financier | inchangée (organisme de formation) |
| `foreignResources` | aucune pour l'instant | une association avec un régime de culte |

Une association non assujettie garde la taxe sur les salaires (CGI art. 231), d'où la fonction `payrollTax` séparée du coefficient. Les pages masquées restent accessibles par leur adresse (aucune garde de page), gardent leur titre dans le fil d'Ariane et n'ont pas de case dans « Personnaliser le menu ». Détail du menu : [modes-et-menu.md](modes-et-menu.md) ; l'organisme de formation, [organisme-de-formation.md](organisme-de-formation.md).

## Impôt sur les sociétés : non soumise

La forme juridique décide avant tout régime enregistré. `profitTaxationOf` (`lib/companies/profit-taxation.ts`) répond `ProfitTaxationKind = 'not-subject'` (base `legal-form`) pour une association, assujettie à la TVA ou non ; `corporateTaxStatusOf` et `loadCorporateTax` (`lib/corporate-tax/load-corporate-tax.service.ts`) donnent le statut `not-subject` avec le motif `association`, même sans exercice. La page affiche « Association non soumise à l'impôt sur les sociétés ». Source : BOI-IS-CHAMP-10-50-10-10 (organismes sans but lucratif). Détail : [impot-societes.md](impot-societes.md).

## Refus propres aux associations

Chaque refus est décidé dans `lib/` et transmis en texte aux pages et aux routes ; aucun calcul ni résultat chiffré n'est produit.

| Sujet | Où | Message |
|---|---|---|
| Approbation des comptes | `unsupportedReason`, `lib/approval/legal-regime.ts` | « L'approbation des comptes n'est pas encore gérée pour les associations dans Kledg. » |
| Rémunération et dividendes | `loadRemuneration`, `lib/remuneration/load-remuneration.service.ts` (`unsupported-form`) | « La rémunération et les dividendes ne sont pas gérés pour les associations dans Kledg. » |
| Capital | `capitalUnsupportedReason`, `lib/reports/capital-composition/compute.ts` | « Une association n'a pas de capital social : la composition du capital ne la concerne pas. » |

La page Informations ne rend pas la carte « Capital social » pour une association et n'envoie ni `totalShares`, `shareNominalValue` ni `shareCapital` à l'enregistrement. L'outil MCP `get_capital_composition` renvoie le motif du tableau dans `unsupportedReason` (texte et contenu structuré).

L'affectation du résultat n'est plus refusée : un excédent va aux réserves pour projet de l'entité (1068) et au report à nouveau, un déficit au 119, jamais de dividendes (`planAllocation` avec l'option `association`, `lib/accounting/result-allocation/compute.ts`). Détail de l'approbation et de l'affectation : [approbation-des-comptes.md](approbation-des-comptes.md) ; de la rémunération : [remuneration-dividendes.md](remuneration-dividendes.md).

## Échéances

Le moteur d'échéances (`lib/deadlines/engine.ts`) ne crée pour une association ni approbation des comptes, ni dépôt au greffe, ni acomptes et solde d'IS, ni liasse : l'association n'est pas dans l'ensemble des formes qui déposent leurs comptes (`ACCOUNTS_FILING_FORMS`) et n'a pas de régime d'IS. Un test le verrouille, assujettie ou non (`lib/deadlines/__tests__/engine.test.ts`, bloc `association`). Les autres échéances (CFE, par exemple) restent. Détail : [echeances.md](echeances.md).

## Vocabulaire

`termsOf(legalType)` (`lib/companies/vocabulary.ts`, module pur) donne `entity`, `entityLabel`, `profit` et `loss` : « association », « Association », « Excédent », « Déficit » pour une association, « société », « Société », « Bénéfice », « Perte » pour toute autre forme, forme absente comprise. Il est appliqué écran par écran, jamais en remplacement global : l'assistant, le libellé du groupe `societe` du menu et de son éditeur (l'identifiant du groupe ne change pas, donc les préférences enregistrées s'appliquent), les deux messages du premier exercice (`checkFirstFiscalYear` reçoit `legalType` : « l'association » à la place de « la société »), le badge du résultat et l'état vide du tableau de bord ([tableau-de-bord.md](tableau-de-bord.md)).

## Règlement ANC 2018-06 : plan de comptes, états, affectation

Une association tient ses comptes selon le règlement ANC n° 2018-06 : le PCG s'applique, sauf les comptes propres énumérés à l'article 320-2 (art. 111-2 et 320-1). Kledg garde donc une surcouche du PCG, pas un second plan (ADR 0001 du vault, `Kledg/adr/`), et un modèle d'états à part (ADR 0002). Source des libellés et des modèles : règlement ANC 2018-06 consolidé, Recueil des normes comptables, secteur non lucratif, version du 1er janvier 2026. Toute règle ci-dessous est gardée par la forme `ASSOCIATION` ; une société garde le PCG, ses états et ses mots.

### Plan de comptes

- **Surcouche** : `ANC_2018_06_ACCOUNTS` (`lib/accounting/anc-2018-06-overrides.ts`) contient les 117 entrées de l'article 320-2 (21 intitulés à deux chiffres, 96 comptes), recopiées telles quelles, plus 120 « Résultat de l'exercice - excédent » et 129 « Résultat de l'exercice - déficit » (art. 131-3). Chaque entrée porte son article (`source`). Trois retouches typographiques seulement : le séparateur après le numéro est retiré, les apostrophes sont droites, 6521 commence par une majuscule.
- **Application** : `chartAccountsFor(legalType)` rend `PCG_ACCOUNTS` lui-même pour toute autre forme. Pour une association, un compte du PCG que la liste nomme prend le libellé du règlement (29 comptes : 102 « Fonds propres sans droit de reprise », 455 « Partenaires - comptes courants », 754 « Ressources liées à la générosité du public », 756 « Cotisations », 1068 « Réserves pour projet de l'entité »...) et les autres entrées s'ajoutent sous leur plus proche parent (73 comptes, dont 4681 « Frais des bénévoles », 75411 « Dons manuels », 75412 « Abandons de frais par les bénévoles », les classes 19, 689, 789, 86 et 87) : 862 comptes pour le PCG, 935 pour une association. Les autres comptes du PCG restent tels quels.
- **Comptes jamais facultatifs** : `isOptionalChartAccount` garde, pour une association, tout compte de la liste et ses ancêtres même quand les comptes facultatifs (classe 8 et numéros de plus de quatre chiffres) sont exclus : 75411, 4681, 86x, 87x et l'intitulé de la classe 8 sont toujours créés. La règle du PCG ne change pas pour une société.
- **Où le plan est créé** : `seedPCG` (`prisma/seeds/pcg.ts`) et `completePcgChart` (`lib/accounting/pcg-chart.service.ts`) lisent la forme de l'entreprise et appliquent ce plan, donc chacun de leurs appelants le reçoit : création de l'entreprise, création d'un exercice, `POST /api/accounts/seed-pcg`, vérification de conformité du plan, outil MCP du plan. Relancer la création met à jour les comptes existants (upsert sur entreprise, code et exercice) : ni doublon, ni compte utilisé qui change de numéro.
- **Cessions d'immobilisations** : en 2026, 657 est « Aides financières » pour une association ; la valeur comptable des immobilisations cédées passe par 652 (art. 320-2). `lib/fixed-assets/disposal.ts` écrit 652 pour une association (`DISPOSAL_ACCOUNTS.associationBookValue`) et 657 pour toute autre forme.
- **Autres numéros câblés** : 455 (rémunération, refusée), 706 et 707 (même sens), `lib/liasse/value-added.ts` (754 et 756 en dur, liasse masquée pour une association).

### Bilan et compte de résultat

- **Un modèle par état** : `statementModelOf(legalType)` (`lib/reports/statements/statement-model.ts`) répond `anc-2018-06` pour une association, `pcg` sinon. Le règlement n'a qu'un modèle : la même disposition sert les variantes `complete` et `simplified` (77 lignes au bilan, 59 au compte de résultat, dans les deux).
- **Dispositions par défaut** : `default-anc-2018-06-config-2026.ts` dans `lib/reports/balance-sheet/config` (art. 421-1) et `lib/reports/income-statement/config` (art. 422-1). Les lignes suivent l'ordre et les libellés du règlement ; la note de chaque ligne cite son article (« ANC 2018-06 art. 421-1 » ou « art. 422-1 »). Les lignes que le tableau ne montre pas mais dont le plan a besoin (fonds commercial, autres immobilisations, avances et acomptes) sont des subdivisions d'une rubrique, permises par l'article 410-2 : leur note le dit. Les lignes « dont » (dons en nature, parrainages) sont des sous-lignes d'une somme avec une sous-ligne « Autres », pour qu'aucun montant ne soit compté deux fois.
- **Choix de la disposition** : `createDefaultBalanceSheetConfig` et `createDefaultIncomeStatementConfig` prennent la disposition de la forme de l'entreprise ; `default-rules.ts` reçoit le modèle ; `classifyLayout` (`lib/reports/statements/layout-upgrade.ts`) reconnaît la disposition associative : une disposition intacte est « par défaut », pas « personnalisée ». Le compte 10232 « Dotations non consomptibles complémentaires » va aux « Fonds propres complémentaires » des fonds propres sans droit de reprise (art. 320-2) ; 1021, 1022 et 10231 restent aux « Fonds propres statutaires ». Une disposition d'association intacte d'avant ce changement est reconnue par son empreinte (`PREVIOUS_DEFAULT_FINGERPRINTS`) et mise à niveau.
- **Calcul** : par préfixe de compte, comme pour une société (`lib/reports/statements/allocation.ts`) : le préfixe le plus précis gagne, un compte propre à l'association (75411, 4681, 19x...) tombe sur la ligne du modèle qui le cite, aucun solde n'est perdu ni compté deux fois. Les tests de couverture passent sur tout le plan d'une association (`anc-2018-06-balance-sheet.test.ts`, `anc-2018-06-income-statement.test.ts`).
- **Codes de formulaire** : les lignes d'une association n'en portent pas, sauf les totaux et résultats intermédiaires qui valent une case des formulaires 2052 et 2053 (FR, GF, GG, GP, GU, GV, GW, HD, HH, HI, HJ, HK, HL, HM, HN) et la ligne du résultat au passif (DI), pour que les formules de résultat et la recherche de la ligne du résultat fonctionnent sans changement. Les écrans et les PDF n'impriment pas de code de formulaire pour une association.
- **Colonne N-1** : l'écran et le PDF d'une association montrent l'exercice N et l'exercice N-1 (art. 421-1 et 422-1) ; à l'actif, N-1 n'a que le Net. N-1 est lu avec la même disposition que N, donc avec les mêmes identifiants de ligne ; il est vide pour le premier exercice, sans erreur. Les écrans prennent l'exercice dont l'année est la plus grande sous celui affiché (`previousFiscalYear`, les années peuvent sauter) ; les PDF prennent, sans exercice précédent donné, le dernier exercice terminé avant le début de l'exercice imprimé (`findPreviousFiscalYearId`) ; un `previousFiscalYearId` donné qui ne se termine pas avant le début de l'exercice imprimé est refusé par une erreur 400 (`assertPreviousFiscalYear`). Code : `components/features/reports/statement-comparison.ts` (écrans), `lib/pdf/generate-*-pdf-data.service.ts` et `lib/pdf/previous-year.ts` (PDF). Les états d'une société ne changent pas.
- **Contributions volontaires en nature** : le bloc sous le résultat est construit, hors de la disposition modifiable (`volunteerContributions` de `IncomeStatementData`, art. 211-3 et 422-1 ; omis sans montant en N et N-1, art. 410-2). Détail : [contributions-volontaires.md](contributions-volontaires.md).

### Affectation du résultat

`planAllocation` avec l'option `association` (`lib/accounting/result-allocation/compute.ts`) : pas de réserve légale (`legalReserveApplies` est faux pour une association), pas de dividendes (loi du 1er juillet 1901, art. 1 : refus `ASSOCIATION_NO_DIVIDENDS`). Un excédent est débité du 120, la part choisie va aux réserves pour projet de l'entité (1068, art. 331-3), le report à nouveau débiteur antérieur (119) est apuré, le reste va au 110. Un déficit va au report à nouveau débiteur (119) seul, sans imputation sur des réserves (décision du propriétaire du 2026-12-11). Le refus de l'affectation posé par l'epic des associations est levé ; l'approbation des comptes reste refusée. Détail, messages et fenêtre : [approbation-des-comptes.md](approbation-des-comptes.md).

### Vocabulaire des états et de la clôture

Le bilan, le compte de résultat, la simulation de clôture et la fenêtre d'affectation disent « excédent » et « déficit » (art. 131-3), par `termsOf` (voir plus haut) ; les lignes du modèle disent « Excédent ou déficit de l'exercice ». La clôture écrit encore le résultat dans 120 et 129 avec les libellés du PCG quand elle doit créer le compte (`closing-entries.ts`) : un plan d'association a déjà 120 et 129 avec les libellés du règlement, que l'écriture garde. L'écran de clôture (`association-closing-wording.ts`) choisit le mot d'après le signe du résultat. Les montants affichés ne portent pas de signe : le mot le porte.

## Fonds dédiés et contributions volontaires en nature

Une association suit les ressources affectées à un projet et valorise le bénévolat et les dons en nature (règlement ANC 2018-06). Tout ce qui suit est gardé par la forme `ASSOCIATION` ; une association qui n'a ni fonds dédiés ni contributions volontaires ne voit aucun changement dans ses états, son annexe et sa clôture, et une société n'est pas touchée (test : `lib/accounting/__tests__/anc-2018-06-funds-dod.db.test.ts`).

- **Fonds dédiés** : un fonds est une étiquette de l'axe analytique « Fonds dédiés » (ADR 0004 du vault, `Kledg/adr/`), sans table. Soldes par étiquette, page `/fonds-dedies`, proposition du report ou de l'utilisation à la clôture, écriture préparée en brouillon (689x au débit et 19x au crédit pour un report, 19x au débit et 789x au crédit pour une utilisation ; jamais validée par Kledg). Détail : [fonds-dedies.md](fonds-dedies.md).
- **Contributions volontaires en nature** : une écriture en brouillon dans le journal OD, un compte 86 au débit et un compte 87 au crédit (même montant), saisie libre (heures et taux, ou montant) sans barème ; bloc au pied du compte de résultat ; au contrôle de clôture, un seul avertissement quand le total 86 diffère du total 87. Détail : [contributions-volontaires.md](contributions-volontaires.md).
- **Annexe** : deux notes ajoutées à l'annexe existante, « Fonds dédiés » (tableau de variation par origine et par projet) et « Contributions volontaires en nature » (montants et modalités de valorisation demandées au trésorier), omises quand elles n'ont rien à montrer. Détail : [annexe-et-2054.md](annexe-et-2054.md#notes-dune-association).

Sources : règlement ANC 2018-06, art. 132-1 à 132-4 (fonds dédiés), 211-1 à 211-4 (contributions volontaires en nature), 422-1 (bloc du compte de résultat), 431-6 (tableau des fonds dédiés), 431-10 (méthodes de valorisation).

## Dons

Un don est un crédit en 75411 « Dons manuels » (ANC 2018-06, art. 320-2). Une règle d'affectation peut marquer les écritures qu'elle crée comme des dons, avec une source.

- **Source** : `TransactionRule.donationSource`, `transfer` (virement reçu d'un donateur), `helloasso` (versement HelloAsso, un virement qui groupe plusieurs dons en ligne, ou un don lu sur HelloAsso une fois l'association connectée) ou nulle (règle ordinaire). Valeurs et type : `DONATION_SOURCES` et `DonationSource` (`lib/transactions/types.ts`). Colonne et contrainte `CHECK` ajoutées par la migration `20270123090000_donation_source`.
- **Écriture** : `AccountingEntry.donationSource` et `donationIssuer` (émetteur, 255 caractères au plus), nuls pour toute écriture qui ne vient pas d'une règle de don (saisie à la main, import, autre service). C'est l'écriture qui porte la source, pas la ligne : une écriture de règle a une seule ligne de produit, et l'epic des dons liste des écritures. `applyRule` (`lib/transactions/rule-executor.ts`) les écrit sur le brouillon, dans la transaction qui crée l'écriture : la source de la règle, et pour `transfer` le `counterpartyName` de la transaction bancaire comme émetteur (nul s'il n'y en a pas, sans erreur). Un versement `helloasso` donne une seule écriture, sans émetteur, même si la transaction a une contrepartie.
- **Libellé de la ligne** : quand la ligne de la règle n'a pas de description, la ligne de crédit reçoit `Don par virement : <émetteur>` (espace insécable avant les deux-points) (`Don par virement` sans émetteur) ou `Don HelloAsso`, et le grand livre de 75411 le restitue (`lib/reports/ledger/ledger.service.ts`, description de la ligne). La ligne de banque garde le libellé de la transaction.
- **Abandon de frais** : une écriture d'abandon de frais d'un bénévole (4681 au débit, 75412 au crédit) porte la source `expense_waiver` (`ENTRY_DONATION_SOURCES`, `lib/transactions/types.ts`), admise par la contrainte `accounting_entries_donationSource_check` (migration `20270126090000_expense_waivers`) mais refusée sur une règle (`DONATION_SOURCES` ne change pas). Voir [notes de frais](notes-de-frais.md#abandon-de-frais-enregistré).
- **Immuabilité** : une fois l'écriture validée, ni la source ni l'émetteur ne changent (déclencheur `kledg_guard_accounting_entry`, migration `20270123100000_donation_source_immutable`, erreur `KLEDG_IMMUTABLE_ENTRY`). Le hash de contenu ne les couvre pas : il porte sur les champs du FEC, et en ajouter un invaliderait les hash enregistrés.
- **Règle** : `donationSource` ne se pose que sur une règle d'une association (`createRule`, `updateRule` dans `lib/transactions/manage-rules.service.ts`, refus en français sinon, et pour toute valeur autre que les deux sources). Une mise à jour qui ne l'envoie pas garde la valeur, `duplicateRule` la copie. Les règles des sociétés ne changent pas.
- **Crédits seulement** : une règle avec une source ne correspond jamais à un débit, quelles que soient ses conditions (`lib/transactions/rule-matcher.ts`), et `prepareRuleEntry` la refuse encore sur un débit appliqué à la main : un débit « VIREMENT ... HELLOASSO » (frais, remboursement) n'est jamais comptabilisé en 75411 par elle.
- **HelloAsso connecté** : à partir de la date de bascule, chaque don est comptabilisé seul (débit 467100, crédit 75411, source `helloasso`) et le versement reçu en banque solde le compte 467100 sans source. `prepareRuleEntry` et `reconcileWithNewEntry` (boîte de rapprochement) refusent alors toute règle de don sur ce versement (409), « Versements HelloAsso » comprise. La date de bascule n'est acceptée que si chaque don est compté une seule fois : ni avant un virement HelloAsso déjà comptabilisé, ni entre un versement et l'arrivée de son virement en banque (les versements reçus avant la bascule restent tels quels). **Actualiser** comptabilise les paiements HelloAsso dans chaque exercice ouvert, à la date de chacun (Code de commerce art. L123-12 et L123-13), comme leurs versements ; les autres comptes bancaires restent limités à l'exercice ouvert le plus récent. Voir [connexions bancaires](connexions-bancaires.md#helloasso-directe-paiements-dune-association).
- **Deux chemins de comptabilisation** : `applyRule` et `reconcileWithNewEntry` (`lib/reconciliation/service.ts`, la boîte de rapprochement) écrivent la même source, le même émetteur et le même libellé de ligne, avec les fonctions `donationOf` et `donationLineDescription` de `lib/transactions/rule-executor.ts`. La boîte envoie le `ruleId` de la règle qui l'a préremplie, seulement tant que les lignes proposées sont inchangées : l'écriture reçoit la source de cette règle, dans la transaction qui la crée. Sans `ruleId`, avec une règle d'une autre société ou une règle sans source, les deux champs restent nuls. Un débit ne reçoit jamais de source par ce chemin : il est comptabilisé comme l'utilisateur l'a saisi, sans source. Une ligne de crédit à laquelle l'utilisateur a mis un libellé le garde.
- **Règles copiées** : la copie d'une règle depuis une autre société (`lib/rules-library/copy-rules.service.ts`) garde `donationSource` quand la société cible est une association, et copie la règle sans source pour toute autre forme juridique, sans échec (une source ne se pose que sur une règle d'association).
- **Pas de tiers** : appliquer une règle de don ne crée ni ne lie aucun tiers ; les donateurs ne deviennent pas des tiers.
- **Règles par défaut** : une association reçoit à sa création deux règles actives, journal BQ, crédits seulement, une ligne 75411 au crédit pour le montant total, `autoCreate` (les écritures restent des brouillons que le trésorier valide) : « Versements HelloAsso » (source `helloasso`, libellé contenant `helloasso`, priorité 10) et « Dons par virement » (source `transfer`, libellé « VIREMENT DE ... » ou « VIREMENT INSTANTANE DE ... », priorité 0). Décision du propriétaire : une association n'a pas d'autre revenu par virement, tout virement reçu est un don, sauf un versement HelloAsso, qui est un seul don de source HelloAsso (la priorité plus haute le sépare du virement dont le libellé commence aussi par « VIREMENT DE »). Un débit n'en déclenche aucune. Définitions et `ensureDefaultDonationRules(companyId)` : `lib/transactions/default-donation-rules.ts`, appelée par `createCompany` après le plan de comptes pour une association seulement ; elle passe par `createRule` et ne crée pas deux fois une règle de même nom et même source. Un échec est journalisé et n'empêche pas la création. Le motif du préréglage La Banque Postale (`LA_BANQUE_POSTALE_TRANSFER_PATTERN`, qui lit l'émetteur) utilise un lookahead que les règles refusent : la règle a son propre motif (`TRANSFER_LABEL_PATTERN`), testé sur les libellés de la fixture. Les règles se modifient, se désactivent et se suppriment comme les autres.

Limites : une association créée avant ces règles n'en reçoit pas (pas de migration de données) : elle crée les siennes. Les formes de libellé sont celles de La Banque Postale ; un virement reçu d'une autre banque n'est pas reconnu par la règle par défaut, et un virement de SumUp, qui suit le même libellé, est aussi pris pour un don. Le formulaire de règle ne montre pas encore la source ; il ne l'efface pas non plus (le champ absent garde la valeur). Seule l'application de la règle (`applyRule`, appelée par `applyRuleToTransaction` et par le rafraîchissement) écrit la source sur l'écriture : une écriture créée depuis la fenêtre de rapprochement avec les lignes suggérées par la règle n'en porte pas.

## Limites connues

- Association qui a un secteur lucratif imposé à l'impôt sur les sociétés : non gérée, l'IS dit « non soumise » pour toute association (BOI-IS-CHAMP-10-50-10-10).
- Revenus patrimoniaux imposés à taux réduit (CGI art. 206, 5 ; BOI-IS-CHAMP-30-70) : non gérés.
- Membres : « Membres » garde son sens (les utilisateurs de l'application). Kledg ne modélise pas les membres de l'association.
- États associatifs : le bilan, le compte de résultat (bloc des contributions volontaires en nature compris) et l'annexe (deux notes associatives) suivent le règlement ANC 2018-06 ; le compte d'emploi des ressources n'est pas construit.
- Fonds dédiés : pas de transferts ni de remboursements entre fonds (art. 132-4) ni aux financeurs, montrés à 0,00 € dans l'annexe ; pas d'étalement d'un fonds sur l'amortissement d'une immobilisation.
- Contributions volontaires en nature : pas de barème de valorisation (la base est celle de l'association, art. 431-10), et pas de modification d'une contribution saisie : un brouillon se corrige ou se supprime comme toute écriture.
- Compte d'emploi des ressources : hors périmètre tant qu'EBVN n'y est pas tenue.
- Les indicateurs financiers du tableau de bord lisent encore les codes de formulaire du PCG : ils ne sont pas adaptés au modèle associatif ([indicateurs-financiers.md](indicateurs-financiers.md)).
- Un plan d'association qui existe déjà n'est pas renommé, sauf trois comptes : `completePcgChart` (vérification de conformité du plan, route et outil MCP `complete_pcg`) ajoute les comptes manquants, rattache les parents et donne à 120, 129 et 1068 leur libellé du règlement (« Résultat de l'exercice - excédent », « - déficit », « Réserves pour projet de l'entité », art. 131-3 pour 120 et 129, art. 320-2 pour 1068) quand ils portent encore celui du PCG (« - bénéfice », « - perte », « Autres réserves »). Un libellé modifié par l'utilisateur est gardé, et le plan d'une société ne change pas. Le nombre de comptes renommés est rendu dans `relabeledCount`.
- Approbation des comptes et rémunération : refusées (voir plus haut), prévues dans une epic ultérieure.
- Association qui exerce un culte : le réglage existe (voir « Régime de culte »), pas l'état séparé des ressources de l'étranger ni la présentation séparée des activités cultuelles (ANC 2018-06 art. 531-1 et 531-2). Alsace-Moselle : non gérée.
- Le menu dépend de la liste des sociétés chargée par la mise en page (`MAX_COMPANIES = 500` dans `lib/companies/nav-features.ts`).

## Sources

- Nomenclature INSEE des catégories juridiques, catégorie 92 (associations loi 1901).
- BOI-TVA-CHAMP-30-10-30-10 : non-assujettissement à la TVA des organismes sans but lucratif.
- BOI-IS-CHAMP-10-50-10-10 : non-assujettissement à l'IS des organismes sans but lucratif.
- BOI-IS-CHAMP-30-70 et CGI art. 206, 5 : revenus patrimoniaux (hors périmètre).
- CGI art. 231 : taxe sur les salaires.
- Loi du 9 décembre 1905, art. 21 ; loi du 2 janvier 1907, art. 4 et 4-1 ; règlement ANC n° 2018-06, art. 434-1 (ajouté par le règlement ANC n° 2022-04), 531-1 et 531-2 : régime de culte.
- Règlement ANC n° 2018-06 (Recueil des normes comptables, secteur non lucratif, version du 1er janvier 2026) : art. 111-2 (renvoi au PCG), 131-3 (résultat : excédent, déficit), 320-1 et 320-2 (plan de comptes, dont 75411 « Dons manuels »), 331-3 (fonds propres, réserves pour projet de l'entité), 410-2 (structure des états, subdivisions), 421-1 (bilan), 422-1 (compte de résultat).
- Règlement ANC n° 2018-06, fonds dédiés et contributions volontaires en nature : art. 132-1 à 132-4 (report en fonds dédiés, ressources concernées, reprise, transferts), 211-1 à 211-4 (contributions volontaires en nature, comptes 86 et 87, deux totaux égaux), 422-1 (bloc du compte de résultat), 431-6 (tableau de variation des fonds dédiés), 431-10 (modalités de recensement, de quantification et de valorisation).
- Loi du 1er juillet 1901, art. 1 : but non lucratif, pas de partage de bénéfices.
- Règlement ANC n° 2014-03, art. 932-1 : plan de comptes du PCG, dont la surcouche s'écarte.

## Tests

- `lib/companies/__tests__/association-dod.test.ts` : les parties pures ensemble, pour une association non assujettie et une assujettie à la TVA (forme depuis 9220, `termsOf`, imposition `not-subject`, refus de l'approbation, entrées du menu), et une société inchangée.
- `lib/companies/__tests__/legal-forms.test.ts`, `rna.test.ts`, `company-wizard.test.ts`, `vocabulary.test.ts`, `nav-features.test.ts`, `profit-taxation.test.ts`, `worship-regime.test.ts`.
- `app/api/__tests__/companies.db.test.ts` : création, unicité du SIREN, mise à jour du RNA et du régime de culte (base de données).
- `components/layout/__tests__/association-navigation.test.tsx`, `association-vocabulary.test.tsx`.
- `lib/transactions/__tests__/donation-rules.db.test.ts` (règles de don, écriture, grand livre, immuabilité : base de données), `lib/reconciliation/__tests__/donation-source.db.test.ts` (source posée depuis la boîte de rapprochement) et le bloc de copie de `lib/rules-library/__tests__/rules-library.db.test.ts`, `manage-rules-schema.test.ts` et le bloc `donation rules` de `rule-matcher-conditions.test.ts`.
- `lib/corporate-tax/__tests__/association-not-subject.test.ts`, `lib/approval/__tests__/legal-regime.test.ts`, `lib/remuneration/__tests__/load-remuneration.test.ts`, `lib/deadlines/__tests__/engine.test.ts`.
- `lib/accounting/__tests__/anc-2018-06-dod.test.ts` : les parties pures de l'ANC 2018-06 ensemble (libellés de 102, 455, 754 et 756 pour une association et pour une société, comptes 4681, 75411, 75412, 19x, 689x, 789x, 86x, 87x, source de chaque entrée et de chaque ligne d'état, répartition par préfixe, affectation d'un excédent sans réserve légale).
- `lib/accounting/__tests__/anc-2018-06-funds-dod.db.test.ts` : une association sans fonds ni contribution garde son compte de résultat sans bloc, son annexe sans les deux notes et sa clôture sans avertissement de classe 8, et une société avec des soldes en 864 et 6894 n'a ni bloc ni note et garde son avertissement de classe 8 (base de données). Les tests propres à chaque fonctionnalité sont dans `lib/dedicated-funds/__tests__/`, `lib/volunteer-contributions/__tests__/`, `lib/annexe/__tests__/association-notes.test.ts`, `lib/reports/statements/__tests__/volunteer-contributions.test.ts` et `lib/accounting/fiscal-year-closure/__tests__/class-8-closure.db.test.ts`.
- `lib/accounting/__tests__/anc-2018-06-overrides.test.ts` (surcouche), `anc-2018-06-chart.db.test.ts` (création et relance du plan : base de données), `lib/reports/statements/__tests__/anc-2018-06-balance-sheet.test.ts` et `anc-2018-06-income-statement.test.ts` (modèles), `lib/accounting/result-allocation/__tests__/compute.test.ts` (affectation).
