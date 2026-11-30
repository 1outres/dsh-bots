import type { DataMarks } from "./marks"
import { TextInput } from "./TextInput"

export interface SecretInputProps {
  readonly value: string
  onChange(value: string): void
  readonly label: string
  readonly maxLength?: number
  readonly disabled?: boolean
  readonly marks?: DataMarks
}

export function SecretInput(props: SecretInputProps) {
  return <TextInput {...props} secret />
}
