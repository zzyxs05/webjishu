/**
 * 首页：直接展示插件清单，而不是一块空白画布加一句提示。
 * 点击任意一行即打开对应插件；未启用的会先 PATCH 启用。
 * 排序读取 ShellState 的偏好，与侧栏保持一致。
 * 样式全部使用 Tailwind 工具类。
 */
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';

import { PluginService, PluginRecord } from '../services/plugin.service';
import { ShellState } from '../services/shell-state';

@Component({
  selector: 'app-home',
  template: `
    <section class="w-full max-w-[900px] px-8 pt-7 pb-10 max-md:px-[18px] max-md:pt-[22px] max-md:pb-9">
      <header>
        <h1 class="m-0 text-[22px] font-semibold tracking-[-.01em]">工具</h1>
        <p class="mt-1.5 mb-0 max-w-[56ch] text-body text-muted">
          共 {{ plugins().length }} 个插件，{{ enabledCount() }} 个已启用。点击任意一项打开。
        </p>
      </header>

      @if (loadError(); as message) {
        <p class="mt-4 mb-0 text-body text-bad">{{ message }}</p>
      } @else if (loading()) {
        <p class="m-0 px-2 py-[22px] text-body text-muted">正在读取插件列表…</p>
      } @else {
        @if (actionError(); as message) {
          <p class="mt-4 mb-0 text-body text-bad" role="alert">{{ message }}</p>
        }
        <ul class="mt-[22px] mb-0 list-none border-t border-line p-0">
          @for (row of sortedPlugins(); track row.id) {
            <li class="border-b border-line">
              <button
                class="flex w-full cursor-pointer items-center justify-between gap-5 border-0 bg-transparent px-2 py-3.5 text-left text-body text-ink transition-colors hover:bg-side focus-visible:outline-offset-[-2px] disabled:cursor-not-allowed max-md:gap-3.5 max-md:px-1 max-md:py-3"
                type="button"
                [disabled]="row.state === 'error'"
                (click)="open(row)"
              >
                <span class="flex min-w-0 flex-col gap-0.5">
                  <span
                    class="font-semibold"
                    [class]="row.state === 'error' ? 'text-faint' : ''"
                    >{{ row.manifest.name }}</span
                  >
                  <span class="text-sm leading-[1.5] text-muted">{{
                    row.manifest.description || row.id
                  }}</span>
                </span>
                <span
                  class="flex-none text-sm tabular-nums"
                  [class]="
                    row.state === 'error'
                      ? 'text-bad'
                      : row.enabled
                        ? 'text-ok'
                        : 'text-faint'
                  "
                >
                  {{ row.state === 'error' ? '异常' : row.enabled ? '已启用' : '未启用' }}
                </span>
              </button>
            </li>
          } @empty {
            <li class="border-b border-line">
              <p class="m-0 px-2 py-[22px] text-body text-muted">还没有插件，去「注册插件」添加一个。</p>
            </li>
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
