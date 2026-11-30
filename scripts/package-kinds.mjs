export const LIBRARY_DIRECTORIES = ["dsh-bot-mail"]

export const LIBRARY_ENTRY = "src/index.ts"
export const LIBRARY_ENTRIES_DIRECTORY = "src/entries/"

export function packageKind(directoryName) {
  return LIBRARY_DIRECTORIES.includes(directoryName) ? "library" : "plugin"
}

export function buildEntryProblems(directoryName, entries) {
  if (packageKind(directoryName) !== "library") {
    return entries
      .filter((entry) => entry.startsWith(LIBRARY_ENTRIES_DIRECTORY))
      .map((entry) => `${directoryName} is a plugin: ${entry} is only for libraries`)
  }
  if (!entries.includes(LIBRARY_ENTRY)) {
    return [`${directoryName} is a library: it needs ${LIBRARY_ENTRY}`]
  }
  return entries
    .filter((entry) => entry !== LIBRARY_ENTRY && !entry.startsWith(LIBRARY_ENTRIES_DIRECTORY))
    .map(
      (entry) =>
        `${directoryName} is a library: it builds only ${LIBRARY_ENTRY} and ${LIBRARY_ENTRIES_DIRECTORY}, not ${entry}`,
    )
}
