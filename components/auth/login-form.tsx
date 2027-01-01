"use client"

import { useState } from "react"
import { useTranslation } from "react-i18next"
import { RiEyeLine, RiEyeOffLine } from "@remixicon/react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Field, FieldContent, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { ThemeSwitcher } from "@/components/theme-switcher"
import { LanguageSwitcher } from "@/components/language-switcher"
import { ThemeLogo } from "@/components/theme/logo"
import { AuthHeroStatic } from "@/components/auth/heroes/hero-static"
import type { OidcProvider } from "@/types/config"

export interface LoginFormProps {
  accessKeyAndSecretKey: { accessKeyId: string; secretAccessKey: string }
  setAccessKeyAndSecretKey: React.Dispatch<React.SetStateAction<{ accessKeyId: string; secretAccessKey: string }>>
  submitting?: boolean
  handleLogin: (e: React.FormEvent) => void
  oidcProviders?: OidcProvider[]
  onOidcLogin?: (providerId: string) => void
}

type SecretKeyInputProps = Omit<React.ComponentProps<typeof InputGroupInput>, "className" | "type">

function SecretKeyInput({ id, ...props }: SecretKeyInputProps) {
  const { t } = useTranslation()
  const [visible, setVisible] = useState(false)
  const visibilityLabel = visible ? t("Hide key") : t("Show key")
  return (
    <InputGroup className="h-11 sm:h-10">
      <InputGroupInput
        {...props}
        id={id}
        type={visible ? "text" : "password"}
        className="h-11 text-base sm:h-10 sm:text-sm"
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          type="button"
          size="icon-sm"
          className="size-10 sm:size-7"
          aria-label={visibilityLabel}
          aria-controls={id}
          title={visibilityLabel}
          onClick={() => setVisible((current) => !current)}
        >
          {visible ? <RiEyeOffLine aria-hidden /> : <RiEyeLine aria-hidden />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}

export function LoginForm({
  accessKeyAndSecretKey,
  setAccessKeyAndSecretKey,
  handleLogin,
  submitting = false,
  oidcProviders,
  onOidcLogin,
}: LoginFormProps) {
  const { t } = useTranslation()
  return (
    <div className="auth-shell min-h-dvh bg-background">
      <div className="grid min-h-dvh w-full lg:grid-cols-[1.05fr_1fr]">
        <div className="hidden lg:block">
          <AuthHeroStatic />
        </div>
        <div className="relative flex min-h-dvh w-full min-w-0 flex-col items-center justify-center bg-background px-4 py-8 sm:px-8 sm:py-16">
          <div className="w-full max-w-sm space-y-8">
            <ThemeLogo width={112} height={24} className="lg:hidden" priority />
            <h1 className="font-heading text-4xl font-semibold leading-tight tracking-tight">{t("Login")}</h1>
            <form onSubmit={handleLogin} autoComplete="off" aria-busy={submitting}>
              <fieldset disabled={submitting} className="grid min-w-0 gap-y-5">
                <Field>
                  <FieldLabel htmlFor="accessKey">{t("Account")}</FieldLabel>
                  <FieldContent>
                    <Input
                      id="accessKey"
                      name="accessKey"
                      value={accessKeyAndSecretKey.accessKeyId}
                      onChange={(e) =>
                        setAccessKeyAndSecretKey((prev) => ({
                          ...prev,
                          accessKeyId: e.target.value,
                        }))
                      }
                      autoComplete="username"
                      type="text"
                      spellCheck={false}
                      required
                      className="h-11 text-base sm:h-10 sm:text-sm"
                      placeholder={t("Please enter account")}
                    />
                  </FieldContent>
                </Field>
                <Field>
                  <FieldLabel htmlFor="secretKey">{t("Key")}</FieldLabel>
                  <FieldContent>
                    <SecretKeyInput
                      id="secretKey"
                      name="secretKey"
                      value={accessKeyAndSecretKey.secretAccessKey}
                      onChange={(e) =>
                        setAccessKeyAndSecretKey((prev) => ({
                          ...prev,
                          secretAccessKey: e.target.value,
                        }))
                      }
                      autoComplete="current-password"
                      spellCheck={false}
                      required
                      placeholder={t("Please enter key")}
                    />
                  </FieldContent>
                </Field>
                <Button
                  type="submit"
                  variant="default"
                  className="h-11 w-full justify-center text-sm sm:h-10 sm:text-sm"
                >
                  {submitting ? <Spinner aria-hidden="true" className="size-4 motion-reduce:animate-none" /> : null}
                  {t("Login")}
                </Button>
              </fieldset>
            </form>

            {oidcProviders && oidcProviders.length > 0 && onOidcLogin && (
              <div className="space-y-3">
                <div className="relative flex items-center">
                  <div className="flex-grow border-t" />
                  <span className="mx-3 flex-shrink text-xs text-muted-foreground">{t("Or continue with")}</span>
                  <div className="flex-grow border-t" />
                </div>
                <div className="grid gap-2">
                  {oidcProviders.map((provider) => (
                    <Button
                      key={provider.provider_id}
                      type="button"
                      variant="outline"
                      className="h-auto min-h-11 w-full min-w-0 justify-center py-2 text-center text-sm whitespace-normal [overflow-wrap:anywhere] sm:min-h-10"
                      disabled={submitting}
                      onClick={() => onOidcLogin(provider.provider_id)}
                    >
                      {t("Login with {name}", { name: provider.display_name })}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-4 border-t pt-5">
              <div className="flex shrink-0 items-center gap-1">
                <ThemeSwitcher />
                <LanguageSwitcher />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
