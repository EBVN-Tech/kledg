/**
 * Default balance sheet of an association: the model of règlement ANC
 * n° 2018-06, art. 421-1 (Recueil des normes comptables, secteur non
 * lucratif, version of 1 January 2026).
 *
 * The regulation has a single model, so the same layout serves the variants
 * `complete` and `simplified`. Rows, order and labels are those of the table
 * (straight apostrophes, no colon after a heading). Rows the table does not
 * show but the chart of an association needs are subdivisions of a row,
 * which art. 410-2 allows when the structure is kept: fonds commercial,
 * autres immobilisations incorporelles and corporelles, avances et acomptes
 * versés and reçus. Every row says so in its notes.
 *
 * Account mapping: a row that is also a row of the PCG model reuses the
 * account codes of default-pcg-config-complete-2026.ts. The association
 * rows take the accounts of art. 320-2:
 * - Donations temporaires d'usufruit 204 (2804); Biens reçus par legs ou
 *   donations destinés à être cédés 24 (294); Créances reçues par legs ou
 *   donations 461; Dettes des legs ou donations 466.
 * - Fonds propres sans droit de reprise: statutaires 1021, 1022, 1023 (but
 *   10232 « Dotations non consomptibles complémentaires », art. 320-2),
 *   complémentaires 10232 and 10 (the rest of the 10, 1024 and the capital accounts
 *   101, 104, 109 that an association does not use); avec droit de reprise:
 *   statutaires 1032, complémentaires 103. Réserves: 1063, 1068, autres 106.
 * - Fonds propres consomptibles 108; Fonds reportés liés aux legs ou
 *   donations 191; Fonds dédiés 19; Provisions pour charges 15.
 * - Emprunts obligataires et assimilés 161, 163 (titres associatifs 1631).
 * Allocation is by the most specific prefix (lib/reports/statements/allocation.ts),
 * checked over the chart of an association by
 * lib/reports/statements/__tests__/anc-2018-06-balance-sheet.test.ts.
 *
 * Form codes: none, except the result line of the passif (DI), which the
 * statements engine looks up to place the result of the year. Screens and
 * PDFs do not print form codes for an association (ADR 0002 of the project
 * memory).
 */

import { createConfig, type DefaultBalanceSheetConfigEntry } from './default-pcg-config-complete-2026'

type Variant = 'complete' | 'simplified'
type Options = Parameters<typeof createConfig>[2]

const SOURCE = 'ANC 2018-06 art. 421-1'
const SUBDIVISION = 'ANC 2018-06 art. 421-1, subdivision de la rubrique (art. 410-2)'

