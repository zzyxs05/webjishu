/**
 * 画布：按路由参数装载插件。
 *
 * 四种请求状态都有界面表达（第五章 P50）：loading / error / empty / ready。
 * 装载失败不白屏——内核继续可用，侧栏还在，用户可以换一个插件。
 * 样式全部使用 Tailwind 工具类。
 */
import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map, firstValueFrom, Observable } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';

import { PluginService, Manifest, ApiError } from '../services/plugin.service';
import { ShellState } from '../services/shell-state';
import { createBridge, Bridge } from '../core/bridge';

type StageState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; text: string; hint: string }
  | { kind: 'ready' };

@Component({
  selector: 'app-stage',
  template: `
    <div class="flex min-h-0 flex-1 flex-col">
      @switch (state().kind) {
        @case ('idle') {
          <div class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted">
            <p class="m-0 text-body">从左侧选择一个插件</p>
            <p class="m-0 text-sm text-faint">也可以先去「注册插件」添加一个新的</p>
          </div>
        }
        @case ('loading') {
          <div class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted">
            <p class="m-0 text-body">正在装载…</p>
          </div>
        }
        @case ('error') {
          <div class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted">
            <p class="m-0 text-body text-bad">{{ errorText() }}</p>
            <p class="m-0 text-sm text-faint">{{ errorHint() }}</p>
          </div>
        }
      }
      <div #host></div>
    </div>
  `,
})
export class Stage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(PluginService);
  private readonly shell = inject(ShellState);
  private readonly destroyRef = inject(DestroyRef);

  private readonly hostRef = viewChild.required<ElementRef<HTMLDivElement>>('host');

  /** 路由参数决定装载谁——视图状态由 URL 派生，刷新页面不会丢 */
  private readonly routeId = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))), {
    initialValue: null,
  });

  readonly state = signal<StageState>({ kind: 'idle' });

  /** 错误态拆成两个只读 signal，模板里就不用做类型收窄 */
  readonly errorText = computed(() => {
    const s = this.state();
    return s.kind === 'error' ? s.text : '';
  });
  readonly errorHint = computed(() => {
    const s = this.state();
    return s.kind === 'error' ? s.hint : '';
  });

  private bridge: Bridge | null = null;
  private iframe: HTMLIFrameElement | null = null;

  constructor() {
    effect(() => {
      const id = this.routeId();
      void this.activate(id);
    });

    this.destroyRef.onDestroy(() => {
      this.bridge?.destroy();
      this.iframe?.remove();
    });
  }

  /** 未启用 → 先启用；然后重新拉清单、二次校验、装载 */
  private async activate(id: string | null): Promise<void> {
    // 先把上一个插件收掉：必须等宽限期走完，否则插件收不到 shell:teardown
    await this.unmount();

    if (!id) {
      this.shell.activeId.set(null);
      document.title = '工作台';
      this.state.set({ kind: 'idle' });
      return;
    }

    this.state.set({ kind: 'loading' });

    try {
      const manifest = await this.firstValue(this.api.manifest(id));
      this.shell.activeId.set(id);
      document.title = `${manifest.name} · 工作台`;
      this.mount(id, manifest);
    } catch (err) {
      this.shell.activeId.set(null);
      document.title = '插件不可用 · 工作台';
      const api = this.toApiError(err);
      if (api?.code === 'PLUGIN_NOT_FOUND') {
        this.state.set({ kind: 'error', text: `插件 ${id} 不存在`, hint: '它可能已被移除，回列表重新选一个' });
        return;
      }
      this.state.set({
        kind: 'error',
        text: `插件不可用：${api?.code ?? '未知错误'}`,
        hint: api?.details?.[0] ? `${api.details[0].field} ${api.details[0].message}` : '',
      });
    }
  }

  private mount(id: string, manifest: Manifest): void {
    const host = this.hostRef().nativeElement;
    const iframe = document.createElement('iframe');
    iframe.className = 'block h-[320px] w-full flex-none border-0 bg-white';
    iframe.title = manifest.name;
    // 同源 iframe：便于 postMessage 与高度回传；sandbox 只防误伤，不是安全边界
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');

    // 先建桥再设 src：否则插件可能在监听器挂上之前就发出 plugin:ready
    this.bridge = createBridge(iframe, { id, manifest }, {
      onLoaded: () => this.state.set({ kind: 'ready' }),
      onFailed: (err) => {
        this.state.set({ kind: 'error', text: `装载失败：${err.message}`, hint: '可以重试，或换一个插件' });
        this.removeFrame();
        this.shell.activeId.set(null);
      },
      onNotify: (info) => console.info('[notify]', info.level, info.message),
      onRuntimeError: (err) => console.warn('[runtime]', err.message),
    });

    iframe.src = manifest.entry;
    host.replaceChildren(iframe);
    this.iframe = iframe;
  }

  private async unmount(): Promise<void> {
    if (this.bridge) {
      await this.bridge.teardown();
      this.bridge = null;
    }
    this.removeFrame();
  }

  private removeFrame(): void {
    this.iframe?.remove();
    this.iframe = null;
  }

  /** subscribe 一次并转成 Promise。短请求，不需要取消 */
  private firstValue<T>(source: Observable<T>): Promise<T> {
    return firstValueFrom(source);
  }

  private toApiError(err: unknown): ApiError | null {
    if (err instanceof HttpErrorResponse) return (err.error as ApiError) ?? null;
    return null;
  }
}
