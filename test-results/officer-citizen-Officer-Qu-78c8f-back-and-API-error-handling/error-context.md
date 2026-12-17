# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: officer-citizen.spec.ts >> Officer Queue Operations, Citizen Booking, ETA, Weather, and Edge Cases >> citizen cancels eligible token, verifies capacity exhaustion, weather fallback, and API error handling
- Location: tests\e2e\officer-citizen.spec.ts:96:3

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByText(/Token #1 cancelled/i)
Expected: visible
Timeout: 10000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByText(/Token #1 cancelled/i) with timeout 10000ms
  - waiting for getByText(/Token #1 cancelled/i)

```

```yaml
- main:
  - img
  - heading "My Queue Tokens" [level=1]
  - paragraph: Track live ETA, today's bookings, and past visits
  - button "Notifications":
    - img
    - text: "1"
  - link "Book New Token":
    - /url: /facilities
  - text: "Token #1 has been cancelled."
  - heading "Today's Tokens (1)" [level=2]
  - 'button "Token #1 CANCELLED Himalayan Valley Community Clinic (E2E) — Winter Fever Clinic Date: 2026-12-17"':
    - text: "Token #1 CANCELLED"
    - paragraph: Himalayan Valley Community Clinic (E2E) — Winter Fever Clinic
    - paragraph: "Date: 2026-12-17"
  - heading "Previous Bookings (0)" [level=2]
  - paragraph: None
  - heading "Token Details & Live ETA" [level=2]
  - text: "Token #1 CANCELLED"
  - paragraph: Himalayan Valley Community Clinic (E2E)
  - paragraph: "Winter Fever Clinic · Date: 2026-12-17"
```

# Test source

```ts
  18  |   }) => {
  19  |     page.on('dialog', (dialog) => dialog.accept());
  20  |     // 1. Citizen1 discovers facility, sees closed queue vs open queue, books token #1
  21  |     await loginViaUi(page, TEST_ACCOUNTS.citizen1);
  22  |     await page.goto('/facilities');
  23  | 
  24  |     // Closed queue edge case on Snowline Fair Price Shop
  25  |     await page.getByRole('button', { name: /Snowline Fair Price Shop \(E2E\)/i }).click();
  26  |     await expect(page.getByText('Monthly Ration Distribution')).toBeVisible();
  27  |     await expect(page.getByText('Booking currently unavailable')).toBeVisible();
  28  | 
  29  |     // Open queue on Himalayan Valley Community Clinic
  30  |     await page.getByRole('button', { name: /Himalayan Valley Community Clinic \(E2E\)/i }).click();
  31  |     await expect(page.getByText('General OPD')).toBeVisible();
  32  | 
  33  |     const opdCard = page.locator('li', { hasText: 'General OPD' });
  34  |     await opdCard.getByRole('button', { name: 'Book Token' }).click();
  35  |     await expect(page.getByText('Token Confirmed — #1')).toBeVisible();
  36  | 
  37  |     // Duplicate active booking edge case
  38  |     await opdCard.getByRole('button', { name: 'Book Token' }).click();
  39  |     await expect(page.getByText(/already have an active token/i)).toBeVisible();
  40  | 
  41  |     // Citizen views token, ETA, Winter Arrival Intelligence, and notification bell
  42  |     await page.goto('/citizen/tokens');
  43  |     await expect(page.getByRole('heading', { name: 'My Queue Tokens' })).toBeVisible();
  44  |     await page.getByRole('button', { name: /Token #1/i }).click();
  45  |     await expect(page.getByText('Winter Arrival Intelligence')).toBeVisible();
  46  |     await expect(page.getByText('Winter Fog')).toBeVisible();
  47  | 
  48  |     // Notification bell shows booking notification
  49  |     await page.getByRole('button', { name: 'Notifications' }).click();
  50  |     await expect(page.getByText(/Token #1 Booked|Booked/i).first()).toBeVisible();
  51  | 
  52  |     await logoutViaUi(page);
  53  | 
  54  |     // 2. Citizen2 books Token #2 in General OPD
  55  |     await loginViaUi(page, TEST_ACCOUNTS.citizen2);
  56  |     await page.goto('/facilities');
  57  |     await page.getByRole('button', { name: /Himalayan Valley Community Clinic \(E2E\)/i }).click();
  58  |     await page.locator('li', { hasText: 'General OPD' }).getByRole('button', { name: 'Book Token' }).click();
  59  |     await expect(page.getByText('Token Confirmed — #2')).toBeVisible();
  60  |     await logoutViaUi(page);
  61  | 
  62  |     // 3. Officer logs in, views facility/services, pauses & resumes queue, and serves tokens
  63  |     await loginViaUi(page, TEST_ACCOUNTS.officer);
  64  |     await page.goto('/officer');
  65  |     await expect(page.getByRole('heading', { name: 'Officer Facility Management' })).toBeVisible();
  66  |     await expect(page.getByText('Himalayan Valley Community Clinic (E2E)')).toBeVisible();
  67  | 
  68  |     await page.goto('/officer/queues');
  69  |     await expect(page.getByRole('heading', { name: 'Officer Queue Dashboard' })).toBeVisible();
  70  | 
  71  |     // Pause and resume queue
  72  |     await page.getByRole('button', { name: 'Pause Queue' }).click();
  73  |     await expect(page.getByText('Queue paused.')).toBeVisible();
  74  |     await page.getByRole('button', { name: 'Resume Queue' }).click();
  75  |     await expect(page.getByText('Queue resumed.')).toBeVisible();
  76  | 
  77  |     // Call Next Token -> Token #1
  78  |     await page.getByRole('button', { name: 'Call Next Token' }).click();
  79  |     await expect(page.getByText('Next eligible token called.')).toBeVisible();
  80  | 
  81  |     // Token #1: Mark Arrived -> Start Service -> Complete
  82  |     const token1Row = page.locator('tr', { hasText: '#1' });
  83  |     await token1Row.getByRole('button', { name: 'Arrived' }).click();
  84  |     await expect(page.getByText('Token marked arrived.')).toBeVisible();
  85  |     await token1Row.getByRole('button', { name: 'Start' }).click();
  86  |     await expect(page.getByText('Service started.')).toBeVisible();
  87  |     await token1Row.getByRole('button', { name: 'Complete' }).click();
  88  |     await expect(page.getByText('Token completed.')).toBeVisible();
  89  | 
  90  |     // Token #2: Mark No-Show
  91  |     const token2Row = page.locator('tr', { hasText: '#2' });
  92  |     await token2Row.getByRole('button', { name: 'No-Show' }).click();
  93  |     await expect(page.getByText('Token marked as no-show.')).toBeVisible();
  94  |   });
  95  | 
  96  |   test('citizen cancels eligible token, verifies capacity exhaustion, weather fallback, and API error handling', async ({
  97  |     page,
  98  |   }) => {
  99  |     page.on('dialog', (dialog) => dialog.accept());
  100 |     // 1. Citizen1 books Winter Fever Clinic (capacity 2) -> Token #1
  101 |     await loginViaUi(page, TEST_ACCOUNTS.citizen1);
  102 |     await page.goto('/facilities');
  103 |     await page.getByRole('button', { name: /Himalayan Valley Community Clinic \(E2E\)/i }).click();
  104 |     const feverCard1 = page.locator('li', { hasText: 'Winter Fever Clinic' });
  105 |     await feverCard1.getByRole('button', { name: 'Book Token' }).click();
  106 |     await expect(page.getByText('Token Confirmed — #1')).toBeVisible();
  107 | 
  108 |     // Also test weather API failure fallback on /citizen/tokens
  109 |     await setWeatherFailMode(true);
  110 |     await page.goto('/citizen/tokens');
  111 |     await page.getByRole('button', { name: /Token #1/i }).click();
  112 |     await expect(page.getByText('Winter Arrival Intelligence')).toBeVisible();
  113 |     await expect(page.getByText(/Weather.*unavailable/i)).toBeVisible();
  114 |     await setWeatherFailMode(false);
  115 | 
  116 |     // Cancel eligible BOOKED token
  117 |     await page.getByRole('button', { name: 'Cancel Token' }).click();
> 118 |     await expect(page.getByText(/Token #1 cancelled/i)).toBeVisible();
      |                                                         ^ Error: expect(locator).toBeVisible() failed
  119 |     await logoutViaUi(page);
  120 | 
  121 |     // 2. Citizen2 books Winter Fever Clinic -> Token #2 (exhausts capacity 2 since cancelled numbers are never reused)
  122 |     await loginViaUi(page, TEST_ACCOUNTS.citizen2);
  123 |     await page.goto('/facilities');
  124 |     await page.getByRole('button', { name: /Himalayan Valley Community Clinic \(E2E\)/i }).click();
  125 |     const feverCard2 = page.locator('li', { hasText: 'Winter Fever Clinic' });
  126 |     await feverCard2.getByRole('button', { name: 'Book Token' }).click();
  127 |     await expect(page.getByText('Token Confirmed — #2')).toBeVisible();
  128 | 
  129 |     // Refresh availability: capacity exhausted -> Booking currently unavailable
  130 |     await page.getByRole('button', { name: /Himalayan Valley Community Clinic \(E2E\)/i }).click();
  131 |     await expect(feverCard2.getByText('Booking currently unavailable')).toBeVisible();
  132 | 
  133 |     // 3. API / network failure edge case on /citizen/tokens
  134 |     await page.route(`${E2E_API_BASE}/api/citizen/tokens`, (route) => route.abort('failed'));
  135 |     await page.goto('/citizen/tokens');
  136 |     await expect(page.locator('.text-rose-300')).toBeVisible();
  137 |   });
  138 | });
  139 | 
```