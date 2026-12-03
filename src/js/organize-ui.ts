export interface PagePlanItem {
  index: number;
  rotation: number;
}

export interface OrganizeController {
  getPlan: () => PagePlanItem[];
  destroy: () => void;
}

interface OrgPage {
  index: number;
  rotation: number;
  deleted: boolean;
}

export function mountOrganizeUI(
  container: HTMLElement,
  pdfDoc: any,
  onPlanChange?: (keptCount: number) => void
): OrganizeController {
  const totalPages: number = pdfDoc.numPages;
  let pages: OrgPage[] = Array.from({ length: totalPages }, (_, i) => ({
    index: i,
    rotation: 0,
    deleted: false,
  }));

  const thumbCache = new Map<number, string>();
  let observer: IntersectionObserver | null = null;
  let renderGen = 0;
  let destroyed = false;

  const notify = () => {
    onPlanChange?.(pages.filter(p => !p.deleted).length);
  };

  const renderGrid = () => {
    if (destroyed) return;
    observer?.disconnect();
    const gen = ++renderGen;
    const kept = pages.filter(p => !p.deleted).length;

    container.innerHTML = `
      <div class="organize-workspace">
        <div class="organize-toolbar">
          <span class="organize-count">${kept} of ${totalPages} pages selected</span>
          <button type="button" class="btn btn-secondary org-reset-btn">Reset order</button>
        </div>
        <div class="organize-grid">
          ${pages.map((p, pos) => {
            const cached = thumbCache.get(p.index);
            return `
              <div class="org-card${p.deleted ? ' is-deleted' : ''}" data-pos="${pos}" data-page-index="${p.index}">
                <div class="org-thumb-box">
                  ${cached
                    ? `<img class="org-thumb-img" src="${cached}" alt="Page ${p.index + 1}" style="transform:rotate(${p.rotation}deg)">`
                    : `<div class="org-thumb-placeholder">p.${p.index + 1}</div>`}
                  <span class="org-badge">#${pos + 1} (p.${p.index + 1})</span>
                </div>
                <div class="org-actions">
                  <button type="button" class="sort-btn org-left" data-pos="${pos}" aria-label="Move left" ${pos === 0 ? 'disabled' : ''}>←</button>
                  <button type="button" class="sort-btn org-rot" data-pos="${pos}" aria-label="Rotate 90 degrees">↻</button>
                  <button type="button" class="sort-btn org-right" data-pos="${pos}" aria-label="Move right" ${pos === pages.length - 1 ? 'disabled' : ''}>→</button>
                  <button type="button" class="sort-btn org-del" data-pos="${pos}" aria-label="${p.deleted ? 'Restore page' : 'Delete page'}">${p.deleted ? '↺' : '×'}</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    container.querySelector('.org-reset-btn')?.addEventListener('click', () => {
      pages = Array.from({ length: totalPages }, (_, i) => ({
        index: i,
        rotation: 0,
        deleted: false,
      }));
      renderGrid();
      notify();
    });

    container.querySelectorAll('.org-left').forEach(btn => {
      btn.addEventListener('click', () => {
        const pos = Number((btn as HTMLElement).dataset.pos);
        if (pos <= 0) return;
        const [moved] = pages.splice(pos, 1);
        pages.splice(pos - 1, 0, moved);
        renderGrid();
      });
    });

    container.querySelectorAll('.org-right').forEach(btn => {
      btn.addEventListener('click', () => {
        const pos = Number((btn as HTMLElement).dataset.pos);
        if (pos >= pages.length - 1) return;
        const [moved] = pages.splice(pos, 1);
        pages.splice(pos + 1, 0, moved);
        renderGrid();
      });
    });

    container.querySelectorAll('.org-rot').forEach(btn => {
      btn.addEventListener('click', () => {
        const pos = Number((btn as HTMLElement).dataset.pos);
        pages[pos].rotation = (pages[pos].rotation + 90) % 360;
        const img = container.querySelector(`.org-card[data-pos="${pos}"] .org-thumb-img`) as HTMLElement | null;
        if (img) img.style.transform = `rotate(${pages[pos].rotation}deg)`;
      });
    });

    container.querySelectorAll('.org-del').forEach(btn => {
      btn.addEventListener('click', () => {
        const pos = Number((btn as HTMLElement).dataset.pos);
        pages[pos].deleted = !pages[pos].deleted;
        renderGrid();
        notify();
      });
    });

    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const card = entry.target as HTMLElement;
        observer?.unobserve(card);
        if (gen !== renderGen || destroyed) continue;
        const pageIndex = Number(card.dataset.pageIndex);
        if (thumbCache.has(pageIndex)) continue;

        pdfDoc.getPage(pageIndex + 1).then(async (page: any) => {
          if (gen !== renderGen || destroyed) return;
          const vp = page.getViewport({ scale: 0.45 });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(vp.width));
          canvas.height = Math.max(1, Math.round(vp.height));
          const ctx = canvas.getContext('2d');
          if (ctx) await page.render({ canvasContext: ctx, viewport: vp }).promise;
          const url = canvas.toDataURL('image/jpeg', 0.8);
          canvas.width = 0;
          canvas.height = 0;
          thumbCache.set(pageIndex, url);
          if (gen !== renderGen || destroyed) return;
          const box = card.querySelector('.org-thumb-box');
          const placeholder = box?.querySelector('.org-thumb-placeholder');
          if (box && placeholder) {
            const img = document.createElement('img');
            img.className = 'org-thumb-img';
            img.src = url;
            img.alt = `Page ${pageIndex + 1}`;
            const pos = Number(card.dataset.pos);
            img.style.transform = `rotate(${pages[pos]?.rotation ?? 0}deg)`;
            placeholder.replaceWith(img);
          }
        }).catch(() => {});
      }
    }, { rootMargin: '200px' });

    container.querySelectorAll('.org-card').forEach(card => {
      const idx = Number((card as HTMLElement).dataset.pageIndex);
      if (!thumbCache.has(idx)) observer?.observe(card);
    });
  };

  renderGrid();
  notify();

  return {
    getPlan: () =>
      pages
        .filter(p => !p.deleted)
        .map(p => ({ index: p.index, rotation: p.rotation })),
    destroy: () => {
      destroyed = true;
      renderGen++;
      observer?.disconnect();
      observer = null;
      thumbCache.clear();
      container.innerHTML = '';
    },
  };
}
