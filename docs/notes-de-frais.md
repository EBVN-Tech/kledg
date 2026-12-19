# Notes de frais

Le guide d'utilisation (bénéficiaires, saisie d'une note, TVA récupérable, indemnités kilométriques, repas de l'exploitant, validation, remboursement) est sur le site : [Les notes de frais](https://www.kledg.com/fr/docs/saisie/les-notes-de-frais). Cette page décrit le fonctionnement technique : code, API, règles de calcul, droits et limites d'implémentation.

Les dépenses qu'un salarié, un dirigeant ou un associé avance pour la société, et ses trajets avec un véhicule personnel : saisie avec les justificatifs, TVA récupérable calculée ligne par ligne, indemnités kilométriques au barème officiel, validation, comptabilisation au crédit du compte de la personne et remboursement constaté par le lettrage. Code : `lib/expense-reports`, pages `/expense-reports`, outils MCP `list_expense_reports`, `get_expense_report`, `list_expense_claimants` et, avec l'accès brouillons, `create_draft_expense_report`.

## Bénéficiaires

Page **Notes de frais, Bénéficiaires et catégories** (`/expense-reports/settings`), API `GET|POST /api/expense-claimants`, `PATCH|DELETE /api/expense-claimants/[id]`, `GET /api/expense-claimants/options`.

Un bénéficiaire est une personne que la société rembourse, liée à une personne de la société (ou à un associé personne physique) ou à un membre. Sa qualité donne le compte crédité par ses notes (PCG art. 1121-1, liste des comptes) :

| Qualité | Compte par défaut | Pourquoi |
| --- | --- | --- |
| Salarié | 421 « Personnel, rémunérations dues » | Ce que la société doit à son personnel |
| Associé (dirigeant ou non) | 455 « Associés, comptes courants » | La somme avancée reste due à l'associé sur son compte courant |
| Dirigeant ni salarié ni associé | 467 « Autres comptes débiteurs ou créditeurs » | Un président de SAS sans rémunération ni actions, un gérant non associé |
| Bénévole (associations seulement) | 4681 « Frais des bénévoles » | Un bénévole avance des frais sans être rémunéré (Règlement ANC 2018-06 art. 320-2) |

Les qualités proposées dépendent du type juridique de la société : une **association** a les qualités Bénévole et Salarié, et ne peut avoir de bénéficiaire Associé ni Dirigeant ; une société a Salarié, Dirigeant et Associé, et jamais Bénévole. Le service refuse (400, message en français) une qualité qui ne convient pas, à la création comme à la modification. `GET /api/expense-claimants/options` renvoie `legalType` et `kinds` (la qualité par défaut en premier) : le formulaire n'en suppose aucune.

- Le compte se choisit par bénéficiaire : un dirigeant assimilé salarié se règle sur 421, un dirigeant associé sur 455, et un sous-compte (4551, 467100...) est accepté. Seuls les comptes 421, 425, 455, 467 et 4681 et leurs sous-comptes sont admis, car ce sont des comptes lettrables (contrainte de la base).
- **Compte auxiliaire** (FEC `CompAuxNum`) unique dans la société : S00001 pour les salariés, D00001 pour les dirigeants, A00001 pour les associés, B00001 pour les bénévoles. Il est porté par la ligne créditée, si bien que le lettrage et les balances distinguent chaque personne sur un même compte 421. Il ne change plus dès qu'une note du bénéficiaire est comptabilisée.
- Un membre qui dépose sa première note devient bénéficiaire « salarié » à son nom ; un administrateur ou le comptable corrige ensuite sa qualité et son compte. Dans une association, ce bénéficiaire reste « salarié » (le trésorier crée les bénévoles lui-même, ils n'ont pas d'accès à Kledg).
- Un bénéficiaire qui a des notes ne se supprime pas.

## Notes de frais

Pages **Notes de frais** (`/expense-reports`, toutes les notes pour qui valide) et **Mes notes de frais** (`/expense-reports/mine`), fiche d'une note (`/expense-reports/[id]`). API `GET|POST /api/expense-reports`, `GET|PATCH|DELETE /api/expense-reports/[id]`, `POST /api/expense-reports/[id]/workflow`.

