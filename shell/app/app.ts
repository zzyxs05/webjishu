/**
 * 应用根组件：顶栏 + 侧栏 + 画布（router-outlet）+ 底栏。
 *
 * 侧栏的插件列表是唯一的数据请求点，loading / error / success 三态都在这里表达；
 * 画布交给路由，Stage 组件自己管装载状态。
 * 样式全部使用 Tailwind 工具类，设计令牌见 design-tokens.css。
 */
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet, NavigationEnd } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription, filter } from 'rxjs';

import { PluginService, PluginRecord, RunEvent } from './services/plugin.service';
import { ShellState } from './services/shell-state';
import { PluginList } from './components/plugin-list';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, PluginList],
  template: `
    <div id="app" class="grid h-dvh grid-rows-[56px_1fr_30px]">
      <header
        class="flex items-center justify-between gap-4 bg-top px-5 text-top-ink max-md:gap-2.5 max-md:px-3.5"
      >
        <div class="flex min-w-0 items-center gap-2.5">
          <button
            class="hidden size-9 flex-none place-items-center rounded-lg text-top-ink transition-colors hover:bg-white/10 focus-visible:outline-[#8fb3ff] max-md:grid"
            type="button"
            aria-label="打开插件列表"
            aria-controls="plugin-side"
            [attr.aria-expanded]="shell.drawerOpen()"
            (click)="shell.toggleDrawer()"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M4 7h16M4 12h16M4 17h16"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
              />
            </svg>
          </button>
          <a
            class="inline-flex items-center gap-2.5 text-inherit no-underline focus-visible:rounded focus-visible:outline-offset-4 focus-visible:outline-[#8fb3ff]"
            routerLink="/"
            aria-label="工作台首页"
          >
            <svg class="block flex-none" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
              <rect
                x="2.9"
                y="2.9"
                width="8.2"
                height="8.2"
                rx="2.4"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
                opacity=".55"
              />
              <rect
                x="12.9"
                y="2.9"
                width="8.2"
                height="8.2"
                rx="2.4"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
                opacity=".55"
              />
              <rect
                x="2.9"
                y="12.9"
                width="8.2"
                height="8.2"
                rx="2.4"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
                opacity=".55"
              />
              <rect x="12.9" y="12.9" width="8.2" height="8.2" rx="2.4" fill="#5b93ff" />
            </svg>
            <span class="whitespace-nowrap text-[17px] font-semibold tracking-[.01em]">工作台</span>
          </a>
        </div>
        <span
          class="inline-flex flex-none items-center gap-[7px] whitespace-nowrap text-sm tabular-nums"
          [class]="connState() === 'bad' ? 'text-[#ffb4a8]' : 'text-top-muted'"
        >
          <span
            class="size-[7px] rounded-full"
            [class]="
              connState() === 'ok'
                ? 'bg-[#4ade80] opacity-100'
                : connState() === 'bad'
                  ? 'bg-[#ff8a7a] opacity-100'
                  : 'bg-current opacity-55'
            "
            aria-hidden="true"
          ></span>
          <span>{{ connText() }}</span>
        </span>
      </header>

      <div
        class="relative grid min-h-0 grid-cols-[232px_minmax(0,1fr)] max-md:grid-cols-1"
        [class]="shell.collapsed() ? 'md:grid-cols-[56px_minmax(0,1fr)]' : ''"
      >
        <div
          class="fixed inset-x-0 top-14 bottom-[30px] z-[35] hidden bg-[rgba(10,15,24,.45)] transition-opacity duration-200 max-md:block"
          [class]="shell.drawerOpen() ? 'opacity-100' : 'pointer-events-none opacity-0'"
          (click)="shell.closeDrawer()"
          aria-hidden="true"
        ></div>

        <aside
          id="plugin-side"
          class="flex min-h-0 flex-col gap-2.5 overflow-hidden border-r border-line bg-side px-2.5 py-3.5 max-md:fixed max-md:top-14 max-md:bottom-[30px] max-md:left-0 max-md:z-40 max-md:w-[min(82vw,300px)] max-md:overflow-y-auto max-md:px-3 max-md:shadow-[8px_0_28px_rgba(10,15,24,.2)] max-md:transition-transform"
          [class]="shell.drawerOpen() ? 'max-md:translate-x-0' : 'max-md:-translate-x-full'"
          aria-label="插件"
        >
          <div
            class="flex min-h-7 items-center gap-1.5 px-1"
            [class]="shell.collapsed() ? 'md:justify-center md:px-0' : ''"
          >
            <span
              class="flex-1 whitespace-nowrap text-sm font-semibold text-ink"
              [class]="shell.collapsed() ? 'md:hidden' : ''"
              >插件</span
            >
            <button
              class="rounded-md px-2 py-1 text-sm text-muted transition-colors hover:bg-hover hover:text-ink disabled:cursor-default disabled:opacity-55"
              [class]="shell.collapsed() ? 'md:hidden' : ''"
              type="button"
              [disabled]="loading()"
              (click)="refresh()"
            >
              刷新
            </button>
            <button
              class="grid size-7 flex-none place-items-center rounded-md text-faint transition-colors hover:bg-hover hover:text-ink max-md:hidden"
              type="button"
              [attr.aria-expanded]="!shell.collapsed()"
              [title]="shell.collapsed() ? '展开侧栏' : '收起侧栏'"
              (click)="shell.toggleCollapsed()"
            >
              <svg
                class="size-3.5 transition-transform"
                [class]="shell.collapsed() ? 'rotate-180' : ''"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M15 6L9 12L15 18"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
          </div>

          @if (error(); as message) {
            <p class="m-0 rounded-lg bg-bad-soft px-2.5 py-2 text-sm text-bad">{{ message }}</p>
          } @else {
            @if (actionError(); as message) {
              <p class="m-0 rounded-lg bg-bad-soft px-2.5 py-2 text-sm text-bad" role="alert">
                {{ message }}
              </p>
            }
            <app-plugin-list
              class="flex min-h-0 flex-1 flex-col"
              [class]="shell.collapsed() ? 'md:hidden' : ''"
              [plugins]="plugins()"
              [activeId]="shell.activeId()"
              [order]="shell.order()"
              (select)="onSelect($event)"
              (reorder)="shell.setOrder($event)"
            />
          }

          <div
            class="flex-none border-t border-line pt-2"
            [class]="shell.collapsed() ? 'md:hidden' : ''"
          >
            <a
              class="flex items-center gap-2 rounded-lg px-2.5 py-2 text-body text-muted transition-colors hover:bg-hover hover:text-ink"
              routerLink="/register"
              routerLinkActive="bg-accent-soft font-semibold text-accent-ink shadow-[inset_3px_0_0_var(--color-accent)]"
              (click)="shell.closeDrawer()"
            >
              <svg class="size-3.5 flex-none" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M12 5v14M5 12h14"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                />
              </svg>
              <span>注册插件</span>
            </a>
          </div>
        </aside>

        <main class="flex min-h-0 flex-col overflow-auto bg-bg">
          <router-outlet />
        </main>
      </div>

      <footer
        class="flex items-center justify-between gap-3 border-t border-line bg-side px-5 text-sm text-faint max-md:px-3.5"
      >
        <span class="overflow-hidden text-ellipsis whitespace-nowrap">{{ statusText() }}</span>
        <span class="flex-none tabular-nums">{{ statusMeta() }}</span>
      </footer>
    </div>
  `,
})
export class App implements OnInit, OnDestroy {
  private readonly api = inject(PluginService);
  private readonly router = inject(Router);
  readonly shell = inject(ShellState);

