import other from "../../other.json" with { type: "json" }
import manifest from "../../package.json" with { type: "json" }
import { b } from "../b"
import { view } from "../b/client"
import { extra } from "../b/entries/extra"
import { inner } from "../b/inner"

export const x = [b, inner, extra, view, manifest, other]
