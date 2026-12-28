/**
 * 侧栏插件列表。
 *
 * 输入：插件数组、当前选中 id。
 * 输出：选中事件、重排事件。
 * 组件自己不请求数据，也不改父组件的状态——点一下只往外发一个 id。
 */
import { Component, computed, input, output, signal } from '@angular/core';
import { PluginRecord } from '../services/plugin.service';

@Component({
  selector: 'app-plugin-list',
  template: `
    <ul class="plugin-list">
      @for (row of sorted(); track row.id) {
        <li
          class="plugin-item"
          [class.draggable]="row.state !== 'error'"
          [class.dragging]="draggingId() === row.id"
          [class.drop-before]="dropTarget()?.id === row.id && dropTarget()?.after === false"
          [class.drop-after]="dropTarget()?.id === row.id && dropTarget()?.after === true"
          [attr.draggable]="row.state !== 'error'"
          (dragstart)="onDragStart($event, row.id)"
          (dragend)="onDragEnd()"
          (dragover)="onDragOver($event, row.id)"
          (drop)="onDrop($event)"
        >
          <button
            type="button"
            class="plugin-btn"
            [class.is-off]="!row.enabled"
            [attr.aria-current]="row.id === activeId()"
            [disabled]="row.state === 'error'"
            [title]="titleOf(row)"
            (click)="onClick(row)"
            (keydown)="onKeydown($event, row.id)"
          >
            <span class="p-name">{{ row.manifest.name }}</span>
            <span class="p-ver">{{ row.state === 'error' ? '异常' : 'v' + row.manifest.version }}</span>
          </button>
        </li>
      } @empty {
        <li class="plugin-item"><span class="plugin-empty">还没有插件</span></li>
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
