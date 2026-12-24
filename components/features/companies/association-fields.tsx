'use client'

import type { UseFormRegisterReturn } from 'react-hook-form'

import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Field, HelpTip } from '@/components/shared'
import { normalizeRna } from '@/lib/companies/rna'
import type { LegalForm } from '@/lib/companies/legal-forms'
import {
  WORSHIP_1907_LIMIT_MESSAGE,
  WORSHIP_REGIMES,
  WORSHIP_REGIME_LABELS,
  WORSHIP_REGIME_NONE_LABEL,
  isWorshipRegime,
  type WorshipRegime,
} from '@/lib/companies/worship-regime'

/** Help added to the "Forme juridique" field of every screen that offers the Association form. */
export const ASSOCIATION_FORM_HELP = 'Pour une association loi 1901, choisissez Association.'

/** Option text of a legal form: "SAS (Société par actions simplifiée)", but "Association" alone (tag equals name). */
export function legalFormOptionLabel(form: Pick<LegalForm, 'tag' | 'name'>): string {
  return form.tag === form.name ? form.name : `${form.tag} (${form.name})`
}

interface RnaFieldProps {
  id: string
  /** The react-hook-form registration of the `rna` input. */
  registration: UseFormRegisterReturn
  error?: string
  /** Shows the field the way the creation wizard words it (optional mark, help tip, longer hint). */
  wizard?: boolean
  /** Called with the canonical value (no spaces, upper case) when the user leaves the field. */
  onNormalize: (value: string) => void
}

/**
 * RNA number (Répertoire national des associations) of an association:
 * optional, "W" followed by nine digits. Shown by the callers for the
 * Association form only; the format rule is lib/companies/rna.ts.
 */
export function RnaField({ id, registration, error, wizard = false, onNormalize }: RnaFieldProps) {
  return (
    <Field
      label="Numéro RNA"
      htmlFor={id}
      optional={wizard}
      error={error}
      hint={
        wizard
          ? "W suivi de 9 chiffres, attribué à la déclaration de l'association en préfecture."
          : "W suivi de 9 chiffres. Laissez vide si vous ne l'avez pas."
      }
      help={
        wizard ? (
          <HelpTip term="Numéro RNA">
            Le numéro d&apos;identification de l&apos;association au Répertoire national des associations (RNA). Il commence
            par W suivi de 9 chiffres. Il est facultatif&nbsp;: le SIREN suffit pour créer l&apos;association.
          </HelpTip>
        ) : null
      }
    >
      <Input
        id={id}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="characters"
        placeholder="ex. W751234567"
        className="max-w-56 font-mono"
        {...registration}
        onBlur={(event) => {
          onNormalize(normalizeRna(event.target.value))
          return registration.onBlur(event)
        }}
      />
    </Field>
  )
}

/** Radix Select refuses an empty item value: "none" stands for no regime in the list only. */
const NO_REGIME = 'none'

interface WorshipRegimeFieldProps {
  id: string
  /** The form value: a regime, or '' for none. */
  value: WorshipRegime | ''
  onChange: (value: WorshipRegime | '') => void
}

/**
 * Law under which an association exercises a worship
 * (lib/companies/worship-regime.ts). Shown by the caller for the Association
 * form only.
 */
export function WorshipRegimeField({ id, value, onChange }: WorshipRegimeFieldProps) {
  const notice = value === 'law-1907' ? WORSHIP_1907_LIMIT_MESSAGE : undefined
  return (
    <Field label="Exercice d'un culte" htmlFor={id} hint={notice}>
      <Select
        value={value || NO_REGIME}
        onValueChange={(next) => {
          if (next === NO_REGIME) onChange('')
          else if (isWorshipRegime(next)) onChange(next)
        }}
      >
        <SelectTrigger id={id} className="w-full" aria-describedby={notice ? `${id}-hint` : undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_REGIME}>{WORSHIP_REGIME_NONE_LABEL}</SelectItem>
          {WORSHIP_REGIMES.map((regime) => (
            <SelectItem key={regime} value={regime}>
              {WORSHIP_REGIME_LABELS[regime]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}
