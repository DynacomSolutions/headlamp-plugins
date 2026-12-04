/*
 * Test helper for `FitRows`: jsdom has no layout, so a test gives the height of the box and of
 * each row. `restore` puts the real getters back. Copies of this file live in the uptime and
 * incidents plugins.
 */
const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
const offset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');

export function mockFitSizes(box: number, row: number): () => void {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-fit-rows') ? box : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-fit-row') ? row : 0;
    },
  });
  return () => {
    if (client) Object.defineProperty(HTMLElement.prototype, 'clientHeight', client);
    if (offset) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offset);
  };
}

/** The rows of a `FitRows` list that show (not the hidden measuring rows). */
export const shownRows = (root: ParentNode): Element[] =>
  Array.from(root.querySelectorAll('[data-fit-row]')).filter(
    r => r.getAttribute('aria-hidden') !== 'true'
  );
