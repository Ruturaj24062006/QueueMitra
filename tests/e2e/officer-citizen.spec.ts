import { expect, test } from '@playwright/test';
import {
  E2E_API_BASE,
  loginViaUi,
  logoutViaUi,
  resetE2eDatabase,
  setWeatherFailMode,
  TEST_ACCOUNTS,
} from './helpers';

test.describe('Officer Queue Operations, Citizen Booking, ETA, Weather, and Edge Cases', () => {
  test.beforeEach(async () => {
    await resetE2eDatabase();
  });

  test('officer manages facility services, pauses/resumes queue, and processes citizen tokens', async ({
    page,
  }) => {
    page.on('dialog', (dialog) => dialog.accept());
    // 1. Citizen1 discovers facility, sees closed queue vs open queue, books token #1
    await loginViaUi(page, TEST_ACCOUNTS.citizen1);
    await page.goto('/facilities');

    // Closed queue edge case on Snowline Fair Price Shop
    await page.getByRole('button', { name: /Snowline Fair Price Shop \(E2E\)/i }).click();
    await expect(page.getByText('Monthly Ration Distribution')).toBeVisible();
    await expect(page.getByText('Booking currently unavailable')).toBeVisible();

    // Open queue on Himalayan Valley Community Clinic
    await page.getByRole('button', { name: /Himalayan Valley Community Clinic \(E2E\)/i }).click();
    await expect(page.getByText('General OPD')).toBeVisible();

    const opdCard = page.locator('li', { hasText: 'General OPD' });
    await opdCard.getByRole('button', { name: 'Book Token' }).click();
    await expect(page.getByText('Token Confirmed — #1')).toBeVisible();

    // Duplicate active booking edge case
    await opdCard.getByRole('button', { name: 'Book Token' }).click();
    await expect(page.getByText(/already have an active token/i)).toBeVisible();

    // Citizen views token, ETA, Winter Arrival Intelligence, and notification bell
    await page.goto('/citizen/tokens');
    await expect(page.getByRole('heading', { name: 'My Queue Tokens' })).toBeVisible();
    await page.getByRole('button', { name: /Token #1/i }).click();
    await expect(page.getByText('Winter Arrival Intelligence')).toBeVisible();
    await expect(page.getByText('Winter Fog')).toBeVisible();

    // Notification bell shows booking notification
    await page.getByRole('button', { name: 'Notifications' }).click();
    await expect(page.getByText(/Token #1 Booked|Booked/i).first()).toBeVisible();

    await logoutViaUi(page);

    // 2. Citizen2 books Token #2 in General OPD
    await loginViaUi(page, TEST_ACCOUNTS.citizen2);
    await page.goto('/facilities');
    await page.getByRole('button', { name: /Himalayan Valley Community Clinic \(E2E\)/i }).click();
    await page.locator('li', { hasText: 'General OPD' }).getByRole('button', { name: 'Book Token' }).click();
    await expect(page.getByText('Token Confirmed — #2')).toBeVisible();
    await logoutViaUi(page);

    // 3. Officer logs in, views facility/services, pauses & resumes queue, and serves tokens
    await loginViaUi(page, TEST_ACCOUNTS.officer);
    await page.goto('/officer');
    await expect(page.getByRole('heading', { name: 'Officer Facility Management' })).toBeVisible();
    await expect(page.getByText('Himalayan Valley Community Clinic (E2E)')).toBeVisible();

    await page.goto('/officer/queues');
    await expect(page.getByRole('heading', { name: 'Officer Queue Dashboard' })).toBeVisible();

    // Pause and resume queue
    await page.getByRole('button', { name: 'Pause Queue' }).click();
    await expect(page.getByText('Queue paused.')).toBeVisible();
    await page.getByRole('button', { name: 'Resume Queue' }).click();
    await expect(page.getByText('Queue resumed.')).toBeVisible();

    // Call Next Token -> Token #1
    await page.getByRole('button', { name: 'Call Next Token' }).click();
    await expect(page.getByText('Next eligible token called.')).toBeVisible();

    // Token #1: Mark Arrived -> Start Service -> Complete
    const token1Row = page.locator('tr', { hasText: '#1' });
    await token1Row.getByRole('button', { name: 'Arrived' }).click();
    await expect(page.getByText('Token marked arrived.')).toBeVisible();
    await token1Row.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByText('Service started.')).toBeVisible();
    await token1Row.getByRole('button', { name: 'Complete' }).click();
    await expect(page.getByText('Token completed.')).toBeVisible();

    // Token #2: Mark No-Show
    const token2Row = page.locator('tr', { hasText: '#2' });
    await token2Row.getByRole('button', { name: 'No-Show' }).click();
    await expect(page.getByText('Token marked as no-show.')).toBeVisible();
  });

  test('citizen cancels eligible token, verifies capacity exhaustion, weather fallback, and API error handling', async ({
    page,
  }) => {
    page.on('dialog', (dialog) => dialog.accept());
    // 1. Citizen1 books Winter Fever Clinic (capacity 2) -> Token #1
    await loginViaUi(page, TEST_ACCOUNTS.citizen1);
    await page.goto('/facilities');
    await page.getByRole('button', { name: /Himalayan Valley Community Clinic \(E2E\)/i }).click();
    const feverCard1 = page.locator('li', { hasText: 'Winter Fever Clinic' });
    await feverCard1.getByRole('button', { name: 'Book Token' }).click();
    await expect(page.getByText('Token Confirmed — #1')).toBeVisible();

    // Also test weather API failure fallback on /citizen/tokens
    await setWeatherFailMode(true);
    await page.goto('/citizen/tokens');
    await page.getByRole('button', { name: /Token #1/i }).click();
    await expect(page.getByText('Winter Arrival Intelligence')).toBeVisible();
    await expect(page.getByText(/Weather.*unavailable/i)).toBeVisible();
    await setWeatherFailMode(false);

    // Cancel eligible BOOKED token
    await page.getByRole('button', { name: 'Cancel Token' }).click();
    await expect(page.getByText(/Token #1 cancelled/i)).toBeVisible();
    await logoutViaUi(page);

    // 2. Citizen2 books Winter Fever Clinic -> Token #2 (exhausts capacity 2 since cancelled numbers are never reused)
    await loginViaUi(page, TEST_ACCOUNTS.citizen2);
    await page.goto('/facilities');
    await page.getByRole('button', { name: /Himalayan Valley Community Clinic \(E2E\)/i }).click();
    const feverCard2 = page.locator('li', { hasText: 'Winter Fever Clinic' });
    await feverCard2.getByRole('button', { name: 'Book Token' }).click();
    await expect(page.getByText('Token Confirmed — #2')).toBeVisible();

    // Refresh availability: capacity exhausted -> Booking currently unavailable
    await page.getByRole('button', { name: /Himalayan Valley Community Clinic \(E2E\)/i }).click();
    await expect(feverCard2.getByText('Booking currently unavailable')).toBeVisible();

    // 3. API / network failure edge case on /citizen/tokens
    await page.route(`${E2E_API_BASE}/api/citizen/tokens`, (route) => route.abort('failed'));
    await page.goto('/citizen/tokens');
    await expect(page.locator('.text-rose-300')).toBeVisible();
  });
});
