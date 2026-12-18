/**
 * Default income statement of an association: the model of règlement ANC
 * n° 2018-06, art. 422-1 (Recueil des normes comptables, secteur non
 * lucratif, version of 1 January 2026).
 *
 * The regulation has a single model, so the same layout serves the variants
 * `complete` and `simplified`. Rows, order and labels are those of the table
 * (straight apostrophes, no colon after a heading). The two "dont" rows
 * (dons en nature, parrainages) are sub-lines of their heading next to an
 * "Autres" sub-line that carries the rest, so no amount is counted twice
 * (art. 410-2 allows a more detailed subdivision); their notes say so.
 * "Contributions volontaires en nature" is not in this layout: the engine
 * places classes 6 and 7 only. The block is built from class 8 outside the
 * editable layout, in lib/reports/statements/volunteer-contributions.ts.
 *
 * Account mapping: a row that is also a row of the PCG model reuses the
 * account codes of default-pcg-config-complete-2026.ts (financial and
 * exceptional sections, participation, impôts, Impôts et taxes, Salaires,
 * Cotisations sociales, dotations). Account codes are prefixes and the most
 * specific prefix wins (lib/reports/statements/allocation.ts). The rows of
 * an association take the accounts of art. 320-2: Cotisations 756; Dons
 * manuels 7541; Mécénats 7542; Legs, donations et assurances-vie 7543;
 * Contributions financières 755; Versements des fondateurs 753; Utilisations
 * des fonds dédiés 789; Aides financières 657; Valeurs comptables des
 * immobilisations cédées 652; Reports en fonds dédiés 689. The coverage of
 * the chart of an association is checked by
 * lib/reports/statements/__tests__/anc-2018-06-income-statement.test.ts.
 *
 * Form codes: none, except the totals and intermediate results that equal a
 * box of the forms 2052 and 2053 (FR, GF, GG, GP, GU, GV, GW, HD, HH, HI,
 * HJ, HK, HL, HM, HN), so that the result formulas of the statements engine
 * work unchanged. Screens and PDFs do not print form codes for an
 * association (ADR 0002 of the project memory).
 */

import { createConfig, type IncomeStatementRootEntry, type DefaultIncomeStatementConfigEntry } from './default-pcg-config-complete-2026'

type Variant = 'complete' | 'simplified'

const SOURCE = 'ANC 2018-06 art. 422-1'
const SUBDIVISION = 'ANC 2018-06 art. 422-1, subdivision de la rubrique (art. 410-2)'

