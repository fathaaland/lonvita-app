import { expect, test, type Page } from '@playwright/test'

/**
 * The smoke run CI makes against the production build (.github/workflows/ci.yml, e2e-smoke): the pages a
 * visitor and a participant reach first render, hydrate and sign in. Accounts from `pnpm db:seed`
 * (src/lib/seed/run.ts). Kept short on purpose — behaviour belongs in tests/int.
 */
const PARTICIPANT = { email: 'ucastnik@ucastnik.cz', password: 'ucastnik1234' }

/** Typed text only sticks once React has taken the inputs over — retried until the value stays put. */
async function fillWhenReady(page: Page, label: string, value: string) {
  const input = page.getByLabel(label, { exact: true })
  await expect(async () => {
    await input.fill(value)
    await expect(input).toHaveValue(value, { timeout: 500 })
  }).toPass({ timeout: 20_000 })
}

async function signIn(page: Page, user: { email: string; password: string }) {
  await page.goto('/auth', { waitUntil: 'networkidle' })
  await fillWhenReady(page, 'E-mail', user.email)
  await fillWhenReady(page, 'Heslo', user.password)
  // The e-mail again: a late hydration may have reset the form after the first fill.
  await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue(user.email)
  await page.getByRole('button', { name: 'Přihlásit se', exact: true }).click()
}

test.describe('Smoke', () => {
  test('the sign-in page renders without errors in the browser console', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('/auth', { waitUntil: 'networkidle' })
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(errors).toEqual([])
  })

  test('a participant signs in and leaves the sign-in page', async ({ page }) => {
    await signIn(page, PARTICIPANT)
    await page.waitForURL((url) => !url.pathname.startsWith('/auth'), { timeout: 30_000 })
    await expect(page.getByRole('main')).toBeVisible()
  })

  test('a wrong password says so and stays on the sign-in page', async ({ page }) => {
    await signIn(page, { email: PARTICIPANT.email, password: 'not-the-right-password' })
    await expect(page.getByText(/Nesprávný e-mail nebo heslo/)).toBeVisible({ timeout: 15_000 })
    await expect(page).toHaveURL(/\/auth/)
  })
})
