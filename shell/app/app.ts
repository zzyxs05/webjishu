/**
 * 应用根组件：顶栏 + 侧栏 + 画布（router-outlet）+ 底栏。
 *
 * 侧栏的插件列表是唯一的数据请求点，loading / error / success 三态都在这里表达；
 * 画布交给路由，Stage 组件自己管装载状态。
 */
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';

import { PluginService, PluginRecord, RunEvent } from './services/plugin.service';
import { ShellState } from './services/shell-state';
import { PluginList } from './components/plugin-list';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, PluginList],
  template: `
    <div id="app">
      <header class="top">
        <div class="brand">
          <svg class="logo" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="2.9" y="2.9" width="8.2" height="8.2" rx="2.4" fill="none"
                  stroke="currentColor" stroke-width="1.4" opacity=".55"/>
            <rect x="12.9" y="2.9" width="8.2" height="8.2" rx="2.4" fill="none"
                  stroke="currentColor" stroke-width="1.4" opacity=".55"/>
            <rect x="2.9" y="12.9" width="8.2" height="8.2" rx="2.4" fill="none"
                  stroke="currentColor" stroke-width="1.4" opacity=".55"/>
            <rect x="12.9" y="12.9" width="8.2" height="8.2" rx="2.4"
                  fill="var(--accent)" stroke="var(--accent)" stroke-width="1.5"/>
          </svg>
          <span class="name">工作台</span>
        </div>
        <span class="conn" [attr.data-state]="connState()">
          <span class="dot" aria-hidden="true"></span>
          <span>{{ connText() }}</span>
        </span>
      </header>

      <div class="layout" [class.is-collapsed]="shell.collapsed()">
        <aside class="side">
          <div class="side-top">
            <span class="side-label">插件</span>
            <button class="mini" type="button" [disabled]="loading()" (click)="refresh()">刷新</button>
            <span class="spacer"></span>
            <button class="icon-btn" type="button" [attr.aria-expanded]="!shell.collapsed()"
                    [title]="shell.collapsed() ? '展开侧栏' : '收起侧栏'" (click)="shell.toggleCollapsed()">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M15 6L9 12L15 18" stroke="currentColor" stroke-width="1.8"
                      stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </button>
          </div>

          <nav class="side-nav">
            <a class="mini" routerLink="/register">注册插件</a>
          </nav>

          @if (error(); as message) {
            <p class="p-ver">{{ message }}</p>
          } @else {
            <app-plugin-list
              [plugins]="plugins()"
              [activeId]="shell.activeId()"
              [order]="shell.order()"
              (select)="onSelect($event)"
              (reorder)="shell.setOrder($event)"
            />
          }
        </aside>

        <main class="canvas">
          <router-outlet />
        </main>
      </div>

      <footer class="statusbar">
        <span>{{ statusText() }}</span>
        <span>protocol v1</span>
      </footer>
    </div>
  `,
})
export class App implements OnInit {
  private readonly api = inject(PluginService);
  private readonly router = inject(Router);
  readonly shell = inject(ShellState);

  readonly plugins = signal<PluginRecord[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly latest = signal<RunEvent | null>(null);

  readonly enabledCount = computed(() => this.plugins().filter((p) => p.enabled).length);
  readonly connState = computed(() => (this.error() ? 'bad' : this.plugins().length > 0 ? 'ok' : 'idle'));
  readonly connText = computed(() => {
    if (this.error()) return '服务不可达';
    if (this.loading()) return '加载中';
    return `已连接插件：${this.enabledCount()}`;
  });
  readonly statusText = computed(() => {
    const event = this.latest();
    if (!event) return '暂无事件';
    const time = new Date(event.at).toLocaleTimeString('zh-CN', { hour12: false });
    return `${time}  ${event.type}`;
  });

  ngOnInit(): void {
    this.refresh();
  }

  refresh(): void {
    this.loading.set(true);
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
    const row = this.plugins().find((p) => p.id === id);
    if (!row) return;

    if (row.state === 'error') return;

    if (row.enabled) {
      void this.router.navigate(['/view', id]);
      return;
    }

    this.api.setEnabled(id, true).subscribe({
      next: () => {
        this.refresh();
        void this.router.navigate(['/view', id]);
      },
      error: (err: unknown) => {
        const code = err instanceof HttpErrorResponse ? (err.error as { code?: string })?.code : undefined;
        this.error.set(`启用失败：${code ?? '未知错误'}`);
      },
    });
  }
}
