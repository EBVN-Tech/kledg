# Associations (loi 1901)

Cette page décrit le fonctionnement technique du support des associations loi 1901, tel qu'il est fusionné sur `main` : code, règles, limites d'implémentation. Les guides d'utilisation sont sur le site, pas ici.

Kledg crée une association avec sa forme juridique, son SIREN et, si elle en a un, son numéro RNA. Il lui montre un menu sans les modules des sociétés, dit « non soumise » pour l'impôt sur les sociétés, et refuse de calculer ce qu'il ne sait pas encore faire pour une association (approbation des comptes, rémunération, capital). Il comptabilise l'affectation de l'excédent ou du déficit votée par l'assemblée générale (réserves pour projet de l'entité, report à nouveau). Une société existante ne change pas : toute règle ci-dessous est gardée par `legalType === 'ASSOCIATION'`.

## Forme juridique

- `CompanyLegalType.ASSOCIATION` (`prisma/schema.prisma`) et la colonne `companies.rna` (texte nul), ajoutées par la migration `20270122090000_association_legal_form`. `siren` reste obligatoire et unique, comme pour une société.
- `lib/companies/legal-forms.ts` : `ASSOCIATION` est dans `LEGAL_TYPES` et `LEGAL_FORMS` (étiquette « Association ») ; `NAME_TOKENS` retire le mot « Association » du nom affiché (« Association EBVN » s'affiche « EBVN », le nom enregistré ne change pas).
- Codes INSEE : `legalTypeFromNatureJuridique` rattache toute la catégorie 92 (« Association loi 1901 ou assimilé » : 9210, 9220, 9221, 9222, 9223, 9224, 9230, 9240, 9260...) à `ASSOCIATION`. Le code ne fait que préremplir l'assistant : l'utilisateur peut changer la forme. 9240 (congrégation) est rattaché aussi, le culte restant hors périmètre. Source : nomenclature INSEE des catégories juridiques, catégorie 92.
- Création : l'assistant propose Association (étapes Identité, Exercice et TVA, Vérifier : ni capital, ni impôt sur les sociétés). `CreateCompanySchema` (`lib/companies/company-wizard.ts`) refuse pour une association un régime d'IS, des parts et des associés ; `vatRegime: null` n'est accepté que pour une association. La création passe par `createCompany` (`lib/companies/create-company.service.ts`).

## Numéro RNA

`lib/companies/rna.ts` : forme « W » suivie de 9 chiffres (`RNA_PATTERN`), normalisée avant contrôle (espaces retirés, majuscules : « w123 456 789 » devient « W123456789 »). Il est facultatif et non unique. Une association le saisit à la création et le modifie dans Informations (`PATCH /api/companies/[id]`, `updateCompany` dans `lib/companies/manage-company.service.ts`) ; une chaîne vide ou `null` l'efface. Un RNA d'un autre format est refusé (`RNA_FORMAT_MESSAGE`), et un RNA pour une autre forme aussi (`RNA_ONLY_ASSOCIATION_MESSAGE`).

Limite : un RNA déjà enregistré n'est pas effacé quand la forme quitte `ASSOCIATION` sans que `rna` soit envoyé ; la route PATCH préfixe ses messages d'erreur du nom du champ (`rna : ...`).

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

## Plan de comptes

Une association reçoit le plan comptable général complété et renommé par le règlement ANC n° 2018-06 (art. 320-2) : `chartAccountsFor` et `isOptionalChartAccount` (`lib/accounting/anc-2018-06-overrides.ts`) ; la cession d'immobilisation d'une association passe par le compte 652 (`lib/fixed-assets/disposal.ts`). Le détail de ce support relève de la documentation de l'epic « ANC 2018-06 », pas de cette page.

## Dons

Un don est un crédit en 75411 « Dons manuels » (ANC 2018-06, art. 320-2). Une règle d'affectation peut marquer les écritures qu'elle crée comme des dons, avec une source.

- **Source** : `TransactionRule.donationSource`, `transfer` (virement reçu d'un donateur), `helloasso` (versement HelloAsso, un virement qui groupe plusieurs dons en ligne) ou nulle (règle ordinaire). Valeurs et type : `DONATION_SOURCES` et `DonationSource` (`lib/transactions/types.ts`). Colonne et contrainte `CHECK` ajoutées par la migration `20270123090000_donation_source`.
- **Écriture** : `AccountingEntry.donationSource` et `donationIssuer` (émetteur, 255 caractères au plus), nuls pour toute écriture qui ne vient pas d'une règle de don (saisie à la main, import, autre service). C'est l'écriture qui porte la source, pas la ligne : une écriture de règle a une seule ligne de produit, et l'epic des dons liste des écritures. `applyRule` (`lib/transactions/rule-executor.ts`) les écrit sur le brouillon, dans la transaction qui crée l'écriture : la source de la règle, et pour `transfer` le `counterpartyName` de la transaction bancaire comme émetteur (nul s'il n'y en a pas, sans erreur). Un versement `helloasso` donne une seule écriture, sans émetteur, même si la transaction a une contrepartie.
- **Libellé de la ligne** : quand la ligne de la règle n'a pas de description, la ligne de crédit reçoit `Don par virement : <émetteur>` (espace insécable avant les deux-points) (`Don par virement` sans émetteur) ou `Don HelloAsso`, et le grand livre de 75411 le restitue (`lib/reports/ledger/ledger.service.ts`, description de la ligne). La ligne de banque garde le libellé de la transaction.
- **Immuabilité** : une fois l'écriture validée, ni la source ni l'émetteur ne changent (déclencheur `kledg_guard_accounting_entry`, migration `20270123100000_donation_source_immutable`, erreur `KLEDG_IMMUTABLE_ENTRY`). Le hash de contenu ne les couvre pas : il porte sur les champs du FEC, et en ajouter un invaliderait les hash enregistrés.
- **Règle** : `donationSource` ne se pose que sur une règle d'une association (`createRule`, `updateRule` dans `lib/transactions/manage-rules.service.ts`, refus en français sinon, et pour toute valeur autre que les deux sources). Une mise à jour qui ne l'envoie pas garde la valeur, `duplicateRule` la copie. Les règles des sociétés ne changent pas.
- **Crédits seulement** : une règle avec une source ne correspond jamais à un débit, quelles que soient ses conditions (`lib/transactions/rule-matcher.ts`), et `prepareRuleEntry` la refuse encore sur un débit appliqué à la main : un débit « VIREMENT ... HELLOASSO » (frais, remboursement) n'est jamais comptabilisé en 75411 par elle.
- **Pas de tiers** : appliquer une règle de don ne crée ni ne lie aucun tiers ; les donateurs ne deviennent pas des tiers.

Limites : le formulaire de règle ne montre pas encore la source ; il ne l'efface pas non plus (le champ absent garde la valeur). Seule l'application de la règle (`applyRule`, appelée par `applyRuleToTransaction` et par le rafraîchissement) écrit la source sur l'écriture : une écriture créée depuis la fenêtre de rapprochement avec les lignes suggérées par la règle n'en porte pas.

## Limites connues

- Association qui a un secteur lucratif imposé à l'impôt sur les sociétés : non gérée, l'IS dit « non soumise » pour toute association (BOI-IS-CHAMP-10-50-10-10).
- Revenus patrimoniaux imposés à taux réduit (CGI art. 206, 5 ; BOI-IS-CHAMP-30-70) : non gérés.
- Membres : « Membres » garde son sens (les utilisateurs de l'application). Kledg ne modélise pas les membres de l'association.
- États de synthèse associatifs : les comptes de l'ANC 2018-06 existent, mais aucun état propre aux associations n'est produit (bilan, compte de résultat, annexe : ceux du PCG, epic dédiée).
- Approbation des comptes et rémunération : refusées (voir plus haut), prévues dans une epic ultérieure.
- Association qui exerce un culte : hors périmètre.
- Le menu dépend de la liste des sociétés chargée par la mise en page (`MAX_COMPANIES = 500` dans `lib/companies/nav-features.ts`).

## Sources

- Nomenclature INSEE des catégories juridiques, catégorie 92 (associations loi 1901).
- BOI-TVA-CHAMP-30-10-30-10 : non-assujettissement à la TVA des organismes sans but lucratif.
- BOI-IS-CHAMP-10-50-10-10 : non-assujettissement à l'IS des organismes sans but lucratif.
- BOI-IS-CHAMP-30-70 et CGI art. 206, 5 : revenus patrimoniaux (hors périmètre).
- CGI art. 231 : taxe sur les salaires.
- Règlement ANC n° 2018-06, art. 320-2 : plan de comptes des associations, compte 75411 « Dons manuels ».

## Tests

- `lib/companies/__tests__/association-dod.test.ts` : les parties pures ensemble, pour une association non assujettie et une assujettie à la TVA (forme depuis 9220, `termsOf`, imposition `not-subject`, refus de l'approbation, entrées du menu), et une société inchangée.
- `lib/companies/__tests__/legal-forms.test.ts`, `rna.test.ts`, `company-wizard.test.ts`, `vocabulary.test.ts`, `nav-features.test.ts`, `profit-taxation.test.ts`.
- `app/api/__tests__/companies.db.test.ts` : création, unicité du SIREN, mise à jour du RNA (base de données).
- `components/layout/__tests__/association-navigation.test.tsx`, `association-vocabulary.test.tsx`.
- `lib/transactions/__tests__/donation-rules.db.test.ts` (règles de don, écriture, grand livre, immuabilité : base de données), `manage-rules-schema.test.ts` et le bloc `donation rules` de `rule-matcher-conditions.test.ts`.
- `lib/corporate-tax/__tests__/association-not-subject.test.ts`, `lib/approval/__tests__/legal-regime.test.ts`, `lib/remuneration/__tests__/load-remuneration.test.ts`, `lib/deadlines/__tests__/engine.test.ts`.
