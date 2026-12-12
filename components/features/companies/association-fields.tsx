'use client'

import type { UseFormRegisterReturn } from 'react-hook-form'

import { Input } from '@/components/ui/input'
import { Field, HelpTip } from '@/components/shared'
import { normalizeRna } from '@/lib/companies/rna'
import type { LegalForm } from '@/lib/companies/legal-forms'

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
