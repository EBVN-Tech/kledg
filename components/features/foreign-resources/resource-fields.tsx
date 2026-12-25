'use client'

import * as React from 'react'

import { AmountInput } from '@/components/ui/amount-input'
import { Autocomplete, AutocompleteItem } from '@/components/ui/autocomplete'
import { CommandEmpty } from '@/components/ui/command'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { countryName } from '@/lib/foreign-resources/countries'
import { offeredCountries, type ResourceField, type ResourceValues } from './resource-form'

/** The composite fields of the dialog of a resource received from abroad. */

/** AmountInput followed by the euro sign. Field wires its id and aria attributes on this component, which hands them to the input. */
export const EuroInput = React.forwardRef<HTMLInputElement, React.ComponentProps<typeof AmountInput>>(function EuroInput(props, ref) {
  return (
    <div className="flex items-center gap-2">
      <AmountInput ref={ref} {...props} />
      <span aria-hidden>€</span>
    </div>
  )
})

export function Choices<T extends string>({
  field,
  label,
  help,
  options,
  value,
  onChange,
  error,
}: {
  field: ResourceField
  label: string
  help?: React.ReactNode
  options: ReadonlyArray<{ value: T; label: string; help?: string }>
  value: T | null
  onChange: (value: T) => void
  error?: string
}) {
  const id = `foreign-resource-${field}`
  return (
    <div data-field={field} className="space-y-2">
      <div className="flex items-center gap-1.5">
        <Label id={`${id}-label`}>{label}</Label>
        {help}
      </div>
      <RadioGroup
        aria-labelledby={`${id}-label`}
        aria-describedby={error ? `${id}-error` : undefined}
        aria-invalid={error ? true : undefined}
        value={value ?? ''}
        onValueChange={(picked) => {
          const option = options.find((o) => o.value === picked)
          if (option) onChange(option.value)
        }}
        className="gap-2"
      >
        {options.map((option) => (
          <div key={option.value} className="flex items-start gap-2">
            <RadioGroupItem value={option.value} id={`${id}-${option.value}`} aria-describedby={option.help ? `${id}-${option.value}-help` : undefined} className="mt-0.5" />
            <div className="space-y-0.5">
              <Label htmlFor={`${id}-${option.value}`}>{option.label}</Label>
              {option.help ? (
                <p id={`${id}-${option.value}-help`} className="text-muted-foreground text-xs">
                  {option.help}
                </p>
              ) : null}
            </div>
          </div>
        ))}
      </RadioGroup>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/** The State of the contributor. Autocomplete takes no description: a group around it carries the hint and the error. */
export function StateField({
  value,
  contributorKind,
  onChange,
  disabled,
  error,
}: {
  value: string
  contributorKind: ResourceValues['contributorKind']
  onChange: (code: string) => void
  disabled: boolean
  error?: string
}) {
  const countries = React.useMemo(() => offeredCountries(contributorKind), [contributorKind])
  const id = 'foreign-resource-country'
  return (
    <div data-field="country" className="space-y-2">
      <Label id={`${id}-label`} htmlFor={id}>
        État du contributeur
      </Label>
      <div role="group" aria-labelledby={`${id}-label`} aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}>
        <Autocomplete id={id} label="État du contributeur" placeholder="ex. Suisse" selectedLabel={value ? countryName(value) : undefined} disabled={disabled}>
          <CommandEmpty>Aucun État trouvé.</CommandEmpty>
          {countries.map((country) => (
            <AutocompleteItem key={country.code} value={country.code} keywords={[country.name, country.search]} onSelect={() => onChange(country.code)}>
              {country.name}
            </AutocompleteItem>
          ))}
        </Autocomplete>
      </div>
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        L&apos;État étranger lui-même, celui du siège de la personne morale, ou celui de la résidence fiscale de la personne physique.
      </p>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
    </div>
  )
}