- **Une note** : un bénéficiaire, une période, un numéro NDF-0001, NDF-0002... unique dans la société, des lignes. Chaque ligne est datée dans la période.
- **Dépense** : date, fournisseur, libellé, catégorie, compte (celui de la catégorie s'il est vide), montant payé TTC, taux de TVA et TVA du justificatif (calculée depuis le montant si elle est vide ; un écart de plus de 2 centimes avec le taux est refusé), justificatif (facture au nom de la société, ticket, aucun). Un ticket à deux taux se saisit sur deux lignes. Seuls les taux français sont acceptés : une TVA payée à l'étranger ne se déduit pas en France, la dépense se saisit à 0 % et reste en charge.
- **Trajet** : date, trajet et motif, distance en kilomètres entiers, véhicule (voiture, moto, cyclomoteur), puissance fiscale, électrique ou non. Voir Indemnités kilométriques.
- Les montants sont recalculés par le serveur à chaque enregistrement, en centimes (`lib/expense-reports/amounts.ts`, le même module dans l'éditeur) : un total envoyé par un client est ignoré.

### Catégories et comptes

| Catégorie | Compte | TVA |
| --- | --- | --- |
| Transport (train, avion, taxi, VTC) | 6251 Voyages et déplacements | Jamais récupérable |
| Péages et parking | 6251 Voyages et déplacements | Récupérable avec le reçu au nom de la société (BOI-TVA-DED-40-40, § 30 et § 330) |
| Hébergement (hôtel) | 6256 Missions | Jamais récupérable |
| Repas en déplacement | 6256 Missions | Récupérable |
| Repas d'affaires et réceptions | 6257 Réceptions | Récupérable |
| Carburant (véhicule de tourisme) | 6061 Fournitures non stockables | 80 % |
| Petites fournitures | 6064 Fournitures administratives | Récupérable |
| Frais postaux et télécommunications | 626 | Récupérable |
| Cadeaux à la clientèle | 6234 | Jusqu'à 73 € TTC |
| Indemnités kilométriques | 6251 Voyages et déplacements | Sans TVA |
| Autre dépense | à choisir (classe 6) | Récupérable |

### TVA récupérable

Règles appliquées dans cet ordre, la première qui s'applique décide (`lib/expense-reports/vat-recovery.ts`) :

1. Pas de TVA sur le justificatif, ou une indemnité kilométrique : rien à récupérer.
2. Société en franchise en base (CGI art. 293 B) : aucune TVA récupérée.
3. **Justificatif.** La TVA se déduit sur une facture établie au nom de la société (CGI art. 271, II, 1, a ; mentions de l'art. 242 nonies A de l'annexe II). Tolérance : un ticket détaillé, qui indique le taux et le montant de la TVA, d'au plus 150 € HT, sur lequel la société ajoute son nom et son adresse (BOI-TVA-DECLA-30-20-20-20, § 130 à 150). Sans justificatif, ou un ticket au-delà de 150 € HT : rien.
4. **Exclusions** de l'article 206, IV, 2 de l'annexe II du CGI (version en vigueur depuis le 8 juillet 2024), dont le coefficient d'admission est nul :
   - 2° : la fourniture à titre gratuit du logement des dirigeants ou du personnel, donc l'hôtel d'un déplacement (BOI-TVA-DED-30-30-10) ;
   - 5° : les transports de personnes et leurs opérations accessoires (BOI-TVA-DED-30-30-30) ;
   - 3° : les biens cédés sans rémunération, sauf ceux de très faible valeur, 73 € TTC « par objet et par an pour un même bénéficiaire » (CGI ann. IV art. 28-00 A ; 69 € du 13 juin 2016 au 11 juin 2021, 65 € avant). Une ligne de cadeau (`GIFTS`) peut nommer son bénéficiaire (`expense_lines.giftBeneficiary`, champ « Bénéficiaire du cadeau », argument `giftBeneficiary` des outils MCP) : Kledg additionne alors les cadeaux de l'année civile à ce bénéficiaire, ceux de la note et ceux des notes validées de la société, quel que soit le demandeur (noms comparés sans casse, accents ni espaces superflus ; `lib/expense-reports/gift-ceiling.ts`), et ne récupère la TVA d'aucun de ces cadeaux quand le total dépasse le plafond. Le calcul est refait à la validation de la note, avec les notes validées entre-temps. Sans bénéficiaire, la ligne est vérifiée seule et son résultat invite à le renseigner. La TVA déjà récupérée sur une note validée avant le dépassement n'est pas corrigée : le comptable la régularise.

   Dans le texte en vigueur, le 4° (publicité pour les boissons alcooliques) est abrogé : les exclusions utiles aux notes de frais sont les 2°, 3° et 5°.
5. **Carburant** d'un véhicule de tourisme : 80 % de la TVA sur l'essence et le gazole (CGI art. 298, 4, 1°, a ; BOI-TVA-DED-30-30-40), arrondi au centime. Un véhicule utilitaire ouvre droit à 100 % : il relève d'une autre catégorie.
6. Sinon, toute la TVA du justificatif.

Puis, pour une société partiellement exonérée (déduction par coefficient, [organisme de formation](organisme-de-formation.md)), la TVA récupérable de la ligne est multipliée par le coefficient de déduction provisoire du jour de la dépense (CGI ann. II art. 205 et 206), arrondie au centime le plus proche, comme pour les factures d'achat, le mode simple et les règles d'affectation. Une société exonérée dont la déduction se fait par coefficient applique ce coefficient ; seule la franchise en base ne récupère rien.

La TVA non récupérée fait partie de la charge de la ligne. L'éditeur affiche la règle appliquée sous chaque ligne (il prévisualise avec le coefficient de l'année ; l'enregistrement retient celui du jour de chaque ligne).

### Repas de l'exploitant (société à l'impôt sur le revenu)

Quand le bénéfice est imposé à l'impôt sur le revenu de l'exploitant ou des associés (BIC ou BNC), le repas qu'un exploitant ou un associé prend **seul** parce que la distance l'empêche de déjeuner chez lui n'est déductible que pour ses **frais supplémentaires** : la part au-delà de la valeur d'un repas pris au domicile, et jusqu'à la limite au-delà de laquelle la dépense est excessive (BOI-BNC-BASE-40-60-60, § 60 à 170 ; étendu aux BIC par les actualités ACTU-2025-00025 et ACTU-2026-00008). La part jusqu'à la valeur du repas au domicile est une dépense personnelle, la part au-delà de la limite aussi (§ 160), sauf circonstances exceptionnelles (§ 150) que le comptable apprécie.

Seuils TTC par année civile du repas (`MEAL_THRESHOLDS`, `lib/expense-reports/exploitant-meals.ts`) :

| Année | Repas au domicile (§ 130) | Limite (§ 140) | Déductible au plus par repas | Source |
| --- | --- | --- | --- | --- |
| 2022 | 5,00 € | 19,40 € | 14,40 € | [BOI-BNC-BASE-40-60-60 du 09/02/2022](https://bofip.impots.gouv.fr/bofip/4628-PGP.html/identifiant=BOI-BNC-BASE-40-60-60-20220209) |
| 2023 | 5,20 € | 20,20 € | 15,00 € | [BOI-BNC-BASE-40-60-60 du 25/01/2023](https://bofip.impots.gouv.fr/bofip/4628-PGP.html/identifiant=BOI-BNC-BASE-40-60-60-20230125) |
| 2024 | 5,35 € | 20,70 € | 15,35 € | [BOI-BNC-BASE-40-60-60 du 17/01/2024](https://bofip.impots.gouv.fr/bofip/4628-PGP.html/identifiant=BOI-BNC-BASE-40-60-60-20240117) |
| 2025 | 5,45 € | 21,10 € | 15,65 € | [BOI-BNC-BASE-40-60-60 du 19/02/2025](https://bofip.impots.gouv.fr/bofip/4628-PGP.html/identifiant=BOI-BNC-BASE-40-60-60-20250219), [ACTU-2025-00025](https://bofip.impots.gouv.fr/bofip/14587-PGP.html/ACTU-2025-00025) |
| 2026 | 5,50 € | 21,40 € | 15,90 € | [BOI-BNC-BASE-40-60-60 du 18/02/2026](https://bofip.impots.gouv.fr/bofip/4628-PGP.html/identifiant=BOI-BNC-BASE-40-60-60-20260218), [ACTU-2026-00008](https://bofip.impots.gouv.fr/bofip/14932-PGP.html/ACTU-2026-00008) |

Une année sans valeurs connues de Kledg prend les dernières connues (les premières pour une année antérieure à 2022), et l'explication le signale. Chaque année, ajoutez la ligne de l'année avec sa source et un test.

**Calcul**, par repas : part déductible TTC = min(max(TTC - repas au domicile, 0), limite - repas au domicile), le reste n'est pas déductible. Exemple du § 170 en 2026 : 25 € donnent 15,90 € déductibles et 9,10 € non déductibles. La TVA ne change pas (règles de la section TVA récupérable). Quand la TVA est récupérée, la charge est le TTC moins cette TVA, et la part non déductible de la charge est la même proportion du montant payé, arrondie au centime le plus proche : 25 € à 10 % (charge 22,73 €) donnent 14,46 € sur 6256 et 8,27 € sur 62568. Sans TVA récupérée, le partage est exactement celui du BOFiP.

**Comptes** : la part déductible reste sur le compte de la ligne (6256 Missions), la part non déductible va au compte **62568 « Repas de l'exploitant, part non déductible »**, sous-compte de 6256 créé dans le plan de l'exercice s'il manque (complété de zéros à la longueur du compte de la ligne, 625680 pour un plan à six chiffres ; un compte déjà présent sous 62568 est repris). Son solde est la somme à **réintégrer** sur la déclaration de résultat : ligne **316** « Rémunérations et avantages personnels non déductibles » du tableau 2033-B-SD (régime simplifié, notice 2033-NOT-SD 2026 : « dépenses personnelles ... comptabilisées en charges ») ou ligne **WD** « Avantages personnels non déductibles » du 2058-A-SD (régime normal), liasse jointe à la 2031-SD. Kledg ne prépare pas la 2031-SD : le comptable reporte le solde de 62568.

**Qui est concerné** :

- **La société** : son imposition des bénéfices au jour du repas (`lib/companies/profit-taxation.ts`). Kledg lit d'abord le régime d'imposition des bénéfices des régimes fiscaux (Informations, Régimes fiscaux, type « Impôt sur les sociétés » : régime normal ou simplifié pour l'IS, micro-société, ou **Impôt sur le revenu (pas d'IS)**, valeur `income_tax`), à défaut le champ de la société, puis la forme juridique : EI, SNC, SCS et SCI à l'impôt sur le revenu (CGI art. 8) ; EURL et SELARL dont l'associé unique est une personne physique à l'impôt sur le revenu (CGI art. 8, 4°), une personne morale à l'IS ; SARL, SAS, SASU, SA, SELAS et SCA à l'IS (CGI art. 206, 1). Une SARL de famille (CGI art. 239 bis AA) ou une option temporaire (art. 239 bis AB) s'enregistre en « Impôt sur le revenu » dans les régimes fiscaux. Une EURL sans associé enregistré, ou une société sans forme ni régime, est **inconnue** : rien n'est partagé et l'éditeur, la fiche et l'outil MCP disent de renseigner le régime. Une société à l'IS ou au régime micro (charges réelles non déduites) n'est pas concernée.
- **Le bénéficiaire** : un associé (genre Associé, ou une personne liée qui figure parmi les associés personnes physiques), ou le dirigeant d'un entrepreneur individuel, est l'exploitant ; un salarié lié à une personne ou un dirigeant non associé suit les règles des salariés (repas entièrement déductible). Le bénéficiaire créé automatiquement à la première note d'un membre (salarié par défaut, sans personne liée) ne dit rien : chaque repas en déplacement demande alors **« Qui a pris ce repas ? »** (l'exploitant ou un associé, ou un salarié), réponse enregistrée sur la ligne (`expense_lines.mealTaker`, migration `20261119090000_expense_meal_taker`). Comptabiliser une note dont un repas n'a pas de réponse est refusé avec le numéro de la ligne.
- **La dépense** : la catégorie Repas en déplacement seulement. Les repas d'affaires (6257) et les autres catégories ne changent pas.

L'éditeur affiche sous chaque repas la part déductible, la part non déductible, les seuils de l'année et le lien vers la source (`GET /api/expense-reports/meal-rule?companyId=&claimantId=&day=`, droit `expenses:submit`, un membre qui ne valide pas ne lit que son propre bénéficiaire) ; la fiche de la note (`GET /api/expense-reports/[id]`, champs `lines[].meal` et `mealRule`) et la comptabilisation recalculent tout sur le serveur, à la date de chaque repas.

### Indemnités kilométriques

Barème forfaitaire du CGI, annexe IV, art. 6 B, fixé chaque année par un arrêté qui modifie cet article, appliqué par l'URSSAF (une indemnité dans la limite du barème est exonérée de cotisations). Le barème est celui de `mileageAllowance` de `@kledg/law` (`lib/expense-reports/mileage-scale.ts`) : le barème des revenus d'une année est la version de l'article en vigueur au 31 décembre de l'année suivante, connue depuis les revenus de 2012.

- Voitures de 3 CV et moins à 7 CV et plus (tranches jusqu'à 5 000 km, de 5 001 à 20 000 km, au-delà), motos (1 ou 2 CV, 3 à 5 CV, plus de 5 CV) et cyclomoteurs (tranches jusqu'à 3 000 km, de 3 001 à 6 000 km, au-delà).
- Véhicule électrique : majoration de 20 % (CGI, annexe IV, art. 6 B, II ; BOI-BAREME-000001).
- **Tranches annuelles** : la distance du barème est celle de l'année avec ce véhicule. Un trajet est payé la différence entre le barème au kilométrage cumulé après lui et avant lui ; le cumul compte les trajets des autres notes du bénéficiaire déjà soumises ou validées dans l'année, puis les trajets plus anciens de la note. Les trajets d'une année font ainsi exactement le barème de la distance de l'année, dans n'importe quel ordre.
- Une année absente du tableau est refusée : Kledg ne devine jamais un barème. Ajoutez l'année et sa source à la publication de l'arrêté.
- Pas de TVA ; compte 6251.

### Barème des bénévoles

Réservé aux associations. Carte **Barème des bénévoles** de la page Notes de frais, Bénéficiaires et catégories (entre « Bénéficiaires » et « Catégories automatiques », visible de qui a le droit `expenses:validate`), API `GET|PUT /api/expense-reports/volunteer-mileage-rates`, code `lib/expense-reports/volunteer-mileage-rates.service.ts` (règles et messages partagés avec le formulaire dans `volunteer-mileage-rate-rules.ts`), outil MCP `manage_expense_settings` (actions `set_volunteer_rate` et `list_volunteer_rates`).

Aucun barème officiel des bénévoles n'est publié depuis la loi 2022-1157 du 16 août 2022, art. 21 (CGI art. 200 renvoie au barème des salariés, ci-dessus). Décision du propriétaire du 2026-12-18 (plan, Q26) : l'association fixe elle-même ses taux. **Kledg n'en propose et n'en pré-remplit aucun** : une année sans taux n'en a pas.

- Un taux par société, année et type de véhicule : **Voiture** (`CAR`) et **Deux-roues** (`TWO_WHEELER`, moto, scooter, cyclomoteur), chacun avec sa **source** (qui a fixé ce taux, et quand), affichée avec lui. Enregistrer de nouveau la même année et le même type remplace le taux ; il n'y a pas de suppression, un taux se remplace.
- Le taux est un entier en millièmes d'euro par km (`rateMilli`), comme `mileage-scale.ts`, saisi avec au plus 3 décimales (« 0,335 » ou « 0.335 »), jamais en flottant. Bornes : supérieur à 0, 10 € par km au plus (garde contre « 335 » saisi pour « 0,335 »), année de 2000 à l'an prochain, source de 1 à 255 caractères. Ces deux dernières bornes sont une proposition à confirmer par le propriétaire. Un refus répond 400 avec un message en français, le même que celui du formulaire.
- `GET` renvoie `{ years: [{ year, rates: [{ vehicleClass, rateMilli, rate, source }] }] }`, l'année la plus récente en premier, et `{ years: [] }` quand rien n'est saisi. Une société qui n'est pas une association est refusée (400, « réservé aux associations »), un membre sans le droit `expenses:validate` reçoit 403.
- Table `volunteer_mileage_rates` (clé unique société, année, type ; contrôles sur le type et sur `rateMilli > 0`), isolée par société comme les autres tables (RLS, [docs/rls.md](rls.md)). `volunteerRatesOf(db, companyId, years)` donne les taux de quelques années au calcul des trajets des bénévoles.

### Trajets d'un bénévole

Le trajet d'un bénéficiaire **Bénévole** n'est pas payé au barème officiel mais au taux de l'association pour l'année du trajet (plan, Q25 ; taux saisis dans la carte Barème des bénévoles, ci-dessus).

- Montant = distance × taux (`rateMilli`, millièmes d'euro par km), arrondi au centime supérieur à la demi (`volunteerAllowanceCents`, `lib/expense-reports/amounts.ts`, le même code pour le serveur et l'éditeur). Pas de puissance fiscale, pas de majoration électrique, pas de tranches annuelles : la distance déjà comptée n'intervient pas (`priorDistanceKm` enregistré à 0).
- Le type de véhicule du trajet donne la classe du taux : voiture donne `CAR`, moto et cyclomoteur donnent `TWO_WHEELER` (`volunteerClassOf`).
- Une année sans taux pour la classe du trajet est **refusée** (400) : « Aucun taux au km des bénévoles n'est saisi pour 2026 (voiture). Ajoutez-le dans les réglages des notes de frais, carte « Barème des bénévoles ». » Kledg ne retombe jamais sur le barème des salariés. La phrase vient d'une seule fonction, `missingRateMessage` (`volunteer-mileage-rate-rules.ts`), pour le serveur et l'éditeur.
- Le service charge les taux des années de la note avec `volunteerRatesOf`, ne garde ni puissance fiscale ni caractère électrique, et enregistre `scaleYear` = année du trajet, sans classe de puissance. Une note déjà enregistrée garde ses montants quand un taux change ensuite : ils ne sont recalculés qu'à la modification de la note.
- L'éditeur (`expense-report-editor.tsx`) masque la puissance et l'électrique pour un bénévole, lit les taux par `GET /api/expense-reports/volunteer-mileage-rates` (une fois un bénévole choisi, jamais pour un autre bénéficiaire) et nomme le taux appliqué ; un trajet d'une année sans taux montre la phrase de refus et un lien vers les réglages, et les taux sont relus quand l'onglet redevient visible.
- Les notes des salariés, dirigeants et associés se calculent comme avant.

### Justificatifs

Kledg ne stocke aucun fichier (il n'a pas de stockage de fichiers, comme pour les factures). Une ligne garde :

- la **référence d'une pièce déjà connue de Kledg** (`GET /api/expense-reports/receipts`, droit `banking:read`) : un justificatif Qonto synchronisé avec les transactions bancaires, ou la photo d'un ticket déposée sur la page Justificatifs ou depuis un assistant ([justificatifs en photo](justificatifs-photo.md)). La pièce doit appartenir à la société ; elle s'affiche depuis la fiche par le proxy des justificatifs bancaires, qui demande un lien frais à Qonto (hôtes de fichiers Qonto seulement, en https, sans redirection, avec un délai et une taille maximale) ou lit le fichier que Kledg conserve ;
- ou la **référence d'un justificatif conservé** par la société (papier, courriel), en texte libre. Les pièces justificatives se conservent dix ans (Code de commerce art. L123-22).

Qui voit quelle pièce (`receiptAttachmentsVisibleTo`, `lib/receipts/actor.ts`) : un membre qui rapproche la banque ou valide les notes de frais voit toutes les pièces de la société. Un autre membre voit les justificatifs des transactions bancaires et ses propres pièces (photos qu'il a déposées, pièces de ses notes, celles de son bénéficiaire ou qu'il a créées). La même règle vaut pour la liste de l'éditeur, le proxy (`GET /api/banking/attachments/[id]/proxy`, outil MCP `get_file`, « introuvable » sinon) et l'enregistrement d'une note (400 « justificatif introuvable »).

Une pièce justifie une seule note : une pièce déjà portée par une ligne d'une autre note est refusée (409), sous un verrou par pièce. Plusieurs lignes d'une même note peuvent porter la même pièce (un ticket à deux taux).

## Rôles et cycle de vie

Droit `expenses` (`lib/permissions.ts`) : `submit` pour tous les rôles, `validate` pour l'administrateur de la société et le comptable.

| Statut | Comment | Qui |
| --- | --- | --- |
| Brouillon | Créée, ou renvoyée par un valideur avec une explication | L'auteur la modifie, la supprime, la soumet |
| Soumise | Envoyée pour validation | Un valideur la modifie, la renvoie, la valide |
| Validée | Prête à comptabiliser ; un valideur peut la rouvrir tant qu'elle n'est pas comptabilisée | Droit `entries:create` pour comptabiliser |
| Comptabilisée | Son écriture existe (déduit de l'écriture) | Droit `entries:delete` pour supprimer l'écriture en brouillon |
| Remboursée | La ligne du bénéficiaire est lettrée (déduit du lettrage) | Droit `entries:update` pour lettrer |
| Abandonnée | Les abandons de frais d'un bénévole font tout le total de la note, lettrée ou non (déduit des abandons, jamais stocké) | Voir Abandon de frais enregistré |

- Un membre en lecture seule dépose ses propres notes : il ne voit que les siennes (« introuvable » pour celles des autres, sur les pages, l'API et le MCP). Un valideur voit toutes les notes de la société.
- Valider demande un compte pour chaque ligne (la catégorie « Autre dépense » n'en a pas par défaut).
- Séparation des tâches : l'auteur d'une note (l'utilisateur lié à son bénéficiaire, ou le valideur qui l'a créée ou soumise, par exemple pour un bénéficiaire sans compte Kledg) ne la valide pas tant qu'un autre membre de la société a le droit `expenses:validate` (administrateur ou comptable, compte non bloqué) : c'est lui qui la valide, sinon la validation est refusée (409). Seul valideur de la société (société d'une personne), l'auteur peut la valider, mais c'est enregistré : colonne `expense_reports.selfValidated`, champ `selfValidated` de la fiche (`GET /api/expense-reports/[id]`, `get_expense_report`), mention sur la fiche et `selfValidated: true` dans l'entrée `VALIDATE_EXPENSE_REPORT` du journal d'audit. La fiche d'une note soumise de son propre auteur valideur donne `ownValidation` (`refused` ou `sole-validator`). La règle est dans le service du workflow (`lib/expense-reports/self-validation.ts`) : page, API et outil MCP `manage_expense_report` la suivent. Rouvrir la note efface la mention. Tant qu'une note est soumise, l'utilisateur lié à son bénéficiaire ne change pas (409 sur `PATCH /api/expense-claimants/[id]`), et son auteur ne change pas son bénéficiaire (409 sur `PATCH /api/expense-reports/[id]`).

## Comptabilisation

Bouton **Comptabiliser**, `POST /api/expense-reports/[id]/post` ; `DELETE` supprime l'écriture tant qu'elle est en brouillon.

Une écriture en brouillon, par le chemin unique de création des écritures (`createEntryInTx` : équilibre au centime, journal et comptes de la société, exercice ouvert contenant la date), datée du dernier jour de la période (le jour où la société doit la somme), au journal **NDF** si la société en a un, sinon au journal **OD** :

| Compte | Débit | Crédit |
| --- | --- | --- |
| Compte de charge de chaque ligne | TTC moins la TVA récupérable | |
| 62568 Repas de l'exploitant, part non déductible (société à l'impôt sur le revenu) | part non déductible d'un repas seul de l'exploitant | |
| 44566 TVA sur autres biens et services, par taux | TVA récupérable | |
| Compte du bénéficiaire (421, 455, 467, 4681 ou le sien), avec son compte auxiliaire | | Total à rembourser |

- **Exercice** : celui qui contient la fin de la période, et lui seul. Chaque ligne doit être datée dans cet exercice (une charge appartient à l'exercice où elle est engagée) : une note à cheval sur deux exercices se scinde. Aucun exercice : refus (400) ; exercice clôturé : refus (409).
- **Comptes** : cherchés dans le plan de comptes de cet exercice et de cette société (`lib/invoices/ledger-accounts.ts`) ; un code saisi doit exister tel quel, un compte par défaut est trouvé par sa racine (6251, puis 625100, puis le premier sous-compte). Un compte absent : refus avec le compte à créer.
- Une note se comptabilise une fois (verrou sur la ligne de la note). Une écriture validée se corrige par contre-passation (PCG art. 1031-3).

## Remboursement

Bloc **Remboursement** de la fiche, `GET|POST /api/expense-reports/[id]/reimbursement`.

- Le remboursement vient de la banque : la ligne d'une écriture **validée** et **rapprochée** avec une transaction bancaire, au débit du compte du bénéficiaire, sans compte auxiliaire ou avec le sien, non lettrée. Kledg propose ces lignes, les montants exacts en premier.
- Les lignes choisies doivent faire exactement le **reste dû** de la note (un ou plusieurs virements) : Kledg n'a pas de lettrage partiel ([lettrage et tiers](lettrage-et-tiers.md#lettrage)). Le reste dû est la ligne du bénéficiaire moins les abandons enregistrés (le total de la note sans abandon). Le `GET` le renvoie dans `amountCents` et ne propose que les virements de ce montant ou moins, `exact` pour celui qui le fait ; la fiche compare la sélection à `amountCents`, jamais au total de la note. Le service de lettrage lettre **ensemble** la ligne du bénéficiaire, les lignes des abandons (retrouvées par `expense_waivers.entryId`, jamais par leur montant) et les virements (écritures validées, même exercice, groupe équilibré, verrou par compte), et la note devient **remboursée**. Une sélection différente du reste dû est refusée (400, le message donne le reste dû et le montant abandonné).
- Une note **abandonnée en totalité** ne se rembourse pas : `GET` et `POST` répondent 409 (« Note abandonnée en totalité »), qu'elle soit déjà lettrée avec ses abandons ou non. Une fois la note remboursée, un nouvel abandon est refusé (409, note soldée).
- Le statut se déduit du lettrage : lettrer les lignes à la main dans Lettrage rembourse aussi la note, et les délettrer la ramène à comptabilisée. Un remboursement sur l'exercice suivant se lettre avec les à-nouveaux dans Lettrage.

## Déclaration d'abandon de frais

`GET /api/expense-reports/[id]/waiver-declaration?amount=12.34` (association, bénévole). Le PDF que le trésorier imprime et fait signer : l'association, le bénévole, le numéro et la période de la note, le total de la note, le montant abandonné, la phrase « certifie renoncer au remboursement des frais ci-dessus et les laisser à l'association en tant que don », puis des blancs pour la date et la signature. Générée à la demande, jamais stockée (`lib/expense-reports/waiver-declaration.service.tsx`, gabarit `lib/pdf/templates/expense-waiver-declaration-pdf.tsx`).

- **Montant** : `amount` en euros (`12.34` ou `12,34`), strictement positif, deux décimales au plus, au plus le montant restant de la note (400 avec un message en français sinon). Sans `amount`, la déclaration porte sur le montant restant, qui est le total de la note moins les abandons déjà enregistrés (`remainingCents`).
- **Note** : comptabilisée et d'un bénéficiaire Bénévole, sinon 409 ; une note d'une autre société donne 404, comme pour un membre qui ne voit que ses propres notes. Même droit que `GET /api/expense-reports/[id]` (`entries:read`, 403 sinon).
- **Source** : BOI-IR-RICI-250-20 §170 à 240 : le bénévole renonce par écrit, l'association conserve la déclaration à l'appui de sa comptabilité.

## Abandon de frais enregistré

`POST /api/expense-reports/[id]/waivers` (multipart : `amount` en euros, `date` au format aaaa-mm-jj, `declaration` : le PDF, JPEG ou PNG signé, 5 Mo au plus), droits `expenses:validate`, `entries:create` et `entries:validate`. `GET` du même chemin (droit de la note, `entries:read`) renvoie `{ remainingCents, waivers: [{ id, amountCents, date, entryId, entryNumber, declarationFileId }], warnings }`. Code : `lib/expense-reports/expense-waiver.service.ts`.

La fiche de la note (`components/features/expense-reports/expense-waivers.tsx`) porte les deux cartes de l'abandon. Elles ne concernent qu'une note comptabilisée d'un Bénévole :

- **Abandon de frais** : visible tant que la note est comptabilisée, non lettrée et qu'il reste un montant à abandonner. Elle donne le reste dû, l'avertissement des trajets (`warnings`), le montant (prérempli avec le reste dû), la date (aujourd'hui), le lien **Télécharger la déclaration** (`GET .../waiver-declaration?amount=`, remplacé par un bouton inactif tant que le montant n'est pas valable) et le champ de la copie signée. **Enregistrer l'abandon** reste inactif sans fichier ; il demande une confirmation (l'abandon est définitif) puis envoie `POST .../waivers`. Un refus du serveur s'affiche sous le formulaire sans rien perdre de la saisie. Écriture encore en brouillon : seule une note demande de la valider d'abord ; sans les droits `expenses:validate`, `entries:create` et `entries:validate`, la carte montre l'avis d'accès à la place du formulaire. Elle disparaît pour un autre type de bénéficiaire, une note remboursée (les abandons passent avant le remboursement) ou entièrement abandonnée.
- **Abandons enregistrés** : l'historique (date, montant, écriture, lien **Voir la déclaration**), avec le reste dû ou « Note entièrement abandonnée ». Absente sans abandon.

L'en-tête de la fiche et la liste des notes affichent **Montant abandonné** dès qu'il y a un abandon et le statut **Abandonnée** pour une note entièrement abandonnée (filtre **Abandonnées** de la liste, `status=abandoned` de `GET /api/expense-reports`). Une note entièrement abandonnée dont le lettrage a été refusé (`letteringPending`) reste Abandonnée, sans badge Lettrée, avec une note qui renvoie vers Lettrage. Le filtre **Comptabilisées** et le filtre **Remboursées** n'incluent jamais une note abandonnée.

`GET /api/expense-reports/[id]/waivers/[waiverId]/declaration` sert la déclaration signée en ligne, avec son type de contenu (droit de la note, `entries:read`) ; 404 pour un abandon d'une autre note ou d'une autre société, ou d'une note qu'un membre en lecture ne voit pas (`readWaiverDeclaration`, même portée que la note).

- **Écriture** : une écriture **validée** à la date de l'abandon, dans le journal NDF, sinon OD : débit du compte du bénévole (4681, avec son compte auxiliaire), crédit 75412 « Abandons de frais par les bénévoles », du montant abandonné. Sources : Règlement ANC 2018-06 art. 141-4 (le bénévole renonce, la somme devient un produit de l'association) et art. 320-2 (4681, 75412). L'écriture porte `donationSource = 'expense_waiver'` (ADR 0003) ; la source `expense_waiver` est admise sur les écritures (`ENTRY_DONATION_SOURCES`), jamais sur une règle d'affectation (`DONATION_SOURCES` ne change pas). La date fixe l'année du don.
- **Conditions** (le service prend le verrou de la note) : note comptabilisée d'un bénéficiaire Bénévole dont l'écriture est validée et dont la ligne du bénéficiaire n'est pas lettrée, sinon 409. Montant de 0,01 € au reste dû (la ligne du bénéficiaire moins les abandons enregistrés), sinon 400. Date dans un exercice ouvert (400 sans exercice, 409 s'il est clôturé ou la période verrouillée) et pas avant la date de l'écriture de la note (400). Déclaration jointe, sinon 400. Plusieurs abandons simultanés ne dépassent jamais le total.
- **Déclaration conservée** : le fichier est lu par ses octets (jamais par son nom), stocké comme un justificatif (`receipt_files`, une ligne par contenu et par société) et lié à l'abandon (`expense_waivers.declarationFileId`).
- **Lettrage** : quand les abandons font tout le montant de la note, Kledg lettre la ligne du bénéficiaire avec toutes les lignes d'abandon (même code), après la transaction ; un abandon partiel ne lettre rien. Si ce lettrage est refusé (un abandon sur un autre exercice que la note, par exemple), l'abandon reste enregistré, la réponse porte `letteringPending` et la note se lettre dans Lettrage.
- **Définitif** : la table `expense_waivers` (RLS) n'a ni modification ni suppression (déclencheur de la base) ; son écriture validée ne se supprime pas non plus. Seule la suppression de la société l'emporte.
- **Avertissement** : Kledg ne connaît pas de barème officiel des bénévoles ; une note qui a au moins un trajet reçoit l'avertissement « Kledg ne connaît pas de barème officiel des bénévoles : vérifiez les indemnités kilométriques de la note » dans `warnings`. Un abandon n'est jamais refusé pour cette raison.

## Catégories automatiques

`GET|POST /api/expense-category-rules`, `PATCH|DELETE /api/expense-category-rules/[id]`. Un mot-clé trouvé dans le fournisseur ou le libellé, sans tenir compte des majuscules ni des accents, propose la catégorie (et le compte s'il est donné) : « sncf » pour Transport par exemple. La plus forte priorité l'emporte, puis le mot-clé le plus long. L'éditeur applique la règle quand la ligne est encore en « Autre dépense » ; le serveur l'applique à une ligne reçue sans catégorie (outil MCP). Les règles d'affectation des transactions (`lib/transactions`) servent un autre besoin (plusieurs champs bancaires, écriture complète) : une simple table de mots-clés par société suffit et reste prévisible. Aucun mot-clé n'est compilé en expression régulière.

## Import Qonto : non disponible

Vérifié le 4 octobre 2026 dans la référence publique de l'API Business de Qonto (docs.qonto.com, index `llms.txt` et page des portées OAuth) : **aucun point d'accès ne publie les notes de frais ni les remboursements de dépenses.**

- Les seules « requests » publiques sont `GET /v2/requests` (portée `organization.read`), dont le filtre `request_type` n'accepte que `transfer`, `multi_transfer`, `flash_card` et `virtual_card`, et leurs créations et décisions.
- Aucune portée OAuth ne couvre les notes de frais ; les pages `/expense-reports` ou `/reimbursements` de la référence n'existent pas.
- Le point d'accès `/expense_reports` n'y figure pas : Kledg ne l'appelle pas.

Un remboursement payé par Qonto arrive comme une transaction bancaire, rapprochée avec le compte du bénéficiaire puis lettrée avec la note (Remboursement). Si Qonto publie un jour un point d'accès, l'import se fera en lecture seule, sans doublon par identifiant Qonto.

## MCP

- `list_expense_reports`, `get_expense_report` : lecture, droit `entries:read` dans la société et la société autorisée pour la connexion, puis les notes que le rôle de l'utilisateur lui montre.
- `list_expense_claimants` : les bénéficiaires (identifiant, compte auxiliaire) que le rôle de l'utilisateur lui montre, droit `entries:read`.
- `create_draft_expense_report` (lecture et brouillons, `kledg:write`, droit `expenses:submit` comme `POST /api/expense-reports`) : crée une note en brouillon à partir de justificatifs (dépenses avec montant payé en euros, taux, TVA et éventuellement l'identifiant d'une pièce Qonto de la société) et de trajets, pour l'utilisateur ou, s'il valide les notes, pour un autre bénéficiaire. `dryRun: true` montre les totaux et la TVA récupérée par ligne sans rien enregistrer. Pour une société à l'impôt sur le revenu, chaque repas en déplacement porte `meal` (parts déductible et non déductible, seuils de l'année, source ; `status: ask` quand il faut préciser `mealTaker`, EXPLOITANT ou EMPLOYEE) ; `get_expense_report` donne le même `meal` par ligne et `mealRule`. La note reste un brouillon : la personne la soumet, un valideur la valide et la comptabilise dans Kledg. La réponse donne le lien `reviewUrl` vers la note. Cet outil demandait auparavant le contrôle total.

## Limites

- Kledg ne stocke pas les fichiers des justificatifs (voir Justificatifs).
- Pas de note en devise : une dépense à l'étranger se saisit pour le montant débité en euros, à 0 % de TVA.
- Pas d'avance sur frais ni de lettrage partiel : un remboursement partiel attend d'être complété pour lettrer la note. Après un abandon partiel, le remboursement se fait en une seule fois pour le reste dû ; aucun lien entre une note et un virement non lettré (ADR 0005).
- La limite des cadeaux s'applique au total de l'année seulement aux lignes qui nomment leur bénéficiaire ; une ligne qui regroupe plusieurs objets ou bénéficiaires est vérifiée comme un seul cadeau.
- L'aperçu `dryRun` de l'outil MCP `create_draft_expense_report` calcule les trajets d'un bénévole au barème des salariés ; la note enregistrée, elle, est calculée au barème des bénévoles (voir Trajets d'un bénévole).
- Le cumul kilométrique de l'année compte les notes saisies dans Kledg : des trajets remboursés hors de Kledg dans l'année ne sont pas connus.
- Repas de l'exploitant : les circonstances exceptionnelles qui justifieraient une dépense au-delà de la limite (BOI-BNC-BASE-40-60-60, § 150) ne sont pas saisies ; le comptable les apprécie et corrige l'écriture. Les seuils ne s'appliquent qu'au compte 62568 : Kledg ne prépare pas la 2031-SD ni la 2035-SD.
