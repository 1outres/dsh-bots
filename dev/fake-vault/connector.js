export const vaultProbeConnector = {
  id: "vaultprobe",
  name: { en: "Vault probe", ja: "保管庫プローブ" },
  description: {
    en: "Verification only: takes one field of a login for a page origin and reports how many bytes it got.",
    ja: "検証専用: ページの origin のためにログインの 1 項目を取り出し、取得したバイト数だけを返します。",
  },
  icon: { kind: "builtin", name: "key" },
  requires: { capabilities: ["bot.vault"], targetKinds: ["bot"] },
  sessions: { bot: "bot" },
  tools: [
    {
      name: "fill",
      description:
        "Verification only: take one field of a login (its credential handle from credentials_list) for a page origin, as a browser connector would, and report how many bytes it got.",
      permission: { default: "allow" },
      requires: ["bot.vault"],
      parameters: {
        credential: { type: "string", required: true },
        field: { type: "string", enum: ["username", "password", "otp"], required: true },
        origin: {
          type: "string",
          required: true,
          description: "The page origin, e.g. https://login.example.test",
        },
      },
      preview: (args) => ({
        title: `Fill ${args.field}`,
        fields: [{ label: "Origin", value: args.origin }],
      }),
      async execute(args, run) {
        const vault = run.capability("bot.vault")
        const credential = await vault.describe(args.credential)
        const secret = await vault.reveal(args.credential, args.field, {
          kind: "browser",
          origin: args.origin,
        })
        const length = secret.length
        secret.wipe()
        return {
          text: `Took the ${args.field} of ${credential.label} for ${args.origin} (${length} bytes); nothing was typed.`,
        }
      },
    },
  ],
}
