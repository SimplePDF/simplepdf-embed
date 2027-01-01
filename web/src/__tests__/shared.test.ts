import { JSDOM } from 'jsdom';
import { describe, it, expect } from 'vitest';
import { getSimplePDFElements } from '../shared';
import pdfLinkCases from './fixtures/pdf-link-cases.json';

// The link cases live in a fixture so the WordPress plugin's PHP mirror of this rule (its
// "PDFs on your site" report) can assert the same file.
describe('getSimplePDFElements', () => {
  it('opens exactly the links the shared cases expect in SimplePDF', () => {
    const anchors = pdfLinkCases
      .map((linkCase, index) => {
        const type = 'type' in linkCase ? ` type="${linkCase.type}"` : '';
        const download = 'download' in linkCase ? ` download="${linkCase.download}"` : '';
        return `<a href="${linkCase.href}" class="${linkCase.classes.join(' ')}"${type}${download}>case ${index}</a>`;
      })
      .join('');
    const dom = new JSDOM(`<!doctype html><html><body>${anchors}</body></html>`, { url: 'http://localhost' });

    const detectedCases = getSimplePDFElements(dom.window.document).map(({ innerHTML }) => innerHTML);
    const expectedCases = pdfLinkCases.flatMap(({ opens_in_simplepdf }, index) =>
      opens_in_simplepdf ? [`case ${index}`] : [],
    );

    expect(detectedCases).toStrictEqual(expectedCases);
  });

  it('leaves the links within a web page named .pdf to the browser', () => {
    const dom = new JSDOM(
      `<!doctype html><html><body><a href="#history">File history</a><a href="#">Top</a>
        <a href="/wiki/File:Form.pdf?lang=de">Deutsch</a><a href="/files/guide.pdf#page=3">Guide</a></body></html>`,
      { url: 'http://localhost/wiki/File:Form.pdf' },
    );

    expect(getSimplePDFElements(dom.window.document).map(({ innerHTML }) => innerHTML)).toStrictEqual([
      'Deutsch',
      'Guide',
    ]);
  });

  it('leaves to the browser what only an agent opens', () => {
    const dom = new JSDOM(
      `<!doctype html><html><body><iframe src="/form.pdf"></iframe>
        <a href="/invoices/42" type="application/pdf">Declared</a><a href="/invoices/42" download="invoice.pdf">Download</a>
        <svg><a href="/plan.pdf"><text>Plan</text></a></svg><my-button class="simplepdf" href="/form.pdf">Component</my-button>
      </body></html>`,
      { url: 'http://localhost' },
    );

    expect(getSimplePDFElements(dom.window.document)).toStrictEqual([]);
  });

  it('opens a non-link element with the simplepdf class', () => {
    const dom = new JSDOM(
      `<!doctype html><html><body><button class="simplepdf">Button with class</button><span>Plain text</span></body></html>`,
      { url: 'http://localhost' },
    );

    expect(getSimplePDFElements(dom.window.document).map(({ innerHTML }) => innerHTML)).toStrictEqual([
      'Button with class',
    ]);
  });
});
