export const UNSET_LANGUAGE = "the language your owner writes in"

const LANGUAGE_NAMES = new Intl.DisplayNames(["en"], { type: "language", fallback: "code" })

export function languageName(language: string | undefined): string {
  return language === undefined ? UNSET_LANGUAGE : (LANGUAGE_NAMES.of(language) ?? language)
}
