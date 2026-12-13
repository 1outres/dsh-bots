declare const bytes: Uint8Array

export const readIt = () => new TextDecoder().decode(bytes)
