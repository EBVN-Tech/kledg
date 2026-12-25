/**
 * The company menu follows the legal form (lib/companies/nav-features.ts,
 * docs/modes-et-menu.md): an association has no capital, remuneration,
 * corporate tax or liasse entry, and no VAT entry unless it is liable to
 * VAT; a company's menu is unchanged. Hidden pages stay reachable by URL.
 */

import { render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const nav = vi.hoisted(() => ({ params: { companyId: 'alpha' } as Record<string, string>, pathname: '/alpha' }))
vi.mock('next/navigation', () => ({ useParams: () => nav.params, usePathname: () => nav.pathname, useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/lib/auth-client', () => ({ authClient: { useSession: () => ({ data: null }) } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { SidebarProvider } from '@/components/ui/sidebar'
import type { NavFeatureRefs } from '@/lib/companies/nav-features'
import { NOTHING_HIDDEN } from '@/lib/navigation/sidebar-preferences'
import { findNavEntry, navGroups, simpleNavGroups, standardNavGroups, titleNavGroupsFor } from '../nav-config'
import { companyNavGroups, NavMain } from '../nav-main'
import { SidebarMenuEditor } from '../sidebar-menu-editor'

const NONE: NavFeatureRefs = { training: [], vatCoefficient: [], shareholders: [], corporateTax: [], liasse: [], vat: [], payrollTax: [], association: [], foreignResources: [] }
// What listNavFeatureRefs returns for company 'alpha'
const sas: NavFeatureRefs = { ...NONE, shareholders: ['alpha'], corporateTax: ['alpha'], liasse: ['alpha'], vat: ['alpha'] }
const associationExemptFromVat: NavFeatureRefs = { ...NONE, payrollTax: ['alpha'], association: ['alpha'] }
const associationLiableToVat: NavFeatureRefs = { ...NONE, vat: ['alpha'], association: ['alpha'] }

const COMPANY_ONLY = ['Composition du capital', 'Rémunération et dividendes', 'Dividendes versés (2777, IFU)', 'Impôt sur les sociétés', 'Liasse fiscale', 'Frais généraux (2067)']
const VAT = ['Déclarations de TVA', 'Coefficient de déduction de TVA']

const titles = (groups: readonly { items: readonly { title: string }[] }[]) => groups.flatMap((group) => group.items.map((item) => item.title))
const menu = (groups: typeof navGroups, refs: NavFeatureRefs) => titles(companyNavGroups(groups, 'alpha', [], refs))

beforeEach(() => {
  nav.params = { companyId: 'alpha' }
  nav.pathname = '/alpha'
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })),
  )
})
afterEach(() => vi.unstubAllGlobals())

const inSidebar = (ui: React.ReactNode) => render(<SidebarProvider>{ui}</SidebarProvider>)

describe('Fonds dédiés entry', () => {
  it('is listed for an association in the group États, right after Résultat analytique', () => {
    const groups = companyNavGroups(navGroups, 'alpha', [], associationExemptFromVat)
    const etats = groups.find((g) => g.id === 'etats')!.items.map((i) => i.title)
    expect(etats[etats.indexOf('Résultat analytique') + 1]).toBe('Fonds dédiés')
    expect(findNavEntry('/fonds-dedies')?.title).toBe('Fonds dédiés')
  })

  it('is not listed for a company, and the standard and simple menus never list it', () => {
    expect(menu(navGroups, sas)).not.toContain('Fonds dédiés')
    expect(titles(standardNavGroups)).not.toContain('Fonds dédiés')
    expect(titles(simpleNavGroups)).not.toContain('Fonds dédiés')
  })
})

