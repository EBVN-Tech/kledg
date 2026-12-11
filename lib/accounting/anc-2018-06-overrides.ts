/**
 * Chart of accounts of an association (règlement ANC n° 2018-06), as an
 * overlay on the PCG.
 *
 * An association uses the chart of the PCG (art. 932-1 of règlement ANC
 * n° 2014-03) "sous réserve des comptes spécifiques énumérés à l'article
 * 320-2" (art. 111-2 and 320-1 of règlement ANC n° 2018-06). Kledg keeps
 * only that list of differences (ADR 0001 of the project memory) and applies
 * it to PCG_ACCOUNTS when it creates the chart of an association: a PCG
 * account named by the list takes its label, the others are added under
 * their nearest parent. Every other legal form keeps the PCG as it is.
 *
 * Source of the labels: Recueil des normes comptables, secteur non lucratif,
 * ANC, version of 1 January 2026, art. 320-2, copied verbatim with three
 * typographic fixes only: the separator after the number is dropped,
 * apostrophes are straight, and "immobilisations reçues par legs ou
 * donations" (6521) starts with a capital letter. 120 and 129 are the result
 * accounts of art. 131-3 (excédent, déficit), which the PCG calls bénéfice
 * and perte.
 */

import { PCG_ACCOUNTS, isOptionalPcgAccount, type PCGAccount } from '@/lib/accounting/pcg-data'

export interface Anc201806Account {
  code: string
  label: string
  /** Article of the regulation that names the account. */
  source: string
}

const ART_320_2 = 'art. 320-2'
const ART_131_3 = 'art. 131-3'

