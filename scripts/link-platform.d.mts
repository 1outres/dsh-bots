export const PNPMFILE: string
export function checkoutRoot(moduleUrl: string): string
export function platformRootCandidates(root: string): string[]
export function platformRootOf(root: string): string
export function platformDirectoryOf(platformRoot: string, name: string): string
export function platformLinkArguments(platformRoot: string): string[]
export function linkPathOf(root: string, directory: string, name: string): string
