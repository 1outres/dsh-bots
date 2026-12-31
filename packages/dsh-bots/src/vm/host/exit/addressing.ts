export const MAX_SLOT = 254
export const MAX_LINKS = 32

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?!$)|$)){4}$/

export const isIpv4 = (text: string) => IPV4.test(text)