  readonly plugins = signal<PluginRecord[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);
  readonly latest = signal<RunEvent | null>(null);

  readonly enabledCount = computed(() => this.plugins().filter((p) => p.enabled).length);
  readonly connState = computed(() => (this.error() ? 'bad' : this.plugins().length > 0 ? 'ok' : 'idle'));
  readonly connText = computed(() => {
    if (this.error()) return '服务不可达';
    if (this.loading()) return '加载中';
    return '已连接';
  });
  readonly statusMeta = computed(() =>
    this.error() ? '未连接' : `${this.enabledCount()} / ${this.plugins().length} 已启用`,
  );
  readonly statusText = computed(() => {
    const event = this.latest();
    if (!event) return '暂无事件';
    const time = new Date(event.at).toLocaleTimeString('zh-CN', { hour12: false });
    return `${time}  ${event.type}`;
  });

  private navSub: Subscription | null = null;

  constructor() {
    // 任何一次路由切换后重拉清单：Home 里启用插件再跳转、前进后退，侧栏状态都能跟上
    this.navSub = this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe(() => {
        this.shell.closeDrawer();
        this.reload();
      });
  }

  ngOnInit(): void {
    this.loading.set(true);
    this.reload();
  }

  ngOnDestroy(): void {
    this.navSub?.unsubscribe();
  }

  refresh(): void {
    this.loading.set(true);
    this.reload();
  }

  private reload(): void {
    this.api.list().subscribe({
      next: (page) => {
        this.plugins.set(page.items);
        this.error.set(null);
        this.loading.set(false);
        this.refreshEvents();
      },
      error: (err: unknown) => {
        this.plugins.set([]);
        this.error.set(err instanceof HttpErrorResponse ? `无法获取插件列表：HTTP ${err.status}` : '无法获取插件列表');
        this.loading.set(false);
      },
    });
  }

  private refreshEvents(): void {
    this.api.latestEvent().subscribe({
      next: (page) => this.latest.set(page.items[0] ?? null),
      // 底栏失败不影响主流程
      error: () => this.latest.set(null),
    });
  }

  /** 未启用的先启用，再跳转过去——这一步会出现在 Network 的 PATCH 里 */
  onSelect(id: string): void {
    this.shell.closeDrawer();
    const row = this.plugins().find((p) => p.id === id);
    if (!row) return;

    if (row.state === 'error') return;
    this.actionError.set(null);

    if (row.enabled) {
      void this.router.navigate(['/view', id]);
      return;
    }

    this.api.setEnabled(id, true).subscribe({
      next: () => {
        this.reload();
        void this.router.navigate(['/view', id]);
      },
      error: (err: unknown) => {
        const code = err instanceof HttpErrorResponse ? (err.error as { code?: string })?.code : undefined;
        this.actionError.set(`启用失败：${code ?? '未知错误'}`);
      },
    });
  }
}
