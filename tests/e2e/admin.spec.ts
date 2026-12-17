import { expect, test } from '@playwright/test';
import { loginViaUi, resetE2eDatabase, TEST_ACCOUNTS } from './helpers';

test.describe('Government Admin Oversight', () => {
  test.beforeEach(async () => {
    await resetE2eDatabase();
  });

  test('admin views dashboard, approves pending officer, and approves/rejects facilities', async ({
    page,
  }) => {
    page.on('dialog', (dialog) => dialog.accept());
    await loginViaUi(page, TEST_ACCOUNTS.admin);
    await page.goto('/admin');

    await expect(page.getByRole('heading', { name: 'Government Admin Oversight' })).toBeVisible();
    await expect(page.getByText('Total Facilities')).toBeVisible();
    await expect(page.getByText('Pending Facilities')).toBeVisible();

    // Approve pending officer
    await page.getByRole('button', { name: 'Officers' }).click();
    await expect(page.getByText('E2E Pending Officer')).toBeVisible();
    const pendingRow = page.locator('div', { hasText: 'pending.officer.e2e@queuemitra.test' }).filter({
      has: page.getByRole('button', { name: 'Approve' }),
    }).first();
    await pendingRow.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText('Officer approved.')).toBeVisible();

    // Approve pending facility
    await page.getByRole('button', { name: 'Facilities' }).click();
    await expect(page.getByText('Kufri Tehsil Seva Kendra (E2E)')).toBeVisible();
    await page.getByRole('button', { name: /Kufri Tehsil Seva Kendra \(E2E\)/i }).click();
    await page.getByRole('button', { name: 'Approve Facility' }).click();
    await expect(page.getByText('Facility approved.')).toBeVisible();

    // Check Approved tab includes the newly approved facility
    await page.getByRole('button', { name: 'APPROVED', exact: true }).click();
    await expect(page.getByText('Kufri Tehsil Seva Kendra (E2E)').first()).toBeVisible();

    // Check Audit Logs tab records admin actions
    await page.getByRole('button', { name: 'Audit Logs' }).click();
    await expect(page.getByText(/FACILITY_APPROVED|OFFICER_APPROVED/i).first()).toBeVisible();
  });

  test('admin can reject a pending facility with a reason', async ({ page }) => {
    page.on('dialog', (dialog) => dialog.accept());
    await loginViaUi(page, TEST_ACCOUNTS.admin);
    await page.goto('/admin');

    await page.getByRole('button', { name: 'Facilities' }).click();
    await page.getByRole('button', { name: /Kufri Tehsil Seva Kendra \(E2E\)/i }).click();
    await page.getByPlaceholder('Rejection reason (min 5 chars)...').fill('Incomplete facility coordinates');
    await page.getByRole('button', { name: 'Reject Facility' }).click();
    await expect(page.getByText('Facility rejected.')).toBeVisible();

    await page.getByRole('button', { name: 'REJECTED', exact: true }).click();
    await page.getByRole('button', { name: /Kufri Tehsil Seva Kendra \(E2E\)/i }).click();
    await expect(page.getByText('Rejection Reason: Incomplete facility coordinates')).toBeVisible();
  });
});
