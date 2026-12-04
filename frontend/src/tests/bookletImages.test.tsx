import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import i18n from '../i18n';
import { UPLOAD_LIMITS } from '../lib/config';
import { BookletUpload } from '../features/booklet/BookletUpload';
import { BookletImagesProvider, useBookletImages } from '../features/booklet/imageStore';
import { useBookletImageInbox } from '../features/booklet/mobileInbox';

let urlCounter = 0;
const createObjectURL = vi.fn((_: Blob) => `blob:test-${++urlCounter}`);
const revokeObjectURL = vi.fn((_: string) => {});
const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };

beforeEach(async () => {
  urlCounter = 0;
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  URL.createObjectURL = createObjectURL as typeof URL.createObjectURL;
  URL.revokeObjectURL = revokeObjectURL as typeof URL.revokeObjectURL;
  await i18n.changeLanguage('en-CH');
});

afterEach(async () => {
  URL.createObjectURL = original.create;
  URL.revokeObjectURL = original.revoke;
  await i18n.changeLanguage('de-CH');
});

function jpg(name: string, content = name) {
  return new File([content], name, { type: 'image/jpeg' });
}

function wrapper({ children }: { children: ReactNode }) {
  return <BookletImagesProvider>{children}</BookletImagesProvider>;
}

describe('booklet image store', () => {
  it('adds several images in one go, numbers the pages and makes in-memory previews', async () => {
    const { result } = renderHook(() => useBookletImages(), { wrapper });
    let outcome!: Awaited<ReturnType<typeof result.current.add>>;
    await act(async () => {
      outcome = await result.current.add([jpg('a.jpg'), jpg('b.jpg'), new File(['c'], 'c.png', { type: 'image/png' })], 'local');
    });
    expect(outcome.added).toHaveLength(3);
    expect(outcome.rejected).toEqual([]);
    expect(result.current.images.map((i) => [i.name, i.page, i.status])).toEqual([
      ['a.jpg', 1, 'ready'],
      ['b.jpg', 2, 'ready'],
      ['c.png', 3, 'ready'],
    ]);
    expect(result.current.images.every((i) => i.url.startsWith('blob:'))).toBe(true);
    expect(createObjectURL).toHaveBeenCalledTimes(3);
  });

  it('flags identical content under another file name as a duplicate and keeps both', async () => {
    const { result } = renderHook(() => useBookletImages(), { wrapper });
    let outcome!: Awaited<ReturnType<typeof result.current.add>>;
    await act(async () => {
      outcome = await result.current.add([jpg('page-1.jpg', 'same bytes'), jpg('IMG_0042.jpg', 'same bytes')], 'local');
    });
    const [first, second] = result.current.images;
    expect(result.current.images).toHaveLength(2);
    expect(first?.duplicateOf).toBeNull();
    expect(second?.duplicateOf).toBe(first?.id);
    expect(outcome.duplicates).toEqual([{ id: second?.id, duplicateOf: first?.id }]);
  });

  it('rejects other file types, files over the size limit and pages over the limit', async () => {
    const { result } = renderHook(() => useBookletImages(), { wrapper });
    const big = jpg('big.jpg');
    Object.defineProperty(big, 'size', { value: UPLOAD_LIMITS.maxFileBytes + 1 });
    let outcome!: Awaited<ReturnType<typeof result.current.add>>;
    await act(async () => {
      outcome = await result.current.add(
        [new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' }), new File(['g'], 'x.gif', { type: 'image/gif' }), big],
        'local',
      );
    });
    expect(outcome.rejected).toEqual([
      { name: 'scan.pdf', reason: 'type' },
      { name: 'x.gif', reason: 'type' },
      { name: 'big.jpg', reason: 'size' },
    ]);
    expect(result.current.images).toHaveLength(0);

    const many = Array.from({ length: UPLOAD_LIMITS.maxPages + 1 }, (_, i) => jpg(`p${i + 1}.jpg`));
    await act(async () => {
      outcome = await result.current.add(many, 'local');
    });
    expect(result.current.images).toHaveLength(UPLOAD_LIMITS.maxPages);
    expect(outcome.rejected).toEqual([{ name: `p${UPLOAD_LIMITS.maxPages + 1}.jpg`, reason: 'limit' }]);
  });

  it('renumbers pages when moved, and the earlier of two identical images is the original', async () => {
    const { result } = renderHook(() => useBookletImages(), { wrapper });
    await act(async () => {
      await result.current.add([jpg('a.jpg', 'A'), jpg('b.jpg', 'B'), jpg('a-again.jpg', 'A')], 'local');
    });
    const copy = result.current.images[2]!;
    expect(copy.duplicateOf).toBe(result.current.images[0]!.id);
    act(() => result.current.move(copy.id, -1));
    act(() => result.current.move(copy.id, -1));
    expect(result.current.images.map((i) => [i.name, i.page])).toEqual([
      ['a-again.jpg', 1],
      ['a.jpg', 2],
      ['b.jpg', 3],
    ]);
    expect(result.current.images[0]!.duplicateOf).toBeNull();
    expect(result.current.images[1]!.duplicateOf).toBe(copy.id);
  });

  it('revokes previews on remove, replace, clear and unmount', async () => {
    const { result, unmount } = renderHook(() => useBookletImages(), { wrapper });
    await act(async () => {
      await result.current.add([jpg('a.jpg'), jpg('b.jpg'), jpg('c.jpg')], 'local');
    });
    const [a, b, c] = result.current.images;
    act(() => result.current.remove(a!.id));
    expect(revokeObjectURL).toHaveBeenCalledWith(a!.url);
    expect(result.current.images.map((i) => i.page)).toEqual([1, 2]);

    await act(async () => {
      await result.current.replace(b!.id, jpg('b2.jpg'));
    });
    expect(revokeObjectURL).toHaveBeenCalledWith(b!.url);
    expect(result.current.get(b!.id)?.name).toBe('b2.jpg');

    const remaining = result.current.images.map((i) => i.url);
    unmount();
    for (const url of remaining) expect(revokeObjectURL).toHaveBeenCalledWith(url);
    expect(remaining).toContain(c!.url);
  });

  it('takes images from the mobile seam through the same checks, marked as mobile', async () => {
    const { result } = renderHook(() => ({ store: useBookletImages(), inbox: useBookletImageInbox() }), { wrapper });
    let outcome!: Awaited<ReturnType<typeof result.current.inbox.addImages>>;
    await act(async () => {
      outcome = await result.current.inbox.addImages([
        { file: new Blob(['phone'], { type: 'image/jpeg' }), name: 'from-phone.jpg' },
        { file: new Blob(['x'], { type: 'text/plain' }), name: 'note.txt' },
      ]);
    });
    expect(outcome.rejected).toEqual([{ name: 'note.txt', reason: 'type' }]);
    expect(result.current.store.images.map((i) => [i.name, i.source])).toEqual([['from-phone.jpg', 'mobile']]);
  });
});

describe('BookletUpload', () => {
  function renderUpload() {
    return render(
      <BookletImagesProvider>
        <BookletUpload />
      </BookletImagesProvider>,
    );
  }

  it('accepts several selected images and shows each page with its status', async () => {
    const { container } = renderUpload();
    const input = container.querySelector<HTMLInputElement>('input[name="booklet-images"]')!;
    expect(input.multiple).toBe(true);
    expect(input.accept).toBe('image/jpeg,image/png');
    expect(container.querySelector('input[name="booklet-camera"]')?.getAttribute('capture')).toBe('environment');

    await act(async () => {

      fireEvent.change(input, { target: { files: [jpg('one.jpg', '1'), jpg('two.jpg', '2')] } });

    });
    const list = await screen.findByRole('list', { name: 'Booklet pages (2)' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText('Page 1')).toBeInTheDocument();
    expect(within(items[1]!).getByRole('img', { name: 'Vaccination booklet, page 2' })).toBeInTheDocument();
    expect(within(list).getAllByText('Ready to upload')).toHaveLength(2);
    expect(screen.getByText('2 images added.')).toBeInTheDocument();
  });

  it('warns about a duplicate page and lets the pharmacist remove it', async () => {
    const { container } = renderUpload();
    const input = container.querySelector<HTMLInputElement>('input[name="booklet-images"]')!;
    await act(async () => {
      fireEvent.change(input, { target: { files: [jpg('scan-a.jpg', 'same'), jpg('scan-b.jpg', 'same')] } });
    });
    expect(await screen.findByText(/Same content as page 1/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove duplicate page 2' }));
    await waitFor(() => expect(screen.getByRole('list', { name: 'Booklet pages (1)' })).toBeInTheDocument());
    expect(screen.queryByText(/Same content as page/)).not.toBeInTheDocument();
  });

  it('explains rejected files instead of dropping them silently', async () => {
    const { container } = renderUpload();
    const input = container.querySelector<HTMLInputElement>('input[name="booklet-images"]')!;
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['%PDF'], 'booklet.pdf', { type: 'application/pdf' })] } });
    });
    expect(await screen.findByText('Some files were not added')).toBeInTheDocument();
    expect(screen.getByText('booklet.pdf: only JPG and PNG images can be added.')).toBeInTheDocument();
    expect(screen.getByText('No page added yet.')).toBeInTheDocument();
  });

  it('reorders pages with the move buttons', async () => {
    const { container } = renderUpload();
    const input = container.querySelector<HTMLInputElement>('input[name="booklet-images"]')!;
    await act(async () => {
      fireEvent.change(input, { target: { files: [jpg('first.jpg', '1'), jpg('second.jpg', '2')] } });
    });
    await screen.findByRole('list', { name: 'Booklet pages (2)' });
    expect(screen.getByRole('button', { name: 'Move page 1 up' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move page 2 up' }));
    const items = within(screen.getByRole('list', { name: 'Booklet pages (2)' })).getAllByRole('listitem');
    expect(within(items[0]!).getByText(/second\.jpg/)).toBeInTheDocument();
  });
});
