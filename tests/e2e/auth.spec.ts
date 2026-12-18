import { expect, test } from '@playwright/test';
import { loginViaUi, logoutViaUi, resetE2eDatabase, TEST_ACCOUNTS } from './helpers';

test.describe('Authentication, Session Persistence, and RBAC', () => {
  test.beforeEach(async () => {
    await resetE2eDatabase();
  });

  test('citizen login, page refresh session persistence, and logout', async ({ page }) => {
    await loginViaUi(page, TEST_ACCOUNTS.citizen1);
    await expect(page.getByRole('heading', { name: 'Aarav Citizen E2E' })).toBeVisible();
    await expect(page.getByText('CITIZEN', { exact: true }).first()).toBeVisible();

    // Refreshing protected page preserves session
    await page.goto('/citizen/tokens');
    await expect(page.getByRole('heading', { name: 'My Queue Tokens' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'My Queue Tokens' })).toBeVisible();

    await logoutViaUi(page);
    await page.goto('/citizen/tokens');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('officer login, logout, and role restrictions', async ({ page }) => {
    await loginViaUi(page, TEST_ACCOUNTS.officer);
    await expect(page.getByRole('heading', { name: 'E2E Clinic Officer' })).toBeVisible();
    await expect(page.getByText('OFFICER', { exact: true }).first()).toBeVisible();

    // Officer cannot access admin route
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'Access Denied (403)' })).toBeVisible();

    await logoutViaUi(page);
  });

  test('admin login, logout, and unauthenticated protection', async ({ page }) => {
    // Unauthenticated visitor redirected to /login
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/login$/);

    await loginViaUi(page, TEST_ACCOUNTS.admin);
    await expect(page.getByRole('heading', { name: 'E2E State Admin' })).toBeVisible();
    await expect(page.getByText('ADMIN', { exact: true }).first()).toBeVisible();

    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'Government Admin Oversight' })).toBeVisible();

    await logoutViaUi(page);
  });

  test('citizen cannot access officer or admin routes', async ({ page }) => {
    await loginViaUi(page, TEST_ACCOUNTS.citizen1);

    await page.goto('/officer');
    await expect(page.getByRole('heading', { name: 'Access Denied (403)' })).toBeVisible();

    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'Access Denied (403)' })).toBeVisible();
  });

  test('invalid login credentials and invalid registration input show errors', async ({ page }) => {
    await page.goto('/login');
    await page.locator('#login-email').fill(TEST_ACCOUNTS.citizen1);
    await page.locator('#login-password').fill('WrongPassword!999');
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page.getByText(/Invalid email or password/i)).toBeVisible();

    // Invalid registration phone/password validation
    await page.goto('/register');
    await page.locator('#reg-name').fill('A');
    await page.locator('#reg-email').fill('invalid-test@queuemitra.test');
    await page.locator('#reg-phone').fill('123');
    await page.locator('#reg-password').fill('short');
    await page.getByRole('button', { name: 'Register', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible();
  });
});
