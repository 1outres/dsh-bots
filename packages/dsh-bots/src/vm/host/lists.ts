export const listOf = (value: string | undefined): readonly string[] =>
  (value ?? "").split(",").filter((item) => item !== "")
