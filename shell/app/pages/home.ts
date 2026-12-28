/**
 * 首页：直接展示插件清单，而不是一块空白画布加一句提示。
 * 点击任意一行即打开对应插件；未启用的会先 PATCH 启用。
 * 排序读取 ShellState 的偏好，与侧栏保持一致。
 */
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';

import { PluginService, PluginRecord } from '../services/plugin.service';
import { ShellState } from '../services/shell-state';

@Component({
  selector: 'app-home',
  template: `
    <section class="home">
      <header class="home-hd">
        <h1>工具</h1>
        <p>共 {{ plugins().length }} 个插件，{{ enabledCount() }} 个已启用。点击任意一项打开。</p>
      </header>

      @if (loadError(); as message) {
        <p class="home-err">{{ message }}</p>
      } @else if (loading()) {
        <p class="home-note">正在读取插件列表…</p>
      } @else {
        @if (actionError(); as message) {
          <p class="home-err" role="alert">{{ message }}</p>
        }
        <ul class="home-list">
          @for (row of sortedPlugins(); track row.id) {
            <li>
              <button class="home-row" type="button" [disabled]="row.state === 'error'" (click)="open(row)">
                <span class="home-main">
                  <span class="home-name">{{ row.manifest.name }}</span>
                  <span class="home-desc">{{ row.manifest.description || row.id }}</span>
                </span>
                <span class="home-state" [class.is-on]="row.enabled" [class.is-err]="row.state === 'error'">
                  {{ row.state === 'error' ? '异常' : row.enabled ? '已启用' : '未启用' }}
                </span>
              </button>
            </li>
          } @empty {
            <li><p class="home-note">还没有插件，去「注册插件」添加一个。</p></li>
          }
        </ul>
      }
    </section>
  `,
})
export class Home implements OnInit {
  private readonly api = inject(PluginService);
  private readonly router = inject(Router);
  private readonly shell = inject(ShellState);

  readonly plugins = signal<PluginRecord[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);

  readonly enabledCount = computed(() => this.plugins().filter((p) => p.enabled).length);
  readonly sortedPlugins = computed(() => this.shell.sort(this.plugins()));

  ngOnInit(): void {
    document.title = '工作台';
    this.shell.activeId.set(null);
    this.api.list().subscribe({
      next: (page) => {
        this.plugins.set(page.items);
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.loadError.set(
          err instanceof HttpErrorResponse ? `无法获取插件列表：HTTP ${err.status}` : '无法获取插件列表',
        );
      },
    });
  }

  open(row: PluginRecord): void {
    if (row.state === 'error') return;
    this.actionError.set(null);

    if (row.enabled) {
      void this.router.navigate(['/view', row.id]);
      return;
    }

    this.api.setEnabled(row.id, true).subscribe({
      next: () => void this.router.navigate(['/view', row.id]),
      error: (err: unknown) => {
        const code = err instanceof HttpErrorResponse ? (err.error as { code?: string })?.code : undefined;
        this.actionError.set(`启用失败：${code ?? '未知错误'}`);
      },
    });
  }
}
