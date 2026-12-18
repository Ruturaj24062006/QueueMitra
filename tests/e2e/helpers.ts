import { expect, type Page } from '@playwright/test';

export const E2E_API_BASE = 'http://127.0.0.1:3001';
export const E2E_PASSWORD = 'TestPassword!123';

export const TEST_ACCOUNTS = {
  admin: 'admin.e2e@queuemitra.test',
  officer: 'officer.e2e@queuemitra.test',
  pendingOfficer: 'pending.officer.e2e@queuemitra.test',
  citizen1: 'citizen1.e2e@queuemitra.test',
  citizen2: 'citizen2.e2e@queuemitra.test',
} as const;

export async function resetE2eDatabase(): Promise<void> {
  const res = await fetch(`${E2E_API_BASE}/__e2e/reset`, { method: 'POST' });
  if (!res.ok) {
    throw new Error(`Failed to reset E2E database: ${res.status}`);
  }
}

export async function setWeatherFailMode(fail: boolean): Promise<void> {
  const res = await fetch(`${E2E_API_BASE}/__e2e/weather-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fail }),
  });
  if (!res.ok) {
    throw new Error(`Failed to set weather mode: ${res.status}`);
  }
}

export async function loginViaUi(page: Page, email: string, password = E2E_PASSWORD): Promise<void> {
  await page.goto('/login');
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/(citizen|officer|admin|account)$/);
  await page.goto('/account');
}

export async function logoutViaUi(page: Page): Promise<void> {
  await page.goto('/account');
  await page.getByRole('button', { name: 'Sign Out' }).first().click();
  await expect(page).toHaveURL(/\/login$/);
}
