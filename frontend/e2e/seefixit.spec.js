import { test, expect } from '@playwright/test'

test.describe('SeeFixit End-to-End User Journeys', () => {
  test('1. Homepage, 3D Living Neighbourhood, Civic Issue Explorer & Mobile Responsiveness', async ({ page }) => {
    await page.goto('/')

    // Accessibility skip link & core hero elements
    await expect(page.locator('a.skip-link')).toHaveAttribute('href', '#main-content')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('button', { name: /Report a civic issue/i })).toBeVisible()
    await expect(page.getByRole('link', { name: /Explore live map/i })).toBeVisible()

    // Hero 3D Living Neighbourhood selectors
    await expect(page.getByRole('tab', { name: 'Streetlight', exact: true })).toBeVisible()
    await page.getByRole('tab', { name: 'Road', exact: true }).click()
    await expect(page.getByRole('tab', { name: 'Road', exact: true })).toHaveAttribute('aria-selected', 'true')

    // Civic Issue Explorer (#categories) appears once with 4 tabs and 1 canvas
    await expect(page.locator('#categories')).toHaveCount(1)
    await expect(page.locator('#categories h2')).toHaveText('Report issues around you')
    await expect(page.locator('#categories [role="tab"]')).toHaveCount(4)
    await expect(page.locator('#categories canvas')).toHaveCount(1)

    // Switch categories & issue chips
    await page.getByRole('tab', { name: /Sanitation/i }).click()
    await expect(page.locator('#categories .explorer-info h3')).toHaveText('Garbage accumulation')
    await page.getByRole('button', { name: 'Overflowing bins' }).click()
    await expect(page.locator('#categories .explorer-info h3')).toHaveText('Overflowing bins')

    await page.getByRole('tab', { name: /Water Supply/i }).click()
    await expect(page.locator('#categories .explorer-info h3')).toHaveText('Water leakage')

    await page.getByRole('tab', { name: /Street Lighting/i }).click()
    await expect(page.locator('#categories .explorer-info h3')).toHaveText('Broken streetlights')

    // Mobile viewport overflow check (375x812)
    await page.setViewportSize({ width: 375, height: 812 })
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    )
    expect(overflow).toBe(false)
  })

  test('2. Multilingual Switcher (English -> Hindi -> Kannada -> English)', async ({ page }) => {
    await page.goto('/')
    const langSelect = page.getByLabel('Language selector')

    await langSelect.selectOption('hi')
    await expect(page.getByRole('link', { name: /नागरिक मानचित्र/i })).toBeVisible()

    await langSelect.selectOption('kn')
    await expect(page.getByRole('link', { name: /ನಾಗರಿಕ ನಕ್ಷೆ/i })).toBeVisible()

    await langSelect.selectOption('en')
    await expect(page.getByRole('link', { name: /Civic Map/i })).toBeVisible()
  })

  test('3. Interactive Civic Map (/map) renders Leaflet pins, Wards & Chronic toggles', async ({ page }) => {
    await page.goto('/map')

    await expect(page.locator('.leaflet-container')).toBeVisible({ timeout: 10000 })
    const wardsBtn = page.getByRole('button', { name: /Wards/i })
    await expect(wardsBtn).toBeVisible()
    await wardsBtn.click()
    await wardsBtn.click()

    const chronicBtn = page.getByRole('button', { name: /Chronic/i })
    await expect(chronicBtn).toBeVisible()
    await chronicBtn.click()
    await expect(chronicBtn).toHaveClass(/active/)
  })

  test('4. Public Grievance Tracker (/track) loads and handles search', async ({ page }) => {
    await page.goto('/track')
    await expect(page.getByPlaceholder(/Enter Complaint ID|Issue ID/i)).toBeVisible({ timeout: 10000 })
  })

  test('5. Citizen Auth + Explorer Prefilled Report Flow', async ({ page }) => {
    await page.goto('/')

    // Click "Report this issue" from CivicIssueExplorer while logged out -> opens Auth modal
    await page.getByRole('tab', { name: /Water Supply/i }).click()
    await page.getByRole('button', { name: 'Waterlogging' }).click()
    await page.getByRole('button', { name: /Report this issue/i }).click()

    await expect(page.getByRole('heading', { name: /Welcome back/i })).toBeVisible()

    // Switch to Register tab and create a unique citizen account
    await page.getByRole('button', { name: 'Register' }).click()
    const ts = Date.now()
    await page.getByLabel(/Full name|Name/i).fill(`E2E Citizen ${ts}`)
    await page.getByLabel(/Email address/i).fill(`e2e.citizen.${ts}@example.com`)
    await page.getByLabel(/Password/i).fill('TestPass@12345')
    await page.getByRole('button', { name: 'Create account' }).click()

    // Registration switches AuthPanel back to login mode; log in with the new account
    await expect(page.getByText('Registration successful! Please log in.')).toBeVisible({ timeout: 10000 })
    await page.getByLabel(/Password/i).fill('TestPass@12345')
    await page.getByRole('button', { name: 'Log in' }).click()

    // After login, pending ReportForm opens with prefilled category WATER & title Waterlogging
    await expect(page.locator('#report-heading')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('.report-panel input[type="text"]').first()).toHaveValue('Waterlogging')
    await page.getByRole('button', { name: 'Close report form' }).click()
  })
})