function buildAncBalanceSheetConfig(variant: Variant): DefaultBalanceSheetConfigEntry[] {
  let n = 0
  const order = () => ++n
  const row = (label: string, options: Omit<Options, 'order' | 'notes'>, notes = SOURCE) =>
    createConfig(variant, label, { ...options, order: order(), notes })

  /** A row with account codes on the actif side, shown with its depreciation. */
  const asset = (
    label: string,
    accountCodes: string[],
    amortissementAccountCodes: string[] = [],
    notes = SOURCE
  ) =>
    row(
      label,
      {
        accountCodes,
        amortissementAccountCodes,
        balanceType: 'debit',
        displayType: 'brut_amort_net',
      },
      notes
    )
  /** A row with account codes on the passif side. */
  const liability = (label: string, accountCodes: string[], options: Omit<Options, 'order' | 'notes' | 'accountCodes'> = {}, notes = SOURCE) =>
    row(label, { ...options, accountCodes, balanceType: 'credit', displayType: 'net' }, notes)
  /** A heading that adds up its children. */
  const total = (label: string, section: 'actif' | 'passif' | undefined, lineType: 'group' | 'sum', children: () => DefaultBalanceSheetConfigEntry[]) => {
    const own = order()
    return createConfig(variant, label, {
      section,
      lineType,
      balanceType: 'auto',
      displayType: section === 'passif' ? 'net' : 'brut_amort_net',
      order: own,
      notes: SOURCE,
      children: children(),
    })
  }

  return [
    // ========== ACTIF ==========
    row("Frais d'établissement (I)", {
      section: 'actif',
      accountCodes: ['201'],
      amortissementAccountCodes: ['2801', '2901'],
      balanceType: 'debit',
      displayType: 'brut_amort_net',
    }),
    total('ACTIF IMMOBILISE', 'actif', 'sum', () => [
      total('Immobilisations incorporelles', undefined, 'group', () => [
        asset('Frais de développement', ['203'], ['2803', '2903']),
        asset("Donations temporaires d'usufruit", ['204'], ['2804']),
        asset(
          'Concessions, brevets, licences, marques, procédés, solutions informatiques, droits et valeurs similaires',
          ['205'],
          ['2805', '2905']
        ),
        // The droit au bail (206) goes with the fonds commercial, as in the PCG model
        asset('Fonds commercial', ['206', '207'], ['2806', '2807', '2906', '2907'], SUBDIVISION),
        asset('Autres immobilisations incorporelles', ['208', '20'], ['2808', '2908', '280', '290'], SUBDIVISION),
        asset('Immobilisations incorporelles en cours, avances et acomptes', ['232', '237'], ['2932']),
      ]),
      total('Immobilisations corporelles', undefined, 'group', () => [
        asset('Terrains', ['211', '212'], ['2811', '2911', '2812', '2912']),
        asset('Constructions', ['213', '214'], ['2813', '2814', '2913', '2914']),
        asset('Installations techniques, matériel et outillage industriels', ['215'], ['2815', '2915']),
        asset(
          'Autres immobilisations corporelles',
          ['218', '21', '22'],
          ['2818', '2918', '281', '282', '291', '292', '28', '29'],
          SUBDIVISION
        ),
        asset('Immobilisations corporelles en cours, avances et acomptes', ['231', '238', '23'], ['2931', '293']),
      ]),
      asset('Biens reçus par legs ou donations destinés à être cédés', ['24'], ['294']),
      total('Immobilisations financières', undefined, 'group', () => [
        asset('Participations', ['261', '262', '266', '26'], ['2961', '2962', '2966', '296']),
        asset('Créances rattachées à des participations', ['267', '268'], ['2967', '2968']),
        // 273 (titres de l'activité de portefeuille) has no row of its own in this model
        asset('Autres titres immobilisés', ['271', '272', '273', '27682', '277'], ['2971', '2972', '2973']),
        asset('Prêts', ['274', '27684'], ['2974']),
        asset('Autres immobilisations financières', ['275', '2761', '27685', '27688', '27'], ['297']),
      ]),
    ]),
    total('ACTIF CIRCULANT', 'actif', 'sum', () => [
      asset('Stocks et en-cours', ['31', '32', '33', '34', '35', '36', '37', '38'], ['391', '392', '393', '394', '395', '397', '39']),
      asset('Avances et acomptes versés sur commandes', ['4091'], [], SUBDIVISION),
      total('Créances', undefined, 'group', () => [
        asset('Créances clients, usagers et comptes rattachés', ['411', '413', '414', '416', '418', '41'], ['491']),
        asset('Créances reçues par legs ou donations', ['461']),
        asset(
          'Autres créances',
          ['4096', '4097', '4098', '425', '439', '44', '45', '462', '465', '467', '18', '40', '42', '43', '46', '47', '48', '58'],
          ['495', '496', '49']
        ),
        asset("Charges constatées d'avance", ['486', '4886']),
      ]),
      row('Valeurs mobilières de placement', {
        accountCodes: ['50'],
        excludedAccountCodes: ['509'],
        amortissementAccountCodes: ['590', '59'],
        balanceType: 'debit',
        displayType: 'brut_amort_net',
      }),
      asset('Instruments financiers à terme et jetons détenus', ['52']),
      asset('Disponibilités', ['51', '53', '54']),
    ]),
    row("Frais d'émission des emprunts (IV)", { accountCodes: ['481'], balanceType: 'debit', displayType: 'net', section: 'actif' }),
    row('Primes de remboursement des emprunts (V)', { accountCodes: ['169'], balanceType: 'debit', displayType: 'net', section: 'actif' }),
    row("Ecarts de conversion et différences d'évaluation Actif (VI)", {
      accountCodes: ['474', '476'],
      balanceType: 'debit',
      displayType: 'net',
      section: 'actif',
    }),

    // ========== PASSIF ==========
    total('FONDS PROPRES', 'passif', 'sum', () => [
      total('Situation nette', undefined, 'sum', () => [
        total('Fonds propres sans droit de reprise', undefined, 'group', () => [
          liability('Fonds propres statutaires', ['1021', '1022', '1023']),
          // 10232 is more specific than 1023; 10 takes what no other row of the 10 takes: 1024, 102, the capital accounts 101, 104, 109
          liability('Fonds propres complémentaires', ['10232', '1024', '102', '10', '101', '104', '109']),
        ]),
        total('Fonds propres avec droit de reprise', undefined, 'group', () => [
          liability('Fonds propres statutaires', ['1032']),
          liability('Fonds propres complémentaires', ['1034', '103']),
        ]),
        // 107 (écart d'équivalence) is an écart de réévaluation, as in the PCG model
        liability('Ecarts de réévaluation', ['105', '107']),
        total('Réserves', undefined, 'group', () => [
          liability('Réserves statutaires ou contractuelles', ['1063']),
          liability("Réserves pour projet de l'entité", ['1068']),
          liability('Autres', ['1061', '1062', '1064', '106']),
        ]),
        liability('Report à nouveau', ['11']),
        liability("Excédent ou déficit de l'exercice", ['12'], { formCode: 'DI' }),
      ]),
      liability('Fonds propres consomptibles', ['108']),
      liability("Subventions d'investissement", ['13']),
      liability('Provisions réglementées', ['14']),
    ]),
    total('AUTRES FONDS PROPRES', 'passif', 'sum', () => [
      // 1671 (16711, 16712): the non-repayable funds of the chart; 1673, 1674 and the rest of 167 stay conditional advances
      liability('Fonds non remboursables', ['1671']),
      liability('Avances conditionnées', ['1673', '1674', '167']),
      liability('Droits du concédant', ['229']),
    ]),
    total('FONDS REPORTES ET DEDIES', 'passif', 'sum', () => [
      liability('Fonds reportés liés aux legs ou donations', ['191']),
      liability('Fonds dédiés', ['19']),
    ]),
    total('PROVISIONS', 'passif', 'sum', () => [
      liability('Provisions pour risques', ['151']),
      liability('Provisions pour charges', ['152', '15']),
    ]),
    total('DETTES', 'passif', 'sum', () => [
      liability('Emprunts obligataires et assimilés', ['161', '163']),
      liability('Emprunts et dettes auprès des établissements de crédit', ['164', '51']),
      // 45 (C) and 426: comptes courants and personnel deposits are financial debts, as in the PCG model
      liability('Emprunts et dettes financières diverses', ['165', '166', '168', '17', '16', '426', '45'], {
        excludedAccountCodes: ['167', '169'],
      }),
      liability('Instruments financiers à terme', ['52']),
      liability('Avances et acomptes reçus sur commandes en cours', ['4191'], {}, SUBDIVISION),
      liability('Dettes fournisseurs et comptes rattachés', ['401', '403', '4081', '4088', '40']),
      liability('Dettes des legs ou donations', ['466']),
      liability('Dettes fiscales et sociales', ['421', '422', '424', '427', '428', '431', '437', '438', '42', '43', '44']),
      liability('Dettes sur immobilisations et comptes rattachés', ['269', '279', '404', '405', '4084']),
      liability('Autres dettes', ['4196', '4197', '4198', '41', '46', '47', '48', '18', '58', '509']),
      liability("Produits constatés d'avance", ['487', '4887']),
    ]),
    row("Ecarts de conversion et différences d'évaluation Passif (VI)", {
      accountCodes: ['475', '477'],
      balanceType: 'credit',
      displayType: 'net',
      section: 'passif',
    }),
  ]
}

export const COMPLETE_ANC_2018_06_BALANCE_SHEET_CONFIG_2026 = buildAncBalanceSheetConfig('complete')
export const SIMPLIFIED_ANC_2018_06_BALANCE_SHEET_CONFIG_2026 = buildAncBalanceSheetConfig('simplified')
