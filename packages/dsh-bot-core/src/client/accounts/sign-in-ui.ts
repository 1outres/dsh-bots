import type { ConnectionSignInProps, ConnectionSignInUi } from "../../connection-sign-in-contract"
import type { ConnectionProviderView } from "../../shared/connections"
import { BlockRow, Button, LinkRow, Row, TextInput } from "../ui"
import type { ManagedSignIn } from "./managed-sign-in"

export const SIGN_IN_UI: ConnectionSignInUi = { Row, BlockRow, LinkRow, Button, Input: TextInput }

export function signInOwner(
  provider: ConnectionProviderView,
  signIn: Pick<ManagedSignIn, "detail" | "begin" | "submit" | "cancel">,
): ConnectionSignInProps {
  return {
    provider,
    attempt: signIn.detail,
    begin: signIn.begin,
    submit: signIn.submit,
    cancel: signIn.cancel,
    ui: SIGN_IN_UI,
  }
}
