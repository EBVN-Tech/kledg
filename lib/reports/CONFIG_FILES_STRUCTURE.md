# Structure des fichiers de configuration

## 📋 Vue d'ensemble

Il existe des fichiers de configuration par défaut pour le **Bilan** et le **Compte de Résultat**, avec différentes variantes (complet/simplifié) et formats (ancien/nouveau).

## 📊 Bilan (Balance Sheet)

### Fichiers actifs (utilisés)

1. **`default-pcg-config-complete-2026.ts`** ✅
   - Format : Nouveau (structure nested avec `children`)
   - Variante : `complete`
   - Utilisé par : `create-default-pcg-config.service.ts`
   - Structure : Hiérarchique avec `parentId` (pas de `linePath`)

2. **`default-pcg-config-simplified-2026.ts`** ✅
   - Format : Nouveau (structure nested avec `children`)
   - Variante : `simplified`
   - Utilisé par : `create-default-pcg-config.service.ts`
   - Structure : Hiérarchique avec `parentId` (pas de `linePath`)

3. **`default-anc-2018-06-config-2026.ts`** ✅
   - Format : Nouveau (structure nested avec `children`)
   - Modèle : bilan d'une **association** (règlement ANC 2018-06, art. 421-1), une seule mise en page pour les variantes `complete` et `simplified` (le règlement n'a qu'un modèle)
   - Choisi par : `create-default-pcg-config.service.ts` quand `statementModelOf(legalType)` vaut `'anc-2018-06'` (`lib/reports/statements/statement-model.ts`) ; toute autre forme garde les fichiers PCG
   - Lignes et libellés de l'art. 421-1 ; les rubriques que le tableau ne montre pas mais dont le plan d'une association a besoin (fonds commercial, autres immobilisations, avances et acomptes) sont des subdivisions (art. 410-2) ; chaque ligne cite sa source dans `notes`
   - Comptes : ceux du fichier PCG complet pour les lignes communes, ceux de l'art. 320-2 pour les lignes associatives ; pas de code de case, sauf `DI` (ligne du résultat)
   - Reconnu comme mise en page « par défaut » par `classifyLayout` (`layout-upgrade.ts`) ; `defaultBalanceSheetRules(variant, model)` en donne les règles sans base de données

### Fichiers obsolètes (non utilisés)

4. **`default-pcg-configs.ts`** ❌ **SUPPRIMÉ**
   - Format : Ancien (avec `linePath`)
   - Variantes : `complete` et `simplified`
   - **A ÉTÉ SUPPRIMÉ** - Le service utilise uniquement les fichiers 2026

## 📈 Compte de Résultat (Income Statement)

### Fichiers actifs (utilisés)

1. **`default-pcg-config-complete-2026.ts`** ✅
   - Format : Nouveau (structure nested avec `children`)
   - Variante : `complete`
   - Utilisé par : `create-default-pcg-config.service.ts`
   - Structure : Hiérarchique avec `parentId` (pas de `linePath`)

2. **`default-pcg-config-simplified-2026.ts`** ✅
   - Format : Ancien (avec `linePath`) - converti en `parentId` par le service
   - Variante : `simplified`
   - Utilisé par : `create-default-pcg-config.service.ts` pour la variante `simplified`
   - **Note** : Utilise encore l'ancien format `linePath` mais avec le suffixe `-2026` pour cohérence

