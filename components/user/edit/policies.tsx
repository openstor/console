"use client"

import { useState } from "react"
import { useTranslation } from "react-i18next"
import { RiArrowDownSLine, RiCheckLine } from "@remixicon/react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Field, FieldContent, FieldLabel } from "@/components/ui/field"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandList } from "@/components/ui/command"
import { MultiSelectCommandItem } from "@/components/user/multi-select-command-item"
import { cn } from "@/lib/utils"

interface OptionItem {
  label: string
  value: string
}

interface UserEditPoliciesProps {
  value: string[]
  options: OptionItem[]
  disabled?: boolean
  onChange: (value: string[]) => void
}

export function UserEditPolicies({ value, options, disabled = false, onChange }: UserEditPoliciesProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  const togglePolicy = (policy: string) => {
    if (value.includes(policy)) {
      onChange(value.filter((item) => item !== policy))
      return
    }
    onChange([...value, policy])
  }

  return (
    <Field>
      <FieldLabel>{t("Policy")}</FieldLabel>
      <FieldContent>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="outline"
                className="min-h-10 w-full min-w-0 justify-between gap-2"
                aria-haspopup="listbox"
                aria-label={value.length ? `${t("Policy")}: ${value.join(", ")}` : t("Policy")}
                disabled={disabled}
              >
                <span className="truncate">{value.length ? value.join(", ") : t("Select user group policies")}</span>
                <RiArrowDownSLine className="size-4 text-muted-foreground" aria-hidden />
              </Button>
            }
          />
          <PopoverContent className="w-(--anchor-width) max-w-(--available-width) p-0" align="start">
            <Command>
              <CommandInput placeholder={t("Search Policy")} aria-label={t("Search Policy")} />
              <CommandList role="listbox" aria-multiselectable="true" label={t("Policies")}>
                <CommandEmpty>{t("No Data")}</CommandEmpty>
                <CommandGroup>
                  {options.map((option) => (
                    <MultiSelectCommandItem
                      key={option.value}
                      value={option.label}
                      role="option"
                      selected={value.includes(option.value)}
                      onSelect={() => togglePolicy(option.value)}
                    >
                      <RiCheckLine
                        className={cn("me-2 size-4", value.includes(option.value) ? "opacity-100" : "opacity-0")}
                      />
                      <span className="min-w-0 break-all">{option.label}</span>
                    </MultiSelectCommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {value.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {value.map((policy) => (
              <Badge key={policy} variant="secondary" className="max-w-full whitespace-normal break-all">
                {policy}
              </Badge>
            ))}
          </div>
        )}
      </FieldContent>
    </Field>
  )
}
