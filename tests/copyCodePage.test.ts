import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it, vi } from 'vitest';

const indexSource = readFileSync(resolve(__dirname, '../src/index.ts'), 'utf8');
const page = /const COPY_CODE_PAGE = `([\s\S]*?)`;/.exec(indexSource)?.[1] ?? '';
const script = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? '';

type FakeElement = {
  id?: string;
  textContent: string;
  className: string;
  value?: string;
  readOnly?: boolean;
  contentEditable?: string;
  style: Record<string, string>;
  listeners: Record<string, () => void>;
  setAttribute: (name: string, value: string) => void;
  focus: () => void;
  select: () => void;
  setSelectionRange: (start: number, end: number) => void;
  addEventListener: (type: string, fn: () => void) => void;
};

function makeElement(id?: string): FakeElement {
  const el: FakeElement = {
    id,
    textContent: '',
    className: '',
    style: {},
    listeners: {},
    setAttribute: vi.fn(),
    focus: vi.fn(),
    select: vi.fn(),
    setSelectionRange: vi.fn(),
    addEventListener: (type, fn) => {
      el.listeners[type] = fn;
    },
  };
  return el;
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((r) => setImmediate(r));
}

function runPage(opts: {
  hash: string;
  userAgent?: string;
  writeText?: (text: string) => Promise<void>;
  execCommand?: () => boolean;
}) {
  const elements: Record<string, FakeElement> = {
    code: makeElement('code'),
    copy: makeElement('copy'),
    status: makeElement('status'),
  };
  const appended: FakeElement[] = [];
  const execMock = vi.fn(opts.execCommand ?? (() => false));
  const documentStub = {
    getElementById: (id: string) => elements[id] ?? null,
    createElement: () => makeElement(),
    execCommand: execMock,
    createRange: () => ({ selectNodeContents: vi.fn() }),
    body: {
      appendChild: (el: FakeElement) => {
        appended.push(el);
        return el;
      },
      removeChild: (el: FakeElement) => {
        const i = appended.indexOf(el);
        if (i >= 0) appended.splice(i, 1);
        return el;
      },
    },
  };
  const windowListeners: Record<string, () => void> = {};
  const windowStub = {
    addEventListener: (type: string, fn: () => void) => {
      windowListeners[type] = fn;
    },
    getSelection: () => ({ removeAllRanges: vi.fn(), addRange: vi.fn() }),
  };
  const navigatorStub: Record<string, unknown> = {
    userAgent:
      opts.userAgent ?? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  };
  if (opts.writeText) {
    navigatorStub.clipboard = { writeText: vi.fn(opts.writeText) };
  }
  const locationStub = { hash: opts.hash };

  const fn = new Function('window', 'document', 'navigator', 'location', script);
  fn(windowStub, documentStub, navigatorStub, locationStub);

  return { elements, appended, execMock, navigatorStub, windowListeners };
}

describe('/copy-code clipboard page', () => {
  it('is syntactically valid and ships the iOS + modern clipboard fallbacks', () => {
    expect(page).toContain('id="copy" type="button">Copy code</button>');
    expect(page).toContain('This code expires in 15 minutes.');
    expect(script).toContain('navigator.clipboard.writeText');
    expect(script).toContain("document.execCommand('copy')");
    expect(script).toContain('/ipad|iphone|ipod/i');
    expect(script).toContain('autoCopy');
    expect(() => new Function(script)).not.toThrow();
  });

  it('auto-copies on open when the browser allows clipboard writes', async () => {
    const writeText = vi.fn(async () => undefined);
    const { elements } = runPage({ hash: '#482913', writeText });
    await flush();

    expect(writeText).toHaveBeenCalledWith('482913');
    expect(elements.code.textContent).toBe('482913');
    expect(elements.copy.textContent).toBe('Copied');
    expect(elements.copy.className).toBe('done');
    expect(elements.status.textContent).toContain('Copied');
  });

  it('keeps the code and button ready when iOS blocks auto-copy, then copies on tap', async () => {
    let call = 0;
    const writeText = vi.fn(async () => {
      call += 1;
      if (call === 1) throw new Error('NotAllowedError');
      return undefined;
    });
    const { elements } = runPage({ hash: '#482913', writeText });
    await flush();

    // Auto-copy was blocked on load; nothing was highlighted or lost.
    expect(elements.copy.textContent).toBe('Copy code');
    expect(elements.status.textContent).toContain('press and hold');
    expect(elements.code.textContent).toBe('482913');

    // Tapping Copy code is a real user gesture and succeeds.
    elements.copy.listeners.click();
    await flush();
    expect(elements.copy.textContent).toBe('Copied');
    expect(elements.status.textContent).toContain('Copied');
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenLastCalledWith('482913');
  });

  it('falls back to execCommand with an iOS-friendly textarea when the async API is denied', async () => {
    let execCalls = 0;
    const writeText = vi.fn(async () => {
      throw new Error('NotAllowedError');
    });
    const { elements, appended, execMock } = runPage({
      hash: '#004829',
      writeText,
      execCommand: () => {
        execCalls += 1;
        return execCalls > 1; // simulate blocked on load, allowed in the tap
      },
    });
    await flush();
    expect(elements.copy.textContent).toBe('Copy code');

    elements.copy.listeners.click();
    await flush();

    expect(execMock).toHaveBeenCalledWith('copy');
    expect(elements.code.textContent).toBe('004829'); // leading zeros kept
    expect(elements.copy.textContent).toBe('Copied');
    expect(elements.status.textContent).toContain('Copied');
    // The temporary textarea was cleaned up.
    expect(appended).toHaveLength(0);
    expect(execMock).toHaveBeenCalledTimes(2); // once on blocked load, once on tap
  });

  it('uses the iOS textarea selection path before execCommand', async () => {
    const created: FakeElement[] = [];
    const els: Record<string, FakeElement> = {
      code: makeElement('code'),
      copy: makeElement('copy'),
      status: makeElement('status'),
    };
    const execMock = vi.fn(() => {
      // At the moment execCommand runs, the textarea has the code and is
      // contentEditable so iOS Safari selects its contents.
      expect(created[0]?.value).toBe('482913');
      expect(created[0]?.contentEditable).toBe('true');
      return true;
    });
    const documentStub = {
      getElementById: (id: string) => els[id],
      createElement: () => {
        const el = makeElement();
        created.push(el);
        return el;
      },
      execCommand: execMock,
      createRange: () => ({ selectNodeContents: vi.fn() }),
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
    };
    const locationStub = { hash: '#482913' };
    const fn = new Function('window', 'document', 'navigator', 'location', script);
    fn(
      {
        addEventListener: vi.fn(),
        getSelection: () => ({ removeAllRanges: vi.fn(), addRange: vi.fn() }),
      },
      documentStub,
      { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' },
      locationStub
    );
    await flush();
    expect(execMock).toHaveBeenCalledWith('copy');
    expect(els.copy.textContent).toBe('Copied');
  });
});