function buildAncIncomeStatementConfig(variant: Variant): IncomeStatementRootEntry[] {
  let rootCount = 0
  /** The rows of a list, numbered as written: `build` gets the counter. */
  const ordered = (build: (next: () => number) => DefaultIncomeStatementConfigEntry[]) => {
    let n = 0
    return build(() => ++n)
  }
  const nextRoot = () => ++rootCount

  type Options = Parameters<typeof createConfig>[2]
  /** A row with account codes. `side` is the normal balance of its accounts. */
  const line = (
    label: string,
    side: 'credit' | 'debit',
    accountCodes: string[],
    order: number,
    options: Omit<Options, 'order' | 'accountCodes' | 'balanceType' | 'notes'> & { notes?: string } = {}
  ) => createConfig(variant, label, { ...options, accountCodes, balanceType: side, order, notes: options.notes ?? SOURCE })
  /** A heading that adds up its children. */
  const sum = (
    label: string,
    order: number,
    children: DefaultIncomeStatementConfigEntry[],
    options: Omit<Options, 'order' | 'children' | 'balanceType' | 'lineType' | 'notes'> = {}
  ) => createConfig(variant, label, { ...options, lineType: 'sum', balanceType: 'auto', order, notes: SOURCE, children })

  const produits = (entry: (order: number) => DefaultIncomeStatementConfigEntry) =>
    ({ ...entry(nextRoot()), section: 'produits' }) as IncomeStatementRootEntry
  const charges = (entry: (order: number) => DefaultIncomeStatementConfigEntry) =>
    ({ ...entry(nextRoot()), section: 'charges' }) as IncomeStatementRootEntry

  return [
    // ========== PRODUITS ==========
    produits((order) =>
      sum(
        "PRODUITS D'EXPLOITATION",
        order,
        ordered((n) => [
          line('Cotisations', 'credit', ['756'], n()),
          sum(
            'Ventes de biens et services',
            n(),
            ordered((m) => [
              sum(
                'Ventes de biens',
                m(),
                ordered((k) => [
                  line('dont ventes de dons en nature', 'credit', ['7073'], k(), { notes: SUBDIVISION }),
                  // 7091 and 7092 (rebates) and 7097 go with the goods, as in the PCG model
                  line('Autres ventes de biens', 'credit', ['701', '702', '703', '7091', '7092', '707', '7097'], k(), { notes: SUBDIVISION }),
                ])
              ),
              sum(
                'Ventes de prestations de service',
                m(),
                ordered((k) => [
                  line('dont parrainages', 'credit', ['7063'], k(), { notes: SUBDIVISION }),
                  // 70 takes what no other row of the 70 takes: the services, the rebates and the other products
                  line('Autres prestations de service', 'credit', ['704', '705', '706', '708', '7094', '7095', '7096', '7098', '70'], k(), {
                    notes: SUBDIVISION,
                  }),
                ])
              ),
            ])
          ),
          sum(
            'Produits de tiers financeurs',
            n(),
            ordered((m) => [
              line("Concours publics et subventions d'exploitation", 'credit', ['73', '74'], m()),
              line('Versements des fondateurs ou consommations de la dotation consomptible', 'credit', ['753'], m()),
              sum(
                'Ressources liées à la générosité du public',
                m(),
                ordered((k) => [
                  // 754 takes what 7541 and the two others leave out
                  line('Dons manuels', 'credit', ['7541', '754'], k()),
                  line('Mécénats', 'credit', ['7542'], k()),
                  line('Legs, donations et assurances-vie', 'credit', ['7543'], k()),
                ])
              ),
              line('Contributions financières', 'credit', ['755'], m()),
            ])
          ),
          line('Reprises sur amortissements, dépréciations et provisions', 'credit', ['781', '78', '79'], n()),
          line("Produits des cessions d'immobilisations incorporelles et corporelles", 'credit', ['757'], n()),
          line('Utilisations des fonds dédiés', 'credit', ['789'], n()),
          line('Autres produits', 'credit', ['71', '72', '75'], n()),
        ]),
        { formCode: 'FR' }
      )
    ),
    produits((order) => sum("1. RESULTAT D'EXPLOITATION (I - II)", order, [], { formCode: 'GG' })),
    produits((order) =>
      sum(
        'PRODUITS FINANCIERS',
        order,
        ordered((n) => [
          line('De participation', 'credit', ['761'], n()),
          line("D'autres valeurs mobilières et créances de l'actif immobilisé", 'credit', ['762', '764'], n()),
          line('Autres intérêts et produits assimilés', 'credit', ['763', '765', '768', '76'], n()),
          line('Reprises sur dépréciations et provisions', 'credit', ['786'], n()),
          line('Différences positives de change', 'credit', ['766'], n()),
          line('Produits des immobilisations financières cédées', 'credit', ['7671', '7672'], n()),
          line(
            "Produits nets sur cessions de valeurs mobilières de placement et d'instruments de trésorerie",
            'credit',
            ['7673', '7674', '767'],
            n()
          ),
        ]),
        { formCode: 'GP' }
      )
    ),
    produits((order) => sum('2. RESULTAT FINANCIER (III - IV)', order, [], { formCode: 'GV' })),
    produits((order) => sum('3. RESULTAT COURANT avant impôts (I - II + III - IV)', order, [], { formCode: 'GW' })),
    produits((order) => line('PRODUITS EXCEPTIONNELS (V)', 'credit', ['77', '787'], order, { formCode: 'HD' })),
    produits((order) => sum('4. RESULTAT EXCEPTIONNEL (V - VI)', order, [], { formCode: 'HI' })),
    produits((order) => sum('Total des produits (I + III + V)', order, [], { formCode: 'HL' })),
    produits((order) => sum('EXCEDENT OU DEFICIT', order, [], { formCode: 'HN' })),

    // ========== CHARGES ==========
    charges((order) =>
      sum(
        "CHARGES D'EXPLOITATION",
        order,
        ordered((n) => [
          line('Achats de marchandises', 'debit', ['607', '6087', '6097'], n()),
          line('Variation de stock', 'debit', ['603'], n()),
          // 60 takes what no other row of the 60 takes (604 to 606, 608, 609, 601, 602)
          line('Autres achats et charges externes', 'debit', ['604', '605', '606', '608', '609', '60', '61', '62'], n()),
          line('Aides financières', 'debit', ['657'], n()),
          line('Impôts, taxes et versements assimilés', 'debit', ['63'], n()),
          line('Salaires', 'debit', ['641', '644', '648', '649', '64'], n()),
          line('Cotisations sociales', 'debit', ['645', '646', '647'], n()),
          // 68 takes what no other row of the 68 takes (6812, 6813, 6814...)
          line('Dotations aux amortissements et aux dépréciations', 'debit', ['6811', '6816', '6817', '681', '68'], n()),
          line('Dotations aux provisions', 'debit', ['6815'], n()),
          line('Valeurs comptables des immobilisations incorporelles et corporelles cédées', 'debit', ['652'], n()),
          line('Reports en fonds dédiés', 'debit', ['689'], n()),
          // 65 takes what no other row of the 65 takes (651, 653, 654, 655, 658...)
          line('Autres charges', 'debit', ['65'], n()),
        ]),
        { formCode: 'GF' }
      )
    ),
    charges((order) =>
      sum(
        'CHARGES FINANCIERES',
        order,
        ordered((n) => [
          line('Dotations aux amortissements, aux dépréciations et aux provisions', 'debit', ['686'], n()),
          line('Intérêts et charges assimilées', 'debit', ['661', '664', '665', '668', '66'], n()),
          line('Différences négatives de change', 'debit', ['666'], n()),
          line('Valeurs comptables des immobilisations financières cédées', 'debit', ['6671', '6672'], n()),
          line(
            "Charges nettes sur cessions de valeurs mobilières de placement et d'instruments de trésorerie",
            'debit',
            ['6673', '6674', '667'],
            n()
          ),
        ]),
        { formCode: 'GU' }
      )
    ),
    charges((order) => line('CHARGES EXCEPTIONNELLES (VI)', 'debit', ['67', '687'], order, { formCode: 'HH' })),
    charges((order) => line('Participation des salariés aux résultats (VII)', 'debit', ['691'], order, { formCode: 'HJ' })),
    charges((order) => line('Impôts sur les bénéfices (VIII)', 'debit', ['695', '696', '698', '699', '69'], order, { formCode: 'HK' })),
    charges((order) => sum('Total des charges (II + IV + VI + VII + VIII)', order, [], { formCode: 'HM' })),
  ]
}

export const COMPLETE_ANC_2018_06_INCOME_STATEMENT_CONFIG_2026: IncomeStatementRootEntry[] = buildAncIncomeStatementConfig('complete')
export const SIMPLIFIED_ANC_2018_06_INCOME_STATEMENT_CONFIG_2026: IncomeStatementRootEntry[] = buildAncIncomeStatementConfig('simplified')
