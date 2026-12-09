import { chromium } from "playwright-core"
import { accounts, server } from "../values.mjs"

const account = accounts[process.argv[2] ?? "argon2id"]

const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--no-sandbox"],
})
const context = await browser.newContext({
  ignoreHTTPSErrors: true,
  viewport: { width: 1280, height: 1000 },
})
const page = await context.newPage()
page.on("request", (request) => {
  const url = request.url()
  if (url.includes("/identity/connect/token") || url.includes("/prelogin")) {
    console.log("REQUEST", request.method(), url)
    console.log("HEADERS", JSON.stringify(request.headers()))
    console.log("BODY", request.postData())
  }
})
page.on("response", async (response) => {
  const url = response.url()
  if (url.includes("/prelogin")) {
    try {
      console.log("PRELOGIN", await response.text())
    } catch {}
  }
})
await page.goto(server, { waitUntil: "networkidle" })
await page.waitForTimeout(1500)
await page.locator("#email").fill(account.email)
await page.getByRole("button", { name: /continue/i }).click()
await page.waitForTimeout(2500)
await page.locator("#masterPassword").fill(account.password)
await page.getByRole("button", { name: /^log in$/i }).click()
await page.waitForTimeout(6000)
await browser.close()