/** The 117 entries of art. 320-2 (21 two-digit headings, 96 accounts), then 120 and 129 (art. 131-3). */
export const ANC_2018_06_ACCOUNTS: readonly Anc201806Account[] = [
  { code: '10', label: 'Fonds propres et réserves', source: ART_320_2 },
  { code: '102', label: 'Fonds propres sans droit de reprise', source: ART_320_2 },
  { code: '1021', label: 'Première situation nette établie', source: ART_320_2 },
  { code: '1022', label: 'Fonds statutaires (à subdiviser en fonction des statuts)', source: ART_320_2 },
  { code: '1023', label: 'Dotations non consomptibles', source: ART_320_2 },
  { code: '10231', label: 'Dotations non consomptibles initiales', source: ART_320_2 },
  { code: '10232', label: 'Dotations non consomptibles complémentaires', source: ART_320_2 },
  { code: '1024', label: 'Autres fonds propres sans droit de reprise', source: ART_320_2 },
  { code: '103', label: 'Fonds propres avec droit de reprise', source: ART_320_2 },
  { code: '1032', label: 'Fonds statutaires (à subdiviser en fonction des statuts)', source: ART_320_2 },
  { code: '1034', label: 'Autres fonds propres avec droit de reprise', source: ART_320_2 },
  { code: '105', label: 'Ecarts de réévaluation', source: ART_320_2 },
  { code: '1051', label: 'Ecarts de réévaluation sur des biens sans droit de reprise', source: ART_320_2 },
  { code: '1052', label: 'Ecarts de réévaluation sur des biens avec droit de reprise', source: ART_320_2 },
  { code: '106', label: 'Réserves', source: ART_320_2 },
  { code: '1068', label: "Réserves pour projet de l'entité", source: ART_320_2 },
  { code: '108', label: 'Dotations consomptibles', source: ART_320_2 },
  { code: '1081', label: 'Dotations consomptibles', source: ART_320_2 },
  { code: '1089', label: 'Dotations consomptibles inscrites au compte de résultat', source: ART_320_2 },
  { code: '15', label: 'Provisions', source: ART_320_2 },
  { code: '152', label: 'Provisions pour charges sur legs ou donations', source: ART_320_2 },
  { code: '16', label: 'Emprunts et dettes assimilées', source: ART_320_2 },
  { code: '163', label: 'Autres emprunts obligataires', source: ART_320_2 },
  { code: '1631', label: 'Titres associatifs et assimilés', source: ART_320_2 },
  { code: '19', label: 'Fonds dédiés ou reportés', source: ART_320_2 },
  { code: '191', label: 'Fonds reportés liés aux legs ou donations', source: ART_320_2 },
  { code: '1911', label: 'Legs ou donations', source: ART_320_2 },
  { code: '1912', label: "Donations temporaires d'usufruit", source: ART_320_2 },
  { code: '194', label: "Fonds dédiés sur subventions d'exploitation", source: ART_320_2 },
  { code: '195', label: "Fonds dédiés sur contributions financières d'autres organismes", source: ART_320_2 },
  { code: '196', label: 'Fonds dédiés sur ressources liées à la générosité du public', source: ART_320_2 },
  { code: '20', label: 'Immobilisations incorporelles', source: ART_320_2 },
  { code: '204', label: "Donations temporaires d'usufruit", source: ART_320_2 },
  { code: '24', label: 'Biens reçus par legs ou donations destinés à être cédés', source: ART_320_2 },
  { code: '27', label: 'Autres immobilisations financières', source: ART_320_2 },
  { code: '2742', label: 'Prêts aux partenaires', source: ART_320_2 },
  { code: '28', label: 'Amortissements des immobilisations', source: ART_320_2 },
  { code: '280', label: 'Amortissements des immobilisations incorporelles', source: ART_320_2 },
  { code: '2804', label: "Donations temporaires d'usufruit", source: ART_320_2 },
  { code: '29', label: 'Dépréciations des immobilisations', source: ART_320_2 },
  { code: '294', label: 'Dépréciations des biens reçus par legs ou donations destinés à être cédés', source: ART_320_2 },
  { code: '41', label: 'Clients, adhérents, usagers et comptes rattachés', source: ART_320_2 },
  { code: '45', label: 'Confédération, fédération, union, entités affiliées', source: ART_320_2 },
  { code: '455', label: 'Partenaires - comptes courants', source: ART_320_2 },
  { code: '46', label: 'Débiteurs et créditeurs divers', source: ART_320_2 },
  { code: '461', label: 'Créances reçues par legs ou donations', source: ART_320_2 },
  { code: '466', label: 'Dettes des legs ou donations', source: ART_320_2 },
  { code: '468', label: 'Divers charges à payer et produits à recevoir', source: ART_320_2 },
  { code: '4681', label: 'Frais des bénévoles', source: ART_320_2 },
  { code: '62', label: 'Autres services extérieurs', source: ART_320_2 },
  { code: '622', label: "Rémunérations d'intermédiaires et honoraires", source: ART_320_2 },
  { code: '6226', label: 'Honoraires', source: ART_320_2 },
  { code: '62264', label: 'Honoraires sur legs ou donations destinés à être cédés', source: ART_320_2 },
  { code: '65', label: 'Autres charges de gestion courante', source: ART_320_2 },
  { code: '652', label: 'Valeurs comptables des immobilisations incorporelles et corporelles cédées', source: ART_320_2 },
  { code: '6521', label: 'Immobilisations reçues par legs ou donations', source: ART_320_2 },
  { code: '653', label: 'Charges de la générosité du public', source: ART_320_2 },
  { code: '6531', label: 'Autres charges sur legs ou donations', source: ART_320_2 },
  { code: '657', label: 'Aides financières', source: ART_320_2 },
  { code: '6571', label: 'Aides financières octroyées', source: ART_320_2 },
  { code: '6572', label: 'Quotes-parts de générosité reversée', source: ART_320_2 },
  { code: '6573', label: 'Apports ou affectations en numéraire', source: ART_320_2 },
  { code: '68', label: 'Dotations aux amortissements, provisions et engagements', source: ART_320_2 },
  { code: '6816', label: 'Dotations pour dépréciations des immobilisations incorporelles et corporelles', source: ART_320_2 },
  { code: '68164', label: "Dotations pour dépréciation d'actifs reçus par legs ou donations destinés à être cédés", source: ART_320_2 },
  { code: '689', label: 'Reports en fonds dédiés', source: ART_320_2 },
  { code: '6891', label: 'Reports en fonds reportés', source: ART_320_2 },
  { code: '6894', label: "Reports en fonds dédiés sur subventions d'exploitation", source: ART_320_2 },
  { code: '6895', label: "Reports en fonds dédiés sur contributions financières d'autres organismes", source: ART_320_2 },
  { code: '6896', label: 'Reports en fonds dédiés sur ressources liées à la générosité du public', source: ART_320_2 },
  { code: '70', label: 'Ventes de produits fabriqués, prestations de services, marchandises', source: ART_320_2 },
  { code: '706', label: 'Ventes de prestations de services', source: ART_320_2 },
  { code: '7063', label: 'Parrainages', source: ART_320_2 },
  { code: '707', label: 'Ventes de marchandises', source: ART_320_2 },
  { code: '7073', label: 'Ventes de dons en nature', source: ART_320_2 },
  { code: '73', label: 'Concours publics', source: ART_320_2 },
  { code: '75', label: 'Autres produits de gestion courante', source: ART_320_2 },
  { code: '753', label: 'Versements des fondateurs ou consommation de la dotation', source: ART_320_2 },
  { code: '7531', label: 'Versements des fondateurs', source: ART_320_2 },
  { code: '7532', label: 'Quotes-parts de dotation consomptible virée au compte de résultat', source: ART_320_2 },
  { code: '754', label: 'Ressources liées à la générosité du public', source: ART_320_2 },
  { code: '7541', label: 'Dons manuels', source: ART_320_2 },
  { code: '75411', label: 'Dons manuels', source: ART_320_2 },
  { code: '75412', label: 'Abandons de frais par les bénévoles', source: ART_320_2 },
  { code: '7542', label: 'Mécénats', source: ART_320_2 },
  { code: '7543', label: 'Legs, donations et assurances-vie', source: ART_320_2 },
  { code: '75431', label: 'Assurances-vie', source: ART_320_2 },
  { code: '75432', label: 'Legs ou donations', source: ART_320_2 },
  { code: '75433', label: 'Autres produits sur legs ou donations', source: ART_320_2 },
  { code: '755', label: 'Contributions financières', source: ART_320_2 },
  { code: '7551', label: "Contributions financières d'autres organismes", source: ART_320_2 },
  { code: '7552', label: 'Quotes-parts de générosité reçues', source: ART_320_2 },
  { code: '756', label: 'Cotisations', source: ART_320_2 },
  { code: '7561', label: 'Cotisations sans contrepartie', source: ART_320_2 },
  { code: '7562', label: 'Cotisations avec contrepartie', source: ART_320_2 },
  { code: '757', label: "Produits des cessions d'immobilisations incorporelles et corporelles", source: ART_320_2 },
  { code: '7571', label: 'Immobilisations reçues en legs ou donations destinées à être cédées', source: ART_320_2 },
  { code: '758', label: 'Indemnités et autres produits', source: ART_320_2 },
  { code: '7583', label: "Rentrées sur créances amorties et gains de change sur créances et dettes d'exploitation", source: ART_320_2 },
  { code: '78', label: 'Reprises sur amortissements, dépréciations et provisions', source: ART_320_2 },
  { code: '781', label: "Reprises sur amortissements des immobilisations dépréciations et provisions (à inscrire dans les produits d'exploitation)", source: ART_320_2 },
  { code: '7816', label: 'Reprises sur dépréciations des immobilisations incorporelles et corporelles', source: ART_320_2 },
  { code: '78164', label: "Reprises sur dépréciations d'actifs reçus par legs ou donations destinés à être cédés", source: ART_320_2 },
  { code: '789', label: 'Utilisations de fonds reportés et de fonds dédiés', source: ART_320_2 },
  { code: '7891', label: 'Utilisations de fonds reportés', source: ART_320_2 },
  { code: '7894', label: "Utilisations des fonds dédiés sur subventions d'exploitation", source: ART_320_2 },
  { code: '7895', label: "Utilisations des fonds dédiés sur contributions financières d'autres organismes", source: ART_320_2 },
  { code: '7896', label: 'Utilisations des fonds dédiés sur ressources liées à la générosité du public', source: ART_320_2 },
  { code: '86', label: 'Emplois des contributions volontaires en nature', source: ART_320_2 },
  { code: '860', label: 'Secours en nature', source: ART_320_2 },
  { code: '861', label: 'Mises à disposition gratuite de biens', source: ART_320_2 },
  { code: '862', label: 'Prestations', source: ART_320_2 },
  { code: '864', label: 'Personnel bénévole', source: ART_320_2 },
  { code: '87', label: 'Contributions volontaires en nature', source: ART_320_2 },
  { code: '870', label: 'Dons en nature', source: ART_320_2 },
  { code: '871', label: 'Prestations en nature', source: ART_320_2 },
  { code: '875', label: 'Bénévolat', source: ART_320_2 },
  { code: '120', label: "Résultat de l'exercice - excédent", source: ART_131_3 },
  { code: '129', label: "Résultat de l'exercice - déficit", source: ART_131_3 },
]

