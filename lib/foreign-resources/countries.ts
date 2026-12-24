/**
 * Countries of the contributor of a resource received from abroad: the 249
 * alpha-2 codes of ISO 3166-1 (the list of the tz database, iso3166.tab) and
 * their French names as Unicode CLDR gives them (Intl.DisplayNames).
 *
 * Pure module (no imports): shared by the validation and by the form.
 */

export const COUNTRY_CODES: readonly string[] = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS ' +
  'BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE ' +
  'EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM ' +
  'HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC ' +
  'LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA ' +
  'NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
  'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO ' +
  'TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ')

const KNOWN = new Set(COUNTRY_CODES)

export function isCountryCode(value: string): boolean {
  return KNOWN.has(value)
}

const FRENCH_NAMES = new Intl.DisplayNames(['fr'], { type: 'region' })

/** French name of a known code (the code itself for anything else). */
export function countryName(code: string): string {
  return isCountryCode(code) ? (FRENCH_NAMES.of(code) ?? code) : code
}
