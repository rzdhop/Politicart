import { expect, test } from '@playwright/test';

/** The solo level (owner decision D9): picked on the circuits screen, remembered, shown with what it pays. */
test.describe('Niveau de difficulté', () => {
  test('is picked on the circuits screen, says what it changes, and is remembered', async ({ page }) => {
    await page.goto('/');
    await page.locator('#b-play').click();
    await page.locator('#b-next1').click();
    await expect(page.locator('#levels')).toBeVisible();
    // a new player starts on normal
    await expect(page.locator('#b-level-normal')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#b-level-easy')).toContainText('gains ×0,8');
    await expect(page.locator('#b-level-hard')).toContainText('gains ×1,3');
    await page.locator('#b-level-hard').click();
    await expect(page.locator('#b-level-hard')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#level-note')).toHaveText('Adversaires rapides, départ en dernière position.');
    await page.reload();
    await page.locator('#b-play').click();
    await page.locator('#b-next1').click();
    await expect(page.locator('#b-level-hard')).toHaveAttribute('aria-pressed', 'true');
  });

  test('puts the player at the back of the grid on hard and third on easy', async ({ page }) => {
    for (const [level, place] of [['hard', 6], ['easy', 3]] as const) {
      await page.goto('/');
      await page.evaluate(l => localStorage.setItem('politikart-difficulty', l), level);
      await page.reload();
      await page.locator('#b-play').click();
      await page.locator('#b-next1').click();
      await page.locator('#b-start').click();
      await expect(page.locator('#hud')).toBeVisible({ timeout: 60_000 });
      // on the grid nobody has moved: the place shown is the grid's
      await expect(page.locator('#h-pos')).toContainText(String(place), { timeout: 15_000 });
    }
  });
});
