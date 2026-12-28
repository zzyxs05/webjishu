/**
 * 壳层共享状态：当前选中的插件、侧栏排序偏好。
 *
 * 为什么放服务里而不是 App 组件：选中态由路由决定，而路由参数在 Stage 组件里读；
 * 侧栏列表在另一个组件里渲染。两个组件需要一个共同的地方放这个值，
 * 放在服务里比让 App 中转更直接——数据流是 Stage → ShellState → PluginList。
 */
import { Injectable, signal } from '@angular/core';

const ORDER_KEY = 'workbench.plugin.order';
const COLLAPSE_KEY = 'workbench.side.collapsed';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 隐私模式禁写，忽略 */
  }
}

@Injectable({ providedIn: 'root' })
export class ShellState {
  /** 当前装载的插件 id；null 表示没有选中 */
  readonly activeId = signal<string | null>(null);

  /** 侧栏排序偏好（纯前端，不进服务端） */
  readonly order = signal<string[]>(readJson<string[]>(ORDER_KEY, []).filter((id) => typeof id === 'string'));

  readonly collapsed = signal<boolean>(readJson<boolean>(COLLAPSE_KEY, false));

  /** 手机端抽屉：桌面宽度下无作用 */
  readonly drawerOpen = signal(false);

  setOrder(ids: string[]): void {
    this.order.set(ids);
    writeJson(ORDER_KEY, ids);
  }

  toggleCollapsed(): void {
    const next = !this.collapsed();
    this.collapsed.set(next);
    writeJson(COLLAPSE_KEY, next);
  }

  toggleDrawer(): void {
    this.drawerOpen.update((open) => !open);
  }

  closeDrawer(): void {
    if (this.drawerOpen()) this.drawerOpen.set(false);
  }

  /** 按偏好排序；不在偏好里的（新装的插件）保持注册顺序排在最后 */
  sort<T extends { id: string }>(list: readonly T[]): T[] {
    const rank = new Map(this.order().map((id, index) => [id, index]));
    return [...list].sort((a, b) => {
      const ra = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  }
}