describe('Contributions en nature entry', () => {
  it('is listed for an association in the group États, right after Fonds dédiés', () => {
    const groups = companyNavGroups(navGroups, 'alpha', [], associationExemptFromVat)
    const etats = groups.find((g) => g.id === 'etats')!.items.map((i) => i.title)
    expect(etats[etats.indexOf('Fonds dédiés') + 1]).toBe('Contributions en nature')
    expect(findNavEntry('/contributions-en-nature')?.title).toBe('Contributions en nature')
  })

  it('is not listed for a company, and the standard and simple menus never list it', () => {
    expect(menu(navGroups, sas)).not.toContain('Contributions en nature')
    expect(titles(standardNavGroups)).not.toContain('Contributions en nature')
    expect(titles(simpleNavGroups)).not.toContain('Contributions en nature')
  })

  it('opens the page with aria-current in the sidebar of an association', () => {
    nav.pathname = '/alpha/contributions-en-nature'
    inSidebar(<NavMain groups={navGroups} featureRefs={associationExemptFromVat} />)
    expect(screen.getByRole('link', { name: 'Contributions en nature' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Contributions en nature' })).toHaveAttribute('href', '/alpha/contributions-en-nature')
  })
})

describe('Ressources étrangères entry', () => {
  const worshipping: NavFeatureRefs = { ...associationExemptFromVat, foreignResources: ['alpha'] }

  it('is listed for an association with a worship regime in the group États, right after Contributions en nature', () => {
    const groups = companyNavGroups(navGroups, 'alpha', [], worshipping)
    const etats = groups.find((g) => g.id === 'etats')!.items.map((i) => i.title)
    expect(etats[etats.indexOf('Contributions en nature') + 1]).toBe('Ressources étrangères')
    expect(findNavEntry('/ressources-etrangeres')?.title).toBe('Ressources étrangères')
  })

  it('is not listed for a company nor an association without a regime, and the standard and simple menus never list it', () => {
    expect(menu(navGroups, sas)).not.toContain('Ressources étrangères')
    expect(menu(navGroups, associationExemptFromVat)).not.toContain('Ressources étrangères')
    expect(titles(standardNavGroups)).not.toContain('Ressources étrangères')
    expect(titles(simpleNavGroups)).not.toContain('Ressources étrangères')
  })

  it('opens the page with aria-current and its own icon', () => {
    nav.pathname = '/alpha/ressources-etrangeres'
    inSidebar(<NavMain groups={navGroups} featureRefs={worshipping} />)
    const link = screen.getByRole('link', { name: 'Ressources étrangères' })
    expect(link).toHaveAttribute('aria-current', 'page')
    expect(link).toHaveAttribute('href', '/alpha/ressources-etrangeres')
    expect(link.querySelector('svg.lucide-globe')).not.toBeNull()
  })
})

describe('expert menu of an association', () => {
  it('lists none of the company-only and VAT entries when exempt from VAT, and keeps Taxe sur les salaires and Approbation des comptes', () => {
    const listed = menu(navGroups, associationExemptFromVat)
    for (const title of [...COMPANY_ONLY, ...VAT]) expect(listed, title).not.toContain(title)
    expect(listed).toContain('Taxe sur les salaires')
    expect(listed).toContain('Approbation des comptes')
  })

  it('lists Déclarations de TVA when liable to VAT, and none of the company-only entries', () => {
    const listed = menu(navGroups, associationLiableToVat)
    expect(listed).toContain('Déclarations de TVA')
    for (const title of COMPANY_ONLY) expect(listed, title).not.toContain(title)
  })
})

describe('menus of a company', () => {
  it('lists in expert mode every entry it listed before, the capital, remuneration, IS, liasse and VAT ones included', () => {
    const states = companyNavGroups(navGroups, 'alpha', [], sas).find((group) => group.id === 'etats')
    expect(states?.items.map((item) => item.title)).toEqual([
      'Bilan', 'Compte de résultat', 'SIG et ratios', 'Budget', 'Résultat analytique', 'Balance', 'Grand livre', 'Balance auxiliaire', 'Balance âgée', 'Journal',
      'Amortissements', 'Composition du capital', 'Immobilisations (2054, 2055)', 'Annexe', 'FEC', 'Contrôle fiscal', 'Échéances', 'Obligations en retard', 'Déclarations de TVA',
      'Impôt sur les sociétés', 'Liasse fiscale', 'Frais généraux (2067)', 'Honoraires versés (DAS2)', 'Retenues des non-résidents (2494)', 'Emprunts (2062)', 'Locaux (DECLOYER)',
      'Rémunération et dividendes', 'Dividendes versés (2777, IFU)', 'Facturation électronique', 'Impôts locaux (CFE, CVAE)', 'Taxes diverses',
    ])
  })

  it('lists the same entries in Standard and Simple modes', () => {
    expect(menu(standardNavGroups, sas)).toEqual(['Tableau de bord', 'Comptes bancaires', 'Transactions', 'Rapprochement', 'Justificatifs', "Factures d'achat", 'Factures de vente', 'Tiers', 'Notes de frais', 'Mes notes de frais', 'Écritures', 'Bilan', 'Compte de résultat', 'Échéances', 'Déclarations de TVA', 'Impôt sur les sociétés', 'Informations', 'Membres'])
    expect(menu(simpleNavGroups, sas)).toEqual(titles(simpleNavGroups))
  })
})

describe('Standard and Simple menus of an association', () => {
  it('Standard lists neither Déclarations de TVA nor Impôt sur les sociétés, and still lists Échéances, Informations and Membres', () => {
    const listed = menu(standardNavGroups, associationExemptFromVat)
    expect(listed).not.toContain('Déclarations de TVA')
    expect(listed).not.toContain('Impôt sur les sociétés')
    expect(listed).toEqual(expect.arrayContaining(['Échéances', 'Informations', 'Membres']))
  })

  it('Simple is the same for an association and a company', () => {
    expect(menu(simpleNavGroups, associationExemptFromVat)).toEqual(menu(simpleNavGroups, sas))
  })
})

describe('a page the menu does not list for an association', () => {
  it('opens with no "Page masquée du menu" notice, no current entry and no Réafficher button', () => {
    nav.pathname = '/alpha/impot-societes'
    inSidebar(<NavMain groups={navGroups} featureRefs={associationExemptFromVat} />)
    expect(screen.queryByText('Page masquée du menu')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Réafficher' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Impôt sur les sociétés' })).toBeNull()
    expect(screen.getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page')).toHaveLength(0)
  })

  it('keeps its breadcrumb title', () => {
    expect(findNavEntry('/impot-societes', titleNavGroupsFor('expert'))?.title).toBe('Impôt sur les sociétés')
  })

  it('still shows the notice for a page the user hid in a company that has the feature', () => {
    nav.pathname = '/alpha/impot-societes'
    inSidebar(<NavMain groups={navGroups} featureRefs={sas} hidden={{ hiddenItems: ['/impot-societes'], hiddenGroups: [] }} />)
    expect(screen.getByRole('status')).toHaveTextContent('Page masquée du menu')
  })
})

describe('Personnaliser le menu of an association', () => {
  it('renders no checkbox for an entry the menu does not list', () => {
    const groups = companyNavGroups(navGroups, 'alpha', [], associationExemptFromVat)
    render(<SidebarMenuEditor open onOpenChange={() => {}} groups={groups} hidden={NOTHING_HIDDEN} onChange={() => {}} />)
    const dialog = screen.getByRole('dialog', { name: 'Personnaliser le menu' })
    for (const title of [...COMPANY_ONLY, ...VAT]) expect(within(dialog).queryByRole('checkbox', { name: title }), title).toBeNull()
    expect(within(dialog).getByRole('checkbox', { name: /Taxe sur les salaires/ })).toBeInTheDocument()
  })
})
