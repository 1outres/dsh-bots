import { UNIT_NAME_RE } from "@deepseek-ai/dsh-storage"
import { describe, expect, it } from "vitest"
import { CHANNELS_DOMAIN } from "../src/host/channels/domain"
import { BOTS_DOMAIN } from "../src/host/domain"
import { EXITS_DOMAIN } from "../src/host/exits/domain"
import { FEEDBACK_DOMAIN } from "../src/host/feedback/domain"
import { HEARTBEATS_DOMAIN } from "../src/host/heartbeat/domain"
import { ANSWERS_DOMAIN } from "../src/host/interactions/domain"
import { MAINS_DOMAIN } from "../src/host/mains/domain"
import { MANAGED_SESSIONS_DOMAIN } from "../src/host/managed/domain"
import {
  LEGACY_CONNECTIONS_DOMAIN,
  LEGACY_CONNECTORS_DOMAIN,
  LEGACY_EVENTS_DOMAIN,
  LEGACY_MCP_DOMAIN,
  LEGACY_SENDERS_DOMAIN,
} from "../src/host/migration/legacy/domains"
import { MODELS_DOMAIN } from "../src/host/models/domain"
import { NOTICES_DOMAIN } from "../src/host/notices/domain"
import { ONBOARDING_DOMAIN } from "../src/host/onboarding/domain"
import { PEERS_DOMAIN } from "../src/host/peers/domain"
import { READING_DOMAIN } from "../src/host/reading/domain"
import { SCHEDULES_DOMAIN } from "../src/host/schedule/domain"
import { SETTINGS_DOMAIN } from "../src/host/settings/domain"
import { SKILLS_DOMAIN } from "../src/host/skills/domain"
import { SPACES_DOMAIN } from "../src/host/spaces/domain"
import { VAULTS_DOMAIN } from "../src/host/vaults/domain"
import { WEB_DOMAIN } from "../src/host/web/domain"

const DOMAINS = [
  ANSWERS_DOMAIN,
  BOTS_DOMAIN,
  CHANNELS_DOMAIN,
  LEGACY_CONNECTIONS_DOMAIN,
  LEGACY_CONNECTORS_DOMAIN,
  LEGACY_EVENTS_DOMAIN,
  LEGACY_MCP_DOMAIN,
  LEGACY_SENDERS_DOMAIN,
  EXITS_DOMAIN,
  FEEDBACK_DOMAIN,
  HEARTBEATS_DOMAIN,
  MAINS_DOMAIN,
  MANAGED_SESSIONS_DOMAIN,
  MODELS_DOMAIN,
  NOTICES_DOMAIN,
  ONBOARDING_DOMAIN,
  PEERS_DOMAIN,
  READING_DOMAIN,
  SCHEDULES_DOMAIN,
  SETTINGS_DOMAIN,
  SKILLS_DOMAIN,
  SPACES_DOMAIN,
  VAULTS_DOMAIN,
  WEB_DOMAIN,
]

describe("storage names", () => {
  it.each(DOMAINS.map((domain) => [domain.name, domain] as const))(
    "%s uses names that DSH storage accepts",
    (_name, domain) => {
      const names = [domain.name, ...Object.keys(domain.tables)]
      expect(names.filter((name) => !UNIT_NAME_RE.test(name))).toEqual([])
    },
  )
})