3. **`default-anc-2018-06-config-2026.ts`** ✅
   - Format : Nouveau (structure nested avec `children`)
   - Modèle : compte de résultat d'une **association** (règlement ANC 2018-06, art. 422-1), une seule mise en page pour les variantes `complete` et `simplified`, sans le cas « travaux avec les biens » du secteur construction
   - Choisi par : `create-default-pcg-config.service.ts` quand `statementModelOf(legalType)` vaut `'anc-2018-06'` ; toute autre forme garde les fichiers PCG
   - Lignes et libellés de l'art. 422-1, de « PRODUITS D'EXPLOITATION » à « EXCEDENT OU DEFICIT » ; les lignes « dont » (dons en nature, parrainages) sont des sous-lignes d'une somme avec une sous-ligne « Autres », pour ne rien compter deux fois (art. 410-2) ; le bloc « Contributions volontaires en nature » n'est pas construit (lot 6) ; chaque ligne cite sa source dans `notes`
   - Comptes : ceux du fichier PCG complet pour les lignes communes, ceux de l'art. 320-2 pour les lignes associatives ; codes de case uniquement sur les totaux et résultats intermédiaires (FR, GF, GG, GP, GU, GV, GW, HD, HH, HI, HJ, HK, HL, HM, HN), pour que les formules de `income-statement.ts` s'appliquent sans changement
   - Reconnu comme mise en page « par défaut » par `classifyLayout` ; `defaultIncomeStatementRules(variant, worksAsGoods, model)` en donne les règles sans base de données

## 🔍 Où trouver les fichiers

### Bilan
```
lib/reports/balance-sheet/config/
├── default-pcg-config-complete-2026.ts      ✅ Utilisé (complete)
├── default-pcg-config-simplified-2026.ts    ✅ Utilisé (simplified)
└── default-anc-2018-06-config-2026.ts       ✅ Utilisé (association, complete et simplified)
```

### Compte de Résultat
```
lib/reports/income-statement/config/
├── default-pcg-config-complete-2026.ts      ✅ Utilisé (complete)
├── default-pcg-config-simplified-2026.ts    ✅ Utilisé (simplified)
└── default-anc-2018-06-config-2026.ts       ✅ Utilisé (association, complete et simplified)
```

## 🔧 Service de création

Les services `create-default-pcg-config.service.ts` déterminent quel fichier utiliser :

- **Bilan** : Utilise toujours les fichiers `-2026.ts` (nouveau format) : le fichier ANC 2018-06 pour une association, les fichiers PCG pour les autres formes juridiques
- **Compte de Résultat** :
  - association → `default-anc-2018-06-config-2026.ts` (les deux variantes)
  - `complete` → `default-pcg-config-complete-2026.ts` (nouveau format)
  - `simplified` → `default-pcg-config-simplified-2026.ts` (ancien format avec `linePath`, converti en `parentId`)

## 📝 Différences entre les formats

### Ancien format (avec `linePath`)
```typescript
{
  linePath: 'actif.immobilise.incorporelles.fondsCommercial',
  lineLabel: 'Fonds commercial',
  accountCodes: ['207'],
  // ...
}
```
- Utilise `linePath` pour définir la hiérarchie
- Converti en structure `parentId` par le service

### Nouveau format (avec `children`)
```typescript
{
  lineLabel: 'Immobilisations incorporelles',
  accountCodes: [],
  children: [
    {
      lineLabel: 'Fonds commercial',
      accountCodes: ['207'],
      // ...
    }
  ]
}
```
- Structure hiérarchique explicite avec `children`
- Plus lisible et maintenable
- Utilise directement `parentId` en base de données

## 🚨 Problème de doublon

Si vous voyez des doublons dans le bilan, cela peut venir de :
1. **Configuration en base de données** : Plusieurs configurations créées (vérifier via l'éditeur de configuration)
2. **Fichiers de configuration** : Les fichiers ne sont pas la cause directe (ils servent uniquement à créer la config initiale)

## ✅ Actions recommandées

1. ✅ **Supprimé** `lib/reports/balance-sheet/config/default-pcg-configs.ts` (obsolète)
2. ✅ **Créé** `lib/reports/income-statement/config/default-pcg-config-simplified-2026.ts` pour uniformiser le format
3. ✅ **Supprimé** `lib/reports/income-statement/config/default-pcg-configs.ts` (obsolète)
4. **Vérifier** les configurations en base de données pour identifier les doublons