const ASSOCIATION = 'ASSOCIATION'

/** Longest proper prefix of `code` that is a code of the chart. */
function nearestParentCode(code: string, codes: ReadonlySet<string>): string | undefined {
  for (let length = code.length - 1; length > 0; length--) {
    const prefix = code.slice(0, length)
    if (codes.has(prefix)) return prefix
  }
  return undefined
}

function buildAssociationChart(): PCGAccount[] {
  const labelByCode = new Map(ANC_2018_06_ACCOUNTS.map((account) => [account.code, account.label]))
  const pcgCodes = new Set(PCG_ACCOUNTS.map((account) => account.code))
  const allCodes = new Set([...pcgCodes, ...labelByCode.keys()])
  const renamed = PCG_ACCOUNTS.map((account) => {
    const label = labelByCode.get(account.code)
    return label === undefined ? account : { ...account, label }
  })
  const added = ANC_2018_06_ACCOUNTS.filter((account) => !pcgCodes.has(account.code)).map(
    ({ code, label }): PCGAccount => ({ code, label, parentCode: nearestParentCode(code, allCodes) }),
  )
  return [...renamed, ...added]
}

/** Codes an association never leaves optional: the accounts of the overlay and all their ancestors. */
function buildProtectedCodes(chart: readonly PCGAccount[]): ReadonlySet<string> {
  const parentOf = new Map(chart.map((account) => [account.code, account.parentCode]))
  const protectedCodes = new Set<string>()
  for (const { code } of ANC_2018_06_ACCOUNTS) {
    for (let current: string | undefined = code; current && !protectedCodes.has(current); current = parentOf.get(current)) {
      protectedCodes.add(current)
    }
  }
  return protectedCodes
}

const associationChart = buildAssociationChart()
const associationProtectedCodes = buildProtectedCodes(associationChart)

/**
 * The accounts a new chart of this legal form gets: the PCG with the accounts
 * of art. 320-2 for an association, `PCG_ACCOUNTS` itself for any other form
 * (or none). The list is shared: do not change it.
 */
export function chartAccountsFor(legalType: string | null | undefined): PCGAccount[] {
  return legalType === ASSOCIATION ? associationChart : PCG_ACCOUNTS
}

/**
 * Whether the account is left out of a chart created without the optional
 * accounts. The rule of the PCG applies (class 8 and numbers of more than
 * four digits, except the accounts Kledg posts to), but an association keeps
 * every account of art. 320-2 and its ancestors (75411, 4681, 86, 87 and the
 * class 8 heading included), so that none is missing from its chart.
 */
export function isOptionalChartAccount(code: string, legalType: string | null | undefined): boolean {
  if (legalType === ASSOCIATION && associationProtectedCodes.has(code)) return false
  return isOptionalPcgAccount(code)
}
