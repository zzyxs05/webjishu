/**
 * 注册插件。
 *
 * 表单字段与 contract/manifest.schema.json 一一对应（第五章 P58）：
 * 前端验证提升体验，后端验证保证正确——这里只做前者，不替代后者。
 *
 * 提交结果按状态码分流（P62），状态码含义以 API Contract 为准，不在前端猜：
 *   201 成功 · 400 字段非法（定位到字段）· 409 id 已存在（保留输入）
 */
import { Component, computed, inject, signal } from '@angular/core';
import { form, required, minLength, maxLength, pattern, submit, FormField, FormRoot } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

import { PluginService, RegisterRequest, ApiError } from '../services/plugin.service';
import { ShellState } from '../services/shell-state';

const PERMISSIONS = ['read:api', 'write:api', 'notify', 'storage:local'] as const;

@Component({
  selector: 'app-register',
  imports: [FormField, FormRoot],
  template: `
    <form class="form" [formRoot]="pluginForm" (submit)="save()">
      <h1>注册插件</h1>
      <p class="tip">
        字段约束与 <code>contract/manifest.schema.json</code> 一致。
        前端验证只是体验，真正的拒绝在服务端。
      </p>

      <div class="field">
        <label for="f-id">插件 id</label>
        <input id="f-id" [formField]="pluginForm.id" autocomplete="off" />
        <p class="hint">小写字母开头，只含小写字母、数字和连字符，3–32 位</p>
        @if (pluginForm.id().touched() && pluginForm.id().invalid()) {
          <p class="err">{{ pluginForm.id().errors()[0].message }}</p>
        }
      </div>

      <div class="field">
        <label for="f-name">展示名称</label>
        <input id="f-name" [formField]="pluginForm.name" autocomplete="off" />
        @if (pluginForm.name().touched() && pluginForm.name().invalid()) {
          <p class="err">{{ pluginForm.name().errors()[0].message }}</p>
        }
      </div>

      <div class="field">
        <label for="f-version">版本</label>
        <input id="f-version" [formField]="pluginForm.version" autocomplete="off" />
        <p class="hint">语义化版本，如 1.0.0</p>
        @if (pluginForm.version().touched() && pluginForm.version().invalid()) {
          <p class="err">{{ pluginForm.version().errors()[0].message }}</p>
        }
      </div>

      <div class="field">
        <label for="f-entry">入口路径</label>
        <input id="f-entry" [formField]="pluginForm.entry" autocomplete="off" />
        <p class="hint">必须以 /plugins/ 开头、以 / 结尾，例如 /plugins/my-tool/</p>
        @if (pluginForm.entry().touched() && pluginForm.entry().invalid()) {
          <p class="err">{{ pluginForm.entry().errors()[0].message }}</p>
        }
      </div>

      <div class="field">
        <label for="f-protocol">协议版本</label>
        <input id="f-protocol" type="number" [formField]="pluginForm.protocolVersion" />
        <p class="hint">内核当前只支持 1。填 2 会在服务端被拒（409）</p>
      </div>

      <div class="field">
        <label>权限</label>
        <div class="checks">
          @for (p of permissions; track p) {
            <label><input type="checkbox" [checked]="granted().includes(p)" (change)="toggle(p)" />{{ p }}</label>
          }
        </div>
        <p class="hint">权限是能力协商与审计依据，不是安全边界</p>
      </div>

      <div class="field">
        <label for="f-desc">说明</label>
        <textarea id="f-desc" rows="2" [formField]="pluginForm.description"></textarea>
        @if (pluginForm.description().touched() && pluginForm.description().invalid()) {
          <p class="err">{{ pluginForm.description().errors()[0].message }}</p>
        }
      </div>

      <div class="row">
        <button type="submit" [disabled]="pluginForm().invalid() || submitting()">
          {{ submitting() ? '提交中…' : '注册' }}
        </button>
        @if (result(); as r) {
          <p class="result" [class.ok]="r.ok" [class.bad]="!r.ok">{{ r.text }}</p>
        }
      </div>
    </form>
  `,
})
export class Register {
  private readonly api = inject(PluginService);
  private readonly router = inject(Router);
  private readonly shell = inject(ShellState);

  constructor() {
    document.title = '注册插件 · 工作台';
    // 注册页不属于任何插件：清掉侧栏的插件高亮，避免同时亮两项
    this.shell.activeId.set(null);
  }

  readonly permissions = PERMISSIONS;
  readonly granted = signal<string[]>([]);
  readonly submitting = signal(false);
  readonly result = signal<{ ok: boolean; text: string } | null>(null);

  /** 可写数据模型：表单结构由它派生，字段访问带类型 */
  readonly model = signal<RegisterRequest>({
    id: '',
    name: '',
    version: '1.0.0',
    protocolVersion: 1,
    entry: '',
    permissions: [],
    description: '',
  });

  /** 验证规则集中声明在字段路径上 */
  readonly pluginForm = form(this.model, (path) => {
    required(path.id, { message: '请填写插件 id' });
    pattern(path.id, /^[a-z][a-z0-9-]{2,31}$/, { message: '必须是小写字母开头，3–32 位小写字母、数字或连字符' });
    required(path.name, { message: '请填写展示名称' });
    maxLength(path.name, 24, { message: '不超过 24 个字符' });
    required(path.version, { message: '请填写版本' });
    pattern(path.version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, { message: '必须是 MAJOR.MINOR.PATCH，不允许前导零' });
    required(path.entry, { message: '请填写入口路径' });
    pattern(path.entry, /^\/plugins\/[\w./-]*\/$/, { message: '必须以 /plugins/ 开头、以 / 结尾' });
    minLength(path.description, 0);
    maxLength(path.description, 80, { message: '不超过 80 个字符' });
  });

  readonly canSubmit = computed(() => !this.pluginForm().invalid() && !this.submitting());

  toggle(permission: string): void {
    const next = this.granted().includes(permission)
      ? this.granted().filter((p) => p !== permission)
      : [...this.granted(), permission];
    this.granted.set(next);
    this.model.update((m) => ({ ...m, permissions: next }));
  }

  save(): void {
    if (this.pluginForm().invalid() || this.submitting()) return;
    this.submitting.set(true);
    this.result.set(null);

    submit(this.pluginForm, async () => {
      try {
        const record = await firstValueFrom(this.api.register(this.model()));
        this.result.set({ ok: true, text: `已注册 ${record.id}，状态为未启用` });
        this.model.set({ id: '', name: '', version: '1.0.0', protocolVersion: 1, entry: '', permissions: [], description: '' });
        this.granted.set([]);
        void this.router.navigate(['/']);
      } catch (err) {
        this.handleError(err);
      } finally {
        this.submitting.set(false);
      }
    });
  }

  /** 按状态码分流：400 定位字段，409 保留输入 */
  private handleError(err: unknown): void {
    const status = err instanceof HttpErrorResponse ? err.status : 0;
    const body = err instanceof HttpErrorResponse ? (err.error as ApiError) : null;

    if (status === 409) {
      const code = body?.code;
      this.result.set({
        ok: false,
        text: code === 'PROTOCOL_MISMATCH' ? '协议版本不兼容：内核当前只支持 1' : `id 已存在：${this.model().id}`,
      });
      return;
    }
    if (status === 400) {
      const first = body?.details?.[0];
      this.result.set({ ok: false, text: first ? `${first.field}：${first.message}` : (body?.message ?? '参数不合法') });
      return;
    }
    this.result.set({ ok: false, text: `提交失败：${body?.code ?? `HTTP ${status}`}` });
  }
}
