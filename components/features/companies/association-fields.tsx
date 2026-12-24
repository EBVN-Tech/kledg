'use client'

import { useId } from 'react'
import type { UseFormRegisterReturn } from 'react-hook-form'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Field, HelpTip } from '@/components/shared'
import { normalizeRna } from '@/lib/companies/rna'
import { cn } from '@/lib/utils'
import type { LegalForm } from '@/lib/companies/legal-forms'
import {
  WORSHIP_1907_NOTE,
  WORSHIP_REGIMES,
  WORSHIP_REGIME_CHOICES,
  WORSHIP_REGIME_FIELD,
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

/** A radio item needs a value: "none" stands for no regime in the group only. */
const NO_REGIME = 'none'

interface WorshipRegimeFieldProps {
  /** The form value: a regime, or '' for none. */
  value: WorshipRegime | ''
  onChange: (value: WorshipRegime | '') => void
  className?: string
}

/**
 * Law under which an association exercises a worship
 * (lib/companies/worship-regime.ts). Shown by the caller for the Association
 * form only. A radio group, not a Field: a label's `for` names no group.
 */
export function WorshipRegimeField({ value, onChange, className }: WorshipRegimeFieldProps) {
  const id = useId()
  const noteShown = value === 'law-1907'
  const choices = [
    { value: NO_REGIME, label: WORSHIP_REGIME_NONE_LABEL, description: undefined },
    ...WORSHIP_REGIMES.map((regime) => ({ value: regime, ...WORSHIP_REGIME_CHOICES[regime] })),
  ]
  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex items-center gap-1.5">
        <span id={`${id}-label`} className="text-sm font-medium">
          {WORSHIP_REGIME_FIELD.label}
        </span>
        <HelpTip term={WORSHIP_REGIME_FIELD.label}>{WORSHIP_REGIME_FIELD.help}</HelpTip>
      </div>
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        {WORSHIP_REGIME_FIELD.hint}
      </p>
      <RadioGroup
        value={value || NO_REGIME}
        onValueChange={(next) => {
          if (next === NO_REGIME) onChange('')
          else if (isWorshipRegime(next)) onChange(next)
        }}
        aria-labelledby={`${id}-label`}
        aria-describedby={noteShown ? `${id}-hint ${id}-note` : `${id}-hint`}
        className="gap-2"
      >
        {choices.map((choice) => (
          <div key={choice.value} className="flex items-start gap-2">
            <RadioGroupItem
              value={choice.value}
              id={`${id}-${choice.value}`}
              aria-describedby={choice.description ? `${id}-${choice.value}-description` : undefined}
              className="mt-0.5"
            />
            <div className="space-y-0.5">
              <Label htmlFor={`${id}-${choice.value}`} className="font-normal leading-snug">
                {choice.label}
              </Label>
              {choice.description ? (
                <p id={`${id}-${choice.value}-description`} className="text-muted-foreground text-xs">
                  {choice.description}
                </p>
              ) : null}
            </div>
          </div>
        ))}
      </RadioGroup>
      {/* Present as soon as the field is, so that the note is announced when it appears. */}
      <div aria-live="polite">
        {noteShown ? (
          <p id={`${id}-note`} role="note" className="border-warning max-w-prose rounded-md border px-3 py-2 text-sm">
            {WORSHIP_1907_NOTE}
          </p>
        ) : null}
      </div>
    </div>
  )
}
