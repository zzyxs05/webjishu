/**
 * 侧栏插件列表。
 *
 * 输入：插件数组、当前选中 id。
 * 输出：选中事件、重排事件。
 * 组件自己不请求数据，也不改父组件的状态——点一下只往外发一个 id。
 * 样式全部使用 Tailwind 工具类；条件类名在 TS 里拼成完整字面量，便于 Tailwind 扫描。
 */
import { Component, computed, input, output, signal } from '@angular/core';
import { PluginRecord } from '../services/plugin.service';

@Component({
  selector: 'app-plugin-list',
  template: `
    <ul class="m-0 flex min-h-0 flex-1 list-none flex-col gap-0.5 overflow-auto p-0">
      @for (row of sorted(); track row.id) {
        <li
          class="relative"
          [class]="itemClass(row)"
          [attr.draggable]="row.state !== 'error'"
          (dragstart)="onDragStart($event, row.id)"
          (dragend)="onDragEnd()"
          (dragover)="onDragOver($event, row.id)"
          (drop)="onDrop($event)"
        >
          <button
            type="button"
            class="flex w-full items-center justify-between gap-2.5 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left text-body text-ink transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:text-faint disabled:hover:bg-transparent"
            [class]="buttonClass(row)"
            [attr.aria-current]="row.id === activeId()"
            [disabled]="row.state === 'error'"
            [title]="titleOf(row)"
            (click)="onClick(row)"
            (keydown)="onKeydown($event, row.id)"
          >
            <span class="truncate">{{ row.manifest.name }}</span>
            <span
              class="flex-none text-sm font-normal tabular-nums"
              [class]="row.id === activeId() ? 'text-accent-ink' : 'text-faint'"
              >{{ row.state === 'error' ? '异常' : 'v' + row.manifest.version }}</span
            >
          </button>
        </li>
      } @empty {
        <li class="relative"><span class="block px-2.5 py-2 text-sm text-faint">还没有插件</span></li>
      }
    </ul>
  `,
})
export class PluginList {
  readonly plugins = input.required<readonly PluginRecord[]>();
  readonly activeId = input<string | null>(null);

  readonly select = output<string>();
  readonly reorder = output<string[]>();

  /** 排序由父组件给的偏好决定，这里只做派生 */
  readonly sorted = computed(() => {
    const rank = new Map(this.order().map((id, index) => [id, index]));
    return [...this.plugins()].sort((a, b) => {
      const ra = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  });

  /** 父组件传进来的排序偏好；拖拽结束后把新顺序往外发 */
  readonly order = input.required<readonly string[]>();

  readonly draggingId = signal<string | null>(null);
  readonly dropTarget = signal<{ id: string; after: boolean } | null>(null);

  /** 拖拽结束后浏览器仍可能补发 click，用它挡掉 */
  private suppressClickUntil = 0;

  itemClass(row: PluginRecord): string {
    const target = this.dropTarget();
    const classes: string[] = [];
    if (this.draggingId() === row.id) classes.push('opacity-45');
    if (target?.id === row.id && target.after === false) {
      classes.push(
        "before:absolute before:-top-0.5 before:right-1.5 before:left-1.5 before:h-0.5 before:rounded-sm before:bg-accent before:content-['']",
      );
    }
    if (target?.id === row.id && target.after === true) {
      classes.push(
        "after:absolute after:-bottom-0.5 after:right-1.5 after:left-1.5 after:h-0.5 after:rounded-sm after:bg-accent after:content-['']",
      );
    }
    return classes.join(' ');
  }

  buttonClass(row: PluginRecord): string {
    const classes: string[] = [];
    if (row.state !== 'error') classes.push('cursor-grab active:cursor-grabbing');
    if (!row.enabled) classes.push('text-muted hover:text-ink');
    if (row.id === this.activeId()) {
      classes.push('bg-accent-soft font-semibold text-accent-ink shadow-[inset_3px_0_0_var(--color-accent)]');
    }
    return classes.join(' ');
  }

  titleOf(row: PluginRecord): string {
    if (row.state === 'error') return '该插件处于 error 状态，需先移除后重新注册';
    return row.enabled ? `${row.id} · 可拖动排序，Alt+↑/↓ 调整位置` : `${row.id} · 点击启用`;
  }

  onClick(row: PluginRecord): void {
    if (Date.now() < this.suppressClickUntil) return; // 拖拽后误触发的 click
    this.select.emit(row.id);
  }

  /** 键盘替代：Alt + ↑/↓ */
  onKeydown(event: KeyboardEvent, id: string): void {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const ids = this.sorted().map((r) => r.id);
    const index = ids.indexOf(id);
    const target = index + (event.key === 'ArrowUp' ? -1 : 1);
    if (index < 0 || target < 0 || target >= ids.length) return;
    ids.splice(index, 1);
    ids.splice(target, 0, id);
    this.reorder.emit(ids);
  }

  onDragStart(event: DragEvent, id: string): void {
    this.draggingId.set(id);
    this.suppressClickUntil = Date.now() + 400;
    event.dataTransfer?.setData('text/plain', id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  onDragEnd(): void {
    this.draggingId.set(null);
    this.dropTarget.set(null);
    this.suppressClickUntil = Date.now() + 250;
  }

  onDragOver(event: DragEvent, id: string): void {
    const from = this.draggingId();
    if (!from || from === id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const el = event.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    this.dropTarget.set({ id, after: event.clientY > rect.top + rect.height / 2 });
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    const from = this.draggingId();
    const to = this.dropTarget();
    this.dropTarget.set(null);
    this.draggingId.set(null);
    if (!from || !to || from === to.id) return;

    const ids = this.sorted().map((r) => r.id);
    ids.splice(ids.indexOf(from), 1);
    const index = ids.indexOf(to.id);
    if (index < 0) return;
    ids.splice(to.after ? index + 1 : index, 0, from);
    this.reorder.emit(ids);
  }
}
