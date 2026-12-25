# Ressources reçues de l'étranger (association qui exerce un culte)

Une association qui exerce un culte joint à son annexe un état séparé des avantages et des ressources provenant de l'étranger. Kledg enregistre les mentions de chaque ressource, depuis son écriture ou depuis la page « Ressources étrangères », et imprime l'état dans l'annexe ([annexe-et-2054.md](annexe-et-2054.md)).

Sont concernées les associations dont le [régime de culte](associations.md) est renseigné (`keepsForeignResources`, `lib/companies/worship-regime.ts`).

## Sources

- Loi du 9 décembre 1905 art. 21 ; loi du 2 janvier 1907 art. 4 et 4-1.
- Décret n° 2021-1812 du 24 décembre 2021 : art. 1 (contributeurs), art. 3 (regroupement par État), art. 4 (mentions, ordre des dates, total par État).
- Territoires français refusés : BOI-IR-CHAMP-10 § 50 (les cinq départements d'outre-mer sont la France pour l'impôt sur le revenu, les autres collectivités d'outre-mer sont hors de France) ; Constitution art. 72-3 et titre XIII (ces collectivités relèvent de la République).
- Règlement ANC 2018-06 art. 434-1 à 434-3 (ajoutés par le règlement ANC 2022-04). L'IR3 sous l'art. 434-1 : l'état s'applique que les contributions en nature soient comptabilisées ou non.

## Une ressource

Table `foreign_resources`, à part des écritures : les mentions se complètent après la validation, une écriture peut porter plusieurs ressources et un avantage en nature peut n'en avoir aucune. Aucun nom de donateur ni texte libre : l'écriture est la trace.

| Champ | Valeurs |
| --- | --- |
| `country` | Code ISO 3166-1 alpha-2 de l'État étranger (`lib/foreign-resources/countries.ts`). Refusés : `FR`, `GP`, `MQ`, `GF`, `RE` et `YT` pour tout contributeur ; `PF`, `NC`, `WF`, `PM`, `BL`, `MF` et `TF` pour `public_body` et `legal_person` (acceptés pour `natural_person`) |
| `contributorKind` | `public_body` (État ou autre collectivité publique), `legal_person` (Autre personne morale), `natural_person` (Personne physique) |
| `nature`, en numéraire | `cash_contribution`, `cash_loan`, `cash_gift`, `cash_liberality`, `cash_membership`, `cash_sale`, `cash_sponsorship`, `cash_other` |
| `nature`, en nature | `kind_staff`, `kind_real_estate`, `kind_goods`, `kind_services`, `kind_other` |
| `nature`, fonds propres | `equity` |
| `channel` | `direct`, `indirect` |
| `paymentMethod` | `cash`, `transfer`, `cheque`, `card`, `other` |
| `date` | Jour de l'exercice |
| `periodEnd` | Fin de la période d'un avantage en nature |
| `amount` | Montant ou valorisation, supérieur à zéro, deux décimales au maximum |

Les libellés français sont dans `lib/foreign-resources/kinds.ts`.

## Règles

- Une ressource en numéraire a une écriture et un mode de paiement.
- Un avantage en nature n'a pas de mode de paiement ; son écriture est facultative ; lui seul a une fin de période, qui ne précède pas sa date.
- Un apport en fonds propres accepte les deux, ou aucun.
- L'écriture est de la société et de l'exercice de la ressource.
- Les montants enregistrés sur une écriture ne dépassent pas le total de son débit. La ligne de l'écriture est verrouillée avant la somme : deux enregistrements simultanés ne peuvent pas la dépasser ensemble.
- L'enregistrement, la modification et la suppression restent possibles quand l'écriture est validée et quand l'exercice est clôturé : ils ne changent pas les comptes. Chacun écrit une ligne d'audit, avec les identifiants seulement.
- Modifier un brouillon qui porte des ressources est refusé (400) quand son total au débit passerait sous leur montant, ou quand il changerait d'exercice : il faut d'abord modifier ou supprimer les ressources. La règle est tenue par le déclencheur `kledg_check_foreign_resources`, à la validation de la transaction, quel que soit le chemin de modification.
- Deux modifications simultanées d'une ressource s'appliquent l'une après l'autre (verrou consultatif sur la ressource).
- Supprimer un brouillon supprime ses ressources : la confirmation de la liste des écritures donne leur nombre. Un exercice qui porte une ressource ne se supprime pas (409).

## État de l'année

`lib/foreign-resources/statement.ts` est le seul endroit qui regroupe et totalise : par État, dans l'ordre des noms français, les lignes dans l'ordre des dates, un total par État et un total général en centimes. Une ressource compte quand elle n'a pas d'écriture, ou quand son écriture est validée et non contre-passée. Les autres sont rendues avec `countedReason` (`draft` ou `reversed`) et restent hors des totaux.

## Interface

Code : `components/features/foreign-resources/`. Les libellés des listes et les règles entre les mentions viennent de `lib/foreign-resources/kinds.ts` : le formulaire juge une valeur avec le schéma de l'API, et la liste des États écarte ceux que `refusedCountryMessage` refuse pour le contributeur choisi.

**Page** `/ressources-etrangeres` (menu États, pour une association qui a un régime de culte) : les ressources d'un exercice par État, avec les totaux de l'API, sans recalcul ni tri côté navigateur. Une ligne hors des totaux dit pourquoi (écriture en brouillon ou contre-passée). Une ligne se modifie et se supprime (après confirmation) ; une ligne avec écriture y mène.

**Carte « Ressource de l'étranger »** de la page d'une écriture (brouillon ou validée) : les ressources de cette écriture et ce qu'il reste à enregistrer dessus. « Ajouter » reprend la date de l'écriture et ce montant. La carte relit la liste quand l'écriture est validée.

**Argent et fonds propres** : ils s'ajoutent depuis leur écriture, par la carte. La page n'ajoute qu'un avantage en nature sans écriture ; une somme d'argent sans écriture n'existe pas (voir « Règles »).

**Exercice clôturé** : la page et la carte gardent l'ajout, la modification et la suppression, et la page le dit.

**Droits** : sans `entries:create`, les actions sont absentes ; sans régime de culte, la page affiche le refus de l'API et l'écriture n'a pas de carte.

Tests : `components/features/foreign-resources/__tests__/`, `app/(company)/[companyId]/entries/[id]/__tests__/entry-detail-page.test.tsx`.

## API

| Route | Droit | Effet |
| --- | --- | --- |
| `GET /api/foreign-resources?companyId=&fiscalYearId=&entryId=` | `entries:read` | Exercices, ressources de l'exercice (par défaut l'exercice ouvert) et groupes par État ; `unsupportedReason` pour les autres sociétés. Avec `entryId` : les seules ressources de cette écriture, dans son exercice, et `entryLeftCents`, ce qu'il reste à enregistrer dessus |
| `POST /api/foreign-resources` | `entries:create` | Enregistre (201) ; 409 sans régime de culte |
| `PATCH /api/foreign-resources/[id]` | `entries:create` | Modifie les champs envoyés, sous les mêmes règles |
| `DELETE /api/foreign-resources/[id]` | `entries:create` | Supprime (204) |

## Limites

- Retirer le régime de culte garde les ressources : elles se relisent et se modifient quand il est rétabli.
- La déclaration en préfecture (loi de 1905 art. 19-3), la certification des comptes et les seuils ne sont pas gérés.
- L'origine n'est jamais devinée depuis un libellé bancaire ou un IBAN.
- Le serveur MCP n'a pas d'outil pour ces ressources.
